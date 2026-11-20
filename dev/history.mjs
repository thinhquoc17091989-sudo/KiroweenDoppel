/**
 * Every version of a proposed diagram Kiro has published, so a reviewer can step back and forth
 * between them and, if an earlier one was better, make it the proposal again.
 *
 * Kept per diagram (the proposal's `#` title) in `.doppel/history/<title>.json`, newest last,
 * the last MAX of them. A version is recorded when the proposals file changes and that diagram's
 * text is not the one recorded last, so a file rewritten unchanged adds nothing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitProposals } from '../dist-node/core/proposals.js';

const MAX = 20;
const dirOf = (root) => join(root, '.doppel', 'history');
const fileOf = (root, title) => join(dirOf(root), `${encodeURIComponent(title)}.json`);

function read(root, title) {
  try { return JSON.parse(readFileSync(fileOf(root, title), 'utf8')); } catch { return []; }
}

/** Records each diagram of a proposals file whose text differs from its last recorded version. */
export function recordVersions(root, proposalsText) {
  const added = [];
  for (const d of splitProposals(proposalsText ?? '')) {
    const versions = read(root, d.title);
    if (versions.length && versions[versions.length - 1].text === d.text) continue;
    versions.push({ at: new Date().toISOString(), text: d.text });
    mkdirSync(dirOf(root), { recursive: true });
    writeFileSync(fileOf(root, d.title), `${JSON.stringify(versions.slice(-MAX), null, 1)}\n`);
    added.push(d.title);
  }
  return added;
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
