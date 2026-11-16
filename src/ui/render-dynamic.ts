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
import { layoutFlow, roundedPath, type FlowEdge, type FlowNode, type FlowShape, type Pinned, type Rect } from '../core/flow.ts';
import { parse as parseState, START as S_START, END as S_END, type StateDiagram } from '../core/state.ts';
import { parse as parseSequence, type SequenceDiagram } from '../core/sequence.ts';
import { parse as parseActivity, START as A_START, END as A_END, type ActivityDiagram } from '../core/activity.ts';
import type { Dialect } from '../core/paths.ts';
import { fitBox } from './render.ts';

/** What a dynamic view reports back when the reviewer starts dragging one of its nodes. */
export interface DynamicHandlers {
  onDragStart(id: string, ev: PointerEvent): void;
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
}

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
    node.addEventListener('pointerdown', (ev) => drag.onDragStart(id, ev as PointerEvent));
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

function drawBox(g: SVGGElement, p: Rect, name: string, req: string[], rounded: number, status?: string, id?: string, drag?: DynamicHandlers): SVGGElement {
  const node = el('g', { class: 'dynNode', transform: `translate(${p.x},${p.y})` });
  if (id) draggable(node, id, drag);
  node.append(el('rect', { width: p.w, height: p.h, rx: rounded, class: `dynBody${status && status !== 'approved' ? ` ${status}` : ''}` }));
  node.append(el('text', { x: p.w / 2, y: p.h / 2 + 5, class: 'dynName', 'text-anchor': 'middle' }, name));
  if (req.length) node.append(el('text', { x: p.w - 8, y: 14, class: 'dynReq', 'text-anchor': 'end' }, req.join(' ')));
  g.append(node);
  return node;
}

function drawDiamond(g: SVGGElement, p: Rect, name: string, req: string[], id?: string, drag?: DynamicHandlers): SVGGElement {
  const node = el('g', { class: 'dynNode', transform: `translate(${p.x},${p.y})` });
  if (id) draggable(node, id, drag);
  const w = p.w, h = p.h;
  node.append(el('path', { d: `M${w / 2},0 L${w},${h / 2} L${w / 2},${h} L0,${h / 2} z`, class: 'dynBody decision' }));
  node.append(el('text', { x: w / 2, y: h / 2 + 5, class: 'dynName', 'text-anchor': 'middle' }, name));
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

function drawFlow(
  svg: SVGSVGElement,
  nodes: FlowNode[],
  edges: FlowEdge[],
  proposedEdge: (i: number) => boolean,
  paint: (g: SVGGElement, id: string, box: Rect) => SVGGElement,
  pinned: Pinned,
  key: string | undefined,
): DrawnPositions {
  if (!nodes.length) {
    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${MIN_W} ${MIN_H}`);
    flowDom.delete(svg);
    return {};
  }

  const { boxes, routes, bounds } = layoutFlow(nodes, edges, pinned);
  const drawn: DrawnPositions = {};
  for (const [id, b] of boxes) drawn[id] = { x: b.x, y: b.y };

  const cached = flowDom.get(svg);
  const reusable = cached
    && key !== undefined && cached.key === key
    && cached.g.parentNode === svg
    && cached.paths.length === routes.length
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
  if (key !== undefined) flowDom.set(svg, { key, g, nodes: byId, paths, labels });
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
    ...d.states.map((s) => ({ id: s.id, w: boxWidth(s.name), h: BOX_H, shape: 'box' as FlowShape })),
    ...(used.has(S_END) ? [{ id: S_END, w: PSEUDO_R * 2, h: PSEUDO_R * 2, shape: 'dot' as FlowShape }] : []),
  ];
  const edges: FlowEdge[] = d.transitions.map((t) => ({ from: t.from, to: t.to, label: t.label }));

  return drawFlow(svg, nodes, edges, (i) => !!d.transitions[i]?.proposed, (g, id, box) => {
    const s = byId.get(id);
    return s
      ? drawBox(g, box, s.name, s.req, 10, s.status, id, opts.handlers)
      : drawPseudo(g, box, id === S_START ? 'start' : 'end', id, opts.handlers);
  }, opts.pinned ?? {}, opts.key);
}

// ---------------------------------------------------------------- activity

export function renderActivity(svg: SVGSVGElement, d: ActivityDiagram, opts: DynamicOptions = {}): DrawnPositions {
  const used = new Set<string>();
  for (const e of d.edges) { used.add(e.from); used.add(e.to); }
  const byId = new Map(d.nodes.map((n) => [n.id, n] as const));

  const nodes: FlowNode[] = [
    ...(used.has(A_START) ? [{ id: A_START, w: PSEUDO_R * 2, h: PSEUDO_R * 2, shape: 'dot' as FlowShape }] : []),
    ...d.nodes.map((n) => n.kind === 'decision'
      ? { id: n.id, w: diamondWidth(n.name), h: DIAMOND_H, shape: 'diamond' as FlowShape }
      : { id: n.id, w: boxWidth(n.name), h: BOX_H, shape: 'box' as FlowShape }),
    ...(used.has(A_END) ? [{ id: A_END, w: PSEUDO_R * 2, h: PSEUDO_R * 2, shape: 'dot' as FlowShape }] : []),
  ];
  const edges: FlowEdge[] = d.edges.map((e) => ({ from: e.from, to: e.to, label: e.label }));

  return drawFlow(svg, nodes, edges, (i) => !!d.edges[i]?.proposed, (g, id, box) => {
    const n = byId.get(id);
    if (!n) return drawPseudo(g, box, id === A_START ? 'start' : 'end', id, opts.handlers);
    if (n.kind === 'decision') return drawDiamond(g, box, n.name, n.req, id, opts.handlers);
    return drawBox(g, box, n.name, n.req, 10, n.status, id, opts.handlers);
  }, opts.pinned ?? {}, opts.key);
}

// ---------------------------------------------------------------- sequence

const LIFELINE_TOP = 76;
/** Clear space between two lifelines, before widening for the captions that cross it. */
const COL_GAP = 92;
const MSG_GAP = 54;
/** A self-message is an arrow out and back on one lifeline, so its row has to be taller. */
const SELF_GAP = 46;
const SELF_W = 46;
const msgLabelWidth = (text: string) => (text ? text.length * 6.2 + 16 : 0);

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

  const widths = d.participants.map((p) => boxWidth(p.name));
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
    const need = (msgLabelWidth(m.label) + 24) / (hi - lo);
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
  const ys: number[] = [];
  let y = LIFELINE_TOP + 26;
  d.messages.forEach((_, i) => {
    if (i) y += MSG_GAP + (isSelf(i - 1) ? SELF_GAP - 14 : 0) + (d.messages[i - 1]!.req.length ? 8 : 0);
    ys.push(y);
  });
  const lastRow = ys.length - 1;
  const bottom = (ys[lastRow] ?? LIFELINE_TOP) + (isSelf(lastRow) ? SELF_GAP : 22) + 22;

  for (const p of d.participants) {
    const cx = xs.get(p.id)!;
    g.append(el('line', { x1: cx, y1: LIFELINE_TOP, x2: cx, y2: bottom, class: 'lifeline' }));
  }

  d.messages.forEach((m, i) => {
    const my = ys[i]!;
    const from = xs.get(m.from), to = xs.get(m.to);
    if (from === undefined || to === undefined) return;
    const proposed = m.status === 'proposed';
    const cls = `dynEdge${proposed ? ' proposed' : ''}`;

    if (m.from === m.to) {
      // A message to itself is an arrow out of its own lifeline and back into it.
      g.append(el('path', {
        d: `M${from},${my} L${from + SELF_W},${my} L${from + SELF_W},${my + SELF_GAP - 14} L${from + 3},${my + SELF_GAP - 14}`,
        class: cls, 'marker-end': marker(proposed),
      }));
      g.append(el('text', { x: from + SELF_W + 10, y: my + 4, class: 'dynLabel' }, m.label));
      if (m.req.length) g.append(el('text', { x: from + SELF_W + 10, y: my + 19, class: 'dynReq' }, m.req.join(' ')));
      return;
    }

    // Stop a hair short of the target lifeline so the arrowhead sits against it rather
    // than straddling it.
    const dir = to > from ? -1 : 1;
    g.append(el('line', { x1: from, y1: my, x2: to + dir * 2, y2: my, class: cls, 'marker-end': marker(proposed) }));
    g.append(el('text', { x: (from + to) / 2, y: my - 8, class: 'dynLabel', 'text-anchor': 'middle' }, m.label));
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
    drawBox(g, head, p.name, [], 6, undefined, p.id, opts.handlers);
    drawBox(g, foot, p.name, [], 6, undefined, p.id, opts.handlers);
  });
  // A self-message loop and its caption reach to the right of the lifeline it sits on, so
  // the view has to be widened for it — but only when there is one.
  const selfOn = d.messages.filter((m) => m.from === m.to);
  for (const m of selfOn) {
    rects.push({ x: xs.get(m.from)!, y: LIFELINE_TOP, w: SELF_W + msgLabelWidth(m.label) + 20, h: 1 });
  }
  fitRects(svg, rects);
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
