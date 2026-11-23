/**
 * Lines meet blocks only at their connection points: three on each face (core/connect-points.ts).
 */
import { describe, expect, it } from 'vitest';
import { POINTS, connectionPoints, endEntry, endKey, endsOf, faceOf, snapToPoints } from '../src/core/connect-points.ts';
import type { Geometry, LineShape } from '../src/core/geometry.ts';
import type { Point, Rect } from '../src/core/route.ts';
import { parse } from '../src/core/mermaid.ts';
import { doppelThinned } from '../src/core/auto.ts';

const A: Rect = { x: 0, y: 0, w: 200, h: 80 };
const B: Rect = { x: 0, y: 300, w: 200, h: 80 };
const C: Rect = { x: 400, y: 300, w: 200, h: 80 };
const line = (key: string, from: string, to: string, points: Point[]): LineShape =>
  ({ key, links: [0], from, to, d: '', points, curve: false, both: false, proposed: false, port: false, labels: [] });
const geo = (lines: LineShape[]): Geometry =>
  ({ engine: 'doppel', setting: '', flow: 'TD', boxes: new Map([['a', A], ['b', B], ['c', C]]), pills: [], frames: [], lines, buses: [] } as unknown as Geometry);
const onPoint = (p: Point, b: Rect) => Object.values(connectionPoints(b)).flat().some((q) => Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5);
const orthogonal = (pts: Point[]) => pts.slice(1).every((p, i) => Math.abs(p.x - pts[i]!.x) < 0.5 || Math.abs(p.y - pts[i]!.y) < 0.5);

describe('connection points', () => {
  it('puts three on each face, a quarter, a half and three quarters along it', () => {
    expect(POINTS).toEqual([0.25, 0.5, 0.75]);
    expect(connectionPoints(A).top.map((p) => p.x)).toEqual([50, 100, 150]);
    expect(connectionPoints(A).right.map((p) => p.y)).toEqual([20, 40, 60]);
    expect(faceOf({ x: 120, y: 82 }, A)).toBe('bottom');
    expect(faceOf({ x: 500, y: 500 }, A)).toBeNull();
  });

  it('moves a straight line\'s ends onto points, with a jog when they do not line up', () => {
    const g = snapToPoints(geo([line('ab', 'a', 'b', [{ x: 130, y: 80 }, { x: 130, y: 300 }])]));
    const pts = g.lines[0]!.points;
    expect(onPoint(pts[0]!, A)).toBe(true);
    expect(onPoint(pts[pts.length - 1]!, B)).toBe(true);
    expect(orthogonal(pts)).toBe(true);
    expect(g.lines[0]!.d).not.toBe('');
  });

  it('keeps an elbow route orthogonal, its ends sliding along the faces they leave and enter', () => {
    const g = snapToPoints(geo([line('ac', 'a', 'c', [{ x: 110, y: 80 }, { x: 110, y: 190 }, { x: 470, y: 190 }, { x: 470, y: 300 }])]));
    const pts = g.lines[0]!.points;
    expect(pts[0]).toEqual({ x: 100, y: 80 });
    expect(pts[pts.length - 1]).toEqual({ x: 450, y: 300 });
    expect(orthogonal(pts)).toBe(true);
  });

  it('gives lines on the same face different points while there are free ones', () => {
    const g = snapToPoints(geo([
      line('ab', 'a', 'b', [{ x: 100, y: 80 }, { x: 100, y: 300 }]),
      line('ac', 'a', 'c', [{ x: 105, y: 80 }, { x: 105, y: 190 }, { x: 500, y: 190 }, { x: 500, y: 300 }]),
    ]));
    const starts = g.lines.map((l) => l.points[0]!.x);
    expect(new Set(starts).size).toBe(2);
    for (const x of starts) expect([50, 100, 150]).toContain(x);
  });

  it('lets lines the router drew out of one place share a point, rather than splitting them apart', () => {
    const g = snapToPoints(geo([
      line('ab', 'a', 'b', [{ x: 104, y: 80 }, { x: 104, y: 300 }]),
      line('ac', 'a', 'c', [{ x: 104, y: 80 }, { x: 104, y: 190 }, { x: 500, y: 190 }, { x: 500, y: 300 }]),
    ]));
    expect(g.lines.map((l) => l.points[0]!.x)).toEqual([100, 100]);
  });

  it('leaves a curve, and an end that is not on a block, as drawn', () => {
    const curve = { ...line('ac', 'a', 'c', [{ x: 110, y: 80 }, { x: 470, y: 300 }]), curve: true };
    expect(snapToPoints(geo([curve])).lines[0]).toBe(curve);
    const stub = line('a-out', 'a', 'elsewhere', [{ x: 130, y: 80 }, { x: 130, y: 140 }]);
    const out = snapToPoints(geo([stub])).lines[0]!;
    expect(out.points[0]!.x).toBe(150);
    expect(out.points[out.points.length - 1]!.y).toBe(140);
  });
});

describe('ends the reviewer chose', () => {
  it('are kept in the layout as face and point, and read back', () => {
    const layout = { a: { x: 0, y: 0 }, [endKey('a', 'c', 'from')]: endEntry({ face: 'right', i: 0 }), [endKey('a', 'c', 'to')]: endEntry({ face: 'top', i: 2 }) };
    expect(endsOf(layout)).toEqual(new Map([['a>c:from', { face: 'right', i: 0 }], ['a>c:to', { face: 'top', i: 2 }]]));
  });

  it('draw the link from exactly those points, whatever the routing chose, and keep other lines off them', () => {
    const routed = line('ac', 'a', 'c', [{ x: 110, y: 80 }, { x: 110, y: 190 }, { x: 470, y: 190 }, { x: 470, y: 300 }]);
    const other = line('ab', 'a', 'b', [{ x: 200, y: 22 }, { x: 260, y: 22 }, { x: 260, y: 340 }, { x: 200, y: 340 }]);
    const ends = new Map([['a>c:from', { face: 'right' as const, i: 0 }], ['a>c:to', { face: 'top' as const, i: 2 }]]);
    const g = snapToPoints(geo([routed, other]), ends);
    const pts = g.lines[0]!.points;
    expect(pts[0]).toEqual({ x: 200, y: 20 });
    expect(pts[pts.length - 1]).toEqual({ x: 550, y: 300 });
    expect(orthogonal(pts)).toBe(true);
    expect(pts[1]!.x).toBeGreaterThan(200); // it leaves the right face going right
    expect(g.lines[1]!.points[0]!.y).not.toBe(20); // the chosen point is not shared
  });
});

describe('a block many links fan out of, drawn by hand', () => {
  // SOME/IP with three subscribers in one row: with buses on, the three links are one trunk, which
  // has no ends of its own, so the dots they were drawn to were lost. Ghost mode draws without buses.
  const text = '```mermaid\nflowchart TD\n  SomeIp>SOME/IP event]\n  Door[Door]\n  Seat[Seat]\n  Mirror[Mirror]\n  SomeIp --> Door\n  SomeIp --> Seat\n  SomeIp --> Mirror\n```\n';
  const m = parse(text);
  const layout = { 'some-ip': { x: 300, y: 0 }, door: { x: 0, y: 260 }, seat: { x: 300, y: 260 }, mirror: { x: 600, y: 260 } };
  const o = { ports: new Set<string>(), style: 'elbow' as const, selected: null };

  it('is a bus with merging on, and three lines of its own with it off', () => {
    expect(doppelThinned(m, layout, { ...o, merge: true }).buses.length).toBe(1);
    const plain = doppelThinned(m, layout, { ...o, merge: false });
    expect(plain.buses.length).toBe(0);
    expect(plain.lines.length).toBe(3);
  });

  it('keeps each end on the dot it was drawn to', () => {
    const ends = new Map([['some-ip>door:from', { face: 'left' as const, i: 2 }], ['some-ip>mirror:from', { face: 'right' as const, i: 2 }]]);
    const g = snapToPoints(doppelThinned(m, layout, { ...o, merge: false }), ends);
    const hub = g.boxes.get('some-ip')!;
    const door = g.lines.find((l) => l.to === 'door')!, mirror = g.lines.find((l) => l.to === 'mirror')!;
    expect(door.points[0]).toEqual(connectionPoints(hub).left[2]);
    expect(mirror.points[0]).toEqual(connectionPoints(hub).right[2]);
  });
});
