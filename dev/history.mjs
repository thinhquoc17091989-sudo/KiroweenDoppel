/**
 * Every version of a proposed diagram Kiro has published, so a reviewer can step back and forth
 * between them and, if an earlier one was better, make it the proposal again.
 *
 * Kept per diagram (the proposal's `#` title) in `.doppel/history/<title>/`, one file per version
 * named by its time, the last MAX of them: two people approving on two branches add two files,
 * which git merges without a conflict (one file of all the versions conflicted on every merge).
 * A history kept the old way, `<title>.json`, is read too, and moved over when next written. A version is recorded when the proposals file changes and that diagram's
 * text is not the one recorded last, so a file rewritten unchanged adds nothing. Each is the
 * whole diagram as proposed (see wholeDiagram), so it is shown, compared and restored by itself.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { splitProposals } from '../dist-node/core/proposals.js';
import { parse, print } from '../dist-node/core/mermaid.js';
import { acceptAll, approvedOnly, movedOut, overlay } from '../dist-node/core/review.js';
import { defaultTarget, normaliseTarget } from '../dist-node/core/paths.js';
import { isPlatformText } from '../dist-node/core/platform.js';
import { filesOf } from '../dist-node/core/codemap.js';
import { commitsTouching, fileAt, gitHead, inGit, isAncestor, readCommitsNotes, uncommitted, uncommittedAll } from './commits.mjs';

const MAX = 20;
const dirOf = (root) => join(root, '.doppel', 'history');
const legacyFileOf = (root, title) => join(dirOf(root), `${encodeURIComponent(title)}.json`);
const versionsDirOf = (root, title) => join(dirOf(root), encodeURIComponent(title));
/** A version's file: its time, so the names sort oldest first. */
const versionName = (at) => `${String(at).replace(/[:.]/g, '-')}.json`;

function read(root, title) {
  const out = new Map();
  try { for (const v of JSON.parse(readFileSync(legacyFileOf(root, title), 'utf8'))) if (v?.at) out.set(v.at, v); } catch { /* none kept the old way */ }
  const dir = versionsDirOf(root, title);
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      try { const v = JSON.parse(readFileSync(join(dir, name), 'utf8')); if (v?.at) out.set(v.at, v); } catch { /* a broken file is skipped */ }
    }
  }
  return withoutTwins([...out.values()].sort((a, b) => String(a.at).localeCompare(String(b.at))));
}

/** How close two recordings of the same text must be to be one version written twice. */
const TWIN_MS = 10 * 60_000;
/**
 * One version, not two, when the same text was recorded twice within minutes: the review server and
 * another recorder (the CLI's harness, a second window) saw the same proposal at once. The one
 * approved is kept. Found on the BMS: v3 and v4, the same design a second apart.
 */
function withoutTwins(versions) {
  const out = [];
  for (const v of versions) {
    const prev = out[out.length - 1];
    if (prev && prev.text === v.text && Date.parse(v.at) - Date.parse(prev.at) < TWIN_MS) {
      if (v.approved && !prev.approved) out[out.length - 1] = v;
      continue;
    }
    out.push(v);
  }
  return out;
}

function writeVersion(root, title, version) {
  const dir = versionsDirOf(root, title);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, versionName(version.at)), `${JSON.stringify(version, null, 1)}\n`);
}

/** A history kept the old way, all its versions in one file, moved to a file per version. */
function migrate(root, title) {
  const legacy = legacyFileOf(root, title);
  if (!existsSync(legacy)) return;
  try {
    for (const v of JSON.parse(readFileSync(legacy, 'utf8'))) if (v?.at) writeVersion(root, title, v);
    rmSync(legacy);
  } catch { /* left as it was: still read */ }
}

/** The oldest versions past MAX, taken out. */
function prune(root, title) {
  const dir = versionsDirOf(root, title);
  const names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  for (const name of names.slice(0, Math.max(0, names.length - MAX))) rmSync(join(dir, name), { force: true });
}

/**
 * The whole diagram a proposal makes: the approved diagram of the moment with the proposal laid
 * over it, as the review shows it. A proposal can be a delta, so it is recorded this way, never
 * bare: a version then stands on its own, whatever the approved diagram becomes later.
 */
function wholeDiagram(root, title, text, proposed = new Map()) {
  if (isPlatformText(text)) return text;
  const target = normaliseTarget(defaultTarget(title));
  let approved = '';
  try { if (target) approved = readFileSync(join(root, 'architecture', ...target.split('/')), 'utf8'); } catch { /* none yet */ }
  if (!approved.trim()) return text;
  const base = parse(approved), proposal = parse(text);
  // A diagram by its path: proposed alongside, else approved. Blocks a split moves into one leave this.
  const diagramAt = (t) => {
    if (proposed.has(t)) return parse(proposed.get(t));
    try { return parse(readFileSync(join(root, 'architecture', ...`${t}.md`.split('/')), 'utf8')); } catch { return undefined; }
  };
  return print(overlay(base, proposal, movedOut(base, proposal, diagramAt)));
}

/**
 * Why a version exists, kept with it: the person's last request to Kiro (written by the CLI's
 * prompt hook, and by Doppelgeist when it sends one), and Kiro's one line on what it changed and why
 * (given to publish_proposal). A diagram shows the design; these say what the change was for.
 */
export const REQUEST_REL = '.doppel/last-request.json';
export const WHY_REL = '.doppel/change-note.json';
const writeNote = (root, rel, data) => {
  try { mkdirSync(join(root, '.doppel'), { recursive: true }); writeFileSync(join(root, rel), `${JSON.stringify({ at: new Date().toISOString(), ...data })}\n`); } catch { /* a convenience */ }
};
export const noteRequest = (root, text) => { if (String(text ?? '').trim()) writeNote(root, REQUEST_REL, { text: String(text).trim().slice(0, 2000) }); };
// A reason can be a line per changed block, each naming the commits it rests on: room for a few.
export const noteWhy = (root, why) => { if (String(why ?? '').trim()) writeNote(root, WHY_REL, { why: String(why).trim().slice(0, 1500) }); };
const readNote = (root, rel) => { try { return JSON.parse(readFileSync(join(root, rel), 'utf8')); } catch { return null; } };

/**
 * The request, reason and commits made since the version before, so an old one is never reused.
 * Commits (dev/commits.mjs) only for the diagram Doppelgeist asked Kiro to update: they are what changed
 * its code, not another diagram's that Kiro touched in passing.
 */
function reasonsSince(root, previousAt, title) {
  const out = {};
  const r = readNote(root, REQUEST_REL), w = readNote(root, WHY_REL), c = commitsNoteFor(root, title);
  if (r?.text && (!previousAt || r.at > previousAt)) out.request = r.text;
  if (w?.why && (!previousAt || w.at > previousAt)) out.why = w.why;
  if (c?.blocks && (!previousAt || c.at > previousAt) && (c.blocks.length || c.uncommitted?.length)) {
    out.commits = { blocks: c.blocks, ...(c.uncommitted?.length ? { uncommitted: c.uncommitted } : {}) };
  }
  return out;
}

/**
 * The commits noted for the diagram a proposal titled `title` is for: the one at its title's path,
 * or one whose approved file is headed so. Found on the baggage controller: asked to update
 * `baggage-handling/screening`, whose file is headed "# Screening", Kiro titled its proposal
 * "Screening", and the version lost its commits.
 */
function commitsNoteFor(root, title) {
  const notes = readCommitsNotes(root);
  const byPath = notes[defaultTarget(title).replace(/\.md$/, '')];
  if (byPath) return byPath;
  for (const [diagram, note] of Object.entries(notes)) {
    try {
      const head = /^#\s+(.+?)\s*$/m.exec(readFileSync(join(root, 'architecture', ...`${diagram}.md`.split('/')), 'utf8'))?.[1];
      if (head && head.toLowerCase() === String(title).trim().toLowerCase()) return note;
    } catch { /* not approved yet */ }
  }
  return undefined;
}

/** Records each diagram of a proposals file whose text differs from its last recorded version. */
export function recordVersions(root, proposalsText) {
  const added = [];
  const docs = splitProposals(proposalsText ?? '');
  const proposed = new Map(docs.map((d) => [defaultTarget(d.title).replace(/\.md$/, ''), d.text]));
  // One proposal is one draft of the whole design (docs/version-rules.html): every diagram it
  // changed is recorded at the same moment, and the ones it left are carried as they were.
  const at = new Date().toISOString();
  for (const d of docs) {
    migrate(root, d.title);
    const versions = read(root, d.title);
    const text = wholeDiagram(root, d.title, d.text, proposed);
    if (versions.length && versions[versions.length - 1].text === text) continue;
    // The same text recorded moments ago, under another name or by another recorder: not a new version.
    if (versions.some((v) => v.text === text && Date.now() - Date.parse(v.at) < TWIN_MS)) continue;
    // The commit the code was at, where there is git: Compare's Code tab diffs two versions' code by it.
    const head = gitHead(root);
    writeVersion(root, d.title, { at, text,...(head ? { head } : {}), ...reasonsSince(root, versions[versions.length - 1]?.at, d.title) });
    prune(root, d.title);
    added.push(d.title);
  }
  // A new version moves the diagram on: an earlier one restored is no longer the one in effect.
  if (added.length) {
    const current = readCurrent(root);
    if (added.some((t) => t in current)) {
      for (const t of added) delete current[t];
      writeCurrent(root, current);
    }
  }
  return added;
}

/**
 * Which version is in effect, per diagram, when it is not the newest: set by Restore, which
 * goes back in the history instead of adding to it, so the versions after it stay there to
 * step forward to. A diagram not named here is at its newest version.
 */
const currentPath = (root) => join(root, '.doppel', 'history-current.json');
export function readCurrent(root) {
  try { return JSON.parse(readFileSync(currentPath(root), 'utf8')); } catch { return {}; }
}
function writeCurrent(root, current) {
  try { mkdirSync(join(root, '.doppel'), { recursive: true }); writeFileSync(currentPath(root), `${JSON.stringify(current, null, 1)}\n`); } catch { /* history is a convenience */ }
}
export function setCurrent(root, title, at) {
  const current = readCurrent(root);
  current[title] = at;
  writeCurrent(root, current);
}

/**
 * The baseline: the moment of the design every comparison starts from until another is chosen,
 * typically the one released or signed off. One for the whole design, kept in the project so the
 * team compares against the same one.
 */
const baselinePath = (root) => join(root, '.doppel', 'history-baseline.json');
export function readBaselineMark(root) {
  try { return JSON.parse(readFileSync(baselinePath(root), 'utf8')); } catch { return null; }
}
export function setBaselineMark(root, at, by = '') {
  try {
    mkdirSync(join(root, '.doppel'), { recursive: true });
    writeFileSync(baselinePath(root), `${JSON.stringify({ at, setAt: new Date().toISOString(), ...(by ? { by } : {}) }, null, 1)}\n`);
  } catch { /* history is a convenience */ }
}

/** Every diagram's versions, oldest first: `{ [title]: [{ at, text }] }`. */
export function readHistory(root) {
  const out = {};
  if (!existsSync(dirOf(root))) return out;
  const titles = new Set();
  for (const entry of readdirSync(dirOf(root), { withFileTypes: true })) {
    if (entry.isDirectory()) titles.add(decodeURIComponent(entry.name));
    else if (entry.name.endsWith('.json')) titles.add(decodeURIComponent(entry.name.slice(0, -5)));
  }
  for (const title of titles) {
    const versions = read(root, title);
    if (versions.length) out[title] = versions;
  }
  return out;
}

/** Who is approving: their git name, or none (never the computer's login, which can be a corporate id). */
const approvers = new Map();
export function approverName(root) {
  if (!approvers.has(root)) {
    let name = '';
    try { name = execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* no git */ }
    approvers.set(root, name);
  }
  return approvers.get(root);
}

/**
 * A diagram approved: the version in effect (the one restored, else the newest) says who approved
 * it and when, so Compare shows who signed off each version.
 */
export function markApproved(root, target, by = approverName(root)) {
  const want = normaliseTarget(target);
  const current = readCurrent(root);
  for (const title of Object.keys(readHistory(root))) {
    if (normaliseTarget(defaultTarget(title)) !== want) continue;
    migrate(root, title);
    const versions = read(root, title);
    const v = versions.find((x) => x.at === current[title]) ?? versions[versions.length - 1];
    // With the commit the code was at when it was signed off: the code that version stands for.
    const head = gitHead(root);
    if (v) writeVersion(root, title, { ...v, approved: { ...(by ? { by } : {}), at: new Date().toISOString(), ...(head ? { head } : {}), exact: true } });
  }
}

/** Two texts of a diagram that say the same design, change marks and spacing aside. */
function sameDesign(a, b) {
  if (isPlatformText(a) || isPlatformText(b)) return String(a).trim() === String(b).trim();
  // A block that only opens into what was drawn inside it is the same design (changes.ts, opened).
  const clean = (t) => { const m = approvedOnly(acceptAll(parse(t))); return print({ ...m, elements: m.elements.map(({ detail: _opens, ...e }) => e) }); };
  try { return clean(a) === clean(b); } catch { return String(a).trim() === String(b).trim(); }
}

/**
 * A diagram approved from the review (docs/version-rules.html): the version is the text approved,
 * whoever drew it. Drafts are what Kiro proposes; a hand edit belongs to the draft it was made on,
 * so the draft waiting takes the approved text. With none waiting (an approved diagram edited by
 * hand, or one drawn new in Doppelgeist) the approved text is the next version, unless it is the same
 * design as the version in effect, which is then only signed off again.
 */
export function recordApproved(root, target, text, by = approverName(root), extra = {}) {
  const want = normaliseTarget(target);
  if (!want || !String(text ?? '').trim()) return;
  const history = readHistory(root);
  const titles = Object.keys(history).filter((t) => normaliseTarget(defaultTarget(t)) === want);
  // Kept under the title its proposals had; a diagram never proposed, under its heading or its path.
  const heading = /^#\s+(.+?)\s*$/m.exec(String(text))?.[1];
  const title = titles.sort((a, b) => String(history[b].at(-1)?.at).localeCompare(String(history[a].at(-1)?.at)))[0]
    ?? (heading && normaliseTarget(defaultTarget(heading)) === want ? heading : want.replace(/\.md$/, ''));
  migrate(root, title);
  const versions = read(root, title);
  const current = readCurrent(root);
  const v = versions.find((x) => x.at === current[title]) ?? versions[versions.length - 1];
  const head = gitHead(root);
  const now = new Date().toISOString();
  // `exact`: the version's text is the one written under architecture/, so the two can be compared.
  const approved = { ...(by ? { by } : {}), at: now, ...(head ? { head } : {}), exact: true };
  if (v && !v.approved) writeVersion(root, title, { ...v, text, approved });
  else if (v && sameDesign(v.text, text)) writeVersion(root, title, { ...v, approved });
  else {
    writeVersion(root, title, { at: now, text, ...(head ? { head } : {}), ...extra, approved });
    prune(root, title);
    if (title in current) { delete current[title]; writeCurrent(root, current); }
  }
}

/**
 * Approved diagrams changed outside Doppelgeist (docs/version-rules.html): the file under architecture/ no
 * longer says the design of the version in effect, which Doppelgeist wrote together with it when it was
 * approved. Such an edit is no version until it is approved in Doppelgeist. With the commits that moved the
 * file away from it (a commit that only wrote the approved design, as the approval's own does, is not
 * one), and whether the edit is committed yet. Versions approved before their text was kept exactly
 * are not compared: their text was Kiro's proposal, and a hand edit then would look like one now.
 */
export function outsideEdits(root) {
  const out = [];
  const current = readCurrent(root);
  for (const [title, versions] of Object.entries(readHistory(root))) {
    const v = versions.find((x) => x.at === current[title]) ?? [...versions].reverse().find((x) => x.approved);
    if (!v?.approved?.exact) continue;
    const target = isPlatformText(v.text) ? 'platform.md' : normaliseTarget(defaultTarget(title));
    if (!target) continue;
    const rel = `architecture/${target}`;
    let text;
    try { text = readFileSync(join(root, 'architecture', ...target.split('/')), 'utf8'); } catch { continue; }
    if (sameDesign(v.text, text)) continue;
    const commits = commitsTouching(root, { head: v.approved.head ?? v.head, since: v.approved.at, files: [rel] })
      .filter((c) => { const was = fileAt(root, c.hash, rel); return !was || !sameDesign(v.text, was); })
      .slice(0, 6).map(({ hash, author, date, subject }) => ({ hash, author, date, subject }));
    out.push({ title, target, at: v.at, by: v.approved.by ?? '', commits, uncommitted: uncommitted(root, [rel]).length > 0, was: v.text, now: text });
  }
  return out;
}

/**
 * The code a version stands for, moved forward inside it (docs/version-rules.html): `built` when the
 * code Generate wrote for it is committed, `confirmed` when "Looks the same" says its design still
 * describes the code as it is now. Neither makes a version; both are kept with the version in
 * effect, with the commit and the time.
 */
function markCode(root, target, field, extra) {
  const head = gitHead(root);
  if (!head && !extra.head) return;
  const want = normaliseTarget(target);
  const current = readCurrent(root);
  for (const title of Object.keys(readHistory(root))) {
    if (normaliseTarget(defaultTarget(title)) !== want) continue;
    migrate(root, title);
    const versions = read(root, title).filter((x) => x.approved);
    const v = versions.find((x) => x.at === current[title]) ?? versions[versions.length - 1];
    if (!v) continue;
    // A build only moves the version's code forward: its blocks settle one at a time, and Status page's
    // own commit, settled last, put the version back before the commit that built the rest (project 22,
    // step 16), so Compare called Dock network out of date while the review said it was built.
    const was = v[field]?.head;
    const now = extra.head ?? head;
    if (field === 'built' && was && was !== now && isAncestor(root, now, was)) continue;
    writeVersion(root, title, { ...v, [field]: { head, at: new Date().toISOString(), ...extra } });
  }
}
// `kiro`: Kiro, asked to bring the diagram up to date, read the code and left it (its reason, if it gave one),
// taken without the reviewer pressing Accept; Compare says so on the blocks it covers.
export const markConfirmed = (root, target, by = approverName(root), kiro = null) => markCode(root, target, 'confirmed', {
  ...(by ? { by } : {}), ...(kiro ? { kiro: true, ...(kiro.reason ? { reason: String(kiro.reason).slice(0, 600) } : {}) } : {}) });
export const markBuilt = (root, target, head) => markCode(root, target, 'built', { head });

/**
 * Approved with edits not committed yet, and committed since, exactly as approved: that commit is the
 * version's code. A version stood for the commit it was approved at, so edits it took in (its baseline
 * holds them) read as code ahead of it, in Compare's Now and after the commit too, though its design
 * already said what they do (Doppelgeist's own repo: three files, approved as v3, then committed).
 * `baselines` and `files` are the code map's (readBaselines, hashCode): path → content hash.
 * Returns the diagrams whose version moved to the commit.
 */
const touchedBetween = new Map();
export function settleCommitted(root, baselines, files, uncommittedNow = null) {
  const head = gitHead(root);
  if (!head) return [];
  const history = readHistory(root);
  const current = readCurrent(root);
  const moved = [];
  // What is not committed, asked of git once for every diagram (it was twice per diagram, on every code map).
  let dirty = null;
  for (const [title, b] of Object.entries(baselines ?? {})) {
    const paths = Object.keys(b?.files ?? {});
    if (!paths.length) continue;
    const approved = (history[title] ?? []).filter((x) => x.approved);
    const v = approved.find((x) => x.at === current[title]) ?? approved[approved.length - 1];
    if (!v) continue;
    // The commit the version stands for now: the newest of its approval, build and confirmations.
    const marks = [v.approved, v.built, v.confirmed].filter((m) => m?.head).sort((a, c) => String(c.at ?? '').localeCompare(String(a.at ?? '')));
    const code = marks[0]?.head ?? v.head;
    if (!code || code === head) continue;
    // Exactly the approved code, all of it committed: nothing drifted, nothing waits to be committed.
    if (paths.some((p) => files?.[p] !== b.files[p])) continue;
    dirty ??= new Set(uncommittedNow ?? uncommittedAll(root));
    if (paths.some((p) => dirty.has(p))) continue;
    // Two commits and the same files: the answer never changes, and was asked of git on every code map.
    const asked = `${root}\0${code}..${head}\0${paths.slice(0, 400).join('\0')}`;
    let touched = touchedBetween.get(asked);
    if (touched === undefined) {
      try { touched = !!execFileSync('git', ['diff', '--name-only', `${code}..${head}`, '--', ...paths.slice(0, 400)], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { continue; }
      if (touchedBetween.size > 500) touchedBetween.clear();
      touchedBetween.set(asked, touched);
    }
    if (!touched) continue;
    markCode(root, defaultTarget(title), 'confirmed', { committed: true });
    moved.push(title);
  }
  return moved;
}

/**
 * Generate asked for these blocks: kept until their code is committed, then that commit is the
 * code of the version they belong to (settleBuilds). Each person's own, like the last request.
 */
export const BUILD_REL = '.doppel/pending-build.json';
export function noteBuild(root, ids, since) {
  try {
    const was = readNote(root, BUILD_REL);
    if (was && ids.every((id) => was.ids?.includes(id))) return;
    const all = [...new Set([...(was?.ids ?? []), ...ids])];
    writeNote(root, BUILD_REL, { ids: all, since: was?.since ?? since ?? new Date().toISOString() });
  } catch { /* a convenience */ }
}

/**
 * The blocks being built: their code is taken as it is written, until it is committed (settleBuilds).
 * With no git there is no commit to end a build, so none is: code is taken once, as it was before.
 * A new repository counts: its first commit is often the build.
 */
export const buildingIds = (root) => new Set(inGit(root) ? readNote(root, BUILD_REL)?.ids ?? [] : []);

/** Whether the version in effect of a diagram has been built (its code moved to a build commit). */
export function versionBuilt(root, target) {
  const want = normaliseTarget(target);
  const current = readCurrent(root);
  for (const [title, versions] of Object.entries(readHistory(root))) {
    if (normaliseTarget(defaultTarget(title)) !== want) continue;
    const approved = versions.filter((x) => x.approved);
    const v = approved.find((x) => x.at === current[title]) ?? approved[approved.length - 1];
    if (v) return !!v.built;
  }
  return false;
}

/**
 * When the version in effect of a diagram was approved. Code Kiro wrote for it from a spec's tasks
 * may be committed before Doppelgeist looks, so its build is looked for from then, not from now.
 */
export function approvedAt(root, target) {
  const want = normaliseTarget(target);
  const current = readCurrent(root);
  for (const [title, versions] of Object.entries(readHistory(root))) {
    if (normaliseTarget(defaultTarget(title)) !== want) continue;
    const approved = versions.filter((x) => x.approved);
    const v = approved.find((x) => x.at === current[title]) ?? approved[approved.length - 1];
    if (v?.approved?.at) return v.approved.at;
  }
  return undefined;
}

/**
 * The code Generate wrote, once it is committed: the newest commit since Generate that touched the
 * blocks' files becomes their diagram's version's code, provided nothing of theirs is left
 * uncommitted. `diagramsOf(ids)` gives `{ target: patterns }` for the approved diagrams that hold
 * those blocks; `changed(since)` the commits since then with their files; `dirty` the files not
 * committed. Returns the targets settled.
 */
export function settleBuilds(root, deps) {
  const { diagramsOf, commitsSince, dirty, matches } = deps;
  const note = readNote(root, BUILD_REL);
  if (!note?.ids?.length) return [];
  const settled = [];
  const left = new Set(note.ids);
  for (const [target, { ids, patterns }] of Object.entries(diagramsOf(note.ids))) {
    if (!patterns.length) continue;
    if (dirty().some((f) => matches(f, patterns))) continue;
    const hit = commitsSince(note.since).find((c) => c.files.some((f) => matches(f, patterns)));
    if (!hit) continue;
    markBuilt(root, target, hit.hash);
    // The drift snapshot of the blocks built follows the build: their code is the version's now.
    try { deps.onBuilt?.(target, ids); } catch { /* the version is marked built either way */ }
    for (const id of ids) left.delete(id);
    settled.push(target);
  }
  try {
    if (!left.size) rmSync(join(root, BUILD_REL), { force: true });
    else if (settled.length) writeNote(root, BUILD_REL, { ids: [...left], since: note.since });
  } catch { /* a convenience */ }
  return settled;
}

/**
 * The proposals file with one diagram's section replaced by `text`, everything else as it was:
 * the other diagrams, and any notes above the first heading. Sections are found the way
 * splitProposals finds them: a `# ` heading outside a code fence starts one.
 */
export function replaceProposal(fileText, title, text) {
  const lines = fileText.split(/\r?\n/);
  let inFence = false, start = -1, end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*```/.test(lines[i])) inFence = !inFence;
    const h1 = !inFence ? /^#\s+(.+?)\s*$/.exec(lines[i]) : null;
    if (!h1) continue;
    if (start >= 0) { end = i; break; }
    if (h1[1] === title) start = i;
  }
  const body = text.replace(/\s+$/, '');
  if (start < 0) return `${fileText.replace(/\s+$/, '')}\n\n${body}\n`;
  const after = lines.slice(end);
  return [...lines.slice(0, start), body, ...(after.length ? ['', ...after] : [''])].join('\n');
}

/** Writes of a view this close together are one drawing, written in parts. */
const VIEW_BURST_MS = 15 * 60_000;

/** A behaviour view's file: a block's state machine, sequence or activity, under architecture/. */
export const VIEW_FILE = /\.(state|seq|activity)\.md$/i;

/**
 * A behaviour view (activity, sequence, state machine) as it was each time its file changed. Kiro
 * draws one from the code and writes it straight into architecture/, so it is never proposed or
 * approved, and it had no versions: a drift update that redrew the attitude estimator's flow left
 * nothing to step back to. Kept under its path (`quadflight/sensors/attitude-estimator.activity`),
 * each version marked approved, since what is written there is in effect. The first time a view
 * changes, the view as last committed goes first; a view never changed from it records nothing.
 */
/**
 * `written`: when the view was written, for one found changed after the fact (recordViews, at the
 * server's start); otherwise now, as the watcher records it the moment Kiro writes it.
 */
export function recordView(root, title, text, written) {
  if (!String(text ?? '').trim()) return false;
  // Compared as text, whatever the line endings: git checks a file out with CRLF on Windows and
  // keeps LF, so a view nobody touched read as changed and was recorded each time the page opened.
  text = String(text).replace(/\r\n/g, '\n');
  migrate(root, title);
  const versions = read(root, title);
  // Versions recorded before line endings were evened out may still hold CRLF: compared the same way,
  // or the view a person left alone was recorded once more as LF (the ticket-holds state machine).
  const same = (v) => String(v?.text ?? '').replace(/\r\n/g, '\n') === text;
  if (versions.length && same(versions[versions.length - 1])) return false;
  const dropLast = () => { rmSync(join(versionsDirOf(root, title), versionName(versions.pop().at)), { force: true }); };
  // Back to the one before (an update cleared, the view put back as it was): the last one undone.
  if (versions.length >= 2 && same(versions[versions.length - 2])) { dropLast(); return true; }
  // Kiro writes a long view in parts, minutes apart (its steering says to): one version, the last
  // write. The first version, the view as committed, is never the one replaced.
  const writtenAt = written ? Math.max(Date.parse(written), versions.length ? Date.parse(versions[versions.length - 1].at) + 1 : 0) : Date.now();
  if (versions.length >= 2 && writtenAt - Date.parse(versions[versions.length - 1].at) < VIEW_BURST_MS) dropLast();
  const head = gitHead(root);
  let now = new Date(writtenAt).toISOString();
  if (!versions.length) {
    const path = `architecture/${title}.md`;
    const was = head ? fileAt(root, head, path)?.replace(/\r\n/g, '\n') ?? null : null;
    if (!was || was === text) {
      // Not committed yet: Kiro's first drawing of it. Committed and unchanged: nothing happened.
      if (was === text) return false;
    } else {
      let at = '';
      try { at = execFileSync('git', ['log', '-1', '--format=%aI', 'HEAD', '--', path], { cwd: root, encoding: 'utf8', windowsHide: true }).trim(); } catch { /* not in git */ }
      const when = at ? new Date(at).toISOString() : new Date(Date.now() - 1000).toISOString();
      writeVersion(root, title, { at: when, text: was, head, approved: { at: when, exact: true } });
      if (now <= when) now = new Date(Date.parse(when) + 1).toISOString(); // after the committed one, whatever the file says
    }
  }
  writeVersion(root, title, { at: now, text, ...(head ? { head } : {}), approved: { at: now, ...(head ? { head } : {}), exact: true } });
  prune(root, title);
  return true;
}

/** Every behaviour view under architecture/ recorded as it is now, where it changed (the server's start). */
export function recordViews(root) {
  const dir = join(root, 'architecture');
  const out = [];
  const walk = (d, rel) => {
    let entries = [];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(d, e.name), r);
      else if (VIEW_FILE.test(e.name)) {
        // Stamped when it was written, not now: Kiro's update redrew the ticket-holds views at 05:52 with
        // no review server running; recorded at the next start, 06:11, they were too far from the
        // version they belong to (main.ts viewTextAt) and Compare showed none of them changed.
        try { if (recordView(root, r.replace(/\.md$/i, ''), readFileSync(join(d, e.name), 'utf8'), statSync(join(d, e.name)).mtime.toISOString())) out.push(r); } catch { /* history is a convenience */ }
      }
    }
  };
  walk(dir, '');
  return out;
}

/**
 * The behaviour views drawn from these blocks' code: beside each block in its diagram's folder
 * (`architecture/<diagram>/<id>.state.md`). Views inside a block's own folder are its parts', named
 * by their own diagram's drift; listed here too, Kiro was asked to redraw views of code that had not
 * changed (the parking gate's demo app, inside the gate controller), and rightly found nothing to do. A drift
 * request that named only the blocks left every view of them as it was: the parking gate's code
 * changed how its gate closes, and its state machine still showed the old flow, with nothing to say so.
 */
export function viewsOfBlocks(root, diagram, ids) {
  const out = [];
  const dir = join(root, 'architecture', ...String(diagram).split('/'));
  const views = (d, prefix) => { try { return readdirSync(d).filter((n) => n.startsWith(prefix) && VIEW_FILE.test(n)).map((n) => join(d, n)); } catch { return []; } };
  for (const id of ids) {
    for (const f of views(dir, `${id}.`)) out.push(`architecture/${relativeTo(root, f)}`);
  }
  return [...new Set(out)];
}
const relativeTo = (root, f) => f.slice(join(root, 'architecture').length + 1).split(sep).join('/');

/** The words that ask Kiro to redraw them, for a drift request; empty when there are none. */
export function redrawViewsAsk(views) {
  return views.length
    ? ` Behaviour views drawn from that code: ${views.join(', ')}. Redraw each from the code as it is now, in the same file, keeping a step's id where it is the same step, and say in your reply which of them changed. One that, having read the code, still shows what it does: leave its file as it is and call confirm_unchanged with its path without .md (for instance "${views[0].replace(/^architecture\//, '').replace(/\.md$/i, '')}") and one line saying why, so the review stops warning that it may be out of date.`
    : '';
}

/**
 * The words that send new code down to the diagram it belongs in, for a drift request: a changed
 * block that opens into a diagram of its own, with files none of the blocks in there covers. Its own
 * Code (a folder, such as Holds' src/holds/) covers them, so the code map counts them mapped and the
 * subsystem's diagram is never told: asked about the overview, Kiro reworded the Holds row, and the
 * waitlist, its notifier and the hold reminder got no block in the Holds diagram. `blocks` are the
 * request's changed blocks, by id or name, with their files.
 */
export function insideNewAsk(root, diagram, blocks) {
  const read = (d) => { try { return parse(readFileSync(join(root, 'architecture', ...`${diagramKey(d)}.md`.split('/')), 'utf8')); } catch { return null; } };
  const top = read(diagram);
  if (!top) return '';
  const said = [];
  for (const b of blocks ?? []) {
    const e = top.elements.find((x) => x.id === b?.id || (b?.name && x.name === b.name));
    if (!e?.detail || VIEW_FILE.test(`${e.detail}.md`)) continue;
    const sub = read(e.detail);
    if (!sub) continue;
    const files = (Array.isArray(b.files) ? b.files : []).map(String)
      .filter((x) => existsSync(join(root, x)) && !sub.elements.some((p) => filesOf(p, [x]).length));
    if (files.length) said.push(`${e.name} opens into architecture/${diagramKey(e.detail)}.md, and no block there covers ${files.slice(0, 8).join(', ')}`);
  }
  return said.length
    ? ` ${said.join('; ')}. Add each such file to the block in that diagram that does its work, or draw a new block there for it (with its links and Code), and publish that diagram too, starting from its pending proposal if there is one.`
    : '';
}

// ---------------------------------------------------------------- diagrams Kiro found unchanged
//
// A drift request names a diagram; Kiro answers with a proposal where the design must change, and
// with confirm_unchanged (mcp/server.mjs) where it read the code and the diagram still says what it
// does. Until then that answer lived only in Kiro's chat, and the review kept its warnings as if
// nobody had looked (the ticket-holds overview, whose changes were all inside its parts). Kept per
// person, like the last request: .doppel/unchanged.json, and when each diagram was last asked,
// .doppel/asked.json, so the review can also tell an update that changed other diagrams but not this one.

const unchangedFile = (root) => join(root, '.doppel', 'unchanged.json');
const askedFile = (root) => join(root, '.doppel', 'asked.json');
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return {}; } };
const writeJson = (f, v) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, `${JSON.stringify(v, null, 1)}\n`); };
/** A diagram's key as the code map has it: its path under architecture/, no .md. */
export const diagramKey = (d) => String(d ?? '').trim().split(sep).join('/').split('\\').join('/').replace(/^architecture\//, '').replace(/\.md$/i, '');

export function recordUnchanged(root, diagram, reason) {
  const all = readJson(unchangedFile(root));
  all[diagramKey(diagram)] = { at: new Date().toISOString(), reason: String(reason ?? '').trim().slice(0, 600) };
  writeJson(unchangedFile(root), all);
}
export const readUnchanged = (root) => readJson(unchangedFile(root));
export function clearUnchanged(root, diagram) {
  const all = readJson(unchangedFile(root));
  if (!(diagramKey(diagram) in all)) return;
  delete all[diagramKey(diagram)];
  writeJson(unchangedFile(root), all);
}
/** A drift request for this diagram sent now: an earlier "unchanged" answer is no answer to it. */
export function noteAsked(root, diagram) {
  const all = readJson(askedFile(root));
  all[diagramKey(diagram)] = new Date().toISOString();
  writeJson(askedFile(root), all);
  clearUnchanged(root, diagram);
}
export const readAsked = (root) => readJson(askedFile(root));

/** The words that ask Kiro to say so when a diagram needs no change, for a drift request. */
export function unchangedAsk(diagram) {
  return ` If, having read the code, architecture/${diagramKey(diagram)}.md still says what the code does, do not publish it unchanged: call confirm_unchanged with diagram "${diagramKey(diagram)}" and one line saying why it still matches (for instance, that the changes are inside blocks that open into their own diagrams), so the reviewer sees your answer in Doppelgeist.`;
}
