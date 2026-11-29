#!/usr/bin/env node
/**
 * Drift checker: compares architecture/*.md (static dialect only, see scope note below)
 * against trace.json and reports what has no code yet, what has gone stale since its code
 * was generated, and which trace rows are orphaned (their element was removed). This is a
 * plain Node script today, task 10's first half; the second half wraps this same logic as
 * a real MCP tool (check_drift / list_trace) Kiro can call directly, not yet built. Node 24
 * strips TypeScript types natively, so this imports src/core/*.ts straight from source —
 * no build step, no duplicated parsing logic.
 *
 * Scope: static (.md) only. The dynamic dialects (state/activity/sequence) are not yet
 * written into architecture/ by anything real (see design.md's "Not done this pass"), so
 * there is nothing to scan there yet. "Orphan" here means a trace.json row whose element
 * no longer exists — not a filesystem scan for an unreferenced source file, which would
 * need a convention nothing enforces yet (follow-up, not this script).
 *
 * Usage: node mcp/check-drift.mjs [--brief]
 * Always exits 0 (by falling off the end, not by calling process.exit — on this Node
 * version, process.exit() right after the TypeScript type-stripping loader's async hooks
 * raises a libuv assertion on Windows; letting the event loop drain naturally avoids it).
 * Drift found is information for the agent, not a script failure. A missing or corrupt
 * trace.json is treated as "no trace yet", not an error.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseArch } from '../dist-node/core/mermaid.js';
import { codeElements, computeStatus, emptyTrace, orphanRows, parseTrace } from '../dist-node/core/trace.js';
import { readArchitectureFiles } from './arch-files.mjs';
import { withMappedCode } from './codemap.mjs';

// Which project to check. Doppelgeist's own repo is the tool, not a project with architecture
// in it, so the demo under example/ is checked by pointing this at its folder.
const rootArg = process.argv.indexOf('--root');
const root = rootArg >= 0 && process.argv[rootArg + 1] ? resolve(process.argv[rootArg + 1]) : process.cwd();
const archDir = join(root, 'architecture');
const tracePath = join(root, 'trace.json');
const brief = process.argv.includes('--brief');

function loadArchitectureElements() {
  // Only what a reviewer approved: a diagram here may still hold proposed elements.
  return codeElements(readArchitectureFiles(archDir).map((f) => ({ name: f.name, elements: parseArch(f.text).elements })));
}

function loadTrace() {
  if (!existsSync(tracePath)) return emptyTrace();
  try {
    return parseTrace(readFileSync(tracePath, 'utf8'));
  } catch {
    return emptyTrace(); // corrupt trace.json reads as "nothing generated yet", not a crash
  }
}

const elements = loadArchitectureElements();
const trace = loadTrace();
const entries = elements.some((e) => e.code?.length) ? withMappedCode(computeStatus(elements, trace), elements, root) : computeStatus(elements, trace);
const orphans = orphanRows(elements, trace);
const noCode = entries.filter((e) => e.state === 'no-code');
const stale = entries.filter((e) => e.state === 'stale');

if (!elements.length) {
  console.log(brief ? 'drift: no architecture files yet.' : 'No architecture/*.md files found yet — nothing to check.');
} else if (!noCode.length && !stale.length && !orphans.length) {
  console.log(brief ? 'drift: none.' : 'No drift: every element is in sync, no orphan trace rows.');
} else if (brief) {
  const parts = [];
  if (noCode.length) parts.push(`${noCode.length} with no code`);
  if (stale.length) parts.push(`${stale.length} stale`);
  if (orphans.length) parts.push(`${orphans.length} orphan trace row(s)`);
  console.log(`drift: ${parts.join(', ')}.`);
} else {
  console.log('Drift report');
  console.log('============');
  if (noCode.length) {
    console.log(`\n${noCode.length} element(s) with no generated code:`);
    for (const e of noCode) console.log(`  - ${e.id} (${e.name})`);
  }
  if (stale.length) {
    console.log(`\n${stale.length} stale element(s) — changed since their code was generated:`);
    for (const e of stale) console.log(`  - ${e.id} (${e.name}) -> ${e.codePath}`);
  }
  if (orphans.length) {
    console.log(`\n${orphans.length} orphan trace row(s) — element no longer in the architecture:`);
    for (const r of orphans) console.log(`  - ${r.id} -> ${r.codePath}`);
  }
}
