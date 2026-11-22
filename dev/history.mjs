/**
 * Every version of a proposed diagram Kiro has published, so a reviewer can step back and forth
 * between them and, if an earlier one was better, make it the proposal again.
 *
 * Kept per diagram (the proposal's `#` title) in `.doppel/history/<title>.json`, newest last,
 * the last MAX of them. A version is recorded when the proposals file changes and that diagram's
 * text is not the one recorded last, so a file rewritten unchanged adds nothing. Each is the
 * whole diagram as proposed (see wholeDiagram), so it is shown, compared and restored by itself.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitProposals } from '../dist-node/core/proposals.js';
import { parse, print } from '../dist-node/core/mermaid.js';
import { movedOut, overlay } from '../dist-node/core/review.js';
import { defaultTarget, normaliseTarget } from '../dist-node/core/paths.js';
import { isPlatformText } from '../dist-node/core/platform.js';

const MAX = 20;
const dirOf = (root) => join(root, '.doppel', 'history');
const fileOf = (root, title) => join(dirOf(root), `${encodeURIComponent(title)}.json`);

function read(root, title) {
  try { return JSON.parse(readFileSync(fileOf(root, title), 'utf8')); } catch { return []; }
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
export const noteWhy = (root, why) => { if (String(why ?? '').trim()) writeNote(root, WHY_REL, { why: String(why).trim().slice(0, 600) }); };
const readNote = (root, rel) => { try { return JSON.parse(readFileSync(join(root, rel), 'utf8')); } catch { return null; } };

/** The request and reason made since the version before, so an old one is never reused. */
function reasonsSince(root, previousAt) {
  const out = {};
  const r = readNote(root, REQUEST_REL), w = readNote(root, WHY_REL);
  if (r?.text && (!previousAt || r.at > previousAt)) out.request = r.text;
  if (w?.why && (!previousAt || w.at > previousAt)) out.why = w.why;
  return out;
}

/** Records each diagram of a proposals file whose text differs from its last recorded version. */
export function recordVersions(root, proposalsText) {
  const added = [];
  const docs = splitProposals(proposalsText ?? '');
  const proposed = new Map(docs.map((d) => [defaultTarget(d.title).replace(/\.md$/, ''), d.text]));
  for (const d of docs) {
    const versions = read(root, d.title);
    const text = wholeDiagram(root, d.title, d.text, proposed);
    if (versions.length && versions[versions.length - 1].text === text) continue;
    versions.push({ at: new Date().toISOString(), text, ...reasonsSince(root, versions[versions.length - 1]?.at) });
    mkdirSync(dirOf(root), { recursive: true });
    writeFileSync(fileOf(root, d.title), `${JSON.stringify(versions.slice(-MAX), null, 1)}\n`);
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
  for (const name of readdirSync(dirOf(root))) {
    if (!name.endsWith('.json')) continue;
    const title = decodeURIComponent(name.slice(0, -5));
    const versions = read(root, title);
    if (versions.length) out[title] = versions;
  }
  return out;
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
