/**
 * Where each link's label goes.
 *
 * A label used to sit at the middle of its route. Two links leaving one block share the
 * start of their route, and on an elbow they share its middle too, so their labels were
 * printed on the same spot — "allowed or needs second" and "record review and decision"
 * came out as one unreadable smear on Kiro's support diagram.
 *
 * So each label is placed, not assumed: every segment of its own route offers a few spots
 * (above or below a level stretch, left or right of an upright one), each spot is scored by
 * what it would cover, and the cheapest wins. Labels are placed one after another, so a later
 * one steers round the earlier ones. A label always stays against its own line.
 */
import type { Point, Rect } from './route.ts';

/**
 * One label to place: its text (the widest line, when it has several), how many lines it has,
 * its own route, and that route's index in `lines`.
 */
export interface LabelAsk { key: string; text: string; points: Point[]; line?: number; lines?: number }
export interface LabelSpot { x: number; y: number; anchor: 'start' | 'middle' | 'end' }

/** The label font, measured: 11px sans averages about this wide per character. */
const CHAR_W = 6.1;
const ASCENT = 10;
const DESCENT = 3;
const GAP = 5;
/** From one label line's baseline to the next. */
export const LINE_STEP = 13;

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The box a label takes up, from where its first line is anchored; more lines stack below. */
export function labelBox(text: string, at: LabelSpot, lines = 1): Rect {
  const w = text.length * CHAR_W;
  const x = at.anchor === 'start' ? at.x : at.anchor === 'end' ? at.x - w : at.x - w / 2;
  return { x: x - 2, y: at.y - ASCENT, w: w + 4, h: ASCENT + DESCENT + (lines - 1) * LINE_STEP };
}

/**
 * How much trouble a set of placed labels causes: for each label, one for every other label it
 * covers, every block it covers, and every other line that runs through it. A line through a
 * label is the overlap a reader actually trips on ("find driver" with a line through it), and
 * counting only labels on labels and labels on blocks missed it.
 */
export function labelTrouble(placed: { box: Rect; line?: number }[], blocks: Rect[], lines: Point[][]): number {
  let n = 0;
  placed.forEach((p, i) => {
    for (let j = i + 1; j < placed.length; j++) if (hit(p.box, placed[j]!.box)) n++;
    for (const b of blocks) if (hit(p.box, b)) n++;
    lines.forEach((pts, k) => {
      if (k === p.line) return;
      // The whole segment, not points along it: five samples on a long line stepped straight
      // over a label 14 px tall, and three labels with a line through them counted as clear.
      const inner = { x: p.box.x + 1, y: p.box.y + 1, w: p.box.w - 2, h: p.box.h - 2 };
      const through = pts.slice(1).some((q, s) => hit(segBox(pts[s]!, q), inner));
      if (through) n++;
    });
  });
  return n;
}

/** A segment as a thin box, so "does this label cover that line" is a box test. */
const segBox = (p: Point, q: Point): Rect => ({
  x: Math.min(p.x, q.x) - 1, y: Math.min(p.y, q.y) - 1, w: Math.abs(p.x - q.x) + 2, h: Math.abs(p.y - q.y) + 2,
});

/**
 * The route as the reader sees it: one segment per straight stretch. An elbow's points
 * include zero-length steps and several points along one straight line, and judged piece by
 * piece no piece was long enough for a label that the whole stretch had plenty of room for.
 */
export function straighten(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue;
    const prev = out[out.length - 2];
    if (last && prev) {
      const cross = (last.x - prev.x) * (p.y - prev.y) - (last.y - prev.y) * (p.x - prev.x);
      if (Math.abs(cross) < 0.5) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

/**
 * One spot per label, keyed like the asks.
 *
 * `blocks` are what no label may cover; `lines` are every drawn route, including the ones
 * without labels (buses too), which a label should rather not sit across.
 */
export function placeLabels(asks: LabelAsk[], blocks: Rect[], lines: Point[][]): Map<string, LabelSpot> {
  const taken: Rect[] = [];
  const out = new Map<string, LabelSpot>();
  const segments = lines.flatMap((pts, n) => pts.slice(1).map((q, i) => ({ n, box: segBox(pts[i]!, q), a: pts[i]!, b: q })));
  // Whether another line runs along this point, the same way: a trunk two lines share before
  // they part. A label there belongs to neither; on a runtime diagram two labels sat beside the
  // shared stretch of two lines to the frame's edge, and which was which could not be told.
  const shared = (x: number, y: number, level: boolean, own: number) => segments.some((s) => {
    if (s.n === own) return false;
    const sLevel = Math.abs(s.a.y - s.b.y) < 0.5, sUpright = Math.abs(s.a.x - s.b.x) < 0.5;
    if (level ? !sLevel || Math.abs(s.a.y - y) > 3 : !sUpright || Math.abs(s.a.x - x) > 3) return false;
    const [lo, hi, v] = level ? [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x), x] : [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y), y];
    return v > lo + 2 && v < hi - 2;
  });

  asks.forEach((ask) => {
    const w = ask.text.length * CHAR_W;
    const pts = straighten(ask.points);
    if (pts.length < 2) return;
    const lengths = pts.slice(1).map((q, i) => Math.hypot(q.x - pts[i]!.x, q.y - pts[i]!.y));
    const total = lengths.reduce((s, v) => s + v, 0) || 1;
    const own = ask.line ?? -1;

    let best: { spot: LabelSpot; cost: number } | null = null;
    let along = 0;
    pts.slice(1).forEach((q, i) => {
      const p = pts[i]!;
      const len = lengths[i]!;
      const level = Math.abs(p.y - q.y) < 0.5;
      const upright = Math.abs(p.x - q.x) < 0.5;
      for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
        const x = p.x + (q.x - p.x) * f, y = p.y + (q.y - p.y) * f;
        const extra = ((ask.lines ?? 1) - 1) * LINE_STEP;
        const spots: LabelSpot[] = upright
          ? [{ x: x + GAP, y: y + 4 - extra / 2, anchor: 'start' }, { x: x - GAP, y: y + 4 - extra / 2, anchor: 'end' }]
          : [{ x, y: y - GAP - extra, anchor: 'middle' }, { x, y: y + ASCENT + GAP, anchor: 'middle' }];
        for (const spot of spots) {
          const box = labelBox(ask.text, spot, ask.lines ?? 1);
          let cost = 0;
          cost += 1000 * taken.filter((t) => hit(t, box)).length;
          cost += 600 * blocks.filter((b) => hit(b, box)).length;
          // A line through the text is worse than a label overhanging a short stretch (30) or
          // sitting off-centre (up to 12): at 25 it lost to both, and packed diagrams came out
          // with lines through three of their labels.
          cost += 60 * segments.filter((s) => s.n !== own && hit(s.box, box)).length;
          // A level label wants a stretch at least as long as itself; anything else reads as
          // belonging to whatever line it overhangs.
          if (level && len < w) cost += 30;
          if (!level && !upright) cost += 10; // a curve: fine, but a straight stretch is better
          if ((level || upright) && shared(x, y, level, own)) cost += 200;
          // Nearer the middle of the route reads as the route's label; the very ends read as
          // a label for the block there.
          const at = (along + len * f) / total;
          cost += Math.abs(at - 0.5) * 24;
          if (spot.anchor === 'middle' && spot.y > Math.max(p.y, q.y)) cost += 2; // above before below
          if (spot.anchor === 'end') cost += 2; // right before left
          if (!best || cost < best.cost) best = { spot, cost };
        }
      }
      along += len;
    });
    if (best) {
      const chosen = (best as { spot: LabelSpot }).spot;
      out.set(ask.key, chosen);
      taken.push(labelBox(ask.text, chosen, ask.lines ?? 1));
    }
  });
  return out;
}
