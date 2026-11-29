/**
 * Kiro drafts in `.doppel/draft.md` and publishes once (mcp/publish.mjs), so the reviewer sees a
 * finished proposal instead of every version Kiro wrote on the way. These pin what is around
 * that: the page hears "drafting" without reloading, a draft left unpublished when Kiro's turn
 * ends is pointed out, the reviewer can show it, and setup wires all of it in.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { runInit } from '../bin/init.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { checkDiagrams, publishDraft } from '../mcp/publish.mjs';

let root: string;
let server: { url: string; close: () => Promise<void> } | null = null;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'doppel-draft-'));
  mkdirSync(join(root, 'architecture'));
  mkdirSync(join(root, '.kiro', 'steering'), { recursive: true });
  writeFileSync(join(root, '.kiro', 'steering', 'architecture.md'), '# steering\n');
});
afterEach(async () => { await server?.close(); server = null; rmSync(root, { recursive: true, force: true }); });

const DRAFT = () => join(root, '.doppel', 'draft.md');
const SMALL = ['# shop', '', '```mermaid', 'flowchart TD', '  Cart[Cart]', '  Pay[Pay]', '  Cart -->|order| Pay', '```', '',
  '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
  '| Cart | holds items | R1 | proposed |', '| Pay | takes money | R2 | proposed |', ''].join('\n');
const PLATFORM = ['# platform', '', '```mermaid', 'flowchart TB', '  api[API · Python]', '```', '',
  '| Box | Kind | Built with | Holds | Why | Source | Status |', '|---|---|---|---|---|---|---|', '| api | runtime | Python | | | assumed | proposed |', ''].join('\n');
const writeDraft = (text = SMALL) => { mkdirSync(join(root, '.doppel'), { recursive: true }); writeFileSync(DRAFT(), text); };
const hook = (mode: string) => spawnSync(process.execPath, ['bin/cli-hook.mjs', mode], { input: JSON.stringify({ cwd: root }), encoding: 'utf8' });
const state = async () => (await (await fetch(`${server!.url}api/state`)).json()) as { draft: { exists: boolean; waiting: boolean } };

describe('publishing a draft', () => {
  it('leaves the platform out of the size check: it has boxes, not blocks', () => {
    const r = checkDiagrams(root, `${PLATFORM}\n${SMALL}`);
    expect(r.diagrams).toBe(1);
    expect(r.mustSplit).toBe(0);
  });

  it('publishes a draft that is only a platform', () => {
    writeDraft(PLATFORM);
    expect(publishDraft(root)).toMatchObject({ ok: true, file: 'proposals.md' });
  });

  it('keeps Kiro\'s reason for the change, for the version it makes', () => {
    writeDraft(SMALL);
    expect(publishDraft(root, { why: 'Adds a cache in front of the store.' })).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(join(root, '.doppel', 'change-note.json'), 'utf8'))).toMatchObject({ why: 'Adds a cache in front of the store.' });
  });

  it('refuses a draft with no diagram in it', () => {
    writeDraft('# notes\n\nstill thinking\n');
    expect(publishDraft(root)).toMatchObject({ ok: false, error: expect.stringMatching(/no diagram/) });
  });

  it('is held back by its own diagrams only, not by an approved one already over the limits', () => {
    // A diagram of 14 blocks, past the 12 any diagram may hold, approved as it was; then an update to another, small.
    const ids = Array.from({ length: 14 }, (_, i) => `B${i}`);
    const big = ['# shop', '', '```mermaid', 'flowchart TD', ...ids.map((id) => `  ${id}[${id}]`), ...ids.slice(1).map((id, i) => `  ${ids[i]} --> ${id}`), '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', ...ids.map((id) => `| ${id} | does ${id} | R1 | approved |`), ''].join('\n');
    writeFileSync(join(root, 'architecture', 'shop.md'), big);
    const update = SMALL.replace('# shop', '# billing');
    const r = checkDiagrams(root, update);
    expect(r.mustSplit).toBe(0);
    expect(r.approvedTooBig).toBe(1);
    expect(r.lines.join('\n')).toMatch(/does not hold this one back/);
    writeDraft(update);
    expect(publishDraft(root)).toMatchObject({ ok: true });
    // A proposal for that overview itself is judged, and held back; with none, the approved design is.
    expect(checkDiagrams(root, big).mustSplit).toBe(1);
    expect(checkDiagrams(root, '').mustSplit).toBe(1);
  });

  it('publishes into the proposals file the project already uses', () => {
    mkdirSync(join(root, 'doppel'));
    writeFileSync(join(root, 'doppel', 'proposals.md'), '# old\n');
    writeDraft();
    expect(publishDraft(root)).toMatchObject({ ok: true, file: 'doppel/proposals.md' });
    expect(readFileSync(join(root, 'doppel', 'proposals.md'), 'utf8')).toBe(SMALL);
  });
});

describe('when Kiro stops', () => {
  it('marks the moment only when a draft is left', () => {
    hook('stop');
    expect(existsSync(join(root, '.doppel', 'agent-stopped'))).toBe(false);
    writeDraft();
    hook('stop');
    expect(existsSync(join(root, '.doppel', 'agent-stopped'))).toBe(true);
  });
});

describe('the review server and a draft', () => {
  it('says whether Kiro is drafting, or stopped without publishing', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5490, autoOpen: false });
    expect((await state()).draft).toEqual({ exists: false, waiting: false });
    writeDraft();
    expect((await state()).draft).toEqual({ exists: true, waiting: false });
    // The turn ended after the draft's last change.
    writeFileSync(join(root, '.doppel', 'agent-stopped'), 'x');
    const later = new Date(Date.now() + 2000);
    utimesSync(join(root, '.doppel', 'agent-stopped'), later, later);
    expect((await state()).draft).toEqual({ exists: true, waiting: true });
  });

  it('lets the reviewer show a draft, and anyway only when they say so', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5492, autoOpen: false });
    const publish = async (force: boolean) => (await fetch(`${server!.url}api/publish-draft`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force }),
    })).json() as Promise<{ ok: boolean; report?: string[] }>;
    writeDraft(readFileSync('samples/kiro-trials/learning.md', 'utf8'));
    const refused = await publish(false);
    expect(refused.ok).toBe(false);
    expect(refused.report?.some((l) => l.startsWith('SPLIT'))).toBe(true);
    expect((await publish(true)).ok).toBe(true);
    expect(existsSync(DRAFT())).toBe(false);
    expect(readFileSync(join(root, 'proposals.md'), 'utf8')).toContain('learning');
  });

  it('tells an open page that Kiro is drafting, without a reload', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5494, autoOpen: false });
    const ac = new AbortController();
    const res = await fetch(`${server!.url}api/events`, { signal: ac.signal });
    const reader = res.body!.getReader();
    setTimeout(writeDraft, 200);
    let seen = '';
    const until = Date.now() + 5000;
    while (!seen.includes('"type":"draft"') && Date.now() < until) {
      const { value, done } = await Promise.race([reader.read(), new Promise<{ value: undefined; done: true }>((r) => setTimeout(() => r({ value: undefined, done: true }), 5000))]);
      if (done) break;
      seen += new TextDecoder().decode(value);
    }
    ac.abort();
    expect(seen).toContain('"type":"draft"');
    expect(seen).toContain('"exists":true');
    expect(seen).not.toContain('proposals-changed');
  });
});

describe('setup', () => {
  it('tells Kiro to draft and publish, lets it publish unasked, and hooks the end of a turn', () => {
    rmSync(join(root, '.kiro'), { recursive: true }); // a steering file of someone else's is never replaced
    runInit(root, process.cwd());
    const steering = readFileSync(join(root, '.kiro', 'steering', 'architecture.md'), 'utf8');
    expect(steering).toMatch(/\.doppel\/draft\.md/);
    expect(steering).toMatch(/publish_proposal/);
    const mcp = JSON.parse(readFileSync(join(root, '.kiro', 'settings', 'mcp.json'), 'utf8'));
    expect(mcp.mcpServers['doppel-drift'].autoApprove).toContain('publish_proposal');
    const ide = JSON.parse(readFileSync(join(root, '.kiro', 'hooks', 'draft-on-stop.kiro.hook'), 'utf8'));
    expect(ide.when.type).toBe('agentStop');
    expect(ide.then.command).toMatch(/cli-hook\.mjs stop$/);
    const agent = JSON.parse(readFileSync(join(root, '.kiro', 'agents', 'doppel.json'), 'utf8'));
    expect(agent.hooks.stop[0].command).toMatch(/cli-hook\.mjs" stop$/);
  });
});

describe('what the major-change run taught', () => {
  it('keeps the first diagram of a draft that starts with a byte-order mark', () => {
    writeDraft(`﻿${SMALL}`);
    expect(publishDraft(root)).toMatchObject({ ok: true });
    expect(readFileSync(join(root, 'proposals.md'), 'utf8').startsWith('# shop')).toBe(true);
  });

  it('keeps the other proposals waiting for review when one diagram is published', () => {
    const other = SMALL.replace('# shop', '# shop/payments').replace(/Cart/g, 'Card').replace(/Pay\b/g, 'Bank');
    writeFileSync(join(root, 'proposals.md'), `${SMALL}\n${other}`);
    writeDraft(SMALL.replace('holds items', 'holds items and coupons'));
    expect(publishDraft(root)).toMatchObject({ ok: true });
    const now = readFileSync(join(root, 'proposals.md'), 'utf8');
    expect(now).toContain('holds items and coupons');
    expect(now).toContain('# shop/payments');
  });
});
