/**
 * The launcher setup puts in a project (bin/project-run.mjs, copied as .kiro/doppel/run.mjs), and
 * how the project's hooks and settings name a script through it. Nothing written into the project
 * then names the folder Doppelgeist is installed in, which has the person's login in its path.
 * extension/setup.js moves a setup written before this onto it, the same way.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';

export const RUN_REL = '.kiro/doppel/run.mjs';
export const WHERE_REL = '.kiro/doppel/where.json';

/** A script run through the launcher, as a command's words: `.kiro/doppel/run.mjs mcp/update-trace.mjs`. */
export const viaLauncher = (rel) => `${RUN_REL} ${rel}`;

/** Where Doppelgeist is, as where.json says it: under the home folder, from `~`, so no login is written. */
export function saidDir(packageDir, home = homedir()) {
  const inHome = relative(home, packageDir);
  const slash = (p) => p.split('\\').join('/');
  return inHome && !inHome.startsWith('..') && !/^[a-z]:/i.test(inHome) ? `~/${slash(inHome)}` : slash(packageDir);
}

/** Writes the launcher and where.json into the project where they differ; returns the files written. */
export function installLauncher(projectRoot, packageDir, home = homedir()) {
  // Doppelgeist's own repo runs its own code: its where.json says "." (extension/setup.js, the same).
  const ownRepo = existsSync(join(projectRoot, 'bin', 'project-run.mjs')) && existsSync(join(projectRoot, 'extension', 'setup.js'));
  const files = [
    [RUN_REL, readFileSync(join(packageDir, 'bin', 'project-run.mjs'), 'utf8')],
    ...(ownRepo ? [] : [[WHERE_REL, `${JSON.stringify({ dir: saidDir(packageDir, home) }, null, 2)}\n`]]),
  ];
  const written = [];
  for (const [rel, text] of files) {
    const abs = join(projectRoot, rel);
    if (existsSync(abs) && readFileSync(abs, 'utf8') === text) continue;
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
    written.push(rel);
  }
  return written;
}
