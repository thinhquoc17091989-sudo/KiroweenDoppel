#!/usr/bin/env node
/**
 * "Kiro just finished designing something — put it in front of a person."
 *
 * When Kiro's turn ends with a spec's `design.md` changed, the stop hook (cli-hook.mjs) asks
 * Kiro for the architecture proposal through `askForProposal` below, so it arrives in Doppelgeist's
 * own format, as in a chat. Run by hand with a design's path, this imports that design straight
 * into the proposals file and opens the review page instead.
 *
 * Two rules shape everything here:
 *   - It must never block. Starting a server and waiting would hang the agent's turn.
 *   - It must never destroy work. A design that imports over a review someone is part-way
 *     through would lose their decisions, so an existing file is only replaced when every
 *     element in it is still proposed, meaning nobody has approved anything yet.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelFromDesign, withSpecRequirements } from '../dist-node/core/spec-import.js';
import { parse as parseArch, print as printArch } from '../dist-node/core/mermaid.js';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const PROPOSALS_BASENAME = 'proposals.md';

/**
 * May this design overwrite whatever is in the proposals scratchpad?
 *
 * A spec design used to be written straight into `architecture/<feature>.md`, which meant it
 * could only ever be imported ONCE: the moment anyone approved an element there, a later
 * design iteration was refused outright, so a spec's architecture could never evolve. Going
 * through the scratchpad instead makes the second design a proposal against the approved
 * diagram — a delta, shown as changed, decided by the same Approve as everything else.
 *
 * The scratchpad holds one proposal at a time, so the only thing left to protect is an
 * unreviewed proposal for something else. A proposal for the SAME diagram is a newer draft
 * of this design and replaces it; anything else is somebody's pending decision and is left
 * where it is.
 */
export function planImport(feature, currentProposal, parse = parseArch) {
  const current = (currentProposal ?? '').trim();
  if (!current) return { write: true };

  const model = parse(current);
  const pending = model.elements.filter((e) => e.status === 'proposed');
  if (!pending.length) return { write: true };

  const sameDiagram = model.title.trim().toLowerCase() === feature.trim().toLowerCase();
  if (sameDiagram) return { write: true };

  return {
    write: false,
    why: `${PROPOSALS_BASENAME} still holds ${pending.length} undecided element(s) for "${model.title}". `
      + `Review or approve those first, then save ${feature}/design.md again.`,
  };
}

/**
 * The design to import: the path given, else the spec design saved most recently.
 *
 * Kiro's hooks run the command exactly as written and pass no path, so without the fallback
 * every hook run ended at "no design document to import" and Kiro reported it as a success.
 * The hook fires right after a design.md is saved, so the newest one is the one just written.
 */
export function designToImport(projectRoot, given) {
  if (given) return resolve(given);
  let newest = null;
  const walk = (dir) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (e.name.toLowerCase() !== 'design.md') continue;
      const at = statSync(full).mtimeMs;
      if (!newest || at > newest.at) newest = { path: full, at };
    }
  };
  walk(join(projectRoot, '.kiro', 'specs'));
  return newest?.path ?? null;
}

/** Which design was imported last, and as it was then: `.doppel/spec-import.json`. */
const RECORD = ['.doppel', 'spec-import.json'];
/** How recently a design with no record must have been written to be one Kiro is writing now, ms. */
const FRESH_DESIGN_MS = 2 * 60 * 60 * 1000;

/**
 * The spec design written since the last import, or null when there is none.
 *
 * Kiro writes a design in many small saves, and a hook on every save ran the import (and, in
 * the IDE, a Kiro session) once per save: sixteen for one design. The import now runs once,
 * when Kiro's turn ends (cli-hook.mjs stop), and only for a design that changed since.
 */
export function designPending(projectRoot) {
  const design = designToImport(projectRoot, undefined);
  if (!design) return null;
  let last = null;
  try { last = JSON.parse(readFileSync(join(projectRoot, ...RECORD), 'utf8')); } catch { /* never imported */ }
  const at = statSync(design).mtimeMs;
  if (last && resolve(projectRoot, last.path) === design && last.at >= at) return null;
  // Never recorded, and written long before now: a spec designed (and built) before Doppelgeist
  // watched this project, not one Kiro just wrote. Doppelgeist's own repo, its spec from mid-November,
  // had Kiro propose that old design's architecture at the end of an unrelated turn. Noted as seen.
  if (!last && Date.now() - at > FRESH_DESIGN_MS) { recordImport(projectRoot, design, 'seen'); return null; }
  // Kiro published a proposal after writing the design, as the steering asks: nothing to ask for.
  const proposals = join(projectRoot, PROPOSALS_BASENAME);
  try {
    if (statSync(proposals).mtimeMs >= at && /```mermaid/.test(readFileSync(proposals, 'utf8'))) return null;
  } catch { /* no proposals file yet */ }
  return design;
}
/** `action`: 'imported', or 'asked' when Kiro was asked to bring the design in line first. */
function recordImport(projectRoot, design, action = 'imported') {
  mkdirSync(join(projectRoot, '.doppel'), { recursive: true });
  const path = relative(projectRoot, design).split('\\').join('/');
  writeFileSync(join(projectRoot, ...RECORD), `${JSON.stringify({ path, at: statSync(design).mtimeMs, action })}\n`);
}

/** A request for Kiro, picked up and sent by the review server (dev/api-plugin.mjs). */
export const ASK_REL = ['.doppel', 'ask-kiro.json'];

/** What Kiro is asked when a spec design it wrote changed: the same proposal a chat would give. */
export function proposalRequest(feature) {
  return `The spec design .kiro/specs/${feature}/design.md changed. Propose its architecture for review in Doppelgeist, `
    + 'as .kiro/steering/architecture.md describes: the components with their responsibility and the numbers of '
    + `the requirements in .kiro/specs/${feature}/requirements.md they serve, and those requirements' statements. `
    + 'Write the draft in small steps, then publish it with publish_proposal. Do not change the spec files and do not write code.';
}

/**
 * When Kiro's turn ends with a spec design changed (cli-hook.mjs stop): ask Kiro for the proposal,
 * rather than translating design.md. Kiro then writes Doppelgeist's own format, as it does when asked in
 * a chat, so nothing is lost in a translation, and the request and Kiro's reason are kept with the
 * version. The review server sends the request (dev/api-plugin.mjs). Recorded as asked for this
 * design as it is, so the end of the next turn does not ask again unless the design changed.
 */
/**
 * The same, offered instead of sent: the review shows "Kiro wrote the design but did not send its
 * architecture" with a button, and the reviewer asks. Sent on its own, the request landed in Kiro's
 * chat while Kiro was still drafting the proposal (a long pause in one turn), and Kiro then published
 * it anyway. Recorded as offered for this design as it is, so it is offered once per change.
 */
export function offerProposal(projectRoot, design) {
  const feature = basename(dirname(design));
  recordImport(projectRoot, design, 'offered');
  return { feature, request: proposalRequest(feature) };
}

export function askForProposal(projectRoot, design) {
  const feature = basename(dirname(design));
  mkdirSync(join(projectRoot, '.doppel'), { recursive: true });
  writeFileSync(join(projectRoot, ...ASK_REL), `${JSON.stringify({ at: new Date().toISOString(), request: proposalRequest(feature) })}\n`);
  recordImport(projectRoot, design, 'asked');
}

/**
 * The script itself. Behind a main check so a test can import `planImport` above without
 * running an import, spawning a browser, or exiting the test process.
 */
function main() {
  const projectRoot = process.cwd();
  const changed = designToImport(projectRoot, process.argv[2]);

  if (!changed || !changed.toLowerCase().endsWith('design.md') || !existsSync(changed)) {
    console.log('import-design: no design document to import (expected a path to a spec design.md).');
    process.exit(0);
  }

  const feature = basename(dirname(changed));
  let model = modelFromDesign(readFileSync(changed, 'utf8'), feature);
  // The spec's requirements sit beside its design: what each requirement id says.
  const requirementsPath = join(dirname(changed), 'requirements.md');
  if (existsSync(requirementsPath)) model = withSpecRequirements(model, readFileSync(requirementsPath, 'utf8'));
  if (!model.elements.length) {
    console.log(`import-design: ${feature}/design.md has no mermaid flowchart or components table yet — nothing to import.`);
    process.exit(0);
  }

  const proposalsPath = join(projectRoot, PROPOSALS_BASENAME);
  const current = existsSync(proposalsPath) ? readFileSync(proposalsPath, 'utf8') : '';
  const decision = planImport(feature, current);
  if (!decision.write) {
    console.log(`import-design: ${decision.why}`);
    process.exit(0);
  }

  mkdirSync(dirname(proposalsPath), { recursive: true });
  writeFileSync(proposalsPath, printArch(model), 'utf8');
  recordImport(projectRoot, changed);
  console.log(`import-design: proposed ${feature} — ${model.elements.length} element(s) in ${PROPOSALS_BASENAME}.`);
  console.log(`Approving in Doppelgeist saves them to architecture/${feature}.md.`);

  // Opening the page is a convenience: if it fails, the file is still written and the next
  // `doppel` run shows it. So this never decides whether the import succeeded.
  const child = spawn(process.execPath, [join(PACKAGE_DIR, 'bin', 'open-review.mjs')], {
    cwd: projectRoot,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  console.log('Opening the review page so the design can be approved before any code is written.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
