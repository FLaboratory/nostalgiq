import type { PublicRound } from "../shared/protocol.ts";
import type { AudioProvider } from "./audio/provider.ts";
import { DriftController, type Clock } from "./sync.ts";

const TICK_MS = 50;
/** Steht die Position so lange still, läuft Werbung oder der Player hängt. */
const STALL_MS = 1500;
const BLOCKED_MS = 3000;
/** "HTML5-Player gestört", danach steht der Player auf Anfang. Neu laden hilft meistens. */
const PLAYER_BROKEN = 5;

export interface PlaybackEvents {
  loaded: (roundId: number, duration: number) => void;
  ready: (roundId: number) => void;
  error: (roundId: number, code: number) => void;
  /** Sichtbarkeit des Knopfs "Ton einschalten" hat sich geändert */
  changed: () => void;
}

/** Führt den Player durch eine Runde: vorladen, puffern, pünktlich starten, nachregeln. */
export class Playback {
  readonly drift = new DriftController();
  mounted = false;
  unlocked = false;
  /** Der Browser hat die Wiedergabe verweigert, es braucht noch einen Tipp. */
  blocked = false;
  status = "aus";
  private provider: AudioProvider;
  private clock: Clock;
  private events: PlaybackEvents;
  private round: PublicRound | null = null;
  private run = 0;
  private waiters: { check: () => unknown; resolve: () => void }[] = [];
  private lastPosition = -1;
  private lastChange = 0;
  private stalled = false;
  private playing = false;
  /** Dieses Gerät gibt Ton aus */
  private audio = true;
  private reveal = false;
  /** In der Auflösung läuft das Video auch ohne Ton mit. */
  private muted = false;
  /** In dieser Runde schon einmal nach einem Fehler neu geladen */
  private reloaded = false;

  constructor(provider: AudioProvider, clock: Clock, events: PlaybackEvents) {
    this.provider = provider;
    this.clock = clock;
    this.events = events;
    provider.onError = (code) => {
      this.status = `Fehler ${code}`;
      if (code === PLAYER_BROKEN && this.round && this.playing && !this.reloaded) {
        this.reloaded = true;
        this.playing = false;
        void this.play(this.round, ++this.run);
        return;
      }
      if (this.round && this.unlocked) events.error(this.round.id, code);
    };
    setInterval(() => this.tick(), TICK_MS);
  }

  async mount(host: HTMLElement): Promise<void> {
    await this.provider.mount(host);
    this.mounted = true;
    this.settle();
  }

  /** Direkt aus einem Klick aufrufen. */
  async unlock(): Promise<void> {
    if (!this.mounted) return;
    if (this.unlocked) {
      this.setBlocked(false);
      if (this.playing) this.provider.seek(this.expected() + this.drift.lead);
      this.provider.play();
      return;
    }
    await this.provider.unlock();
    this.unlocked = true;
    if (this.muted && this.round && this.audio) {
      // Das Video lief schon stumm mit. Noch einmal laden, jetzt mit Ton.
      this.playing = false;
      this.muted = false;
      void this.play(this.round, ++this.run);
    }
    this.settle();
    this.events.changed();
  }

  setVolume(volume: number): void {
    // Vor dem Start bleibt der Player stumm, play() übernimmt die Lautstärke.
    this.volume = volume;
    if (this.playing && !this.muted) this.provider.setVolume(volume);
  }
  private volume = 1;

  /** Mit jedem neuen Zustand aufrufen. null hält die Wiedergabe an. */
  update(round: PublicRound | null, { audio = true, reveal = false } = {}): void {
    this.audio = audio;
    this.reveal = reveal;
    const active = round?.videoId ? round : null;
    const changed = active?.id !== this.round?.id;
    this.round = active;
    if (changed) {
      this.run++;
      this.waiters = [];
      this.playing = false;
      this.setBlocked(false);
      this.drift.reset();
      // Ein laufendes Freischalten nicht abbrechen: Startet der Host sofort, bliebe der Ton sonst gesperrt.
      if (this.unlocked || this.muted) this.provider.stop();
      this.muted = false;
      this.reloaded = false;
      this.status = active ? "lädt" : "aus";
      if (active) void this.play(active, this.run);
    }
    this.settle();
  }

  private settle(): void {
    this.waiters = this.waiters.filter((w) => {
      if (!w.check()) return true;
      w.resolve();
      return false;
    });
  }

  private when(check: () => unknown): Promise<void> {
    return new Promise((resolve) => {
      this.waiters.push({ check, resolve });
      this.settle();
    });
  }

  private expected(): number {
    return this.round!.startPos! + Math.max(0, this.clock.now() - (this.round!.startAt ?? Infinity)) / 1000;
  }

  private async play(round: PublicRound, run: number): Promise<void> {
    const stale = () => run !== this.run;
    await this.when(() => this.mounted && (this.unlocked || !this.audio || this.reveal));
    this.muted = !this.audio || !this.unlocked;
    const watchdog = setTimeout(() => !stale() && this.provider.status() === "stopped" && this.setBlocked(true), BLOCKED_MS * 2);
    const duration = await this.provider.load(round.videoId!);
    clearTimeout(watchdog);
    if (stale()) return;
    this.setBlocked(false);
    this.events.loaded(round.id, duration);
    await this.when(() => this.round!.startPos !== null);
    this.status = "puffert vor";
    await this.provider.prepare(this.expected());
    if (stale()) return;
    this.status = "bereit";
    this.events.ready(round.id);
    await this.when(() => this.round!.startAt !== null);
    const wait = this.round!.startAt! - this.clock.now() - this.drift.lead * 1000;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    else this.provider.seek(this.expected() + this.drift.lead);
    if (stale()) return;
    this.provider.setVolume(this.muted ? 0 : this.volume);
    this.provider.play();
    this.playing = true;
    this.lastPosition = -1;
    this.lastChange = performance.now();
    this.stalled = false;
  }

  private setBlocked(blocked: boolean): void {
    if (this.blocked === blocked) return;
    this.blocked = blocked;
    this.events.changed();
  }

  private tick(): void {
    if (!this.playing) return;
    const now = performance.now();
    const status = this.provider.status();
    this.status = status;
    if (status === "ended") return;
    if (status !== "playing") {
      if (status === "buffering") this.stalled = true;
      else if (now - this.lastChange > BLOCKED_MS) this.setBlocked(true);
      return;
    }
    // Der Player meldet seine Position stufenweise. Genau ist sie nur im Moment der Änderung.
    const position = this.provider.position();
    if (position === this.lastPosition) {
      if (now - this.lastChange > STALL_MS) this.stalled = true;
      return;
    }
    this.lastPosition = position;
    this.lastChange = now;
    this.setBlocked(false);
    if (this.stalled) {
      this.stalled = false;
      this.drift.disturbed(now);
    }
    const lead = this.drift.add(position - this.expected(), now);
    if (lead !== null) this.provider.seek(this.expected() + lead);
  }
}
