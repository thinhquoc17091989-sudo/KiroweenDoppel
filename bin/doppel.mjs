#!/usr/bin/env node
/**
 * `npx doppel` — the one-command entry point. Run it inside any project and it serves the
 * review page against THAT project's architecture/ and proposals files.
 *
 * The distinction that makes this work: Vite's root is the DOPPEL PACKAGE (where index.html
 * and src/ live), while the API plugin reads the HOST PROJECT (wherever the command was run).
 * Conflating the two is the obvious bug here — Vite would look for index.html in the user's
 * repo and fail, or the API would serve Doppel's own sample instead of their architecture.
 *
 * Commands:
 *   doppel          serve the review page for this project
 *   doppel init     scaffold this project so Kiro knows about Doppel here (steering, hook,
 *                   MCP registration). Run this once in a new project before serving.
 *   doppel init --clean
 *                   same, but first removes Doppel's own demo content (plant-watering).
 *                   For when you have copied/renamed Doppel's folder to start your own
 *                   project in it, and do not want its sample as your architecture.
 *   doppel cli-hooks <agent.json> [--remove]
 *                   add (or remove) Doppel's hooks in a Kiro CLI agent you already use.
 *
 * Flags:
 *   --port <n>   port to listen on (default 5173, falls forward if taken)
 *   --no-open    don't launch a browser
 *   --root <dir> treat this directory as the project (default: the current directory)
 */
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { doppelDevApi } from '../dev/api-plugin.mjs';
import { reportInit, runInit } from './init.mjs';
import { modelFromDesign } from '../dist-node/core/spec-import.js';
import { parse as parseArch, print as printArch } from '../dist-node/core/mermaid.js';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const projectRoot = resolve(arg('--root', process.cwd()));
const port = Number(arg('--port', '5173'));
const open = !process.argv.includes('--no-open');

if (process.argv[2] === 'import') {
  // Kiro's spec workflow has already chosen the architecture. Redrawing it by hand would be
  // busywork, so this reads the design document and writes it out as a proposal — proposed,
  // never approved, because the whole point is that a person looks at it before code exists.
  const specArg = arg('--spec', process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : null);
  if (!specArg) {
    console.log('Usage: doppel import <path-to-spec-folder-or-design.md> [--out proposals.md]');
    console.log('       the spec folder is the one holding design.md, under .kiro/specs/<feature>/');
    process.exit(1);
  }

  const specPath = resolve(specArg);
  const designPath = specPath.toLowerCase().endsWith('.md') ? specPath : join(specPath, 'design.md');
  if (!existsSync(designPath)) {
    console.log(`No design document at ${designPath}`);
    console.log('Point this at the spec folder under .kiro/specs/, or at a design.md directly.');
    process.exit(1);
  }

  const feature = basename(specPath.toLowerCase().endsWith('.md') ? dirname(specPath) : specPath);
  const model = modelFromDesign(readFileSync(designPath, 'utf8'), feature);
  if (!model.elements.length) {
    console.log(`Read ${designPath} but found no architecture in it.`);
    console.log('Doppel looks for a mermaid flowchart and a components table. Neither was there.');
    process.exit(1);
  }

  // Into the proposals scratchpad, the same door a chat proposal comes through. Writing
  // straight into architecture/ made a design a one-shot: once anything in it was approved,
  // a second design iteration had nowhere to go. As a proposal it is a delta against what
  // was approved, and the reviewer sees what CHANGED rather than a file they cannot replace.
  // The `#` heading is the feature, so approving still lands it in architecture/<feature>.md.
  const outRel = arg('--out', 'proposals.md');
  const outPath = resolve(projectRoot, outRel);
  const occupied = existsSync(outPath)
    && parseArch(readFileSync(outPath, 'utf8')).elements.some((e) => e.status === 'proposed');
  if (occupied && !process.argv.includes('--force')) {
    console.log(`${outRel} still holds an undecided proposal. Re-run with --force to replace it, or pass --out <file>.`);
    console.log('Nothing was written: an unreviewed proposal is not worth losing one you were working on.');
    process.exit(1);
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, printArch(model), 'utf8');

  const described = model.elements.filter((e) => e.desc).length;
  const withReq = model.elements.filter((e) => e.req.length).length;
  console.log(`\n  Imported ${feature} from ${designPath}\n`);
  console.log(`    ${model.elements.length} element(s), ${model.links.length} link(s)`);
  console.log(`    ${described} with a responsibility, ${withReq} linked to requirements`);
  console.log(`    written to ${outRel}, all proposed\n`);
  console.log('  Next: run `doppel` here, review it, and approve what you agree with.\n');
  process.exit(0);
}

if (process.argv[2] === 'cli-hooks') {
  // Doppel's hooks into a Kiro CLI agent someone already uses, leaving the rest of it alone.
  const { mergeDoppelHooks } = await import('./cli-agent.mjs');
  const file = process.argv[3] && !process.argv[3].startsWith('--') ? resolve(process.argv[3]) : null;
  if (!file) {
    console.log('Usage: doppel cli-hooks <path-to-agent.json> [--remove]');
    console.log('       adds (or removes) Doppel\'s two hooks in a Kiro CLI agent; nothing else in it changes');
    process.exit(1);
  }
  const remove = process.argv.includes('--remove');
  const result = mergeDoppelHooks(file, PACKAGE_DIR, { remove });
  if (!result.ok) { console.log(`Nothing changed: ${result.why}.`); process.exit(1); }
  if (!result.changed) console.log(`${file} already ${remove ? 'has no' : 'has'} Doppel's hooks. Nothing changed.`);
  else console.log(`${remove ? 'Removed Doppel\'s hooks from' : 'Added Doppel\'s hooks to'} ${file}${result.backup ? ` (original kept as ${basename(result.backup)})` : ''}.`);
  process.exit(0);
}

if (process.argv[2] === 'init') {
  const clean = process.argv.includes('--clean');
  if (clean && projectRoot === PACKAGE_DIR) {
    console.log("Refusing --clean on Doppel's own checkout: that would delete the demo this");
    console.log('repository exists to show. Copy or rename the folder first, then clean there.');
    process.exit(1);
  }
  reportInit(runInit(projectRoot, PACKAGE_DIR, { clean }));
  process.exit(0);
}

if (projectRoot === PACKAGE_DIR) {
  console.log('Doppel: running against its own repository.');
} else {
  console.log(`Doppel: serving the review page for ${projectRoot}`);
}

// Say plainly what is and is not there, rather than opening a page that looks broken.
const hasArch = existsSync(resolve(projectRoot, 'architecture'));
const hasKiro = existsSync(resolve(projectRoot, '.kiro'));
if (!hasArch) console.log('  note: no architecture/ folder here yet — approve something and Doppel will create it.');
if (!hasKiro) console.log('  note: no .kiro/ folder here yet — Kiro will not have steering or hooks for this project.');

// Nothing Doppel-shaped at all usually means the wrong folder rather than a new project,
// and on Windows there is one way to land in the wrong folder without noticing: `cd` alone
// does not change drive, so `cd C:\somewhere` typed at a U:\ prompt silently stays on U:\.
const hasProposals = ['proposals.md', 'doppel/proposals.md'].some((p) => existsSync(resolve(projectRoot, p)));
if (!hasArch && !hasKiro && !hasProposals) {
  console.log('\n  This folder has no architecture/, no .kiro/ and no proposals.md.');
  console.log(`  If you meant somewhere else, check the path above: it is ${projectRoot}`);
  console.log('  On Windows, cd does not switch drive — use "cd /d C:\\path" to leave U:\\.');
}

const server = await createServer({
  configFile: false,          // do not pick up the host project's vite config
  root: PACKAGE_DIR,          // index.html and src/ live in the package
  plugins: [doppelDevApi(projectRoot, { autoOpen: open })], // but the data comes from the host project
  server: { port, open: false },
  logLevel: 'warn',
});

await server.listen();
const url = `http://localhost:${server.config.server.port ?? port}/`;
console.log(`\n  Doppel is running: ${url}`);
console.log(`  Dev console:       ${url}dev/console.html`);
console.log('  Press Ctrl+C to stop.\n');

if (open) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
}
