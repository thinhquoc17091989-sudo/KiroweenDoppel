/**
 * Doppelgeist in the Kiro CLI.
 *
 * Measured on Kiro CLI 3.5.0: hooks in `.kiro/hooks/` never ran in the CLI, on either engine;
 * hooks in an agent file ran every time. So the CLI gets Doppelgeist through an agent: the `doppel`
 * agent setup writes, or Doppelgeist's hooks added to an agent someone already uses. The ways that
 * goes wrong are silent — a hook pointing at a script that is not there never fires, and a merge
 * that rewrites someone's agent loses their setup — so those are what these pin down.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { runInit, setupStatus } from '../bin/init.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { AGENT_REL, doppelAgent, hasDoppelHooks, mergeDoppelHooks } from '../bin/cli-agent.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { actionsFor, classify, projectRootFrom } from '../bin/cli-hook.mjs';
// @ts-expect-error - plain CommonJS module, loaded by the extension host, no types
import { refreshPaths, refreshUserAgents } from '../extension/setup.js';

const PACKAGE_DIR = process.cwd();
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'doppel-cli-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const put = (rel: string, text: string) => {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const json = (rel: string) => JSON.parse(readFileSync(join(root, rel), 'utf8'));
/** The script a hook command runs, as a path. */
const scriptOf = (command: string) => /node "([^"]+)"/.exec(command)?.[1] ?? '';

describe('the doppel agent setup writes', () => {
  it('carries the drift check before each prompt and the review after each write', () => {
    runInit(root, PACKAGE_DIR);
    const agent = json(AGENT_REL);
    expect(agent.name).toBe('doppel');
    expect(agent.hooks.userPromptSubmit[0].command).toMatch(/cli-hook\.mjs prompt$/);
    expect(agent.hooks.postToolUse[0].command).toMatch(/cli-hook\.mjs after-tool$/);
    expect(agent.hooks.postToolUse[0].matcher).toBe('*');
  });

  it('runs a script that exists, through the launcher in the project, naming no install folder', () => {
    // The CLI reads this agent from the .kiro folder of the folder it starts in, the project's: the
    // launcher is beside it. An install folder would put the person's login in the repository.
    runInit(root, PACKAGE_DIR);
    const command: string = json(AGENT_REL).hooks.userPromptSubmit[0].command;
    expect(command).toBe('node .kiro/doppel/run.mjs bin/cli-hook.mjs prompt');
    expect(existsSync(join(root, '.kiro/doppel/run.mjs'))).toBe(true);
    expect(existsSync(join(PACKAGE_DIR, 'bin/cli-hook.mjs'))).toBe(true);
  });

  it('keeps naming the install folder in the person\'s own agents, which serve every project', () => {
    expect(scriptOf(doppelAgent(PACKAGE_DIR).hooks.userPromptSubmit[0].command)).toMatch(/^([A-Za-z]:)?\/.*cli-hook\.mjs$/);
  });

  it('loads what the default agent loads, so choosing it costs nothing', () => {
    const agent = doppelAgent(PACKAGE_DIR);
    expect(agent.tools).toEqual(['*']);
    expect(agent.includeMcpJson).toBe(true);
    expect(agent.resources).toContain('file://.kiro/steering/**/*.md');
    expect(agent.resources).toContain('file://AGENTS.md');
  });

  it('is never overwritten once there', () => {
    put(AGENT_REL, '{"name":"doppel","description":"mine"}\n');
    runInit(root, PACKAGE_DIR);
    expect(json(AGENT_REL).description).toBe('mine');
  });

  it('counts as out of date in a project set up before it existed', () => {
    runInit(root, PACKAGE_DIR);
    expect(setupStatus(root).outdated).not.toContain('the Kiro CLI agent');
    rmSync(join(root, AGENT_REL));
    expect(setupStatus(root).outdated).toContain('the Kiro CLI agent');
  });
});

describe('adding Doppelgeist’s hooks to an agent someone already uses', () => {
  const theirs = {
    name: 'mine',
    tools: ['fs_read', 'execute_bash'],
    allowedTools: ['fs_read'],
    hooks: {
      userPromptSubmit: [{ command: 'git status --short' }],
      stop: [{ command: 'npm test' }],
    },
  };
  const file = () => join(root, 'mine.json');
  beforeEach(() => writeFileSync(file(), `${JSON.stringify(theirs, null, 2)}\n`));

  it('adds only Doppelgeist’s three hooks, and keeps every hook and field of theirs', () => {
    const r = mergeDoppelHooks(file(), PACKAGE_DIR);
    expect(r).toMatchObject({ ok: true, changed: true });
    const agent = JSON.parse(readFileSync(file(), 'utf8'));
    expect(agent.tools).toEqual(theirs.tools);
    expect(agent.allowedTools).toEqual(theirs.allowedTools);
    // Theirs first, then Doppelgeist's: a draft left unpublished when the turn ends.
    expect(agent.hooks.stop.slice(0, theirs.hooks.stop.length)).toEqual(theirs.hooks.stop);
    expect(agent.hooks.stop.at(-1).command).toMatch(/cli-hook\.mjs" stop$/);
    expect(agent.hooks.userPromptSubmit[0]).toEqual(theirs.hooks.userPromptSubmit[0]);
    expect(agent.hooks.userPromptSubmit[1].command).toMatch(/cli-hook\.mjs" prompt$/);
    expect(agent.hooks.postToolUse).toHaveLength(1);
    expect(hasDoppelHooks(file())).toBe(true);
  });

  it('keeps the original once, and adding again changes nothing', () => {
    mergeDoppelHooks(file(), PACKAGE_DIR);
    const once = readFileSync(file(), 'utf8');
    expect(JSON.parse(readFileSync(`${file()}.doppel-bak`, 'utf8'))).toEqual(theirs);
    expect(mergeDoppelHooks(file(), PACKAGE_DIR)).toMatchObject({ ok: true, changed: false });
    expect(readFileSync(file(), 'utf8')).toBe(once);
  });

  it('takes them out again, leaving the agent as it was', () => {
    mergeDoppelHooks(file(), PACKAGE_DIR);
    mergeDoppelHooks(file(), PACKAGE_DIR, { remove: true });
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual(theirs);
    expect(hasDoppelHooks(file())).toBe(false);
  });

  it('replaces an older version’s hooks instead of adding a second set', () => {
    mergeDoppelHooks(file(), '/old/doppel.doppel-0.1.2/doppel');
    mergeDoppelHooks(file(), PACKAGE_DIR);
    const agent = JSON.parse(readFileSync(file(), 'utf8'));
    expect(agent.hooks.postToolUse).toHaveLength(1);
    expect(agent.hooks.postToolUse[0].command).not.toContain('0.1.2');
  });

  it('leaves a file it cannot parse exactly as it was', () => {
    writeFileSync(file(), '{ "name": "mine", }');
    const r = mergeDoppelHooks(file(), PACKAGE_DIR);
    expect(r.ok).toBe(false);
    expect(readFileSync(file(), 'utf8')).toBe('{ "name": "mine", }');
  });
});

describe('what a written file means after a tool runs', () => {
  it('knows a proposal and a spec design, and nothing else', () => {
    expect(classify('proposals.md')).toBe('proposal');
    expect(classify('doppel/proposals.md')).toBe('proposal');
    expect(classify('.kiro/specs/shop/design.md')).toBe('design');
    expect(classify('.kiro\\specs\\shop\\design.md')).toBe('design');
    expect(classify('architecture/proposals.md')).toBe(null);
    expect(classify('src/proposals.md')).toBe(null);
    expect(classify('README.md')).toBe(null);
  });

  it('reads the path as both CLI engines give it: relative, and absolute', () => {
    put('.kiro/steering/architecture.md', '# Approved architecture\n');
    // As the v2 engine reported it.
    const v2 = actionsFor({ cwd: root, tool_name: 'write', tool_input: { command: 'insert', path: 'proposals.md' } });
    expect(v2.actions).toEqual([{ kind: 'proposal', file: join(root, 'proposals.md') }]);
    // As the v3 engine reported it.
    const v3 = actionsFor({ cwd: root, tool_name: 'fs_write', tool_input: { path: join(root, '.kiro', 'specs', 'shop', 'design.md') } });
    expect(v3.actions).toEqual([{ kind: 'design', file: join(root, '.kiro', 'specs', 'shop', 'design.md') }]);
  });

  it('finds the project when the CLI was started in a subfolder', () => {
    put('.kiro/steering/architecture.md', '# Approved architecture\n');
    mkdirSync(join(root, 'src', 'deep'), { recursive: true });
    expect(projectRootFrom(join(root, 'src', 'deep'))).toBe(root);
    const a = actionsFor({ cwd: join(root, 'src'), tool_input: { path: '../proposals.md' } });
    expect(a.root).toBe(root);
    expect(a.actions[0]?.kind).toBe('proposal');
  });

  it('does nothing for any other write, or an event it cannot read', () => {
    put('.kiro/steering/architecture.md', '# Approved architecture\n');
    expect(actionsFor({ cwd: root, tool_input: { path: 'src/app.ts' } }).actions).toEqual([]);
    expect(actionsFor({ cwd: root }).actions).toEqual([]);
    expect(actionsFor(null as unknown as object, root).actions).toEqual([]);
  });
});

describe('keeping the CLI hooks working across upgrades', () => {
  const old = 'c:/Users/me/.kiro/extensions/doppel.doppel-0.1.2/doppel/';
  const now = 'c:/Users/me/.kiro/extensions/doppel.doppel-0.1.22/doppel';

  it('moves the project’s agents onto the launcher, which names no install folder', () => {
    put('.kiro/agents/doppel.json', JSON.stringify({ hooks: { postToolUse: [{ command: `node "${old}bin/cli-hook.mjs" after-tool` }] } }));
    expect(refreshPaths(root, now)).toContain('.kiro/agents/doppel.json');
    expect(json('.kiro/agents/doppel.json').hooks.postToolUse[0].command).toBe('node .kiro/doppel/run.mjs bin/cli-hook.mjs after-tool');
  });

  it('repoints the person’s own agents, and touches nothing else in them', () => {
    const home = root;
    const mine = { hooks: { stop: [{ command: 'npm test' }], postToolUse: [{ command: `node "${old}bin/cli-hook.mjs" after-tool` }] } };
    put('.kiro/agents/mine.json', JSON.stringify(mine));
    expect(refreshUserAgents(now, home)).toHaveLength(1);
    const after = json('.kiro/agents/mine.json');
    expect(after.hooks.stop).toEqual(mine.hooks.stop);
    expect(after.hooks.postToolUse[0].command).toBe(`node "${now}/bin/cli-hook.mjs" after-tool`);
  });
});

describe('the steering covers what no hook can', () => {
  it('asks for a drift check once per prompt, never on a project with nothing to check, and says a proposal is waiting', () => {
    // Called before every task of a run, and on an empty project, it was a round trip of its own each time.
    runInit(root, PACKAGE_DIR);
    const steering = readFileSync(join(root, '.kiro/steering/architecture.md'), 'utf8');
    expect(steering).toMatch(/Call the `check_drift` tool yourself only when there is no\s+such report for this prompt/);
    expect(steering).toMatch(/not before each task of a run/);
    expect(steering).toMatch(/With no `architecture\/\*\.md` yet there is nothing to\s+check: do not call it/);
    expect(steering).toMatch(/Write a file longer than about 150 lines in parts/);
    expect(steering).toMatch(/End your reply by saying the proposal is waiting for review/);
  });
});
