/**
 * Kiro drafts, then publishes once.
 *
 * Kiro used to write its proposal straight into proposals.md and keep editing it there: draft,
 * check, split, fix. Doppelgeist watches that file, so the reviewer saw every one of those in-between
 * versions, and when Kiro stopped mid-edit to wait for a command approval, a half-finished
 * proposal sat on screen. Now Kiro writes the draft at `.doppel/draft.md`, which nothing watches,
 * and hands it over with the `publish_proposal` MCP tool. That checks the draft the way
 * `check_diagrams` does, refuses one with a diagram too big to review, and replaces the proposals
 * file in one rename, so Doppelgeist reads a whole proposal, once.
 *
 * Shared by the MCP server (the tool), the review server (a draft left unpublished when Kiro's
 * turn ended) and the CLI hook (which says so).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseArch } from '../dist-node/core/mermaid.js';
import { readArchitectureFiles } from './arch-files.mjs';
import { LIMITS, needsSplit, reviewability } from '../dist-node/core/limits.js';
import { defaultTarget, levelOfTarget } from '../dist-node/core/paths.js';
import { separatePlatform, splitProposals } from '../dist-node/core/proposals.js';
import { noteRequest, noteWhy, replaceProposal } from '../dev/history.mjs';
import { contextIds, withoutPorts } from '../dist-node/core/ports.js';
import { isPlatformText } from '../dist-node/core/platform.js';

/** Where Kiro writes a proposal while it is still working on it. */
export const DRAFT_REL = '.doppel/draft.md';

/** The proposals file this project uses: the first that exists, else proposals.md. */
export function proposalsRel(root) {
  return ['proposals.md', 'doppel/proposals.md'].find((rel) => existsSync(join(root, rel))) ?? 'proposals.md';
}

/** The draft's text, or null when there is none. */
export function readDraft(root) {
  const file = join(root, DRAFT_REL);
  if (!existsSync(file)) return null;
  try { return readFileSync(file, 'utf8'); } catch { return null; }
}

/**
 * Every diagram of a proposal (or, with none given, of the proposals file) and every approved
 * one, measured against the size limits: one line each, and how many must be split.
 */
export function checkDiagrams(root, proposalText) {
  const text = proposalText ?? (existsSync(join(root, proposalsRel(root))) ? readFileSync(join(root, proposalsRel(root)), 'utf8') : '');
  // The platform is boxes and protocols, not blocks: it has no size to judge.
  const proposed = splitProposals(text).filter((d) => !isPlatformText(d.text)).map((d) => ({
    where: 'proposed', target: defaultTarget(d.title).replace(/\.md$/, ''), model: parseArch(d.text),
  }));
  const approved = readArchitectureFiles(join(root, 'architecture'))
    .filter((f) => !/\.(state|seq|activity)\.md$/i.test(f.name))
    .map((f) => ({ where: 'approved', target: f.name.replace(/\.md$/, ''), model: parseArch(f.text) }));

  // A proposal for a diagram that already exists replaces it in this listing, not duplicates it.
  const proposedTargets = new Set(proposed.map((d) => d.target));
  const diagrams = [...proposed, ...approved.filter((d) => !proposedTargets.has(d.target))];
  if (!diagrams.length) return { lines: ['No diagrams yet: nothing to check.'], mustSplit: 0, diagrams: 0 };

  // A block of one module opens into its behaviour view (front-desk.activity): somewhere to open
  // too, so not reported as a missing diagram, which invited Kiro to drop the block's link.
  const views = readArchitectureFiles(join(root, 'architecture'))
    .filter((f) => /\.(state|seq|activity)\.md$/i.test(f.name)).map((f) => f.name.replace(/\.md$/, ''));
  const known = new Set([...diagrams.map((d) => d.target), ...views]);
  const byTarget = new Map(diagrams.map((d) => [d.target, d]));
  const lines = [];
  let mustSplit = 0, approvedTooBig = 0;
  // A proposal is held back by its own diagrams only. An approved diagram already over the limits
  // is said, not counted: it was approved so, and an update that does not touch it must still
  // reach the reviewer. Found on the baggage controller: its 12-block overview, approved as it
  // was, stopped every update Doppelgeist asked for when the code changed, the routing one included.
  // With no proposal at all, the approved design is what is being checked, and counts.
  const judged = (d) => d.where === 'proposed' || !proposed.length;
  for (const d of diagrams.sort((a, b) => a.target.localeCompare(b.target))) {
    // Blocks repeated from the level above are the subsystem's inputs and outputs, drawn as
    // pills on its frame; they are not its parts, and the steering asks for them, so they do
    // not count toward its size — the same count Doppelgeist's canvas makes.
    const up = d.target.includes('/') ? byTarget.get(d.target.slice(0, d.target.lastIndexOf('/'))) : undefined;
    const own = up ? withoutPorts(d.model, contextIds(d.model, up.model)) : d.model;
    const r = reviewability(own, levelOfTarget(d.target), known);
    const bad = needsSplit(r);
    if (bad && judged(d)) mustSplit++;
    else if (bad) approvedTooBig++;
    lines.push(
      `${bad ? (judged(d) ? 'SPLIT' : 'large') : '  ok '}  ${d.target} (level ${r.level}, ${d.where}): ${r.blocks} blocks, ` +
      `${r.links} links, ${r.subsystems} subsystems, ${r.crossings} crossings`,
    );
    for (const i of r.issues) lines.push(`        ${i.verdict === 'split' && judged(d) ? 'must fix' : 'note'}: ${i.message}`);
    if (bad && !judged(d)) lines.push('        note: approved as it is and not part of this proposal, so it does not hold this one back; split it in a proposal of its own.');
  }
  lines.push('');
  lines.push(
    `Limits (component diagrams; behaviour views have none): ${LIMITS.goodBlocks} blocks or fewer is best, ${LIMITS.blocks} at most per diagram (${LIMITS.overviewBlocks} on an overview whose blocks open into ` +
    `other diagrams), ${LIMITS.subsystems} framed subsystems, ${LIMITS.crossings} crossings, ${LIMITS.levels} levels at most.`,
  );
  lines.push(mustSplit
    ? `${mustSplit} diagram(s) must be split before this is ready for review.`
    : approvedTooBig
      ? `Every proposed diagram is small enough to review. ${approvedTooBig} approved diagram(s) are over the limits: leave them to a proposal of their own.`
      : 'Every diagram is small enough to review.');
  return { lines, mustSplit, approvedTooBig, diagrams: diagrams.length };
}

/**
 * Hands the draft to the reviewer: checked, then written over the proposals file in one rename,
 * and the draft removed. `force` publishes a draft that still has a diagram to split; only a
 * person asks for that (Doppelgeist's "show it anyway"), never Kiro.
 *
 * @returns {{ ok: true, file: string, report: string[] } | { ok: false, error: string, report?: string[] }}
 */
/**
 * A section titled with an approved diagram's heading (`# Holds`, as the file of the subsystem
 * diagram ticket-holds/holds starts) instead of its path, retitled with the path. Kiro copied an
 * approved diagram into its draft heading and all, and the section was taken for a new diagram:
 * "Holds" and "Hold state machine" waited for review beside the updates of the diagrams they were.
 */
export function titlesAsPaths(root, draft) {
  const files = readArchitectureFiles(join(root, 'architecture')).filter((f) => !/\.(state|seq|activity)\.md$/i.test(f.name) && f.name !== 'platform.md');
  const paths = new Set(files.map((f) => f.name.replace(/\.md$/i, '')));
  const byHeading = new Map();
  for (const f of files) {
    const h = /^#\s+(.+?)\s*$/m.exec(f.text)?.[1];
    const path = f.name.replace(/\.md$/i, '');
    if (!h || h === path) continue;
    byHeading.set(h.toLowerCase(), byHeading.has(h.toLowerCase()) ? null : path); // a heading two diagrams share says nothing
  }
  const renamed = [];
  let inFence = false;
  const text = draft.split(/\r?\n/).map((line) => {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const h = !inFence ? /^#\s+(.+?)\s*$/.exec(line) : null;
    if (!h || paths.has(h[1]) || h[1].toLowerCase() === 'platform') return line;
    const path = byHeading.get(h[1].toLowerCase());
    if (!path) return line;
    renamed.push([h[1], path]);
    return `# ${path}`;
  }).join('\n');
  return { text, renamed };
}

export function publishDraft(root, { force = false, why = '', asked = '' } = {}) {
  const raw = readDraft(root);
  // A platform written inside a diagram's section is given a section of its own in the file, so
  // everything that finds a proposal by its heading (approve, history, Restore) finds both.
  // A section titled with a diagram's heading instead of its path is given its path (titlesAsPaths).
  const titled = raw === null ? null : titlesAsPaths(root, separatePlatform(raw.replace(/^\uFEFF/, '')));
  const draft = titled === null ? null : titled.text;
  if (draft === null) return { ok: false, error: `There is no draft at ${DRAFT_REL}. Write the proposal there first.` };
  const docs = splitProposals(draft);
  if (!docs.some((d) => isPlatformText(d.text) || parseArch(d.text).elements.length)) {
    return { ok: false, error: `${DRAFT_REL} has no diagram in it yet: nothing to publish.` };
  }
  const check = checkDiagrams(root, draft);
  if (check.mustSplit && !force) {
    return { ok: false, report: check.lines,
      error: `Not published: ${check.mustSplit} diagram(s) must be split first. Fix the draft and publish again.` };
  }
  const rel = proposalsRel(root);
  const target = join(root, rel);
  mkdirSync(dirname(target), { recursive: true });
  // One rename, so a watcher never reads a half-written proposals file.
  const tmp = `${target}.publishing`;
  // The draft's diagrams replace their namesakes; any other proposal still waiting for review
  // stays. Three updates asked for one after another (one per changed diagram) each replaced
  // the whole file, and only the last reached the reviewer.
  let next = draft;
  const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
  if (splitProposals(current).length) {
    next = current;
    for (const d of splitProposals(draft)) next = replaceProposal(next, d.title, d.text);
  }
  writeFileSync(tmp, next);
  // Kiro's reason goes first: the review server records the version when the file changes.
  // What the person asked for, in their words, when Kiro was asked in its chat: Doppelgeist never sees
  // that request, so Compare could not say what a version answered. Kept with the version as
  // Doppelgeist's own requests are.
  noteRequest(root, asked);
  noteWhy(root, why);
  renameSync(tmp, target);
  try { unlinkSync(join(root, DRAFT_REL)); } catch { /* published either way */ }
  return { ok: true, file: rel, report: [...titled.renamed.map(([from, to]) => `Titled "${to}", the diagram "${from}" is: a section is titled with its diagram's path.`), ...check.lines] };
}
