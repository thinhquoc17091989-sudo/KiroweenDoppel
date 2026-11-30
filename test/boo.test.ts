/**
 * Boo (src/core/boo.ts): ignored it only wanders; chased it flees; chased for over two seconds it
 * haunts once; working near it, not closing in, never adds up to a chase.
 */
import { describe, expect, it } from 'vitest';
import { BOO, newBoo, stepBoo, type Boo } from '../src/core/boo';

const box = { w: 800, h: 600 };
const steady = () => 0.5; // no wobble: each step says what the rule does
const run = (b: Boo, ms: number, pointer: (b: Boo, t: number) => { x: number; y: number } | null) => {
  let haunts = 0;
  for (let t = 0; t < ms; t += 16) { const r = stepBoo(b, 16, box, pointer(b, t), steady); b = r.boo; if (r.haunt) haunts++; }
  return { b, haunts };
};

describe('Boo', () => {
  it('only wanders when left alone, inside its box, and never haunts', () => {
    const { b, haunts } = run(newBoo(box, steady), 20_000, () => null);
    expect(haunts).toBe(0);
    expect(b.speed).toBe(BOO.wander);
    expect(b.x).toBeGreaterThanOrEqual(BOO.size);
    expect(b.x).toBeLessThanOrEqual(box.w - BOO.size);
    expect(b.y).toBeGreaterThanOrEqual(BOO.size);
    expect(b.y).toBeLessThanOrEqual(box.h - BOO.size);
  });

  it('flees from a pointer that comes near, picking up speed smoothly', () => {
    let b = { ...newBoo(box, steady), x: 400, y: 300 };
    const first = stepBoo(b, 16, box, { x: 350, y: 300 }, steady).boo;
    expect(first.speed).toBeLessThan(BOO.flee); // no snap to full speed
    for (let i = 0; i < 20; i++) b = stepBoo(b, 16, box, { x: b.x - 50, y: 300 }, steady).boo;
    expect(b.x).toBeGreaterThan(400); // away from the pointer on its left
    expect(b.speed).toBeGreaterThan(BOO.flee * 0.9);
  });

  it('haunts once when chased for over two seconds, then calms', () => {
    // The pointer keeps closing in, a little behind it, wherever it runs.
    const chase = (b: Boo, t: number) => ({ x: b.x - Math.max(20, 120 - t / 20), y: b.y });
    const short = run({ ...newBoo(box, steady), x: 400, y: 300 }, BOO.CHASE_MS - 300, chase);
    expect(short.haunts).toBe(0);
    const long = run({ ...newBoo(box, steady), x: 400, y: 300 }, BOO.CHASE_MS + 500, chase);
    expect(long.haunts).toBe(1);
    expect(long.b.angry).toBeGreaterThan(0);
  });

  it('does not count working near it without closing in', () => {
    // The pointer sits still beside it, as when someone edits a block next to it.
    const { haunts } = run({ ...newBoo(box, steady), x: 400, y: 300 }, 5_000, () => ({ x: 400, y: 300 + BOO.near - 10 }));
    expect(haunts).toBe(0);
  });
});

describe('Boo, a chase', () => {
  const box = { w: 800, h: 600 };
  const steady = () => 0.5;
  it('counts while the pointer keeps moving toward it, even without gaining', () => {
    // The pointer follows 100 px behind, always moving toward it, never closer (room to run: no wall).
    const open = { w: 5000, h: 600 };
    let b = { ...newBoo(open, steady), x: 400, y: 300 };
    let haunts = 0;
    for (let t = 0; t < BOO.CHASE_MS + 400; t += 16) {
      const p = { x: b.x - 100 + Math.cos(t / 200) * 2, y: b.y };
      const r = stepBoo(b, 16, open, p, steady); b = r.boo; if (r.haunt) haunts++;
    }
    expect(haunts).toBe(1);
  });
  it('does not count a pointer passing by beside it', () => {
    // Moving across, never toward it.
    let b = { ...newBoo(box, steady), x: 400, y: 300 };
    let haunts = 0;
    for (let t = 0; t < 5000; t += 16) { const r = stepBoo(b, 16, box, { x: (t / 5) % 800, y: b.y - 120 }, steady); b = r.boo; if (r.haunt) haunts++; }
    expect(haunts).toBe(0);
  });
});

describe('Boo, nosy', () => {
  const box = { w: 900, h: 700 };
  const steady = () => 0.5;
  it('circles a target that needs a look and pokes it now and then', () => {
    let b = { ...newBoo(box, steady), x: 100, y: 100 };
    const target = { x: 450, y: 350, r: 60 };
    let pokes = 0, near = 0;
    for (let t = 0; t < 10_000; t += 16) {
      const r = stepBoo(b, 16, box, null, steady, target); b = r.boo; if (r.poke) pokes++;
      if (t > 4000 && Math.abs(Math.hypot(b.x - target.x, b.y - target.y) - (target.r + BOO.orbitGap)) < 20) near++;
    }
    expect(pokes).toBeGreaterThanOrEqual(2);
    expect(near).toBeGreaterThan(300); // most of the last six seconds on its circle round the target
  });
  it('still runs from a pointer while nosy', () => {
    let b = { ...newBoo(box, steady), x: 400, y: 300 };
    let pokes = 0;
    for (let i = 0; i < 20; i++) { const r = stepBoo(b, 16, box, { x: b.x - 50, y: b.y }, steady, { x: 600, y: 300, r: 40 }); b = r.boo; if (r.poke) pokes++; }
    expect(b.speed).toBeGreaterThan(BOO.flee * 0.9);
    expect(pokes).toBe(0);
  });
});
