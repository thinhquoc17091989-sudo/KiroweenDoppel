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
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { splitProposals } from '../dist-node/core/proposals.js';
import { parse, print } from '../dist-node/core/mermaid.js';
import { movedOut, overlay } from '../dist-node/core/review.js';
import { defaultTarget, normaliseTarget } from '../dist-node/core/paths.js';
import { isPlatformText } from '../dist-node/core/platform.js';
import { gitHead, readCommitsNotes } from './commits.mjs';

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
  return [...out.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)));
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
 * prompt hook, and by Doppel when it sends one), and Kiro's one line on what it changed and why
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
 * Commits (dev/commits.mjs) only for the diagram Doppel asked Kiro to update: they are what changed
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
  for (const d of docs) {
    migrate(root, d.title);
    const versions = read(root, d.title);
    const text = wholeDiagram(root, d.title, d.text, proposed);
    if (versions.length && versions[versions.length - 1].text === text) continue;
    // The commit the code was at, where there is git: Compare's Code tab diffs two versions' code by it.
    const head = gitHead(root);
    writeVersion(root, d.title, { at: new Date().toISOString(), text, ...(head ? { head } : {}), ...reasonsSince(root, versions[versions.length - 1]?.at, d.title) });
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

/** Who is approving: their git name, else the name they signed in with. */
const approvers = new Map();
export function approverName(root) {
  if (!approvers.has(root)) {
    let name = '';
    try { name = execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* no git */ }
    if (!name) { try { name = userInfo().username; } catch { /* unknown */ } }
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
    if (v) writeVersion(root, title, { ...v, approved: { ...(by ? { by } : {}), at: new Date().toISOString(), ...(head ? { head } : {}) } });
  }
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
