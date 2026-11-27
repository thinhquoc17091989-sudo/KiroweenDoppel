/**
 * Top-to-bottom layered layout and orthogonal routing for the two graph-shaped dynamic
 * dialects: activity diagrams and state machines.
 *
 * The first cut of the dynamic renderer ranked the nodes, centred each rank as a row and
 * then drew every edge as a straight line between two box centres. That is wrong in three
 * ways that compound, and all three were visible in the first screenshot of a real file:
 *
 *  1. An edge that skips a rank (a decision's "no" branch jumping straight to the end
 *     node) was drawn as one long diagonal, so it ran *through* whatever sat in the ranks
 *     between — a line crossing a diamond reads as touching it.
 *  2. Rows were centred independently of each other, so nothing pulled a branch's target
 *     under the branch it belongs to, and edges crossed for no reason.
 *  3. Every label was dropped at its edge's midpoint, so a decision's guards piled up in
 *     the same few pixels under the diamond and read as one smear of text.
 *
 * The fix is the standard layered-graph method, with the axes turned so a rank is a row
 * (a flow reads downward, unlike the static dialect's left-to-right columns):
 *
 *  - **rank** with `rankByLongestPath`, the same pass the static layout uses;
 *  - **expand** every edge spanning more than one rank into a chain of dummy nodes, one
 *    per rank it crosses, so the route has somewhere of its own to be and the ordering
 *    and separation passes below keep it clear of the real boxes (fixes 1);
 *  - **order** each row by the barycentre of its neighbours, sweeping up and down, so
 *    connected things line up and crossings drop (fixes 2);
 *  - **place** by relaxing each node toward the mean of its neighbours and then pushing
 *    the row apart again, which cannot leave an overlap behind it;
 *  - **route** along the dummy chain with right angles only, leaving a decision at the
 *    diamond vertex that faces its target;
 *  - **label** a branch next to where it leaves its source rather than at the midpoint,
 *    which is both the UML convention and the only placement that stays readable when
 *    three guards leave the same diamond (fixes 3).
 *
 * Ties break on declaration order at every step, so the same file always lays out
 * identically — a diagram that reshuffled itself between openings would make any visual
 * comparison with the approved version worthless.
 *
 * Idea borrowed from a prior in-house diagram editor's activity auto-layout, as an idea
 * only per the origin rule in steering/product.md; this implementation shares no code
 * with it. Pure geometry, no DOM: the drawing lives in src/ui/render-dynamic.ts.
 */
import { rankByLongestPath } from './rank.ts';

export type FlowShape = 'box' | 'diamond' | 'dot';

export interface FlowNode {
  id: string;
  w: number;
  h: number;
  shape: FlowShape;
}

export interface FlowEdge {
  from: string;
  to: string;
  label?: string;
}

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Anchor = 'start' | 'middle' | 'end';

export interface FlowLabel {
  text: string;
  x: number;
  y: number;
  anchor: Anchor;
}

export interface FlowRoute {
  /** Index into the edge list handed in, so the caller can recover its own edge data. */
  edge: number;
  /** A shared exit, drawn from the frame round its states rather than from one of them. */
  fromFrame?: boolean;
  points: Point[];
  label?: FlowLabel;
}

export interface FlowLayout {
  /** Real nodes only — the dummies that carry long routes are not drawable. */
  boxes: Map<string, Rect>;
  /** Frames round states whose shared exits are drawn once, from the frame (core/state-fold.ts). */
  frames?: Array<Rect & { label: string }>;
  routes: FlowRoute[];
  /** Everything the drawing occupies, labels included, before any margin. */
  bounds: Rect;
}

/** Clear space between one row's boxes and the next, before label widening. */
const ROW_GAP = 86;
/** Clear space between two boxes in the same row. */
const COL_GAP = 56;
/** A through-route is a line, not a box, so it needs less room beside its neighbours — but
 *  not as little as it first got: three long edges heading for the same target ran down in a
 *  bundle a few pixels apart and read as one thick line rather than three separate paths. */
const DUMMY_GAP = 44;
/** A sideways step smaller than this is not worth a pair of bends, so the route carries the
 *  offset on instead of jogging. See where it is used for what that fixes. */
const MIN_JOG = 14;
/** How far a line stands off a box before it turns. */
const STUB = 18;
/** How far outside the content a back edge (a loop) runs. */
const LANE = 40;
/** Spacing between two back edges that have to share the same side. */
const LANE_STEP = 18;
/** How far a self-loop stands out from the box it loops on. */
const SELF_LOOP_W = 42;

/**
 * A line's label in a behaviour view as it is drawn: a long one over several lines of about 26
 * characters, broken between words (the drone's "arming delay 500 ms, RTH switch, position ok,
 * home valid" ran half across the drawing on one line). The layout sizes it and the page draws it
 * by these same lines.
 */
export const LABEL_WRAP = 26;
export const LABEL_LINE = 13;
export function labelLines(text: string): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > LABEL_WRAP) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [text];
}
/** How many characters wide, and how many lines high, a label is drawn. */
export const labelExtent = (text: string) => { const lines = labelLines(text); return { chars: Math.max(...lines.map((l) => l.length)), lines: lines.length }; };

/** Roughly how wide a caption will be drawn. A per-character estimate, not a text metric —
 *  good enough to open a row gap and to keep two captions off each other. */
export function labelWidth(text: string): number {
  return text ? text.length * 6.4 + 10 : 0;
}

const LABEL_H = 15;

function labelRect(l: FlowLabel): Rect {
  const w = labelWidth(l.text);
  const x = l.anchor === 'start' ? l.x - 2 : l.anchor === 'end' ? l.x - w + 2 : l.x - w / 2;
  return { x, y: l.y - 11, w, h: LABEL_H };
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * Does the straight segment a->b pass through this rect? Liang–Barsky slab clip, so it
 * holds for a diagonal as well as for the right-angle legs these routes are made of.
 * Shared with the layout tests, which use it to assert that no route crosses a box that is
 * not one of its own endpoints.
 */
export function segmentHitsRect(a: Point, b: Point, r: Rect): boolean {
  const x1 = r.x, x2 = r.x + r.w, y1 = r.y, y2 = r.y + r.h;
  if (x2 <= x1 || y2 <= y1) return false;
  let t0 = 0, t1 = 1;
  const p = [a.x - b.x, b.x - a.x, a.y - b.y, b.y - a.y];
  const q = [a.x - x1, x2 - a.x, a.y - y1, y2 - a.y];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]!) < 1e-9) { if (q[i]! < 0) return false; continue; }
    const t = q[i]! / p[i]!;
    if (p[i]! < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}

/** Drops the middle of three points that lie on one straight run, so a route has a bend
 *  only where it actually turns (a zero-length segment confuses corner rounding). */
function dedupe(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const a = out[i - 1]!, b = out[i]!, c = out[i + 1]!;
    const straight = (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5)
      || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5);
    if (straight) out.splice(i, 1);
  }
  return out;
}

interface Cell extends FlowNode { dummy: boolean; order: number }
type Side = 'top' | 'bottom' | 'left' | 'right';

/** Positions a reviewer has placed by hand, as a box's top-left corner, keyed by node id.
 *  A pinned node is laid out exactly where it was put; everything else, the dummy chains
 *  carrying long edges included, arranges itself around it. */
export type Pinned = Readonly<Record<string, { x: number; y: number }>>;

export function layoutFlow(nodes: FlowNode[], edges: ReadonlyArray<FlowEdge>, pinned: Pinned = {}): FlowLayout {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const isPinned = (id: string) => Object.prototype.hasOwnProperty.call(pinned, id);
  const live = edges.filter((e) => byId.has(e.from) && byId.has(e.to));
  if (!nodes.length) return { boxes: new Map(), routes: [], bounds: { x: 0, y: 0, w: 0, h: 0 } };

  const rank = rankByLongestPath(nodes.map((n) => n.id), live);
  const rankOf = (id: string) => rank.get(id) ?? 0;

  // A self-loop and a back edge (an activity's repeat, a state machine's return) have no
  // place in the layered part: the ranking already ignored them, so they get routed round
  // the outside at the end rather than driving positions.
  type Kind = 'forward' | 'back' | 'self';
  const kindOf: Kind[] = live.map((e) =>
    e.from === e.to ? 'self' : rankOf(e.to) > rankOf(e.from) ? 'forward' : 'back');

  // ---------------------------------------------------------------- rows and dummies
  const rows = new Map<number, Cell[]>();
  const cells = new Map<string, Cell>();
  const addCell = (r: number, c: Cell) => {
    cells.set(c.id, c);
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r)!.push(c);
  };
  nodes.forEach((n, i) => addCell(rankOf(n.id), { ...n, dummy: false, order: i }));

  // A dummy id can never collide with a real one: real ids come from the dialect's
  // kebab-case `%% id:` comments, which cannot contain a NUL.
  const chains = new Map<number, string[]>();
  live.forEach((e, ei) => {
    if (kindOf[ei] !== 'forward') return;
    const chain: string[] = [];
    for (let r = rankOf(e.from) + 1; r < rankOf(e.to); r++) {
      const id = `\u0000${ei}@${r}`;
      addCell(r, { id, w: 1, h: 1, shape: 'dot', dummy: true, order: nodes.length + ei });
      chain.push(id);
    }
    if (chain.length) chains.set(ei, chain);
  });

  const ranks = [...rows.keys()].sort((a, b) => a - b);
  for (const r of ranks) rows.get(r)!.sort((a, b) => a.order - b.order);

  // Neighbours over the EXPANDED graph (each long edge is now a chain of one-rank hops),
  // which is what makes a dummy drift under the branch it carries instead of staying put.
  const nbr = new Map<string, string[]>();
  for (const id of cells.keys()) nbr.set(id, []);
  const link = (a: string, b: string) => { nbr.get(a)!.push(b); nbr.get(b)!.push(a); };
  live.forEach((e, ei) => {
    if (kindOf[ei] === 'self') return;
    if (kindOf[ei] === 'back') { link(e.from, e.to); return; }
    const path = [e.from, ...(chains.get(ei) ?? []), e.to];
    for (let i = 1; i < path.length; i++) link(path[i - 1]!, path[i]!);
  });

  // ---------------------------------------------------------------- ordering
  const idx = new Map<string, number>();
  const reindex = () => { for (const r of ranks) rows.get(r)!.forEach((c, i) => idx.set(c.id, i)); };
  reindex();

  for (let sweep = 0; sweep < 6; sweep++) {
    const order = sweep % 2 ? [...ranks].reverse() : ranks;
    const towards = sweep % 2 ? 1 : -1;
    for (const r of order) {
      const adjacent = rows.get(r + towards);
      if (!adjacent) continue;
      const adjacentIds = new Set(adjacent.map((c) => c.id));
      const here = rows.get(r)!;
      // Both keys normalised to 0..1 so a wide row and a narrow one compare fairly; a node
      // with no neighbour in that direction keeps its own place rather than drifting left.
      const key = new Map<string, number>();
      for (const c of here) {
        const seen = nbr.get(c.id)!.filter((n) => adjacentIds.has(n)).map((n) => idx.get(n)!);
        key.set(c.id, seen.length
          ? (seen.reduce((a, b) => a + b, 0) / seen.length) / Math.max(1, adjacent.length - 1)
          : idx.get(c.id)! / Math.max(1, here.length - 1));
      }
      here.sort((a, b) => (key.get(a.id)! - key.get(b.id)!) || (a.order - b.order));
      reindex();
    }
  }

  // ---------------------------------------------------------------- x
  const cx = new Map<string, number>();
  for (const r of ranks) {
    let x = 0;
    for (const c of rows.get(r)!) { cx.set(c.id, x + c.w / 2); x += c.w + COL_GAP; }
  }
  // A pinned node starts, and stays, where the reviewer put it. Its row is then re-ordered
  // by position: a node dragged past its neighbour has to be treated as being past it, or
  // the separation below would push it straight back where it came from.
  for (const n of nodes) if (isPinned(n.id)) cx.set(n.id, pinned[n.id]!.x + n.w / 2);
  if (nodes.some((n) => isPinned(n.id))) {
    for (const r of ranks) rows.get(r)!.sort((a, b) => (cx.get(a.id)! - cx.get(b.id)!) || (a.order - b.order));
    reindex();
  }

  const gapBetween = (a: Cell, b: Cell) =>
    a.dummy && b.dummy ? DUMMY_GAP : a.dummy || b.dummy ? (COL_GAP + DUMMY_GAP) / 2 : COL_GAP;

  /** Push a row apart in order until nothing overlaps, then slide it back by however far
   *  its centre drifted. Forward-only, so it can never create an overlap behind itself,
   *  and the correction is a constant — the separation just established survives it. */
  const separate = (row: Cell[]) => {
    if (row.length < 2) return;
    const mean = () => row.reduce((s, c) => s + cx.get(c.id)!, 0) / row.length;
    const before = mean();
    for (let i = 1; i < row.length; i++) {
      const p = row[i - 1]!, c = row[i]!;
      if (isPinned(c.id)) continue; // a hand-placed node is a hard constraint, not a suggestion
      const need = cx.get(p.id)! + p.w / 2 + gapBetween(p, c) + c.w / 2;
      if (cx.get(c.id)! < need) cx.set(c.id, need);
    }
    // Recentring slides the whole row by a constant, which would drag a pinned node off the
    // spot it was dropped on, so a row holding one keeps the positions it just worked out.
    if (row.some((c) => isPinned(c.id))) return;
    const shift = before - mean();
    if (shift) for (const c of row) cx.set(c.id, cx.get(c.id)! + shift);
  };

  const relax = (r: number, towards: number) => {
    const adjacent = rows.get(r + towards);
    if (!adjacent) return;
    const adjacentIds = new Set(adjacent.map((c) => c.id));
    const row = rows.get(r)!;
    const want = new Map<string, number>();
    for (const c of row) {
      const xs = nbr.get(c.id)!.filter((n) => adjacentIds.has(n)).map((n) => cx.get(n)!);
      want.set(c.id, xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : cx.get(c.id)!);
    }
    for (const c of row) if (!isPinned(c.id)) cx.set(c.id, want.get(c.id)!);
    separate(row);
  };

  for (let pass = 0; pass < 4; pass++) {
    for (const r of ranks) relax(r, -1);
    for (const r of [...ranks].reverse()) relax(r, 1);
  }
  for (const r of ranks) separate(rows.get(r)!);

  // ---------------------------------------------------------------- y
  // Each boundary is opened for the widest caption that crosses it: a guard centred in a
  // narrow gap otherwise juts into the box below it.
  const rowTop = new Map<number, number>();
  const rowHeight = new Map<number, number>();
  let y = 0;
  ranks.forEach((r, i) => {
    const row = rows.get(r)!;
    const h = Math.max(...row.map((c) => c.h));
    if (i) {
      let widest = 0;
      live.forEach((e, ei) => {
        if (!e.label || kindOf[ei] !== 'forward') return;
        if (rankOf(e.from) <= ranks[i - 1]! && rankOf(e.to) >= r) widest = Math.max(widest, labelWidth(e.label));
      });
      y += Math.max(ROW_GAP, widest * 0.5 + 56);
    }
    rowTop.set(r, y);
    rowHeight.set(r, h);
    y += h;
  });

  const all = new Map<string, Rect>();
  for (const r of ranks) {
    const rh = rowHeight.get(r)!;
    for (const c of rows.get(r)!) {
      // A pinned box takes its corner straight from what was saved rather than back out of
      // the centre it was converted to: the round trip through cx is lossy by an ulp, and a
      // node that lands a hair off where it was dropped drifts a little further every time
      // the diagram is opened.
      const p = isPinned(c.id) ? pinned[c.id]! : undefined;
      all.set(c.id, {
        x: p ? p.x : cx.get(c.id)! - c.w / 2,
        y: p ? p.y : rowTop.get(r)! + (rh - c.h) / 2,
        w: c.w,
        h: c.h,
      });
    }
  }

  // ---------------------------------------------------------------- anchors
  /** The first point a forward edge aims at after leaving its source: its own dummy if it
   *  has one, otherwise the target itself. That is what decides the face it leaves by. */
  const aimX = (ei: number) => {
    const chain = chains.get(ei);
    return cx.get(chain && chain.length ? chain[0]! : live[ei]!.to)!;
  };
  const backX = (ei: number) => {
    const chain = chains.get(ei);
    return cx.get(chain && chain.length ? chain[chain.length - 1]! : live[ei]!.from)!;
  };

  const forward = live.map((_, ei) => ei).filter((ei) => kindOf[ei] === 'forward');

  /** Where several plain edges share one face they are spread across it in the order their
   *  far ends sit, so sibling lines fan out instead of leaving from one point and crossing
   *  immediately. A diamond is exempt: its exits are the vertices. */
  const slotOn = (ids: number[], ei: number, keyX: (e: number) => number) => {
    const sorted = [...ids].sort((a, b) => keyX(a) - keyX(b) || a - b);
    return { slot: sorted.indexOf(ei), count: sorted.length };
  };

  const exitOf = new Map<number, { p: Point; side: Side }>();
  const entryOf = new Map<number, Point>();

  for (const n of nodes) {
    const box = all.get(n.id)!;
    const outs = forward.filter((ei) => live[ei]!.from === n.id);
    if (n.shape === 'diamond') {
      // A guard leaves the vertex that faces its branch — bottom when the branch is
      // straight below, left or right when it is to one side. This, not the caption, is
      // what makes a two-way decision read at a glance.
      //
      // "To one side" is measured against the diamond's own width, not a fixed few pixels:
      // a wide diamond over a narrower box below it has a target centre tens of pixels off
      // its own, and sending that branch out of a side vertex only to bring it straight
      // back under the shape is a hook, not a branch.
      const sideways = Math.max(14, box.w * 0.22);
      for (const ei of outs) {
        const dx = aimX(ei) - (box.x + box.w / 2);
        if (dx < -sideways) exitOf.set(ei, { p: { x: box.x, y: box.y + box.h / 2 }, side: 'left' });
        else if (dx > sideways) exitOf.set(ei, { p: { x: box.x + box.w, y: box.y + box.h / 2 }, side: 'right' });
        else exitOf.set(ei, { p: { x: box.x + box.w / 2, y: box.y + box.h }, side: 'bottom' });
      }
    } else {
      for (const ei of outs) {
        const { slot, count } = slotOn(outs, ei, aimX);
        const t = count > 1 ? (slot + 1) / (count + 1) : 0.5;
        exitOf.set(ei, { p: { x: box.x + box.w * t, y: box.y + box.h }, side: 'bottom' });
      }
    }

    const ins = forward.filter((ei) => live[ei]!.to === n.id);
    for (const ei of ins) {
      // A diamond is entered at its top vertex however many edges arrive: spreading along
      // the sloped face would land the arrowheads in mid-air beside the shape.
      if (n.shape === 'diamond' || ins.length === 1) {
        entryOf.set(ei, { x: box.x + box.w / 2, y: box.y });
      } else {
        // Spread across the box's OWN width and no further. Widening the fan so several
        // arrowheads could be told apart on a 22px end node put the outer ones beside the
        // circle rather than on it: four branches into an end node drew two arrows pointing
        // at empty canvas. An arrowhead has to touch the thing it points at, and several
        // converging on a small node is what a merge is supposed to look like anyway.
        const { slot, count } = slotOn(ins, ei, backX);
        entryOf.set(ei, { x: box.x + box.w * ((slot + 1) / (count + 1)), y: box.y });
      }
    }
  }

  // ---------------------------------------------------------------- routing
  const routes: FlowRoute[] = [];
  // A self-loop hangs off the right of its own box, so the lane a back edge runs in has to
  // clear that too — otherwise a state with both (sample again / all readings normal) draws
  // its loop straight through the transition returning past it.
  const loops = new Set(live.filter((_, ei) => kindOf[ei] === 'self').map((e) => e.from));
  const contentRight = Math.max(...[...all.entries()].map(([id, b]) => b.x + b.w + (loops.has(id) ? SELF_LOOP_W + 12 : 0)));
  const contentLeft = Math.min(...[...all.values()].map((b) => b.x));
  let leftLanes = 0, rightLanes = 0;
  /** The middle of the clear band just above a row, and just below it. Nothing is ever
   *  drawn in these, so a horizontal run there crosses no box. */
  const gapAbove = (r: number) => {
    const i = ranks.indexOf(r);
    const prev = i > 0 ? ranks[i - 1]! : undefined;
    const top = rowTop.get(r)!;
    return prev === undefined ? top - ROW_GAP / 2 : (rowTop.get(prev)! + rowHeight.get(prev)! + top) / 2;
  };
  const gapBelow = (r: number) => {
    const i = ranks.indexOf(r);
    const next = i < ranks.length - 1 ? ranks[i + 1]! : undefined;
    const bottom = rowTop.get(r)! + rowHeight.get(r)!;
    return next === undefined ? bottom + ROW_GAP / 2 : (bottom + rowTop.get(next)!) / 2;
  };

  live.forEach((e, ei) => {
    const a = all.get(e.from)!, b = all.get(e.to)!;
    const kind = kindOf[ei]!;
    let points: Point[];
    let startSide: Side = 'bottom';

    if (kind === 'self') {
      // A loop off the right of the node's own box, tall enough to carry its guard.
      const x0 = a.x + a.w, cy = a.y + a.h / 2;
      points = [
        { x: x0, y: cy - 9 },
        { x: x0 + SELF_LOOP_W, y: cy - 9 },
        { x: x0 + SELF_LOOP_W, y: cy + 9 },
        { x: x0, y: cy + 9 },
      ];
      startSide = 'right';
    } else if (kind === 'back') {
      // Out the side, up past everything it jumps over, and back in the facing side.
      // Bowing outwards is what stops a return transition reading as the forward one.
      const aCentre = a.x + a.w / 2, bCentre = b.x + b.w / 2;
      const goRight = aCentre + bCentre >= contentLeft + contentRight;
      const lane = goRight
        ? contentRight + LANE + LANE_STEP * rightLanes++
        : contentLeft - LANE - LANE_STEP * leftLanes++;
      const ay = a.y + a.h / 2, by = b.y + b.h / 2;
      const ax = goRight ? a.x + a.w : a.x;
      const bx = goRight ? b.x + b.w : b.x;
      const dir = goRight ? 1 : -1;

      // Reaching the lane straight out of the box's side runs at that box's own mid-height,
      // which is exactly the height of everything else in its row — so a loop leaving a node
      // in the MIDDLE of a wide row ploughed through the neighbours between it and the lane.
      // When that leg is blocked, the route steps into the gap between the rows first, which
      // is clear of boxes by construction, and crosses there instead.
      const blocked = (row: number, fromX: number, y: number, selfId: string) =>
        (rows.get(row) ?? []).some((cell) => {
          if (cell.dummy || cell.id === selfId) return false;
          const bx2 = all.get(cell.id)!;
          const lo = Math.min(fromX, lane), hi = Math.max(fromX, lane);
          return hi > bx2.x && lo < bx2.x + bx2.w && y > bx2.y && y < bx2.y + bx2.h;
        });

      if (!blocked(rankOf(e.from), ax, ay, e.from) && !blocked(rankOf(e.to), bx, by, e.to)) {
        points = [{ x: ax, y: ay }, { x: lane, y: ay }, { x: lane, y: by }, { x: bx, y: by }];
      } else {
        const aStub = ax + dir * STUB, bStub = bx + dir * STUB;
        points = [
          { x: ax, y: ay }, { x: aStub, y: ay },
          { x: aStub, y: gapAbove(rankOf(e.from)) },
          { x: lane, y: gapAbove(rankOf(e.from)) },
          { x: lane, y: gapBelow(rankOf(e.to)) },
          { x: bStub, y: gapBelow(rankOf(e.to)) },
          { x: bStub, y: by }, { x: bx, y: by },
        ];
      }
      startSide = goRight ? 'right' : 'left';
    } else {
      const exit = exitOf.get(ei)!;
      const entry = entryOf.get(ei)!;
      startSide = exit.side;
      const waypoints: Point[] = (chains.get(ei) ?? []).map((id) => {
        const d = all.get(id)!;
        return { x: d.x + d.w / 2, y: d.y + d.h / 2 };
      });
      waypoints.push(entry);

      points = [exit.p];
      let c = exit.p;
      if (exit.side !== 'bottom') {
        // Run out of the vertex as far as the route is actually heading that way — all the
        // way to the column it will descend in, when nothing is in the way. That makes a
        // side branch one clean right angle instead of the stub-then-jog-back hook a fixed
        // standoff produced. A sibling box sharing the row is the thing in the way: when
        // the horizontal run would cut through one, fall back to the stub and let the
        // midpoint jog carry the rest.
        const want = waypoints[0]!.x;
        const dir = exit.side === 'right' ? 1 : -1;
        let reach = exit.p.x;
        if ((want - exit.p.x) * dir > 0) {
          reach = want;
          const lo = Math.min(exit.p.x, reach), hi = Math.max(exit.p.x, reach);
          for (const cell of rows.get(rankOf(e.from))!) {
            if (cell.dummy || cell.id === e.from) continue;
            const bx = all.get(cell.id)!;
            if (hi > bx.x && lo < bx.x + bx.w && exit.p.y > bx.y && exit.p.y < bx.y + bx.h) {
              reach = exit.p.x + dir * STUB;
              break;
            }
          }
        }
        if (Math.abs(reach - exit.p.x) > 0.5) {
          c = { x: reach, y: exit.p.y };
          points.push(c);
        }
      }
      waypoints.forEach((w, i) => {
        // The jog happens halfway between the two, so the line arrives at its target
        // travelling straight down — which is where the arrowhead has to point. A tiny
        // sideways step is skipped instead and the line carries on in the column it is
        // already in: a dummy lane rarely lands exactly under the vertex an edge left by,
        // and bending twice to close a 4px gap puts a visible kink in the line for nothing.
        // The last waypoint is the arrowhead's own target, so that one is always honoured.
        const last = i === waypoints.length - 1;
        const dx = Math.abs(w.x - c.x);
        if (dx > 0.5 && (last || dx >= MIN_JOG)) {
          const mid = (c.y + w.y) / 2;
          points.push({ x: c.x, y: mid }, { x: w.x, y: mid });
          c = w;
        } else {
          c = { x: c.x, y: w.y };
        }
        points.push(c);
      });
    }
    const shape = byId.get(e.from)!.shape;
    routes.push({ edge: ei, points: dedupe(points), label: labelFor(e.label ?? '', points, startSide, shape, kind) });
  });

  placeLabels(routes, [...all.values()]);

  // ---------------------------------------------------------------- bounds
  const boxes = new Map<string, Rect>();
  for (const n of nodes) boxes.set(n.id, all.get(n.id)!);

  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const cover = (r: Rect) => {
    x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h);
  };
  for (const r of boxes.values()) cover(r);
  for (const r of routes) {
    for (const p of r.points) cover({ x: p.x, y: p.y, w: 0, h: 0 });
    if (r.label) cover(labelRect(r.label));
  }
  return { boxes, routes, bounds: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } };
}

/** A branch's guard belongs beside where it LEAVES its source — that is the UML reading
 *  and, with three guards out of one diamond, the only placement that keeps them apart.
 *  Everything else is captioned at its midpoint, where a single line reads best. */
function labelFor(
  text: string,
  points: Point[],
  side: Side,
  fromShape: FlowShape,
  kind: 'forward' | 'back' | 'self',
): FlowLabel | undefined {
  if (!text) return undefined;
  const first = points[0]!;
  // A loop and a return transition are captioned out on the lane they run in, not back at
  // the box they leave: next to the box the caption lands on the box's own border and on
  // whatever else is squeezed into that gap.
  if (kind === 'self') {
    const out = Math.max(...points.map((p) => p.x));
    return { text, x: out + 8, y: (first.y + points[points.length - 1]!.y) / 2 + 4, anchor: 'start' };
  }
  if (kind === 'back' && points.length >= 4) {
    const a = points[1]!, b = points[2]!;
    const outward = a.x >= first.x ? 1 : -1;
    return { text, x: a.x + outward * 8, y: (a.y + b.y) / 2 + 4, anchor: outward > 0 ? 'start' : 'end' };
  }
  if (fromShape === 'diamond' || kind !== 'forward') {
    if (side === 'left') return { text, x: first.x - 8, y: first.y - 7, anchor: 'end' };
    if (side === 'right') return { text, x: first.x + 8, y: first.y - 7, anchor: 'start' };
    return { text, x: first.x + 8, y: first.y + 17, anchor: 'start' };
  }
  // Midpoint of the longest straight run, so a caption sits on the open part of a route
  // rather than in a corner — and BESIDE that run, never on it. A halo only masks the line
  // where a glyph covers it; between the letters the line shows straight through, which is
  // what made a label centred on a vertical edge look struck through.
  let best = 1, bestLen = -1;
  for (let i = 1; i < points.length; i++) {
    const len = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
    if (len > bestLen) { bestLen = len; best = i; }
  }
  const a = points[best - 1]!, b = points[best]!;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  return Math.abs(b.y - a.y) >= Math.abs(b.x - a.x)
    ? { text, x: mx + 9, y: my + 4, anchor: 'start' }
    : { text, x: mx, y: my - 7, anchor: 'middle' };
}

/**
 * One shared occupancy list for every caption, rather than each one placed alone against
 * the boxes. Placed one at a time a caption can only answer "am I on a box?", never "is
 * another caption already here" — and two guards out of the same diamond have nearly the
 * same anchor by construction, which is exactly the case that has to come out readable.
 * The longest text goes first, because it has the fewest places it can go.
 *
 * Candidates are scored rather than accepted or rejected, because in a tight diagram there
 * may be nowhere completely clear, and the three ways a caption can be spoiled are not
 * equally bad: text over a filled box is unreadable, text over text is unreadable, and a
 * rule through text is merely ugly. A caption's OWN route is excluded from the last of
 * those — it runs beside its own line by construction, and that is what associates them.
 */
function placeLabels(routes: FlowRoute[], boxes: Rect[]): void {
  const taken: Rect[] = [];
  const order = routes
    .filter((r) => r.label)
    .sort((a, b) => labelWidth(b.label!.text) - labelWidth(a.label!.text) || a.edge - b.edge);
  for (const r of order) {
    const l = r.label!;
    let best = { x: l.x, y: l.y }, bestCost = Infinity;
    search:
    for (const dy of [0, -16, 16, -32, 32, -48, 48]) {
      for (const dx of [0, -14, 14, -28, 28]) {
        const rect = labelRect({ ...l, x: l.x + dx, y: l.y + dy });
        let cost = boxes.filter((b) => overlaps(rect, b)).length * 8
          + taken.filter((t) => overlaps(rect, t)).length * 4;
        for (const other of routes) {
          if (cost >= bestCost) break;
          if (other.edge === r.edge) continue;
          for (let i = 1; i < other.points.length; i++) {
            if (segmentHitsRect(other.points[i - 1]!, other.points[i]!, rect)) { cost += 1; break; }
          }
        }
        if (cost < bestCost) { bestCost = cost; best = { x: l.x + dx, y: l.y + dy }; }
        if (!cost) break search;
      }
    }
    l.x = best.x;
    l.y = best.y;
    taken.push(labelRect(l));
  }
}

/** An SVG path along a polyline with its corners rounded, so a right-angle route reads as
 *  one line rather than a run of disconnected segments. */
export function roundedPath(points: Point[], radius = 9): string {
  if (points.length < 2) return '';
  if (points.length === 2) return `M${points[0]!.x},${points[0]!.y} L${points[1]!.x},${points[1]!.y}`;
  let d = `M${points[0]!.x},${points[0]!.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!, b = points[i]!, c = points[i + 1]!;
    const d1 = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const d2 = Math.hypot(c.x - b.x, c.y - b.y) || 1;
    const r = Math.min(radius, d1 / 2, d2 / 2);
    d += ` L${b.x + ((a.x - b.x) * r) / d1},${b.y + ((a.y - b.y) * r) / d1}`;
    d += ` Q${b.x},${b.y} ${b.x + ((c.x - b.x) * r) / d2},${b.y + ((c.y - b.y) * r) / d2}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L${last.x},${last.y}`;
}
