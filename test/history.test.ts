/**
 * Every version of a proposed diagram is kept (dev/history.mjs), so a reviewer can step back
 * and forth between them and make an earlier one the proposal again.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { clearUnchanged, noteAsked, noteRequest, noteWhy, outsideEdits, readAsked, readHistory, readUnchanged, recordApproved, recordUnchanged, recordVersions, recordView, recordViews, replaceProposal, unchangedAsk, insideNewAsk, settleCommitted } from '../dev/history.mjs';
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

describe('what a version is (docs/version-rules.html)', () => {
  const approvedText = (title: string, blocks: string[]) => diagram(title, blocks).replace(/\| proposed \|/g, '| approved |');

  it('records one proposal at one moment, every diagram it changed together', () => {
    recordVersions(root, `${diagram('shop', ['Cart'])}\n${diagram('shop/pay', ['Card'])}`);
    const h = readHistory(root);
    expect(h['shop'][0].at).toBe(h['shop/pay'][0].at);
  });

  it('keeps hand edits in the draft they were made on: the version is the text approved', () => {
    recordVersions(root, diagram('shop', ['Cart', 'Pay']));
    recordApproved(root, 'shop.md', approvedText('shop', ['Cart', 'Checkout']), 'Thinh Lam');
    const vs = readHistory(root)['shop'];
    expect(vs).toHaveLength(1);
    expect(vs[0].text).toContain('Checkout[Checkout]');
    expect(vs[0].text).not.toContain('Pay[Pay]');
    expect(vs[0].approved.by).toBe('Thinh Lam');
  });

  it('makes an approved diagram edited by hand the next version, and the same design only signed again', () => {
    recordVersions(root, diagram('shop', ['Cart']));
    recordApproved(root, 'shop.md', approvedText('shop', ['Cart']), 'Thinh Lam');
    recordApproved(root, 'shop.md', approvedText('shop', ['Cart']), 'Thinh Lam');
    expect(readHistory(root)['shop']).toHaveLength(1);
    recordApproved(root, 'shop.md', approvedText('shop', ['Cart', 'Ship']), 'Thinh Lam');
    const vs = readHistory(root)['shop'];
    expect(vs).toHaveLength(2);
    expect(vs[1].approved).toBeTruthy();
    expect(vs[1].text).toContain('Ship[Ship]');
  });

  it('gives a diagram drawn in Doppelgeist, never proposed by Kiro, its first version', () => {
    recordApproved(root, 'shop/stock.md', approvedText('Stock', ['Shelf']), 'Thinh Lam');
    const h = readHistory(root);
    expect(Object.keys(h)).toEqual(['shop/stock']);
    expect(h['shop/stock'][0].approved).toBeTruthy();
  });
});

describe('an approved diagram changed outside Doppelgeist (docs/version-rules.html)', () => {
  const approvedText = (title: string, blocks: string[]) => diagram(title, blocks).replace(/\| proposed \|/g, '| approved |');
  const onFile = (text: string) => writeFileSync(join(root, 'architecture', 'shop.md'), text);

  it('is found when the file no longer says the version in effect, and is the next version once approved', () => {
    recordVersions(root, diagram('shop', ['Cart']));
    const v1 = approvedText('shop', ['Cart']);
    onFile(v1);
    recordApproved(root, 'shop.md', v1, 'Thinh Lam');
    expect(outsideEdits(root)).toEqual([]);
    const edited = v1.replace('does Cart', 'does Cart within 500 ms');
    onFile(edited);
    const [e] = outsideEdits(root);
    expect(e).toMatchObject({ title: 'shop', target: 'shop.md', by: 'Thinh Lam' });
    expect(e.now).toContain('within 500 ms');
    expect(e.was).not.toContain('within 500 ms');
    recordApproved(root, 'shop.md', e.now, 'Thinh Lam');
    expect(outsideEdits(root)).toEqual([]);
    expect(readHistory(root)['shop']).toHaveLength(2);
  });

  it('ignores a block opening into what was drawn inside it: the link is no design change', () => {
    recordVersions(root, diagram('shop', ['Cart']));
    const v1 = approvedText('shop', ['Cart']);
    onFile(v1);
    recordApproved(root, 'shop.md', v1, 'Thinh Lam');
    onFile(v1.replace(/^(\s*)Cart\[/m, '$1%% detail: shop/cart.state\n$1Cart['));
    expect(readFileSync(join(root, 'architecture', 'shop.md'), 'utf8')).toContain('%% detail: shop/cart.state');
    expect(outsideEdits(root)).toEqual([]);
  });

  it('ignores spacing and a version whose text was not kept exactly', () => {
    recordVersions(root, diagram('shop', ['Cart']));
    const v1 = approvedText('shop', ['Cart']);
    onFile(v1);
    recordApproved(root, 'shop.md', v1, 'Thinh Lam');
    onFile(v1.replace(/\n/g, '\r\n'));
    expect(outsideEdits(root)).toEqual([]);
    // A version approved before its text was kept exactly is not compared.
    const dir = join(root, '.doppel', 'history', 'shop');
    const name = readdirSync(dir)[0]!;
    const v = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    delete v.approved.exact;
    writeFileSync(join(dir, name), JSON.stringify(v));
    onFile(v1.replace('does Cart', 'does something else'));
    expect(outsideEdits(root)).toEqual([]);
  });
});

describe('putting the version in effect back over an edit made outside Doppelgeist', () => {
  it('keeps its code snapshot, so code changed since still shows as drift', async () => {
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { recordBaseline, readBaselines } = await import('../mcp/codemap.mjs');
    const doc = (limit: string) => ['# shop', '', '```mermaid', 'flowchart TD', '  Cart[Cart]', '```', '',
      '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|', `| Cart | holds items for ${limit} | R1 | approved | src/cart.ts |`, ''].join('\n');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'cart.ts'), 'export const cart = 1;\n');
    recordVersions(root, doc('1 h'));
    writeFileSync(join(root, 'architecture', 'shop.md'), doc('1 h'));
    recordApproved(root, 'shop.md', doc('1 h'), 'Thinh Lam');
    recordBaseline(root, 'shop', ['src/cart.ts']);
    const before = readBaselines(root)['shop'];
    // Code changed by a teammate, and the design file edited outside Doppelgeist.
    writeFileSync(join(root, 'src', 'cart.ts'), 'export const cart = 2;\n');
    writeFileSync(join(root, 'architecture', 'shop.md'), doc('2 h'));
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5497, autoOpen: false });
    const at = readHistory(root)['shop'].find((v: { approved?: unknown }) => v.approved).at;
    await new Promise((r) => setTimeout(r, 20));
    const r = await (await fetch(`${server!.url}api/history/restore`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'shop', at }),
    })).json() as { ok: boolean };
    expect(r.ok).toBe(true);
    expect(readFileSync(join(root, 'architecture', 'shop.md'), 'utf8')).toContain('1 h');
    expect(readBaselines(root)['shop']).toEqual(before);
  });
});

describe('a behaviour view’s versions', () => {
  // Kiro redrew the attitude estimator's activity view straight into architecture/ during a drift
  // update, and the review had no version of it to step back to: only git knew the old flow.
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  const title = 'quadflight/sensors/attitude-estimator.activity';
  const before = '```mermaid\nflowchart TD\n  start((start)) --> Init{Initialised?}\n```\n';
  const after = '```mermaid\nflowchart TD\n  start((start)) --> Init{Initialised?}\n  Init --> Sat{Any gyro axis saturated?}\n```\n';
  let root = '';
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'doppel-views-'));
    mkdirSync(join(root, 'architecture', 'quadflight', 'sensors'), { recursive: true });
    writeFileSync(join(root, 'architecture', `${title}.md`), before);
    git(root, 'init', '-q');
    git(root, '-c', 'user.name=T', '-c', 'user.email=t@e', 'add', '-A');
    git(root, '-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-q', '-m', 'views');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('records nothing for a view still as committed', () => {
    expect(recordViews(root)).toEqual([]);
    expect(readHistory(root)[title]).toBeUndefined();
  });

  it('records nothing for a view as committed but checked out with CRLF line endings', () => {
    // Git on Windows checks files out with CRLF and keeps LF: the view nobody touched was recorded on every open.
    writeFileSync(join(root, 'architecture', `${title}.md`), before.replace(/\n/g, '\r\n'));
    expect(recordViews(root)).toEqual([]);
    expect(readHistory(root)[title]).toBeUndefined();
  });

  it('records no second version when a view kept with CRLF is read again in LF', () => {
    writeFileSync(join(root, 'architecture', `${title}.md`), after.replace(/\n/g, '\r\n'));
    expect(recordViews(root)).toEqual([`${title}.md`]);
    expect(recordView(root, title, after)).toBe(false);
    expect(readHistory(root)[title]).toHaveLength(2);
  });

  it('stamps a view changed while no review server ran with when it was written, not when it is found', () => {
    // Committed an hour before Kiro redrew it, as it would have been.
    git(root, '-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-q', '--amend', '--no-edit', '--date', new Date(Date.now() - 3600_000).toISOString());
    const file = join(root, 'architecture', `${title}.md`);
    writeFileSync(file, after);
    const written = new Date(Date.now() - 20 * 60_000);
    utimesSync(file, written, written);
    expect(recordViews(root)).toEqual([`${title}.md`]);
    const vs = readHistory(root)[title]!;
    expect(Math.abs(Date.parse(vs[vs.length - 1]!.at) - written.getTime())).toBeLessThan(2000);
  });

  it('keeps the committed view first, then the one Kiro drew, both in effect', () => {
    writeFileSync(join(root, 'architecture', `${title}.md`), after);
    expect(recordViews(root)).toEqual([`${title}.md`]);
    const vs = readHistory(root)[title]!;
    expect(vs.map((v: { text: string }) => v.text)).toEqual([before, after]);
    expect(vs.every((v: { approved?: unknown }) => !!v.approved)).toBe(true);
    // Written again unchanged: nothing more.
    expect(recordView(root, title, after)).toBe(false);
    expect(readHistory(root)[title]).toHaveLength(2);
  });

  it('keeps one version for a view Kiro writes in parts, minutes apart', () => {
    // The drone's activity view came out as four versions from one update: three writes in four minutes.
    const part = after.replace('Any gyro axis saturated?', 'Gyro saturated?');
    recordView(root, title, part);
    recordView(root, title, after);
    expect(readHistory(root)[title]!.map((v: { text: string }) => v.text)).toEqual([before, after]);
  });

  it('undoes the last version when the view goes back to the one before', () => {
    recordView(root, title, after);
    expect(recordView(root, title, before)).toBe(true);
    expect(readHistory(root)[title]!.map((v: { text: string }) => v.text)).toEqual([before]);
  });
});

describe('a diagram Kiro found unchanged', () => {
  // The ticket-holds overview: Kiro read the code, changed only the diagrams inside it, and said in
  // its chat that the overview still matched; the review kept warning, having heard nothing.
  let root = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'doppel-unchanged-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('keeps Kiro\'s reason per diagram, under its path, until it is settled', () => {
    recordUnchanged(root, 'architecture/ticket-holds.md', 'The changes are inside Checkout, Holds and Seating.');
    expect(readUnchanged(root)['ticket-holds']?.reason).toBe('The changes are inside Checkout, Holds and Seating.');
    clearUnchanged(root, 'ticket-holds');
    expect(readUnchanged(root)).toEqual({});
  });

  it('forgets an earlier answer when the diagram is asked again, and says when it was asked', () => {
    recordUnchanged(root, 'ticket-holds', 'old answer');
    noteAsked(root, 'ticket-holds');
    expect(readUnchanged(root)).toEqual({});
    expect(readAsked(root)['ticket-holds']).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it('asks Kiro to answer through confirm_unchanged, naming the diagram', () => {
    expect(unchangedAsk('architecture/ticket-holds.md')).toContain('call confirm_unchanged with diagram "ticket-holds"');
  });
});

describe('new code inside a block that opens into its own diagram', () => {
  const table = (rows: string[][]) => ['| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|',
    ...rows.map(([id, code]) => `| ${id} | does ${id} | R1 | approved | ${code} |`)].join('\n');
  const fence = '```';
  beforeEach(() => {
    mkdirSync(join(root, 'architecture', 'shop'), { recursive: true });
    mkdirSync(join(root, 'src', 'holds'), { recursive: true });
    for (const f of ['service.js', 'waitlist.js']) writeFileSync(join(root, 'src', 'holds', f), '');
    writeFileSync(join(root, 'architecture', 'shop.md'), ['# shop', '', `${fence}mermaid`, 'flowchart TD', '  %% detail: shop/holds', '  Holds[Holds]', '  Cli[CLI]', fence, '',
      table([['Holds', 'src/holds/'], ['Cli', 'src/app.js']]), ''].join('\n'));
    writeFileSync(join(root, 'architecture', 'shop', 'holds.md'), ['# holds', '', `${fence}mermaid`, 'flowchart TD', '  Service[Hold service]', fence, '',
      table([['Service', 'src/holds/service.js']]), ''].join('\n'));
  });

  it('names the diagram the block opens into and the files no block there covers', () => {
    const ask = insideNewAsk(root, 'shop', [{ id: 'holds', name: 'Holds', files: ['src/holds/service.js', 'src/holds/waitlist.js'] }]);
    expect(ask).toContain('Holds opens into architecture/shop/holds.md, and no block there covers src/holds/waitlist.js.');
    expect(ask).not.toContain('service.js');
    expect(ask).toContain('draw a new block there');
  });

  it('says nothing when a block in there covers every file, or the block opens into nothing', () => {
    expect(insideNewAsk(root, 'shop', [{ id: 'holds', name: 'Holds', files: ['src/holds/service.js'] }])).toBe('');
    expect(insideNewAsk(root, 'shop', [{ id: 'cli', name: 'CLI', files: ['src/app.js'] }])).toBe('');
  });
});

describe('a version approved with edits not committed, committed since', () => {
  const run = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@e', ...args], { cwd, stdio: 'ignore' });
  const text = (blocks: string[]) => diagram('shop', blocks).replace(/\| proposed \|/g, '| approved |');

  it('takes the commit that saved exactly the approved code as the version\'s code', () => {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'cart.ts'), 'export const cart = 1;\n');
    run(root, 'init', '-q'); run(root, 'add', '-A'); run(root, 'commit', '-q', '-m', 'first');
    // Edited, then approved before it is committed: the baseline holds the edit.
    writeFileSync(join(root, 'src', 'cart.ts'), 'export const cart = 2;\n');
    recordApproved(root, 'shop.md', text(['Cart']), 'Thinh Lam');
    const baselines = { shop: { at: new Date().toISOString(), files: { 'src/cart.ts': 'h2' } } };
    expect(settleCommitted(root, baselines, { 'src/cart.ts': 'h2' }), 'not committed yet').toEqual([]);
    run(root, 'add', '-A'); run(root, 'commit', '-q', '-m', 'Save the approved cart');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    expect(settleCommitted(root, baselines, { 'src/cart.ts': 'h2' })).toEqual(['shop']);
    const v = readHistory(root)['shop'].filter((x: { approved?: unknown }) => x.approved).pop();
    expect(v.confirmed?.head).toBe(head);
    expect(settleCommitted(root, baselines, { 'src/cart.ts': 'h2' }), 'already there').toEqual([]);
  });

  it('leaves a version alone when the code moved past what was approved', () => {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'cart.ts'), 'export const cart = 1;\n');
    run(root, 'init', '-q'); run(root, 'add', '-A'); run(root, 'commit', '-q', '-m', 'first');
    recordApproved(root, 'shop.md', text(['Cart']), 'Thinh Lam');
    writeFileSync(join(root, 'src', 'cart.ts'), 'export const cart = 3;\n');
    run(root, 'add', '-A'); run(root, 'commit', '-q', '-m', 'Change the cart');
    expect(settleCommitted(root, { shop: { at: '', files: { 'src/cart.ts': 'h1' } } }, { 'src/cart.ts': 'h3' })).toEqual([]);
  });
});
