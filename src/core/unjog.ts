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


/** The shortest a line's run out of a block may become when the block slides towards it. */
const MIN_STUB = 24;
/** Room a sliding block keeps from every other shape. */
const SLIDE_GAP = 16;
/** How far past a block a line's first corner may be and still count as its stub. */
const STUB_ZONE = 24;
/** The shortest run across the flow a label can sit beside. */
const LABEL_BESIDE = 48;
/** How near a label's run another line may come before it is in the label's way. */
const LABEL_CLEAR = 20;

/**
 * Slides columns of blocks along the flow into free space. A layered layout keeps blocks in strict
 * columns, and a column is as wide as its busiest row needs: on the drone's Flight application, Demo
 * mission and Integration tests sat far to the left because six lines into Flight controller ran down
 * the lower half of the gap after them, and the upper half stayed empty. ELK's own compaction would
 * move them but fails on these drawings ("Invalid hitboxes"), so this does it, last columns first.
 * A column moves as one, so its blocks stay lined up (Estimation's Attitude estimator, slid on alone,
 * left its column ragged for nothing), and only where `worth` (the strips elk.ts can then squeeze
 * out) grows: a slide that frees no strip only moves things about.
 *
 * A line into a block comes along whole but for its first point, or, where that crosses more, keeps
 * its route and only its last run, into the block, gets longer. A line out brings its stub (the corner
 * ELK puts just past the block) and its next run gets shorter, never below MIN_STUB, nor below room
 * for its label when that run is the only one that could carry it. A slide is kept only where the
 * blocks land clear of every other block and pill, no other line runs through them, no moved line
 * runs through a block, the lines cross no more than they did, and every label that had a free run
 * still has one. Returns the lines whose route changed.
 */
export function slideAlong(lines: Jogged[], boxes: Map<string, Rect>, layout: Record<string, { x: number; y: number }>,
  pills: ReadonlyMap<string, Rect>, along: Axis, labelLength: (l: Jogged) => number = () => 0, worth: () => number = () => 1): Set<Jogged> {
  const across = other(along);
  const changed = new Set<Jogged>();
  const len = (r: Rect, a: Axis) => (a === 'x' ? r.w : r.h);
  const segs = (pts: Point[]) => pts.slice(1).map((q, i) => [pts[i]!, q] as const);
  const level = (p: Point, q: Point) => Math.abs(p[across] - q[across]) < 0.5;
  const cut = ([a, b]: readonly [Point, Point], [c, d]: readonly [Point, Point]) => {
    const o = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
    return ((d1 > 0.5 && d2 < -0.5) || (d1 < -0.5 && d2 > 0.5)) && ((d3 > 0.5 && d4 < -0.5) || (d3 < -0.5 && d4 > 0.5));
  };
  const crossingsOf = (ls: { points: Point[] }[]) => {
    let n = 0;
    for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) for (const s of segs(ls[i]!.points)) for (const t of segs(ls[j]!.points)) if (cut(s, t)) n++;
    return n;
  };
  const hits = (r: Rect, a: Point, b: Point) => {
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    return x1 > r.x + 1 && x0 < r.x + r.w - 1 && y1 > r.y + 1 && y0 < r.y + r.h - 1;
  };
  const clash = (a: Rect, b: Rect, g: number) => a.x < b.x + b.w + g && a.x + a.w + g > b.x && a.y < b.y + b.h + g && a.y + a.h + g > b.y;
  // Whether a line has a run along the flow with room for its label that no other line comes near.
  const roomy = (own: Jogged, pts: Point[], all: { l: Jogged; points: Point[] }[]) => {
    const want = labelLength(own);
    if (!want) return true;
    return segs(pts).some(([a, b]) => {
      if (!level(a, b) || Math.abs(b[along] - a[along]) < want + 24) return false;
      const lo = Math.min(a[along], b[along]), hi = Math.max(a[along], b[along]), at = a[across];
      const stops = [lo, hi];
      for (const o of all) if (o.l !== own) for (const [c, e] of segs(o.points)) {
        if (level(c, e)) continue;
        const v = c[along];
        if (v > lo && v < hi && Math.max(c[across], e[across]) > at - LABEL_CLEAR && Math.min(c[across], e[across]) < at + LABEL_CLEAR) stops.push(v);
      }
      stops.sort((x, y) => x - y);
      return stops.slice(1).some((v, i) => v - stops[i]! >= want + 24);
    });
  };
  const first = (l: Jogged) => l.points[0]!, last = (l: Jogged) => l.points[l.points.length - 1]!;

  // What one block needs to slide: its lines in and out, how each moves, and how far it may go.
  interface Plan { id: string; box: Rect; ins: Jogged[]; outs: Jogged[]; stubOf: Map<Jogged, number>; tails: Map<Jogged, number>; whole: boolean; canTail: boolean; room: number }
  const planOf = (id: string): Plan | undefined => {
    const box = boxes.get(id)!;
    if (!layout[id]) return undefined;
    const start = box[along], end = box[along] + len(box, along);
    const mine = lines.filter((l) => l.from === id || l.to === id);
    if (!mine.length || mine.some((l) => l.curve || l.from === l.to || l.points.length < 2)) return undefined;
    const ins = mine.filter((l) => l.to === id && Math.abs(last(l)[along] - start) < 1);
    const outs = mine.filter((l) => l.from === id && Math.abs(first(l)[along] - end) < 1);
    // Only a block with lines in at its start and out at its end, and nothing on its sides.
    if (ins.length + outs.length !== mine.length || !ins.length || !outs.length) return undefined;
    let room = Infinity;
    const stubOf = new Map<Jogged, number>();
    for (const l of outs) {
      let k = 1;
      while (k < l.points.length - 1 && l.points[k]![along] - end <= STUB_ZONE + 0.5 && l.points[k]![along] >= end - 0.5) k++;
      const corner = l.points[k - 1]!, q = l.points[k]!;
      if (!level(corner, q) || q[along] < corner[along]) return undefined;
      // A label sits on a run along the flow, or beside one across it.
      const want = labelLength(l) + 24;
      const carries = segs(l.points).some(([a, b], i) => i !== k - 1 && (level(a, b) ? Math.abs(b[along] - a[along]) >= want : Math.abs(b[across] - a[across]) >= LABEL_BESIDE));
      const need = labelLength(l) && !carries ? Math.max(MIN_STUB, want) : MIN_STUB;
      room = Math.min(room, q[along] - corner[along] - need);
      stubOf.set(l, k);
    }
    const tail = (l: Jogged) => { let k = l.points.length - 1; while (k > 1 && start - l.points[k - 1]![along] <= STUB_ZONE + 0.5 && l.points[k - 1]![along] <= start + 0.5) k--; return k; };
    const tails = new Map(ins.map((l) => [l, tail(l)] as const));
    return {
      id, box, ins, outs, stubOf, tails, room,
      whole: ins.every((l) => level(l.points[0]!, l.points[1]!)),
      canTail: ins.every((l) => { const k = tails.get(l)!; return level(l.points[k - 1]!, l.points[k]!); }),
    };
  };

  // Columns: blocks whose spans along the flow overlap, last first.
  const ids = [...boxes.keys()].sort((a, b) => boxes.get(a)![along] - boxes.get(b)![along]);
  const columns: string[][] = [];
  let reach = -Infinity;
  for (const id of ids) {
    const b = boxes.get(id)!;
    if (columns.length && b[along] < reach - 0.5) columns[columns.length - 1]!.push(id);
    else { columns.push([id]); reach = -Infinity; }
    reach = Math.max(reach, b[along] + len(b, along));
  }
  columns.reverse();

  for (const column of columns) {
    const plans = column.map(planOf);
    if (plans.some((p) => !p)) continue;
    const ps = plans as Plan[];
    const inColumn = new Set(column);
    let room = Math.min(...ps.map((p) => p.room));
    for (const p of ps) {
      const end = p.box[along] + len(p.box, along);
      for (const [k, r] of [...boxes, ...pills]) {
        if (inColumn.has(k)) continue;
        if (r[across] < p.box[across] + len(p.box, across) + SLIDE_GAP && r[across] + len(r, across) > p.box[across] - SLIDE_GAP && r[along] >= end) room = Math.min(room, r[along] - end - SLIDE_GAP);
      }
    }
    if (!Number.isFinite(room) || room < 16) continue;
    const before = crossingsOf(lines);
    const others = [...boxes].filter(([k]) => !inColumn.has(k));
    const labelled = lines.filter((l) => ps.some((p) => l.from === p.id || l.to === p.id) && labelLength(l));
    const now = lines.map((l) => ({ l, points: l.points }));
    const hadRoom = labelled.filter((l) => roomy(l, l.points, now));
    const tryAt = (d: number, tail: boolean) => {
      const next = new Map(ps.map((p) => [p.id, { ...p.box, [along]: p.box[along] + d }] as const));
      const moved = new Map<Jogged, Point[]>();
      for (const p of ps) {
        const useTail = tail ? p.canTail : !p.whole;
        if (useTail && !p.canTail) return undefined;
        for (const l of p.ins) { const k = useTail ? p.tails.get(l)! : 1; moved.set(l, (moved.get(l) ?? l.points).map((q, i) => (i < k ? q : { ...q, [along]: l.points[i]![along] + d }))); }
        for (const l of p.outs) { const k = p.stubOf.get(l)!; moved.set(l, (moved.get(l) ?? l.points).map((q, i) => (i < k ? { ...q, [along]: l.points[i]![along] + d } : q))); }
      }
      const trial = lines.map((l) => ({ l, points: moved.get(l) ?? l.points }));
      const landed = [...next.values()];
      const ok = landed.every((n) => others.every(([, r]) => !clash(n, r, SLIDE_GAP)) && [...pills.values()].every((r) => !clash(n, r, SLIDE_GAP)))
        && trial.every(({ l, points }) => moved.has(l) || segs(points).every(([a, b]) => landed.every((n) => !hits(n, a, b))))
        && [...moved].every(([l, pts]) => segs(pts).every(([a, b]) => [...others, ...next].every(([k, r]) => k === l.from || k === l.to || !hits(r, a, b))))
        && crossingsOf(trial) <= before
        && hadRoom.every((l) => roomy(l, moved.get(l) ?? l.points, trial));
      return ok ? { next, moved } : undefined;
    };
    const gain = worth();
    for (let d = Math.floor(room / 8) * 8; d >= 16; d -= 8) {
      const got = tryAt(d, false) ?? tryAt(d, true);
      if (!got) continue;
      const was = { boxes: ps.map((p) => [p.id, boxes.get(p.id)!, layout[p.id]!] as const), lines: [...got.moved.keys()].map((l) => [l, l.points] as const) };
      for (const [id, r] of got.next) { boxes.set(id, r); layout[id] = { ...layout[id]!, [along]: layout[id]![along] + d }; }
      for (const [l, pts] of got.moved) l.points = pts;
      if (worth() >= gain + 8) { for (const l of got.moved.keys()) changed.add(l); break; }
      for (const [id, r, at] of was.boxes) { boxes.set(id, r); layout[id] = at; }
      for (const [l, pts] of was.lines) l.points = pts;
      break;
    }
  }
  return changed;
}
