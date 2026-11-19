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

/** The files that hold a path into the extension. Nothing else is read or written. */
function setupFiles(root) {
  const out = [path.join(root, '.kiro', 'settings', 'mcp.json')];
  try {
    for (const f of fs.readdirSync(path.join(root, '.kiro', 'hooks'))) {
      if (/\.(json|hook)$/i.test(f)) out.push(path.join(root, '.kiro', 'hooks', f));
    }
  } catch { /* no hooks folder */ }
  return out.filter(exists);
}

/**
 * Rewrites paths into an old install so they point at `doppelDir`, and returns which files
 * changed. It touches only the part of a path that names this extension, so a project's own
 * hooks and any other MCP server in the same file are left exactly as they were.
 */
function refreshPaths(root, doppelDir) {
  const target = `${doppelDir.replace(/\\/g, '/').replace(/\/+$/, '')}/`;
  const changed = [];
  for (const file of setupFiles(root)) {
    const before = read(file);
    if (!before) continue;
    const after = before.replace(VERSIONED, () => target);
    if (after !== before) {
      fs.writeFileSync(file, after, 'utf8');
      changed.push(path.relative(root, file).replace(/\\/g, '/'));
    }
  }
  return changed;
}

module.exports = { isSetUp, refreshPaths, VERSIONED };
