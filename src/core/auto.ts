/**
 * Auto: lay a diagram out several ways, measure each drawing, and keep the best.
 *
 * No engine wins everywhere. On Kiro's diagrams ELK cut crossings from 44 to 4 but drew
 * everything smaller, and on meeting-room-booking it sent two lines round the outside where
 * Doppel's own engine sent none. So both engines, in both directions, are candidates, and the
 * choice is made by measuring the actual drawings — the same way the mockups were judged —
 * rather than by deciding in advance which engine is better.
 *
 * Doppel's own layout is always a candidate, so Auto can never draw a diagram worse than it
 * was drawn before Auto existed.
 */
import type { Model } from './model.ts';
import { arrangeAll, topDown, type Layout } from './layout.ts';
import { MAX_SCALE, MIN_VIEW, type Pane } from './fit.ts';
import { doppelGeometry, extentOfGeometry, labelShown, labelSize, seatPills, type Geometry, type GeometryOptions } from './geometry.ts';
import { labelBox, labelTrouble } from './labels.ts';
import { pinsOf, withoutPorts } from './ports.ts';
import { addStubs, chooseStubs, isDense, MAX_STUB_SHARE, withoutLinks } from './stubs.ts';
import { flatten, type Point, type Rect } from './route.ts';

export type EngineChoice = 'auto' | 'elk' | 'doppel';

export interface Metrics {
  crossings: number;
  /** Lines that go round an end of the diagram: above its first blocks or past its last, along the flow. */
  wraps: number;
  /** Length, in diagram units, of unrelated lines running along each other. */
  overlap: number;
  corners: number;
  /** Lines passing through a block that is not one of their ends. */
  through: number;
  /** Labels covering another label or a block. */
  labelClash: number;
  /** How large it will be drawn in the pane: 1 is life size. */
  scale: number;
  /** Square-cornered lines with a slanted stretch: a router fault, and it reads as one. */
  skew: number;
  /** Lines drawn as a pair of lettered connectors instead of in full. */
  stubs: number;
  /** Length that lines from the same block, or into it, are drawn on top of each other. */
  shared: number;
  /** Lines running in a lane beside the blocks, across the flow: a line that skips levels. */
  lanes: number;
}

export interface Candidate { geometry: Geometry; layout: Layout; metrics: Metrics; score: number }

/** One engine's drawing, and how to draw the same diagram again the same way without some links. */
interface Raw {
  geometry: Geometry;
  layout: Layout;
  redo(m: Model, o: GeometryOptions): Promise<{ geometry: Geometry; layout: Layout }>;
}

/** The pane a diagram is fitted into, less anything floating over its left side. */
export interface FitPane extends Pane { inset?: number }

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A curve's control points as a polyline (see route.ts). */
export const flat = flatten;

/** How a drawing reads, in numbers. */
export function measure(m: Model, g: Geometry, pane: FitPane): Metrics {
  // Stubs are short by design and cross nothing worth counting; the whole lines are measured.
  const lines = g.lines.filter((l) => l.from !== l.to && !l.stub);
  const segs = lines.map((l) => { const p = flat(l.points, l.curve); return p.slice(1).map((q, i) => [p[i]!, q] as const); });
  const side = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const cross = (a: Point, b: Point, c: Point, e: Point) => {
    const d1 = side(a, b, c), d2 = side(a, b, e), d3 = side(c, e, a), d4 = side(c, e, b);
    return ((d1 > 0.5 && d2 < -0.5) || (d1 < -0.5 && d2 > 0.5)) && ((d3 > 0.5 && d4 < -0.5) || (d3 < -0.5 && d4 > 0.5));
  };
  let crossings = 0, overlap = 0, shared = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const shareEnd = lines[i]!.from === lines[j]!.from || lines[i]!.to === lines[j]!.to;
      for (const [a, b] of segs[i]!) for (const [c, e] of segs[j]!) {
        if (cross(a, b, c, e)) crossings++;
        let along = 0;
        if (Math.abs(a.y - b.y) < 1 && Math.abs(c.y - e.y) < 1 && Math.abs(a.y - c.y) < 4) {
          along += Math.max(0, Math.min(Math.max(a.x, b.x), Math.max(c.x, e.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, e.x)));
        }
        if (Math.abs(a.x - b.x) < 1 && Math.abs(c.x - e.x) < 1 && Math.abs(a.x - c.x) < 4) {
          along += Math.max(0, Math.min(Math.max(a.y, b.y), Math.max(c.y, e.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, e.y)));
        }
        // A fork or a merge is meant to share a stretch, but not a whole column: four lines
        // from one block drawn on top of each other down the side read as one line.
        if (shareEnd) shared += along; else overlap += along;
      }
    }
  }
  const corners = lines.reduce((s, l) => s + (l.curve ? 0 : Math.max(0, l.points.length - 2)), 0);

  const blocks = [...g.boxes.entries()].map(([key, box]) => ({ key, box })).concat(g.pills.map((p) => ({ key: p.key, box: p.box })));
  let through = 0;
  lines.forEach((l, i) => {
    for (const { key, box: b } of blocks) {
      if (key === l.from || key === l.to) continue;
      const inside = segs[i]!.some(([p, q]) => [0.25, 0.5, 0.75].some((t) => {
        const x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t;
        return x > b.x + 2 && x < b.x + b.w - 2 && y > b.y + 2 && y < b.y + b.h - 2;
      }));
      if (inside) through++;
    }
  });

  // Labels against labels, blocks, and lines running through them.
  const polylines = g.lines.map((l) => flatten(l.points, l.curve));
  // A connector's letter sits inside its own circle; it is the circle, not a label in the way.
  const labels = g.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.labelAt && !l.connector && labelShown(l, m, null))
    .map(({ l, i }) => ({ box: labelBox(labelSize(l.labels).text, l.labelAt!, labelSize(l.labels).lines), line: i }));
  // A label with no place found is as bad as one in the way: a compact drawing must not win by
  // having left its labels out.
  const unplaced = g.lines.filter((l) => !l.labelAt && l.labels.length && l.from !== l.to && labelShown(l, m, null)).length;
  // Connector circles are in the way of a label as much as a block is.
  const circles = g.lines.filter((l) => l.connector).map((l) => {
    const c = l.connector!;
    return { x: c.x - c.r, y: c.y - c.r, w: 2 * c.r, h: 2 * c.r };
  });
  const labelClash = labelTrouble(labels, [...blocks.map((b) => b.box), ...circles], polylines) + unplaced;

  const shapes = [...blocks.map((b) => b.box), ...g.frames.map((f) => f.box)];
  const x0 = Math.min(...shapes.map((b) => b.x)), y0 = Math.min(...shapes.map((b) => b.y));
  const x1 = Math.max(...shapes.map((b) => b.x + b.w)), y1 = Math.max(...shapes.map((b) => b.y + b.h));
  // Going round an end of the diagram is a loop a reader has to trace; a lane down the side,
  // which is how a layered drawing takes a line past the levels it skips, is not. On the clinic
  // overview, two such lanes cost a drawing with no crossings the choice, to one with two.
  const td = g.flow === 'TD';
  const pastEnd = (p: Point) => (td ? p.y < y0 - 4 || p.y > y1 + 4 : p.x < x0 - 4 || p.x > x1 + 4);
  const pastSide = (p: Point) => (td ? p.x < x0 - 4 || p.x > x1 + 4 : p.y < y0 - 4 || p.y > y1 + 4);
  const wraps = lines.filter((l) => l.points.some(pastEnd)).length;
  const lanes = lines.filter((l) => !l.points.some(pastEnd) && l.points.some(pastSide)).length;

  const ext = extentOfGeometry(g);
  const w = Math.max(MIN_VIEW.w, (ext?.w ?? 0) + 80), h = Math.max(MIN_VIEW.h, (ext?.h ?? 0) + 80);
  const scale = Math.min(MAX_SCALE, (pane.w - (pane.inset ?? 0)) / w, pane.h / h);
  const skew = lines.filter((l) => !l.curve && l.points.some((p, i) => i > 0
    && Math.abs(p.x - l.points[i - 1]!.x) > 0.5 && Math.abs(p.y - l.points[i - 1]!.y) > 0.5)).length;
  const stubs = g.lines.filter((l) => l.stub === 'out').length;
  return { crossings, wraps, overlap: Math.round(overlap), corners, through, labelClash, scale, skew, stubs, shared: Math.round(shared), lanes };
}

/**
 * One number per drawing, higher is better. Size counts until names are readable (life size)
 * and not beyond. After that, every way a reader can lose a line costs something, weighted by
 * how badly it misleads: a line round the outside worst, then a line through a block.
 *
 * Two weights come from a clinic overview Kiro drew, where Doppel's drawing won on size alone
 * over an ELK one with fewer crossings and nothing overlapping. Lines running along each other
 * for a whole column read as one line, so overlap costs four times what it did; and a slanted
 * stretch on a square-cornered line, which nothing used to count, costs as much as a line
 * round the outside. A connector costs a little: it is still one more thing to look up, so one
 * is used only where it removes more than a crossing's worth of trouble. A crossing costs well
 * over twice a connector: reviewers asked for letters rather than lines through each other. Lines from one block
 * on top of each other cost a fifth of unrelated ones: a short shared start is how a fork
 * looks, but on that overview they shared 1833 units, two whole columns.
 */
export function scoreOf(t: Metrics): number {
  return Math.min(1, t.scale) - 0.05 * t.crossings - 0.1 * t.wraps - 0.05 * t.through - 0.03 * t.labelClash
    - 0.002 * t.corners - 0.002 * t.overlap - 0.1 * (t.skew ?? 0) - 0.02 * (t.stubs ?? 0) - 0.0004 * (t.shared ?? 0)
    - 0.02 * (t.lanes ?? 0);
}

/** Doppel's own engine, both ways round. */
function doppelCandidates(m: Model, o: GeometryOptions): Raw[] {
  const draw = (mm: Model, oo: GeometryOptions, down: boolean) => {
    const inner = withoutPorts(mm, oo.ports);
    const lr = arrangeAll(inner);
    const layout = down ? topDown(inner, lr) : lr;
    return { layout, geometry: doppelGeometry(mm, layout, { ...oo, selected: null }) };
  };
  const ways = withoutPorts(m, o.ports).links.length ? [false, true] : [false];
  return ways.map((down) => ({ ...draw(m, o, down), redo: async (mm, oo) => draw(mm, oo, down) }));
}

async function elkCandidates(m: Model, o: GeometryOptions): Promise<Raw[]> {
  // Loaded only when wanted: it is the largest thing Doppel ships after Mermaid.
  const { elkGeometry, ELK_SETTINGS } = await import('./elk.ts');
  const out: Raw[] = [];
  for (const s of ELK_SETTINGS) {
    out.push({ ...(await elkGeometry(m, { ...o, selected: null }, s)), redo: (mm, oo) => elkGeometry(mm, { ...oo, selected: null }, s) });
  }
  return out;
}

/**
 * The same drawing with its worst lines as stubs, laid out again without them (stubs.ts).
 * Only on a dense diagram, and only with "fewer lines" on; otherwise the drawing as it is.
 */
async function thinned(m: Model, o: GeometryOptions, c: Raw): Promise<Array<{ geometry: Geometry; layout: Layout }>> {
  if (!o.merge) return [c];
  const without = async (drop: Set<number>) => {
    const { model, back } = withoutLinks(m, drop);
    // The ports stay ports: one whose every line became a stub simply gets no pill, while still
    // being kept out of the subsystem's own blocks.
    const again = await c.redo(model, o);
    return { layout: again.layout, geometry: addStubs(m, again.geometry, back, drop) };
  };
  const out: Array<{ geometry: Geometry; layout: Layout }> = [];
  const travel = isDense(m) ? chooseStubs(c.geometry, (l) => flat(l.points, l.curve)) : new Set<number>();
  // On a dense diagram the far-travelling lines always become connectors ("fewer lines").
  out.push(travel.size ? await without(travel) : c);
  // And, on any diagram, the drawing with its crossing lines as connectors, as one more
  // candidate: kept only when it scores better, which the cost of each connector decides.
  // Laid out again without them, other lines can start crossing or go round the outside
  // instead (on the clinic overview, two went round both edges), so it repeats on each new
  // drawing until nothing crosses or wraps, or a third of the lines are connectors.
  const pick = (g: Geometry) => new Set([
    ...chooseStubs(g, (l) => flat(l.points, l.curve), 'crossing'),
    ...chooseStubs(g, (l) => flat(l.points, l.curve), 'travel'),
  ]);
  const limit = Math.ceil(m.links.length * MAX_STUB_SHARE);
  let drop = new Set([...travel, ...chooseStubs(c.geometry, (l) => flat(l.points, l.curve), 'crossing')]);
  if (drop.size > travel.size && drop.size <= limit) {
    let now = await without(drop);
    for (let round = 0; round < 3; round++) {
      const next = new Set([...drop, ...pick(now.geometry)]);
      if (next.size === drop.size || next.size > limit) break;
      drop = next;
      now = await without(drop);
    }
    out.push(now);
  }
  return out;
}

/** Every candidate for the engines asked for, measured and scored, best first. */
export async function candidates(m: Model, o: GeometryOptions, pane: FitPane, engine: EngineChoice = 'auto'): Promise<Candidate[]> {
  const raw = [
    ...(engine !== 'elk' ? doppelCandidates(m, o) : []),
    ...(engine !== 'doppel' && m.elements.length ? await elkCandidates(m, o) : []),
  ];
  // ELK's cycle-breaking settings often agree on a diagram with no cycles, and a duplicate
  // would only repeat the connector passes below, each a full layout again, for nothing.
  const seen = new Set<string>();
  const distinct = raw.filter((c) => {
    const key = `${c.geometry.setting}|${JSON.stringify(c.layout)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const drawn = [];
  for (const c of distinct) drawn.push(...(await thinned(m, o, c)));
  // Measured as it will be drawn: with its pills on the frame's edge (seatPills).
  return drawn.map((c) => {
    const geometry = seatPills(m, c.geometry, o.ports, new Map(), o.style);
    const metrics = measure(m, geometry, pane);
    return { geometry, layout: c.layout, metrics, score: scoreOf(metrics) };
  })
    // A tie keeps the earlier candidate: Doppel's own, then ELK in a fixed order.
    .map((c, i) => ({ c, i })).sort((a, b) => (b.c.score - a.c.score) || (a.i - b.i)).map(({ c }) => c);
}

/**
 * Doppel's own drawing at these positions, with the same connectors as before when `keep` is
 * given (a drag must not make the letters vanish and every long line come back), or with
 * connectors chosen afresh on a dense diagram. Used for layouts someone arranged by hand.
 */
export function doppelThinned(m: Model, layout: Layout, o: GeometryOptions, keep?: ReadonlySet<number>): Geometry {
  const seat = (g: Geometry) => seatPills(m, g, o.ports, pinsOf(layout), o.style);
  const full = doppelGeometry(m, layout, o);
  if (!o.merge) return seat(full);
  const drop = keep ?? (isDense(m) ? chooseStubs(full, (l) => flat(l.points, l.curve)) : new Set<number>());
  if (!drop.size) return seat(full);
  const { model, back } = withoutLinks(m, drop);
  return seat(addStubs(m, doppelGeometry(model, layout, o), back, drop));
}

/** True when every one of the subsystem's own blocks is exactly where this layout puts it. */
export function sameLayout(m: Model, ports: ReadonlySet<string>, a: Layout, b: Layout): boolean {
  return withoutPorts(m, ports).elements.every((e) => {
    const p = a[e.id], q = b[e.id];
    return !!p && !!q && p.x === q.x && p.y === q.y;
  });
}

/**
 * The candidate a saved layout came from, if any. Pressing Arrange saves the winning layout's
 * positions; on the next visit this finds the same drawing again, lines and all, instead of
 * drawing ELK's positions with Doppel's lines. A layout someone dragged matches nothing, and
 * is drawn by Doppel's engine exactly where they left it.
 */
export async function matchSaved(m: Model, saved: Layout, o: GeometryOptions, pane: FitPane): Promise<Candidate | null> {
  const all = await candidates(m, o, pane, 'elk');
  return all.find((c) => sameLayout(m, o.ports, c.layout, saved)) ?? null;
}
