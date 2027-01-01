import type { Song } from "./catalog.ts";
import { matchArtist, matchTitle, normalize } from "./text.ts";

/** Erlaubt ist eine Abfrage je Sekunde. */
const GAP_MS = 1100;
/** Der Dienst ist oft überlastet (503). So oft wird nachgefragt, mit wachsender Pause. */
const TRIES = 7;
const LONGEST_PAUSE_MS = 30_000;
const MIN_SCORE = 90;

interface Recording {
  score: number;
  title: string;
  disambiguation?: string;
  "first-release-date"?: string;
  "artist-credit"?: { name: string }[];
}

/** "Song (Remastered 2011)" und "Song - Live" ohne den Zusatz */
const plain = (title: string): string => title.replace(/\s*[([].*$/, "").replace(/\s+-\s+.*$/, "") || title;

/** Sucht das Jahr zuerst in den mitgelieferten Listen: sofort, ohne Netz und für die meisten bekannten Songs. */
export function yearsFrom(songs: Song[]): (title: string, artist: string) => number | undefined {
  const index = new Map<string, Song[]>();
  for (const song of songs)
    for (const key of normalize(plain(song.title))) index.set(key, [...(index.get(key) ?? []), song]);
  return (title, artist) => {
    const years = normalize(plain(title))
      .flatMap((key) => index.get(key) ?? [])
      .filter((song) => matchArtist(artist, song.artist))
      .map((song) => song.year);
    return years.length ? Math.min(...years) : undefined;
  };
}

/** Schlägt bei MusicBrainz nach, wann ein Song zum ersten Mal erschienen ist. Läuft gemächlich im Hintergrund. */
export class YearLookup {
  private known = new Map<string, number | null>();
  private queue: { title: string; artist: string; key: string }[] = [];
  private waiting = new Map<string, ((year: number) => void)[]>();
  private running = false;
  private base: string;
  private gap: number;
  private agent: string;
  private local: (title: string, artist: string) => number | undefined;

  /** contact: E-Mail oder Website des Betreibers, MusicBrainz bittet darum */
  constructor({ contact = "", base = "https://musicbrainz.org/ws/2", gap = GAP_MS, local = (() => undefined) as YearLookup["local"] } = {}) {
    this.local = local;
    this.base = base;
    this.gap = gap;
    this.agent = `music-quiz/1.0${contact ? ` ( ${contact.replace(/[^\x20-\x7e]/g, "")} )` : ""}`;
  }

  /** Ruft found auf, sobald ein Jahr bekannt ist. Ohne Treffer, zum Beispiel bei eigenen Stücken, passiert nichts. */
  find(title: string, artist: string, found: (year: number) => void): void {
    const key = `${title}|${artist}`;
    const year = this.local(title, artist) ?? this.known.get(key);
    if (year) return found(year);
    if (year === null) return;
    const waiting = this.waiting.get(key);
    if (waiting) return void waiting.push(found);
    this.waiting.set(key, [found]);
    this.queue.push({ title, artist, key });
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    for (let job = this.queue.shift(); job; job = this.queue.shift()) {
      const year = await this.askPatiently(job.title, job.artist);
      const waiting = this.waiting.get(job.key) ?? [];
      this.waiting.delete(job.key);
      // undefined heißt, der Dienst war nicht erreichbar: beim nächsten Laden der Playlist noch einmal
      if (year !== undefined) this.known.set(job.key, year);
      if (year) for (const found of waiting) found(year);
      await this.pause(this.gap);
    }
    this.running = false;
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms).unref());
  }

  private async askPatiently(title: string, artist: string): Promise<number | null | undefined> {
    for (let i = 0; i < TRIES; i++) {
      try {
        return await this.ask(title, artist);
      } catch {
        if (i < TRIES - 1) await this.pause(Math.min(LONGEST_PAUSE_MS, this.gap * 2 ** i));
      }
    }
    return undefined;
  }

  private async ask(title: string, artist: string): Promise<number | null> {
    const quote = (text: string) => `"${text.replace(/["\\]/g, " ")}"`;
    const plainTitle = plain(title);
    const params = new URLSearchParams({ query: `recording:${quote(plainTitle)} AND artist:${quote(artist)}`, fmt: "json", limit: "50" });
    const response = await fetch(`${this.base}/recording?${params}`, { headers: { "User-Agent": this.agent }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { recordings = [] } = (await response.json()) as { recordings?: Recording[] };
    const years = recordings
      .filter((r) => r.score >= MIN_SCORE && matchTitle(r.title, plainTitle) && matchArtist((r["artist-credit"] ?? []).map((c) => c.name).join(", "), artist))
      .map((r) => Number(r["first-release-date"]?.slice(0, 4)))
      .filter((year) => year >= 1900 && year <= new Date().getFullYear());
    return years.length ? Math.min(...years) : null;
  }
}
