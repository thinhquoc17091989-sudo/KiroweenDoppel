/**
 * Doppelgeist: Clean the architecture (bin/clean-architecture.mjs). Deleting architecture/ by hand left
 * drafts, saved arrangements, versions and baselines behind, which a new map then met again.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { cleanArchitecture, whatCleanRemoves } from '../bin/clean-architecture.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { PROPOSALS_SCRATCHPAD } from '../bin/proposals-template.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';

let root: string;
const put = (rel: string, text = 'x') => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'doppel-clean-'));
  put('src/main.rs', 'fn main() {}');
  put('.kiro/steering/architecture.md', 'steering');
  put('.doppel/appearance.json', '{}');
  put('.doppel/pack.json', '{"pack":"generic"}');
  put('architecture/quadflight.md', '# quadflight');
  put('architecture/quadflight/estimation.md', '# estimation');
  put('architecture/quadflight/estimation/loop.seq.md', '# loop');
  put('drafts/quadflight.md', '# draft');
  put('proposals.md', '# quadflight\n\nproposed');
  put('.doppel/layout/architecture/quadflight.json', '{"app":{"x":1,"y":2}}');
  put('.doppel/history/quadflight/1.md', 'v1');
  put('.doppel/baseline.json', '{}');
  put('.doppel/hashes.json', '{}');
  put('trace.json', '{}');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('cleaning the architecture', () => {
  it('counts what it would remove, for the confirmation', () => {
    const what = whatCleanRemoves(root);
    expect(what).toMatchObject({ diagrams: 2, views: 1, drafts: 1, proposals: ['proposals.md'], layouts: 1, versions: 1, empty: false });
    expect(what.records).toEqual(expect.arrayContaining(['.doppel/baseline.json', '.doppel/hashes.json', 'trace.json']));
  });

  it('removes the design and every record of it, and keeps the code, the setup and the look', () => {
    cleanArchitecture(root);
    expect(readdirSync(join(root, 'architecture'))).toEqual([]);
    expect(readdirSync(join(root, 'drafts'))).toEqual([]);
    expect(readdirSync(join(root, '.doppel', 'layout'))).toEqual([]);
    expect(readdirSync(join(root, '.doppel', 'history'))).toEqual([]);
    for (const gone of ['.doppel/baseline.json', '.doppel/hashes.json', 'trace.json']) expect(existsSync(join(root, gone))).toBe(false);
    expect(readFileSync(join(root, 'proposals.md'), 'utf8')).toBe(PROPOSALS_SCRATCHPAD);
    for (const kept of ['src/main.rs', '.kiro/steering/architecture.md', '.doppel/appearance.json', '.doppel/pack.json']) expect(existsSync(join(root, kept))).toBe(true);
    expect(whatCleanRemoves(root).empty).toBe(true);
  });

  it('finds nothing to clean in a project with no design', () => {
    cleanArchitecture(root);
    expect(cleanArchitecture(root)).toEqual({ removed: [], reset: [] });
  });
});

describe('the project server', () => {
  it('cleans only when told so outright, and tells an open page to start over', async () => {
    const server = await startDoppel({ root, packageDir: process.cwd(), port: 5617, autoOpen: false });
    try {
      const ac = new AbortController();
      const reader = (await fetch(`${server.url}api/events`, { signal: ac.signal })).body!.getReader();
      const post = async (body: object) => (await fetch(`${server.url}api/clean`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<{ ok: boolean }>;
      expect((await post({})).ok).toBe(false);
      expect(existsSync(join(root, 'architecture', 'quadflight.md'))).toBe(true);
      expect((await post({ confirm: true })).ok).toBe(true);
      expect(existsSync(join(root, 'architecture', 'quadflight.md'))).toBe(false);
      let seen = '';
      const until = Date.now() + 5000;
      while (!seen.includes('"cleaned"') && Date.now() < until) {
        const { value, done } = await Promise.race([reader.read(), new Promise<{ value: undefined; done: true }>((r) => setTimeout(() => r({ value: undefined, done: true }), 5000))]);
        if (done) break;
        seen += new TextDecoder().decode(value);
      }
      ac.abort();
      expect(seen).toContain('"type":"cleaned"');
    } finally { await server.close(); }
  }, 30_000);
});
