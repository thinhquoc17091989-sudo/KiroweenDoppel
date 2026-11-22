/**
 * Every version of a proposed diagram is kept (dev/history.mjs), so a reviewer can step back
 * and forth between them and make an earlier one the proposal again.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { noteRequest, noteWhy, readHistory, recordVersions, replaceProposal } from '../dev/history.mjs';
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

  it('records the whole diagram a delta proposal makes, so a version stands on its own', () => {
    writeFileSync(join(root, 'architecture', 'shop.md'), diagram('shop', ['Cart', 'Stock']).replace(/\| proposed \|/g, '| approved |'));
    recordVersions(root, diagram('shop', ['Pay']));
    const text = readHistory(root)['shop'][0].text;
    expect(text).toMatch(/Cart\[Cart\]/);
    expect(text).toMatch(/Stock\[Stock\]/);
    expect(text).toMatch(/\| Pay \| does Pay \| R1 \| proposed \|/);
    expect(text).toMatch(/\| Cart \| does Cart \| R1 \| approved \|/);
  });

  it('keeps what was asked and Kiro\'s reason with the version they led to, once', async () => {
    noteRequest(root, 'Add subscriptions for monthly parkers');
    noteWhy(root, 'Adds a subscription registry and monthly invoicing (R7-R9).');
    await new Promise((r) => setTimeout(r, 5)); // the version comes after them
    recordVersions(root, diagram('shop', ['Cart']));
    await new Promise((r) => setTimeout(r, 5));
    recordVersions(root, diagram('shop', ['Cart', 'Pay']));
    const [first, second] = readHistory(root)['shop'];
    expect(first).toMatchObject({ request: 'Add subscriptions for monthly parkers', why: 'Adds a subscription registry and monthly invoicing (R7-R9).' });
    expect(second.request).toBeUndefined();
    expect(second.why).toBeUndefined();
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

  it('makes an earlier version the architecture again, without adding a version', async () => {
    writeFileSync(join(root, 'proposals.md'), diagram('shop', ['Cart']));
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5496, autoOpen: false });
    writeFileSync(join(root, 'proposals.md'), diagram('shop', ['Cart', 'Pay']));
    await new Promise((r) => setTimeout(r, 900)); // the watcher settles, then records
    type State = { history: Record<string, Array<{ at: string; text: string }>>; historyCurrent: Record<string, string> };
    const state = async () => (await (await fetch(`${server!.url}api/state`)).json()) as State;
    const before = await state();
    expect(before.history['shop']).toHaveLength(2);
    const first = before.history['shop']![0]!;
    const r = await (await fetch(`${server!.url}api/history/restore`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'shop', at: first.at }),
    })).json() as { ok: boolean; path: string };
    expect(r).toMatchObject({ ok: true, path: 'architecture/shop.md' });
    const approved = readFileSync(join(root, 'architecture', 'shop.md'), 'utf8');
    expect(approved).toContain('Cart');
    expect(approved).not.toContain('Pay[Pay]');
    expect(approved).toContain('| approved |');
    // The proposal still waiting for that diagram is set aside; the history is not added to.
    expect(readFileSync(join(root, 'proposals.md'), 'utf8')).not.toContain('Pay[Pay]');
    await new Promise((r) => setTimeout(r, 900));
    const after = await state();
    expect(after.history['shop']).toHaveLength(2);
    expect(after.historyCurrent['shop']).toBe(first.at);
    // A new proposal moves on from it: the newest is in effect again.
    writeFileSync(join(root, 'proposals.md'), diagram('shop', ['Cart', 'Ship']));
    await new Promise((r) => setTimeout(r, 900));
    const moved = await state();
    expect(moved.history['shop']).toHaveLength(3);
    expect(moved.historyCurrent['shop']).toBeUndefined();
  });
});
