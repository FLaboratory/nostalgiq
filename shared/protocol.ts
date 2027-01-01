export const FIELDS = ["title", "artist", "year"] as const;
export type Field = (typeof FIELDS)[number];
export type Answer = Record<Field, string>;
export type Points = Partial<Record<Field, number>>;
/** true ist richtig, false falsch, null knapp daneben (nur beim Jahr) */
export type Verdicts = Record<Field, boolean | null>;
export interface Votes {
  right: number;
  wrong: number;
  /** eigene Stimme */
  mine: boolean | null;
}
export type Phase = "lobby" | "loading" | "countdown" | "playing" | "reveal" | "finished";

export const LIMITS = {
  nameLength: 20,
  answerLength: 100,
  rounds: [1, 50],
  answerTime: [10, 120],
  /** nur ein Schutz vor Missbrauch */
  screens: 100,
} as const;

/** Das erste Jahrzehnt steht auch für alles davor. */
export const DECADES = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020] as const;
export type Decade = (typeof DECADES)[number];
export const decadeOf = (year: number): Decade => DECADES.findLast((decade) => year >= decade) ?? DECADES[0];

/** Wie bekannt ein Song ist: 1 "Kennt doch jeder", 2 "Liebhaber", 3 "Genre-Kenner" */
export const LEVELS = [1, 2, 3] as const;
export type Level = (typeof LEVELS)[number];
/** Nicht eingestufte Songs, auch eigene Musik, gelten als mittel. */
export const DEFAULT_LEVEL: Level = 2;

export interface Settings {
  lists: string[];
  decades: Decade[];
  levels: Level[];
  rounds: number;
  answerTime: number;
  fields: Field[];
  /** "tvs": alle Fernseher, "host": nur der zuerst verbundene Fernseher. Ohne Fernseher ist es bei beiden der Host. */
  audio: "all" | "tvs" | "host";
  /** Tempo: schnelle richtige Antworten zählen mehr. Sonst ein Punkt je Feld für den Besten oder für alle. */
  scoring: "speed" | "best" | "all";
  /** Startstelle: zufällig, fest nach 50 s oder am ersten Refrain */
  start: "random" | "fixed" | "chorus";
  /** Auszeichnungen bei der Siegerehrung */
  awards: boolean;
}

/** Schnellste Finger, Zeitmaschine, Titelheld, Künstlerkenner, Knapp daneben, Aufholjagd */
export type AwardKind = "fastest" | "years" | "titles" | "artists" | "close" | "comeback";
export interface Award {
  kind: AwardKind;
  names: string[];
  /** Sekunden, Jahre, Anzahl oder gewonnene Plätze */
  value: number;
}

export interface PublicPlayer {
  id: string;
  name: string;
  score: number;
  connected: boolean;
  ready: boolean;
  submitted: boolean;
}

export interface PublicRound {
  id: number;
  number: number;
  /** YouTube-Kennung oder, bei eigener Musik, die Adresse auf dem Musikserver. */
  /** null, solange dieses Gerät keinen Ton ausgibt. In der Auflösung bekommen es auch stumme Geräte, um das
   * Video zu zeigen, außer es läuft schon auf einem Fernseher. */
  videoId: string | null;
  startPos: number | null;
  /** Startstelle als Anteil der Songlänge, danach liegt der Tonarm */
  startShare: number;
  /** Serverzeit in ms */
  startAt: number | null;
  endsAt: number | null;
  /** false für alle, die erst während der Runde beigetreten sind */
  participant: boolean;
  answer: Answer;
  /** Namen der Spieler, deren Gerät noch vorlädt */
  waitingFor: string[];
  /** Mindestens ein Gerät ist bereit, der Host darf ohne die anderen starten */
  canSkip: boolean;
}

export interface Reveal {
  /** Albumcover bei eigener Musik, sonst läuft in der Auflösung das Video */
  cover: string | null;
  title: string;
  artist: string;
  year: number;
  answers: { playerId: string; name: string; answer: Answer; points: Points; verdicts: Verdicts; votes: Record<Field, Votes>; seconds: Partial<Record<Field, number>> }[];
}

export interface RoomState {
  code: string;
  phase: Phase;
  you: string;
  hostId: string;
  /** Pause nach einer Runde: Die Musik ist aus, bis der Host die nächste startet. */
  paused: boolean;
  /** Nur bei der Siegerehrung und wenn eingeschaltet */
  awards: Award[];
  /** Geräte, die den Ton ausgeben, wenn audio nicht "all" ist */
  soundIds: string[];
  /** Verbundene Fernseher. Sie zeigen das Spiel an, spielen aber nicht mit. */
  screens: number;
  settings: Settings;
  /** Ungespielte Songs, die zu Listen und Jahrzehnten passen */
  available: number;
  players: PublicPlayer[];
  round: PublicRound | null;
  reveal: Reveal | null;
}

export interface ListInfo {
  id: string;
  name: string;
  /** Songs je Jahrzehnt und darin je Stufe, in der Reihenfolge von DECADES und LEVELS */
  counts: number[][];
}

export interface Session {
  code: string;
  token: string;
  lists: ListInfo[];
  /** Adresse, unter der andere Geräte den Server erreichen, falls bekannt */
  publicUrl: string | null;
}

/** Kommt bei jeder neuen Verbindung */
export interface ServerConfig {
  /** Raum erstellen braucht das Host-Passwort */
  hostPassword: boolean;
}

export type Reply<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const emptyAnswer = (): Answer => ({ title: "", artist: "", year: "" });
export const hasAudio = (s: Pick<RoomState, "settings" | "soundIds">, deviceId: string): boolean =>
  s.settings.audio === "all" || s.soundIds.includes(deviceId);
