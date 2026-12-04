/**
 * The map of a project that existed before its architecture was drawn.
 *
 * Code written before Doppelgeist carries no `@doppel` markers, and nobody should have to edit every
 * file to get them. So a block of such a project says where it lives instead: path patterns in
 * the Code column of its diagram (`src/orders/**`, `app/billing.py`). From those, Doppelgeist can tell
 * how much of the code the architecture covers, and, against a snapshot taken when a diagram was
 * approved, which blocks' code has changed since: the question a person coming back to the
 * architecture after a while actually has.
 *
 * Pure: the file list and the snapshots come from the server (mcp/codemap.mjs).
 */
import type { Element } from './model.ts';

/** Files that count as code: what coverage is measured on. Build files and docs are not blocks. */
export const CODE_FILE = /\.(py|pyi|java|kt|kts|scala|c|cc|cpp|cxx|h|hh|hpp|hxx|ipp|cs|go|rs|swift|dart|rb|php|ts|tsx|js|jsx|mjs|cjs|vue|svelte|sql|proto)$/i;

/**
 * Files that are not code but say how it is wired: which topics a service subscribes to, which
 * signals a message carries, which implementation a container builds. Their changes are as much
 * a change to a block as its code's, so they are fingerprinted too, wherever a block's patterns
 * name them; they do not count toward coverage. Lock files churn on every install and are left out.
 */
export const CONFIG_FILE = /\.(json|ya?ml|toml|ini|cfg|conf|properties|csv|xml|arxml|dbc)$/i;
const LOCK_FILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|poetry\.lock|Pipfile\.lock|Cargo\.lock)$/i;
/** What a snapshot fingerprints: code, and the config that wires it. */
export const tracked = (f: string): boolean => CODE_FILE.test(f) || (CONFIG_FILE.test(f) && !LOCK_FILE.test(f));
/** In a snapshot taken before config was fingerprinted, a config file is not news. */
const seen = (snapshot: Snapshot, f: string): boolean => snapshot.config === true || !CONFIG_FILE.test(f);

/** One pattern as a person or Kiro writes it, made comparable: forward slashes, no escapes. */
function tidy(pattern: string): string {
  return pattern.trim().replace(/\\([*_?[\]])/g, '$1').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

const cache = new Map<string, RegExp>();
/**
 * A path pattern as a test. `**` crosses folders, `*` and `?` stay within one; a pattern with no
 * wildcard names a file, or a folder and everything under it (`src/orders` or `src/orders/`).
 */
export function patternTest(pattern: string): RegExp {
  // As written first: tidying it, five replacements, on every file of every block took a second of
  // the review's opening.
  const known = cache.get(pattern);
  if (known) return known;
  const p = tidy(pattern);
  const hit = cache.get(p);
  if (hit) { cache.set(pattern, hit); return hit; }
  let re: string;
  if (!/[*?]/.test(p)) {
    const base = p.replace(/\/+$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&');
    re = `^${base}(/.*)?$`;
  } else {
    re = '^';
    for (let i = 0; i < p.length; i++) {
      const c = p[i]!;
      if (c === '*' && p[i + 1] === '*') {
        // `**/` matches no folder too: `src/**/x.py` covers `src/x.py`.
        if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
      } else if (c === '*') re += '[^/]*';
      else if (c === '?') re += '[^/]';
      else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    re += '$';
  }
  const out = new RegExp(re, 'i');
  cache.set(p, out);
  cache.set(pattern, out);
  return out;
}

export const matches = (path: string, patterns: readonly string[]): boolean => {
  const f = path.replace(/\\/g, '/');
  return patterns.some((p) => patternTest(p).test(f));
};

/** The files of `files` a block's patterns name. */
export const filesOf = (e: Pick<Element, 'code'>, files: readonly string[]): string[] =>
  e.code?.length ? files.filter((f) => matches(f, e.code!)) : [];

export interface Coverage {
  /** Code files in the project. */
  total: number;
  /** Of those, the ones some block's patterns name. */
  covered: number;
  /** Folders holding code no block names, with how many such files each, most first. */
  outside: Array<{ folder: string; files: number }>;
  /** Those files themselves, by path: what the reviewer places in a block or leaves out. */
  outsideFiles: string[];
  /** Blocks whose patterns name no file at all: gone, renamed, or never there. */
  empty: string[];
}

/** How much of the code the blocks account for. Only meaningful once some block has a Code column. */
export function coverageOf(blocks: readonly Pick<Element, 'id' | 'code'>[], files: readonly string[], allFiles: readonly string[] = files): Coverage {
  const code = files.filter((f) => CODE_FILE.test(f));
  const mapped = blocks.filter((b) => b.code?.length);
  const all = mapped.flatMap((b) => b.code!);
  const outsideFiles = code.filter((f) => !matches(f, all));
  const byFolder = new Map<string, number>();
  for (const f of outsideFiles) {
    const folder = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.';
    byFolder.set(folder, (byFolder.get(folder) ?? 0) + 1);
  }
  return {
    total: code.length,
    covered: code.length - outsideFiles.length,
    outside: [...byFolder].map(([folder, n]) => ({ folder, files: n })).sort((a, b) => b.files - a.files || a.folder.localeCompare(b.folder)),
    outsideFiles: [...outsideFiles].sort(),
    // Against every file: a block mapped to a data file (`examples/frames.txt`) names a file too.
    empty: mapped.filter((b) => !allFiles.some((f) => matches(f, b.code!))).map((b) => b.id),
  };
}

/** A diagram's code as it was when it was approved: each file's content hash. */
export interface Snapshot {
  at: string;
  files: Record<string, string>;
  config?: boolean;
  /** What each of its files referred to when approved (refsIn), to tell a new use from an old one. */
  refs?: Record<string, string[]>;
  /** Each block's design fingerprint (hashElement) as its code was taken: one that differs now is still to be built. */
  blocks?: Record<string, string>;
}

export interface BlockChanges { changed: string[]; added: string[]; removed: string[] }

/**
 * What changed in each block's code since the snapshot: files whose content differs, files
 * that are new under its patterns, files that are gone. Blocks with no change are left out.
 */
export function changesSince(blocks: readonly Pick<Element, 'id' | 'code'>[], snapshot: Snapshot, now: Readonly<Record<string, string>>): Map<string, BlockChanges> {
  const out = new Map<string, BlockChanges>();
  const was = Object.keys(snapshot.files);
  const is = Object.keys(now).filter((f) => seen(snapshot, f));
  for (const b of blocks) {
    if (!b.code?.length) continue;
    const before = was.filter((f) => matches(f, b.code!));
    const after = is.filter((f) => matches(f, b.code!));
    const changed = after.filter((f) => snapshot.files[f] !== undefined && snapshot.files[f] !== now[f]);
    const added = after.filter((f) => snapshot.files[f] === undefined);
    const removed = before.filter((f) => now[f] === undefined);
    if (changed.length || added.length || removed.length) out.set(b.id, { changed, added, removed });
  }
  return out;
}

/** Code files added since the snapshot that no block of the diagram names: new code with no home. */
export function newOutside(blocks: readonly Pick<Element, 'code'>[], snapshot: Snapshot & { project?: string[] }, now: Readonly<Record<string, string>>): string[] {
  const known = new Set(snapshot.project ?? Object.keys(snapshot.files));
  const all = blocks.flatMap((b) => b.code ?? []);
  return Object.keys(now).filter((f) => CODE_FILE.test(f) && !known.has(f) && !matches(f, all));
}

// ---------------------------------------------------------------- what the code uses

/**
 * The project files one file refers to: what it imports or includes, resolved to files of the
 * project, and files it names. The second is how hand-written wiring shows: a Python service
 * handed `order_repo` in its constructor never imports order_repo.py, but says its name. A name
 * counts only when it is distinctive (two words, eight letters or more), so `main` or `utils`
 * in a file says nothing. Languages: Python, TypeScript and JavaScript, Java and Kotlin, C and C++.
 */
export function refsIn(path: string, text: string, files: readonly string[]): string[] {
  const out = new Set<string>();
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const has = new Set(files);
  const norm = (p: string) => {
    const parts: string[] = [];
    for (const s of p.split('/')) { if (s === '..') parts.pop(); else if (s && s !== '.') parts.push(s); }
    return parts.join('/');
  };
  const first = (...candidates: string[]) => candidates.map(norm).find((c) => has.has(c) && c !== path);
  const add = (f: string | undefined) => { if (f) out.add(f); };
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();

  if (ext === 'py' || ext === 'pyi') {
    for (const m of text.matchAll(/^\s*from\s+(\.*)([\w.]*)\s+import\s+([^\n#]+)/gm)) {
      const up = m[1]!.length, mod = m[2]!.replace(/\./g, '/');
      const base = up ? [dir, ...Array<string>(up - 1).fill('..'), mod].filter(Boolean).join('/') : mod;
      add(first(`${base}.py`, `${base}/__init__.py`));
      for (const name of m[3]!.replace(/[()]/g, '').split(',').map((s) => s.trim().split(/\s+/)[0]!).filter(Boolean)) add(first(`${base}/${name}.py`));
    }
    for (const m of text.matchAll(/^\s*import\s+([\w.]+)/gm)) { const b = m[1]!.replace(/\./g, '/'); add(first(`${b}.py`, `${b}/__init__.py`)); }
  } else if (/^(ts|tsx|js|jsx|mjs|cjs|vue|svelte)$/.test(ext)) {
    for (const m of text.matchAll(/(?:from|import|require\(|import\()\s*['"](\.[^'"]+)['"]/g)) {
      const b = [dir, m[1]!].filter(Boolean).join('/');
      const stem = b.replace(/\.(m?js|cjs|jsx)$/, '');
      add(first(b, `${stem}.ts`, `${stem}.tsx`, `${stem}.js`, `${stem}.mjs`, `${stem}.jsx`, `${b}/index.ts`, `${b}/index.js`));
    }
  } else if (ext === 'java' || ext === 'kt' || ext === 'kts') {
    for (const m of text.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+?)(?:\.\*)?;?\s*$/gm)) {
      const tail = `/${m[1]!.replace(/\./g, '/')}`;
      add(files.find((f) => f !== path && (f.endsWith(`${tail}.java`) || f.endsWith(`${tail}.kt`))));
    }
  } else if (ext === 'rs') {
    // `use crate::sensors::imu::Imu;`, `crate::config::Params`, `super::pid::{Pid, Gains}`: a path
    // down from the crate's root (the folder holding lib.rs or main.rs) or up from this module, to
    // the file of the longest module it names (`imu.rs` or `imu/mod.rs`). A `mod x;` line declares
    // a module rather than using it, and is not counted.
    const parent = (d: string) => (d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '');
    // The library's root first: a binary's main.rs nearer by (the drone's src/app/main.rs) is a
    // crate of its own, and the modules beside it belong to the library above.
    const up = (root: string) => { let d = dir; for (;;) { if (has.has(`${d ? `${d}/` : ''}${root}`)) return d; if (!d) return null; d = parent(d); } };
    const crate = up('lib.rs') ?? up('main.rs') ?? dir;
    const stem = path.slice(path.lastIndexOf('/') + 1).replace(/\.rs$/, '');
    const self = /^(mod|lib|main)$/.test(stem) ? dir : [dir, stem].filter(Boolean).join('/');
    const resolve = (base: string, segs: string[]) => {
      for (let k = segs.length; k > 0; k--) {
        const m = [base, ...segs.slice(0, k)].filter(Boolean).join('/');
        const hit = first(`${m}.rs`, `${m}/mod.rs`);
        if (hit) return hit;
      }
      return undefined;
    };
    for (const m of text.matchAll(/\b(crate|super|self)((?:::\w+)*)(?:::\{([^}]*)\})?/g)) {
      const base = m[1] === 'crate' ? crate : m[1] === 'super' ? parent(self) : self;
      const head = m[2]!.split('::').filter(Boolean);
      const items = m[3] ? m[3].split(',').map((x) => x.trim().split('::').filter((w) => w && w !== 'self')) : [[]];
      for (const item of items) add(resolve(base, [...head, ...item.map((w) => w.trim())]));
    }
  } else if (/^(c|cc|cpp|cxx|h|hh|hpp|hxx|ipp)$/.test(ext)) {
    for (const m of text.matchAll(/#\s*include\s*"([^"]+)"/g)) {
      add(first([dir, m[1]!].filter(Boolean).join('/')) ?? files.find((f) => f !== path && (f === m[1] || f.endsWith(`/${m[1]}`))));
    }
  }

  // Names: a distinctive file name said in this file, as written or in CamelCase.
  const key = (s: string) => s.replace(/[_-]/g, '').toLowerCase();
  const stems = new Map<string, string[]>();
  for (const f of files) {
    if (f === path || !CODE_FILE.test(f)) continue;
    const name = f.slice(f.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    const words = name.split(/[_-]|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
    if (words.length < 2 || key(name).length < 8 || /test|spec/i.test(name)) continue;
    stems.set(key(name), [...(stems.get(key(name)) ?? []), f]);
  }
  if (stems.size) {
    for (const m of text.matchAll(/[A-Za-z][A-Za-z0-9_]{7,}/g)) {
      const hit = stems.get(key(m[0]));
      if (hit?.length === 1) out.add(hit[0]!);
    }
  }
  out.delete(path);
  return [...out].sort();
}

/** A new use of one block by another, since the snapshot, that no diagram draws. */
export interface Dependency {
  from: string;
  to: string;
  file: string;
  uses: string;
  /** A link is drawn, but only the other way: the use now also runs against it (a cycle, often). */
  reverse?: boolean;
}

/**
 * Uses between blocks that are new since the snapshot and drawn nowhere: a file of `own` (this
 * diagram's blocks) now refers to a file of another block, where it did not when approved, and
 * no link draws it that way in any diagram (one drawn only the other way is reported as such: a
 * use against the drawn direction is how a cycle starts). Each file belongs to the block whose pattern names
 * it most narrowly. A snapshot taken before uses were recorded says nothing here.
 */
export function newDependencies(own: readonly Pick<Element, 'id' | 'code'>[], all: readonly Pick<Element, 'id' | 'code'>[], snapshot: Snapshot,
  refs: Readonly<Record<string, readonly string[]>>, drawn: (a: string, b: string) => boolean): Dependency[] {
  if (!snapshot.refs) return [];
  const owner = (f: string): string | undefined => {
    let best: { id: string; len: number } | undefined;
    for (const b of all) for (const p of b.code ?? []) if (patternTest(p).test(f) && (!best || p.length > best.len)) best = { id: b.id, len: p.length };
    return best?.id;
  };
  const out = new Map<string, Dependency>();
  for (const b of own) {
    for (const f of Object.keys(refs).filter((x) => matches(x, b.code ?? []))) {
      if (owner(f) !== b.id) continue;
      const then = new Set(snapshot.refs[f] ?? []);
      for (const r of refs[f]!) {
        if (then.has(r)) continue;
        const to = owner(r);
        if (!to || to === b.id || drawn(b.id, to) || out.has(`${b.id}>${to}`)) continue;
        out.set(`${b.id}>${to}`, { from: b.id, to, file: f, uses: r, ...(drawn(to, b.id) ? { reverse: true } : {}) });
      }
    }
  }
  return [...out.values()];
}

/** A file of a block that is gone from where it was and is now somewhere else. */
export interface Move { block: string; from: string; to: string }

/**
 * Files that moved since the snapshot: gone from where a block names them, and now at a path the
 * snapshot did not have, with the same content, or failing that the same file name, once. A rename
 * of a folder otherwise reads as code gone and new code no block covers.
 */
export function movesSince(blocks: readonly Pick<Element, 'id' | 'code'>[], snapshot: Snapshot & { project?: string[] }, now: Readonly<Record<string, string>>): Move[] {
  const known = new Set([...(snapshot.project ?? []), ...Object.keys(snapshot.files)]);
  const fresh = Object.keys(now).filter((f) => !known.has(f));
  const taken = new Set<string>();
  const out: Move[] = [];
  const nameOf = (f: string) => f.slice(f.lastIndexOf('/') + 1);
  for (const b of blocks) {
    for (const f of Object.keys(snapshot.files).filter((x) => matches(x, b.code ?? []) && now[x] === undefined)) {
      const free = fresh.filter((x) => !taken.has(x));
      const same = free.filter((x) => now[x] === snapshot.files[f]);
      const named = free.filter((x) => nameOf(x) === nameOf(f));
      const to = same.length === 1 ? same[0] : named.length === 1 ? named[0] : undefined;
      if (!to) continue;
      taken.add(to);
      out.push({ block: b.id, from: f, to });
    }
  }
  return out;
}

/** A block's Code patterns with moved files and folders written where they are now. */
export function repath(code: readonly string[], moves: readonly Move[]): string[] {
  const dirOf = (f: string) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '');
  // A folder moves when every file the patterns named in it went to the same new folder.
  const dirs = new Map<string, Set<string>>();
  for (const m of moves) dirs.set(dirOf(m.from), (dirs.get(dirOf(m.from)) ?? new Set<string>()).add(dirOf(m.to)));
  return code.map((p) => {
    const t = tidy(p);
    const file = moves.find((m) => m.from === t);
    if (file) return file.to;
    const bare = t.replace(/\/+$/, '').replace(/\/\*\*?$/, '');
    for (const [from, to] of dirs) {
      if (to.size !== 1 || !from) continue;
      const into = [...to][0]!;
      if (bare === from) return t.replace(from, into);
      if (bare.startsWith(`${from}/`)) return t.replace(`${from}/`, `${into}/`);
    }
    return p;
  });
}

// ---------------------------------------------------------------- one block's code, traced

/**
 * The block a file belongs to: of `here` (the blocks of the diagram on screen) first, so a file is
 * said to belong to "Drivers" on the overview even when a deeper diagram splits Drivers up; else of
 * `all`. Of several, the one whose pattern names it most narrowly.
 */
export function ownerOf(file: string, here: readonly Pick<Element, 'id' | 'code'>[], all: readonly Pick<Element, 'id' | 'code'>[] = here): string | undefined {
  const best = (blocks: readonly Pick<Element, 'id' | 'code'>[]) => {
    let hit: { id: string; len: number } | undefined;
    for (const b of blocks) for (const p of b.code ?? []) if (patternTest(p).test(file) && (!hit || p.length > hit.len)) hit = { id: b.id, len: p.length };
    return hit?.id;
  };
  return best(here) ?? best(all);
}

/** One block using another, as its code shows it: the first file pair found, and how many there are. */
export interface Use { other: string; way: 'out' | 'in'; file: string; uses: string; count: number }

/**
 * What block `id`'s code uses of other blocks (`out`), and what uses it (`in`), from the files each
 * file imports, includes or names (`refs`). Files are attributed with ownerOf, so a use counts once
 * per pair of blocks and way, however many files make it.
 */
export function usesOf(id: string, here: readonly Pick<Element, 'id' | 'code'>[], all: readonly Pick<Element, 'id' | 'code'>[],
  refs: Readonly<Record<string, readonly string[]>>): Use[] {
  const owner = new Map<string, string | undefined>();
  const of = (f: string) => { if (!owner.has(f)) owner.set(f, ownerOf(f, here, all)); return owner.get(f); };
  const out = new Map<string, Use>();
  const note = (way: 'out' | 'in', other: string, file: string, uses: string) => {
    const k = `${way}:${other}`;
    const u = out.get(k);
    if (u) u.count++;
    else out.set(k, { other, way, file, uses, count: 1 });
  };
  for (const [file, used] of Object.entries(refs)) {
    const from = of(file);
    if (!from) continue;
    for (const r of used) {
      const to = of(r);
      if (!to || to === from) continue;
      if (from === id) note('out', to, file, r);
      else if (to === id) note('in', from, file, r);
    }
  }
  return [...out.values()];
}

/**
 * The name a message or step is about, to find in the code: a call (`cell_meas_update()`,
 * `hal_afe_read_cells(chip, raw)`), else a snake_case or CONSTANT name (`EV_CAR_ARRIVED`).
 */
export function symbolIn(label: string): string | null {
  const call = /([A-Za-z_]\w*)\s*\(/.exec(label);
  if (call) return call[1]!;
  return /\b([A-Za-z_]\w*_\w+|[A-Z][A-Z0-9_]{3,})\b/.exec(label)?.[1] ?? null;
}

/** A line that is only a comment: `//`, `/*`, a doc comment's ` * `, or `#` that is not the preprocessor's. */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#(?!\s*(?:define|include|if|ifdef|ifndef|else|elif|endif|pragma)\b))/;

/** Words a step says that never name anything in the code. */
const FILLER = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'are', 'was', 'its', 'one', 'add', 'set', 'get', 'yes', 'any', 'each', 'all']);

/**
 * The line a step written in words is done on, for "go to the code" from an activity or a
 * message with no code name ("IMU calibrated?" is `(!i.imu_calibrated)`, "Clear the due list" is
 * `due.clear();`): of the block's own files, the line, outside comments, whose names hold most of
 * the step's words. A word counts when a name starts with it or it starts with a name of four
 * letters or more ("barometer" and `baro`); a line that does something (a call, a test, an
 * assignment) beats one that only declares a field. At least half the words must be found.
 * The drone's arming checks opened at the top of their file before: their words are no name.
 */
export function findPhrase(text: string, files: ReadonlyArray<{ path: string; text: string }>,
  preferred: readonly string[] = []): { path: string; line: number } | null {
  // Split as the code is ("BagScreened" is bag and screened); a number counts, so level 3 is not level 1.
  const split = (t: string): string[] => t.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const words = [...new Set(split(text))].filter((w) => (w.length >= 3 || /^\d+$/.test(w)) && !FILLER.has(w));
  if (!words.length) return null;
  const said = (w: string, t: string) => t === w || t.startsWith(w) || (t.length >= 4 && w.startsWith(t)) || (w.length >= 6 && t.length >= 6 && t.slice(0, 5) === w.slice(0, 5));
  let best: { path: string; line: number; score: number } | null = null;
  for (const f of files) {
    if (preferred.length && !matches(f.path, preferred)) continue;
    // Tests say the same words (`fn dispatch_order_puts_sensors_first`): the code under test wins.
    const testFile = /(^|\/)(tests?|spec|__tests__)\/|[._-](test|spec)\.\w+$|Test\.(java|kt)$/i.test(f.path);
    let inTests = false;
    const lines = f.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      if (/^\s*#\[cfg\(test\)\]/.test(l)) inTests = true;
      if (testFile || inTests || COMMENT_LINE.test(l)) continue;
      // Names only: a string's words are what the program prints ("IMU calibration not finished").
      const code = l.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, ' ');
      const names = split(code), quoted = split(l).filter((t) => !names.includes(t));
      // A word in a name counts whole; one only in quoted text (an alarm's "SCR-L2-") counts half.
      const found = words.reduce((n, w) => n + (names.some((t) => said(w, t)) ? 1 : quoted.some((t) => said(w, t)) ? 0.5 : 0), 0);
      if (found < Math.max(1, Math.ceil(words.length / 2))) continue;
      const score = found
        + (/[(=<>!]/.test(code) ? 0.5 : 0) // does something, not only declares
        - (/=>\s*["']/.test(l) ? 1 : 0) // a name table's arm (`X => "X",`)
        + (0.4 * found) / names.length; // of two as good, the line that says little else
      if (!best || score > best.score) best = { path: f.path, line: i + 1, score };
    }
  }
  return best ? { path: best.path, line: best.line } : null;
}

/**
 * The line a step or state names outright: its `%% at:` is the line of code, copied by whoever drew the
 * view from the code (`if self.waypoints.is_empty() {`), so no guessing from words is needed. Found by
 * its text, not a line number, so it still lands when lines above it move. Blanks are not compared;
 * a comment's line never counts. Of the block's own files first (`preferred`), then any.
 *
 * A line several places share (`if !self.initialised {` is in two functions of the drone's battery
 * monitor) says which: `update | if !self.initialised {` is the one after `update`'s definition.
 */
export function findAnchor(at: string, files: ReadonlyArray<{ path: string; text: string }>,
  preferred: readonly string[] = []): { path: string; line: number } | null {
  const squash = (t: string) => t.replace(/\s+/g, ' ').trim();
  // "scope | line": the scope is a name (a function, a type, `Type::method`), then a bar with spaces round it.
  const scoped = /^([A-Za-z_][\w:.]*)\s+\|\s+(.+)$/.exec(at.trim());
  const want = squash(scoped ? scoped[2]! : at);
  if (want.length < 3) return null;
  if (scoped) {
    // Where the scope is defined, indented or not (a method sits inside its type): a keyword form
    // (`fn update`, `def update`, `function update`), else a C-like signature that does not end in `;`.
    const name = scoped[1]!.split(/::|\./).pop()!.replace(/[^\w]/g, '');
    const defines = new RegExp(String.raw`\b(?:fn|def|function|func|fun|sub)\s+${name}\b|^\s*(?!return\b|if\b|while\b|for\b|switch\b|else\b|case\b)[A-Za-z_][\w\s*&:<>,\[\]]*\b${name}\s*\([^;]*$`);
    for (const f of [...files].sort((a, b) => Number(matches(b.path, preferred)) - Number(matches(a.path, preferred)))) {
      const lines = f.text.split(/\r?\n/);
      const home = lines.findIndex((l) => !COMMENT_LINE.test(l) && defines.test(l));
      if (home < 0) continue;
      for (let i = home; i < lines.length; i++) if (!COMMENT_LINE.test(lines[i]!) && squash(lines[i]!).includes(want)) return { path: f.path, line: i + 1 };
    }
  }
  const order = [...files].sort((a, b) => Number(matches(b.path, preferred)) - Number(matches(a.path, preferred)));
  for (const f of order) {
    if (preferred.length && !matches(f.path, preferred)) continue;
    const lines = f.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) if (!COMMENT_LINE.test(lines[i]!) && squash(lines[i]!).includes(want)) return { path: f.path, line: i + 1 };
  }
  return null;
}

/**
 * Where `symbol` is defined, for "go to the code" from a diagram: the files a block owns first
 * (`preferred`), then the rest. A definition beats a declaration (a C prototype ends in `;`),
 * and any definition beats a mere use. Line numbers count from 1.
 */
export function findDefinition(symbol: string, files: ReadonlyArray<{ path: string; text: string }>,
  preferred: readonly string[] = [], part = false): { path: string; line: number } | null {
  if (!/^[A-Za-z_]\w*$/.test(symbol)) return null;
  const s = symbol;
  // `part`: the word is the end of a name, as a state's name is of its constant ("Precharge" of
  // BMS_STATE_PRECHARGE): where the code handles it (its `case`), else where it is declared.
  const kinds: RegExp[] = part ? [
    // C's `case X:`, Java's `case X ->`, Rust's `X => {` (the baggage system's modes, the drone's):
    // where the state is handled. A Rust arm that only maps it to a value (`Mode::X => "X",`, a
    // name table) comes after, so the drone's Disarmed opens on its update logic, not its label.
    new RegExp(String.raw`\bcase\s+(?:\w+(?:\.|::))?\w*${s}\s*(?::|->)|^\s*(?:\w+::)?\w*${s}\b[^=]*=>\s*\{|^\s*(?:elif|if)\s+\w+\s*==\s*\w*\.?${s}\b`, 'i'),
    new RegExp(String.raw`^\s*(?:\w+::)?\w*${s}\b[^=]*=>`, 'i'),
    // Its declaration, one to a line or several (`STARTUP, NORMAL, DEGRADED;`).
    new RegExp(String.raw`^\s*(?:\w+\s*,\s*)*\w*${s}\s*(?:=[^=]|,|;|\(|\{|$)`, 'i'),
    new RegExp(String.raw`\b\w*${s}\b`, 'i'),
  ] : [
    // A function: C (not a prototype, not a call statement), Python, TypeScript and JavaScript.
    new RegExp(String.raw`^(?!\s*(?:return|if|while|for|switch|else|case)\b)[A-Za-z_][\w\s*]*\b${s}\s*\([^;]*$`),
    new RegExp(String.raw`^\s*(?:async\s+)?def\s+${s}\s*\(|^\s*class\s+${s}\b|\bfunction\s+${s}\s*\(|\b${s}\s*=\s*(?:async\s*)?\(`),
    // A type, a macro or an enum constant.
    new RegExp(String.raw`^\s*#\s*define\s+${s}\b|\}\s*${s}\s*;|^\s*(?:typedef\s+)?(?:struct|enum|union)\s+${s}\b|^\s*${s}\s*(?:=[^=]|,|$)`),
    // Anything that names it, in the block's own files only.
    new RegExp(String.raw`\b${s}\b`),
  ];
  const order = [...files].sort((a, b) => Number(matches(b.path, preferred)) - Number(matches(a.path, preferred)));
  for (const [k, re] of kinds.entries()) {
    for (const f of order) {
      if (k === kinds.length - 1 && !matches(f.path, preferred)) continue;
      const lines = f.text.split(/\r?\n/);
      // Never a comment's line: a class's doc that draws its states (`* LEVEL1 -CLEAR-> CLEARED`)
      // is not where they are.
      const at = lines.findIndex((l) => !COMMENT_LINE.test(l) && re.test(l));
      if (at >= 0) return { path: f.path, line: at + 1 };
    }
  }
  return null;
}
