/**
 * Drawing the three dynamic dialects: state machines, sequences and activities.
 *
 * These are generated from the code rather than drawn by a reviewer, so they are read-only
 * and laid out entirely from their own contents — there is no dragging and nothing to
 * persist. That is also why none of this shares the component renderer: a state machine and
 * a sequence have nothing in common with a box-and-arrow component diagram beyond the file
 * extension, and pushing them through that renderer is exactly what produced an empty
 * canvas and a status line claiming the generated file held nothing.
 *
 * State machines and activities ARE graphs, and both read downward, so both go through
 * `layoutFlow` (src/core/flow.ts): one layered layout with orthogonal routing, which is
 * where the ranking, the dummy nodes that keep a long edge off the boxes it skips, and the
 * guard placement live. This module only draws what that returns.
 *
 * A sequence is not a graph at all — participants are columns and messages are rows, in
 * the order written — so it keeps its own small layout here. The one idea it borrows from
 * the graph side is sizing a gap for the caption that has to sit in it: a column gap is
 * widened for the widest message label that crosses it, exactly as a row gap is.
 *
 * These views are generated, so their CONTENT is read-only: there is nothing here to
 * rename, add or delete, and a reviewer who wants the diagram to say something else changes
 * the code. Their ARRANGEMENT is not read-only. Auto-layout is a starting point, and the
 * person reading the diagram is better placed than any algorithm to decide that one branch
 * belongs to the left — so every node can be dragged, and where it is put is kept in the
 * same `.doppel/layout/<diagram>.json` sidecar the static diagrams use. Dragging is
 * therefore reported upward (`handlers.onDragStart`) and each render returns the positions
 * it actually drew at, which is what the caller needs in order to move anything at all.
 */
import { layoutFlow, roundedPath, type Anchor, type FlowEdge, type FlowLayout, type FlowNode, type FlowRoute, type FlowShape, type Pinned, type Point, type Rect } from '../core/flow.ts';
import { layoutFlowElk, type FlowFold } from '../core/flow-elk.ts';
import { foldExits } from '../core/state-fold.ts';
import { parse as parseState, START as S_START, END as S_END, type StateDiagram } from '../core/state.ts';
import { parse as parseSequence, type SeqFragment, type SequenceDiagram } from '../core/sequence.ts';
import { parse as parseActivity, START as A_START, END as A_END, type ActivityDiagram } from '../core/activity.ts';
import type { Dialect } from '../core/paths.ts';
import { fitBox } from './render.ts';

/** What a dynamic view reports back when the reviewer starts dragging one of its nodes. */
export interface DynamicHandlers {
  onDragStart(id: string, ev: PointerEvent): void;
  /** Right-click on a node (a state, a step, a participant): go to its code. */
  onNodeMenu?(id: string, ev: MouseEvent): void;
  /** Right-click on a sequence message, by its index: go to the code it names. */
  onMessageMenu?(index: number, ev: MouseEvent): void;
}

export interface DynamicOptions {
  /** Hand-placed positions to honour, keyed by node (or participant) id. */
  pinned?: Pinned;
  handlers?: DynamicHandlers;
  /**
   * Identifies the file being drawn. Two draws with the same key are the same diagram in
   * different positions — a drag — so the second reuses the first's elements and only moves
   * them. Leave it out and every draw rebuilds, which is right for a one-off render.
   */
  key?: string;
  /**
   * Called when a better layout for this view is ready (a state machine laid out by ELK, which
   * is asynchronous): the caller draws the view again, and gets it.
   */
  onLayout?: () => void;
}

/** ELK's layouts of state machines, by the graph they are of; one asked for at a time each. */
const elkLayouts = new Map<string, FlowLayout>();
const elkAsked = new Set<string>();

/** Where each node was actually drawn, so the caller can move one from where it is. */
export type DrawnPositions = Record<string, { x: number; y: number }>;

const NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
}

const boxWidth = (name: string) => Math.max(130, 28 + name.length * 8.2);
const BOX_H = 46;
/** A diamond carries its text across the narrow middle of the shape, so it needs room its
 *  text alone does not account for, and more height than a box or the points pinch it. */
const diamondWidth = (name: string) => boxWidth(name) + 56;
const DIAMOND_H = 70;
const PSEUDO_R = 11;
const PAD = 52;

/**
 * A name in lines of about WRAP characters, broken between words. A step Kiro maps from code is
 * often a sentence ("Look up SOC from OCV table, move remaining charge a quarter of the way to
 * it, clamp, …"), and one line made a box as wide as the screen.
 */
const WRAP = 30;
const LINE = 16;
export function nameLines(name: string): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of name.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > WRAP) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [name];
}
const longest = (lines: string[]) => lines.reduce((a, b) => (b.length > a.length ? b : a), '');
const boxSize = (name: string) => {
  const lines = nameLines(name);
  return { w: boxWidth(longest(lines)), h: BOX_H + (lines.length - 1) * LINE };
};
/** A diamond narrows away from its middle, so each line more makes it taller and wider too. */
const diamondSize = (name: string) => {
  const lines = nameLines(name);
  return { w: diamondWidth(longest(lines)) * (1 + 0.3 * (lines.length - 1)), h: DIAMOND_H + (lines.length - 1) * 22 };
};
/** The name centred on the shape, a line each. */
function nameText(w: number, h: number, name: string): SVGTextElement {
  const lines = nameLines(name);
  const t = el('text', { x: w / 2, y: h / 2 + 5 - ((lines.length - 1) * LINE) / 2, class: 'dynName', 'text-anchor': 'middle' });
  lines.forEach((line, i) => t.append(el('tspan', { x: w / 2, dy: i ? LINE : 0 }, line)));
  return t;
}

function arrowDefs(svg: SVGSVGElement): void {
  const defs = el('defs');
  // Two markers rather than one tinted by CSS: a proposed edge is drawn in the proposal
  // colour, and an arrowhead left grey at the end of a purple dashed line reads as a
  // different line arriving.
  for (const [id, fill] of [['dyn-arrow', '#4a4f5c'], ['dyn-arrow-proposed', '#7a4bd6']] as const) {
    const mk = el('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse' });
    mk.append(el('path', { d: 'M0,0 L10,5 L0,10 z', fill }));
    defs.append(mk);
  }
  svg.append(defs);
}

const marker = (proposed: boolean) => `url(#${proposed ? 'dyn-arrow-proposed' : 'dyn-arrow'})`;

/** Minimum canvas, so a two-box diagram is not blown up to fill the pane. */
const MIN_W = 480, MIN_H = 320;

function viewBoxOf(svg: SVGSVGElement, b: Rect): void {
  // The content is CENTRED in any slack the minimum adds. Applying the floor to the width
  // alone leaves the origin where the content starts, which drew every diagram narrower
  // than the minimum hard against the left edge with the empty space piled up to its right.
  svg.setAttribute('viewBox', fitBox(b.x - PAD, b.y - PAD, b.w + PAD * 2, b.h + PAD * 2, MIN_W, MIN_H));
}

function fitRects(svg: SVGSVGElement, rects: Rect[]): void {
  if (!rects.length) { svg.setAttribute('viewBox', `0 0 ${MIN_W} ${MIN_H}`); return; }
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const w = Math.max(...rects.map((r) => r.x + r.w)) - x;
  const h = Math.max(...rects.map((r) => r.y + r.h)) - y;
  viewBoxOf(svg, { x, y, w, h });
}

/** Makes one drawn node draggable. The listener is on the node's own group, so the whole
 *  shape — border, fill, caption and req tag — is the handle, as it is for a static block. */
function draggable(node: SVGGElement, id: string, drag?: DynamicHandlers): SVGGElement {
  node.setAttribute('data-id', id);
  if (drag) {
    node.classList.add('draggable');
    node.addEventListener('pointerdown', (ev) => { if ((ev as PointerEvent).button === 0) drag.onDragStart(id, ev as PointerEvent); });
    if (drag.onNodeMenu) node.addEventListener('contextmenu', (ev) => { ev.preventDefault(); drag.onNodeMenu!(id, ev as MouseEvent); });
  }
  return node;
}

function drawPseudo(g: SVGGElement, p: Rect, kind: 'start' | 'end', id?: string, drag?: DynamicHandlers): SVGGElement {
  // Everything inside a node is drawn at a LOCAL origin and the group is translated into
  // place, for every shape alike. That is what lets a redraw move a node by writing one
  // attribute instead of recomputing the coordinates of each circle, rect and caption.
  const cx = p.w / 2, cy = p.h / 2;
  // A pseudostate is a small circle, so it is wrapped in a group with an invisible square
  // that can actually be grabbed — an 11px dot is a cruel drag target.
  const node = el('g', { class: 'dynNode', transform: `translate(${p.x},${p.y})` });
  node.append(el('rect', { x: 0, y: 0, width: p.w, height: p.h, class: 'dynHit' }));
  node.append(el('circle', { cx, cy, r: PSEUDO_R, class: `dynPseudo ${kind}` }));
  if (kind === 'end') node.append(el('circle', { cx, cy, r: PSEUDO_R - 4, class: 'dynPseudoCore' }));
  if (id) draggable(node, id, drag);
  g.append(node);
  return node;
}

function drawBox(g: SVGGElement, p: Rect, name: string, req: string[], rounded: number, status?: string, id?: string, drag?: DynamicHandlers, kind = ''): SVGGElement {
  const node = el('g', { class: 'dynNode', transform: `translate(${p.x},${p.y})` });
  if (id) draggable(node, id, drag);
  node.append(el('rect', { width: p.w, height: p.h, rx: rounded, class: `dynBody${kind ? ` ${kind}` : ''}${status && status !== 'approved' ? ` ${status}` : ''}` }));
  node.append(nameText(p.w, p.h, name));
  if (req.length) node.append(el('text', { x: p.w - 8, y: 14, class: 'dynReq', 'text-anchor': 'end' }, req.join(' ')));
  g.append(node);
  return node;
}

function drawDiamond(g: SVGGElement, p: Rect, name: string, req: string[], id?: string, drag?: DynamicHandlers): SVGGElement {
  const node = el('g', { class: 'dynNode', transform: `translate(${p.x},${p.y})` });
  if (id) draggable(node, id, drag);
  const w = p.w, h = p.h;
  node.append(el('path', { d: `M${w / 2},0 L${w},${h / 2} L${w / 2},${h} L0,${h / 2} z`, class: 'dynBody decision' }));
  node.append(nameText(w, h, name));
  if (req.length) node.append(el('text', { x: w / 2, y: h - 10, class: 'dynReq', 'text-anchor': 'middle' }, req.join(' ')));
  g.append(node);
  return node;
}

/**
 * Draws a ranked graph: routes first, then shapes on top, so no line is seen crossing the
 * box it ends at. `shapeOf` decides how each id is drawn and how wide `layoutFlow` is told
 * it is — the two have to agree or the arrowheads land off the shape.
 */
/**
 * What a previous draw of this exact file left in the SVG, so a redraw can move it instead
 * of building it again.
 *
 * Rebuilding is what made dragging feel heavy. Recomputing the layout is not the problem —
 * measured at about 0.15ms for a seven-node diagram — but `replaceChildren` throws away
 * every element and the browser then re-shapes the text of every caption from scratch, and
 * that is the single most expensive thing on this canvas. Nothing about a node's CONTENT
 * changes while it is being dragged: only where it is, and where the lines between go. So a
 * redraw of the same file writes a transform per node, a `d` per edge and a position per
 * caption, and touches nothing else.
 *
 * `key` identifies the file. A different one, or an SVG something else has cleared (the
 * static renderer draws into the same element), rebuilds from scratch.
 */
interface FlowDom {
  key: string;
  /** How many frames it drew: a layout with a different number is drawn afresh. */
  frames: number;
  g: SVGGElement;
  nodes: Map<string, SVGGElement>;
  paths: SVGPathElement[];
  labels: Map<number, SVGTextElement>;
}
const flowDom = new WeakMap<SVGSVGElement, FlowDom>();

/** Writes only when the value differs: an unchanged attribute costs no invalidation. */
function attr(node: Element, name: string, value: string | number): void {
  const v = String(value);
  if (node.getAttribute(name) !== v) node.setAttribute(name, v);
}

/**
 * ELK's drawing with some nodes moved by hand: those nodes where they were put, their own lines
 * routed again, and every other line exactly as ELK drew it. Routing them all again (flow.ts)
 * moved lines that had nothing to do with the node dragged and ran them into each other; routing
 * the moved node's own lines with flow.ts looped them round boxes and sent a decision's "no" out
 * of the same point as its "yes". So they are routed here, by ELK's rules (routeLike).
 */
function keepElk(base: FlowLayout, nodes: FlowNode[], edges: FlowEdge[], pinned: Pinned): FlowLayout {
  const moved = new Set(nodes.filter((n) => {
    const b = base.boxes.get(n.id), p = pinned[n.id];
    return !!b && !!p && (Math.abs(b.x - p.x) > 0.5 || Math.abs(b.y - p.y) > 0.5);
  }).map((n) => n.id));
  if (!moved.size) return base;
  const boxes = new Map(base.boxes);
  for (const id of moved) { const b = base.boxes.get(id)!; boxes.set(id, { ...b, x: pinned[id]!.x, y: pinned[id]!.y }); }
  const touches = (i: number) => moved.has(edges[i]!.from) || moved.has(edges[i]!.to);
  const shape = new Map(nodes.map((n) => [n.id, n.shape] as const));
  const redone = edges.flatMap((_, i) => (touches(i) && edges[i]!.from !== edges[i]!.to ? [routeLike(i, edges, boxes, shape)] : []));
  const routes = [...base.routes.filter((r) => !touches(r.edge) || edges[r.edge]!.from === edges[r.edge]!.to), ...redone].sort((a, b) => a.edge - b.edge);
  const pts = [...[...boxes.values()].flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]), ...routes.flatMap((r) => r.points)];
  const x = Math.min(...pts.map((p) => p.x)), y = Math.min(...pts.map((p) => p.y));
  const bounds = { x, y, w: Math.max(...pts.map((p) => p.x)) - x, h: Math.max(...pts.map((p) => p.y)) - y };
  return { boxes, routes, bounds, ...(base.frames ? { frames: base.frames } : {}) };
}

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
function routeLike(i: number, edges: FlowEdge[], boxes: Map<string, Rect>, shape: Map<string, FlowShape>): FlowRoute {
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
  let best: { pts: Point[]; cost: number } | null = null;
  for (const out of outs) for (const into of ins) {
    const s = sidePoint(a, out), t = sidePoint(b, into);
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
      const cost = run + (pts.length - 2) * 40 + (out === 'S' || outs.length === 1 ? 0 : 30) + (into === 'N' ? 0 : 30);
      if (!best || cost < best.cost) best = { pts, cost };
    }
  }
  // Nothing clear: round the outside on the right, which crosses no shape.
  const far = Math.max(...[...boxes.values()].map((r) => r.x + r.w)) + 24;
  const back = sidePoint(a, 'E'), home = sidePoint(b, 'E');
  const points = best?.pts ?? [back, { x: far, y: back.y }, { x: far, y: home.y }, home];
  const first = points[0]!, second = points[1] ?? first;
  const longest = points.slice(1).map((p2, k) => [points[k]!, p2] as const).sort((x, y) => (Math.abs(y[1].x - y[0].x) + Math.abs(y[1].y - y[0].y)) - (Math.abs(x[1].x - x[0].x) + Math.abs(x[1].y - x[0].y)))[0]!;
  const label = !e.label ? undefined : shape.get(e.from) === 'diamond'
    ? { text: e.label, x: first.x + (second.x > first.x ? 8 : second.x < first.x ? -8 : 6), y: first.y + (second.y > first.y ? 14 : -6), anchor: (second.x < first.x ? 'end' : 'start') as Anchor }
    : { text: e.label, x: (longest[0].x + longest[1].x) / 2 + (longest[0].x === longest[1].x ? 6 : 0), y: (longest[0].y + longest[1].y) / 2 - (longest[0].y === longest[1].y ? 5 : 0), anchor: (longest[0].x === longest[1].x ? 'start' : 'middle') as Anchor };
  return { edge: i, points, ...(label ? { label } : {}) };
}

function drawFlow(
  svg: SVGSVGElement,
  nodes: FlowNode[],
  edges: FlowEdge[],
  proposedEdge: (i: number) => boolean,
  paint: (g: SVGGElement, id: string, box: Rect) => SVGGElement,
  pinned: Pinned,
  key: string | undefined,
  elk?: () => void,
  fold?: FlowFold,
): DrawnPositions {
  if (!nodes.length) {
    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${MIN_W} ${MIN_H}`);
    flowDom.delete(svg);
    return {};
  }

  // ELK's layout once it is ready. Arranged by hand, ELK's drawing is kept and only the lines of
  // the nodes someone moved are routed again (keepElk); without ELK's drawing, flow.ts for all.
  const sig = elk ? JSON.stringify([nodes, edges]) : '';
  const base = elk ? elkLayouts.get(sig) : undefined;
  const { boxes, routes, bounds, frames = [] } = base
    ? (Object.keys(pinned).length ? keepElk(base, nodes, edges, pinned) : base)
    : layoutFlow(nodes, edges, pinned);
  if (elk && !elkLayouts.has(sig) && !elkAsked.has(sig)) {
    elkAsked.add(sig);
    layoutFlowElk(nodes, edges, fold).then((l) => { elkLayouts.set(sig, l); elk!(); }).catch(() => undefined);
  }
  const drawn: DrawnPositions = {};
  for (const [id, b] of boxes) drawn[id] = { x: b.x, y: b.y };

  const cached = flowDom.get(svg);
  const reusable = cached
    && key !== undefined && cached.key === key
    && cached.g.parentNode === svg
    && cached.paths.length === routes.length
    && cached.frames === frames.length
    && nodes.every((n) => cached.nodes.has(n.id));

  if (reusable) {
    const dom = cached!;
    for (const n of nodes) attr(dom.nodes.get(n.id)!, 'transform', `translate(${boxes.get(n.id)!.x},${boxes.get(n.id)!.y})`);
    routes.forEach((r, i) => {
      attr(dom.paths[i]!, 'd', roundedPath(r.points));
      const text = dom.labels.get(i);
      if (r.label && text) {
        attr(text, 'x', r.label.x);
        attr(text, 'y', r.label.y);
        attr(text, 'text-anchor', r.label.anchor);
      }
    });
    viewBoxOf(svg, bounds);
    return drawn;
  }

  svg.replaceChildren();
  arrowDefs(svg);
  const g = el('g');
  svg.append(g);

  // Frames first, behind everything: the states whose shared exits leave from the frame.
  for (const fr of frames) {
    g.append(el('rect', { x: fr.x, y: fr.y, width: fr.w, height: fr.h, rx: 16, class: 'dynFrame' }));
    g.append(el('text', { x: fr.x + 14, y: fr.y + 21, class: 'dynFrameLabel' }, fr.label));
  }

  const paths: SVGPathElement[] = [];
  const labels = new Map<number, SVGTextElement>();
  routes.forEach((r, i) => {
    const proposed = proposedEdge(r.edge);
    const path = el('path', {
      d: roundedPath(r.points),
      class: `dynEdge${proposed ? ' proposed' : ''}`,
      'marker-end': marker(proposed),
    });
    g.append(path);
    paths.push(path);
    // A shared exit starts with a dot on the frame's edge: the frame's line, not a state's.
    if (r.fromFrame && r.points[0]) g.append(el('circle', { cx: r.points[0].x, cy: r.points[0].y, r: 4.5, class: 'dynExitStart' }));
    if (r.label) {
      const text = el('text', { x: r.label.x, y: r.label.y, class: 'dynLabel', 'text-anchor': r.label.anchor }, r.label.text);
      g.append(text);
      labels.set(i, text);
    }
  });

  // Nodes last, so no line is seen crossing the box it ends at. `paint` hands each group
  // straight back, which is both cheaper and sturdier than reading them out of the DOM
  // afterwards — there is nothing to re-query and nothing to get out of step with.
  const byId = new Map<string, SVGGElement>();
  for (const n of nodes) byId.set(n.id, paint(g, n.id, boxes.get(n.id)!));

  viewBoxOf(svg, bounds);
  if (key !== undefined) flowDom.set(svg, { key, frames: frames.length, g, nodes: byId, paths, labels });
  else flowDom.delete(svg);
  return drawn;
}

// ---------------------------------------------------------------- state

export function renderState(svg: SVGSVGElement, d: StateDiagram, opts: DynamicOptions = {}): DrawnPositions {
  // Pseudostates exist only where a transition actually mentions them.
  const used = new Set<string>();
  for (const t of d.transitions) { used.add(t.from); used.add(t.to); }
  const byId = new Map(d.states.map((s) => [s.id, s] as const));

  const nodes: FlowNode[] = [
    ...(used.has(S_START) ? [{ id: S_START, w: PSEUDO_R * 2, h: PSEUDO_R * 2, shape: 'dot' as FlowShape }] : []),
    // Wider by the round ends, so a name never runs into them.
    ...d.states.map((s) => { const b = boxSize(s.name); return { id: s.id, w: b.w + 18, h: b.h, shape: 'box' as FlowShape }; }),
    ...(used.has(S_END) ? [{ id: S_END, w: PSEUDO_R * 2, h: PSEUDO_R * 2, shape: 'dot' as FlowShape }] : []),
  ];
  const edges: FlowEdge[] = d.transitions.map((t) => ({ from: t.from, to: t.to, label: t.label }));
  // Exits most states share (into Fault, into Shutdown) drawn once, from a frame round those states.
  const f = foldExits(d.states.map((s) => s.id), d.transitions);
  const fold: FlowFold | undefined = f ? {
    members: f.members, folded: f.folded, caption: 'From any of these states',
    exits: f.exits.map((x) => ({ to: x.to, label: x.label, edge: x.transitions[0]! })),
  } : undefined;

  return drawFlow(svg, nodes, edges, (i) => !!d.transitions[i]?.proposed, (g, id, box) => {
    const s = byId.get(id);
    return s
      // A state is a capsule in teal: never mistaken for a component's block.
      ? drawBox(g, box, s.name, s.req, Math.min(box.h / 2, 23), s.status, id, opts.handlers, 'state')
      : drawPseudo(g, box, id === S_START ? 'start' : 'end', id, opts.handlers);
  }, opts.pinned ?? {}, opts.key, opts.onLayout, fold);
}

// ---------------------------------------------------------------- activity

/**
 * Where each edge into the end goes. A flow with three or more ways out (every reject of a
 * check-in, every return of a calculation) drew them all into one dot at the bottom, the last
 * stretch of each on top of the others; UML allows a final node per branch, so each gets its own
 * (`end`, `end~2`, …), drawn just below where that branch stops.
 */
export function endsFor(edges: ReadonlyArray<{ to: string }>, end: string): string[] {
  const into = edges.filter((e) => e.to === end).length;
  let n = 0;
  return edges.map((e) => (e.to !== end || into < 3 ? e.to : ++n === 1 ? end : `${end}~${n}`));
}

export function renderActivity(svg: SVGSVGElement, d: ActivityDiagram, opts: DynamicOptions = {}): DrawnPositions {
  const to = endsFor(d.edges, A_END);
  const used = new Set<string>();
  d.edges.forEach((e, i) => { used.add(e.from); used.add(to[i]!); });
  const byId = new Map(d.nodes.map((n) => [n.id, n] as const));
  const ends = [...used].filter((id) => id === A_END || id.startsWith(`${A_END}~`));

  const nodes: FlowNode[] = [
    ...(used.has(A_START) ? [{ id: A_START, w: PSEUDO_R * 2, h: PSEUDO_R * 2, shape: 'dot' as FlowShape }] : []),
    ...d.nodes.map((n) => n.kind === 'decision'
      ? { id: n.id, ...diamondSize(n.name), shape: 'diamond' as FlowShape }
      : { id: n.id, ...boxSize(n.name), shape: 'box' as FlowShape }),
    ...ends.map((id) => ({ id, w: PSEUDO_R * 2, h: PSEUDO_R * 2, shape: 'dot' as FlowShape })),
  ];
  const edges: FlowEdge[] = d.edges.map((e, i) => ({ from: e.from, to: to[i]!, label: e.label }));

  return drawFlow(svg, nodes, edges, (i) => !!d.edges[i]?.proposed, (g, id, box) => {
    const n = byId.get(id);
    if (!n) return drawPseudo(g, box, id === A_START ? 'start' : 'end', id, opts.handlers);
    if (n.kind === 'decision') return drawDiamond(g, box, n.name, n.req, id, opts.handlers);
    return drawBox(g, box, n.name, n.req, 10, n.status, id, opts.handlers);
  }, opts.pinned ?? {}, opts.key, opts.onLayout);
}

// ---------------------------------------------------------------- sequence

const LIFELINE_TOP = 76;
/** Clear space between two lifelines, before widening for the captions that cross it. */
const COL_GAP = 56;
const MSG_GAP = 44;
/** A block's band above its first message, for its tab and condition, and its room below the last. */
const FRAG_HEAD = 30;
const FRAG_FOOT = 14;
/** A self-message is an arrow out and back on one lifeline, so its row has to be taller. */
const SELF_GAP = 46;
const SELF_W = 46;
// A sequence is read along its messages, so they are drawn larger than other captions (seqLabel).
const msgLabelWidth = (text: string) => (text ? text.length * 7 + 16 : 0);

/**
 * A sequence's rows are its message order, which is content, not arrangement — moving a
 * message would be claiming the code does something in a different order. Its COLUMNS are
 * arrangement: which lifeline sits where says nothing about behaviour, and putting the two
 * participants that talk most beside each other is exactly the edit that makes a crowded
 * diagram readable. So a participant drags horizontally and nothing drags vertically.
 */
export function renderSequence(svg: SVGSVGElement, d: SequenceDiagram, opts: DynamicOptions = {}): DrawnPositions {
  svg.replaceChildren();
  arrowDefs(svg);
  const g = el('g');
  svg.append(g);
  if (!d.participants.length) { svg.setAttribute('viewBox', `0 0 ${MIN_W} ${MIN_H}`); return {}; }
  const pinned = opts.pinned ?? {};

  // Participants' names at 15px (seqHead): wider heads than boxWidth's 13px.
  const widths = d.participants.map((p) => Math.max(140, 36 + p.name.length * 9.6));
  const index = new Map(d.participants.map((p, i) => [p.id, i] as const));

  // Each gap is as wide as the widest caption that has to sit in it. A message label is
  // centred on its own arrow, so a long one in a default-width gap runs under both
  // lifelines it spans and over whatever else is drawn there. Spread across every column
  // the message crosses, since a caption over three columns needs a third from each.
  const gaps = new Array(Math.max(0, d.participants.length - 1)).fill(COL_GAP);
  for (const m of d.messages) {
    const a = index.get(m.from), b = index.get(m.to);
    if (a === undefined || b === undefined || a === b) continue;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    // The caption runs between the two lifelines, centre to centre, so the boxes' half-widths on
    // the way already give it room; only the rest has to come from the gaps. Counted from box
    // edges instead, every gap was wider than its caption needed.
    let boxes = 0;
    for (let i = lo; i < hi; i++) boxes += widths[i]! / 2 + widths[i + 1]! / 2;
    const need = (msgLabelWidth(m.label) + 20 - boxes) / (hi - lo);
    for (let i = lo; i < hi; i++) gaps[i] = Math.max(gaps[i]!, need);
  }

  const xs = new Map<string, number>();
  let x = 0;
  d.participants.forEach((p, i) => {
    // A pinned participant keeps the column it was dragged to; an unpinned one still packs
    // from wherever the walk has got to, so moving one lifeline never shuffles the rest.
    const own = pinned[p.id];
    xs.set(p.id, own ? own.x + widths[i]! / 2 : x + widths[i]! / 2);
    x += widths[i]! + (i < gaps.length ? gaps[i]! : 0);
  });

  // Rows are measured, not evenly spaced: a self-message hangs an arrow below its own row
  // and a message with requirement ids carries a second line of text under its arrow, so
  // each row's spacing comes from what the row ABOVE it actually occupies.
  const isSelf = (i: number) => !!d.messages[i] && d.messages[i]!.from === d.messages[i]!.to;
  // Blocks (loop, opt, alt …) take a band above the message they start at, for their tab and
  // condition, and a little room below the one they end after; an alt's `else` takes a band too.
  const frags = d.fragments ?? [];
  const sectionsAt = (i: number) => frags.flatMap((f) => f.sections.filter((s) => s.at === i && s.at > f.from && s.at < f.to).map((s) => ({ f, s })));
  const startsAt = (i: number) => frags.filter((f) => f.from === i);
  const bands = (i: number) => sectionsAt(i).length + startsAt(i).length;
  const endsAt = (i: number) => frags.filter((f) => f.to === i);
  const ys: number[] = [];
  let y = LIFELINE_TOP + 26;
  d.messages.forEach((_, i) => {
    if (i) y += MSG_GAP + (isSelf(i - 1) ? SELF_GAP - 14 : 0) + (d.messages[i - 1]!.req.length ? 8 : 0) + FRAG_FOOT * endsAt(i).length;
    y += FRAG_HEAD * bands(i);
    ys.push(y);
  });
  const lastRow = ys.length - 1;
  const bottom = (ys[lastRow] ?? LIFELINE_TOP) + (isSelf(lastRow) ? SELF_GAP : 22) + 22 + FRAG_FOOT * endsAt(d.messages.length).length;

  for (const p of d.participants) {
    const cx = xs.get(p.id)!;
    g.append(el('line', { x1: cx, y1: LIFELINE_TOP, x2: cx, y2: bottom, class: 'lifeline' }));
  }

  // The blocks, behind the messages: inner ones sized first, so an outer one always holds them.
  const fragRects: Rect[] = [];
  const boxOf = new Map<SeqFragment, Rect>();
  for (const f of [...frags].sort((a, b) => b.depth - a.depth)) {
    let lo = Infinity, hi = -Infinity;
    for (let i = f.from; i < f.to; i++) {
      const m = d.messages[i]!;
      const a = xs.get(m.from), b = xs.get(m.to);
      if (a === undefined || b === undefined) continue;
      lo = Math.min(lo, a, b);
      hi = Math.max(hi, a, b, m.from === m.to ? a + SELF_W + msgLabelWidth(m.label) : -Infinity);
    }
    for (const c of frags) {
      const r = c !== f && c.depth > f.depth && c.from >= f.from && c.to <= f.to ? boxOf.get(c) : undefined;
      if (r) { lo = Math.min(lo, r.x - 12); hi = Math.max(hi, r.x + r.w + 12); }
    }
    if (!Number.isFinite(lo)) continue;
    const tabW = f.kind.length * 7.6 + 18;
    const left = lo - 30, right = Math.max(hi + 30, left + tabW + f.label.length * 7 + 40);
    // Its tab sits in its own band above its first message: after any `else` there, outer blocks first.
    const s0 = f.from;
    const rank = sectionsAt(s0).length + startsAt(s0).filter((o) => o.depth < f.depth).length;
    const top = ys[s0]! - 26 - FRAG_HEAD * bands(s0) + FRAG_HEAD * rank + 2;
    const last = f.to - 1;
    const inner = endsAt(f.to).filter((o) => o.depth > f.depth).length;
    const below = ys[last]! + (isSelf(last) ? SELF_GAP - 8 : 14) + FRAG_FOOT * inner + 4;
    const r = { x: left, y: top, w: right - left, h: below - top };
    boxOf.set(f, r);
    fragRects.push(r);
    g.append(el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 6, class: 'seqFrame' }));
    g.append(el('path', { d: `M${r.x},${r.y} h${tabW} v12 l-7,7 h${-(tabW - 7)} z`, class: 'seqFrameTab' }));
    g.append(el('text', { x: r.x + 8, y: r.y + 14, class: 'seqFrameKind' }, f.kind));
    if (f.label) g.append(el('text', { x: r.x + tabW + 10, y: r.y + 14, class: 'seqFrameCond' }, `[${f.label}]`));
    // An alt's `else` (a par's `and`): a dashed line across the block, with its own condition.
    for (const sec of f.sections) {
      if (sec.at <= f.from || sec.at >= f.to) continue;
      const k = sectionsAt(sec.at).filter((o) => o.f.depth < f.depth).length;
      const ly = ys[sec.at]! - 26 - FRAG_HEAD * bands(sec.at) + FRAG_HEAD * k + 4;
      g.append(el('line', { x1: r.x, y1: ly, x2: r.x + r.w, y2: ly, class: 'seqFrameSplit' }));
      if (sec.label) g.append(el('text', { x: r.x + 10, y: ly + 15, class: 'seqFrameCond' }, `[${sec.label}]`));
    }
  }

  d.messages.forEach((m, i) => {
    const my = ys[i]!;
    const from = xs.get(m.from), to = xs.get(m.to);
    if (from === undefined || to === undefined) return;
    const proposed = m.status === 'proposed';
    const cls = `dynEdge${proposed ? ' proposed' : ''}`;
    // A message is a thin line: a wide invisible one over it, and its caption, take the right-click.
    const menu = (node: SVGElement) => {
      const on = opts.handlers?.onMessageMenu;
      if (!on) return node;
      node.classList.add('dynMsgTarget');
      node.addEventListener('contextmenu', (ev) => { ev.preventDefault(); on(i, ev as MouseEvent); });
      return node;
    };

    if (m.from === m.to) {
      // A message to itself is an arrow out of its own lifeline and back into it.
      g.append(el('path', {
        d: `M${from},${my} L${from + SELF_W},${my} L${from + SELF_W},${my + SELF_GAP - 14} L${from + 3},${my + SELF_GAP - 14}`,
        class: cls, 'marker-end': marker(proposed),
      }));
      if (opts.handlers?.onMessageMenu) g.append(menu(el('path', { d: `M${from},${my} L${from + SELF_W},${my} L${from + SELF_W},${my + SELF_GAP - 14} L${from + 3},${my + SELF_GAP - 14}`, class: 'dynMsgHit' })));
      g.append(menu(el('text', { x: from + SELF_W + 10, y: my + 4, class: 'dynLabel seqLabel' }, m.label)));
      if (m.req.length) g.append(el('text', { x: from + SELF_W + 10, y: my + 19, class: 'dynReq' }, m.req.join(' ')));
      return;
    }

    // Stop a hair short of the target lifeline so the arrowhead sits against it rather
    // than straddling it.
    const dir = to > from ? -1 : 1;
    g.append(el('line', { x1: from, y1: my, x2: to + dir * 2, y2: my, class: cls, 'marker-end': marker(proposed) }));
    if (opts.handlers?.onMessageMenu) g.append(menu(el('line', { x1: from, y1: my, x2: to, y2: my, class: 'dynMsgHit' })));
    g.append(menu(el('text', { x: (from + to) / 2, y: my - 9, class: 'dynLabel seqLabel', 'text-anchor': 'middle' }, m.label)));
    if (m.req.length) g.append(el('text', { x: (from + to) / 2, y: my + 15, class: 'dynReq', 'text-anchor': 'middle' }, m.req.join(' ')));
  });

  // Heads and feet last, so no message line is seen running over a participant box. The
  // foot repeats the head, which is what lets a long sequence be read from the bottom.
  const rects: Rect[] = [];
  const drawn: DrawnPositions = {};
  d.participants.forEach((p, i) => {
    const w = widths[i]!;
    // A pinned column takes its corner straight from what was saved rather than back out of
    // the centre it was converted to: that round trip is lossy by an ulp, and a lifeline
    // that lands a hair off where it was dropped drifts further every time the file opens.
    const bx = pinned[p.id] ? pinned[p.id]!.x : xs.get(p.id)! - w / 2;
    const head: Rect = { x: bx, y: LIFELINE_TOP - BOX_H, w, h: BOX_H };
    const foot: Rect = { x: bx, y: bottom, w, h: BOX_H };
    rects.push(head, foot);
    drawn[p.id] = { x: head.x, y: head.y };
    // Both ends of a lifeline are the same handle: a long sequence is commonly read from
    // the bottom, and having to scroll back up to move a column would be absurd.
    drawBox(g, head, p.name, [], 6, undefined, p.id, opts.handlers, 'seqHead');
    drawBox(g, foot, p.name, [], 6, undefined, p.id, opts.handlers, 'seqHead');
  });
  // A self-message loop and its caption reach to the right of the lifeline it sits on, so
  // the view has to be widened for it — but only when there is one.
  const selfOn = d.messages.filter((m) => m.from === m.to);
  for (const m of selfOn) {
    rects.push({ x: xs.get(m.from)!, y: LIFELINE_TOP, w: SELF_W + msgLabelWidth(m.label) + 20, h: 1 });
  }
  fitRects(svg, [...rects, ...fragRects]);
  return drawn;
}

// ---------------------------------------------------------------- entry

/**
 * Parses and draws a dynamic view, returning where it put each node so the caller can drag
 * one from there. Returns null — not an empty object, which is what an empty diagram draws
 * — for a dialect this cannot draw at all.
 */
export function renderDynamic(svg: SVGSVGElement, dialect: Dialect, text: string, opts: DynamicOptions = {}): DrawnPositions | null {
  // The text IS the identity of the drawing: same text, same shapes, so a redraw of it is a
  // move and can reuse what is already on screen (see FlowDom). Edited text is a different
  // key and rebuilds, which is what an edited file needs.
  const withKey = { ...opts, key: opts.key ?? `${dialect}
${text}` };
  if (dialect === 'state') return renderState(svg, parseState(text), withKey);
  if (dialect === 'activity') return renderActivity(svg, parseActivity(text), withKey);
  if (dialect === 'seq') return renderSequence(svg, parseSequence(text), withKey);
  return null;
}
