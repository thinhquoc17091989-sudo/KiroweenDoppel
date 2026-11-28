/**
 * Arranging a diagram for the pane it will be read in.
 *
 * The layered layout always ran left to right. Kiro's subsystem diagrams are four or five
 * steps long and two or three blocks deep, so left to right they are a strip about four
 * times wider than tall — and the canvas, between the two side panels, is not much wider
 * than tall. Fitting one into the other drew Kiro's trips diagram at half size, with block
 * names around 6px on screen. Turned top down, the same diagram drew at 89%.
 *
 * Neither direction wins everywhere (a straight pipeline is better left to right), so both
 * are laid out and measured against the real pane, and the larger drawing wins.
 */
import type { Model } from './model.ts';
import { arrangeAll, flowOf, nodeHeight, nodeWidth, topDown, type Flow, type Layout } from './layout.ts';
import { placePorts, withoutPorts, type Box } from './ports.ts';

export interface Pane { w: number; h: number }

/** A typical canvas between the side panels, for when the real one cannot be measured yet. */
export const DEFAULT_PANE: Pane = { w: 1150, h: 690 };

/** The smallest area the renderer will fit, so a tiny diagram is not blown up to fill the pane. */
export const MIN_VIEW = { w: 600, h: 400 };
/**
 * The most a diagram is enlarged to fill the pane. A four-block diagram fitted to a wide
 * pane came out at more than twice life size, with names larger than the page's headings,
 * which reads as something gone wrong rather than as room to spare.
 */
export const MAX_SCALE = 1.3;
/**
 * The margin the renderer leaves round everything it draws: room for arrowheads and the glow of a
 * selected block, no more. It was 40, and a tall subsystem drawn to fit the pane's height came out
 * smaller than it needed to (the drone's Sensing: six blocks in a column).
 */
export const VIEW_MARGIN = 24;

/**
 * Size stops mattering once names are readable: past life size, a bigger drawing only
 * shows the same thing larger. Above this the two directions are compared on how tangled
 * they are instead.
 */
const READABLE = 1;
/** What one crossing costs, in scale. Two directions within a few per cent of each other in
 *  size are decided by their crossings; a much larger drawing still wins over a slightly
 *  tidier one. */
const CROSSING_COST = 0.03;

/** Everything that will be drawn: the blocks, their subsystems' frames, and any ports. */
export function extentOf(m: Model, layout: Layout, ports: ReadonlySet<string> = new Set()): Box | null {
  const inner = withoutPorts(m, ports);
  const H = nodeHeight(inner);
  const boxes: Box[] = [];
  for (const e of inner.elements) {
    const p = layout[e.id];
    if (p) boxes.push({ x: p.x, y: p.y, w: nodeWidth(e.name), h: H });
  }
  if (!boxes.length) return null;
  const reach = inner.groups.some((g) => g.members.length) ? 18 : 0;
  let x0 = Math.min(...boxes.map((b) => b.x)) - reach;
  let y0 = Math.min(...boxes.map((b) => b.y)) - reach - (reach ? 22 : 0);
  let x1 = Math.max(...boxes.map((b) => b.x + b.w)) + reach;
  let y1 = Math.max(...boxes.map((b) => b.y + b.h)) + reach;
  const placed = placePorts(m, layout, ports, flowOf(inner, layout));
  if (placed) {
    for (const b of [placed.frame, ...placed.boxes.values()]) {
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** How large a layout will be drawn in a pane: 1 is life size. */
export function scaleIn(m: Model, layout: Layout, pane: Pane, ports: ReadonlySet<string> = new Set()): number {
  const ext = extentOf(m, layout, ports);
  if (!ext) return 1;
  const w = Math.max(MIN_VIEW.w, ext.w + 2 * VIEW_MARGIN);
  const h = Math.max(MIN_VIEW.h, ext.h + 2 * VIEW_MARGIN);
  // Capped as the renderer caps it: two directions that both fit with room to spare are
  // drawn the same size, and then the familiar one is kept.
  return Math.min(MAX_SCALE, pane.w / w, pane.h / h);
}

/**
 * How many pairs of links cross, drawn straight from centre to centre, ports included.
 * The ports matter: a sender drawn on the left whose answer comes from a block at the far
 * right is a line across the whole subsystem, and only counting with them sees it.
 */
export function crossingsIn(m: Model, layout: Layout, ports: ReadonlySet<string> = new Set()): number {
  return tangle(m, layout, ports).crossings;
}

/**
 * Two ways a drawing gets hard to follow: lines that cross, and lines that have to detour
 * round a block standing between their two ends. The second is what made Kiro's trips
 * diagram unreadable left to right — its context lines crossed little but wound round half
 * the subsystem — and a crossing count alone preferred that drawing.
 */
export function tangle(m: Model, layout: Layout, ports: ReadonlySet<string> = new Set()): { crossings: number; detours: number } {
  const inner = withoutPorts(m, ports);
  const H = nodeHeight(inner);
  const at = new Map<string, { x: number; y: number }>();
  const box = new Map<string, Box>();
  for (const e of inner.elements) {
    const p = layout[e.id];
    if (!p) continue;
    const b = { x: p.x, y: p.y, w: nodeWidth(e.name), h: H };
    box.set(e.id, b);
    at.set(e.id, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  }
  const placed = placePorts(m, layout, ports, flowOf(inner, layout));
  for (const [id, b] of placed?.boxes ?? []) at.set(id, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const lines = m.links.filter((l) => l.from !== l.to && at.has(l.from) && at.has(l.to))
    .map((l) => ({ a: at.get(l.from)!, b: at.get(l.to)!, l }));
  const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  let crossings = 0;
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const p = lines[i]!, q = lines[j]!;
      if (p.l.from === q.l.from || p.l.from === q.l.to || p.l.to === q.l.from || p.l.to === q.l.to) continue;
      if ((side(p.a, p.b, q.a) > 0) !== (side(p.a, p.b, q.b) > 0) && (side(q.a, q.b, p.a) > 0) !== (side(q.a, q.b, p.b) > 0)) crossings++;
    }
  }
  // A straight line through a block's box: the drawn route has to go round it.
  const through = (a: { x: number; y: number }, b: { x: number; y: number }, r: Box) => {
    for (let t = 0.05; t < 1; t += 0.05) {
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) return true;
    }
    return false;
  };
  let detours = 0;
  for (const { a, b, l } of lines) {
    for (const [id, r] of box) if (id !== l.from && id !== l.to && through(a, b, r)) detours++;
  }
  return { crossings, detours };
}

/**
 * Fresh positions for the subsystem's own blocks, in whichever direction reads better: the
 * larger drawing while either is too small to read, the less tangled one once both are not.
 * Ports are left out: they are placed round the frame on every draw (see ports.ts).
 */
export function arrangeFor(m: Model, pane: Pane = DEFAULT_PANE, ports: ReadonlySet<string> = new Set()): { layout: Layout; flow: Flow } {
  const inner = withoutPorts(m, ports);
  const lr = arrangeAll(inner);
  if (!inner.links.length) return { layout: lr, flow: 'LR' };
  const td = topDown(inner, lr);
  const score = (layout: Layout) => {
    const t = tangle(m, layout, ports);
    return Math.min(READABLE, scaleIn(m, layout, pane, ports)) - CROSSING_COST * (t.crossings + t.detours);
  };
  // A tie keeps left to right, the direction every diagram had before this choice existed.
  return score(td) > score(lr) + 1e-9 ? { layout: td, flow: 'TD' } : { layout: lr, flow: 'LR' };
}
