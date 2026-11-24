/**
 * The spread layout (core/spread.ts): a diagram drawn across the screen the way a designer
 * arranges it, and Auto choosing it where it reads better than a column (core/auto.ts).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from '../src/core/mermaid.ts';
import { spread } from '../src/core/spread.ts';
import { candidates } from '../src/core/auto.ts';
import { doppelGeometry } from '../src/core/geometry.ts';
import { nodeWidth } from '../src/core/layout.ts';

const diagram = (body: string[]) => parse(['# d', '```mermaid', 'flowchart TD', ...body.map((l) => `  ${l}`), '```', ''].join('\n'));

// The firmware overview a designer arranged by hand: Runtime and CAN call each other.
const ECU = diagram([
  'Sim[/Simulation scenario/]', 'Runtime[Runtime]', 'Can[CAN communication]', 'Door[Door control]', 'Io[IO HAL]',
  'Sim -->|init, 1 ms tick, CPU load| Runtime', 'Sim -->|CMD_DOOR frames, status frames| Can', 'Sim --> Io',
  'Runtime -->|poll rx, publish status| Can', 'Can -->|CAN activity, read mode| Runtime',
  'Runtime -->|button toggle, door opened| Door', 'Can -->|lock, unlock, clear fault| Door',
  'Runtime -->|pop input events| Io', 'Door -->|motor pins, siren| Io', 'Can -->|critical section| Io',
]);
// Kiro's sketch from a brief: a chain of four, then two.
const BLE = diagram([
  'Phone[[Phone App]]', 'Gw[BLE Unlock Gateway]', 'Auth[Unlock Authenticator]', 'Mgr[Unlock Manager]', 'Log[(Unlock Attempt Log)]', 'Door[[Door Control ECU]]',
  'Phone -->|BLE unlock request| Gw', 'Gw -->|credential check| Auth', 'Auth -->|auth result| Mgr', 'Mgr -->|log attempt| Log', 'Mgr -->|unlock command| Door',
]);
const ECUS = ['Door', 'Seat', 'Mirror', 'Light', 'Climate', 'Window', 'Wiper'];
const FAN = diagram(['App[/Driver App/]', 'Gw[Central Gateway]', ...ECUS.flatMap((n) => [`${n}[${n} ECU]`, `Gw --> ${n}`]), 'App -->|commands| Gw']);
const centre = (m: ReturnType<typeof parse>, l: ReturnType<typeof spread>, id: string) => l[id]!.x + nodeWidth(m.elements.find((e) => e.id === id)!.name) / 2;
const WIDE = { w: 1400, h: 820 };
const o = { ports: new Set<string>(), style: 'elbow' as const, merge: true };

describe('the spread layout', () => {
  it('puts two blocks that call each other side by side, their caller centred above and what they feed below', () => {
    const l = spread(ECU);
    expect(l.runtime!.y).toBe(l.can!.y);
    expect(l.sim!.y).toBeLessThan(l.runtime!.y);
    expect(l.door!.y).toBeGreaterThan(l.runtime!.y);
    expect(l.io!.y).toBeGreaterThan(l.door!.y);
    const between = (centre(ECU, l, 'runtime') + centre(ECU, l, 'can')) / 2;
    expect(Math.abs(centre(ECU, l, 'sim') - between)).toBeLessThan(40);
    expect(Math.abs(centre(ECU, l, 'door') - between)).toBeLessThan(40);
    // Wide enough apart for the label on the line between them.
    expect(l.can!.x - (l.runtime!.x + nodeWidth('Runtime'))).toBeGreaterThanOrEqual(150);
  });

  it('folds a chain across, snaking back on the next row', () => {
    const l = spread(BLE);
    expect(l.phone!.y).toBe(l.gw!.y);
    expect(l.phone!.x).toBeLessThan(l.gw!.x);
    expect(l.auth!.y).toBe(l.mgr!.y);
    expect(l.auth!.y).toBeGreaterThan(l.gw!.y);
    expect(l.mgr!.x).toBeLessThan(l.auth!.x); // back the other way
    expect(Math.abs(centre(BLE, l, 'auth') - centre(BLE, l, 'gw'))).toBeLessThan(20); // under where the row ended
    expect(l.log!.y).toBe(l.door!.y);
    expect(l.log!.y).toBeGreaterThan(l.mgr!.y);
  });

  it('wraps a wide fan, each block of the second row under a gap of the first', () => {
    const l = spread(FAN);
    const rows = [...new Set(ECUS.map((n) => l[n.toLowerCase()]!.y))].sort((a, b) => a - b);
    expect(rows).toHaveLength(2);
    const top = ECUS.map((n) => n.toLowerCase()).filter((id) => l[id]!.y === rows[0]).sort((a, b) => l[a]!.x - l[b]!.x);
    const low = ECUS.map((n) => n.toLowerCase()).filter((id) => l[id]!.y === rows[1]);
    expect([top.length, low.length]).toEqual([4, 3]);
    for (const id of low) {
      const c = centre(FAN, l, id);
      expect(top.every((t) => c < l[t]!.x || c > l[t]!.x + nodeWidth(FAN.elements.find((e) => e.id === t)!.name))).toBe(true);
    }
  });

  it('runs a bus trunk clear of the row standing between the hub and its peers', () => {
    const l = spread(FAN);
    const g = doppelGeometry(FAN, l, { ...o, selected: null });
    for (const bus of g.buses) {
      const y = bus.trunk[0].y;
      for (const b of g.boxes.values()) expect(y > b.y && y < b.y + b.h && bus.trunk[0].x < b.x + b.w && bus.trunk[1].x > b.x).toBe(false);
    }
  });

  it('is what Auto draws a peer pair and a chain with on a wide screen', async () => {
    expect((await candidates(ECU, o, WIDE))[0]!.geometry.setting).toMatch(/spread/);
    expect((await candidates(BLE, o, WIDE))[0]!.geometry.setting).toMatch(/spread/);
  });

  it('is left out where it reads worse: a dense web keeps another engine\'s drawing', async () => {
    const dense = parse(readFileSync('samples/layout-cases/order-platform.md', 'utf8'));
    expect((await candidates(dense, o, WIDE))[0]!.geometry.setting).not.toMatch(/spread/);
  });
});
