// Lädt die Songlisten in den Ständen aus lists.json neu nach data/ oder in den genannten Ordner. Läuft beim Bauen des Images.
// Listen mit "atStart" lädt erst der Server beim Start, mit --all kommen sie gleich mit.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { loadLists, readSources } from "./server/lists.ts";

const all = process.argv.includes("--all");
const target = process.argv.slice(2).find((arg) => arg !== "--all") ?? join(import.meta.dirname, "data");
const sources = (await readSources()).filter((source) => all || !source.atStart);
rmSync(target, { recursive: true, force: true });
console.log(`${await loadLists(target, sources)} Listen geladen`);
