/**
 * The map of a project that existed before its architecture: blocks say where they live (a
 * Code column), Doppelgeist measures how much code they account for, and, against a snapshot taken
 * at approval, which blocks' code changed since. No git: files are fingerprinted.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse, print } from '../src/core/mermaid.ts';
import { changesSince, coverageOf, filesOf, findDefinition, findPhrase, matches, movesSince, newDependencies, newOutside, ownerOf, refsIn, repath, symbolIn, tracked, usesOf } from '../src/core/codemap.ts';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { applyMoves, hashCode, listFiles, readBaselines, recordBaseline, refsOf, withMappedCode } from '../mcp/codemap.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';

const mapped = ['# shop', '', '```mermaid', 'flowchart LR', '  Orders[Order service]', '  Billing[Billing]', '  Orders -->|bill| Billing', '```', '',
  '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|',
  '| Orders | Takes orders | R1 | approved | src/orders/, tests/test_orders.py |',
  '| Billing | Bills them | R2 | approved | src/billing/** |', ''].join('\n');

describe('the Code column', () => {
  it('is read into each block, and written back only when some block has one', () => {
    const m = parse(mapped);
    expect(m.elements.find((e) => e.id === 'orders')!.code).toEqual(['src/orders/', 'tests/test_orders.py']);
    expect(print(m)).toContain('| Element | Responsibility | Requirements | Status | Code |');
    expect(parse(print(m))).toEqual(m);
    const plain = parse(mapped.replace(/ \| src\/orders\/, tests\/test_orders.py \|/, ' |').replace(/ \| src\/billing\/\*\* \|/, ' |').replace(' | Code |', ' |').replace('|---|---|---|---|---|', '|---|---|---|---|'));
    expect(print(plain)).not.toContain('Code |');
  });
});

describe('matching code to blocks', () => {
  it('reads a folder, a glob and a file the way people write them', () => {
    expect(matches('src/orders/api.py', ['src/orders/'])).toBe(true);
    expect(matches('src/orders/deep/x.py', ['src/orders'])).toBe(true);
    expect(matches('src/ordersx.py', ['src/orders'])).toBe(false);
    expect(matches('app/billing/a/b.py', ['app/billing/**'])).toBe(true);
    expect(matches('include/sensor_can.hpp', ['include/sensor_*.hpp'])).toBe(true);
    expect(matches('include/x/sensor_can.hpp', ['include/sensor_*.hpp'])).toBe(false);
    expect(matches('src/x.py', ['src/**/x.py'])).toBe(true);
    expect(matches('src/Main.java', ['src\\Main.java'])).toBe(true);
    expect(matches('src/a.py', ['src/\\*.py'])).toBe(true); // an escaped star from markdown
  });

  it('says how much code the blocks account for, and where the rest is', () => {
    const files = ['src/orders/api.py', 'src/orders/db.py', 'src/billing/bill.py', 'src/util/log.py', 'scripts/seed.py', 'README.md'];
    const blocks = [{ id: 'orders', code: ['src/orders/'] }, { id: 'billing', code: ['src/billing/**'] }, { id: 'ghost', code: ['src/ghost/'] }];
    const c = coverageOf(blocks, files);
    expect(c).toMatchObject({ total: 5, covered: 3, empty: ['ghost'] });
    expect(c.outside.map((o) => o.folder).sort()).toEqual(['scripts', 'src/util']);
    // Each by path too, for the card that places them in a block or leaves them out.
    expect(c.outsideFiles).toEqual(['scripts/seed.py', 'src/util/log.py']);
    expect(filesOf(blocks[0]!, files)).toEqual(['src/orders/api.py', 'src/orders/db.py']);
  });
});

describe('what changed since the snapshot', () => {
  const blocks = [{ id: 'orders', code: ['src/orders/'] }, { id: 'billing', code: ['src/billing/'] }];
  const snap = { at: 't', files: { 'src/orders/api.py': 'a', 'src/orders/db.py': 'b', 'src/billing/bill.py': 'c' }, project: ['src/orders/api.py', 'src/orders/db.py', 'src/billing/bill.py'] };

  it('names each block whose files changed, appeared or went', () => {
    const now = { 'src/orders/api.py': 'A', 'src/orders/new.py': 'n', 'src/billing/bill.py': 'c', 'src/reports/r.py': 'r' };
    const ch = changesSince(blocks, snap, now);
    expect([...ch.keys()]).toEqual(['orders']);
    expect(ch.get('orders')).toEqual({ changed: ['src/orders/api.py'], added: ['src/orders/new.py'], removed: ['src/orders/db.py'] });
    expect(newOutside(blocks, snap, now)).toEqual(['src/reports/r.py']);
  });
});

describe('the snapshot, on disk', () => {
  let root: string;
  let server: { url: string; close: () => Promise<void> } | null = null;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'doppel-map-'));
    for (const d of ['src/orders', 'src/billing', 'node_modules/x', 'architecture']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'src/orders/api.py'), 'def take(): pass\n');
    writeFileSync(join(root, 'src/billing/bill.py'), 'def bill(): pass\n');
    writeFileSync(join(root, 'node_modules/x/index.js'), 'never a block\n');
    writeFileSync(join(root, 'architecture/shop.md'), mapped);
  });
  afterEach(async () => { await server?.close(); server = null; rmSync(root, { recursive: true, force: true }); });

  it('fingerprints the code, leaving dependencies out, and sees an edit', () => {
    const first = hashCode(root);
    expect(Object.keys(first).sort()).toEqual(['src/billing/bill.py', 'src/orders/api.py']);
    const snap = recordBaseline(root, 'shop', ['src/orders/', 'src/billing/**'], first);
    expect(Object.keys(snap.files).length).toBe(2);
    writeFileSync(join(root, 'src/orders/api.py'), 'def take(order): return order\n');
    const now = hashCode(root);
    const ch = changesSince(parse(mapped).elements, readBaselines(root).shop, now);
    expect(ch.get('orders')?.changed).toEqual(['src/orders/api.py']);
  });

  it('reads the same code with CRLF line endings as unchanged, as git on Windows writes it back', () => {
    const snap = recordBaseline(root, 'shop', ['src/orders/', 'src/billing/**'], hashCode(root));
    expect(Object.keys(snap.files).length).toBe(2);
    // An edit undone with git checkout: the same lines, now ending in CRLF (core.autocrlf).
    writeFileSync(join(root, 'src/orders/api.py'), 'def take(): pass\r\n');
    const ch = changesSince(parse(mapped).elements, readBaselines(root).shop, hashCode(root));
    expect(ch.size).toBe(0);
    writeFileSync(join(root, 'src/orders/api.py'), 'def take(order): pass\r\n');
    expect(changesSince(parse(mapped).elements, readBaselines(root).shop, hashCode(root)).get('orders')?.changed).toEqual(['src/orders/api.py']);
  });

  it('keeps a snapshot taken of a CRLF file before line endings were read as LF', () => {
    writeFileSync(join(root, 'src/orders/api.py'), 'def take(): pass\r\n');
    hashCode(root);
    const cache = JSON.parse(readFileSync(join(root, '.doppel', 'hashes.json'), 'utf8'));
    // The snapshot as an older Doppelgeist wrote it: the hash of the bytes as they were.
    mkdirSync(join(root, '.doppel', 'baseline'), { recursive: true });
    writeFileSync(join(root, '.doppel', 'baseline', 'shop.json'), JSON.stringify({ at: '2026-12-01T00:00:00.000Z', files: { 'src/orders/api.py': cache['src/orders/api.py'].raw, 'src/billing/bill.py': cache['src/billing/bill.py'].hash } }));
    expect(changesSince(parse(mapped).elements, readBaselines(root).shop, hashCode(root)).size).toBe(0);
  });

  it('counts a mapped block as having code, so Generate does not offer to write it again', () => {
    const els = parse(mapped).elements;
    const entries = withMappedCode(els.map((e) => ({ id: e.id, name: e.name, req: e.req, state: 'no-code' })), els, root);
    expect(entries.map((x: { state: string }) => x.state)).toEqual(['in-sync', 'in-sync']);
  });

  it('serves the map and takes a snapshot when asked', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5500, autoOpen: false, clis: null });
    const map = await (await fetch(`${server!.url}api/codemap`)).json() as { files: Record<string, string>; baselines: Record<string, unknown> };
    expect(Object.keys(map.files).length).toBe(2);
    expect(map.baselines).toEqual({});
    const r = await (await fetch(`${server!.url}api/codemap/baseline`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diagram: 'shop', patterns: ['src/orders/'] }) })).json() as { ok: boolean; files: number };
    expect(r).toMatchObject({ ok: true, files: 1 });
    const state = await (await fetch(`${server!.url}api/state`)).json() as { entries: Array<{ id: string; state: string }> };
    expect(state.entries.every((x) => x.state === 'in-sync')).toBe(true);
  });

  it('opens a file in the editor, shows where a file sits, and names its block', async () => {
    const opened: Array<{ abs: string; folder: boolean }> = [];
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5510, autoOpen: false, clis: null,
      onOpenFile: async (abs: string, o: { folder: boolean }) => { opened.push({ abs, folder: o.folder }); } });
    const post = async (route: string, body: object) => (await fetch(`${server!.url}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

    expect(await post('api/open-file', { path: 'src/orders/api.py' })).toMatchObject({ ok: true });
    expect(await post('api/open-file', { path: 'src/orders' })).toMatchObject({ ok: true });
    expect(opened.map((o) => [o.abs.replace(/\\/g, '/').endsWith('src/orders/api.py') || o.abs.replace(/\\/g, '/').endsWith('src/orders'), o.folder])).toEqual([[true, false], [true, true]]);
    // Never a file outside the project.
    expect(await post('api/open-file', { path: '../outside.txt' })).toMatchObject({ ok: false });
    expect(opened.length).toBe(2);

    // Show in architecture: kept for a page that opens in the next minute, once.
    expect(await post('api/reveal', { path: 'src/billing/bill.py' })).toMatchObject({ ok: true });
    const first = await (await fetch(`${server!.url}api/reveal`)).json() as { reveal: { path: string } | null };
    expect(first.reveal?.path).toBe('src/billing/bill.py');
    expect((await (await fetch(`${server!.url}api/reveal`)).json() as { reveal: unknown }).reveal).toBeNull();

    const owner = await (await fetch(`${server!.url}api/owner?path=${encodeURIComponent('src/orders/api.py')}`)).json() as { owner: { id: string; diagram: string } | null };
    expect(owner.owner).toMatchObject({ id: 'orders', diagram: 'shop' });
    expect((await (await fetch(`${server!.url}api/owner?path=README.md`)).json() as { owner: unknown }).owner).toBeNull();
  });
});

describe('a mapped block the architecture changed', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'doppel-map2-'));
    mkdirSync(join(root, 'src/orders'), { recursive: true });
    writeFileSync(join(root, 'src/orders/api.py'), 'def take(): pass\n');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('needs its code updated once its definition differs from the approved one', async () => {
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { blockHashes } = await import('../mcp/codemap.mjs');
    const before = parse(mapped).elements;
    recordBaseline(root, 'shop', ['src/orders/'], undefined, blockHashes(before));
    const after = parse(mapped.replace('| Orders | Takes orders | R1 |', '| Orders | Takes orders | R1 R3 |')).elements;
    const states = (els: typeof before) => withMappedCode(els.map((e) => ({ id: e.id, name: e.name, req: e.req, state: 'no-code' })), els, root)
      .map((x: { id: string; state: string }) => `${x.id}:${x.state}`);
    expect(states(before)).toContain('orders:in-sync');
    expect(states(after)).toContain('orders:stale');
  });
});

import { codeElements, hashElement } from '../src/core/trace.ts';

describe('what the first real mapping runs taught', () => {
  const map = ['# tracker', '', '```mermaid', 'flowchart TD', '  User[/Terminal user/]', '  Cli[Cli]', '  Store[(ExpensesDb)]', '  User -->|commands| Cli', '  Cli -->|sql| Store', '```', '',
    '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|',
    '| User | Runs it | R1 | approved | - |', '| Cli | Parses commands | R1 | approved | src/cli.py |', '| ExpensesDb | SQLite file | R2 | approved | - |', ''].join('\n');

  it('reads a row named after a block\'s label as that block, not as a second block', () => {
    const m = parse(map);
    expect(m.elements.map((e) => e.id)).toEqual(['user', 'cli', 'store']);
    expect(m.elements.find((e) => e.id === 'store')).toMatchObject({ desc: 'SQLite file', req: ['R2'], code: [] });
  });

  it('keeps "-" as no code of its own, and never offers such a block for generation', () => {
    const m = parse(map);
    expect(print(m)).toContain('| User | Runs it | R1 | approved | - |');
    expect(codeElements([{ name: 'tracker.md', elements: m.elements }]).map((e) => e.id)).toEqual(['cli']);
  });

  it('remembers a changed block as it was until its code catches up', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doppel-map3-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src/cli.py'), 'x = 1\n');
      recordBaseline(root, 'tracker', ['src/cli.py'], undefined, { cli: 'old' });
      recordBaseline(root, 'tracker', ['src/cli.py'], undefined, { cli: 'new' }, { keepChanged: true });
      expect(readBaselines(root).tracker.blocks.cli).toBe('old');
      recordBaseline(root, 'tracker', ['src/cli.py'], undefined, { cli: 'new' }); // "Looks the same"
      expect(readBaselines(root).tracker.blocks.cli).toBe('new');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('a block mapped to a data file', () => {
  it('exists, like one mapped to code', () => {
    const root = mkdtempSync(join(tmpdir(), 'doppel-map4-'));
    try {
      mkdirSync(join(root, 'examples'));
      writeFileSync(join(root, 'examples/frames.txt'), '0.0 100 00 00\n');
      const els = parse(['# x', '', '```mermaid', 'flowchart TD', '  FrameLog[(Frame log)]', '```', '',
        '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|', '| FrameLog | Recorded frames | R1 | approved | examples/frames.txt |', ''].join('\n')).elements;
      const [entry] = withMappedCode([{ id: 'frame-log', name: 'Frame log', req: ['R1'], state: 'no-code' }], els, root);
      expect(entry.state).toBe('in-sync');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('a diagram brought up to date with its code', () => {
  it('leaves a block up to date when its code had moved before the change was approved', () => {
    const root = mkdtempSync(join(tmpdir(), 'doppel-map5-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src/cli.py'), 'x = 1\n');
      writeFileSync(join(root, 'src/report.py'), 'y = 1\n');
      const codeOf = { cli: ['src/cli.py'], report: ['src/report.py'] };
      recordBaseline(root, 'd', ['src/'], undefined, { cli: 'c1', report: 'r1' });
      writeFileSync(join(root, 'src/cli.py'), 'x = 2  # a developer changed it\n');
      // Both blocks' definitions changed in the approved update; only cli's code had moved.
      recordBaseline(root, 'd', ['src/'], undefined, { cli: 'c2', report: 'r2' }, { keepChanged: true, codeOf });
      expect(readBaselines(root).d.blocks).toEqual({ cli: 'c2', report: 'r1' });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('the last two rules, from the update run', () => {
  it('counts a block mapped to a data file as naming a file', () => {
    const c = coverageOf([{ id: 'frames', code: ['examples/frames.txt'] }], ['src/a.cpp'], ['src/a.cpp', 'examples/frames.txt']);
    expect(c.empty).toEqual([]);
  });

  it('lets the approved snapshot overrule an older generated-code record', () => {
    const root = mkdtempSync(join(tmpdir(), 'doppel-map6-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src/cli.py'), 'x = 1\n');
      const els = parse(mapped.replace('| Orders | Takes orders | R1 |', '| Orders | Takes orders and exports | R1 R9 |')).elements;
      // trace.json still holds the hash from when Orders was generated; the diagram was since
      // brought up to date with the code and approved as it is now.
      recordBaseline(root, 'shop', ['src/'], undefined, { orders: hashElement(els[0]!) });
      const [entry] = withMappedCode([{ id: 'orders', name: 'Order service', req: ['R1', 'R9'], state: 'stale' }], els, root);
      expect(entry.state).toBe('in-sync');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('a change in logic alone', () => {
  it('is detected though the file keeps its lines and its size', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doppel-map7-'));
    try {
      mkdirSync(join(root, 'src'));
      const file = join(root, 'src/limits.py');
      writeFileSync(file, 'def over(spent, budget):\n    return spent > budget * 0.8\n');
      const before = hashCode(root);
      // Same two lines, same byte count: only the comparison changed.
      await new Promise((r) => setTimeout(r, 20));
      writeFileSync(file, 'def over(spent, budget):\n    return spent >= budget * 0.8\n'.replace(' * 0.8', '*0.8 '));
      const after = hashCode(root);
      expect(after['src/limits.py']!.length).toBe(before['src/limits.py']!.length);
      expect(after['src/limits.py']).not.toBe(before['src/limits.py']);
      const ch = changesSince([{ id: 'limits', code: ['src/limits.py'] }], { at: 't', files: before }, after);
      expect(ch.get('limits')?.changed).toEqual(['src/limits.py']);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe('config that wires the code', () => {
  const block = [{ id: 'shipping-bus', code: ['shipping-svc/src/bus.ts', 'shipping-svc/topics.json'] }];
  it('reports a changed topics.json as a change to the block that names it', () => {
    const snap = { at: 't', files: { 'shipping-svc/src/bus.ts': 'a', 'shipping-svc/topics.json': 'b' }, config: true };
    const now = { 'shipping-svc/src/bus.ts': 'a', 'shipping-svc/topics.json': 'B' };
    expect(changesSince(block, snap, now).get('shipping-bus')).toEqual({ changed: ['shipping-svc/topics.json'], added: [], removed: [] });
  });
  it('does not call config new against a snapshot taken before config was fingerprinted', () => {
    const snap = { at: 't', files: { 'shipping-svc/src/bus.ts': 'a' } };
    expect(changesSince(block, snap, { 'shipping-svc/src/bus.ts': 'a', 'shipping-svc/topics.json': 'B' }).size).toBe(0);
  });
  it('fingerprints config but not lock files, and counts neither as code', () => {
    expect(tracked('stock-svc/topics.json')).toBe(true);
    expect(tracked('signals.csv')).toBe(true);
    expect(tracked('orders-svc/package-lock.json')).toBe(false);
    expect(coverageOf(block, ['shipping-svc/src/bus.ts', 'shipping-svc/topics.json']).total).toBe(1);
  });
});

describe('what the code uses, and files that moved', () => {
  const files = ['app/services/billing_service.py', 'app/repos/order_repo.py', 'app/repos/invoice_repo.py', 'app/container.py',
    'shipping-svc/src/shipping.ts', 'shipping-svc/src/bus.ts', 'src/lock_sm.c', 'include/lock_sm.h', 'src/main/java/garage/core/Garage.java', 'src/main/java/garage/space/Floor.java'];

  it('reads imports and includes, and a distinctive file name said in the code (wiring by hand)', () => {
    expect(refsIn('app/services/billing_service.py', 'class BillingService:\n    def __init__(self, invoice_repo, order_repo):\n        self._orders = order_repo\n', files))
      .toEqual(['app/repos/invoice_repo.py', 'app/repos/order_repo.py']);
    expect(refsIn('app/container.py', 'from app.repos.order_repo import OrderRepo\nfrom app.services import billing_service\n', files))
      .toEqual(['app/repos/order_repo.py', 'app/services/billing_service.py']);
    expect(refsIn('shipping-svc/src/shipping.ts', "import { Bus } from './bus.ts';\n", files)).toEqual(['shipping-svc/src/bus.ts']);
    expect(refsIn('src/lock_sm.c', '#include "lock_sm.h"\n', files)).toEqual(['include/lock_sm.h']);
    expect(refsIn('src/main/java/garage/core/Garage.java', 'import garage.space.Floor;\n', files)).toEqual(['src/main/java/garage/space/Floor.java']);
  });

  it('reports a use of another block that is new since approved and drawn nowhere', () => {
    const blocks = [{ id: 'billing', code: ['app/services/billing_service.py'] }, { id: 'orders', code: ['app/repos/order_repo.py'] }, { id: 'invoices', code: ['app/repos/invoice_repo.py'] }];
    const snap = { at: 't', files: {}, refs: { 'app/services/billing_service.py': ['app/repos/invoice_repo.py'] } };
    const now = { 'app/services/billing_service.py': ['app/repos/invoice_repo.py', 'app/repos/order_repo.py'] };
    expect(newDependencies(blocks.slice(0, 1), blocks, snap, now, () => false))
      .toEqual([{ from: 'billing', to: 'orders', file: 'app/services/billing_service.py', uses: 'app/repos/order_repo.py' }]);
    expect(newDependencies(blocks.slice(0, 1), blocks, snap, now, (a, b) => a === 'billing' && b === 'orders')).toEqual([]);
    // Orders -> Billing is drawn; Billing now reaching into Orders' data runs against it.
    expect(newDependencies(blocks.slice(0, 1), blocks, snap, now, (a, b) => a === 'orders' && b === 'billing'))
      .toEqual([{ from: 'billing', to: 'orders', file: 'app/services/billing_service.py', uses: 'app/repos/order_repo.py', reverse: true }]);
    expect(newDependencies(blocks.slice(0, 1), blocks, { at: 't', files: {} }, now, () => false)).toEqual([]); // an older snapshot says nothing
  });

  it('tells a renamed folder from code gone and new code, and writes the patterns where the files are now', () => {
    const blocks = [{ id: 'order-repo', code: ['app/repos/order_repo.py'] }, { id: 'data', code: ['app/repos/', 'app/db.py'] }];
    const snap = { at: 't', files: { 'app/repos/order_repo.py': 'h1', 'app/repos/stock_repo.py': 'h2', 'app/db.py': 'h3' }, project: ['app/repos/order_repo.py', 'app/repos/stock_repo.py', 'app/db.py'] };
    const now = { 'app/persistence/order_repo.py': 'h1', 'app/persistence/stock_repo.py': 'h2x', 'app/db.py': 'h3' };
    const moves = movesSince(blocks, snap, now);
    expect(moves).toEqual([
      { block: 'order-repo', from: 'app/repos/order_repo.py', to: 'app/persistence/order_repo.py' },
      { block: 'data', from: 'app/repos/stock_repo.py', to: 'app/persistence/stock_repo.py' },
    ]);
    expect(repath(['app/repos/order_repo.py'], moves)).toEqual(['app/persistence/order_repo.py']);
    expect(repath(['app/repos/', 'app/db.py'], moves)).toEqual(['app/persistence/', 'app/db.py']);
  });
});

describe('fixing the paths of moved files, on disk', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'doppel-move-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('points every diagram at the new folder and keeps comparing content, with uses kept in the snapshot', () => {
    mkdirSync(join(dir, 'app', 'repos'), { recursive: true });
    mkdirSync(join(dir, 'app', 'services'), { recursive: true });
    mkdirSync(join(dir, 'architecture'), { recursive: true });
    writeFileSync(join(dir, 'app', 'repos', 'order_repo.py'), 'class OrderRepo: pass\n');
    writeFileSync(join(dir, 'app', 'services', 'billing_service.py'), 'def bill(order_repo): pass\n');
    writeFileSync(join(dir, 'architecture', 'shop.md'), print(parse('# shop\n\n```mermaid\nflowchart TD\n  Data[Data]\n  Billing[Billing]\n  Billing --> Data\n```\n\n| Element | Responsibility | Requirements | Status | Code |\n|---|---|---|---|---|\n| Data | stores | R1 | approved | app/repos/ |\n| Billing | bills | R1 | approved | app/services/ |\n')));
    const snap = recordBaseline(dir, 'shop', ['app/repos/', 'app/services/']);
    expect(snap.refs['app/services/billing_service.py']).toEqual(['app/repos/order_repo.py']);
    mkdirSync(join(dir, 'app', 'persistence'));
    writeFileSync(join(dir, 'app', 'persistence', 'order_repo.py'), 'class OrderRepo: pass\n');
    rmSync(join(dir, 'app', 'repos'), { recursive: true });
    const moves = movesSince([{ id: 'data', code: ['app/repos/'] }], readBaselines(dir)['shop'], hashCode(dir));
    expect(moves).toEqual([{ block: 'data', from: 'app/repos/order_repo.py', to: 'app/persistence/order_repo.py' }]);
    expect(applyMoves(dir, moves)).toEqual(['shop.md']);
    expect(parse(readFileSync(join(dir, 'architecture', 'shop.md'), 'utf8')).elements.find((e) => e.id === 'data')?.code).toEqual(['app/persistence/']);
    expect(Object.keys(readBaselines(dir)['shop'].files)).toContain('app/persistence/order_repo.py');
    // The use of the moved file is the same use, not a new one.
    expect(readBaselines(dir)['shop'].refs['app/services/billing_service.py']).toEqual(['app/persistence/order_repo.py']);
    expect(refsOf(dir)['app/services/billing_service.py']).toEqual(['app/persistence/order_repo.py']);
  });
});

describe('one block\'s code, traced (inspector Code section)', () => {
  // The elevator controller's shape: Car control owns car/, its inner diagram splits that up.
  const top = [{ id: 'car-ctrl', code: ['car/'] }, { id: 'drivers', code: ['drivers/'] }, { id: 'safety', code: ['safety/'] }, { id: 'dispatch', code: ['dispatch/'] }];
  const inner = [{ id: 'car-runner', code: ['car/car_ctrl.c', 'car/car_ctrl.h'] }, { id: 'car-motion', code: ['car/car_motion.c'] }, { id: 'drivers', code: ['drivers/'] }];
  const all = [...top, ...inner];

  it('gives a file to the narrowest pattern, and to a block of the diagram on screen first', () => {
    expect(ownerOf('car/car_ctrl.c', inner, all)).toBe('car-runner');
    expect(ownerOf('car/car_ctrl.c', top, all)).toBe('car-ctrl');
    expect(ownerOf('safety/fault.c', inner, all)).toBe('safety');
    expect(ownerOf('docs/readme.md', inner, all)).toBeUndefined();
  });

  it('says which blocks a block uses and is used by, once per pair and way, with the first files', () => {
    const refs = {
      'car/car_ctrl.c': ['car/car_ctrl.h', 'drivers/motor_drv.h', 'drivers/door_drv.h', 'safety/fault.h', 'car/car_motion.h'],
      'car/car_motion.h': [], 'car/car_motion.c': ['car/car_motion.h'],
      'dispatch/dispatch.c': ['car/car_ctrl.h'],
    };
    const here = [...inner, { id: 'dispatch', code: ['dispatch/'] }];
    const uses = usesOf('car-runner', [...here, { id: 'car-motion', code: ['car/car_motion.c', 'car/car_motion.h'] }], all, refs);
    const key = (u: { way: string; other: string }) => `${u.way}:${u.other}`;
    expect(uses.map(key).sort()).toEqual(['in:dispatch', 'out:car-motion', 'out:drivers', 'out:safety']);
    const drivers = uses.find((u) => u.other === 'drivers')!;
    expect(drivers).toMatchObject({ way: 'out', file: 'car/car_ctrl.c', uses: 'drivers/motor_drv.h', count: 2 });
    expect(uses.find((u) => u.other === 'dispatch')).toMatchObject({ way: 'in', file: 'dispatch/dispatch.c', uses: 'car/car_ctrl.h' });
  });
});

// Right-click a message in a sequence view: the BMS's "cell_meas_update()" opens cell_meas.c there.
describe('finding a message in the code', () => {
  const files = [
    { path: 'measurement/cells/cell_meas.h', text: '#ifndef CELL_MEAS_H\nvoid cell_meas_update(void);\ntypedef struct {\n  int mv;\n} cell_data_t;\n#endif' },
    { path: 'measurement/cells/cell_meas.c', text: '#include "cell_meas.h"\n\nvoid cell_meas_update(void)\n{\n  if (cell_meas_ready()) return;\n}\n' },
    { path: 'app/main.c', text: 'int main(void)\n{\n  cell_meas_update();\n  return 0;\n}\n' },
    { path: 'app/events.h', text: 'typedef enum {\n  EV_CAR_ARRIVED = 1,\n  EV_ESTOP,\n} ev_t;\n#define MAX_CARS 4\n' },
    { path: 'hotel/front_desk.py', text: 'class FrontDesk:\n    def check_in(self, rid):\n        return rid\n' },
  ];

  it('reads the name a message is about', () => {
    expect(symbolIn('cell_meas_init() at start-up')).toBe('cell_meas_init');
    expect(symbolIn('hal_afe_read_cells(chip, raw)')).toBe('hal_afe_read_cells');
    expect(symbolIn('EV_HALL_CALL, EV_CAR_ARRIVED')).toBe('EV_HALL_CALL');
    expect(symbolIn('status and 12 cell mV')).toBeNull();
  });

  it('finds the definition, not the prototype or a call', () => {
    expect(findDefinition('cell_meas_update', files)).toEqual({ path: 'measurement/cells/cell_meas.c', line: 3 });
    expect(findDefinition('check_in', files)).toEqual({ path: 'hotel/front_desk.py', line: 2 });
  });

  it('finds a type, a macro and an enum constant', () => {
    expect(findDefinition('cell_data_t', files)).toEqual({ path: 'measurement/cells/cell_meas.h', line: 5 });
    expect(findDefinition('MAX_CARS', files)).toEqual({ path: 'app/events.h', line: 5 });
    expect(findDefinition('EV_ESTOP', files)).toEqual({ path: 'app/events.h', line: 3 });
  });

  it('looks in the block that owns the code first, and finds a bare use only there', () => {
    expect(findDefinition('cell_meas_ready', files, ['measurement/cells/'])).toEqual({ path: 'measurement/cells/cell_meas.c', line: 5 });
    expect(findDefinition('cell_meas_ready', files, ['app/'])).toBeNull();
  });
});

// Right-click a state ("Precharge") in a state view: the code that handles it, not the file's top.
describe('finding a state in the code', () => {
  const files = [
    { path: 'app/bms_fsm.h', text: 'typedef enum {\n  BMS_STATE_INIT,\n  BMS_STATE_PRECHARGE,\n} bms_state_t;\n' },
    { path: 'app/bms_fsm.c', text: 'void step(void)\n{\n  enter(BMS_STATE_PRECHARGE);\n  switch (s) {\n  case BMS_STATE_PRECHARGE:\n    break;\n  }\n}\n' },
    { path: 'hotel/state.py', text: 'def go(s):\n    if s == Status.CHECKED_IN:\n        return 1\n' },
  ];

  it('goes to the case that handles it, then to where it is declared', () => {
    expect(findDefinition('Precharge', files, ['app/'], true)).toEqual({ path: 'app/bms_fsm.c', line: 5 });
    expect(findDefinition('Precharge', files.slice(0, 1), ['app/'], true)).toEqual({ path: 'app/bms_fsm.h', line: 3 });
    expect(findDefinition('Checked_in', files, ['hotel/'], true)).toEqual({ path: 'hotel/state.py', line: 2 });
  });
});

describe('refsIn (Rust)', () => {
  it('follows crate, super and grouped use paths to the module files, from the library root', () => {
    const files = ['src/lib.rs', 'src/app/main.rs', 'src/app/flight.rs', 'src/app/scheduler.rs', 'src/config/mod.rs', 'src/math.rs', 'src/control/rate/mod.rs', 'src/control/pid/mod.rs'];
    const text = ['use super::scheduler::Scheduler;', 'use crate::control::{rate::RateController, pid::Pid};', 'use crate::math::Vec3;', 'fn f() { crate::config::load(); }', 'mod nothing;'].join('\n');
    expect(refsIn('src/app/flight.rs', text, files).sort()).toEqual(['src/app/scheduler.rs', 'src/config/mod.rs', 'src/control/pid/mod.rs', 'src/control/rate/mod.rs', 'src/math.rs']);
  });
});

describe('findDefinition (states in Java and Rust)', () => {
  it('finds a state where Java or Rust handles it, else in a one-line enum', () => {
    const java = { path: 'app/SystemMode.java', text: ['enum SystemMode {', '    STARTUP, NORMAL, DEGRADED;', '    boolean x() { switch (this) {', '        case DEGRADED -> { return true; }', '    } }', '}'].join('\n') };
    expect(findDefinition('Degraded', [java], [], true)).toEqual({ path: 'app/SystemMode.java', line: 4 });
    expect(findDefinition('Normal', [java], [], true)).toEqual({ path: 'app/SystemMode.java', line: 2 });
    const rust = { path: 'src/app/flight_mode.rs', text: ['pub enum FlightMode {', '    Disarmed,', '    Landing,', '}', 'fn step(m: FlightMode) {', '    match m {', '        FlightMode::Landing => land(),', '        _ => {}', '    }', '}'].join('\n') };
    expect(findDefinition('Landing', [rust], [], true)).toEqual({ path: 'src/app/flight_mode.rs', line: 7 });
    // A name table's arm (`FlightMode::Landing => "LANDING",`) gives way to the arm that handles it.
    const both = { path: 'src/app/flight_mode.rs', text: ['fn name(m: FlightMode) -> &str { match m {', '    FlightMode::Landing => "LANDING",', '} }', 'fn update(m: FlightMode) { match m {', '    Landing => {', '        descend();', '    }', '} }'].join(String.fromCharCode(10)) };
    expect(findDefinition('Landing', [both], [], true)).toEqual({ path: 'src/app/flight_mode.rs', line: 5 });
  });
});

describe('findDefinition (comments)', () => {
  it('never lands on a comment that mentions the name', () => {
    const java = { path: 'BagScreening.java', text: ['/**', ' * PENDING  -begin-> LEVEL1', ' */', 'class BagScreening {', '  State next() { return switch (s) {', '    case LEVEL1 -> State.LEVEL3;', '  }; }', '}'].join('\n') };
    expect(findDefinition('LEVEL1', [java], [], true)).toEqual({ path: 'BagScreening.java', line: 6 });
    const c = { path: 'cfg.h', text: ['// MAX_CELLS is the pack size', '#define MAX_CELLS 96'].join('\n') };
    expect(findDefinition('MAX_CELLS', [c], ['cfg.h'])).toEqual({ path: 'cfg.h', line: 2 });
  });
});

describe('findPhrase', () => {
  it('finds the line a step in words is done on, not a name table, a field or a test', () => {
    const rs = { path: 'src/safety/arming/mod.rs', text: [
      'pub enum ArmRefusal { ImuNotCalibrated }',
      'fn label(r: ArmRefusal) -> &str { match r {',
      '    ArmRefusal::ImuNotCalibrated => "IMU calibration not finished",',
      '} }',
      'pub struct PreArmInputs {',
      '    pub imu_calibrated: bool,',
      '}',
      'fn check_imu(i: &PreArmInputs) -> Option<ArmRefusal> {',
      '    (!i.imu_calibrated).then_some(ArmRefusal::ImuNotCalibrated)',
      '}',
      '#[cfg(test)]',
      'mod tests {',
      '    fn imu_calibrated_refuses() {}',
      '}',
    ].join('\n') };
    expect(findPhrase('IMU calibrated?', [rs], ['src/safety/'])).toEqual({ path: 'src/safety/arming/mod.rs', line: 9 });
    expect(findPhrase('Add refusal: IMU not calibrated', [rs], ['src/safety/'])).toEqual({ path: 'src/safety/arming/mod.rs', line: 9 });
    expect(findPhrase('Return Ok: arming may proceed', [rs], ['src/safety/'])).toBeNull();
  });
});

describe('bin/ and obj/', () => {
  // Build output in .NET and Java, a project's own scripts in Node: Doppelgeist's own bin/*.mjs were in no block.
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'doppel-bin-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const paths = () => listFiles(dir).map((f: { path: string }) => f.path);

  it('reads a bin/ of scripts as code', () => {
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'serve.mjs'), 'export {};\n');
    expect(paths()).toContain('bin/serve.mjs');
  });

  it('leaves out a bin/ or obj/ that holds what a build writes', () => {
    mkdirSync(join(dir, 'bin', 'Debug'), { recursive: true });
    writeFileSync(join(dir, 'bin', 'Debug', 'App.dll'), '');
    writeFileSync(join(dir, 'bin', 'Debug', 'App.deps.json'), '{}');
    mkdirSync(join(dir, 'java', 'bin'), { recursive: true });
    writeFileSync(join(dir, 'java', 'bin', 'Main.class'), '');
    expect(paths().filter((p: string) => p.includes('bin/'))).toEqual([]);
  });

  it('leaves out bin/ and obj/ beside a .NET project, built or not', () => {
    writeFileSync(join(dir, 'App.csproj'), '<Project />');
    mkdirSync(join(dir, 'obj'));
    writeFileSync(join(dir, 'obj', 'project.assets.json'), '{}');
    expect(paths()).toEqual(['App.csproj']);
  });
});
