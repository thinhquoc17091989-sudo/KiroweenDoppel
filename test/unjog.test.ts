/**
 * Straight lines between blocks that are nearly level (core/unjog.ts): ELK left the drone's Flight
 * app and Simulator a few pixels apart, and the line between them stepped in the middle.
 */
import { describe, expect, it } from 'vitest';
import { unjog, type Jogged } from '../src/core/unjog.ts';

const boxes = (more: Array<[string, { x: number; y: number; w: number; h: number }]> = []) => new Map([
  ['app', { x: 0, y: 100, w: 200, h: 80 }],
  ['sim', { x: 400, y: 92, w: 200, h: 80 }],
  ...more,
]);
const z = (from = 'app', to = 'sim'): Jogged => ({ from, to, curve: false, points: [{ x: 200, y: 140 }, { x: 300, y: 140 }, { x: 300, y: 128 }, { x: 400, y: 128 }] });

describe('a line that steps between two blocks facing each other', () => {
  it('is drawn straight, at a height both blocks have', () => {
    const l = z();
    expect(unjog([l], boxes())).toBe(1);
    expect(l.points).toHaveLength(2);
    expect(l.points[0]!.y).toBe(l.points[1]!.y);
    expect(l.points[0]!.x).toBe(200);
    expect(l.points[1]!.x).toBe(400);
  });
  it('keeps its step when the blocks do not face each other', () => {
    const far = new Map([['app', { x: 0, y: 0, w: 200, h: 80 }], ['sim', { x: 400, y: 300, w: 200, h: 80 }]]);
    const l: Jogged = { from: 'app', to: 'sim', curve: false, points: [{ x: 200, y: 40 }, { x: 300, y: 40 }, { x: 300, y: 340 }, { x: 400, y: 340 }] };
    expect(unjog([l], far)).toBe(0);
    expect(l.points).toHaveLength(4);
  });
  it('keeps its step rather than cross another block', () => {
    const l = z();
    expect(unjog([l], boxes([['between', { x: 260, y: 60, w: 80, h: 160 }]]))).toBe(0);
  });
  it('keeps its step rather than run along another line', () => {
    const l = z();
    // Another line already runs level across the whole gap, at every height the two could share.
    const others: Jogged[] = [102, 112, 122, 132, 142, 152, 162].map((y, i) => ({ from: `o${i}`, to: `p${i}`, curve: false, points: [{ x: 150, y }, { x: 450, y }] }));
    expect(unjog([l, ...others], boxes())).toBe(0);
  });
});

import { alignFacing } from '../src/core/unjog.ts';
import { snapToPoints } from '../src/core/connect-points.ts';
import type { Geometry } from '../src/core/geometry.ts';

describe('two linked blocks a few pixels off level', () => {
  // The drone's Flight app and Simulator: 6 px apart, so no connection point of one was level with
  // one of the other, and the snap to points put the step back in every straight line between them.
  const setup = () => {
    const boxes = new Map([['app', { x: 0, y: 100, w: 200, h: 88 }], ['sim', { x: 400, y: 94, w: 200, h: 88 }]]);
    const layout = { app: { x: 0, y: 100 }, sim: { x: 400, y: 94 } };
    const line: Jogged = { from: 'app', to: 'sim', curve: false, points: [{ x: 200, y: 144 }, { x: 300, y: 144 }, { x: 300, y: 138 }, { x: 400, y: 138 }] };
    return { boxes, layout, line };
  };
  it('are lined up, and the line between them stays straight once its ends are on points', () => {
    const { boxes, layout, line } = setup();
    expect(alignFacing([line], boxes, layout).size).toBe(1);
    expect(boxes.get('app')!.y).toBe(boxes.get('sim')!.y);
    expect(layout.app.y).toBe(layout.sim.y); // the layout says where the blocks are drawn
    unjog([line], boxes);
    const g = snapToPoints({ boxes, lines: [{ key: 'l', links: [0], from: 'app', to: 'sim', d: '', points: line.points, curve: false, both: false, proposed: false, port: false, labels: [] }], pills: [], frames: [], buses: [] } as unknown as Geometry);
    const pts = g.lines[0]!.points;
    expect(new Set(pts.map((p) => p.y)).size).toBe(1);
  });
  it('are left as they are when lining up would put one on a third block', () => {
    const { boxes, layout, line } = setup();
    // Both have one line, so the line's target, sim, would move: 6 px down, onto a block just below it.
    boxes.set('below', { x: 400, y: 190, w: 200, h: 88 });
    expect(alignFacing([line], boxes, { ...layout, below: { x: 400, y: 190 } }).size).toBe(0);
    expect(boxes.get('sim')!.y).toBe(94);
  });
  it('are not moved further than a near miss', () => {
    const boxes = new Map([['app', { x: 0, y: 100, w: 200, h: 88 }], ['sim', { x: 400, y: 160, w: 200, h: 88 }]]);
    const line: Jogged = { from: 'app', to: 'sim', curve: false, points: [{ x: 200, y: 144 }, { x: 300, y: 144 }, { x: 300, y: 204 }, { x: 400, y: 204 }] };
    // 60 px apart; the nearest points (app 166, sim 182) are 16 px apart: a near miss, lined up.
    expect(alignFacing([line], boxes, { app: { x: 0, y: 100 }, sim: { x: 400, y: 160 } }).size).toBe(1);
    const far = new Map([['app', { x: 0, y: 100, w: 200, h: 88 }], ['sim', { x: 400, y: 180, w: 200, h: 88 }]]);
    const l2: Jogged = { from: 'app', to: 'sim', curve: false, points: [{ x: 200, y: 166 }, { x: 300, y: 166 }, { x: 300, y: 202 }, { x: 400, y: 202 }] };
    // 80 px apart: the nearest points (app 166, sim 202) are 36 px apart, past a near miss, so nothing moves.
    expect(alignFacing([l2], far, { app: { x: 0, y: 100 }, sim: { x: 400, y: 180 } }).size).toBe(0);
  });
});

import { labelSize, wrapLabel, PORT_LABEL_WRAP, LABEL_WRAP } from '../src/core/geometry.ts';

describe('a label on a line to a context pill', () => {
  // Its room is kept beside the subsystem though it shows only on selection: wrapped narrower, the
  // band it needs is narrower (the drone's Control and navigation: 1130 px to 1057).
  const text = 'position target, position, velocity, yaw';
  it('wraps narrower than other labels, and is drawn as it is sized', () => {
    expect(labelSize([text], true).text.length).toBeLessThanOrEqual(PORT_LABEL_WRAP + Math.round(PORT_LABEL_WRAP * 0.4));
    expect(labelSize([text], true).text.length).toBeLessThan(labelSize([text]).text.length);
    expect(wrapLabel([text], PORT_LABEL_WRAP).length).toBe(labelSize([text], true).lines);
    expect(labelSize([text]).text.length).toBeLessThanOrEqual(LABEL_WRAP + 10);
  });
});
