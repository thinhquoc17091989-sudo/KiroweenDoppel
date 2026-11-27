/**
 * Routing one line of a flow between boxes already placed, by ELK's rules, for layouts ELK did
 * not route: a node moved by hand (render-dynamic.ts, keepElk) and a state machine drawn round its
 * main cycle (flow-elk.ts, ringLayout).
 */
import { labelExtent, LABEL_LINE, type Anchor, type FlowEdge, type FlowRoute, type FlowShape, type Point, type Rect } from './flow.ts';

type Side = 'N' | 'S' | 'E' | 'W';
const sidePoint = (b: Rect, side: Side) => (side === 'N' ? { x: b.x + b.w / 2, y: b.y } : side === 'S' ? { x: b.x + b.w / 2, y: b.y + b.h }
  : side === 'E' ? { x: b.x + b.w, y: b.y + b.h / 2 } : { x: b.x, y: b.y + b.h / 2 });

/**
 * One line routed the way ELK draws them: a decision's branch leaves from its point (down, right,
 * then left, in the order the file gives them), anything else from any side, bottom first, and
 * comes in at the top if it can. Every pair of sides is joined by a short stub out of each and an
 * L or a Z between; the route kept is the one that passes through no shape (its own included),
 * then the one with the fewest bends and the shortest run.
 */
/** A stretch of a line already drawn: what the next line should not run along, and better not cross. */
export type Segment = readonly [Point, Point];

/** What running along (a lot) or across (a little) the lines already drawn costs a route. */
function sharing(pts: readonly Point[], taken: readonly Segment[]): number {
  let cost = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!, b = pts[k]!;
    for (const [c, d] of taken) {
      const aH = Math.abs(a.y - b.y) < 1, cH = Math.abs(c.y - d.y) < 1;
      if (aH && cH && Math.abs(a.y - c.y) < 6) {
        const over = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
        if (over > 4) cost += 400;
      } else if (!aH && !cH && Math.abs(a.x - c.x) < 6) {
        const over = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
        if (over > 4) cost += 400;
      } else if (aH !== cH) {
        const [h1, h2, v1, v2] = aH ? [a, b, c, d] : [c, d, a, b];
        const crosses = v1.x > Math.min(h1.x, h2.x) + 2 && v1.x < Math.max(h1.x, h2.x) - 2 && h1.y > Math.min(v1.y, v2.y) + 2 && h1.y < Math.max(v1.y, v2.y) - 2;
        if (crosses) cost += 25;
      }
    }
  }
  return cost;
}

/**
 * How many lines already meet each side of each node (`id:side`): the next one meets it a little
 * along, not at the same point, so two lines on one side stay two (pass the same map to every call).
 */
export type SideUse = Map<string, number>;
const along = (b: Rect, side: Side, k: number) => {
  const p = sidePoint(b, side);
  const step = (side === 'N' || side === 'S' ? b.w : b.h) / 5;
  const off = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * step;
  return side === 'N' || side === 'S' ? { x: p.x + off, y: p.y } : { x: p.x, y: p.y + off };
};

export function routeLike(i: number, edges: FlowEdge[], boxes: Map<string, Rect>, shape: Map<string, FlowShape>, taken: readonly Segment[] = [], use: SideUse = new Map()): FlowRoute {
  const e = edges[i]!;
  const a = boxes.get(e.from)!, b = boxes.get(e.to)!;
  const nth = edges.slice(0, i).filter((x) => x.from === e.from).length;
  const outs: Side[] = shape.get(e.from) === 'diamond' ? [(['S', 'E', 'W'] as const)[nth] ?? 'S'] : ['S', 'E', 'W', 'N'];
  // A decision's points are its branches' (down, right, left, as many as it has): a line coming in
  // takes the top, or a point no branch leaves from, never the one a branch does.
  const branches = edges.filter((x) => x.from === e.to).length;
  const ins: Side[] = shape.get(e.to) === 'diamond'
    ? (['N', 'E', 'W'] as const).filter((side) => side === 'N' || !(['S', 'E', 'W'] as const).slice(0, branches).includes(side))
    : ['N', 'W', 'E', 'S'];
  const dir = (side: Side) => (side === 'N' ? { x: 0, y: -1 } : side === 'S' ? { x: 0, y: 1 } : side === 'E' ? { x: 1, y: 0 } : { x: -1, y: 0 });
  const STUB = 16;
  const inside = (q: Point, p2: Point, r: Rect, pad: number) => {
    const lo = { x: Math.min(q.x, p2.x), y: Math.min(q.y, p2.y) }, hi = { x: Math.max(q.x, p2.x), y: Math.max(q.y, p2.y) };
    return hi.x > r.x - pad && lo.x < r.x + r.w + pad && hi.y > r.y - pad && lo.y < r.y + r.h + pad;
  };
  const clear = (pts: Point[]) => pts.slice(1).every((p2, k) => {
    const q = pts[k]!;
    const stub = k === 0 || k === pts.length - 2;
    for (const [id, r] of boxes) {
      const own = id === e.from || id === e.to;
      if (own && stub) continue; // the stub leaves (or reaches) its own shape at its edge
      if (inside(q, p2, r, own ? -1 : 4)) return false;
    }
    return true;
  });
  const tidy = (pts: Point[]) => pts.filter((p2, k) => {
    const q = pts[k - 1], n = pts[k + 1];
    if (!q || !n) return true;
    return !((q.x === p2.x && p2.x === n.x) || (q.y === p2.y && p2.y === n.y));
  });
  // The sides that face each other are preferred: a line from a state above-left of another leaves
  // downward or rightward, whichever way the other mostly lies, and comes in on the side facing back.
  const dx = (b.x + b.w / 2) - (a.x + a.w / 2), dy = (b.y + b.h / 2) - (a.y + a.h / 2);
  const faceOut: Side = Math.abs(dx) > Math.abs(dy) * 1.3 ? (dx > 0 ? 'E' : 'W') : dy >= 0 ? 'S' : 'N';
  const faceIn: Side = ({ N: 'S', S: 'N', E: 'W', W: 'E' } as const)[faceOut];
  let best: { pts: Point[]; cost: number; out: Side; into: Side } | null = null;
  for (const out of outs) for (const into of ins) {
    const s = along(a, out, use.get(`${e.from}:${out}`) ?? 0), t = along(b, into, use.get(`${e.to}:${into}`) ?? 0);
    const d1 = dir(out), d2 = dir(into);
    const p1 = { x: s.x + d1.x * STUB, y: s.y + d1.y * STUB }, p4 = { x: t.x + d2.x * STUB, y: t.y + d2.y * STUB };
    for (const mid of [[{ x: p4.x, y: p1.y }], [{ x: p1.x, y: p4.y }],
      [{ x: p1.x, y: (p1.y + p4.y) / 2 }, { x: p4.x, y: (p1.y + p4.y) / 2 }],
      [{ x: (p1.x + p4.x) / 2, y: p1.y }, { x: (p1.x + p4.x) / 2, y: p4.y }]]) {
      // Checked before the straight runs are merged: merged, a run back through the line's own
      // shape became its first stretch, which is allowed to touch that shape.
      const raw = [s, p1, ...mid, p4, t];
      if (!clear(raw)) continue;
      const pts = tidy(raw);
      const run = pts.slice(1).reduce((n, p2, k) => n + Math.abs(p2.x - pts[k]!.x) + Math.abs(p2.y - pts[k]!.y), 0);
      const cost = run + (pts.length - 2) * 40 + (out === faceOut || outs.length === 1 ? 0 : 200) + (into === faceIn ? 0 : 200) + sharing(pts, taken);
      if (!best || cost < best.cost) best = { pts, cost, out, into };
    }
  }
  // Nothing clear: round the outside on the right, which crosses no shape.
  const far = Math.max(...[...boxes.values()].map((r) => r.x + r.w)) + 24;
  const back = sidePoint(a, 'E'), home = sidePoint(b, 'E');
  const points = best?.pts ?? [back, { x: far, y: back.y }, { x: far, y: home.y }, home];
  if (best) {
    use.set(`${e.from}:${best.out}`, (use.get(`${e.from}:${best.out}`) ?? 0) + 1);
    use.set(`${e.to}:${best.into}`, (use.get(`${e.to}:${best.into}`) ?? 0) + 1);
  }
  const first = points[0]!, second = points[1] ?? first;
  const longest = points.slice(1).map((p2, k) => [points[k]!, p2] as const).sort((x, y) => (Math.abs(y[1].x - y[0].x) + Math.abs(y[1].y - y[0].y)) - (Math.abs(x[1].x - x[0].x) + Math.abs(x[1].y - x[0].y)))[0]!;
  const label = !e.label ? undefined : shape.get(e.from) === 'diamond'
    ? { text: e.label, x: first.x + (second.x > first.x ? 8 : second.x < first.x ? -8 : 6), y: first.y + (second.y > first.y ? 14 : -6), anchor: (second.x < first.x ? 'end' : 'start') as Anchor }
    : { text: e.label, x: (longest[0].x + longest[1].x) / 2 + (longest[0].x === longest[1].x ? 6 : 0), y: (longest[0].y + longest[1].y) / 2 - (longest[0].y === longest[1].y ? 5 : 0), anchor: (longest[0].x === longest[1].x ? 'start' : 'middle') as Anchor };
  return { edge: i, points, ...(label ? { label } : {}) };
}


/** A label's box as dynLabel draws it (11px text). */
const labelRect = (l: { text: string; x: number; y: number; anchor: Anchor }): Rect => {
  const { chars, lines } = labelExtent(l.text);
  const w = chars * 6.1;
  return { x: l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - w : l.x - w / 2, y: l.y - 11, w, h: 14 + (lines - 1) * LABEL_LINE };
};
const meets = (a: Rect, b: Rect, pad = 2) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/**
 * Each label moved, when it sits on a node or on a label placed before it, to the first free spot
 * along its own line: beside the middle of each stretch, the longest first, either side.
 */
export function placeLabels(routes: FlowRoute[], boxes: ReadonlyMap<string, Rect>): void {
  const placed: Rect[] = [];
  // Nor across a line, its own included: two lines side by side (assign and rebalance, both into Assigned) each
  // keep their label on their own outer side.
  const stretchBox = ([p, q]: readonly [Point, Point]): Rect => ({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) });
  const lines = routes.map((r) => r.points.slice(1).map((q, k) => stretchBox([r.points[k]!, q])));
  const free = (r: Rect, own: number) => ![...boxes.values()].some((b) => meets(r, b, 4)) && !placed.some((p) => meets(r, p))
    && !lines.some((ls) => ls.some((b) => meets(r, b, 1)));
  for (const [n, route] of routes.entries()) {
    const l = route.label;
    if (!l) continue;
    if (free(labelRect(l), n)) { placed.push(labelRect(l)); continue; }
    const stretches = route.points.slice(1).map((p, k) => [route.points[k]!, p] as const)
      .sort((x, y) => (Math.abs(y[1].x - y[0].x) + Math.abs(y[1].y - y[0].y)) - (Math.abs(x[1].x - x[0].x) + Math.abs(x[1].y - x[0].y)));
    let spot: typeof l | null = null;
    // Halfway along each stretch first, then a quarter and three quarters of the way: two lines
    // side by side (assign and rebalance, both into Assigned) put their labels one above the other.
    for (const [p, q] of stretches) {
      const flat = Math.abs(p.y - q.y) < 1;
      for (const f of [0.5, 0.25, 0.75]) {
        const mx = p.x + (q.x - p.x) * f, my = p.y + (q.y - p.y) * f;
        const options = flat
          ? [{ ...l, x: mx, y: my - 5, anchor: 'middle' as const }, { ...l, x: mx, y: my + 15, anchor: 'middle' as const }]
          : [{ ...l, x: mx + 6, y: my + 4, anchor: 'start' as const }, { ...l, x: mx - 6, y: my + 4, anchor: 'end' as const }];
        spot = options.find((o) => free(labelRect(o), n)) ?? null;
        if (spot) break;
      }
      if (spot) break;
    }
    if (spot) route.label = spot;
    placed.push(labelRect(route.label!));
  }
}
