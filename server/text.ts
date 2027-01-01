/** Zusätze, die nicht zum eigentlichen Titel gehören. */
const NOISE =
  /\b(remaster\w*|re-?mix|mix|edit|version|live|mono|stereo|single|album|radio|explicit|original|bonus|acoustic|unplugged|official|soundtrack|extended|instrumental|demo|reprise|part|pt|feat|ft|featuring|from|aus)\b/i;
const FEAT = /\s(feat|ft|featuring)\b\.?\s.*$/i;
const BRACKETS = /[([]([^()[\]]*)[)\]]/g;
const ARTICLE = /^(the|an?|der|die|das|eine?|les?|la|el|los|las|il)\s+(?=\S)/;
const ARTIST_SEPARATOR =
  /[,;&+]|\s\/\s|(?<=[\p{L}\d]{3})\/(?=[\p{L}\d]{3})|(?<=\s)(?:and|und|feat|ft|featuring|with|vs|x)(?=[\s.])\.?/iu;

const LETTERS: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ı: "i" };

function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ßæœøłđı]/g, (c) => LETTERS[c]!)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/(?<=\p{L})!(?=\p{L})/gu, "i")
    .replace(/\$/g, "s")
    .trim();
}

function squash(folded: string): string {
  const words = folded
    .replace(/['’‘`´]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ");
  const kept = words.filter((w) => !["and", "und", "n"].includes(w));
  // Umlaute: ä = ae = a. Erst nach dem Zusammenziehen, damit Leerzeichen keine Rolle spielen.
  return (kept.length ? kept : words).join("").replace(/([aou])e+/g, "$1");
}

/** Vergleichsformen eines Textes, mit und ohne führenden Artikel. */
export function normalize(text: string): string[] {
  const folded = fold(text);
  return [...new Set([squash(folded), squash(folded.replace(ARTICLE, ""))])].filter(Boolean);
}

export function levenshtein(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length]!;
}

function closeEnough(input: string, solution: string): boolean {
  if (input === solution) return true;
  // Zahlen sind keine Tippfehler: "1999" ist nicht "1998".
  if (input.replace(/\D/g, "") !== solution.replace(/\D/g, "")) return false;
  const { length } = solution;
  const allowed = length <= 4 ? 0 : length <= 8 ? 1 : length <= 14 ? 2 : 3;
  return Math.abs(input.length - length) <= allowed && levenshtein(input, solution) <= allowed;
}

function anyMatch(inputs: string[], solutions: string[]): boolean {
  const normalized = solutions.flatMap(normalize);
  return inputs.flatMap(normalize).some((i) => normalized.some((s) => closeEnough(i, s)));
}

/** Titel ohne Zusätze wie "(Remastered)", "- Radio Edit" oder "feat. X". */
function stripTitle(title: string): string[] {
  const parts = title.split(/\s+[-–—]\s+/);
  while (parts.length > 1 && NOISE.test(parts.at(-1)!)) parts.pop();
  const base = parts.join(" - ").replace(FEAT, "");
  return [title, base, base.replace(BRACKETS, " ").replace(FEAT, "")];
}

export function matchTitle(input: string, solution: string): boolean {
  if (!input.trim()) return false;
  // Titel nur aus Satzzeichen lassen sich nicht normalisieren.
  if (!normalize(solution).length) return input.trim() === solution.trim();
  const inner = [...solution.matchAll(BRACKETS)]
    .map((m) => m[1]!)
    .filter((text) => !NOISE.test(text) && squash(fold(text)).length >= 4);
  return anyMatch(stripTitle(input), [...stripTitle(solution), ...inner]);
}

function splitArtists(artists: string): string[] {
  return artists
    .replace(/[()[\]]/g, " ")
    .split(ARTIST_SEPARATOR)
    .map((part) => part.trim())
    .filter((part) => squash(fold(part)).length >= 2);
}

export function matchArtist(input: string, solution: string): boolean {
  if (!input.trim()) return false;
  if (!normalize(solution).length) return input.trim() === solution.trim();
  const solutions = splitArtists(solution);
  if (anyMatch([input], [solution, ...solutions])) return true;
  // Jeder genannte Interpret muss stimmen, sonst gewänne eine Liste geratener Namen.
  const inputs = splitArtists(input);
  return inputs.length > 0 && inputs.every((i) => anyMatch([i], solutions));
}
