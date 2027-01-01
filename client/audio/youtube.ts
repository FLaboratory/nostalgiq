import { t } from "../../shared/i18n.ts";
import type { AudioProvider, AudioStatus } from "./provider.ts";

/** Der benutzte Ausschnitt der YouTube IFrame API. */
interface YTPlayer {
  loadVideoById(id: string): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  mute(): void;
  unMute(): void;
  setVolume(volume: number): void;
  getPlayerState(): number;
  getCurrentTime(): number;
  getDuration(): number;
  /** Anteil des Videos, der ab der aktuellen Stelle durchgehend geladen ist */
  getVideoLoadedFraction(): number;
  getVideoUrl(): string;
}
interface YTApi {
  Player: new (element: HTMLElement, options: object) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;
/** Demovideo aus der Dokumentation der IFrame API, nur zum Freischalten des Tons */
const UNLOCK_VIDEO = "M7lc1UVf-VE";

const BUFFER_SECONDS = 5;
const BUFFER_WAIT_MS = 15_000;

function loadApi(): Promise<YTApi> {
  return new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => reject(new Error(t("YouTube ist nicht erreichbar.")));
    document.head.append(script);
  });
}

export class YouTubeProvider implements AudioProvider {
  onError: (code: number) => void = () => {};
  private player!: YTPlayer;
  private volume = 1;
  /** Jeder neue Ladevorgang macht wartende ältere ungültig. */
  private generation = 0;

  async mount(host: HTMLElement): Promise<void> {
    const api = await loadApi();
    const element = document.createElement("div");
    host.replaceChildren(element);
    await new Promise<void>((resolve, reject) => {
      setTimeout(() => reject(new Error(t("Der YouTube-Player antwortet nicht."))), 15_000);
      const player = new api.Player(element, {
        width: "100%",
        height: "100%",
        playerVars: {
          origin: location.origin,
          playsinline: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          rel: 0,
          iv_load_policy: 3,
        },
        events: {
          onReady: () => {
            this.player = player;
            resolve();
          },
          onError: (event: { data: number }) => this.onError(event.data),
        },
      });
    });
  }

  private async until(condition: () => boolean, timeout = Infinity): Promise<void> {
    const generation = this.generation;
    const end = performance.now() + timeout;
    while (!condition() && performance.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (generation !== this.generation) return new Promise(() => {});
    }
  }

  async unlock(): Promise<void> {
    this.generation++;
    this.player.unMute();
    // iOS ignoriert die Lautstärke, dort ist kurz ein Ton zu hören.
    this.player.setVolume(1);
    this.player.loadVideoById(UNLOCK_VIDEO);
    await this.until(() => this.player.getPlayerState() === PLAYING, 5000);
    this.player.pauseVideo();
  }

  async load(id: string): Promise<number> {
    this.generation++;
    this.player.mute();
    this.player.loadVideoById(id);
    await this.until(
      () => this.player.getPlayerState() === PLAYING && this.player.getVideoUrl().includes(id) && this.player.getDuration() > 0,
    );
    this.player.pauseVideo();
    return this.player.getDuration();
  }

  async prepare(position: number): Promise<void> {
    this.player.mute();
    this.player.seekTo(position, true);
    this.player.playVideo();
    await this.until(() => this.player.getPlayerState() === PLAYING && Math.abs(this.player.getCurrentTime() - position) < 3);
    this.player.pauseVideo();
    await this.until(() => this.player.getPlayerState() === PAUSED, 1000);
    this.player.seekTo(position, true);
    // Bereit ist das Gerät erst mit etwas Vorrat, sonst stockt es kurz nach dem gemeinsamen Start.
    const enough = Math.min(position + BUFFER_SECONDS, this.player.getDuration() - 1);
    await this.until(() => this.player.getVideoLoadedFraction() * this.player.getDuration() >= enough, BUFFER_WAIT_MS);
  }

  play(): void {
    this.setVolume(this.volume);
    this.player.playVideo();
  }

  stop(): void {
    this.generation++;
    this.player?.pauseVideo();
  }

  seek(position: number): void {
    this.player.seekTo(position, true);
  }

  position(): number {
    return this.player.getCurrentTime();
  }

  status(): AudioStatus {
    const state = this.player.getPlayerState();
    if (state === PLAYING) return "playing";
    if (state === BUFFERING) return "buffering";
    return state === ENDED ? "ended" : "stopped";
  }

  setVolume(volume: number): void {
    this.volume = volume;
    this.player?.setVolume(Math.round(volume * 100));
    if (volume > 0) this.player?.unMute();
    else this.player?.mute();
  }
}
