import { FileProvider } from "./file.ts";
import type { AudioProvider, AudioStatus } from "./provider.ts";
import { YouTubeProvider } from "./youtube.ts";

/** Wählt je Song den passenden Player: eigene Musik kommt als Adresse, alles andere ist eine YouTube-Kennung. */
export class MixedProvider implements AudioProvider {
  onError: (code: number) => void = () => {};
  private youtube = new YouTubeProvider();
  private file = new FileProvider();
  private current: AudioProvider = this.youtube;

  constructor() {
    for (const provider of [this.youtube, this.file])
      provider.onError = (code) => {
        if (provider === this.current) this.onError(code);
      };
  }

  async mount(host: HTMLElement): Promise<void> {
    await Promise.all([this.file.mount(), this.youtube.mount(host)]);
  }

  /** Beide im selben Tipp freischalten, sonst bliebe der zweite stumm. */
  async unlock(): Promise<void> {
    await Promise.all([this.file.unlock(), this.youtube.unlock()]);
  }

  load(id: string): Promise<number> {
    this.current.stop();
    this.current = /^https?:/.test(id) ? this.file : this.youtube;
    return this.current.load(id);
  }

  prepare(position: number): Promise<void> {
    return this.current.prepare(position);
  }
  play(): void {
    this.current.play();
  }
  stop(): void {
    this.current.stop();
  }
  seek(position: number): void {
    this.current.seek(position);
  }
  position(): number {
    return this.current.position();
  }
  status(): AudioStatus {
    return this.current.status();
  }
  setVolume(volume: number): void {
    this.current.setVolume(volume);
  }
}
