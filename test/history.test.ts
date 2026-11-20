/**
 * Every version of a proposed diagram is kept (dev/history.mjs), so a reviewer can step back
 * and forth between them and make an earlier one the proposal again.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { readHistory, recordVersions, replaceProposal } from '../dev/history.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';

let root: string;
let server: { url: string; close: () => Promise<void> } | null = null;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'doppel-history-')); mkdirSync(join(root, 'architecture')); });
afterEach(async () => { await server?.close(); server = null; rmSync(root, { recursive: true, force: true }); });

const diagram = (title: string, blocks: string[]) => [`# ${title}`, '', '```mermaid', 'flowchart TD',
  ...blocks.map((b) => `  ${b}[${b}]`), '```', '', '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
  ...blocks.map((b) => `| ${b} | does ${b} | R1 | proposed |`), ''].join('\n');

describe('recording versions', () => {
  it('keeps each diagram\'s versions apart, and adds nothing when a diagram did not change', () => {
    recordVersions(root, `${diagram('shop', ['Cart'])}\n${diagram('shop/pay', ['Card'])}`);
    recordVersions(root, `${diagram('shop', ['Cart', 'Pay'])}\n${diagram('shop/pay', ['Card'])}`);
    const h = readHistory(root);
    expect(h['shop']).toHaveLength(2);
    expect(h['shop/pay']).toHaveLength(1);
    expect(h['shop'][1].text).toContain('Pay[Pay]');
  });

  it('keeps the last 20', () => {
    for (let i = 0; i < 25; i++) recordVersions(root, diagram('shop', [`B${i}`]));
    const h = readHistory(root);
    expect(h['shop']).toHaveLength(20);
    expect(h['shop'][19].text).toContain('B24');
  });
});

describe('putting an earlier version back', () => {
  it('replaces only that diagram, keeping the others and the notes above them', () => {
    const file = `Notes from Kiro.\n\n${diagram('shop', ['Cart', 'Pay'])}\n${diagram('shop/pay', ['Card'])}`;
    const out = replaceProposal(file, 'shop', diagram('shop', ['Cart']));
    expect(out.startsWith('Notes from Kiro.')).toBe(true);
    expect(out).not.toContain('Pay[Pay]');
    expect(out).toContain('Card[Card]');
  });

  it('does it through the review server, which records the change as a new version', async () => {
    writeFileSync(join(root, 'proposals.md'), diagram('shop', ['Cart']));
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5496, autoOpen: false });
    writeFileSync(join(root, 'proposals.md'), diagram('shop', ['Cart', 'Pay']));
    await new Promise((r) => setTimeout(r, 900)); // the watcher settles, then records
    const state = await (await fetch(`${server!.url}api/state`)).json() as { history: Record<string, Array<{ at: string; text: string }>> };
    expect(state.history['shop']).toHaveLength(2);
    const first = state.history['shop']![0]!;
    const r = await (await fetch(`${server!.url}api/proposals/restore`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'shop', at: first.at }),
    })).json() as { ok: boolean };
    expect(r.ok).toBe(true);
    expect(readFileSync(join(root, 'proposals.md'), 'utf8')).not.toContain('Pay[Pay]');
  });
});
