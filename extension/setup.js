/**
 * Knowing whether a project is set up for Doppel, and keeping it working across upgrades.
 *
 * Installing the extension does not touch any project, and it should not: files appear in
 * someone's repository only when they say so. But that left a hole — Kiro's steering, hooks
 * and MCP server live in the PROJECT, not the extension, so a fresh install showed an empty
 * Agent Hooks panel and an empty MCP list, and Kiro would not propose architecture before
 * writing code. Nothing said so, and the only remedy was a command nobody had been told about.
 *
 * Two jobs live here, kept free of anything from the IDE so they can be tested on their own:
 *
 *   isSetUp         is this project wired up, or does it need offering?
 *   refreshPaths    point an existing setup at the extension that is installed NOW.
 *
 * The second exists because setup writes absolute paths. An extension lives in a folder named
 * for its version, so the hooks a 0.1.2 install wrote point at a folder 0.1.3 deleted — and a
 * hook that fails to launch does not complain, it just never fires. That reads as "the hooks
 * randomly stopped working" weeks later, which is the worst way for this to fail.
 */
const fs = require('fs');
const path = require('path');

const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

/** What is in place. `ready` is the question the prompt asks; the parts say what is missing. */
function isSetUp(root) {
  const mcp = read(path.join(root, '.kiro', 'settings', 'mcp.json')).includes('doppel-drift');
  const steering = exists(path.join(root, '.kiro', 'steering', 'architecture.md'));
  const hooksDir = path.join(root, '.kiro', 'hooks');
  let hooks = false;
  try {
    hooks = fs.readdirSync(hooksDir).some((f) => read(path.join(hooksDir, f)).toLowerCase().includes('doppel')
      || /(import-design|open-review|update-trace|check-drift)/.test(read(path.join(hooksDir, f))));
  } catch { /* no hooks folder */ }
  return { ready: mcp && steering, mcp, steering, hooks };
}

/**
 * A path into a previous install of this extension: anything ending
 * `doppel.doppel-<version>/doppel/`, whichever editor's extensions folder it is under.
 */
const VERSIONED = /[^"'\s]*doppel\.doppel-[0-9][0-9A-Za-z.\-+]*[\\/]+doppel[\\/]+/g;

/** The Kiro CLI agent files in a folder: where Doppel's CLI hooks live. */
function agentFiles(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => /\.json$/i.test(f)).map((f) => path.join(dir, f));
  } catch { return []; /* no agents folder */ }
}

/** The files that hold a path into the extension. Nothing else is read or written. */
function setupFiles(root) {
  const out = [path.join(root, '.kiro', 'settings', 'mcp.json')];
  try {
    for (const f of fs.readdirSync(path.join(root, '.kiro', 'hooks'))) {
      if (/\.(json|hook)$/i.test(f)) out.push(path.join(root, '.kiro', 'hooks', f));
    }
  } catch { /* no hooks folder */ }
  out.push(...agentFiles(path.join(root, '.kiro', 'agents')));
  return out.filter(exists);
}

/** Repoints every path into an old install in `files`; returns the files changed, absolute. */
function repoint(files, doppelDir) {
  const target = `${doppelDir.replace(/\\/g, '/').replace(/\/+$/, '')}/`;
  const changed = [];
  for (const file of files) {
    const before = read(file);
    if (!before) continue;
    const after = before.replace(VERSIONED, () => target);
    if (after !== before) {
      fs.writeFileSync(file, after, 'utf8');
      changed.push(file);
    }
  }
  return changed;
}

/**
 * A project's hooks and settings run Doppelgeist's scripts through the launcher setup puts in the
 * project (bin/project-launcher.mjs): an install path names the person's home folder, with their
 * login in it, and Kiro copied it into the spec tasks it wrote. A setup from before that names the
 * install folder; this moves it onto the launcher. Three forms: inside a JSON string, quoted
 * (`node \"…/bin/cli-hook.mjs\" stop`); an element of mcp.json's args; bare, in a command or a prompt.
 */
const RUN_REL = '.kiro/doppel/run.mjs';
const INSTALLED = String.raw`[^"'\s\\]*doppel\.doppel-[0-9][0-9A-Za-z.\-+]*[\\/]+doppel[\\/]+`;
const SCRIPT = String.raw`((?:mcp|bin)/[\w.-]+\.mjs)`;
function toLauncher(text) {
  return text
    .replace(new RegExp(String.raw`\\"${INSTALLED}${SCRIPT}\\"`, 'g'), `${RUN_REL} $1`)
    .replace(new RegExp(`"${INSTALLED}${SCRIPT}"`, 'g'), `"${RUN_REL}", "$1"`)
    .replace(new RegExp(`${INSTALLED}${SCRIPT}`, 'g'), `${RUN_REL} $1`);
}

/** Where Doppelgeist is, as the launcher's where.json says it: under the home folder, from `~`. */
function saidDir(doppelDir, home = require('os').homedir()) {
  const inHome = path.relative(home, doppelDir);
  return (inHome && !inHome.startsWith('..') && !path.isAbsolute(inHome) ? `~/${inHome}` : doppelDir).replace(/\\/g, '/');
}

/** The launcher and its where.json, written where they differ from this version's; returns those written. */
function installLauncher(root, doppelDir, home) {
  // Doppelgeist's own repo runs its own code: its where.json says "." and is committed so. Rewritten to
  // the installed copy each time Kiro opened it, it showed as changed in git with nothing done.
  const ownRepo = fs.existsSync(path.join(root, 'bin', 'project-run.mjs')) && fs.existsSync(path.join(root, 'extension', 'setup.js'));
  const files = [
    [RUN_REL, read(path.join(doppelDir, 'bin', 'project-run.mjs'))],
    ...(ownRepo ? [] : [['.kiro/doppel/where.json', `${JSON.stringify({ dir: saidDir(doppelDir, home) }, null, 2)}\n`]]),
  ];
  const written = [];
  for (const [rel, text] of files) {
    const abs = path.join(root, rel);
    if (!text || read(abs) === text) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text, 'utf8');
    written.push(abs);
  }
  return written;
}

/**
 * Keeps an existing setup working with the extension installed NOW, and returns which files
 * changed: scripts named by an install folder go through the launcher instead, and the launcher
 * is brought up to date; any other path into an old install is repointed. It touches only what
 * names this extension, so a project's own hooks and any other MCP server are left as they were.
 */
function refreshPaths(root, doppelDir, home) {
  const files = setupFiles(root);
  const changed = [];
  for (const file of files) {
    const before = read(file);
    const after = before && toLauncher(before);
    if (after && after !== before) { fs.writeFileSync(file, after, 'utf8'); changed.push(file); }
  }
  if (files.some((f) => read(f).includes(RUN_REL))) changed.push(...installLauncher(root, doppelDir, home));
  for (const f of repoint(files, doppelDir)) if (!changed.includes(f)) changed.push(f);
  return changed.map((f) => path.relative(root, f).replace(/\\/g, '/'));
}

/**
 * The same for the person's own CLI agents in `~/.kiro/agents`, which Doppel's hooks may have
 * been added to. They are used from every project, so an upgrade must reach them too, and only
 * the part of a line naming this extension is touched.
 */
function refreshUserAgents(doppelDir, home = require('os').homedir()) {
  return repoint(agentFiles(path.join(home, '.kiro', 'agents')), doppelDir);
}

module.exports = { isSetUp, refreshPaths, refreshUserAgents, toLauncher, VERSIONED };
