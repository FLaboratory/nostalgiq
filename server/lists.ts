import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/** Eintrag in lists.json. Mit atStart kommen die Listen nicht ins Image, sondern lädt sie jeder Server selbst. */
export interface Source {
  repo: string;
  commit: string;
  atStart?: boolean;
  lists: Record<string, string>;
  files?: Record<string, string>;
}

const root = resolve(import.meta.dirname, "..");
export const readSources = async (): Promise<Source[]> => JSON.parse(await readFile(join(root, "lists.json"), "utf8")) as Source[];

async function download(url: string, tries: number, get: typeof fetch): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await get(url, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt >= tries) throw new Error(`${url}: ${(error as Error).message}`);
      await new Promise((done) => setTimeout(done, 2000 * attempt));
    }
  }
}

/**
 * Lädt die Listen, die im Verzeichnis data/playlists/playlists.csv noch fehlen, und trägt sie dort ein.
 * Erst wenn alles da ist, wird geschrieben, das Verzeichnis zuletzt: Ein Abbruch hinterlässt keine halben Listen.
 * Gibt die Zahl der neuen Listen zurück.
 */
export async function loadLists(dataDir: string, sources: Source[], tries = 4, get: typeof fetch = fetch): Promise<number> {
  const indexPath = join(dataDir, "playlists/playlists.csv");
  const index = (await readFile(indexPath, "utf8").catch(() => "File,Game")).trim().split(/\r?\n/);
  const known = new Set(index.map((line) => line.split(",")[0]));
  const wanted: [path: string, url: string][] = [];
  let added = 0;
  for (const { repo, commit, lists, files = {} } of sources) {
    const missing = Object.entries(lists).filter(([file]) => !known.has(file));
    if (!missing.length) continue;
    const at = (file: string) => `https://raw.githubusercontent.com/${repo}/${commit}/${file}`;
    for (const [file, name] of missing) {
      wanted.push([`playlists/${file}`, at(file)]);
      index.push(`${file},${name}`);
    }
    for (const [file, path] of Object.entries(files)) wanted.push([path, at(file)]);
    added += missing.length;
  }
  if (!added) return 0;
  const loaded = await Promise.all(wanted.map(async ([path, url]) => [path, await download(url, tries, get)] as const));
  await mkdir(join(dataDir, "playlists"), { recursive: true });
  for (const [path, content] of loaded) await writeFile(join(dataDir, path), content);
  await writeFile(indexPath, `${index.join("\n")}\n`);
  return added;
}
