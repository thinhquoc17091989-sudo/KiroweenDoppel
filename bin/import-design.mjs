#!/usr/bin/env node
/**
 * "Kiro just finished designing something — put it in front of a person."
 *
 * Run by a hook the moment a spec's `design.md` is saved. It imports the design as an
 * architecture file and opens the review page, so the spec workflow pauses at a human
 * decision instead of running on into tasks and code.
 *
 * This is a hook, so two rules shape everything here:
 *   - It must never block. Starting a server and waiting would hang the agent's turn.
 *   - It must never destroy work. A design that imports over a review someone is part-way
 *     through would lose their decisions, so an existing file is only replaced when every
 *     element in it is still proposed, meaning nobody has approved anything yet.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelFromDesign } from '../dist-node/core/spec-import.js';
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
 * The script itself. Behind a main check so a test can import `planImport` above without
 * running an import, spawning a browser, or exiting the test process.
 */
function main() {
  /** Kiro passes the changed file; otherwise fall back to the newest design.md under .kiro/specs. */
  const changed = process.argv[2] ? resolve(process.argv[2]) : null;
  const projectRoot = process.cwd();

  if (!changed || !changed.toLowerCase().endsWith('design.md') || !existsSync(changed)) {
    console.log('import-design: no design document to import (expected a path to a spec design.md).');
    process.exit(0);
  }

  const feature = basename(dirname(changed));
  const model = modelFromDesign(readFileSync(changed, 'utf8'), feature);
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
  console.log(`import-design: proposed ${feature} — ${model.elements.length} element(s) in ${PROPOSALS_BASENAME}.`);
  console.log(`Approving in Doppel saves them to architecture/${feature}.md.`);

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
