#!/usr/bin/env node
/**
 * Keeps this repository's own .kiro in step with what Doppelgeist sets up in a project.
 *
 * The extension never reads this folder: setup (bin/init.mjs) writes a fresh .kiro into each
 * project it is run in. This one is the record of Doppelgeist being built with Kiro, the folder a
 * reader of the repository looks at, so it drifts behind the product without anything breaking.
 * Run before submitting or publishing:
 *
 *   node bin/sync-own-kiro.mjs          bring it up to date
 *   node bin/sync-own-kiro.mjs --check  say what is behind, write nothing (exit 1 when behind)
 *
 * Setup is run on a scratch folder with this repository as Doppelgeist's location; its files then
 * name this repository's scripts, made relative (`mcp/server.mjs`), so they work in any clone.
 * Only the files setup writes are replaced: specs, product and tech notes and any agent of the
 * repository's own stay as they are.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** What setup writes into .kiro today, made relative to this repository: `{ path: text }`. */
export async function wantedKiro(repo = REPO) {
  const { runInit } = await import(pathToFileURL(join(repo, 'bin', 'init.mjs')).href);
  const scratch = mkdtempSync(join(tmpdir(), 'doppel-own-kiro-'));
  try {
    runInit(scratch, repo);
    const forward = repo.split('\\').join('/');
    const escaped = repo.split('\\').join('\\\\');
    const out = {};
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name);
        if (e.isDirectory()) { walk(full); continue; }
        if (e.name.endsWith('.bak')) continue;
        const rel = relative(join(scratch, '.kiro'), full).split('\\').join('/');
        const text = readFileSync(full, 'utf8')
          .split(`${forward}/`).join('').split(`${escaped}\\\\`).join('').split(`${repo}\\`).join('')
          .split(forward).join('.').split(escaped).join('.');
        out[rel] = text;
      }
    };
    walk(join(scratch, '.kiro'));
    return out;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Kiro upgrades an agent file to its own newer form in place (it adds `kiroUpgrade`) and keeps
 * the file it read beside it as `.bak`. When that `.bak` is what setup writes today, the agent is
 * in step: writing setup's form back would only have Kiro upgrade it again.
 */
const upgradedByKiro = (at, text) => {
  try {
    return 'kiroUpgrade' in JSON.parse(readFileSync(at, 'utf8')) && readFileSync(`${at}.bak`, 'utf8') === text;
  } catch { return false; }
};

/** The files of this repository's .kiro that differ from what setup writes, or are missing. */
export async function behind(repo = REPO) {
  const want = await wantedKiro(repo);
  return Object.entries(want).filter(([rel, text]) => {
    const at = join(repo, '.kiro', ...rel.split('/'));
    return !existsSync(at) || (readFileSync(at, 'utf8') !== text && !upgradedByKiro(at, text));
  }).map(([rel]) => rel);
}

async function main() {
  const check = process.argv.includes('--check');
  const want = await wantedKiro();
  const stale = await behind();
  if (!stale.length) { console.log('.kiro is in step with what Doppelgeist sets up.'); return; }
  if (check) {
    console.log(`.kiro is behind what Doppelgeist sets up (${stale.length} file(s)): ${stale.join(', ')}`);
    console.log('Run: npm run sync-kiro');
    process.exitCode = 1;
    return;
  }
  for (const rel of stale) {
    const at = join(REPO, '.kiro', ...rel.split('/'));
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, want[rel]);
  }
  console.log(`Updated ${stale.length} file(s) in .kiro: ${stale.join(', ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
