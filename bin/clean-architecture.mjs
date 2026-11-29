/**
 * Starting a project's architecture over: `Doppelgeist: Clean the architecture` in the command palette.
 *
 * Deleting architecture/ by hand left Doppelgeist's other records of it behind: drafts, saved arrangements,
 * the versions it keeps, the code baselines approval took, the trace of generated code. A map drawn
 * after that met all of them again. This removes everything Doppelgeist keeps about the design, and only
 * that: the code, Doppelgeist's setup in .kiro, and how the review looks (.doppel/appearance.json,
 * .doppel/pack.json) stay. The proposals file is not deleted but put back to its empty form, since
 * the steering and hooks name it.
 *
 * Folders are emptied, not removed: the review server watches architecture/ and drafts/, and a
 * watcher on a folder that disappears stops seeing the files written into it afterwards.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROPOSALS_SCRATCHPAD } from './proposals-template.mjs';

/** Folders whose contents are the design or records of it. */
const EMPTIED = ['architecture', 'drafts', '.doppel/layout', '.doppel/history', '.doppel/baseline'];
/** Single files that are records of the design: baselines, history pointers, caches, the trace. */
const REMOVED = [
  '.doppel/baseline.json', '.doppel/history-baseline.json', '.doppel/history-current.json',
  '.doppel/hashes.json', '.doppel/refs.json', '.doppel/change-note.json',
  '.doppel/draft.md', '.doppel/agent-stopped', 'trace.json',
];
/** Where a project keeps its proposals (dev/api-plugin.mjs looks in the same places). */
const PROPOSALS = ['proposals.md', 'doppel/proposals.md'];
const VIEW = /\.(state|seq|activity)\.md$/i;

/** Every file under `dir`, relative to it, with forward slashes. */
function filesIn(dir, rel = '') {
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  const out = [];
  for (const n of names) {
    const abs = join(dir, n);
    let st;
    try { st = statSync(abs); } catch { continue; }
    if (st.isDirectory()) out.push(...filesIn(abs, `${rel}${n}/`));
    else out.push(`${rel}${n}`);
  }
  return out;
}

/** A proposals file with something in it, as opposed to the empty form setup writes. */
const proposesSomething = (abs) => {
  try { return readFileSync(abs, 'utf8').trim() !== PROPOSALS_SCRATCHPAD.trim(); } catch { return false; }
};

/**
 * What cleaning would remove, counted for the confirmation: `{ diagrams, views, drafts, proposals,
 * layouts, versions, records, empty }`, `proposals` being the files that propose something now.
 */
export function whatCleanRemoves(root) {
  const arch = filesIn(join(root, 'architecture')).filter((f) => f.endsWith('.md'));
  const what = {
    diagrams: arch.filter((f) => !VIEW.test(f)).length,
    views: arch.filter((f) => VIEW.test(f)).length,
    drafts: filesIn(join(root, 'drafts')).length,
    proposals: PROPOSALS.filter((p) => existsSync(join(root, p)) && proposesSomething(join(root, p))),
    layouts: filesIn(join(root, '.doppel', 'layout')).length,
    versions: filesIn(join(root, '.doppel', 'history')).length,
    records: [...REMOVED.filter((p) => existsSync(join(root, p))), ...filesIn(join(root, '.doppel', 'baseline')).map((f) => `.doppel/baseline/${f}`)],
  };
  // Other files in architecture/ (a README, say) go too, and count as something to clean.
  const other = filesIn(join(root, 'architecture')).length - arch.length;
  what.empty = !arch.length && !other && !what.drafts && !what.proposals.length && !what.layouts && !what.versions && !what.records.length;
  return what;
}

/** Cleans it. Returns the paths removed and the proposals files put back to their empty form. */
export function cleanArchitecture(root) {
  const removed = [];
  for (const d of EMPTIED) {
    const dir = join(root, ...d.split('/'));
    let names = [];
    try { names = readdirSync(dir); } catch { continue; }
    for (const n of names) {
      rmSync(join(dir, n), { recursive: true, force: true });
      removed.push(`${d}/${n}`);
    }
  }
  for (const f of REMOVED) {
    const abs = join(root, ...f.split('/'));
    if (!existsSync(abs)) continue;
    rmSync(abs, { force: true });
    removed.push(f);
  }
  const reset = [];
  for (const p of PROPOSALS) {
    const abs = join(root, ...p.split('/'));
    if (!existsSync(abs) || !proposesSomething(abs)) continue;
    writeFileSync(abs, PROPOSALS_SCRATCHPAD, 'utf8');
    reset.push(p);
  }
  return { removed, reset };
}
