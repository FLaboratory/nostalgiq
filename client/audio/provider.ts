export type AudioStatus = "playing" | "buffering" | "stopped" | "ended";

/** Alles, was die Wiedergabe von einer Tonquelle braucht. Zeiten in Sekunden, Lautstärke 0 bis 1. */
export interface AudioProvider {
  mount(host: HTMLElement): Promise<void>;
  /** Muss direkt in einer Nutzergeste aufgerufen werden, damit der Browser später Ton erlaubt. */
  unlock(): Promise<void>;
  /** Lädt lautlos vor und liefert die Dauer. */
  load(mediaId: string): Promise<number>;
  /** Puffert einige Sekunden ab der Stelle und hält dort an. */
  prepare(position: number): Promise<void>;
  play(): void;
  stop(): void;
  seek(position: number): void;
  position(): number;
  status(): AudioStatus;
  setVolume(volume: number): void;
  onError: (code: number) => void;
}
