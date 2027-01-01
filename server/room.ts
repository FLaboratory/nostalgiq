import { randomInt, randomUUID } from "node:crypto";
import {
  type Award,
  DECADES,
  decadeOf,
  DEFAULT_LEVEL,
  emptyAnswer,
  FIELDS,
  hasAudio,
  LEVELS,
  LIMITS,
  type Answer,
  type Field,
  type Phase,
  type Points,
  type RoomState,
  type Settings,
  type Votes,
} from "../shared/protocol.ts";
import { t } from "../shared/i18n.ts";
import type { Playlist, Refrain, Song } from "./catalog.ts";
import { findAwards, type PlayedRound } from "./awards.ts";
import { scoreRound, verdict, type Entry } from "./scoring.ts";

export const TIMING = {
  /** so lange wartet die Runde auf langsame Geräte, der Host kann abkürzen. Reicht auch für lange Werbung. */
  readyWait: 60_000,
  /** so lange wartet sie, wenn noch gar kein Gerät bereit ist */
  readyGiveUp: 25_000,
  countdown: 3_000,
  /** so lange zählt ein getrennter Spieler noch als "gibt noch ab" */
  reconnectGrace: 10_000,
  hostGrace: 30_000,
  /** In der Pause darf das Handy des Hosts länger schlafen, bevor ein anderer übernimmt. */
  pausedHostGrace: 10 * 60_000,
  lobbyGrace: 60_000,
};
export const DEFAULT_MAX_PLAYERS = 12;
const MAX_REPLACEMENTS = 5;
/** Nach der Antwortzeit soll der Song in der Auflösung noch weiterlaufen. */
const REVEAL_SECONDS = 10;

export class GameError extends Error {}

export interface Player {
  id: string;
  token: string;
  name: string;
  score: number;
  ready: boolean;
  connected: boolean;
  /** Zeitpunkt der letzten Trennung */
  offlineSince: number;
}

export interface Screen {
  id: string;
  token: string;
  connected: boolean;
  offlineSince: number;
}

interface Round {
  id: number;
  number: number;
  song: Song;
  waitingSince: number;
  startPos: number | null;
  startShare: number;
  startAt: number | null;
  endsAt: number | null;
  participants: Set<string>;
  /** Spieler und Fernseher, die von Anfang an dabei waren. Nur auf sie wird beim Laden gewartet. */
  devices: Set<string>;
  mediaReady: Set<string>;
  drafts: Map<string, { answer: Answer; order: number }>;
  submissions: Map<string, { answer: Answer; order: number }>;
  /** Wann jedes Feld zuletzt geändert wurde, in ms seit dem Start */
  typed: Map<string, Partial<Record<Field, number>>>;
  /** Antworten aller Teilnehmer, steht ab der Auflösung */
  entries: Entry[];
  points: Map<string, Points>;
  /** "Spieler-ID:Feld" -> Stimmen, true heißt richtig */
  votes: Map<string, Map<string, boolean>>;
}

export interface RoomHooks {
  changed: () => void;
  notice: (text: string) => void;
  now: () => number;
}

/** Bei den geprüften Songs lag der Refrain meist in den 30 s danach. */
const FIXED_START = 50;
const INTRO = 20;
const OUTRO = 15;
/** So weit darf die Länge des Videos von der Fassung abweichen, für die der Refrain bekannt ist. */
const SAME_VERSION = 3;

export function chooseStart(
  duration: number,
  { startTime, refrains = [] }: Pick<Song, "startTime" | "refrains">,
  { answerTime, start }: Pick<Settings, "answerTime" | "start">,
  random = Math.random,
): number {
  const needed = answerTime + REVEAL_SECONDS;
  if (start !== "random") {
    const off = ([length]: Refrain) => Math.abs(length - duration);
    const [refrain] = start === "chorus" ? refrains.filter((r) => off(r) <= SAME_VERSION).sort((a, b) => off(a) - off(b)) : [];
    // Eine Sekunde Vorlauf, damit der Einsatz nicht abgeschnitten ist.
    const wanted = refrain ? refrain[1] - 1 : Math.max(FIXED_START, startTime);
    return Math.max(0, Math.round(Math.min(wanted, duration - needed) * 10) / 10);
  }
  // Zufällig eine der Stellen im Abstand von 5 s, an denen weder Vorspann noch Schluss zu hören ist.
  const first = Math.max(INTRO, startTime);
  const places = Math.floor((duration - OUTRO - needed - first) / 5) + 1;
  if (places > 0) return first + 5 * Math.floor(random() * places);
  return Math.max(0, Math.round(Math.min(first, duration - needed) * 10) / 10);
}

export class Room {
  readonly code: string;
  readonly players = new Map<string, Player>();
  readonly screens = new Map<string, Screen>();
  /** Nur in der Auflösung */
  paused = false;
  phase: Phase = "lobby";
  hostId = "";
  settings: Settings;
  private catalog: Playlist[];
  private hooks: RoomHooks;
  private maxPlayers: number;
  private available = 0;
  private round: Round | null = null;
  private used = new Set<string>();
  private played: PlayedRound[] = [];
  private awards: Award[] = [];
  private replacements = 0;
  private counter = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(code: string, catalog: Playlist[], hooks: RoomHooks, maxPlayers = DEFAULT_MAX_PLAYERS) {
    this.code = code;
    this.catalog = catalog;
    this.hooks = hooks;
    this.maxPlayers = maxPlayers;
    this.settings = {
      lists: catalog.slice(0, 1).map((p) => p.id),
      decades: [...DECADES],
      levels: [...LEVELS],
      rounds: 10,
      answerTime: 30,
      fields: ["title", "artist", "year"],
      audio: "all",
      scoring: "speed",
      start: "random",
      awards: false,
    };
    this.available = this.pool().length;
  }

  // --- Spieler -------------------------------------------------------------

  addPlayer(name: string): Player {
    if (this.players.size >= this.maxPlayers) throw new GameError(t("Der Raum ist voll."));
    const same = (a: string, b: string) => a.localeCompare(b, "de", { sensitivity: "accent" }) === 0;
    if ([...this.players.values()].some((p) => same(p.name, name))) throw new GameError(t("Dieser Name ist schon vergeben."));
    const player: Player = {
      id: randomUUID().slice(0, 8),
      token: randomUUID(),
      name,
      score: 0,
      ready: false,
      connected: true,
      offlineSince: 0,
    };
    this.players.set(player.id, player);
    this.hostId ||= player.id;
    this.hooks.changed();
    return player;
  }

  setConnected(player: Player, connected: boolean): void {
    player.connected = connected;
    if (!connected) player.offlineSince = this.hooks.now();
    this.hooks.changed();
    this.advance();
  }

  removePlayer(id: string): void {
    this.players.delete(id);
    if (id === this.hostId) this.transferHost();
    this.hooks.changed();
    this.advance();
  }

  // --- Fernseher -----------------------------------------------------------

  get soundIds(): string[] {
    const screens = [...this.screens.values()].filter((s) => s.connected).map((s) => s.id);
    if (!screens.length) return [this.hostId];
    return this.settings.audio === "host" ? screens.slice(0, 1) : screens;
  }

  addScreen(): Screen {
    if (this.screens.size >= LIMITS.screens) throw new GameError(t("Es sind schon genug Fernseher verbunden."));
    const screen: Screen = { id: randomUUID().slice(0, 8), token: randomUUID(), connected: true, offlineSince: 0 };
    this.screens.set(screen.id, screen);
    // Mit einem Fernseher sitzen alle zusammen, dann sollen die Handys still sein. Danach gilt, was der Host wählt.
    if (this.phase === "lobby" && this.screens.size === 1 && this.settings.audio === "all") this.settings = { ...this.settings, audio: "tvs" };
    return screen;
  }

  setScreenConnected(screen: Screen, connected: boolean): void {
    screen.connected = connected;
    if (!connected) screen.offlineSince = this.hooks.now();
    this.hooks.changed();
    this.advance();
  }

  private transferHost(): void {
    const next = [...this.players.values()].find((p) => p.connected) ?? this.players.values().next().value;
    this.hostId = next?.id ?? "";
    if (next) this.hooks.notice(t("{name} ist jetzt Host.", { name: next.name }));
  }

  /** Läuft jede Sekunde: Fristen, die nicht an einer Phase hängen. */
  sweep(): void {
    const now = this.hooks.now();
    const offline = (p: Player, ms: number) => !p.connected && now - p.offlineSince >= ms;
    const host = this.players.get(this.hostId);
    if (host && offline(host, this.paused ? TIMING.pausedHostGrace : TIMING.hostGrace) && [...this.players.values()].some((p) => p.connected)) {
      this.transferHost();
      this.hooks.changed();
    }
    for (const s of [...this.screens.values()]) if (!s.connected && now - s.offlineSince >= TIMING.lobbyGrace) this.screens.delete(s.id);
    if (this.phase === "lobby")
      for (const p of [...this.players.values()]) if (offline(p, TIMING.lobbyGrace)) this.removePlayer(p.id);
    this.advance();
  }

  /** Zeitpunkt, seit dem niemand mehr verbunden ist, sonst null. */
  emptySince(): number | null {
    const players = [...this.players.values()];
    if (players.some((p) => p.connected)) return null;
    return Math.max(0, ...players.map((p) => p.offlineSince));
  }

  close(): void {
    clearTimeout(this.timer);
  }

  // --- Lobby ---------------------------------------------------------------

  private require(phase: Phase, hostId?: string): void {
    if (hostId !== undefined && hostId !== this.hostId) throw new GameError(t("Das darf nur der Host."));
    if (this.phase !== phase) throw new GameError(t("Das geht gerade nicht."));
  }

  updateSettings(playerId: string, settings: Settings): void {
    this.require("lobby", playerId);
    if (!settings.lists.every((id) => this.catalog.some((p) => p.id === id))) throw new GameError(t("Unbekannte Songliste."));
    this.settings = settings;
    this.available = this.pool().length;
    this.hooks.changed();
  }

  setReady(playerId: string, ready: boolean): void {
    this.require("lobby");
    this.players.get(playerId)!.ready = ready;
    this.hooks.changed();
  }

  start(playerId: string): void {
    this.require("lobby", playerId);
    const present = [...this.players.values()].filter((p) => p.connected);
    if (!present.every((p) => p.ready)) throw new GameError(t("Es sind noch nicht alle bereit."));
    const left = this.pool().length;
    if (left < this.settings.rounds)
      throw new GameError(t("Nur noch {left} ungespielte Songs. Wähle mehr Listen, Jahrzehnte oder Schwierigkeiten oder weniger Runden.", { left }));
    this.replacements = 0;
    this.played = [];
    this.beginRound(1);
  }

  again(playerId: string): void {
    this.require("finished", playerId);
    for (const p of this.players.values()) p.score = 0;
    this.toLobby();
  }

  private toLobby(): void {
    clearTimeout(this.timer);
    this.paused = false;
    this.round = null;
    this.phase = "lobby";
    this.available = this.pool().length;
    this.hooks.changed();
  }

  // --- Runde ---------------------------------------------------------------

  /** Ungespielte Songs der gewählten Listen, Jahrzehnte und Schwierigkeiten, jeder nur einmal. */
  private pool(): Song[] {
    const songs = this.catalog.filter((p) => this.settings.lists.includes(p.id)).flatMap((p) => p.songs);
    const decades = new Set(this.settings.decades);
    const levels = new Set(this.settings.levels);
    const videos = new Set<string>();
    const identities = new Set<string>();
    return songs.filter((s) => {
      if (!decades.has(decadeOf(s.year)) || !levels.has(s.level ?? DEFAULT_LEVEL)) return false;
      if (this.used.has(s.videoId) || this.used.has(s.identity)) return false;
      if (videos.has(s.videoId) || identities.has(s.identity)) return false;
      videos.add(s.videoId);
      identities.add(s.identity);
      return true;
    });
  }

  private beginRound(number: number): void {
    const pool = this.pool();
    if (!pool.length) {
      this.hooks.notice(t("Es sind keine ungespielten Songs mehr übrig."));
      this.toLobby();
      return;
    }
    const song = pool[randomInt(pool.length)]!;
    this.used.add(song.videoId).add(song.identity);
    this.round = {
      id: ++this.counter,
      number,
      song,
      waitingSince: this.hooks.now(),
      startPos: null,
      startShare: 0,
      startAt: null,
      endsAt: null,
      participants: new Set(this.players.keys()),
      devices: new Set([...this.players.keys(), ...this.screens.keys()]),
      mediaReady: new Set(),
      drafts: new Map(),
      submissions: new Map(),
      typed: new Map(),
      entries: [],
      points: new Map(),
      votes: new Map(),
    };
    this.phase = "loading";
    this.hooks.changed();
    this.advance();
  }

  private current(roundId: number): Round | null {
    return this.round?.id === roundId ? this.round : null;
  }

  private audioDevices(): { id: string; name: string }[] {
    const screens = [...this.screens.values()].map((s) => ({ ...s, name: t("Fernseher") }));
    return [...this.players.values(), ...screens].filter((d) => d.connected && hasAudio(this, d.id));
  }

  loaded(playerId: string, roundId: number, duration: number): void {
    const round = this.current(roundId);
    if (!round || round.startPos !== null || !hasAudio(this, playerId)) return;
    round.startPos = chooseStart(duration, round.song, this.settings);
    round.startShare = Math.round((round.startPos / duration) * 100) / 100;
    this.hooks.changed();
  }

  mediaReady(playerId: string, roundId: number): void {
    const round = this.current(roundId);
    if (!round || round.startPos === null || !hasAudio(this, playerId)) return;
    round.mediaReady.add(playerId);
    this.hooks.changed();
    this.advance();
  }

  /** Der Host startet, ohne auf die übrigen Geräte zu warten. Sie steigen ein, sobald sie geladen haben. */
  skipWait(hostId: string): void {
    this.require("loading", hostId);
    if (!this.loadingState().ready) throw new GameError(t("Noch kein Gerät hat den Song geladen."));
    this.countdown(this.round!);
  }

  /** Wer erst während der Runde beigetreten ist, hält sie nicht auf. */
  private loadingState(): { waiting: { name: string }[]; ready: number } {
    const devices = this.audioDevices().filter((d) => this.round!.devices.has(d.id));
    const waiting = devices.filter((p) => !this.round!.mediaReady.has(p.id));
    return { waiting, ready: devices.length - waiting.length };
  }

  private countdown(round: Round): void {
    this.phase = "countdown";
    round.startAt = this.hooks.now() + TIMING.countdown;
    round.endsAt = round.startAt + this.settings.answerTime * 1000;
    this.hooks.changed();
    this.advance();
  }

  mediaError(playerId: string, roundId: number): void {
    if (!this.current(roundId) || !hasAudio(this, playerId)) return;
    if (this.phase === "loading" || this.phase === "countdown" || this.phase === "playing") this.replaceSong();
  }

  private replaceSong(): void {
    if (++this.replacements > MAX_REPLACEMENTS) {
      this.hooks.notice(t("Mehrere Songs ließen sich nicht abspielen. Prüft die Verbindung zu YouTube."));
      this.toLobby();
      return;
    }
    this.hooks.notice(t("Song nicht abspielbar, es kommt ein anderer."));
    this.beginRound(this.round!.number);
  }

  /** Prüft, ob die laufende Phase enden kann, und stellt den nächsten Wecker. */
  private advance(): void {
    const round = this.round;
    if (!round) return;
    const now = this.hooks.now();
    clearTimeout(this.timer);
    const wake = (at: number) => {
      this.timer = setTimeout(() => this.advance(), Math.max(1, Math.ceil(at - now)));
    };

    if (this.phase === "loading") {
      const { waiting, ready } = this.loadingState();
      // Ohne Tongerät läuft die Frist nicht, sonst verbrauchte ein leerer Raum alle Ersatzsongs.
      if (!waiting.length && !ready) round.waitingSince = now;
      const deadline = round.waitingSince + (ready ? TIMING.readyWait : TIMING.readyGiveUp);
      if (ready && (!waiting.length || now >= deadline)) this.countdown(round);
      else if (now >= deadline) this.replaceSong();
      else wake(deadline);
    } else if (this.phase === "countdown") {
      if (now < round.startAt!) return wake(round.startAt!);
      this.phase = "playing";
      this.hooks.changed();
      wake(round.endsAt!);
    } else if (this.phase === "playing") {
      const missing = [...round.participants].some((id) => {
        const p = this.players.get(id);
        return p && !round.submissions.has(id) && (p.connected || now - p.offlineSince < TIMING.reconnectGrace);
      });
      if (now >= round.endsAt! || (!missing && round.submissions.size > 0)) this.finishRound(round);
      else wake(round.endsAt!);
    }
  }

  private answering(playerId: string, roundId: number): Round {
    const round = this.current(roundId);
    if (!round || this.phase !== "playing" || this.hooks.now() >= round.endsAt!)
      throw new GameError(t("Die Runde läuft nicht mehr."));
    if (!round.participants.has(playerId)) throw new GameError(t("Du spielst ab der nächsten Runde mit."));
    if (round.submissions.has(playerId)) throw new GameError(t("Du hast schon abgegeben."));
    return round;
  }

  draft(playerId: string, roundId: number, answer: Answer): void {
    const round = this.answering(playerId, roundId);
    this.noteTimes(round, playerId, answer);
    round.drafts.set(playerId, { answer, order: ++this.counter });
  }

  submit(playerId: string, roundId: number, answer: Answer): void {
    const round = this.answering(playerId, roundId);
    this.noteTimes(round, playerId, answer);
    round.submissions.set(playerId, { answer, order: ++this.counter });
    this.hooks.changed();
    this.advance();
  }

  /** Je Feld zählt die letzte Änderung: Wer beim Jahr noch überlegt, verliert beim Titel nichts. */
  private noteTimes(round: Round, playerId: string, answer: Answer): void {
    const before = round.drafts.get(playerId)?.answer ?? emptyAnswer();
    const times = round.typed.get(playerId) ?? {};
    for (const field of FIELDS) if (answer[field].trim() !== before[field].trim()) times[field] = this.hooks.now() - round.startAt!;
    round.typed.set(playerId, times);
  }

  private finishRound(round: Round): void {
    round.entries = [...round.participants].map((playerId, i) => {
      const submission = round.submissions.get(playerId);
      const typed = Object.entries(round.typed.get(playerId) ?? {});
      const times: Entry["times"] = Object.fromEntries(typed.map(([field, ms]) => [field, Math.min(1, Math.max(0, ms / (this.settings.answerTime * 1000)))]));
      if (submission) return { playerId, ...submission, times };
      // Entwürfe gelten als bei Ablauf abgegeben, also nach jeder echten Abgabe. Wer nichts getippt hat, kommt zuletzt.
      const draft = round.drafts.get(playerId);
      return { playerId, answer: draft?.answer ?? emptyAnswer(), order: this.counter + (draft?.order ?? this.counter + 1 + i), times };
    });
    this.scoreRound(round);
    this.replacements = 0;
    this.phase = "reveal";
    this.hooks.changed();
  }

  /** Verteilt die Punkte der Runde neu und passt den Punktestand um den Unterschied an. */
  private scoreRound(round: Round): void {
    const before = round.points;
    round.points = scoreRound(this.settings, round.song, round.entries);
    for (const [id, points] of round.points) {
      const player = this.players.get(id);
      if (player) player.score += sum(points) - sum(before.get(id) ?? {});
    }
  }

  /** Alle stimmen ab, ob eine Antwort zählt, nur nicht über die eigene. Wer allein spielt, darf das. null zieht die Stimme zurück. */
  vote(voterId: string, playerId: string, field: Field, correct: boolean | null): void {
    this.require("reveal");
    const round = this.round!;
    const entry = round.entries.find((e) => e.playerId === playerId);
    if (!entry || !this.players.has(playerId) || !this.settings.fields.includes(field)) throw new GameError(t("Diese Antwort gibt es nicht."));
    if (voterId === playerId && this.players.size > 1) throw new GameError(t("Über deine eigene Antwort entscheiden die anderen."));
    const key = `${playerId}:${field}`;
    const votes = round.votes.get(key) ?? new Map<string, boolean>();
    round.votes.set(key, votes);
    if (correct === null) votes.delete(voterId);
    else votes.set(voterId, correct);
    const { right, wrong } = this.votesOn(round, playerId, field, voterId);
    // Bei Gleichstand zählt die Stimme des Hosts. Hat er keine abgegeben oder ist es seine Antwort, gilt die automatische Wertung.
    entry.judged = { ...entry.judged, [field]: right === wrong ? votes.get(this.hostId) : right > wrong };
    this.scoreRound(round);
    this.hooks.changed();
  }

  private votesOn(round: Round, playerId: string, field: Field, viewerId: string): Votes {
    const votes = round.votes.get(`${playerId}:${field}`);
    const right = [...(votes?.values() ?? [])].filter(Boolean).length;
    return { right, wrong: (votes?.size ?? 0) - right, mine: votes?.get(viewerId) ?? null };
  }

  /** Der Host macht Pause. Sie endet mit der nächsten Runde. */
  pause(hostId: string): void {
    this.require("reveal", hostId);
    this.paused = true;
    this.hooks.notice(t("Pause! Der Host startet danach die nächste Runde."));
    this.hooks.changed();
  }

  next(hostId: string): void {
    this.require("reveal", hostId);
    this.paused = false;
    const { number, song, entries, points } = this.round!;
    this.played.push({ solution: song, entries, points: new Map([...points].map(([id, p]) => [id, sum(p)])) });
    if (number < this.settings.rounds) this.beginRound(number + 1);
    else {
      this.phase = "finished";
      const { fields, answerTime } = this.settings;
      const winners = this.settings.awards ? findAwards(this.played, [...this.players.keys()], fields, answerTime) : [];
      // Namen statt Kennungen: Wer danach geht, behält seine Auszeichnung.
      this.awards = winners.map(({ kind, playerIds, value }) => ({ kind, value, names: playerIds.map((id) => this.players.get(id)!.name) }));
      this.hooks.changed();
    }
  }

  /** Der Host bricht ab: Alle kommen zurück in die Lobby, die Punkte verfallen. */
  abort(hostId: string): void {
    if (hostId !== this.hostId) throw new GameError(t("Das darf nur der Host."));
    if (this.phase === "lobby" || this.phase === "finished") throw new GameError(t("Das geht gerade nicht."));
    for (const p of this.players.values()) p.score = 0;
    this.hooks.notice(t("Der Host hat die Runde abgebrochen."));
    this.toLobby();
  }

  // --- Sicht eines Spielers oder Fernsehers ------------------------------------

  stateFor(playerId: string): RoomState {
    const { round, phase } = this;
    const revealed = round && (phase === "reveal" || phase === "finished");
    const loading = round && phase === "loading" ? this.loadingState() : null;
    const screens = [...this.screens.values()].filter((s) => s.connected).length;
    // Stumme Geräte zeigen das Video in der Auflösung nur, wenn es nicht schon auf einem Fernseher läuft.
    const showVideo = hasAudio(this, playerId) || (revealed && (!screens || this.screens.has(playerId)));
    const answerOf = (id: string) => (round?.submissions.get(id) ?? round?.drafts.get(id))?.answer ?? emptyAnswer();
    return {
      code: this.code,
      phase,
      you: playerId,
      hostId: this.hostId,
      paused: this.paused,
      awards: phase === "finished" ? this.awards : [],
      soundIds: this.soundIds,
      screens,
      settings: this.settings,
      available: this.available,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        score: p.score,
        connected: p.connected,
        ready: p.ready,
        submitted: round?.submissions.has(p.id) ?? false,
      })),
      round: round && {
        id: round.id,
        number: round.number,
        // Eigene Musik hat kein Bild, stumme Geräte brauchen sie deshalb auch in der Auflösung nicht zu laden.
        videoId: round.song.streamUrl ? (hasAudio(this, playerId) ? round.song.streamUrl : null) : showVideo ? round.song.videoId : null,
        startPos: round.startPos,
        startShare: round.startShare,
        startAt: round.startAt,
        endsAt: round.endsAt,
        participant: round.participants.has(playerId),
        answer: answerOf(playerId),
        waitingFor: loading?.waiting.map((p) => p.name) ?? [],
        canSkip: (loading?.ready ?? 0) > 0,
      },
      reveal: revealed
        ? {
            cover: (showVideo && round.song.coverUrl) || null,
            title: round.song.title,
            artist: round.song.artist,
            year: round.song.year,
            answers: round.entries.flatMap((entry) => {
              const player = this.players.get(entry.playerId);
              if (!player) return [];
              const [title, artist, year] = FIELDS.map((field) => verdict(field, entry, round.song)) as [boolean, boolean, boolean | null];
              const votes = (field: Field) => this.votesOn(round, player.id, field, playerId);
              return [
                {
                  playerId: player.id,
                  name: player.name,
                  answer: entry.answer,
                  points: round.points.get(player.id)!,
                  verdicts: { title, artist, year },
                  votes: { title: votes("title"), artist: votes("artist"), year: votes("year") },
                  seconds: Object.fromEntries(Object.entries(entry.times).map(([field, part]) => [field, Math.round(part * this.settings.answerTime)])),
                },
              ];
            }),
          }
        : null,
    };
  }
}

const sum = (points: Points): number => Object.values(points).reduce((a, b) => a + b, 0);
