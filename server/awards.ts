import type { AwardKind, Field } from "../shared/protocol.ts";
import { verdict, type Entry, type Solution } from "./scoring.ts";

/** Eine fertige Runde, festgehalten beim Weitergehen, also nach allen Abstimmungen */
export interface PlayedRound {
  solution: Solution;
  entries: Entry[];
  /** Summe der Punkte je Spieler */
  points: Map<string, number>;
}
export interface Winner {
  kind: AwardKind;
  playerIds: string[];
  value: number;
}

/** So oft muss jemand etwas geschafft haben, sonst gewänne ein einzelner Glückstreffer. */
const MIN_HITS = 2;
/** Beim Tempo zählt jedes Feld einzeln, da sind zwei Treffer schon mit einem Song geschafft. */
const MIN_FAST_HITS = 3;
const MIN_ROUNDS_FOR_COMEBACK = 4;

const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Abstand in Jahren, null ohne brauchbare Antwort */
function yearsOff({ answer, judged }: Entry, { year }: Solution): number | null {
  if (judged?.year !== undefined) return judged.year ? 0 : null;
  return /^\d{4}$/.test(answer.year.trim()) ? Math.abs(Number(answer.year) - year) : null;
}

/** Nur für die übergebenen Spieler, wer gegangen ist, zählt nicht mit. */
export function findAwards(rounds: PlayedRound[], playerIds: string[], fields: Field[], answerTime: number): Winner[] {
  if (playerIds.length < 2 || !rounds.length) return [];
  const played = (id: string) => rounds.flatMap(({ entries, solution }) => entries.filter((e) => e.playerId === id).map((entry) => ({ entry, solution })));
  const hits = (id: string, field: Field) => played(id).filter(({ entry, solution }) => fields.includes(field) && verdict(field, entry, solution) === true);
  const winners: Winner[] = [];
  /** score gibt null zurück, wenn jemand nicht in Frage kommt. */
  const award = (kind: AwardKind, score: (id: string) => number | null, lowest = false) => {
    const scores = playerIds.flatMap((id) => {
      const value = score(id);
      return value === null ? [] : [{ id, value: Math.round(value * 10) / 10 }];
    });
    if (!scores.length) return;
    const value = (lowest ? Math.min : Math.max)(...scores.map((s) => s.value));
    const best = scores.filter((s) => s.value === value);
    // Eine Auszeichnung für alle ist keine.
    if (best.length < playerIds.length) winners.push({ kind, playerIds: best.map((s) => s.id), value });
  };
  const atLeast = (n: number, least = MIN_HITS) => (n >= least ? n : null);

  award("fastest", (id) => {
    const times = fields.flatMap((field) => hits(id, field).flatMap(({ entry }) => entry.times[field] ?? []));
    return times.length >= MIN_FAST_HITS ? average(times) * answerTime : null;
  }, true);
  const offsets = (id: string) => (fields.includes("year") ? played(id).flatMap(({ entry, solution }) => yearsOff(entry, solution) ?? []) : []);
  award("years", (id) => {
    const all = offsets(id);
    return all.length >= Math.max(MIN_HITS, rounds.length / 2) ? average(all) : null;
  }, true);
  award("titles", (id) => atLeast(hits(id, "title").length));
  award("artists", (id) => atLeast(hits(id, "artist").length));
  award("close", (id) => atLeast(offsets(id).filter((off) => off === 1).length));

  if (rounds.length >= MIN_ROUNDS_FOR_COMEBACK) {
    const half = Math.floor(rounds.length / 2);
    const place = (id: string, part: PlayedRound[]) => {
      const total = (player: string) => part.reduce((sum, { points }) => sum + (points.get(player) ?? 0), 0);
      return 1 + playerIds.filter((other) => total(other) > total(id)).length;
    };
    const first = rounds.slice(0, half);
    // Wer erst später dazukam, hat nichts aufgeholt.
    award("comeback", (id) => (first[0]!.points.has(id) ? atLeast(place(id, first) - place(id, rounds), 1) : null));
  }
  return winners;
}
