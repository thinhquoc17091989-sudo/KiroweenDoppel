/**
 * Straight lines between blocks that are nearly level.
 *
 * ELK spreads the lines leaving a block along its side, and places two blocks that face each other
 * a few pixels apart, so a line between them left at one height and arrived at another: out, a
 * short step, on (the drone's Flight app to Simulator, Simulator to Sensing). A reviewer reads the
 * step as a turn that means something. Where the two blocks overlap enough for one straight line
 * to touch both, the line's ends slide along the sides to the same height and it is drawn straight,
 * as long as that line crosses no other block, runs along no other line, and lands nowhere near
 * another line's end. Otherwise it is left as it was.
 */
import type { Point, Rect } from './route.ts';
import { POINTS, slide } from './connect-points.ts';

/** What the pass needs of a line: its ends' boxes and its route. Changed in place. */
export interface Jogged { from: string; to: string; points: Point[]; curve: boolean }

/** How far from a block's corner a line may meet its side. */
const CORNER = 10;
/** How close two lines may run along each other, or two ends sit on one side. */
const APART = 10;

type Axis = 'x' | 'y';
const other = (a: Axis): Axis => (a === 'x' ? 'y' : 'x');
const span = (r: Rect, a: Axis): [number, number] => (a === 'x' ? [r.x, r.x + r.w] : [r.y, r.y + r.h]);
/** Where a box's connection points sit across `a` (connect-points.ts): the only places a line may end. */
const dots = (r: Rect, a: Axis): number[] => POINTS.map((t) => r[a] + (a === 'x' ? r.w : r.h) * t);

/** The route with repeated points and points in the middle of a straight stretch taken out. */
function corners(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue;
    const prev = out[out.length - 2];
    if (last && prev && Math.abs((last.x - prev.x) * (p.y - prev.y) - (last.y - prev.y) * (p.x - prev.x)) < 0.5) { out[out.length - 1] = p; continue; }
    out.push(p);
  }
  return out;
}

/**
 * Straightens the lines it can, in place, and returns how many. `boxes` holds every block and
 * pill by key; a line's `from` and `to` name two of them.
 */
export function unjog(lines: Jogged[], boxes: ReadonlyMap<string, Rect>): number {
  let done = 0;
  for (const line of lines) {
    if (line.curve || line.from === line.to) continue;
    const pts = corners(line.points);
    if (pts.length !== 4) continue;
    const [a, b, c, d] = pts as [Point, Point, Point, Point];
    // Out along one axis, a step across it, on along it again: a Z.
    const along: Axis | null = Math.abs(a.y - b.y) < 0.5 && Math.abs(c.y - d.y) < 0.5 && Math.abs(b.x - c.x) < 0.5 ? 'x'
      : Math.abs(a.x - b.x) < 0.5 && Math.abs(c.x - d.x) < 0.5 && Math.abs(b.y - c.y) < 0.5 ? 'y' : null;
    if (!along) continue;
    const across = other(along);
    const from = boxes.get(line.from), to = boxes.get(line.to);
    if (!from || !to) continue;
    const [f0, f1] = span(from, across), [t0, t1] = span(to, across);
    const lo = Math.max(f0, t0) + CORNER, hi = Math.min(f1, t1) - CORNER;
    if (lo > hi) continue; // they do not face each other: the step is needed
    const at = (p: Point) => p[across];
    // A height where both blocks have a connection point first: there the snap to points keeps it straight.
    const shared = dots(from, across).filter((v) => v >= lo && v <= hi && dots(to, across).some((w) => Math.abs(w - v) < 0.5));
    const choices = [...shared, ...[at(a), at(d), (lo + hi) / 2].map((v) => Math.min(hi, Math.max(lo, v)))];
    const first = a[along], last = d[along];
    const [s0, s1] = first < last ? [first, last] : [last, first];
    const clear = (v: number) => {
      // Through no other block or pill.
      for (const [key, r] of boxes) {
        if (key === line.from || key === line.to) continue;
        const [r0, r1] = span(r, along), [q0, q1] = span(r, across);
        if (v > q0 - 2 && v < q1 + 2 && s1 > r0 && s0 < r1) return false;
      }
      for (const o of lines) {
        if (o === line) continue;
        const op = corners(o.points);
        // Not along another line, the same way.
        for (let i = 1; i < op.length; i++) {
          const p = op[i - 1]!, q = op[i]!;
          if (Math.abs(p[across] - q[across]) > 0.5 || Math.abs(p[across] - v) >= APART) continue;
          if (Math.max(p[along], q[along]) > s0 + 1 && Math.min(p[along], q[along]) < s1 - 1) return false;
        }
        // Not where another line meets the same side.
        for (const end of [op[0], op[op.length - 1]]) {
          if (!end) continue;
          for (const mine of [a, d]) {
            if (Math.abs(end[along] - mine[along]) < 1 && Math.abs(end[across] - v) < APART) return false;
          }
        }
      }
      return true;
    };
    const v = choices.find(clear);
    if (v === undefined) continue;
    const start = { ...a, [across]: v } as Point, end = { ...d, [across]: v } as Point;
    line.points = [start, end];
    done++;
  }
  return done;
}

/** How far apart two facing blocks may be and still be lined up: a near miss, not a design. */
const ALIGN = 16;
/** Room a moved block keeps from every other shape. */
const GAP = 8;

const overlaps = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
const inside = (a: Rect, f: Rect) => a.x >= f.x && a.y >= f.y && a.x + a.w <= f.x + f.w && a.y + a.h <= f.y + f.h;

/**
 * Lines up two linked blocks that face each other a few pixels apart, before unjog straightens the
 * line between them. Straightening alone could not last: every line ends on one of a block's three
 * connection points per side (connect-points.ts), and on two blocks 6 px apart no point of one is
 * level with a point of the other, so the renderer put the step back (the drone's Flight app and
 * Simulator). With their centres level, and every block the same height, their points line up.
 *
 * The block with fewer lines moves, at most ALIGN, and only where it lands clear of every other
 * block, pill and frame title and stays inside the frame it was in. Its lines' ends, and the
 * stretch that leaves each, slide with it, so every route stays square. `boxes` and `layout` are
 * changed in place; returns the lines whose route changed.
 */
export function alignFacing(lines: Jogged[], boxes: Map<string, Rect>, layout: Record<string, { x: number; y: number }>,
  obstacles: readonly Rect[] = [], frames: readonly Rect[] = []): Set<Jogged> {
  const changed = new Set<Jogged>();
  const moved = new Set<string>();
  const degree = (id: string) => lines.filter((l) => l.from === id || l.to === id).length;
  for (const line of lines) {
    if (line.curve || line.from === line.to) continue;
    const a = boxes.get(line.from), b = boxes.get(line.to);
    if (!a || !b || !layout[line.from] || !layout[line.to]) continue;
    // Facing: apart along one axis, side by side across it.
    const along: Axis | null = a.x + a.w <= b.x || b.x + b.w <= a.x ? 'x' : a.y + a.h <= b.y || b.y + b.h <= a.y ? 'y' : null;
    if (!along) continue;
    const across = other(along);
    // The smallest move that puts a connection point of one level with one of the other (centres,
    // or one's upper point with the other's lower: Simulator and Sensing on the drone, 50 px apart).
    let delta = Infinity;
    for (const p of dots(a, across)) for (const q of dots(b, across)) if (Math.abs(q - p) < Math.abs(delta)) delta = q - p;
    if (Math.abs(delta) < 0.5 || Math.abs(delta) > ALIGN) continue;
    // The block with fewer lines moves; of two the same, the one the line goes to.
    const [id, by] = degree(line.from) < degree(line.to) ? [line.from, delta] : [line.to, -delta];
    if (moved.has(id) || moved.has(id === line.from ? line.to : line.from)) continue;
    const box = boxes.get(id)!;
    const next: Rect = { ...box, [across]: box[across] + by };
    const clear = [...boxes].every(([k, r]) => k === id || !overlaps(next, r, GAP))
      && obstacles.every((r) => !overlaps(next, r, GAP))
      && frames.every((f) => !inside(box, f) || inside(next, f));
    if (!clear) continue;
    boxes.set(id, next);
    layout[id] = { ...layout[id]!, [across]: layout[id]![across] + by };
    moved.add(id);
    // Its lines' ends go with it: on the faces across the move they slide; on the faces along it
    // the stem simply grows or shrinks, staying straight.
    for (const l of lines) {
      if (l.curve || (l.from !== id && l.to !== id)) continue;
      let pts = l.points;
      for (const atStart of [true, false]) {
        if ((atStart ? l.from : l.to) !== id || pts.length < 2) continue;
        const end = atStart ? pts[0]! : pts[pts.length - 1]!;
        const onSide = Math.abs(end[along] - box[along]) < 1 || Math.abs(end[along] - (box[along] + (along === 'x' ? box.w : box.h))) < 1;
        if (onSide) pts = slide(pts, atStart, across, end[across] + by);
        else {
          const i = atStart ? 0 : pts.length - 1;
          pts = pts.map((p, k) => (k === i ? { ...p, [across]: p[across] + by } : p));
        }
      }
      if (pts !== l.points) { l.points = pts; changed.add(l); }
    }
  }
  return changed;
}

