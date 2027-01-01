import { createHash, randomBytes } from "node:crypto";
import { t } from "../shared/i18n.ts";
import type { Playlist, Song } from "./catalog.ts";
import { normalize } from "./text.ts";
import type { YearLookup } from "./years.ts";

/**
 * Playlisten von einem Musikserver mit Subsonic- oder OpenSubsonic-Schnittstelle, etwa Navidrome.
 * Der Server fragt nur Titel, Interpret und Jahr ab. Die Musik holen sich die Geräte der Spieler direkt dort.
 */
export interface SubsonicOptions {
  url: string;
  user: string;
  password: string;
}

interface Entry {
  id: string;
  title?: string;
  artist?: string;
  displayArtist?: string;
  year?: number;
  duration?: number;
  suffix?: string;
  coverArt?: string;
  isVideo?: boolean;
}

/** Was Browser ohne Umwandlung abspielen. Umgewandelte Streams lassen sich meist nicht vorspulen. */
const PLAYABLE = new Set(["mp3", "m4a", "aac", "ogg", "oga", "opus", "flac", "wav"]);
const MIN_DURATION = 45;

export class Subsonic {
  private options: SubsonicOptions;
  private years: YearLookup | null;
  private log: (message: string) => void;

  constructor(options: SubsonicOptions, years: YearLookup | null, log: (message: string) => void = console.warn) {
    this.options = { ...options, url: options.url.replace(/\/+$/, "") };
    this.years = years;
    this.log = log;
  }

  /** Das Passwort steht nie im Link, nur ein Hash mit zufälligem Zusatz. Er öffnet trotzdem den Zugang dieses Benutzers. */
  private link(method: string, params: Record<string, string>): string {
    const salt = randomBytes(8).toString("hex");
    const token = createHash("md5").update(this.options.password + salt).digest("hex");
    return `${this.options.url}/rest/${method}.view?${new URLSearchParams({ u: this.options.user, t: token, s: salt, v: "1.16.1", c: "nostalgiq", ...params })}`;
  }

  private async call<T>(method: string, params: Record<string, string> = {}): Promise<T> {
    const response = await fetch(this.link(method, { f: "json", ...params }), { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const reply = ((await response.json()) as { "subsonic-response"?: { status: string; error?: { message?: string } } })["subsonic-response"];
    if (reply?.status !== "ok") throw new Error(reply?.error?.message ?? "unerwartete Antwort");
    return reply as T;
  }

  private song(entry: Entry): Song | null {
    const title = entry.title?.trim();
    const artist = (entry.displayArtist ?? entry.artist)?.trim();
    if (!title || !artist || entry.isVideo || !PLAYABLE.has((entry.suffix ?? "").toLowerCase()) || (entry.duration ?? 0) < MIN_DURATION) return null;
    return {
      id: `subsonic#${entry.id}`,
      identity: `${normalize(title).at(-1) ?? title}|${normalize(artist).at(-1) ?? artist}`,
      title,
      artist,
      year: entry.year ?? 0,
      videoId: `subsonic:${entry.id}`,
      startTime: 0,
      streamUrl: this.link("stream", { id: entry.id, format: "raw" }),
      coverUrl: entry.coverArt ? this.link("getCoverArt", { id: entry.coverArt, size: "600" }) : undefined,
    };
  }

  async load(): Promise<Playlist[]> {
    const { playlists } = await this.call<{ playlists?: { playlist?: { id: string; name: string }[] } }>("getPlaylists");
    const result: Playlist[] = [];
    for (const { id, name } of playlists?.playlist ?? []) {
      const { playlist } = await this.call<{ playlist?: { entry?: Entry[] } }>("getPlaylist", { id });
      const entries = playlist?.entry ?? [];
      const songs = entries.map((entry) => this.song(entry)).filter((song) => song !== null);
      if (songs.length < entries.length) this.log(`Musikserver, "${name}": ${entries.length - songs.length} Einträge ohne Titel, zu kurz oder nicht abspielbar, übersprungen`);
      const list: Playlist = { id: `subsonic:${id}`, name: t("Eigene: {name}", { name }), songs: songs.filter((s) => s.year) };
      result.push(list);
      for (const song of songs)
        this.years?.find(song.title, song.artist, (year) => {
          // Alben nennen oft das Jahr der Neuauflage, das frühere ist das richtige.
          const known = song.year;
          song.year = known ? Math.min(known, year) : year;
          if (!known) list.songs.push(song);
        });
    }
    return result;
  }
}
