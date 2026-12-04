/**
 * The file side of a project's code map (src/core/codemap.ts): which files the project has, what
 * each one holds now (a content hash), and a snapshot per diagram of what its blocks' code held
 * when the diagram was approved. No git: a project may not use it, or use something else, so
 * Doppelgeist keeps its own record, in `.doppel/baseline/`, one file per diagram, so two people approving
 * different diagrams on two branches never edit the same file (`.doppel/baseline.json`, the one file
 * it used to be, is still read, and moved over when next written).
 *
 * Hashing is kept cheap: `.doppel/hashes.json` remembers each file's size and modification time
 * with its hash, and a file is read again only when one of those changed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { CODE_FILE, filesOf, matches, refsIn, repath, tracked } from '../dist-node/core/codemap.js';
import { parse as parseArch, print } from '../dist-node/core/mermaid.js';
import { hashElement } from '../dist-node/core/trace.js';
import { gitHead } from '../dev/commits.mjs';

/** Folders that are never a project's own code. */
const SKIP = new Set(['node_modules', '.git', '.hg', '.svn', '.doppel', '.kiro', 'architecture', 'dist', 'build', 'out', 'target',
  '.venv', 'venv', 'env', '__pycache__', '.pytest_cache', '.mypy_cache', '.gradle', '.idea', '.vscode', 'coverage',
  'eval', '.tox', 'site-packages', 'vendor', 'third_party', 'external', '_deps']);

/**
 * bin/ and obj/: build output in .NET and Java (compiled files, beside a project file), a project's own
 * scripts in Node and Python. Skipped by name, Doppelgeist's own repo had its bin/*.mjs in no block and
 * never drifting. Skipped only when they hold what a build writes, or sit beside a .NET project.
 */
const MAYBE_BUILD = new Set(['bin', 'obj']);
const BUILT = /\.(dll|exe|pdb|class|jar|war|o|obj|so|dylib|a|lib|pyc|nupkg)$/i;
const DOTNET = /\.(csproj|fsproj|vbproj|sln)$/i;
function buildOutput(dir) {
  try { if (readdirSync(join(dir, '..')).some((n) => DOTNET.test(n))) return true; } catch { /* no parent to read */ }
  let seen = 0;
  const holds = (d, depth) => {
    let names = [];
    try { names = readdirSync(d, { withFileTypes: true }); } catch { return false; }
    for (const e of names) {
      if (++seen > 400) return false;
      if (e.isDirectory()) { if (depth < 3 && holds(join(d, e.name), depth + 1)) return true; } else if (BUILT.test(e.name)) return true;
    }
    return false;
  };
  return holds(dir, 0);
}

/** Extra patterns from `.doppelignore`, one per line, the way a person keeps generated code out. */
function ignored(root) {
  try {
    return readFileSync(join(root, '.doppelignore'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  } catch { return []; }
}

/** Every file of the project, relative, with forward slashes, and its size and modification time. */
export function listFiles(root) {
  const extra = ignored(root);
  const out = [];
  const walk = (dir) => {
    let names = [];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (SKIP.has(name) || /^cmake-build-/.test(name) || (name.startsWith('.') && name !== '.github')) continue;
      const full = join(dir, name);
      let st;
      try { st = statSync(full); } catch { continue; }
      const rel = relative(root, full).split('\\').join('/');
      if (extra.length && matches(rel, extra)) continue;
      if (st.isDirectory() && MAYBE_BUILD.has(name) && buildOutput(full)) continue;
      if (st.isDirectory()) walk(full);
      else if (st.size < 5_000_000) out.push({ path: rel, size: st.size, mtime: Math.round(st.mtimeMs) });
    }
  };
  walk(root);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * A file's content hash, its line endings read as LF. Kiro writes LF; git on Windows (core.autocrlf)
 * writes CRLF on every checkout, stash or reset, so the same code hashed differently and showed as
 * drift on the review while Compare, reading git, saw nothing (project 22, an edit undone). The hash
 * of the bytes as they are is kept too for a CRLF file: snapshots taken before this read it so.
 */
function contentHashes(buf) {
  const sha = (b) => createHash('sha1').update(b).digest('hex').slice(0, 16);
  const raw = sha(buf);
  if (!buf.includes(13)) return { hash: raw };
  return { hash: sha(Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')), raw };
}
const HASH_VERSION = 2;

/** Every code and config file's content hash now: `{ path: hash }` (codemap.ts `tracked`). */
export function hashCode(root) {
  const cachePath = join(root, '.doppel', 'hashes.json');
  let cache = {};
  try { cache = JSON.parse(readFileSync(cachePath, 'utf8')); } catch { /* first time */ }
  const next = {};
  const out = {};
  for (const f of listFiles(root)) {
    if (!tracked(f.path)) continue;
    const was = cache[f.path];
    let h = was && was.v === HASH_VERSION && was.size === f.size && was.mtime === f.mtime ? { hash: was.hash, ...(was.raw ? { raw: was.raw } : {}) } : null;
    if (!h) {
      try { h = contentHashes(readFileSync(join(root, f.path))); } catch { continue; }
    }
    next[f.path] = { v: HASH_VERSION, size: f.size, mtime: f.mtime, ...h };
    out[f.path] = h.hash;
  }
  try { mkdirSync(join(root, '.doppel'), { recursive: true }); writeFileSync(cachePath, JSON.stringify(next)); } catch { /* a cache */ }
  return out;
}

const legacyBaselinePath = (root) => join(root, '.doppel', 'baseline.json');
const baselineDir = (root) => join(root, '.doppel', 'baseline');
const baselineFile = (root, diagram) => join(baselineDir(root), `${encodeURIComponent(diagram)}.json`);

/** Every diagram's snapshot: `{ [diagram]: { at, files, project } }`, the diagram as its path under architecture/. */
export function readBaselines(root) {
  let all = {};
  try { all = JSON.parse(readFileSync(legacyBaselinePath(root), 'utf8')).diagrams ?? {}; } catch { /* none kept the old way */ }
  try {
    for (const name of readdirSync(baselineDir(root))) {
      if (!name.endsWith('.json')) continue;
      try { all[decodeURIComponent(name.slice(0, -5))] = JSON.parse(readFileSync(join(baselineDir(root), name), 'utf8')); } catch { /* a broken file is skipped */ }
    }
  } catch { /* none yet */ }
  // Taken before line endings were read as LF: a CRLF file's hash then was of its bytes as they are.
  // Where that is the file's hash as it is now, it is the same code, and gets today's hash.
  let cache = {};
  try { cache = JSON.parse(readFileSync(join(root, '.doppel', 'hashes.json'), 'utf8')); } catch { /* none yet */ }
  for (const b of Object.values(all)) {
    for (const [path, hash] of Object.entries(b?.files ?? {})) {
      const now = cache[path];
      if (now?.raw && now.raw === hash) b.files[path] = now.hash;
    }
  }
  return all;
}

/** Snapshots written, a file per diagram: `only` those named, every one when moving the old single file over. */
function writeBaselines(root, all, only) {
  mkdirSync(baselineDir(root), { recursive: true });
  const legacy = existsSync(legacyBaselinePath(root));
  for (const [diagram, b] of Object.entries(all)) {
    if (legacy || !only || only.includes(diagram)) writeFileSync(baselineFile(root, diagram), `${JSON.stringify(b, null, 1)}\n`);
  }
  if (legacy) rmSync(legacyBaselinePath(root), { force: true });
}

/**
 * Records what a diagram's blocks' code holds now, as approved: called when the diagram is
 * approved, and when a person looks at what changed and says it still matches.
 */
export function recordBaseline(root, diagram, patterns, now = hashCode(root), blocks = {}, { keepChanged = false, codeOf = {} } = {}) {
  const all = readBaselines(root);
  // Approving a change to a block does not change its code: until the code catches up (it is
  // generated and recorded, or a person says it still matches), the block is remembered as it
  // was, so it reads as needing its code updated. Without this, approving Report's new 80%
  // warning made Report look up to date, and Generate left it out.
  // Unless its code had already moved: then the diagram was brought up to date with the code
  // ("Ask Kiro to update the diagram"), and the two agree again.
  if (keepChanged) {
    const prev = all[diagram];
    const was = prev?.blocks ?? {};
    const codeMoved = (id) => {
      const pats = codeOf[id];
      if (!prev || !pats?.length) return false;
      return Object.keys(now).some((f) => matches(f, pats) && (prev.config || prev.files[f] !== undefined) && prev.files[f] !== now[f])
        || Object.keys(prev.files).some((f) => matches(f, pats) && now[f] === undefined);
    };
    blocks = Object.fromEntries(Object.entries(blocks).map(([id, h]) => [id, was[id] !== undefined && was[id] !== h && !codeMoved(id) ? was[id] : h]));
  }
  const files = {};
  for (const [path, hash] of Object.entries(now)) if (patterns.length && matches(path, patterns)) files[path] = hash;
  // Each block's definition as approved (hashElement), so a block the architecture later changes
  // reads as needing its code updated, though its files are all still there.
  // What each of its files uses now, so a later use of another block can be told from an old one.
  const uses = refsOf(root, now);
  const refs = Object.fromEntries(Object.keys(files).filter((f) => uses[f]).map((f) => [f, uses[f]]));
  // The commit checked out too, where there is git: the commits since are what changed the code (dev/commits.mjs).
  const head = gitHead(root);
  all[diagram] = { at: new Date().toISOString(), ...(head ? { head } : {}), files, project: Object.keys(now), blocks, config: true, refs };
  writeBaselines(root, all, [diagram]);
  return all[diagram];
}

/**
 * Drift entries for a project with a map: a block whose Code patterns name files has code, even
 * though nothing generated it and trace.json has no row for it. Without this, every block of an
 * existing project read "no generated code", and Generate offered to write it all again.
 */
// Every file counts here, not only code: a block mapped to `examples/frames.txt` (a data file
// the tool reads) exists as much as one mapped to `src/decoder.cpp`, and must not be offered for
// generation as if it were missing.
export function withMappedCode(entries, elements, root, files = listFiles(root).map((f) => f.path)) {
  const byId = new Map(elements.map((e) => [e.id, e]));
  // The definition each block had when its diagram was last approved, from any diagram.
  const approvedAs = new Map();
  for (const b of Object.values(readBaselines(root))) for (const [id, h] of Object.entries(b.blocks ?? {})) approvedAs.set(id, h);
  return entries.map((x) => {
    const e = byId.get(x.id);
    if (x.state === 'in-sync' || !e?.code?.length) return x;
    const was = approvedAs.get(e.id);
    const now = hashElement(e);
    // Generated once, then its diagram was brought up to date with the code: the generated-code
    // record is older than that approval, which says the code and this definition agree.
    if (x.state === 'stale') return was === now ? { ...x, state: 'in-sync' } : x;
    const mine = filesOf(e, files);
    if (!mine.length) return x;
    // Its files are there; but if the architecture changed the block since, its code has to follow.
    const state = was && was !== now ? 'stale' : 'in-sync';
    return { ...x, state, codePath: mine[0], mapped: mine.length };
  });
}

/** Each block's definition now, as a snapshot keeps it. */
export const blockHashes = (elements) => Object.fromEntries(elements.filter((e) => e.code?.length).map((e) => [e.id, hashElement(e)]));

export const hasCodeMap = (root) => existsSync(legacyBaselinePath(root))
  || (existsSync(baselineDir(root)) && readdirSync(baselineDir(root)).some((n) => n.endsWith('.json')));

/**
 * What every code file refers to now (codemap.ts refsIn): `{ path: [files] }`. Kept in
 * `.doppel/refs.json` by content hash, so a file is read again only when it changed.
 */
/** Raised whenever refsIn reads code differently, so every file's cached refs are read again. */
const REFS_VERSION = 2;

export function refsOf(root, now = hashCode(root)) {
  const cachePath = join(root, '.doppel', 'refs.json');
  let cache = {};
  try { cache = JSON.parse(readFileSync(cachePath, 'utf8')); } catch { /* first time */ }
  const files = Object.keys(now);
  // A file names others by what exists: a new file can make an old one refer to it. And by how
  // they are read: a cache written before Rust's `use crate::` paths were followed is read again.
  const world = createHash('sha1').update(`${REFS_VERSION}\n${files.join('\n')}`).digest('hex').slice(0, 12);
  const next = {}, out = {};
  for (const f of files) {
    if (!CODE_FILE.test(f)) continue;
    const hit = cache[f];
    let refs = hit && hit.hash === now[f] && hit.world === world ? hit.refs : null;
    if (!refs) { try { refs = refsIn(f, readFileSync(join(root, f), 'utf8'), files); } catch { continue; } }
    next[f] = { hash: now[f], world, refs };
    out[f] = refs;
  }
  try { mkdirSync(join(root, '.doppel'), { recursive: true }); writeFileSync(cachePath, JSON.stringify(next)); } catch { /* a cache */ }
  return out;
}

/**
 * Files that moved (codemap.ts movesSince), written where they are now: every block in every
 * diagram whose Code names them is pointed at the new place, and every snapshot remembers them
 * there, with the content they had, so an edit made while moving still shows as a change.
 * Returns the diagrams rewritten.
 */
export function applyMoves(root, moves) {
  const archDir = join(root, 'architecture');
  const written = [];
  const walk = (dir) => {
    let names = [];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { walk(full); continue; }
      if (!/\.md$/i.test(name) || /\.(state|seq|activity)\.md$/i.test(name) || name === 'platform.md') continue;
      const text = readFileSync(full, 'utf8');
      const m = parseArch(text);
      let changed = false;
      const elements = m.elements.map((e) => {
        if (!e.code?.length) return e;
        const code = repath(e.code, moves);
        if (code.join('|') === e.code.join('|')) return e;
        changed = true;
        return { ...e, code };
      });
      if (!changed) continue;
      writeFileSync(full, print({ ...m, elements }), 'utf8');
      written.push(relative(archDir, full).split('\\').join('/'));
    }
  };
  walk(archDir);
  const all = readBaselines(root);
  const to = new Map(moves.map((m) => [m.from, m.to]));
  for (const b of Object.values(all)) {
    // A use of a file that moved is the same use: its old path, wherever recorded, becomes the new one.
    if (b.refs) for (const f of Object.keys(b.refs)) b.refs[f] = b.refs[f].map((r) => to.get(r) ?? r);
    for (const mv of moves) {
      if (b.files[mv.from] !== undefined) { b.files[mv.to] = b.files[mv.from]; delete b.files[mv.from]; }
      if (b.refs?.[mv.from]) { b.refs[mv.to] = b.refs[mv.from]; delete b.refs[mv.from]; }
      if (b.project) b.project = b.project.map((f) => (f === mv.from ? mv.to : f));
    }
  }
  writeBaselines(root, all);
  return written;
}

/**
 * A build adopted into a diagram's snapshot: the files of the blocks Generate built, and their
 * definitions, as they are now, so the code Kiro wrote for an approved design is not read as code
 * changed since approval. The rest of the snapshot (other blocks' drift) is left as it was.
 */
export function adoptBuild(root, diagram, elements) {
  const all = readBaselines(root);
  const b = all[diagram];
  if (!b) return false;
  const now = hashCode(root);
  const patterns = elements.flatMap((e) => e.code ?? []);
  for (const f of Object.keys(b.files)) if (matches(f, patterns) && now[f] === undefined) delete b.files[f];
  for (const [f, h] of Object.entries(now)) if (matches(f, patterns)) b.files[f] = h;
  b.project = [...new Set([...(b.project ?? []), ...Object.keys(now).filter((f) => matches(f, patterns))])];
  b.blocks = { ...(b.blocks ?? {}), ...blockHashes(elements) };
  const uses = refsOf(root, now);
  b.refs = { ...(b.refs ?? {}) };
  for (const f of Object.keys(b.files)) if (matches(f, patterns) && uses[f]) b.refs[f] = uses[f];
  // The commit their code was taken at: the commits behind a built block's drift start after it, the
  // build itself (and what came before it) being the version's own code, not drift.
  const head = gitHead(root);
  if (head) b.built = { ...(b.built ?? {}), ...Object.fromEntries(elements.map((e) => [e.id, head])) };
  writeBaselines(root, all, [diagram]);
  return true;
}
