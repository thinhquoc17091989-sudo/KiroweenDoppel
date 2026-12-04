/**
 * Packs Doppelgeist into the extension.
 *
 * The extension ships a copy of the parts of Doppelgeist it runs, under `extension/doppel/`,
 * rather than depending on an installed package: the whole point of the extension is that
 * nothing has to be installed. What goes in is only what the review server actually loads —
 * the built page, the compiled core, and the handful of .mjs files that serve them.
 *
 * `vite build` and `tsc -p tsconfig.node.json` must have run first, so `dist/` and
 * `dist-node/` exist. This checks rather than assuming, because a .vsix built from a stale
 * or missing dist is a package that installs cleanly and then shows a blank page.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT = join(HERE, 'doppel');

/** Everything the extension host will load, and nothing else. */
const INCLUDE = [
  'dist',                       // the built review page
  'dist-node',                  // the compiled core the server and init read
  'bin/serve.mjs',              // the dependency-free server
  'bin/init.mjs',               // `Doppelgeist: Set up this project`
  'bin/open-review.mjs',        // run by the open-review-on-proposal hook
  'bin/local-call.mjs',         // calls to the review server that no proxy can intercept
  'bin/import-design.mjs',      // run by cli-hook.mjs when Kiro's turn ends
  'bin/proposals-template.mjs',
  'bin/cli-agent.mjs',          // the Kiro CLI agent file, and adding its hooks to someone's own
  'bin/project-launcher.mjs',   // the launcher setup puts in a project, so its hooks name no install folder
  'bin/project-run.mjs',        // that launcher, copied into the project as .kiro/doppel/run.mjs
  'bin/cli-hook.mjs',           // run by those hooks: drift before a prompt, review after a write
  'bin/cli-bridge.mjs',         // typing a request into the Kiro CLI a person already has open
  'bin/review-server.mjs',      // the review for a CLI-only session, with no IDE to open it
  'bin/clean-architecture.mjs',  // `Doppelgeist: Clean the architecture`, and the server's /api/clean
  'bin/ghost-request.mjs',      // what Ghost mode asks Kiro (dev/api-plugin.mjs)
  'dev/api-plugin.mjs',         // the API, shared with the CLI
  'dev/history.mjs',            // every version of a proposed diagram, to step through
  'dev/commits.mjs',            // the commits behind a diagram's changed code, from git
  'mcp/arch-files.mjs',
  'mcp/update-trace.mjs',
  'mcp/check-drift.mjs',
  'mcp/publish.mjs',            // a draft proposal, checked and handed to the reviewer once
  'mcp/codemap.mjs',            // an existing project's code: its files, and what changed since approval
];

const missing = ['dist/index.html', 'dist-node/core/mermaid.js'].filter((p) => !existsSync(join(ROOT, p)));
if (missing.length) {
  console.error('Build Doppelgeist first — these are missing:');
  for (const m of missing) console.error(`  ${m}`);
  console.error('\n  npm run build && npm run build:node\n');
  process.exit(1);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let files = 0;
for (const rel of INCLUDE) {
  const from = join(ROOT, rel);
  if (!existsSync(from)) {
    console.error(`Missing ${rel} — the extension would fail at runtime, so stopping here.`);
    process.exit(1);
  }
  const to = join(OUT, rel);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
  files += statSync(from).isDirectory() ? countFiles(from) : 1;
}

function countFiles(dir) {
  let n = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    n += entry.isDirectory() ? countFiles(join(dir, entry.name)) : 1;
  }
  return n;
}

// The MCP server is the one script that needs npm packages (zod and the MCP SDK), and an
// extension has no node_modules. Copied as it is, it installs cleanly and then crashes when
// Kiro starts it with "Cannot find package". So it is bundled into one file instead, with
// everything it imports inlined.
const { build } = await import('rolldown');
const { noticesFor, recordPackages } = await import('./notices.mjs');
await build({
  input: join(ROOT, 'mcp/server.mjs'),
  output: { file: join(OUT, 'mcp/server.mjs'), format: 'esm', codeSplitting: false },
  platform: 'node',
  logLevel: 'warn',
  plugins: [recordPackages('third-party.json')],
});
files += 1;

// Everything bundled from npm, with its licence and where its source is: the review page's
// packages as Vite recorded them, and the MCP server's as Rolldown just did. Both lists come
// from the bundlers, so a package is listed exactly when its code is actually shipped.
const webList = join(ROOT, 'dist', 'third-party.json');
if (!existsSync(webList)) {
  console.error('dist/third-party.json is missing: rebuild the page (npm run build) so its packages are recorded.');
  process.exit(1);
}
const bundled = [
  ...JSON.parse(readFileSync(webList, 'utf8')),
  ...JSON.parse(readFileSync(join(OUT, 'mcp', 'third-party.json'), 'utf8')),
];
rmSync(join(OUT, 'mcp', 'third-party.json'));
writeFileSync(join(HERE, 'THIRD-PARTY-NOTICES.md'), noticesFor(bundled, ROOT));
console.log(`Notices: ${new Set(bundled).size} bundled package(s) listed in THIRD-PARTY-NOTICES.md`);

// Doppelgeist is ESM; the extension manifest beside it is CommonJS, because that is what an
// extension host loads. Without a module marker of its own the packed core is guessed at —
// Node reparses every file and says so on each start. One file settles it.
writeFileSync(join(OUT, 'package.json'), `${JSON.stringify({
  name: 'doppel-runtime',
  private: true,
  type: 'module',
  description: 'Doppelgeist, packed into the extension. Built by extension/build.mjs; do not edit.',
}, null, 2)}
`);

// Setup writes hooks and an MCP entry that name scripts in this folder, and a script that is
// missing does not announce itself: the hook just never fires. That is exactly how
// import-design.mjs went unshipped. So the packed copy is set up for real, into a scratch
// project, and every script it points at has to exist or the build stops here.
const { runInit } = await import(pathToFileURL(join(OUT, 'bin', 'init.mjs')).href);
const scratch = mkdtempSync(join(tmpdir(), 'doppel-verify-'));
try {
  runInit(scratch, OUT);
  const named = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const text = readFileSync(full, 'utf8');
        for (const m of text.matchAll(/[A-Za-z]:[^"\s]*?\.mjs/g)) named.add(m[0]);
        // Through the launcher (node .kiro/doppel/run.mjs bin/x.mjs): the script is looked up in
        // the folder where.json names, which is the packed copy.
        for (const m of text.matchAll(/\b(?:bin|mcp)\/[\w-]+\.mjs/g)) named.add(join(launchedFrom, m[0]));
        if (text.includes('.kiro/doppel/run.mjs')) named.add(join(scratch, '.kiro', 'doppel', 'run.mjs'));
      }
    }
  };
  const launchedFrom = JSON.parse(readFileSync(join(scratch, '.kiro', 'doppel', 'where.json'), 'utf8')).dir;
  walk(join(scratch, '.kiro'));
  const absent = [...named].filter((p) => !existsSync(p));
  if (!named.size) throw new Error('setup wrote no script paths, so there is nothing to verify');
  if (absent.length) {
    console.error('Setup points at scripts the extension does not contain:');
    for (const a of absent) console.error(`  ${a}`);
    process.exit(1);
  }
  console.log(`Verified: setup names ${named.size} script path(s), all present in the package.`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

console.log(`Packed ${files} file(s) into extension/doppel/`);

// This repository's own .kiro is not shipped, and nothing breaks when it falls behind: it is the
// record of Doppelgeist built with Kiro that a reader of the repository sees. Said here, on every
// package, so it is brought up to date before the repository is submitted (docs/submitting.md).
try {
  const { behind } = await import(pathToFileURL(join(ROOT, 'bin', 'sync-own-kiro.mjs')).href);
  const stale = await behind(ROOT);
  if (stale.length) {
    console.warn(`\n!! The repository's own .kiro is behind what Doppelgeist sets up (${stale.length} file(s)).`);
    console.warn('!! Not needed for the extension; run `npm run sync-kiro` before submitting the repository.\n');
  }
} catch { /* a reminder, never a reason to stop packaging */ }

console.log('Next: npx @vscode/vsce package   (from the extension/ folder)');
