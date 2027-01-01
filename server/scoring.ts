import type { Answer, Field, Points, Settings } from "../shared/protocol.ts";
import { matchArtist, matchTitle } from "./text.ts";

export const MAX_YEAR_DISTANCE = 10;

/** Tempo-Wertung: So viel bringt eine richtige Antwort im letzten Moment, das Doppelte gibt es in der Schonfrist. */
const BASE_POINTS = 50;
/** So lange kann man in Ruhe hinhören, ohne Punkte zu verlieren, bei kurzer Antwortzeit nur ein Drittel davon. */
const GRACE_SECONDS = 10, GRACE_SHARE = 1 / 3;
/** Abzug je Jahr Abstand, bei MAX_YEAR_DISTANCE bleibt noch ein Zehntel. */
const YEAR_PENALTY = 0.09;

export interface Entry {
  playerId: string;
  /** Reihenfolge des Eingangs beim Server, eindeutig */
  order: number;
  answer: Answer;
  /** Wann das Feld zuletzt geändert wurde, als Anteil der Antwortzeit von 0 bis 1 */
  times: Partial<Record<Field, number>>;
  /** Ergebnis der Abstimmung, geht der automatischen Prüfung vor */
  judged?: Partial<Record<Field, boolean>>;
}

export interface Solution {
  title: string;
  artist: string;
  year: number;
}

/** Abstand zur Lösung: 0 ist richtig, null gibt keinen Punkt. */
function distance(field: Field, { answer, judged }: Entry, solution: Solution): number | null {
  const verdict = judged?.[field];
  if (verdict !== undefined) return verdict ? 0 : null;
  if (field === "title") return matchTitle(answer.title, solution.title) ? 0 : null;
  if (field === "artist") return matchArtist(answer.artist, solution.artist) ? 0 : null;
  if (!/^\d{4}$/.test(answer.year.trim())) return null;
  const years = Math.abs(Number(answer.year) - solution.year);
  return years <= MAX_YEAR_DISTANCE ? years : null;
}

export function verdict(field: Field, entry: Entry, solution: Solution): boolean | null {
  const off = distance(field, entry, solution);
  return off === 0 ? true : off === null ? false : null;
}

/** Hängt nur von der eigenen Antwort ab, nicht von den Mitspielern. */
function speedPoints(field: Field, entry: Entry, solution: Solution, answerTime: number): number {
  const off = distance(field, entry, solution);
  if (off === null) return 0;
  // Es zählt, wann getippt wurde, auch nach einer Abstimmung oder wenn die Zeit vor dem Abgeben ablief.
  // Ohne eigene Eingabe gilt es wie eine Antwort im letzten Moment.
  const time = entry.answer[field].trim() ? (entry.times[field] ?? 1) : 1;
  const grace = Math.min(GRACE_SECONDS / answerTime, GRACE_SHARE);
  const late = Math.max(0, (time - grace) / (1 - grace));
  return Math.round(BASE_POINTS * (2 - late) * (1 - off * YEAR_PENALTY));
}

export function scoreRound(
  settings: Pick<Settings, "fields" | "scoring" | "answerTime">,
  solution: Solution,
  entries: Entry[],
): Map<string, Points> {
  const result = new Map<string, Points>(entries.map((e) => [e.playerId, {}]));
  for (const field of settings.fields) {
    if (settings.scoring === "speed") {
      for (const entry of entries) {
        const points = speedPoints(field, entry, solution, settings.answerTime);
        if (points) result.get(entry.playerId)![field] = points;
      }
      continue;
    }
    const correct = entries
      .map((entry) => ({ entry, distance: distance(field, entry, solution) }))
      .filter((c) => c.distance !== null)
      .sort((a, b) => a.distance! - b.distance! || a.entry.order - b.entry.order);
    for (const c of settings.scoring === "best" ? correct.slice(0, 1) : correct) {
      result.get(c.entry.playerId)![field] = field === "year" && c.distance === 0 ? 2 : 1;
    }
  }
  return result;
}
