/**
 * Knowing which Kiro CLI a request goes to, before and after "Send to Kiro": the preview names
 * it (and can bring its window forward), the chosen one is the one typed into, and the CLI's
 * own prompt hook confirms it took the request.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { labelOf } from '../bin/cli-bridge.mjs';

let root: string;
let server: { url: string; close: () => Promise<void> } | null = null;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'doppel-cli-'));
  mkdirSync(join(root, 'architecture'));
  mkdirSync(join(root, '.kiro', 'steering'), { recursive: true });
  writeFileSync(join(root, '.kiro', 'steering', 'architecture.md'), '# steering\n');
});
afterEach(async () => { await server?.close(); server = null; rmSync(root, { recursive: true, force: true }); });

const mine = { pid: 46660, label: 'Kiro CLI in Command Prompt, started 16:15 (process 46660)', startedBy: 'person' };
const doppels = { pid: 7596, label: 'Kiro CLI in PowerShell in a terminal in Kiro, started 16:00 by Doppelgeist (process 7596)', startedBy: 'doppel' };
const json = async (url: string, body?: unknown) => (await fetch(url, body === undefined ? undefined
  : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;

describe('naming a Kiro CLI the way a person sees it', () => {
  it('says the window it runs in and when it started', () => {
    expect(labelOf({ pid: 46660, started: '2026-11-20T16:15:48+07:00', startedBy: 'person', shell: 'cmd.exe', host: '' }))
      .toMatch(/^Kiro CLI in Command Prompt, started \d\d:\d\d \(process 46660\)$/);
    expect(labelOf({ pid: 7596, started: '2026-11-20T16:00:51+07:00', startedBy: 'doppel', shell: 'powershell.exe', host: 'Kiro.exe' }))
      .toMatch(/^Kiro CLI in PowerShell in a terminal in Kiro, started \d\d:\d\d by Doppelgeist \(process 7596\)$/);
    expect(labelOf({ pid: 1, started: 'x', startedBy: 'person', shell: 'pwsh.exe', host: 'WindowsTerminal.exe' })).toBe('Kiro CLI in PowerShell in Windows Terminal (process 1)');
  });
});

describe('the review server and the CLIs of this project', () => {
  it('lists them for the preview, and brings the chosen one forward on request', async () => {
    const shown: number[] = [];
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5497, autoOpen: false,
      clis: { find: () => [mine, doppels], show: (pid: number) => { shown.push(pid); return true; } } });
    const list = await json(`${server!.url}api/kiro-clis`);
    expect(list['clis']).toEqual([mine, doppels]);
    expect((await json(`${server!.url}api/kiro-clis/show`, { pid: 7596 }))['ok']).toBe(true);
    expect(shown).toEqual([7596]);
  });

  it('types into the one picked, and says which it was', async () => {
    const typed: Array<number | undefined> = [];
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5498, autoOpen: false,
      toRunningCli: (_r: string, _t: string, pid?: number) => { typed.push(pid); return pid === 7596 ? doppels : mine; } });
    const r = await json(`${server!.url}api/generate`, { ids: ['slot-store'], send: true, cli: 7596 });
    expect(typed).toEqual([7596]);
    expect(r).toMatchObject({ ok: true, where: doppels.label });
  });

  it('passes on what a CLI here says it took, to the open page', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5499, autoOpen: false });
    const ac = new AbortController();
    const reader = (await fetch(`${server!.url}api/events`, { signal: ac.signal })).body!.getReader();
    // The prompt hook, as the Kiro CLI runs it when the typed request is submitted.
    setTimeout(() => spawnSync(process.execPath, ['bin/cli-hook.mjs', 'prompt'],
      { input: JSON.stringify({ cwd: root, prompt: 'Generate code for these approved Doppelgeist blocks: slot-store.' }), encoding: 'utf8' }), 300);
    let seen = '';
    const until = Date.now() + 8000;
    while (!seen.includes('cli-received') && Date.now() < until) {
      const { value, done } = await Promise.race([reader.read(), new Promise<{ value: undefined; done: true }>((r) => setTimeout(() => r({ value: undefined, done: true }), 8000))]);
      if (done) break;
      seen += new TextDecoder().decode(value);
    }
    ac.abort();
    expect(seen).toContain('"type":"cli-received"');
    expect(seen).toContain('Generate code for these approved Doppelgeist blocks');
    expect(JSON.parse(readFileSync(join(root, '.doppel', 'cli-ack.json'), 'utf8')).prompt).toMatch(/^Generate code/);
  }, 20_000);

  it('tells the open page when a CLI here finished a turn, with what Kiro said', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5613, autoOpen: false });
    const ac = new AbortController();
    const reader = (await fetch(`${server!.url}api/events`, { signal: ac.signal })).body!.getReader();
    // The stop hook, as the Kiro CLI runs it when its turn ends: no draft in the project, and still said.
    setTimeout(() => spawnSync(process.execPath, ['bin/cli-hook.mjs', 'stop'],
      { input: JSON.stringify({ cwd: root, assistant_response: 'I wrote no files.' }), encoding: 'utf8' }), 300);
    let seen = '';
    const until = Date.now() + 8000;
    while (!seen.includes('cli-stopped') && Date.now() < until) {
      const { value, done } = await Promise.race([reader.read(), new Promise<{ value: undefined; done: true }>((r) => setTimeout(() => r({ value: undefined, done: true }), 8000))]);
      if (done) break;
      seen += new TextDecoder().decode(value);
    }
    ac.abort();
    expect(seen).toContain('"type":"cli-stopped"');
    expect(seen).toContain('I wrote no files.');
  }, 20_000);
});
