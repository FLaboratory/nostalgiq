import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { Server } from "socket.io";
import { LANGUAGES, setLanguage, translatePage, type Language } from "../shared/i18n.ts";
import { lanName } from "./address.ts";
import { loadCatalog } from "./catalog.ts";
import { loadLists, readSources } from "./lists.ts";
import { DEFAULT_MAX_PLAYERS } from "./room.ts";
import { attachHub, parseHosts } from "./hub.ts";
import { contentPolicy } from "./security.ts";
import { Subsonic } from "./subsonic.ts";
import { YearLookup, yearsFrom } from "./years.ts";

const root = resolve(import.meta.dirname, "..");
const port = Number(process.env.PORT ?? 3000);
const production = process.env.NODE_ENV === "production" || process.argv.includes("--production");

const language = (process.env.GAME_LANGUAGE || "de") as Language;
if (!LANGUAGES.includes(language)) throw new Error(`GAME_LANGUAGE kennt nur ${LANGUAGES.join(" und ")}, nicht "${language}".`);
setLanguage(language);

const maxPlayers = Number(process.env.MAX_PLAYERS || DEFAULT_MAX_PLAYERS);
if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 100) throw new Error("MAX_PLAYERS muss eine ganze Zahl von 1 bis 100 sein.");

// Fremde Listen liegen nicht im Image, der Server lädt sie beim ersten Start selbst. Klappt das nicht, läuft das Spiel ohne sie an.
const sources = (await readSources()).filter((source) => source.atStart);
const loadMissing = async (): Promise<boolean> => {
  try {
    const added = await loadLists(resolve(root, "data"), sources, 2);
    if (added) console.log(`${added} Listen heruntergeladen.`);
    return true;
  } catch (error) {
    console.warn(`Weitere Songlisten nicht abrufbar, neuer Versuch in 5 Minuten: ${(error as Error).message}`);
    return false;
  }
};
const readCatalog = () => loadCatalog(resolve(root, "data/playlists"), process.env.OVERRIDES_FILE ?? resolve(root, "overrides.json"), console.warn, process.env.ALLOW_INDEXED === "1");
const complete = await loadMissing();
const catalog = readCatalog();
if (!complete) {
  const retry = setInterval(async () => {
    if (!(await loadMissing())) return;
    clearInterval(retry);
    catalog.splice(0, catalog.length, ...readCatalog(), ...catalog.filter((p) => p.id.startsWith("subsonic:")));
  }, 5 * 60_000);
  retry.unref();
}
if (!catalog.length) throw new Error("Keine Songlisten gefunden.");
console.log(`${catalog.length} Listen mit ${catalog.reduce((n, p) => n + p.songs.length, 0)} Songs geladen.`);

const policy = contentPolicy(process.env.SUBSONIC_URL);
let handler: RequestListener = (_req, res) => void res.writeHead(503).end();
const http = createServer((req, res) => {
  // Ohne Referrer lehnt YouTube die Wiedergabe mit Fehler 153 ab.
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  // Vite fügt beim Entwickeln eigene Skripte in die Seite ein.
  if (production) res.setHeader("Content-Security-Policy", policy);
  handler(req, res);
});

/** Für den Beitrittslink, wenn der Host die Seite über localhost geöffnet hat. 172.x ist meist Docker. */
let publicUrl = process.env.PUBLIC_URL?.replace(/\/+$/, "") || null;
async function findPublicUrl(): Promise<void> {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && a.family === "IPv4" && !a.internal && /^(192\.168|10)\./.test(a.address));
  publicUrl = lan ? `http://${(await lanName(lan.address)) ?? lan.address}:${port}` : null;
}
if (!publicUrl) {
  await findPublicUrl();
  // Das WLAN kann wechseln, während der Server läuft.
  setInterval(() => void findPublicUrl(), 60_000).unref();
}

const hostPassword = process.env.HOST_PASSWORD ?? "";
const hosts = parseHosts(hostPassword, process.env.HOST_USERS ?? "");
if (production && !hostPassword) console.warn("HOST_PASSWORD ist nicht gesetzt: Jeder, der die Seite erreicht, kann Räume erstellen.");

// Eigene Playlisten von einem Musikserver. Ist er nicht erreichbar, läuft das Spiel ohne sie weiter.
const { SUBSONIC_URL, SUBSONIC_USER, SUBSONIC_PASSWORD } = process.env;
if (SUBSONIC_URL) {
  if (!SUBSONIC_USER || !SUBSONIC_PASSWORD) throw new Error("Zu SUBSONIC_URL gehören auch SUBSONIC_USER und SUBSONIC_PASSWORD.");
  // Wer im Raum sitzt, bekommt Zugang zum Musikserver. Räume darf deshalb nicht jeder erstellen.
  if (!hostPassword) throw new Error("SUBSONIC_URL geht nur zusammen mit HOST_PASSWORD.");
  if (!/^https:/.test(SUBSONIC_URL)) console.warn("SUBSONIC_URL ist kein HTTPS. Läuft NostalgIQ über HTTPS, blockieren Browser die Musik.");
  const music = new Subsonic({ url: SUBSONIC_URL, user: SUBSONIC_USER, password: SUBSONIC_PASSWORD }, process.env.YEAR_LOOKUP === "0" ? null : new YearLookup({ contact: process.env.YEAR_LOOKUP_CONTACT, local: yearsFrom(catalog.flatMap((p) => p.songs)) }));
  const refresh = async () => {
    try {
      const own = await music.load();
      catalog.splice(0, catalog.length, ...catalog.filter((p) => !p.id.startsWith("subsonic:")), ...own);
      return own;
    } catch (error) {
      console.warn(`Musikserver nicht abrufbar: ${(error as Error).message}`);
      return null;
    }
  };
  void refresh().then((own) => own && console.log(`Musikserver: ${own.length} Playlisten mit ${own.reduce((n, p) => n + p.songs.length, 0)} Songs.`));
  setInterval(() => void refresh(), 10 * 60_000).unref();
}

attachHub(new Server(http, { maxHttpBufferSize: 16_384 }), catalog, {
  publicUrl: () => publicUrl,
  trustProxy: process.env.TRUST_PROXY === "1",
  hosts,
  maxPlayers,
});

if (production) {
  const { default: sirv } = await import("sirv");
  const serve = sirv(resolve(root, "dist"));
  const page = translatePage(readFileSync(resolve(root, "dist/index.html"), "utf8"));
  handler = (req, res) => {
    // /tv ist dieselbe Seite als Anzeige für den Fernseher.
    if (/^\/(index\.html|tv\/?)?(\?|$)/.test(req.url!))
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).end(page);
    else serve(req, res, () => void res.writeHead(404).end());
  };
} else {
  const { createServer: createVite } = await import("vite");
  // Vite lehnt fremde Hostnamen ab, der aus dem Beitrittslink muss durch.
  const allowedHosts = publicUrl ? [new URL(publicUrl).hostname] : [];
  const vite = await createVite({
    server: { middlewareMode: true, hmr: { server: http }, allowedHosts },
    appType: "spa",
    plugins: [{ name: "sprache", transformIndexHtml: translatePage }],
  });
  handler = vite.middlewares;
}

http.listen(port, () => console.log(`NostalgIQ: http://localhost:${port}${publicUrl ? `, für andere Geräte ${publicUrl}` : ""}`));
