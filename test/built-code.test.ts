/**
 * A diagram designed first (Ghost mode, a spec) names no Code. Once Generate has built it, its blocks'
 * code is what trace.json recorded, and the code as first built is its snapshot: later changes drift.
 * Found on a tool-lending app drawn in Ghost mode: after Generate, no code map and no drift at all.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';

let root: string;
let server: { url: string; close: () => Promise<void> } | null = null;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'doppel-built-')); });
afterEach(async () => { await server?.close(); server = null; rmSync(root, { recursive: true, force: true }); });

const write = (rel: string, text: string) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };

describe('a diagram designed first, then built', () => {
  it('takes its blocks\' code from the trace, and the code as first built as its snapshot', async () => {
    write('architecture/shop.md', ['# shop', '', '```mermaid', 'flowchart TD', '  Api[Api]', '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| Api | takes orders | R1 | approved |', ''].join('\n'));
    write('src/api.ts', 'export const api = 1;\n');
    write('test/api.test.ts', 'import "../src/api";\n');
    write('trace.json', JSON.stringify({ api: { id: 'api', req: ['R1'], codePath: 'src/api.ts', testPath: 'test/api.test.ts', files: ['src/api.ts', 'test/api.test.ts'], hash: 'x' } }));
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5498, autoOpen: false });
    type Map = { traced: Record<string, string[]>; baselines: Record<string, { files: Record<string, string> }> };
    const map = async () => (await (await fetch(`${server!.url}api/codemap`)).json()) as Map;
    const first = await map();
    expect(first.traced['api']).toEqual(['src/api.ts', 'test/api.test.ts']);
    expect(Object.keys(first.baselines['shop']?.files ?? {}).sort()).toEqual(['src/api.ts', 'test/api.test.ts']);
    // Taken once: a change after it is drift, not a new snapshot.
    const was = first.baselines['shop']!.files['src/api.ts'];
    write('src/api.ts', 'export const api = 2;\n');
    const again = await map();
    expect(again.baselines['shop']!.files['src/api.ts']).toBe(was);
  });
});

describe('code Kiro writes for an approved design, running the spec\'s tasks in the IDE', () => {
  it('is the block\'s build once Kiro records it, not drift; a change after that is drift', async () => {
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { recordBaseline } = await import('../mcp/codemap.mjs');
    const { parse } = await import('../src/core/mermaid');
    const { hashElement } = await import('../src/core/trace');
    const doc = ['# shop', '', '```mermaid', 'flowchart TD', '  Api[Api]', '```', '',
      '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|', '| Api | takes orders | R1 | approved | src/api.ts |', ''].join('\n');
    write('architecture/shop.md', doc);
    const api = parse(doc).elements[0]!;
    // Approved before there was any code: the snapshot has none.
    recordBaseline(root, 'shop', ['src/api.ts'], undefined, { api: hashElement(api) });
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5499, autoOpen: false });
    type Map = { baselines: Record<string, { files: Record<string, string> }> };
    const map = async () => (await (await fetch(`${server!.url}api/codemap`)).json()) as Map;
    // The task writes the code; Kiro has not recorded it yet: nothing taken.
    write('src/api.ts', 'export const api = 1;\n');
    expect(Object.keys((await map()).baselines['shop']!.files)).toEqual([]);
    // Kiro records the block for the design as approved: its code is the version's code.
    write('trace.json', JSON.stringify({ api: { id: 'api', req: ['R1'], codePath: 'src/api.ts', testPath: 'test/api.test.ts', files: ['src/api.ts'], hash: hashElement(api) } }));
    const built = (await map()).baselines['shop']!.files;
    expect(Object.keys(built)).toEqual(['src/api.ts']);
    // A change after that is not taken in silently: it is drift.
    write('src/api.ts', 'export const api = 2;\n');
    expect((await map()).baselines['shop']!.files['src/api.ts']).toBe(built['src/api.ts']);
  });

  it('takes what later tasks add to a block until the build is committed; after that, a change is drift', async () => {
    // Found on the Midnight Manor run: the backend was recorded with four files, then seven.
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { recordApproved } = await import('../dev/history.mjs');
    const { execFileSync } = await import('node:child_process');
    const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
    git('init', '-q'); git('config', 'user.name', 'Thinh Lam'); git('config', 'user.email', 'thinh@example.com');
    const doc = ['# shop', '', '```mermaid', 'flowchart TD', '  Api[Api]', '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| Api | takes orders | R1 | approved |', ''].join('\n');
    write('architecture/shop.md', doc);
    git('add', '-A'); git('commit', '-q', '-m', 'Design');
    recordApproved(root, 'shop.md', doc);
    const { parse } = await import('../src/core/mermaid');
    const { hashElement } = await import('../src/core/trace');
    const hash = hashElement(parse(doc).elements[0]!);
    const record = (files: string[]) => write('trace.json', JSON.stringify({ api: { id: 'api', req: ['R1'], codePath: files[0], testPath: '', files, hash } }));
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5496, autoOpen: false });
    type Map = { baselines: Record<string, { files: Record<string, string> }>; building: string[] };
    const map = async () => (await (await fetch(`${server!.url}api/codemap`)).json()) as Map;
    // The first task: its files, recorded, taken while the review is open.
    write('src/api.ts', 'export const api = 1;\n');
    record(['src/api.ts']);
    expect(Object.keys((await map()).baselines['shop']!.files)).toEqual(['src/api.ts']);
    // A later task adds a file and changes the first, and records the block again: still the build.
    write('src/orders.ts', 'export const orders = [];\n');
    write('src/api.ts', 'export const api = 2;\n');
    record(['src/api.ts', 'src/orders.ts']);
    const later = await map();
    expect(later.building).toEqual(['api']);
    expect(Object.keys(later.baselines['shop']!.files).sort()).toEqual(['src/api.ts', 'src/orders.ts']);
    // Committed: the build is over.
    git('add', '-A'); git('commit', '-q', '-m', 'Build the shop');
    expect((await map()).building).toEqual([]);
    // A change after that is drift, even recorded again.
    const built = (await map()).baselines['shop']!.files['src/api.ts'];
    write('src/api.ts', 'export const api = 3;\n');
    record(['src/api.ts', 'src/orders.ts']);
    expect((await map()).baselines['shop']!.files['src/api.ts']).toBe(built);
  });

  it('in a new repository with no commit yet, whatever took the first snapshot, the first commit ends the build', async () => {
    // The Midnight Manor run: a fresh repo, the review opened mid-build by an older Doppelgeist, which
    // took a snapshot of the first files and noted no build.
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { recordApproved, readHistory } = await import('../dev/history.mjs');
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { recordBaseline } = await import('../mcp/codemap.mjs');
    const { execFileSync } = await import('node:child_process');
    const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
    git('init', '-q'); git('config', 'user.name', 'Thinh Lam'); git('config', 'user.email', 'thinh@example.com');
    const doc = ['# shop', '', '```mermaid', 'flowchart TD', '  Api[Api]', '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| Api | takes orders | R1 | approved |', ''].join('\n');
    write('architecture/shop.md', doc);
    recordApproved(root, 'shop.md', doc);
    const { parse } = await import('../src/core/mermaid');
    const { hashElement } = await import('../src/core/trace');
    const api = { ...parse(doc).elements[0]!, code: ['src/api.ts'] };
    const record = (files: string[]) => write('trace.json', JSON.stringify({ api: { id: 'api', req: ['R1'], codePath: files[0], testPath: '', files, hash: hashElement(parse(doc).elements[0]!) } }));
    write('src/api.ts', 'export const api = 1;\n');
    record(['src/api.ts']);
    recordBaseline(root, 'shop', ['src/api.ts'], undefined, { api: hashElement(api) }, { codeOf: { api: ['src/api.ts'] } });
    // Later tasks add to it and record it again.
    write('src/orders.ts', 'export const orders = [];\n');
    record(['src/api.ts', 'src/orders.ts']);
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5495, autoOpen: false });
    type Map = { baselines: Record<string, { files: Record<string, string> }>; building: string[] };
    const map = async () => (await (await fetch(`${server!.url}api/codemap`)).json()) as Map;
    const during = await map();
    expect(during.building).toEqual(['api']);
    expect(Object.keys(during.baselines['shop']!.files).sort()).toEqual(['src/api.ts', 'src/orders.ts']);
    // The first commit: the version's code, and the build is over.
    await new Promise((r) => setTimeout(r, 1100));
    git('add', '-A'); git('commit', '-q', '-m', 'Build the shop');
    expect((await map()).building).toEqual([]);
    const v = (readHistory(root)['shop'] as Array<{ approved?: unknown; built?: { head: string } }>).filter((x) => x.approved).at(-1);
    expect(v?.built?.head).toBe(git('rev-parse', 'HEAD'));
  });

  it('is the version\'s code once committed, as Generate\'s build is, even when committed before Doppelgeist looks', async () => {
    // Found on the Midnight Manor demo: Compare said v2 was "not built yet" after the spec's tasks built and committed it.
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { recordApproved, readHistory } = await import('../dev/history.mjs');
    const { execFileSync } = await import('node:child_process');
    const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
    git('init', '-q'); git('config', 'user.name', 'Thinh Lam'); git('config', 'user.email', 'thinh@example.com');
    const doc = ['# shop', '', '```mermaid', 'flowchart TD', '  Api[Api]', '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| Api | takes orders | R1 | approved |', ''].join('\n');
    write('architecture/shop.md', doc);
    git('add', '-A'); git('commit', '-q', '-m', 'Design');
    recordApproved(root, 'shop.md', doc);
    // The spec's tasks write and record the code, and it is committed, all before the review is opened.
    const { parse } = await import('../src/core/mermaid');
    const { hashElement } = await import('../src/core/trace');
    write('src/api.ts', 'export const api = 1;\n');
    write('trace.json', JSON.stringify({ api: { id: 'api', req: ['R1'], codePath: 'src/api.ts', testPath: '', files: ['src/api.ts'], hash: hashElement(parse(doc).elements[0]!) } }));
    await new Promise((r) => setTimeout(r, 1100)); // git's dates are in seconds
    git('add', '-A'); git('commit', '-q', '-m', 'Build the shop');
    const build = git('rev-parse', 'HEAD');
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5497, autoOpen: false });
    await fetch(`${server!.url}api/codemap`);
    await fetch(`${server!.url}api/codemap`);
    const v = (readHistory(root)['shop'] as Array<{ approved?: unknown; built?: { head: string } }>).filter((x) => x.approved).at(-1);
    expect(v?.built?.head).toBe(build);
  });
});
