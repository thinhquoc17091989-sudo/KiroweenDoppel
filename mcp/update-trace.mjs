#!/usr/bin/env node
/**
 * Records that code and a test now exist for one element.
 *
 * CLI: `node mcp/update-trace.mjs <id>` — what the hook calls after generating code.
 * Importable: `recordGeneration(elementId, { root })` — what dev/dev-server.mjs calls,
 * so the two never drift apart into two copies of the same logic.
 *
 * This exists because the hash in trace.json has to come from hashElement() itself, never
 * from an agent reproducing FNV-1a by hand — a hand-written hash that happens to differ
 * from the real one would make check-drift.mjs report every element as stale forever,
 * which is worse than no trace row at all.
 *
 * Which files belong to the element is read from the code, not assumed: every file with a
 * `@doppel:begin block=<id>` region (src/core/markers.ts). The platform decides the language,
 * so a block may be `app/slot_store.py` with `tests/test_slot_store.py`, or a Java class under
 * `src/main/java`; a fixed `src/<id>.ts` would trace none of those. Only when no file carries
 * the markers does it fall back to that TypeScript convention.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as parseArch } from '../dist-node/core/mermaid.js';
import { readArchitectureFiles } from './arch-files.mjs';
import { emptyTrace, hashElement, shallowestFirst, parseTrace, pathsFor, printTrace, upsertRow } from '../dist-node/core/trace.js';
import { regionsOf, scanMarkers } from '../dist-node/core/markers.js';

/** Folders that never hold a project's own code. */
const SKIP = new Set(['node_modules', '.git', '.kiro', '.doppel', 'architecture', 'dist', 'build', 'out', 'target', 'bin', 'obj',
  '.venv', 'venv', '__pycache__', '.pytest_cache', '.gradle', '.idea', '.vscode', 'coverage', 'eval']);
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|java|kt|kts|go|cs|rs|swift|dart|rb|php|scala|sql|vue|svelte)$/i;

/** True for a test file in any of the usual conventions. */
export const isTestFile = (rel) => /(^|\/)(tests?|__tests__|specs?|test_[^/]*)\//i.test(rel)
  || /[._-](test|spec)\.[a-z]+$/i.test(rel) || /(^|\/)test_[^/]+\.py$/i.test(rel) || /_test\.(go|py)$/i.test(rel)
  || /Tests?\.(java|kt|cs|swift)$/.test(rel);

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text, id) => new RegExp(`@doppel:begin\\s+block=${escape(id)}(\\s|$)`, 'm').test(text);

/** Every code file in the project, relative to its root, with forward slashes. */
function codeFiles(root, dir = root, out = []) {
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (SKIP.has(name) || name.startsWith('.')) continue;
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) codeFiles(root, full, out);
    else if (CODE.test(name) && st.size < 2_000_000) out.push(relative(root, full).split('\\').join('/'));
  }
  return out;
}

/** The files carrying an element's @doppel region, split into code and tests. */
export function findBlockFiles(root, id) {
  const code = [], tests = [];
  for (const rel of codeFiles(root)) {
    let text;
    try { text = readFileSync(join(root, rel), 'utf8'); } catch { continue; }
    if (!text.includes('@doppel:begin')) continue;
    // A begin that never closes still says which block the file belongs to; markerWarnings reports it.
    if (!regionsOf(scanMarkers(text), id).length && !mentions(text, id)) continue;
    (isTestFile(rel) ? tests : code).push(rel);
  }
  return { code: code.sort(), tests: tests.sort() };
}

/**
 * What is wrong with the @doppel markers in a block's files, one line each. The trace is still
 * recorded either way; these are said out loud so Kiro, which runs this script, fixes them in the
 * same turn instead of leaving code nothing can trace back to its block.
 */
export function markerWarnings(root, row) {
  const out = [];
  // The marked files, and the conventional paths too when nothing marked one side: a code file
  // sitting at src/<id>.ts without a region is the most common thing to warn about.
  const files = [...new Set([...(row.files ?? []), row.codePath, row.testPath])];
  if (!row.files?.length) {
    out.push(`no file has a @doppel:begin block=${row.id} region. Wrap the block's code and its test in one (see .kiro/steering/architecture.md); until then the trace assumes ${row.codePath}.`);
  } else if (!row.files.some((f) => isTestFile(f))) {
    out.push(`no test file is marked for ${row.id}. Mark its test with @doppel:begin block=${row.id}.`);
  }
  for (const rel of files) {
    const file = join(root, rel);
    if (!existsSync(file)) continue;
    const scan = scanMarkers(readFileSync(file, 'utf8'));
    if (!regionsOf(scan, row.id).length && !mentions(readFileSync(file, 'utf8'), row.id)) {
      out.push(`${rel}: no @doppel:begin block=${row.id} ... @doppel:end block=${row.id} region.`);
    }
    for (const p of scan.problems) out.push(`${rel}: ${p}`);
  }
  return out;
}

/**
 * @param {string} elementId
 * @param {{ root?: string }} [opts]
 * @returns {{ ok: true, row: object, warnings: string[] } | { ok: false, error: string }}
 */
export function recordGeneration(elementId, opts = {}) {
  const root = opts.root ?? process.cwd();
  const archDir = join(root, 'architecture');
  const tracePath = join(root, 'trace.json');

  let found;
  // The shallowest copy, as codeElements picks it, so the hash recorded is the one drift compares.
  for (const f of shallowestFirst(readArchitectureFiles(archDir))) {
    const e = parseArch(f.text).elements.find((x) => x.id === elementId);
    if (e) { found = e; break; }
  }
  if (!found) return { ok: false, error: `No element with id "${elementId}" found in architecture/*.md` };

  const trace = existsSync(tracePath)
    ? (() => { try { return parseTrace(readFileSync(tracePath, 'utf8')); } catch { return emptyTrace(); } })()
    : emptyTrace();
  const { code, tests } = findBlockFiles(root, found.id);
  const fallback = pathsFor(found.id);
  const row = {
    id: found.id, req: found.req,
    codePath: code[0] ?? fallback.codePath, testPath: tests[0] ?? fallback.testPath,
    ...(code.length || tests.length ? { files: [...code, ...tests] } : {}),
    hash: hashElement(found),
  };
  writeFileSync(tracePath, printTrace(upsertRow(trace, row)));
  return { ok: true, row, warnings: markerWarnings(root, row) };
}

// CLI entry point only when run directly, e.g. `node mcp/update-trace.mjs <id>` — importing
// this file (dev-server.mjs does) must never also run this block.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const rootArg = args.indexOf('--root');
  const root = rootArg >= 0 && args[rootArg + 1] ? resolve(args[rootArg + 1]) : process.cwd();
  const elementId = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--root');
  if (!elementId) {
    console.error('Usage: node mcp/update-trace.mjs <element-id> [--root <project-dir>]');
    process.exitCode = 1;
  } else {
    const result = recordGeneration(elementId, { root });
    if (!result.ok) {
      console.error(result.error);
      process.exitCode = 1;
    } else {
      const where = result.row.files?.length ? result.row.files.join(', ') : `${result.row.codePath}, ${result.row.testPath}`;
      console.log(`trace.json updated: ${result.row.id} -> ${where} (hash ${result.row.hash})`);
      for (const w of result.warnings) console.log(`warning: ${w}`);
    }
  }
}
