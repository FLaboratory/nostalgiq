import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import type { Server, Socket } from "socket.io";
import { DECADES, decadeOf, DEFAULT_LEVEL, FIELDS, LEVELS, LIMITS, type Answer, type Field, type Level, type ListInfo, type ServerConfig, type Session, type Settings } from "../shared/protocol.ts";
import { listName, t } from "../shared/i18n.ts";
import type { Playlist } from "./catalog.ts";
import { GameError, Room, type Player, type Screen } from "./room.ts";
import { addressGroup } from "./security.ts";

const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_ROOMS = 500;
const EMPTY_ROOM_MS = 5 * 60_000;
/** In einer Pause schlafen auch mal alle Handys ein. */
const PAUSED_ROOM_MS = 60 * 60_000;
/** Neue Räume und Fehlversuche beim Beitreten je Adresse und Minute */
const ATTEMPTS_PER_MINUTE = 30;
const MESSAGES_PER_SECOND = 50;
/** Gleichzeitige Verbindungen je Adresse. Großzügig, denn in einem WLAN haben alle dieselbe. */
const CONNECTIONS_PER_ADDRESS = 100;
/** Änderungen in so kurzer Folge gehen zusammen hinaus, etwa wenn viele gleichzeitig abstimmen. */
const STATE_GAP_MS = 50;

export const serverNow = (): number => performance.timeOrigin + performance.now();

// --- Prüfung der Eingaben ----------------------------------------------------

type Raw = Record<string, unknown>;
const invalid = (): never => {
  throw new GameError(t("Ungültige Eingabe."));
};
const asString = (value: unknown, max: number): string =>
  typeof value === "string" && value.length <= max ? value : invalid();
const asInt = (value: unknown, min: number, max: number): number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : invalid();
const oneOf = <T>(value: unknown, options: readonly T[]): T => (options.includes(value as T) ? (value as T) : invalid());
const uniqueList = (value: unknown, max: number): unknown[] =>
  Array.isArray(value) && value.length >= 1 && value.length <= max && new Set(value).size === value.length ? value : invalid();

export function parseName(value: unknown): string {
  const name = asString(value, 200)
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name || name.length > LIMITS.nameLength) throw new GameError(t("Der Name braucht 1 bis {max} Zeichen.", { max: LIMITS.nameLength }));
  return name;
}

function parseAnswer(value: unknown): Answer {
  if (typeof value !== "object" || value === null) return invalid();
  const raw = value as Raw;
  return {
    title: asString(raw.title, LIMITS.answerLength),
    artist: asString(raw.artist, LIMITS.answerLength),
    year: asString(raw.year, 10),
  };
}

export function parseSettings(raw: Raw): Settings {
  return {
    lists: uniqueList(raw.lists, 100).map((id) => asString(id, 100)),
    decades: uniqueList(raw.decades, DECADES.length).map((d) => oneOf(d, DECADES)),
    levels: uniqueList(raw.levels, LEVELS.length).map((l) => oneOf(l, LEVELS)),
    rounds: asInt(raw.rounds, ...LIMITS.rounds),
    answerTime: asInt(raw.answerTime, ...LIMITS.answerTime),
    fields: uniqueList(raw.fields, FIELDS.length).map((f) => oneOf<Field>(f, FIELDS)),
    audio: oneOf(raw.audio, ["all", "tvs", "host"] as const),
    scoring: oneOf(raw.scoring, ["speed", "best", "all"] as const),
    start: oneOf(raw.start, ["random", "fixed", "chorus"] as const),
    awards: oneOf(raw.awards, [true, false] as const),
  };
}

// --- Verbindung zwischen Sockets und Räumen ------------------------------------

interface Seat {
  room: Room;
  player: Player;
}

/** Vergleicht Hashes, damit die Antwortzeit nichts über das Passwort verrät. */
function samePassword(a: string, b: string): boolean {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}

export interface Host {
  name: string;
  password: string;
}

/** HOST_PASSWORD gehört dem Betreiber, HOST_USERS vergibt weitere Zugänge: "Anna:Passwort,Ben:Passwort" */
export function parseHosts(ownPassword: string, users: string): Host[] {
  const hosts = ownPassword ? [{ name: "Betreiber", password: ownPassword }] : [];
  for (const entry of users.split(",").map((text) => text.trim()).filter(Boolean)) {
    const colon = entry.indexOf(":");
    const name = entry.slice(0, Math.max(0, colon)).trim();
    const password = entry.slice(colon + 1).trim();
    // Der Eintrag selbst darf nicht ins Log, er enthält ein Passwort.
    if (!name || !password) throw new Error("HOST_USERS erwartet Einträge der Form Name:Passwort, getrennt durch Kommas.");
    if (password.length < 8) throw new Error(`HOST_USERS: Das Passwort von ${name} braucht mindestens 8 Zeichen.`);
    if (hosts.some((h) => h.name === name)) throw new Error(`HOST_USERS: ${name} kommt doppelt vor.`);
    if (hosts.some((h) => h.password === password)) throw new Error(`HOST_USERS: ${name} hat dasselbe Passwort wie jemand anderes.`);
    hosts.push({ name, password });
  }
  if (hosts.length && !ownPassword) throw new Error("HOST_USERS geht nur zusammen mit HOST_PASSWORD.");
  return hosts;
}

export interface HubOptions {
  publicUrl: () => string | null;
  trustProxy: boolean;
  /** Nur wer eines der Passwörter kennt, darf Räume erstellen. Leer: jeder darf. */
  hosts: Host[];
  maxPlayers: number;
}

/** Wie viele Songs eine Liste je Jahrzehnt und Stufe hat. Die Lobby zählt daraus zusammen, was die Filter übrig lassen. */
export const countSongs = (songs: { year: number; level?: Level }[]): number[][] =>
  DECADES.map((decade) => LEVELS.map((level) => songs.filter((s) => decadeOf(s.year) === decade && (s.level ?? DEFAULT_LEVEL) === level).length));

export function attachHub(io: Server, catalog: Playlist[], { publicUrl, trustProxy, hosts, maxPlayers }: HubOptions): void {
  const rooms = new Map<string, Room>();
  // Eigene Playlisten kommen und gehen, während der Server läuft.
  const lists = (): ListInfo[] => catalog.filter((p) => p.songs.length).map((p) => ({ id: p.id, name: listName(p.name), counts: countSongs(p.songs) }));
  const attempts = new Map<string, number>();
  /** ID des Spielers oder Fernsehers -> derzeit gültiger Socket */
  const sockets = new Map<string, Socket>();

  setInterval(() => {
    for (const [code, room] of rooms) {
      room.sweep();
      const empty = room.emptySince();
      if (empty !== null && serverNow() - empty > (room.paused ? PAUSED_ROOM_MS : EMPTY_ROOM_MS)) {
        room.close();
        rooms.delete(code);
      }
    }
  }, 1000).unref();
  setInterval(() => attempts.clear(), 60_000).unref();

  function createRoom(): Room {
    if (rooms.size >= MAX_ROOMS) throw new GameError(t("Der Server ist voll. Versuche es später noch einmal."));
    let code: string;
    do code = Array.from({ length: 5 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
    while (rooms.has(code));
    const each = (event: string, payload: (id: string) => unknown) => {
      for (const d of [...room.players.values(), ...room.screens.values()]) if (d.connected) sockets.get(d.id)?.emit(event, payload(d.id));
    };
    let sent = 0;
    let waiting = false;
    const send = () => {
      waiting = false;
      sent = serverNow();
      each("state", (id) => room.stateFor(id));
    };
    const hooks = {
      now: serverNow,
      changed: () => {
        if (waiting) return;
        const wait = sent + STATE_GAP_MS - serverNow();
        if (wait <= 0) return send();
        waiting = true;
        setTimeout(send, wait);
      },
      notice: (text: string) => each("notice", () => text),
    };
    const room = new Room(code, catalog, hooks, maxPlayers);
    rooms.set(code, room);
    return room;
  }

  const addressOf = (headers: IncomingHttpHeaders, direct: string): string => {
    const forwarded = trustProxy ? String(headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim() : "";
    return addressGroup(forwarded || direct);
  };

  const connections = new Map<string, number>();
  const maxConnections = Math.max(CONNECTIONS_PER_ADDRESS, maxPlayers * 2);
  io.engine.on("connection", (raw: { request: IncomingMessage; remoteAddress: string; close(): void; once(event: "close", listener: () => void): void }) => {
    const address = addressOf(raw.request.headers, raw.remoteAddress);
    const count = (connections.get(address) ?? 0) + 1;
    connections.set(address, count);
    raw.once("close", () => {
      const left = connections.get(address)! - 1;
      if (left) connections.set(address, left);
      else connections.delete(address);
    });
    if (count > maxConnections) raw.close();
  });

  io.on("connection", (socket) => {
    let seat: Seat | null = null;
    let watching: { room: Room; screen: Screen } | null = null;
    let budget = MESSAGES_PER_SECOND * 2;
    let refilled = serverNow();
    const address = addressOf(socket.handshake.headers, socket.handshake.address);

    const countAttempt = () => {
      const count = (attempts.get(address) ?? 0) + 1;
      attempts.set(address, count);
      if (count > ATTEMPTS_PER_MINUTE) throw new GameError(t("Zu viele Versuche. Warte eine Minute."));
    };

    const on = (event: string, handler: (raw: Raw) => object | void) => {
      socket.on(event, (...args: unknown[]) => {
        const reply = typeof args.at(-1) === "function" ? (args.pop() as (value: object) => void) : () => {};
        const now = serverNow();
        budget = Math.min(MESSAGES_PER_SECOND * 2, budget + ((now - refilled) / 1000) * MESSAGES_PER_SECOND);
        refilled = now;
        if (budget < 1) return reply({ ok: false, error: t("Zu viele Anfragen.") });
        budget--;
        const raw = typeof args[0] === "object" && args[0] !== null ? (args[0] as Raw) : {};
        try {
          reply({ ok: true, ...handler(raw) });
        } catch (error) {
          if (!(error instanceof GameError)) console.error(`Fehler bei "${event}":`, error);
          reply({ ok: false, error: error instanceof GameError ? error.message : t("Interner Fehler.") });
        }
      });
    };
    const onSeat = (event: string, handler: (seat: Seat, raw: Raw) => void) =>
      on(event, (raw) => handler(seat ?? invalid(), raw));
    /** Meldungen des Players, von Spielern und Fernsehern */
    const onDevice = (event: string, handler: (room: Room, id: string, raw: Raw) => void) =>
      on(event, (raw) => {
        if (watching) handler(watching.room, watching.screen.id, raw);
        else if (seat) handler(seat.room, seat.player.id, raw);
        else invalid();
      });

    const session = ({ room, player }: Seat): Session => ({ code: room.code, token: player.token, lists: lists(), publicUrl: publicUrl() });

    const takeOver = (id: string) => {
      const previous = sockets.get(id);
      sockets.set(id, socket);
      if (previous && previous !== socket) {
        previous.emit("replaced");
        previous.disconnect();
      }
    };

    const sit = (room: Room, player: Player): Session => {
      seat = { room, player };
      takeOver(player.id);
      room.setConnected(player, true);
      // Der Client braucht den Zustand vor der Antwort auf seine Anfrage.
      socket.emit("state", room.stateFor(player.id));
      return session(seat);
    };

    const findRoom = (raw: Raw): Room => {
      const room = rooms.get(asString(raw.code, 20).trim().toUpperCase());
      if (room) return room;
      countAttempt();
      throw new GameError(t("Diesen Raum gibt es nicht."));
    };
    const giveUpSeat = () => {
      if (!seat) return;
      const { room, player } = seat;
      seat = null;
      sockets.delete(player.id);
      room.removePlayer(player.id);
    };
    /** Wer von der Startseite kommt, weiß nichts von einem Platz auf dieser Verbindung: Die Antwort darauf ging verloren. */
    const startOver = () => {
      giveUpSeat();
      if (!watching) return;
      sockets.delete(watching.screen.id);
      watching.room.setScreenConnected(watching.screen, false);
      watching = null;
    };

    socket.emit("config", { hostPassword: hosts.length > 0 } satisfies ServerConfig);
    on("time", () => ({ time: serverNow() }));
    on("create", (raw) => {
      const name = parseName(raw.name);
      countAttempt();
      const password = asString(raw.password ?? "", 200);
      const host = hosts.filter((h) => samePassword(password, h.password))[0];
      if (hosts.length && !host) throw new GameError(t("Das Host-Passwort stimmt nicht."));
      startOver();
      const room = createRoom();
      if (host) console.log(`Raum erstellt mit dem Zugang: ${host.name}`);
      return sit(room, room.addPlayer(name));
    });
    on("join", (raw) => {
      const name = parseName(raw.name);
      const room = findRoom(raw);
      startOver();
      return sit(room, room.addPlayer(name));
    });
    on("rejoin", (raw) => {
      const token = asString(raw.token, 100);
      const room = rooms.get(asString(raw.code, 20));
      const player = room && [...room.players.values()].find((p) => p.token === token);
      if (player) {
        if (seat?.player !== player) startOver();
        return sit(room, player);
      }
      countAttempt();
      return { gone: true };
    });
    on("watch", (raw) => {
      const token = asString(raw.token ?? "", 100);
      const room = findRoom(raw);
      startOver();
      const screen = [...room.screens.values()].find((s) => s.token === token) ?? room.addScreen();
      watching = { room, screen };
      takeOver(screen.id);
      room.setScreenConnected(screen, true);
      socket.emit("state", room.stateFor(screen.id));
      return { code: room.code, token: screen.token, lists: [], publicUrl: publicUrl() } satisfies Session;
    });
    onSeat("leave", giveUpSeat);

    onSeat("settings", ({ room, player }, raw) => room.updateSettings(player.id, parseSettings(raw)));
    onSeat("ready", ({ room, player }, raw) => room.setReady(player.id, raw.ready === true));
    onSeat("start", ({ room, player }) => room.start(player.id));
    onSeat("skipWait", ({ room, player }) => room.skipWait(player.id));
    onSeat("next", ({ room, player }) => room.next(player.id));
    onSeat("pause", ({ room, player }) => room.pause(player.id));
    onSeat("abort", ({ room, player }) => room.abort(player.id));
    onSeat("again", ({ room, player }) => room.again(player.id));
    onSeat("vote", ({ room, player }, raw) =>
      room.vote(player.id, asString(raw.playerId, 20), oneOf<Field>(raw.field, FIELDS), oneOf(raw.correct, [true, false, null])),
    );

    const roundId = (raw: Raw) => asInt(raw.roundId, 1, Number.MAX_SAFE_INTEGER);
    onDevice("loaded", (room, id, raw) => {
      const { duration } = raw;
      if (typeof duration !== "number" || !(duration >= 10 && duration <= 6 * 3600)) return invalid();
      room.loaded(id, roundId(raw), duration);
    });
    onDevice("mediaReady", (room, id, raw) => room.mediaReady(id, roundId(raw)));
    onDevice("mediaError", (room, id, raw) => {
      oneOf(raw.code, [2, 5, 100, 101, 150]);
      room.mediaError(id, roundId(raw));
    });
    onSeat("draft", ({ room, player }, raw) => room.draft(player.id, roundId(raw), parseAnswer(raw.answer)));
    onSeat("submit", ({ room, player }, raw) => room.submit(player.id, roundId(raw), parseAnswer(raw.answer)));

    socket.on("disconnect", () => {
      if (watching && sockets.get(watching.screen.id) === socket) {
        sockets.delete(watching.screen.id);
        watching.room.setScreenConnected(watching.screen, false);
      }
      if (!seat || sockets.get(seat.player.id) !== socket) return;
      sockets.delete(seat.player.id);
      seat.room.setConnected(seat.player, false);
    });
  });
}
