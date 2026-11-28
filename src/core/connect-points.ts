/**
 * Every block has connection points: three on each face, at a quarter, a half and three quarters of
 * it. A line meets a block only at one of them.
 *
 * The engines place a line's ends wherever its route happens to meet a box, so two lines on the same
 * face could meet it a few pixels apart, or anywhere along it, and nothing on the block said where a
 * line may attach. Drawing by hand made that matter: the reviewer drags a link from a point on the
 * block, and the drawn line should come back to the same kind of place.
 *
 * So, once a drawing is made, each line end on a block is moved along its face to the nearest point.
 * Ends the router drew at one place (a fan out of one exit) share that point; ends it drew apart get
 * points of their own while the face has one free, so lines are never merged that were not. The route stays orthogonal:
 * the end, and the stub that leaves it, slide together; a straight line gets a jog halfway so both of
 * its ends can land on points. Curves, buses and lines to context pills are left as drawn.
 */
import type { Geometry, LineShape } from './geometry.ts';
import type { LabelSpot } from './labels.ts';
import { toPath, type Point, type Rect } from './route.ts';

export type Face = 'top' | 'right' | 'bottom' | 'left';

/** Where the points sit along a face, as a fraction of its length. */
export const POINTS = [0.25, 0.5, 0.75] as const;

/** The connection points of a box, per face: what the canvas draws as dots, and where lines may end. */
export function connectionPoints(b: Rect): Record<Face, Point[]> {
  return {
    top: POINTS.map((t) => ({ x: b.x + b.w * t, y: b.y })),
    bottom: POINTS.map((t) => ({ x: b.x + b.w * t, y: b.y + b.h })),
    left: POINTS.map((t) => ({ x: b.x, y: b.y + b.h * t })),
    right: POINTS.map((t) => ({ x: b.x + b.w, y: b.y + b.h * t })),
  };
}

// ------------------------------------------------------------------ ends the reviewer chose

/**
 * A link the reviewer drew from one dot to another keeps those dots: drawn from exactly there,
 * whatever the routing would have chosen, and never moved by it. Kept with the arrangement in the
 * layout (`@end:<from>><to>:from|to`), like a pinned pill, since it is how the diagram is drawn
 * and not what it says.
 */
export const END_PREFIX = '@end:';
export interface PinnedEnd { face: Face; i: number }
const FACES: Face[] = ['top', 'right', 'bottom', 'left'];
export const endKey = (from: string, to: string, side: 'from' | 'to'): string => `${END_PREFIX}${from}>${to}:${side}`;
/** As a layout entry: the face as x, the point along it as y. */
export const endEntry = (p: PinnedEnd): { x: number; y: number } => ({ x: FACES.indexOf(p.face), y: p.i });
/** The chosen ends in a layout, keyed `<from>><to>:from|to`. */
export function endsOf(layout: Record<string, { x: number; y: number }>): Map<string, PinnedEnd> {
  const out = new Map<string, PinnedEnd>();
  for (const [k, v] of Object.entries(layout)) {
    if (!k.startsWith(END_PREFIX)) continue;
    const face = FACES[v.x];
    if (face && v.y >= 0 && v.y < POINTS.length) out.set(k.slice(END_PREFIX.length), { face, i: v.y });
  }
  return out;
}

/** Which way a line leaves a face. */
const NORMAL: Record<Face, Point> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
/** How far a line runs straight out of its face before it turns. */
const STUB = 18;

/** A route between two chosen points: straight out of each face, then one or two turns between. */
function pinnedRoute(p: Point, fp: Face, q: Point, fq: Face): Point[] {
  const a = { x: p.x + NORMAL[fp].x * STUB, y: p.y + NORMAL[fp].y * STUB };
  const b = { x: q.x + NORMAL[fq].x * STUB, y: q.y + NORMAL[fq].y * STUB };
  const ha = fp === 'left' || fp === 'right', hb = fq === 'left' || fq === 'right';
  let mid: Point[];
  if (ha && hb) { const mx = (a.x + b.x) / 2; mid = [{ x: mx, y: a.y }, { x: mx, y: b.y }]; }
  else if (!ha && !hb) { const my = (a.y + b.y) / 2; mid = [{ x: a.x, y: my }, { x: b.x, y: my }]; }
  else if (ha) mid = [{ x: b.x, y: a.y }];
  else mid = [{ x: a.x, y: b.y }];
  return simplify([p, a, ...mid, b, q]);
}

/** A label for a route drawn here: beside the middle of its longest run. */
function labelOn(pts: Point[]): LabelSpot {
  let best = 0, len = -1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const d = Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
    if (d > len) { len = d; best = i; }
  }
  const a = pts[best]!, b = pts[best + 1]!;
  const vertical = Math.abs(a.x - b.x) < 0.5;
  return vertical ? { x: a.x + 6, y: (a.y + b.y) / 2, anchor: 'start' } : { x: (a.x + b.x) / 2, y: a.y - 6, anchor: 'middle' };
}

/** How far from a face a line end may be and still count as meeting it: arrowheads stop short. */
const TOUCH = 10;

/** The face of `b` that `p` sits on, or null when it is not on the box (a stub's far end, a pill). */
export function faceOf(p: Point, b: Rect): Face | null {
  const within = (v: number, lo: number, hi: number) => v >= lo - TOUCH && v <= hi + TOUCH;
  const d: Array<[Face, number]> = [];
  if (within(p.x, b.x, b.x + b.w)) d.push(['top', Math.abs(p.y - b.y)], ['bottom', Math.abs(p.y - (b.y + b.h))]);
  if (within(p.y, b.y, b.y + b.h)) d.push(['left', Math.abs(p.x - b.x)], ['right', Math.abs(p.x - (b.x + b.w))]);
  const best = d.filter(([, v]) => v <= TOUCH).sort((a, z) => a[1] - z[1])[0];
  return best ? best[0] : null;
}

/** Interior points that lie on a straight run add nothing, and would stop an end from sliding. */
function simplify(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const a = out[out.length - 2], b = out[out.length - 1];
    if (b && Math.abs(b.x - p.x) < 0.5 && Math.abs(b.y - p.y) < 0.5) continue;
    if (a && b && ((Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - p.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - p.y) < 0.5))) out.pop();
    out.push({ ...p });
  }
  return out;
}

/**
 * Slides one end of an orthogonal route along `axis` to `to`, with the points that share its
 * coordinate, so every segment stays horizontal or vertical. When the whole route shares it (a
 * straight line), a jog is put in halfway, so the far end does not move with it.
 */
export function slide(pts: Point[], atStart: boolean, axis: 'x' | 'y', to: number): Point[] {
  const p = atStart ? pts : [...pts].reverse();
  const v = p[0]![axis];
  if (Math.abs(v - to) < 0.5) return pts;
  let k = 0;
  while (k + 1 < p.length && Math.abs(p[k + 1]![axis] - v) < 0.5) k++;
  let out: Point[];
  if (k >= p.length - 1) {
    const other = axis === 'x' ? 'y' : 'x';
    const mid = (p[0]![other] + p[p.length - 1]![other]) / 2;
    const at = (a: number, o: number): Point => (axis === 'x' ? { x: a, y: o } : { x: o, y: a });
    out = [{ ...p[0]!, [axis]: to }, at(to, mid), at(v, mid), ...p.slice(1)];
  } else {
    out = p.map((q, i) => (i <= k ? { ...q, [axis]: to } : q));
  }
  return atStart ? out : out.reverse();
}

/**
 * Points for ends along one face, keeping their order: `alongs` and `slots` both ascending, the
 * index of the slot for each end. Ends that were at one place share a point; others share only as
 * a last resort (as few as the face's points force), and then the least distance moved decides.
 */
function inOrder(alongs: number[], slots: number[]): number[] {
  const SHARE = 1e6;
  const n = alongs.length, m = slots.length;
  const cost = alongs.map(() => slots.map(() => Infinity));
  const back = alongs.map(() => slots.map(() => -1));
  slots.forEach((v, j) => { cost[0]![j] = Math.abs(v - alongs[0]!); });
  for (let i = 1; i < n; i++) {
    for (let j = 0; j < m; j++) {
      for (let k = 0; k <= j; k++) {
        const share = k === j ? (Math.abs(alongs[i]! - alongs[i - 1]!) < 1 ? 0 : SHARE) : 0;
        const c = cost[i - 1]![k]! + share + Math.abs(slots[j]! - alongs[i]!);
        if (c < cost[i]![j]!) { cost[i]![j] = c; back[i]![j] = k; }
      }
    }
  }
  const out = new Array<number>(n);
  let j = cost[n - 1]!.indexOf(Math.min(...cost[n - 1]!));
  for (let i = n - 1; i >= 0; i--) { out[i] = j; j = back[i]![j]!; }
  return out;
}

export function snapToPoints(g: Geometry, ends: ReadonlyMap<string, PinnedEnd> = new Map()): Geometry {
  // The ends the reviewer chose are taken first, so no other line is given their points.
  const pinned = (l: LineShape) => ({ from: ends.get(`${l.from}>${l.to}:from`), to: ends.get(`${l.from}>${l.to}:to`) });
  const pinnedAt = new Map<string, Set<number>>();
  for (const l of g.lines) {
    const pin = pinned(l);
    for (const [side, p] of [['from', pin.from], ['to', pin.to]] as const) {
      if (!p) continue;
      const k = `${side === 'from' ? l.from : l.to}:${p.face}`;
      pinnedAt.set(k, (pinnedAt.get(k) ?? new Set()).add(p.i));
    }
  }
  // Every face's ends get their points together, in the order the router had them along the face:
  // handed out one line at a time, nearest free point first, a fourth line on a face with three
  // points was sent to whichever was left, at the far end, and ran back under the block across
  // the others ("door events" on an ELK-drawn inner diagram). Ends at one place (a fan out of one
  // exit) share a point; others share only when the face has more ends than points.
  const simple = g.lines.map((l) => (l.points.length >= 2 ? simplify(l.points) : l.points));
  const faces = new Map<string, { slots: number[]; ends: Array<{ id: string; along: number }> }>();
  g.lines.forEach((l, n) => {
    if (l.points.length < 2) return;
    const pin = pinned(l);
    if (l.curve && !pin.from && !pin.to) return;
    for (const atStart of [true, false]) {
      if (atStart ? pin.from : pin.to) continue;
      const key = atStart ? l.from : l.to;
      const b = g.boxes.get(key);
      const end = atStart ? simple[n]![0]! : simple[n]![simple[n]!.length - 1]!;
      const face = b ? faceOf(end, b) : null;
      if (!b || !face) continue;
      const flat = face === 'top' || face === 'bottom';
      const k = `${key}:${face}`;
      const pins = pinnedAt.get(k);
      const at = faces.get(k) ?? { slots: connectionPoints(b)[face].map((pt, i) => (pins?.has(i) ? Number.NaN : flat ? pt.x : pt.y)).filter((v) => !Number.isNaN(v)), ends: [] };
      at.ends.push({ id: `${n}:${atStart}`, along: flat ? end.x : end.y });
      faces.set(k, at);
    }
  });
  const assigned = new Map<string, number>();
  for (const { slots, ends: es } of faces.values()) {
    if (!slots.length) continue;
    const sorted = [...es].sort((a, z) => a.along - z.along);
    const pick = inOrder(sorted.map((e) => e.along), slots);
    sorted.forEach((e, i) => assigned.set(e.id, slots[pick[i]!]!));
  }
  const lines = g.lines.map((l, n): LineShape => {
    if (l.points.length < 2) return l;
    const pin = pinned(l);
    if (l.curve && !pin.from && !pin.to) return l;
    let pts = simple[n]!;
    for (const atStart of [true, false]) {
      const key = atStart ? l.from : l.to;
      const b = g.boxes.get(key);
      if (!b) continue;
      const end = atStart ? pts[0]! : pts[pts.length - 1]!;
      const face = faceOf(end, b);
      if (!face) continue;
      const axis = face === 'top' || face === 'bottom' ? 'x' : 'y';
      if (!(atStart ? pin.from : pin.to)) pts = slide(pts, atStart, axis, assigned.get(`${n}:${atStart}`) ?? end[axis]);
    }
    if (pin.from || pin.to) {
      // Drawn from the chosen point (or points) exactly: straight out of the face, then across.
      const a = g.boxes.get(l.from), z = g.boxes.get(l.to);
      const endOf = (b: Rect | undefined, p: PinnedEnd | undefined, at: Point): [Point, Face] | null => {
        if (p && b) return [connectionPoints(b)[p.face][p.i]!, p.face];
        const f = b ? faceOf(at, b) : null;
        return f ? [at, f] : null;
      };
      const s = endOf(a, pin.from, pts[0]!), t = endOf(z, pin.to, pts[pts.length - 1]!);
      if (s && t) {
        const route = pinnedRoute(s[0], s[1], t[0], t[1]);
        return { ...l, points: route, d: toPath(route), curve: false, ...(l.labels.length ? { labelAt: labelOn(route) } : {}) };
      }
    }
    return { ...l, points: pts, d: toPath(pts) };
  });
  return { ...g, lines };
}
