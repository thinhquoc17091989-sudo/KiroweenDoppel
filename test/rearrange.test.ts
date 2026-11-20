/**
 * A saved arrangement survives a small change to the diagram and gives way to a fresh layout
 * when Kiro reworks the design (core/layout.ts, changedALot).
 */
import { describe, expect, it } from 'vitest';
import { changedALot } from '../src/core/layout.ts';

const at = (ids: string[]) => Object.fromEntries(ids.map((id, i) => [id, { x: i * 200, y: 0 }]));
const ids = ['warehouse', 'ordering', 'pickups', 'impact', 'volunteers', 'access', 'ses', 'entra'];

describe('keeping an arrangement, or laying the diagram out again', () => {
  it('keeps it when a block or two came or went', () => {
    expect(changedALot([...ids, 'reports'], at(ids))).toBe(false);
    expect(changedALot(ids.slice(1), at(ids))).toBe(false);
    expect(changedALot([...ids.slice(1), 'reports'], at(ids))).toBe(false);
  });

  it('lays out again when the design was reworked', () => {
    expect(changedALot(['a', 'b', 'c', ...ids.slice(3)], at(ids))).toBe(true);
    expect(changedALot([...ids, 'x', 'y', 'z'], at(ids))).toBe(true);
  });

  it('allows more on a big diagram: a fifth of its blocks', () => {
    const big = Array.from({ length: 20 }, (_, i) => `b${i}`);
    expect(changedALot([...big, 'n1', 'n2', 'n3', 'n4'], at(big))).toBe(false);
    expect(changedALot([...big, 'n1', 'n2', 'n3', 'n4', 'n5', 'n6'], at(big))).toBe(true);
  });

  it('does not count notes or pinned pills as blocks', () => {
    expect(changedALot(ids, { ...at(ids), 'note:warehouse:0': { x: 0, y: 0 }, '@pin:ses': { x: 0, y: 0 }, 'note:ses:1': { x: 0, y: 0 } })).toBe(false);
  });

  it('lays out again when the same blocks were wired up differently', () => {
    const before = ['a>b', 'b>c', 'c>d', 'd>e', 'e>f', 'f>g', 'g>h', 'h>a'];
    expect(changedALot(ids, at(ids), { before, after: [...before.slice(1), 'a>c'] })).toBe(false);
    expect(changedALot(ids, at(ids), { before, after: ['a>c', 'b>d', 'c>e', 'd>f', 'e>g', 'f>h', 'g>a', 'h>b'] })).toBe(true);
  });
});

import { mergeLayout, nodeHeight, nodeWidth } from '../src/core/layout.ts';
import type { Element, Model } from '../src/core/model.ts';

describe('a block added to an arrangement someone kept', () => {
  const el = (id: string, name = id): Element => ({ id, kind: 'component', name, alias: id, req: [], desc: 'does a thing', status: 'proposed' });
  const model = (els: Element[], links: Array<[string, string]>): Model =>
    ({ title: 't', elements: els, links: links.map(([from, to]) => ({ from, to, label: '', proposed: true })), notes: [], groups: [], requirements: [] });
  const rect = (m: Model, l: Record<string, { x: number; y: number }>, id: string) =>
    ({ x: l[id]!.x, y: l[id]!.y, w: nodeWidth(m.elements.find((e) => e.id === id)!.name), h: nodeHeight(m) });
  const overlaps = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const clear = (m: Model, l: Record<string, { x: number; y: number }>, id: string) =>
    m.elements.filter((e) => e.id !== id).every((e) => !overlaps(rect(m, l, id), rect(m, l, e.id)));

  it('does not land on a wide block that sits where it would go', () => {
    // An engine put these off the grid; the block to the right is much wider than a standard one.
    const m = model([el('orders'), el('wide', 'A block with a very long name indeed'), el('refunds')], [['orders', 'wide'], ['orders', 'refunds']]);
    const saved = { orders: { x: 43, y: 57 }, wide: { x: 300, y: 70 } };
    const l = mergeLayout(m, saved);
    expect(l['orders']).toEqual(saved.orders);
    expect(clear(m, l, 'refunds')).toBe(true);
  });

  it('never overlaps anything in a crowded arrangement', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    for (let run = 0; run < 25; run++) {
      const ids = Array.from({ length: 9 }, (_, i) => `b${i}`);
      const els = ids.map((id, i) => el(id, i % 3 ? id : `${id} with a longer name`));
      const saved: Record<string, { x: number; y: number }> = {};
      ids.forEach((id, i) => { saved[id] = { x: 40 + (i % 3) * 260 + Math.round(rnd() * 30), y: 40 + Math.floor(i / 3) * 150 + Math.round(rnd() * 20) }; });
      const m = model([...els, el('n1'), el('n2', 'A newcomer with a long name')],
        [['b0', 'b1'], ['b4', 'n1'], ['n2', Math.floor(rnd() * 9) ? 'b4' : 'b8']]);
      const l = mergeLayout(m, saved);
      for (const id of ids) expect(l[id]).toEqual(saved[id]);
      expect(clear(m, l, 'n1'), `run ${run}: n1`).toBe(true);
      expect(clear(m, l, 'n2'), `run ${run}: n2`).toBe(true);
    }
  });

  it('puts a block that feeds another before it, not after', () => {
    const m = model([el('pay'), el('ship'), el('cart')], [['pay', 'ship'], ['cart', 'pay']]);
    const l = mergeLayout(m, { pay: { x: 400, y: 100 }, ship: { x: 700, y: 100 } });
    expect(l['cart']!.x).toBeLessThan(400);
    expect(clear(m, l, 'cart')).toBe(true);
  });
});
