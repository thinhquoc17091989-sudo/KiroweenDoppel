/**
 * Auto: lay a diagram out several ways, measure each drawing, and keep the best.
 *
 * No engine wins everywhere. On Kiro's diagrams ELK cut crossings from 44 to 4 but drew
 * everything smaller, and on meeting-room-booking it sent two lines round the outside where
 * Doppelgeist's own engine sent none. So both engines, in both directions, are candidates, and the
 * choice is made by measuring the actual drawings — the same way the mockups were judged —
 * rather than by deciding in advance which engine is better.
 *
 * Doppelgeist's own layout is always a candidate, so Auto can never draw a diagram worse than it
 * was drawn before Auto existed.
 */
import type { Model } from './model.ts';
import { arrangeAll, topDown, type Layout } from './layout.ts';
import { spread } from './spread.ts';
import { MAX_SCALE, MIN_VIEW, type Pane } from './fit.ts';
import { doppelGeometry, settleLinks, extentOfGeometry, frameTitleBox, labelShown, labelSize, seatPills, type Geometry, type GeometryOptions } from './geometry.ts';
import { labelBox, labelTrouble } from './labels.ts';
import { pinsOf, withoutPorts } from './ports.ts';
import { addStubs, chooseStubs, isDense, MAX_STUB_SHARE, neighbourStubs, withoutLinks } from './stubs.ts';
import { flatten, type Point, type Rect } from './route.ts';

export type EngineChoice = 'auto' | 'elk' | 'doppel';
/** Which way a diagram reads: whichever draws it clearest, or always across (left to right) or down. */
export type DirectionChoice = 'auto' | 'across' | 'down';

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
  /** Shapes on top of each other: blocks or context pills overlapping one another, or a frame's
   *  title. A drawing with any is broken, however it scores otherwise. */
  collide?: number;
  /**
   * How far the drawing's shape is from the pane's, past half as wide or tall again: a column
   * down a wide screen, or a strip across it. Natural log of the ratio of the two aspect ratios.
   */
  aspect?: number;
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
      let together = 0;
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
        if (shareEnd) together += along; else overlap += along;
      }
      // The start of a fork is free: two lines leaving a block together and parting within FORK.
      shared += Math.max(0, together - FORK);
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
  // Counted whether shown now or when one of its ends is selected (a line to a context pill):
  // shown later, a label still needs the room, and on a runtime diagram selecting Tasks brought
  // up labels with lines through them that the choice of drawing had never seen.
  const seen = (l: Geometry['lines'][number]) => labelShown(l, m, null) || (l.port && l.labels.length > 0);
  const labels = g.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.labelAt && !l.connector && seen(l))
    .map(({ l, i }) => ({ box: labelBox(labelSize(l.labels, l.port).text, l.labelAt!, labelSize(l.labels, l.port).lines), line: i }));
  // A label with no place found is as bad as one in the way: a compact drawing must not win by
  // having left its labels out.
  const unplaced = g.lines.filter((l) => !l.labelAt && l.labels.length && l.from !== l.to && seen(l)).length;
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
  const aspect = Math.max(0, Math.abs(Math.log((w / h) / ((pane.w - (pane.inset ?? 0)) / pane.h))) - Math.log(1.5));
  const skew = lines.filter((l) => !l.curve && l.points.some((p, i) => i > 0
    && Math.abs(p.x - l.points[i - 1]!.x) > 0.5 && Math.abs(p.y - l.points[i - 1]!.y) > 0.5)).length;
  const stubs = g.lines.filter((l) => l.stub === 'out').length;
  // A pill seated on a frame's edge can land on a block near that edge or on the frame's title:
  // Auto chose a runtime diagram with "Door control" over a block and the title hidden.
  const titles = g.frames.filter((f) => f.title).map(frameTitleBox);
  const hit = (a: Rect, b: Rect) => a.x < b.x + b.w - 2 && b.x < a.x + a.w - 2 && a.y < b.y + b.h - 2 && b.y < a.y + a.h - 2;
  let collide = 0;
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) if (hit(blocks[i]!.box, blocks[j]!.box)) collide++;
    for (const t of titles) if (hit(blocks[i]!.box, t)) collide++;
  }
  return { crossings, wraps, overlap: Math.round(overlap), corners, through, labelClash, scale, skew, stubs, shared: Math.round(shared), lanes, collide, aspect };
}

/**
 * One number per drawing, higher is better. Size counts until names are readable (life size)
 * and not beyond. After that, every way a reader can lose a line costs something, weighted by
 * how badly it misleads: a line round the outside worst, then a line through a block.
 *
 * Two weights come from a clinic overview Kiro drew, where Doppelgeist's drawing won on size alone
 * over an ELK one with fewer crossings and nothing overlapping. Lines running along each other
 * for a whole column read as one line, so overlap costs four times what it did; and a slanted
 * stretch on a square-cornered line, which nothing used to count, costs as much as a line
 * round the outside. A connector costs a little: it is still one more thing to look up, so one
 * is used only where it removes more than a crossing's worth of trouble. A crossing costs well
 * over twice a connector: reviewers asked for letters rather than lines through each other. Lines from one block
 * on top of each other cost a fifth of unrelated ones: a short shared start is how a fork
 * looks, but on that overview they shared 1833 units, two whole columns.
 *
 * Size counts fully from READABLE up, not only at life size, and a label on another label or a
 * block costs nearly a tenth: on a firmware overview, ELK drawn wide at 99% with four labels cut
 * off by each other beat ELK top-down at 73% with none, because 26 points of size outweighed
 * four clashes. A drawing at 80% reads fine; a label nobody can read does not.
 */
const READABLE = 0.8;
/**
 * What a drawing the wrong shape for the pane costs. Both read at the same size on a tall pane,
 * but a single column down a wide screen leaves most of it empty and the eye scrolling; the
 * designer who asked for diagrams spread across the screen found every chain drawn that way.
 */
const ASPECT = 0.2;
/** How far two lines from one block may run together and still read as a fork, not as one line. */
const FORK = 60;
export function scoreOf(t: Metrics): number {
  // Past readable, a little for using more of the pane: on a wide screen, of two drawings equally
  // clear, the one drawn across it and larger, not the tall one drawn small in its middle.
  const room = 0.1 * Math.min(0.4, Math.max(0, Math.min(t.scale, MAX_SCALE) - READABLE));
  return Math.min(1, t.scale / READABLE) + room - 0.05 * t.crossings - 0.1 * t.wraps - 0.05 * t.through - 0.08 * t.labelClash
    - 0.002 * t.corners - 0.002 * t.overlap - 0.1 * (t.skew ?? 0) - 0.02 * (t.stubs ?? 0) - 0.0004 * (t.shared ?? 0)
    - 0.02 * (t.lanes ?? 0) - 0.2 * (t.collide ?? 0) - ASPECT * (t.aspect ?? 0);
}

/** Doppelgeist's own engine, both ways round. */
function doppelCandidates(m: Model, o: GeometryOptions): Raw[] {
  const draw = (mm: Model, oo: GeometryOptions, down: boolean) => {
    const inner = withoutPorts(mm, oo.ports);
    const lr = arrangeAll(inner);
    const layout = down ? topDown(inner, lr) : lr;
    return { layout, geometry: doppelGeometry(mm, layout, { ...oo, selected: null }) };
  };
  const ways = withoutPorts(m, o.ports).links.length ? [false, true] : [false];
  const out: Raw[] = ways.map((down) => ({ ...draw(m, o, down), redo: async (mm, oo) => draw(mm, oo, down) }));
  // And spread across the screen as a designer would arrange it (spread.ts). Not with subsystems:
  // their frames need the bands the layered layout keeps.
  const spreadOut = (mm: Model, oo: GeometryOptions) => {
    const layout = spread(withoutPorts(mm, oo.ports));
    return { layout, geometry: { ...doppelGeometry(mm, layout, { ...oo, selected: null }), setting: 'Doppelgeist, spread' } };
  };
  if (!m.groups.length && withoutPorts(m, o.ports).links.length) out.push({ ...spreadOut(m, o), redo: async (mm, oo) => spreadOut(mm, oo) });
  return out;
}

async function elkCandidates(m: Model, o: GeometryOptions): Promise<Raw[]> {
  // Loaded only when wanted: it is the largest thing Doppelgeist ships after Mermaid.
  const { elkGeometry, ELK_SETTINGS } = await import('./elk.ts');
  const out: Raw[] = [];
  // With context, each setting again with the pills as ports on the frame's edge (elk.ts `edge`).
  const settings = o.ports.size ? [...ELK_SETTINGS, ...ELK_SETTINGS.filter((s) => s.cycles === 'GREEDY').map((s) => ({ ...s, edge: true }))] : ELK_SETTINGS;
  for (const s of settings) {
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
  const without = async (chosen: Set<number>) => {
    let drop = chosen;
    let { model, back } = withoutLinks(m, drop);
    // The ports stay ports: one whose every line became a stub simply gets no pill, while still
    // being kept out of the subsystem's own blocks.
    let again = await c.redo(model, o);
    // Laid out without them, a stub's two blocks can land side by side: a line again there.
    const near = neighbourStubs(m, again.geometry, drop);
    if (near.size) {
      drop = new Set([...drop].filter((i) => !near.has(i)));
      ({ model, back } = withoutLinks(m, drop));
      again = await c.redo(model, o);
    }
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
/** The context drawn beside the frame, off its edge (auto.ts candidates, `context beside`). */
const offEdge = (g: Geometry) => !!g.beside && g.pills.length > 0 && /context beside/.test(g.setting);

/** Something in the drawing cannot be read: a label in the way, or shapes on top of each other. */
const unclear = (t: Metrics) => t.labelClash > 0 || (t.collide ?? 0) > 0;

export async function candidates(m: Model, o: GeometryOptions, pane: FitPane, engine: EngineChoice = 'auto', direction: DirectionChoice = 'auto'): Promise<Candidate[]> {
  m = settleLinks(m, o.ports);
  const all = await allCandidates(m, o, pane, engine);
  if (direction === 'auto') return all;
  // A direction asked for is kept whenever there is a drawing that way at all, unless that way
  // hangs the context beside the frame while another reads clearly with it on the edge: top-down,
  // the ticket-holds seating diagram put a pill on a block every time, and drew Email, Checkout and
  // Holds far off the frame. Context on the edge comes first; the card says which way it went.
  const flow = direction === 'across' ? 'LR' : 'TD';
  const that = all.filter((c) => c.geometry.flow === flow);
  const onEdge = (c: Candidate) => !unclear(c.metrics) && !offEdge(c.geometry);
  if (o.ports?.size && !that.some(onEdge) && all.some(onEdge)) return all;
  return that.length ? that : all;
}

async function allCandidates(m: Model, o: GeometryOptions, pane: FitPane, engine: EngineChoice): Promise<Candidate[]> {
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
  return ranked(m, o, pane, distinct);
}

/** How far apart two blocks must be, along one axis, for which comes first to be part of the picture, px. */
const ORDER_SLACK = 40;

/**
 * Whether a drawing keeps the picture a saved arrangement had for `ids`: every two of them that
 * were clearly one above the other (or one left of the other) still are, the same way round.
 */
export function orderKept(saved: Layout, layout: Layout, ids: readonly string[]): boolean {
  const at = ids.filter((id) => saved[id] && layout[id]);
  for (let i = 0; i < at.length; i++) {
    for (let j = i + 1; j < at.length; j++) {
      const a = at[i]!, b = at[j]!;
      for (const k of ['x', 'y'] as const) {
        const was = saved[b]![k] - saved[a]![k], now = layout[b]![k] - layout[a]![k];
        if (Math.abs(was) > ORDER_SLACK && Math.sign(was) !== Math.sign(now)) return false;
      }
    }
  }
  return true;
}

/**
 * Auto's drawings that keep a saved arrangement's picture through a small change: `ids` (the blocks
 * it had) each stay above, below, left or right of one another as they were (orderKept), with the
 * blocks the change added among them. Ranked as `all` was: clear first, context on the edge first.
 */
export function keptPlaces(all: readonly Candidate[], saved: Layout, ids: readonly string[]): Candidate[] {
  return all.filter((c) => orderKept(saved, c.layout, ids));
}

/** Candidates measured as they will be drawn, and ranked: clear first, context on the edge first, then by score. */
async function ranked(m: Model, o: GeometryOptions, pane: FitPane, distinct: Raw[]): Promise<Candidate[]> {
  const drawn = [];
  for (const c of distinct) drawn.push(...(await thinned(m, o, c)));
  // Measured as it will be drawn: with its pills on the frame's edge (seatPills), and also with
  // the context where the engine put it. ELK lays the context out beside the frame with room for
  // every label; moving it onto the frame's edge afterwards, and routing its lines again, is what
  // put pills on blocks and labels under them on diagram after diagram. Whichever reads better wins.
  return drawn.flatMap((c) => {
    // Already where it is to be drawn (pills placed on the edge by ELK): measured as it is.
    if (c.geometry.beside) return [{ geometry: c.geometry, layout: c.layout, metrics: measure(m, c.geometry, pane), score: scoreOf(measure(m, c.geometry, pane)) }];
    const seated = seatPills(m, c.geometry, o.ports, new Map(), o.style);
    const asLaid = seated !== c.geometry && c.geometry.engine === 'elk'
      ? [{ ...c.geometry, setting: `${c.geometry.setting}, context beside`, beside: true }] : [];
    return [seated, ...asLaid].map((geometry) => {
      const metrics = measure(m, geometry, pane);
      return { geometry, layout: c.layout, metrics, score: scoreOf(metrics) };
    });
  })
    // A label is part of the drawing like a block: one on another label or on a block cannot be
    // read, so a drawing where every label is clear comes before any where one is not, whatever
    // else it scores (a door-control diagram drew a label under a block for a smaller share of
    // lines running together). Then the score; a tie keeps the earlier: Doppelgeist's own, then ELK.
    .map((c, i) => ({ c, i }))
    // Among clear ones, context on the frame's edge before context hung beside it: a reviewer
    // reads a pill on the edge as the subsystem's way in or out; one floating at the end of a long
    // line, as just another block. Beside is the way out when no edge drawing reads clearly.
    .sort((a, b) => (Number(unclear(a.c.metrics)) - Number(unclear(b.c.metrics))) || (Number(offEdge(a.c.geometry)) - Number(offEdge(b.c.geometry)))
      || (b.c.score - a.c.score) || (a.i - b.i))
    .map(({ c }) => c);
}

/**
 * Doppelgeist's own drawing at these positions, with the same connectors as before when `keep` is
 * given (a drag must not make the letters vanish and every long line come back), or with
 * connectors chosen afresh on a dense diagram. Used for layouts someone arranged by hand.
 */
export function doppelThinned(m: Model, layout: Layout, o: GeometryOptions, keep?: ReadonlySet<number>): Geometry {
  m = settleLinks(m, o.ports);
  const seat = (g: Geometry) => seatPills(m, g, o.ports, pinsOf(layout), o.style);
  const full = doppelGeometry(m, layout, o);
  // Without merging (Ghost mode) no connector is chosen afresh, but the ones already drawn stay:
  // otherwise the first edit brought every long line back.
  if (!o.merge && !keep?.size) return seat(full);
  const drop = keep ?? (isDense(m) ? chooseStubs(full, (l) => flat(l.points, l.curve)) : new Set<number>());
  if (!drop.size) return seat(full);
  const { model, back } = withoutLinks(m, drop);
  const thin = doppelGeometry(model, layout, o);
  // Blocks someone put side by side are joined by a line, not by two letters.
  const near = neighbourStubs(m, thin, drop, { fit: true });
  if (!near.size) return seat(addStubs(m, thin, back, drop));
  const rest = new Set([...drop].filter((i) => !near.has(i)));
  if (!rest.size) return seat(full);
  const kept = withoutLinks(m, rest);
  return seat(addStubs(m, doppelGeometry(kept.model, layout, o), kept.back, rest));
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
 * drawing ELK's positions with Doppelgeist's lines. A layout someone dragged matches nothing, and
 * is drawn by Doppelgeist's engine exactly where they left it.
 */
export async function matchSaved(m: Model, saved: Layout, o: GeometryOptions, pane: FitPane): Promise<Candidate | null> {
  const all = await candidates(m, o, pane, 'elk');
  return all.find((c) => sameLayout(m, o.ports, c.layout, saved)) ?? null;
}

/** How far a block may sit from where the saved arrangement had it and still count as the same picture, px. */
export const SAME_PICTURE = 90;

/**
 * The engine drawing that is the saved arrangement again, after a change that moved nothing on
 * purpose: every block of the subsystem within SAME_PICTURE of where it was, measured from the
 * drawing's top left (a frame grown taller shifts everything alike). A change that lengthens a line's
 * label moves ELK's blocks a few pixels, so matchSaved no longer finds its drawing, and the saved
 * positions were drawn with Doppelgeist's own lines instead: the same picture, worse lines. Of the
 * drawings close enough, the closest; null when none is, and the saved layout is kept as it is.
 */
export function sameArrangement(m: Model, ports: ReadonlySet<string>, saved: Layout, all: readonly Candidate[]): Candidate | null {
  const ids = withoutPorts(m, ports).elements.map((e) => e.id);
  if (!ids.length || ids.some((id) => !saved[id])) return null;
  const corner = (l: Layout) => ({ x: Math.min(...ids.map((id) => l[id]!.x)), y: Math.min(...ids.map((id) => l[id]!.y)) });
  const s = corner(saved);
  let best: { c: Candidate; off: number } | null = null;
  for (const c of all) {
    if (ids.some((id) => !c.layout[id])) continue;
    const k = corner(c.layout);
    const off = Math.max(...ids.map((id) => Math.hypot((c.layout[id]!.x - k.x) - (saved[id]!.x - s.x), (c.layout[id]!.y - k.y) - (saved[id]!.y - s.y))));
    if (off <= SAME_PICTURE && (!best || off < best.off)) best = { c, off };
  }
  return best?.c ?? null;
}
