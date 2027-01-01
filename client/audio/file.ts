import type { AudioProvider, AudioStatus } from "./provider.ts";

const BUFFER_SECONDS = 5;
const BUFFER_WAIT_MS = 15_000;
/** Wie "Video nicht gefunden" bei YouTube: Der Song wird für alle ersetzt. */
const NOT_PLAYABLE = 100;
/** Kurze Stille als WAV, um den Ton mit dem Tipp auf "Bereit" freizuschalten */
const SILENCE = "data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA";

/** Spielt Musik von einem eigenen Musikserver. Die Kennung ist die vollständige Adresse. */
export class FileProvider implements AudioProvider {
  onError: (code: number) => void = () => {};
  private audio = new Audio();
  private generation = 0;
  private loading = false;

  async mount(): Promise<void> {
    this.audio.preload = "auto";
    this.audio.addEventListener("error", () => {
      if (!this.loading) return;
      this.loading = false;
      this.onError(NOT_PLAYABLE);
    });
  }

  private async until(condition: () => boolean, timeout = Infinity): Promise<void> {
    const generation = this.generation;
    const end = performance.now() + timeout;
    while (!condition() && performance.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (generation !== this.generation) return new Promise(() => {});
    }
  }

  async unlock(): Promise<void> {
    this.generation++;
    this.audio.muted = false;
    this.audio.src = SILENCE;
    await this.audio.play().catch(() => {});
    this.audio.pause();
  }

  async load(url: string): Promise<number> {
    this.generation++;
    this.loading = true;
    this.audio.pause();
    this.audio.src = url;
    this.audio.load();
    await this.until(() => this.audio.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(this.audio.duration));
    return this.audio.duration;
  }

  async prepare(position: number): Promise<void> {
    this.audio.currentTime = position;
    const enough = Math.min(position + BUFFER_SECONDS, this.audio.duration - 1);
    const buffered = () => {
      const { buffered, seeking } = this.audio;
      if (seeking) return false;
      for (let i = 0; i < buffered.length; i++) if (buffered.start(i) <= position + 0.1 && buffered.end(i) >= enough) return true;
      return false;
    };
    await this.until(buffered, BUFFER_WAIT_MS);
  }

  play(): void {
    // Verweigert der Browser den Ton, bleibt der Zustand "stopped", und der Knopf "Ton einschalten" erscheint.
    void this.audio.play().catch(() => {});
  }

  stop(): void {
    this.generation++;
    this.loading = false;
    this.audio.pause();
  }

  seek(position: number): void {
    this.audio.currentTime = position;
  }

  position(): number {
    return this.audio.currentTime;
  }

  status(): AudioStatus {
    if (this.audio.ended) return "ended";
    if (this.audio.paused) return "stopped";
    return this.audio.seeking || this.audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA ? "buffering" : "playing";
  }

  setVolume(volume: number): void {
    this.audio.volume = volume;
    this.audio.muted = volume === 0;
  }
}
