/**
 * Setting a project up, and keeping it working across upgrades.
 *
 * Both of these were found by looking at a real Kiro window, not by a test: a fresh install
 * showed an empty Agent Hooks panel and an empty MCP list, because setup lives in the PROJECT
 * and nothing had put it there. And setup writes absolute paths into the extension's folder,
 * which is named for its version — so the next upgrade would have left every hook pointing at
 * a folder that no longer exists, and a hook that cannot launch does not complain.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain CommonJS module, loaded by the extension host, no types
import { isSetUp, refreshPaths } from '../extension/setup.js';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { runInit } from '../bin/init.mjs';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'doppel-setup-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const put = (rel: string, text: string) => {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const get = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('isSetUp', () => {
  it('says an empty project is not set up', () => {
    const s = isSetUp(root);
    expect(s.ready).toBe(false);
    expect(s).toMatchObject({ mcp: false, steering: false, hooks: false });
  });

  it('says a project init has run on is set up', () => {
    runInit(root, process.cwd());
    const s = isSetUp(root);
    expect(s.ready).toBe(true);
    expect(s.hooks).toBe(true);
  });

  it('does not call a project set up when only half of it is there', () => {
    // Steering without the MCP server means Kiro proposes but nothing checks drift; the
    // reverse means drift is checked but Kiro never proposes first. Neither is "set up".
    put('.kiro/steering/architecture.md', '# x');
    expect(isSetUp(root).ready).toBe(false);
  });

  it('is not fooled by some other MCP server', () => {
    put('.kiro/settings/mcp.json', JSON.stringify({ mcpServers: { other: { command: 'node' } } }));
    put('.kiro/steering/architecture.md', '# x');
    expect(isSetUp(root).ready).toBe(false);
  });
});

describe('refreshPaths', () => {
  const OLD = 'C:/Users/me/.kiro/extensions/doppel.doppel-0.1.2/doppel/';
  const NEW = 'C:/Users/me/.kiro/extensions/doppel.doppel-0.1.5/doppel';

  const seed = () => {
    put('.kiro/settings/mcp.json', JSON.stringify({ mcpServers: {
      'doppel-drift': { command: 'node', args: [`${OLD}mcp/server.mjs`] },
      other: { command: 'node', args: ['C:/tools/other/server.js'] },
    } }, null, 2));
    put('.kiro/hooks/a.json', JSON.stringify({ command: `node ${OLD}mcp/check-drift.mjs --brief` }));
    put('.kiro/hooks/b.kiro.hook', JSON.stringify({ then: { command: `node ${OLD}bin/import-design.mjs` } }));
  };

  it('moves every file that names the old install onto the launcher, which names no home folder', () => {
    // The install folder has the person's login in it, and Kiro copied it into the spec tasks it wrote.
    seed();
    const changed = refreshPaths(root, NEW, 'C:/Users/me');
    expect(changed.sort()).toEqual(['.kiro/doppel/where.json', '.kiro/hooks/a.json', '.kiro/hooks/b.kiro.hook', '.kiro/settings/mcp.json']);
    expect(JSON.parse(get('.kiro/hooks/a.json')).command).toBe('node .kiro/doppel/run.mjs mcp/check-drift.mjs --brief');
    expect(JSON.parse(get('.kiro/hooks/b.kiro.hook')).then.command).toBe('node .kiro/doppel/run.mjs bin/import-design.mjs');
    expect(JSON.parse(get('.kiro/doppel/where.json')).dir).toBe('~/.kiro/extensions/doppel.doppel-0.1.5/doppel');
    for (const f of ['.kiro/hooks/a.json', '.kiro/hooks/b.kiro.hook', '.kiro/settings/mcp.json', '.kiro/doppel/where.json']) expect(get(f)).not.toContain('Users/me');
  });

  it('moves a command quoted inside a JSON string, as the CLI agent writes it', () => {
    put('.kiro/agents/doppel.json', JSON.stringify({ hooks: { stop: [{ command: `node "${OLD}bin/cli-hook.mjs" stop` }] } }));
    refreshPaths(root, NEW, 'C:/Users/me');
    expect(JSON.parse(get('.kiro/agents/doppel.json')).hooks.stop[0].command).toBe('node .kiro/doppel/run.mjs bin/cli-hook.mjs stop');
  });

  it('leaves everything that is not Doppelgeist exactly as it was', () => {
    seed();
    refreshPaths(root, NEW);
    // another MCP server in the same file, and the file still parses
    const mcp = JSON.parse(get('.kiro/settings/mcp.json'));
    expect(mcp.mcpServers.other.args).toEqual(['C:/tools/other/server.js']);
    expect(mcp.mcpServers['doppel-drift'].args).toEqual(['.kiro/doppel/run.mjs', 'mcp/server.mjs']);
  });

  it('changes nothing, and writes nothing, when it is already current', () => {
    seed();
    refreshPaths(root, NEW);
    expect(refreshPaths(root, NEW)).toEqual([]);
  });

  it('does not touch a hook that points somewhere else entirely', () => {
    // e.g. setup run from a checkout, where the path has no version in it
    put('.kiro/hooks/c.json', JSON.stringify({ command: 'node C:/dev/KIRO/mcp/check-drift.mjs' }));
    expect(refreshPaths(root, NEW)).toEqual([]);
    expect(get('.kiro/hooks/c.json')).toContain('C:/dev/KIRO');
  });

  it("copes with backslashes and another editor's extensions folder", () => {
    // Built from the character code so no escaping layer can quietly turn it into a path
    // with no separators in it, which would make this test pass for the wrong reason.
    const BS = String.fromCharCode(92);
    const win = ['C:', 'Users', 'me', '.vscode', 'extensions', 'doppel.doppel-0.0.9', 'doppel', 'mcp', 'server.mjs'].join(BS);
    expect(win).toContain(`${BS}doppel.doppel-0.0.9${BS}doppel${BS}`);
    put('.kiro/hooks/d.json', JSON.stringify({ command: `node ${win}` }));
    expect(refreshPaths(root, NEW)).toEqual(['.kiro/hooks/d.json']);
    const fixed = JSON.parse(get('.kiro/hooks/d.json')).command as string;
    expect(fixed).toContain(`${NEW}/`);
    expect(fixed).not.toContain('0.0.9');
  });

  it('is harmless in a project with no setup at all', () => {
    expect(refreshPaths(root, NEW)).toEqual([]);
  });
});
