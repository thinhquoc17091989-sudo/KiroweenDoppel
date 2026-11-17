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
import { parse as parsePuml, print as printPuml } from '../dist-node/core/puml.js';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

const outPath = join(projectRoot, 'architecture', `${feature}.puml`);
if (existsSync(outPath)) {
  const existing = parsePuml(readFileSync(outPath, 'utf8'));
  const decided = existing.elements.filter((e) => e.status !== 'proposed');
  if (decided.length) {
    console.log(`import-design: architecture/${feature}.puml already has ${decided.length} approved element(s).`);
    console.log('Leaving it alone so no decision is lost. Re-import by hand if you want to start over.');
    process.exit(0);
  }
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, printPuml(model), 'utf8');
console.log(`import-design: wrote architecture/${feature}.puml — ${model.elements.length} element(s), all proposed.`);

// Opening the page is a convenience: if it fails, the file is still written and the next
// `doppel` run shows it. So this never decides whether the import succeeded.
const child = spawn(process.execPath, [join(PACKAGE_DIR, 'bin', 'open-review.mjs')], {
  cwd: projectRoot,
  detached: true,
  stdio: 'ignore',
});
child.unref();
console.log('Opening the review page so the design can be approved before any code is written.');
