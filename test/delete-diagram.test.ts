/**
 * Deleting an inner diagram from the Files tree: the file goes (with its draft and arrangement),
 * and the block that opened into it stops saying "open ▸". And a request held back by a Kiro CLI
 * that is not ready is reported, not claimed as sent.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { clearDetail } from '../src/core/review.ts';
import type { Model } from '../src/core/model.ts';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';

const model = (details: Array<string | undefined>): Model => ({
  elements: details.map((detail, i) => ({ id: `b${i}`, kind: 'component', name: `B${i}`, alias: `B${i}`, req: [], desc: '', status: 'approved', ...(detail ? { detail } : {}) })),
  links: [],
} as unknown as Model);

describe('taking the link out of a block whose inner diagram is gone', () => {
  it('clears only the blocks that opened into that diagram, and leaves them approved', () => {
    const m = clearDetail(model(['x/inner', 'x/other', undefined]), 'x/inner');
    expect(m.elements.map((e) => e.detail)).toEqual([undefined, 'x/other', undefined]);
    expect(m.elements.every((e) => e.status === 'approved')).toBe(true);
  });
  it('is the same model when nothing opened into it', () => {
    const m = model(['x/other']);
    expect(clearDetail(m, 'x/inner')).toBe(m);
  });
});

describe('the project server', () => {
  let root: string;
  let server: { url: string; close: () => Promise<void> } | null = null;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'doppel-del-')); mkdirSync(join(root, 'architecture', 'app'), { recursive: true }); });
  afterEach(async () => { await server?.close(); server = null; rmSync(root, { recursive: true, force: true }); });
  const post = async (path: string, body: unknown) => (await fetch(`${server!.url}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).json() as Promise<Record<string, unknown>>;

  it('deletes a diagram with its draft and arrangement, and nothing outside architecture/', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5611, autoOpen: false });
    mkdirSync(join(root, 'drafts', 'app'), { recursive: true });
    mkdirSync(join(root, '.doppel', 'layout', 'architecture', 'app'), { recursive: true });
    const file = join(root, 'architecture', 'app', 'inner.md');
    writeFileSync(file, '# inner\n');
    writeFileSync(join(root, 'drafts', 'app', 'inner.md'), '# inner\n');
    writeFileSync(join(root, '.doppel', 'layout', 'architecture', 'app', 'inner.json'), '{}');
    writeFileSync(join(root, 'README.md'), 'keep');

    expect((await post('api/diagram/delete', { path: '../README.md' }))['ok']).toBe(false);
    expect(existsSync(join(root, 'README.md'))).toBe(true);
    expect((await post('api/diagram/delete', { path: 'architecture/app/inner.md' }))['ok']).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(join(root, 'drafts', 'app', 'inner.md'))).toBe(false);
    expect(existsSync(join(root, '.doppel', 'layout', 'architecture', 'app', 'inner.json'))).toBe(false);
    expect((await post('api/diagram/delete', { path: 'architecture/app/inner.md' }))['ok']).toBe(false);
  });

  it('deletes a diagram that is only a draft, says what is there first, and refuses what is nowhere', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5616, autoOpen: false });
    mkdirSync(join(root, 'drafts'), { recursive: true });
    writeFileSync(join(root, 'drafts', 'new-one.md'), '# new one\n');
    // A look first: no file under architecture/, a draft beside it.
    expect(await post('api/diagram/delete', { path: 'architecture/new-one.md', dry: true })).toMatchObject({ ok: true, file: false, draft: true });
    expect(existsSync(join(root, 'drafts', 'new-one.md'))).toBe(true);
    expect(await post('api/diagram/delete', { path: 'architecture/new-one.md' })).toMatchObject({ ok: true, removed: { file: false, draft: true } });
    expect(existsSync(join(root, 'drafts', 'new-one.md'))).toBe(false);
    // Nothing on disk: refused, with words a person can read, unless the page clears a proposal itself.
    const none = await post('api/diagram/delete', { path: 'architecture/new-one.md' });
    expect(none['ok']).toBe(false);
    expect(String(none['error'])).toMatch(/no file or draft/);
    expect(await post('api/diagram/delete', { path: 'architecture/new-one.md', allowMissing: true })).toMatchObject({ ok: true });
  });

  it('says so when the Kiro CLI is not ready, instead of reporting the request as sent', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5612, autoOpen: false,
      toRunningCli: async () => ({ pid: 9, label: 'Kiro CLI in Command Prompt (process 9)', notReady: 'trust' }) });
    const r = await post('api/generate', { ids: ['a'], send: true });
    expect(r['ok']).toBe(false);
    expect(String(r['hint'])).toMatch(/trust this folder/);
  });
});
