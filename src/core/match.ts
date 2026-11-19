/**
 * Deciding whether two names mean the same thing.
 *
 * Designs name the same component twice, differently: `ShortenApi` in the diagram and
 * `src/shorten-api.ts` in the table beside it, or `KanaData` and `kana-data.js`. Nothing
 * says they are the same except that a person reading both can tell, so this is the
 * approximation — compare by WORDS rather than by string, ignoring the punctuation, the
 * casing and the file extension that differ for reasons of convention rather than meaning.
 *
 * Shared by the spec importer, which joins a design's Components table to its flowchart,
 * and by the architecture parser, which joins an attributes table to the diagram above it.
 * They were solving the same problem, and only one of them was solving it well.
 */

/** Words that carry no identity, so they never decide whether two names mean the same. */
const NOISE = new Set(['and', 'or', 'the', 'of', 'a', 'an', 'pure', 'js', 'ts', 'mjs', 'module', 'src', 'lib', 'app']);

/** Splits a name into comparable words, through camelCase as well as punctuation. */
export function tokens(s: string): string[] {
  return s
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !NOISE.has(t));
}

/** "schedule" and "scheduler" are the same word for this purpose; "quiz" and "queue" are not. */
export const sameWord = (a: string, b: string): boolean =>
  a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/**
 * How well a name matches a candidate, given everything the candidate is known by.
 *
 * EVERY word of the name must appear in the candidate, which is what stops `quiz-builder`
 * attaching itself to `Session queue builder` on the strength of one shared word. The score
 * rewards a tight fit, so the closest candidate wins when several could take it. Zero means
 * no match at all, and a caller should treat that as "these are different things".
 */
export function matchScore(name: string, knownAs: string[]): number {
  const want = tokens(name);
  if (!want.length) return 0;
  const have = knownAs.flatMap(tokens);
  if (!have.length) return 0;
  if (!want.every((w) => have.some((h) => sameWord(w, h)))) return 0;
  return 100 - Math.abs(have.length - want.length); // fewer spare words means a tighter fit
}

/** The best match among candidates, or null when nothing matches well enough to claim. */
export function bestMatch<T>(name: string, candidates: T[], knownAs: (c: T) => string[]): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const c of candidates) {
    const score = matchScore(name, knownAs(c));
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return best;
}
