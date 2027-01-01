import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "csv-parse/sync";
import { LEVELS, type Level } from "../shared/protocol.ts";
import { normalize } from "./text.ts";

export interface Song {
  /** "<Datei>#<Kartennummer>", zugleich der Schlüssel in overrides.json */
  id: string;
  /** gleich für denselben Song in mehreren Listen */
  identity: string;
  title: string;
  artist: string;
  year: number;
  /** YouTube-Kennung, bei eigener Musik "subsonic:<ID>" */
  videoId: string;
  /** nur bei eigener Musik: Adressen auf dem Musikserver */
  streamUrl?: string;
  coverUrl?: string;
  /** Startzeit aus dem Link in Sekunden */
  startTime: number;
  refrains?: Refrain[];
  /** In Deutschland als jugendgefährdend indiziert, Spalte "Indexed" in der Liste */
  indexed?: boolean;
  /** Schwierigkeit aus data/difficulty.json, ohne Eintrag gilt DEFAULT_LEVEL */
  level?: Level;
}

/** Länge einer Fassung und Beginn ihres ersten Refrains, beides in Sekunden */
export type Refrain = [duration: number, start: number];

export interface Playlist {
  id: string;
  name: string;
  songs: Song[];
}

export type Override = Partial<{
  title: string;
  artist: string;
  year: number;
  url: string;
  skip: boolean;
  indexed: boolean;
  /** nur mit einem Dateinamen als Schlüssel: Titel und Interpret der ganzen Liste vertauschen */
  swapTitleArtist: boolean;
}>;
export type Overrides = Record<string, Override>;
type Log = (message: string) => void;

const VIDEO_ID = /^[\w-]{11}$/;
const SECONDS: Record<string, number> = { h: 3600, m: 60, s: 1 };

/** "75", "75s" oder "1m15s" */
const seconds = (text: string): number =>
  /^\d+$/.test(text) ? Number(text) : [...text.matchAll(/(\d+)([hms])/g)].reduce((sum, [, n, unit]) => sum + Number(n) * SECONDS[unit!]!, 0);

/** Kennt youtu.be/ID, …youtube.com/watch?v=ID und …youtube.com/embed|shorts|live/ID. */
export function videoFromLink(link: string): { videoId: string; startTime: number } | null {
  if (!URL.canParse(link)) return null;
  const { hostname, pathname, searchParams } = new URL(link);
  const [first = "", second = ""] = pathname.slice(1).split("/");
  const site = hostname.split(".").slice(-2).join(".");
  let videoId = "";
  if (site === "youtu.be") videoId = first;
  else if (site === "youtube.com" || site === "youtube-nocookie.com")
    videoId = ["embed", "shorts", "live"].includes(first) ? second : (searchParams.get("v") ?? "");
  return VIDEO_ID.test(videoId) ? { videoId, startTime: seconds(searchParams.get("t") ?? searchParams.get("start") ?? "") } : null;
}

const readCsv = (text: string): Record<string, string>[] =>
  parse(text, { columns: true, bom: true, trim: true, skip_empty_lines: true, relax_column_count: true });

/** corrections gelten für ein Video in jeder Liste, overrides für eine Karte und gehen vor. */
export function importSongs(file: string, csv: string, overrides: Overrides, log: Log, corrections: Overrides = {}): Song[] {
  const songs: Song[] = [];
  const seen = new Set<string>();
  const [titleColumn, artistColumn] = (overrides[file] ?? corrections[file])?.swapTitleArtist ? ["Artist", "Title"] : ["Title", "Artist"];
  for (const [index, row] of readCsv(csv).entries()) {
    const card = row["Card#"];
    const id = `${file}#${card}`;
    const skip = (reason: string) => log(`${file}, Datensatz ${index + 1} (Karte ${card || "?"}): ${reason}, übersprungen`);
    if (!card) {
      skip("Kartennummer fehlt");
      continue;
    }
    const original = videoFromLink(row.URL ?? "")?.videoId;
    const override: Override = { ...(original && corrections[original]), ...overrides[id] };
    if (override.skip) {
      skip("gesperrt");
      continue;
    }
    const title = override.title ?? row[titleColumn!] ?? "";
    const artist = override.artist ?? row[artistColumn!] ?? "";
    const year = String(override.year ?? row.Year ?? "");
    const link = videoFromLink(override.url ?? row.URL ?? "");
    if (!title || !artist) skip("Titel oder Interpret fehlt");
    else if (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > new Date().getFullYear() + 1)
      skip(`ungültiges Jahr "${year}"`);
    else if (!link) skip(`ungültiger YouTube-Link "${override.url ?? row.URL ?? ""}"`);
    else if (seen.has(id)) skip("Kartennummer doppelt");
    else {
      seen.add(id);
      const identity = `${normalize(title).at(-1) ?? title}|${normalize(artist).at(-1) ?? artist}`;
      const indexed = override.indexed ?? /^(1|x|ja|yes|true)$/i.test(row.Indexed ?? "");
      songs.push({ id, identity, title, artist, year: Number(year), ...link, ...(indexed && { indexed }) });
    }
  }
  return songs;
}

function readJson<T extends object>(path: string, log: Log): T | Record<string, never> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`${path} ist nicht lesbar: ${(error as Error).message}`);
    return {};
  }
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    log(`${path} ist kein gültiges JSON und wird ignoriert: ${(error as Error).message}`);
    return {};
  }
}

/** Als indiziert markierte Songs bleiben draußen, solange allowIndexed nicht gesetzt ist. */
export function loadCatalog(dir: string, overridesPath: string, log: Log = console.warn, allowIndexed = false): Playlist[] {
  const overrides: Overrides = readJson<Overrides>(overridesPath, log);
  const corrections: Overrides = readJson<Overrides>(join(dir, "../corrections.json"), log);
  const refrains: Record<string, Refrain[]> = readJson<Record<string, Refrain[]>>(join(dir, "../refrains.json"), log);
  const difficulty: Record<string, unknown> = readJson<Record<string, unknown>>(join(dir, "../difficulty.json"), log);
  const playlists: Playlist[] = [];
  const known = new Set<string>();
  let hidden = 0;
  for (const { File: file, Game: name } of readCsv(readFileSync(join(dir, "playlists.csv"), "utf8"))) {
    if (!file || !/^[\w-]+\.csv$/.test(file)) {
      log(`playlists.csv: ungültiger Dateiname "${file}", übersprungen`);
      continue;
    }
    try {
      const all = importSongs(file, readFileSync(join(dir, file), "utf8"), overrides, log, corrections);
      for (const id of [file, ...all.map((s) => s.id)]) known.add(id);
      const songs = all.filter((s) => allowIndexed || !s.indexed);
      hidden += all.length - songs.length;
      for (const song of songs) {
        song.refrains = refrains[song.videoId];
        song.level = LEVELS.find((level) => level === difficulty[song.videoId]);
      }
      if (songs.length) playlists.push({ id: file, name: name || file, songs });
      else log(`${file}: keine gültigen Songs`);
    } catch (error) {
      log(`${file}: nicht lesbar, übersprungen: ${(error as Error).message}`);
    }
  }
  // Dasselbe Lied mit einem anderen Video bekommt die leichteste bekannte Stufe. Der Refrain liegt je Video woanders.
  const levels = new Map<string, Level>();
  const songs = playlists.flatMap((p) => p.songs);
  for (const { identity, level } of songs) if (level) levels.set(identity, Math.min(level, levels.get(identity) ?? level) as Level);
  for (const song of songs) song.level ??= levels.get(song.identity);
  if (hidden) log(`${hidden} als indiziert markierte Songs ausgelassen. ALLOW_INDEXED=1 lässt sie zu, nur für Runden mit Erwachsenen.`);
  for (const [id, override] of Object.entries(overrides))
    if (!override.skip && !known.has(id)) log(`overrides.json: "${id}" passt zu keiner Liste und keinem gültigen Song`);
  return playlists;
}
