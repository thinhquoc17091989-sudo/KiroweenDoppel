/**
 * What a file's change did, in the functions and classes a person knows it by: new, changed, gone.
 * Compare's Code tab says this on a file's row ("+ weekend_surcharge() · ~ price_basket()") so a
 * block with many files is checked without reading a diff; the diff opens only when wanted.
 *
 * Read from a zero-context diff (`git diff -U0`) and the file's newer text: a definition on an added
 * line is new, on a removed line (and not added back) gone; any other changed line belongs to the
 * nearest definition above it in the newer text. Plain patterns per language, no parser: a name
 * missed is only a shorter row, the diff still shows everything.
 */

export interface FileSymbols { added: string[]; changed: string[]; gone: string[] }

const PY = /\.(py|pyi)$/i;
const JS = /\.(js|jsx|mjs|cjs|ts|tsx|vue|svelte)$/i;
const C_LIKE = /\.(c|cc|cpp|cxx|h|hh|hpp|hxx|ipp|cs|java|kt|kts|scala|go|rs|swift|dart|php)$/i;
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'else', 'do', 'sizeof', 'new', 'throw', 'typeof', 'await', 'elif', 'with', 'using', 'lock', 'foreach', 'synchronized', 'defined']);

const PY_DEF = [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, /^\s*class\s+([A-Za-z_]\w*)/];
const JS_DEF = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/,
  /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  // A method: `name(args) {`, with modifiers before it, not a call (no `;`) nor a keyword.
  /^\s*(?:(?:public|private|protected|static|async|readonly|override|get|set)\s+)*([A-Za-z_$][\w$]*)\s*\([^;]*\)\s*(?::\s*[^{;]+)?\{\s*$/,
];
const C_DEF = [
  /\b(?:fn|func|fun|function|def|sub)\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/,
  /^\s*(?:(?:public|private|protected|internal|export|abstract|sealed|final|static|pub(?:\([^)]*\))?)\s+)*(?:class|struct|interface|enum|trait|impl|record|union)\s+([A-Za-z_]\w*)/,
  // A C, C++, Java or C# function header: words and types, a name, its parameters, no `;`.
  /^[\w\s*&:<>,[\]~]*?\b([A-Za-z_]\w*)\s*\([^;{}]*\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?(?:throws\s+[\w\s,.]+)?\s*\{?\s*$/,
];

/** The name a line defines, if it is a definition in this file's language. */
export function defName(line: string, path: string): string | null {
  const pats = PY.test(path) ? PY_DEF : JS.test(path) ? JS_DEF : C_LIKE.test(path) ? C_DEF : [];
  for (const p of pats) {
    const m = p.exec(line);
    if (m?.[1] && !KEYWORDS.has(m[1])) return m[1];
  }
  return null;
}

const MAX = 6;

/** A file's change, said as its definitions: `diff` from `git diff -U0`, `text` the newer file ('' when it is gone). */
export function symbolsOfChange(path: string, diff: string, text: string): FileSymbols {
  const plus = new Set<string>(), minus = new Set<string>();
  const touched: number[] = [];
  for (const line of diff.split(/\r?\n/)) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      const start = Number(h[1]), count = h[2] === undefined ? 1 : Number(h[2]);
      // Only removed lines (count 0): the change sits after line `start` of the newer text.
      if (count === 0) touched.push(Math.max(1, start));
      else for (let n = start; n < start + count && touched.length < 400; n++) touched.push(n);
      continue;
    }
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) { const d = defName(line.slice(1), path); if (d) plus.add(d); }
    else if (line.startsWith('-')) { const d = defName(line.slice(1), path); if (d) minus.add(d); }
  }
  const added = [...plus].filter((x) => !minus.has(x));
  const gone = [...minus].filter((x) => !plus.has(x));
  // Each changed line's definition: the nearest one above it, at most one per line looked up.
  const lines = text.split(/\r?\n/);
  const defAt = new Map<number, string | null>();
  const owner = (n: number): string | null => {
    for (let i = Math.min(n, lines.length) - 1; i >= 0; i--) {
      if (defAt.has(i)) return defAt.get(i)!;
      const d = defName(lines[i]!, path);
      if (d) { defAt.set(i, d); return d; }
    }
    return null;
  };
  const changed: string[] = [];
  for (const n of touched) {
    const d = owner(n);
    if (d && !added.includes(d) && !changed.includes(d)) changed.push(d);
  }
  return { added: added.slice(0, MAX), changed: changed.slice(0, MAX), gone: gone.slice(0, MAX) };
}
