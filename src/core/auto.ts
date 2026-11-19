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
import { doppelGeometry, extentOfGeometry, labelShown, labelSize, type Geometry, type GeometryOptions } from './geometry.ts';
import { labelBox } from './labels.ts';
import { withoutPorts } from './ports.ts';
import type { Point, Rect } from './route.ts';

export type EngineChoice = 'auto' | 'elk' | 'doppel';

export interface Metrics {
  crossings: number;
  /** Lines that leave the area the blocks occupy: they go round the outside of the diagram. */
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
}

export interface Candidate { geometry: Geometry; layout: Layout; metrics: Metrics; score: number }

/** The pane a diagram is fitted into, less anything floating over its left side. */
export interface FitPane extends Pane { inset?: number }

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A curve's control points as a polyline, so it can be measured like any other line. */
function flat(points: Point[], curve: boolean): Point[] {
  if (!curve || points.length < 4 || (points.length - 1) % 3 !== 0) return points;
  const out = [points[0]!];
  for (let i = 0; i + 3 < points.length; i += 3) {
    const [p0, p1, p2, p3] = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!];
    for (let t = 0.1; t <= 1.0001; t += 0.1) {
      const u = 1 - t;
      out.push({
        x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
      });
    }
  }
  return out;
}

/** How a drawing reads, in numbers. */
export function measure(m: Model, g: Geometry, pane: FitPane): Metrics {
  const lines = g.lines.filter((l) => l.from !== l.to);
  const segs = lines.map((l) => { const p = flat(l.points, l.curve); return p.slice(1).map((q, i) => [p[i]!, q] as const); });
  const side = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const cross = (a: Point, b: Point, c: Point, e: Point) => {
    const d1 = side(a, b, c), d2 = side(a, b, e), d3 = side(c, e, a), d4 = side(c, e, b);
    return ((d1 > 0.5 && d2 < -0.5) || (d1 < -0.5 && d2 > 0.5)) && ((d3 > 0.5 && d4 < -0.5) || (d3 < -0.5 && d4 > 0.5));
  };
  let crossings = 0, overlap = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const shareEnd = lines[i]!.from === lines[j]!.from || lines[i]!.to === lines[j]!.to;
      for (const [a, b] of segs[i]!) for (const [c, e] of segs[j]!) {
        if (cross(a, b, c, e)) crossings++;
        if (shareEnd) continue; // a fork or a merge is meant to share its stretch
        if (Math.abs(a.y - b.y) < 1 && Math.abs(c.y - e.y) < 1 && Math.abs(a.y - c.y) < 4) {
          overlap += Math.max(0, Math.min(Math.max(a.x, b.x), Math.max(c.x, e.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, e.x)));
        }
        if (Math.abs(a.x - b.x) < 1 && Math.abs(c.x - e.x) < 1 && Math.abs(a.x - c.x) < 4) {
          overlap += Math.max(0, Math.min(Math.max(a.y, b.y), Math.max(c.y, e.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, e.y)));
        }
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

  const labels = g.lines.filter((l) => l.labelAt && labelShown(l, m, null))
    .map((l) => labelBox(labelSize(l.labels).text, l.labelAt!, l.labels.length));
  let labelClash = 0;
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) if (hit(labels[i]!, labels[j]!)) labelClash++;
    for (const { box } of blocks) if (hit(labels[i]!, box)) labelClash++;
  }

  const shapes = [...blocks.map((b) => b.box), ...g.frames.map((f) => f.box)];
  const x0 = Math.min(...shapes.map((b) => b.x)), y0 = Math.min(...shapes.map((b) => b.y));
  const x1 = Math.max(...shapes.map((b) => b.x + b.w)), y1 = Math.max(...shapes.map((b) => b.y + b.h));
  const wraps = lines.filter((l) => l.points.some((p) => p.x < x0 - 4 || p.y < y0 - 4 || p.x > x1 + 4 || p.y > y1 + 4)).length;

  const ext = extentOfGeometry(g);
  const w = Math.max(MIN_VIEW.w, (ext?.w ?? 0) + 80), h = Math.max(MIN_VIEW.h, (ext?.h ?? 0) + 80);
  const scale = Math.min(MAX_SCALE, (pane.w - (pane.inset ?? 0)) / w, pane.h / h);
  return { crossings, wraps, overlap: Math.round(overlap), corners, through, labelClash, scale };
}

/**
 * One number per drawing, higher is better. Size counts until names are readable (life size)
 * and not beyond. After that, every way a reader can lose a line costs something, weighted by
 * how badly it misleads: a line round the outside worst, then a line through a block.
 */
export function scoreOf(t: Metrics): number {
  return Math.min(1, t.scale) - 0.03 * t.crossings - 0.1 * t.wraps - 0.05 * t.through - 0.03 * t.labelClash
    - 0.002 * t.corners - 0.0005 * t.overlap;
}

/** Doppel's own engine, both ways round. */
function doppelCandidates(m: Model, o: GeometryOptions): { geometry: Geometry; layout: Layout }[] {
  const inner = withoutPorts(m, o.ports);
  const lr = arrangeAll(inner);
  const layouts = inner.links.length ? [lr, topDown(inner, lr)] : [lr];
  return layouts.map((layout) => ({ layout, geometry: doppelGeometry(m, layout, { ...o, selected: null }) }));
}

async function elkCandidates(m: Model, o: GeometryOptions): Promise<{ geometry: Geometry; layout: Layout }[]> {
  // Loaded only when wanted: it is the largest thing Doppel ships after Mermaid.
  const { elkGeometry, ELK_SETTINGS } = await import('./elk.ts');
  const out = [];
  for (const s of ELK_SETTINGS) out.push(await elkGeometry(m, { ...o, selected: null }, s));
  return out;
}

/** Every candidate for the engines asked for, measured and scored, best first. */
export async function candidates(m: Model, o: GeometryOptions, pane: FitPane, engine: EngineChoice = 'auto'): Promise<Candidate[]> {
  const raw = [
    ...(engine !== 'elk' ? doppelCandidates(m, o) : []),
    ...(engine !== 'doppel' && m.elements.length ? await elkCandidates(m, o) : []),
  ];
  return raw.map((c) => { const metrics = measure(m, c.geometry, pane); return { ...c, metrics, score: scoreOf(metrics) }; })
    // A tie keeps the earlier candidate: Doppel's own, then ELK in a fixed order.
    .map((c, i) => ({ c, i })).sort((a, b) => (b.c.score - a.c.score) || (a.i - b.i)).map(({ c }) => c);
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
