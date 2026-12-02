/**
 * A request is typed into a Kiro CLI only once it can take one (bin/cli-bridge.mjs): a CLI still
 * starting, or asking whether to trust the folder, would lose it.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { cliState, notReadyHint, sendToRunningCli } from '../bin/cli-bridge.mjs';

const TRUST = ['', ' Do you trust the files in this folder?', '', ' > Yes, I trust this folder', '   No, exit', ''].join('\n');
const OPTIONS = ['', ' Trust', ' Don\'t trust', ''].join('\n');
const PROMPT = ['', ' Kiro CLI', '', ' ask a question or describe a task', ' > ', ' /help for commands  ctrl+c to quit', ''].join('\n');

describe('whether a Kiro CLI can take a request', () => {
  it('waits for a trust question, in either shape', () => {
    expect(cliState(TRUST)).toEqual({ waiting: 'trust' });
    expect(cliState(OPTIONS)).toEqual({ waiting: 'trust' });
  });
  it('is ready at its prompt, even when the screen mentions trusting tools', () => {
    expect(cliState(PROMPT)).toEqual({ waiting: false });
    expect(cliState(`${PROMPT}\n /tools trust-all`)).toEqual({ waiting: false });
  });
  it('waits for a CLI that has drawn nothing yet, but only while it is young', () => {
    expect(cliState('\n\n', 2_000)).toEqual({ waiting: 'starting' });
    expect(cliState('\n\n', 120_000)).toEqual({ waiting: false });
  });
  it('waits for a young CLI to show its prompt: its banner and loading lines are not one', () => {
    const loading = ['', ' Kiro CLI', '', ' Loading MCP servers: doppel …', ''].join('\n');
    expect(cliState(loading, 5_000)).toEqual({ waiting: 'starting' });
    expect(cliState(PROMPT, 5_000)).toEqual({ waiting: false });
    expect(cliState(loading, 120_000)).toEqual({ waiting: false });
  });
  it('is ready when the console cannot be read', () => {
    expect(cliState(null)).toEqual({ waiting: false });
  });
});

// As the Kiro CLI shows them (screenshots of 3.7.0 on Windows): at work on a turn, and done with it.
const WORKING_SCREEN = ['• Thought for 1s...', '  There is no Code column here.', '  Thinking... (esc to cancel)', '', 'doppel · auto · 7%     c:\\proj · (master)', '', '> Kiro is working · 28s · Type to steer · Ctrl+S to queue', ''].join('\n');
const DONE_SCREEN = ['  Thinking... (esc to cancel)', '• I wrote no files.', '▸ Credits: turn 0.30 • session 5.31 | Time: 7s', '', 'doppel · auto · 9%     c:\\proj · (master)', '', '> ask a question or describe a task ↵', ''].join('\n');
const APPROVAL_SCREEN = ['▸ 1 step · run Get-ChildItem -Recurse drafts', '  Allow this action? Use t to trust this tool for the session. [y/n/t]:', ''].join('\n');

describe('a Kiro CLI busy with an earlier request', () => {
  it('waits while Kiro works on a turn: what is typed then steers that turn', () => {
    expect(cliState(WORKING_SCREEN)).toEqual({ waiting: 'busy' });
  });
  it('is ready once the turn is done, though the conversation above still says Thinking', () => {
    expect(cliState(DONE_SCREEN)).toEqual({ waiting: false });
  });
  it('waits while a step waits to be approved: the request would answer that question', () => {
    expect(cliState(APPROVAL_SCREEN)).toEqual({ waiting: 'approval' });
  });
  it('says what to do, in words', () => {
    expect(notReadyHint('Kiro CLI in Windows Terminal (process 9)', 'approval')).toMatch(/waiting for you to approve a step.*nothing was typed.*Answer it in its window/);
    expect(notReadyHint(undefined, 'busy')).toMatch(/^The Kiro CLI is still working on an earlier request.*Let it finish/);
  });
});

describe('sending to a running Kiro CLI', () => {
  const cli = { pid: 7, label: 'Kiro CLI in Command Prompt (process 7)', started: new Date(Date.now() - 5000).toISOString() };
  const io = (screens: Array<string | null>, typed: string[], shown: number[], clock = { t: 0 }) => ({
    find: async () => [cli],
    read: async () => screens.length > 1 ? screens.shift() : screens[0],
    type: (pid: number, text: string) => { typed.push(`${pid}:${text}`); return true; },
    show: async (pid: number) => { shown.push(pid); return true; },
    now: () => (clock.t += 1000),
  });

  it('types at once into a CLI at its prompt', async () => {
    const typed: string[] = [], shown: number[] = [];
    const took = await sendToRunningCli('/p', 'draw it', undefined, true, { everyMs: 1, io: io([PROMPT], typed, shown) });
    expect(took.pid).toBe(7);
    expect(typed).toEqual(['7:draw it']);
    expect(shown).toEqual([]);
  });

  it('holds the request while the trust question is up, shows the window once, then types', async () => {
    const typed: string[] = [], shown: number[] = [];
    const took = await sendToRunningCli('/p', 'draw it', undefined, true, { everyMs: 1, io: io([TRUST, TRUST, TRUST, PROMPT], typed, shown) });
    expect(took.pid).toBe(7);
    expect(shown).toEqual([7]);
    expect(typed).toEqual(['7:draw it']);
  });

  it('types nothing when the question is never answered', async () => {
    const typed: string[] = [], shown: number[] = [];
    const r = await sendToRunningCli('/p', 'draw it', undefined, true, { waitMs: 5000, everyMs: 1, io: io([TRUST], typed, shown) });
    expect(r.notReady).toBe('trust');
    expect(typed).toEqual([]);
  });

  it('tries a window just opened again when it takes no keys yet, instead of giving up on it', async () => {
    const typed: string[] = [], shown: number[] = [];
    let refused = 2;
    const base = io([PROMPT], typed, shown);
    const took = await sendToRunningCli('/p', 'draw it', undefined, true, {
      everyMs: 1, io: { ...base, now: () => Date.parse(cli.started) + 5000, type: (pid: number, text: string) => (refused-- > 0 ? false : base.type(pid, text)) },
    });
    expect(took.pid).toBe(7);
    expect(typed).toEqual(['7:draw it']);
  });

  it('finds nothing when no CLI runs', async () => {
    expect(await sendToRunningCli('/p', 'x', undefined, true, { io: { find: async () => [] } })).toBeNull();
  });
});
