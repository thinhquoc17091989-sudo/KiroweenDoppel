/**
 * Draws a Model into an SVG element using positions from a Layout.
 *
 * The drawing is reconciled, not rebuilt. An earlier version cleared the SVG and recreated
 * every node on each call, which meant the browser re-shaped the fonts for every label on
 * every selection, drag frame and file switch — the diagram's text is by far the most
 * expensive thing on the canvas to lay out. Here each element keeps its DOM node between
 * renders and only the attributes that actually differ are written, so an unchanged label
 * costs nothing at all.
 *
 * Two consequences worth knowing when editing this file:
 *  - Listeners are attached once, when a node is created, and read the current handlers
 *    through `st.h`. Re-attaching them per render would undo the point of reusing nodes.
 *  - Paint order follows the model, but the re-append pass that enforces it only runs when
 *    the set of keys has actually changed.
 */
import type { Model } from '../core/model.ts';
import { MAX_SCALE, MIN_VIEW, VIEW_MARGIN } from '../core/fit.ts';
import { NODE_H_DESC, NOTE_GAP, nodeWidth, noteWidth, type Layout, type Pos } from '../core/layout.ts';
import { doppelGeometry, extentOfGeometry, labelShown, type Geometry } from '../core/geometry.ts';
import { LINE_STEP } from '../core/labels.ts';
import { withoutPorts } from '../core/ports.ts';
import type { Point, Rect, RouteStyle } from '../core/route.ts';

/** Stable key for a note's position in the Layout, so a dragged note stays where it was put.
 *  Notes carry no id of their own, so they are keyed by what they annotate plus their order. */
export const noteKey = (target: string, index: number) => `note:${target}:${index}`;

const NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
}

/** Writes only when the value differs: an unchanged attribute costs no invalidation. */
function attr(node: Element, name: string, value: string | number): void {
  const v = String(value);
  if (node.getAttribute(name) !== v) node.setAttribute(name, v);
}

/** The expensive one. Setting textContent re-shapes the text even to the same string. */
function setText(node: Element, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

/** The stereotype line, which names the kind in words for anyone who does not read shapes. */
const STEREOTYPE: Record<string, string> = {
  component: '«component»',
  interface: '«interface»',
  ui: '«ui»',
  store: '«store»',
  external: '«external»',
  queue: '«queue»',
};

/**
 * The outline for a kind, as a path, so a database reads as a cylinder and a queue as an
 * open-ended pipe rather than every kind sharing one rectangle. Shape carries the meaning
 * at a glance; the stereotype above the name carries it for certain.
 */
function shapePath(kind: string, w: number, h: number): string | null {
  const r = 9;
  if (kind === 'store') {
    // a cylinder: elliptical cap, straight sides, elliptical base
    return `M0,${r} A${w / 2},${r} 0 0 1 ${w},${r} L${w},${h - r} A${w / 2},${r} 0 0 1 0,${h - r} Z`;
  }
  if (kind === 'queue') {
    // an open-ended pipe: rounded at both ends, so it reads as something passing through
    return `M${r},0 L${w - r},0 A${r},${h / 2} 0 0 1 ${w - r},${h} L${r},${h} A${r},${h / 2} 0 0 0 ${r},0 Z`;
  }
  return null; // the rest are rectangles, drawn as a <rect> so corner radii stay crisp
}

/** Breaks a description into at most `max` lines that fit the block, with an ellipsis if
 *  it did not all fit. The full text stays available as the block's tooltip. */
function wrapText(text: string, width: number, max: number): string[] {
  const perLine = Math.max(8, Math.floor(width / 6.1));
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= perLine) { line = next; continue; }
    lines.push(line);
    line = word;
    if (lines.length === max) break;
  }
  if (lines.length < max && line) lines.push(line);
  if (lines.length === max) {
    const used = lines.join(' ').length;
    if (used < text.length) lines[max - 1] = `${lines[max - 1]!.slice(0, perLine - 1).trimEnd()}…`;
  }
  return lines;
}

/** Screen pixels along the bottom of the pane taken by the legend and the zoom bar. */
const BOTTOM_BAR = 56;

interface Box { x: number; y: number; w: number; h: number }

/**
 * A viewBox for content of this size, never smaller than a minimum — and with the content
 * CENTRED in whatever slack that minimum adds. Applying the floor to the width alone, as
 * this used to, leaves the origin where the content starts, so a diagram narrower than the
 * minimum is drawn hard against the left edge of the canvas with all the empty space piled
 * up on its right. The same for a short one and the bottom.
 */
export function fitRect(x: number, y: number, w: number, h: number, minW: number, minH: number): Box {
  const fw = Math.max(minW, w), fh = Math.max(minH, h);
  return { x: x - (fw - w) / 2, y: y - (fh - h) / 2, w: fw, h: fh };
}

export function fitBox(x: number, y: number, w: number, h: number, minW: number, minH: number): string {
  const b = fitRect(x, y, w, h, minW, minH);
  return `${b.x} ${b.y} ${b.w} ${b.h}`;
}

/**
 * How much of the diagram to show, and from where.
 *
 * The svg has always scaled its whole content to fit the pane, which is the right default
 * and the wrong only option: a grouped architecture is tall, and fitting a tall diagram into
 * a short pane shrinks the words on every block past reading. Zoom divides the fitted box,
 * and the pan moves its centre, both in diagram units so neither depends on the pane size.
 */
export interface View {
  zoom: number; panX: number; panY: number;
  /** Screen pixels down the left of the pane that something floats over (the navigation
   *  card), which the fitted diagram keeps clear of. */
  inset?: number;
}

/**
 * The rest of the system, as this diagram should draw it: which blocks belong to the level
 * above and are drawn as ports on a frame round the subsystem, and the subsystem's name for
 * that frame. See core/ports.ts.
 */
export interface Context { ports: ReadonlySet<string>; title: string }

/** Point on the box border facing a target point. */
function anchor(b: Box, toward: Pos): Pos {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const sx = (b.w / 2) / Math.abs(dx || 1e-9), sy = (b.h / 2) / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

export interface RenderHandlers {
  onSelect(id: string): void;
  onRename(id: string): void;
  onDragStart(id: string, ev: PointerEvent): void;
  /** Dragging a note moves only that note, never the element it points at. */
  onNoteDragStart?(key: string, ev: PointerEvent): void;
  /** A block that opens into another diagram was asked to. Absent where nothing can open. */
  onOpenDetail?(id: string, path: string): void;
}

interface NodeParts {
  g: SVGGElement;
  rect: SVGRectElement;
  shape?: SVGPathElement;
  kind: SVGTextElement;
  label: SVGTextElement;
  req?: SVGTextElement;
  title?: SVGTitleElement;
  descLines: SVGTextElement[];
  /** The "open" pill on a block that has a diagram of its own; made the first time one does. */
  open?: SVGGElement;
}
interface LinkParts { path: SVGPathElement; label?: SVGTextElement }
interface FrameParts { rect: SVGRectElement; label: SVGTextElement }
interface BusParts { trunk: SVGPathElement; stem: SVGPathElement; stubs: SVGPathElement[]; joints: SVGCircleElement[] }
interface NoteParts { g: SVGGElement; line: SVGLineElement; rect: SVGRectElement; texts: SVGTextElement[] }

interface RenderState {
  gFrames: SVGGElement;
  gLinks: SVGGElement;
  gBuses: SVGGElement;
  gNotes: SVGGElement;
  gNodes: SVGGElement;
  nodes: Map<string, NodeParts>;
  links: Map<string, LinkParts>;
  notes: Map<string, NoteParts>;
  frames: Map<string, FrameParts>;
  buses: Map<string, BusParts>;
  /** The latest handlers, read by listeners that were attached once at creation. */
  h: RenderHandlers;
  nodeOrder: string;
  linkOrder: string;
  noteOrder: string;
  frameOrder: string;
  busOrder: string;
}

const states = new WeakMap<SVGSVGElement, RenderState>();

function init(svg: SVGSVGElement, h: RenderHandlers): RenderState {
  svg.replaceChildren();
  const defs = el('defs');
  for (const [id, color] of [['arrow', '#4a4f5c'], ['arrow-proposed', '#7a4bd6'], ['arrow-approved', '#1f6f4a']] as const) {
    const mk = el('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse' });
    mk.append(el('path', { d: 'M0,0 L10,5 L0,10 z', fill: color }));
    defs.append(mk);
  }
  // Frames go in first so they sit behind everything: a subsystem is the backdrop its
  // members stand on, not something drawn over them.
  const gFrames = el('g'), gLinks = el('g'), gBuses = el('g'), gNotes = el('g'), gNodes = el('g');
  svg.append(defs, gFrames, gLinks, gBuses, gNotes, gNodes);

  const st: RenderState = {
    gFrames, gLinks, gBuses, gNotes, gNodes,
    nodes: new Map(), links: new Map(), notes: new Map(), frames: new Map(), buses: new Map(),
    h, nodeOrder: '', linkOrder: '', noteOrder: '', frameOrder: '', busOrder: '',
  };
  states.set(svg, st);
  return st;
}

/**
 * Drops whatever is no longer in the model, then puts the survivors back in model order —
 * but only when that order actually changed, since re-appending is itself a DOM mutation.
 *
 * `nodesOf` returns every node a key owns, in paint order. A link owns two (its path and,
 * when it has one, its label), and both have to move together: re-appending only the paths
 * would leave every label stranded in front of them.
 */
function reconcile<T>(
  group: SVGGElement,
  map: Map<string, T>,
  seen: string[],
  orderKey: 'nodeOrder' | 'linkOrder' | 'noteOrder' | 'frameOrder' | 'busOrder',
  st: RenderState,
  nodesOf: (v: T) => (Element | undefined)[],
): void {
  const keep = new Set(seen);
  for (const [k, v] of map) {
    if (keep.has(k)) continue;
    for (const n of nodesOf(v)) n?.remove();
    map.delete(k);
  }
  // The signature covers which optional nodes exist, so a label appearing or disappearing
  // re-runs the ordering pass rather than silently leaving the newcomer at the end.
  const order = seen.map((k) => `${k}:${nodesOf(map.get(k)!).map((n) => (n ? 1 : 0)).join('')}`).join(',');
  if (order === st[orderKey]) return;
  st[orderKey] = order;
  for (const k of seen) {
    for (const n of nodesOf(map.get(k)!)) if (n) group.append(n);
  }
}

/**
 * Whether an engine's drawing is still a drawing of this diagram as it now is: every block
 * where the layout says and as wide as its name, and every link drawn. A drag, a rename or an
 * added link each break it, and the diagram is then drawn by Doppel's own engine instead.
 */
export function drawingFits(m: Model, ports: ReadonlySet<string>, layout: Layout, g: Geometry): boolean {
  const inner = withoutPorts(m, ports);
  for (const e of inner.elements) {
    const b = g.boxes.get(e.id), p = layout[e.id];
    if (!b || !p || b.x !== p.x || b.y !== p.y || b.w !== nodeWidth(e.name)) return false;
  }
  if (g.boxes.size !== inner.elements.length) return false;
  const drawn = new Set(g.lines.flatMap((l) => l.links));
  return m.links.every((_, i) => drawn.has(i)) && g.lines.every((l) => l.links.every((i) => i < m.links.length));
}

/** A label's lines as tspans, rewritten only when the text itself changes. */
function setLines(text: SVGTextElement, lines: string[], x: number, y: number): void {
  const joined = lines.join('\n');
  if (text.getAttribute('data-text') !== joined) {
    text.setAttribute('data-text', joined);
    text.replaceChildren(...lines.map((l) => el('tspan', {}, l)));
  }
  [...text.children].forEach((t, j) => {
    attr(t, 'x', x);
    attr(t, 'y', y + j * LINE_STEP);
  });
}

export function render(
  svg: SVGSVGElement,
  m: Model,
  layout: Layout,
  selected: string | null,
  h: RenderHandlers,
  style: RouteStyle = 'free',
  showBuses = true,
  view?: View,
  /**
   * Elements to pick out, with everything else faded. Used by the requirements panel to
   * answer "what serves R2?" on the diagram rather than in a list — which is the only place
   * the answer means anything. Undefined means show every block at full strength, as normal.
   */
  lit?: ReadonlySet<string> | null,
  context?: Context | null,
  /**
   * A drawing an engine made for this diagram (core/elk.ts, chosen by core/auto.ts). It is used
   * only while it still matches the layout; otherwise Doppel's own engine draws.
   */
  drawing?: Geometry | null,
): Box | null {
  // The cached state is only usable while the groups it holds are still IN this svg. The
  // dynamic renderer (render-dynamic.ts) clears the same element and draws its own content,
  // which leaves this map pointing at detached groups — reconciling into those puts every
  // node of the static diagram somewhere the document cannot see, so the canvas kept
  // showing whichever generated view was open last while the status bar, inspector and
  // Mermaid tab all described the static file that had just been selected.
  const cached = states.get(svg);
  const st = cached && cached.gNodes.parentNode === svg ? cached : init(svg, h);
  st.h = h; // listeners attached at creation always call through to the current handlers

  // ---------------------------------------------------------------- the drawing
  // Everything below draws one Geometry (core/geometry.ts). An engine's drawing is used while
  // it still matches the layout. Once a block is dragged, renamed or added it no longer does,
  // and Doppel's own engine draws the diagram from the positions as they now are.
  const ports = context?.ports ?? new Set<string>();
  const g = drawing && drawingFits(m, ports, layout, drawing)
    ? drawing
    : doppelGeometry(m, layout, { ports, title: context?.title, style, merge: showBuses, selected });
  const boxById = new Map<string, Rect>(g.boxes);
  for (const p of g.pills) boxById.set(p.key, p.box);
  /** What the extent has to include besides the drawing itself: notes. */
  const extra: Box[] = [];

  // ---------------------------------------------------------------- subsystem frames
  const frameKeys: string[] = [];
  for (const f of g.frames) {
    const cls = f.context ? 'frame context' : 'frame';
    let parts = st.frames.get(f.key);
    if (!parts) {
      parts = { rect: el('rect', { rx: 10, ry: 10 }), label: el('text') };
      st.gFrames.append(parts.rect, parts.label);
      st.frames.set(f.key, parts);
    }
    frameKeys.push(f.key);
    attr(parts.rect, 'class', cls);
    attr(parts.label, 'class', f.context ? 'framelabel context' : 'framelabel');
    attr(parts.rect, 'x', f.box.x);
    attr(parts.rect, 'y', f.box.y);
    attr(parts.rect, 'width', f.box.w);
    attr(parts.rect, 'height', f.box.h);
    attr(parts.label, 'x', f.box.x + 14);
    attr(parts.label, 'y', f.box.y + (f.context ? 21 : 18));
    setText(parts.label, f.title);
  }
  reconcile(st.gFrames, st.frames, frameKeys, 'frameOrder', st, (v) => [v.rect, v.label]);

  // ---------------------------------------------------------------- buses
  // A fan of plain links across one gap drawn as a trunk with a stub per peer. The model is
  // not touched: these are the same links, drawn as the one thing they are.
  const seg = ([a, b]: readonly [Point, Point]) => `M${a.x},${a.y} L${b.x},${b.y}`;
  const busKeys: string[] = [];
  for (const bus of g.buses) {
    busKeys.push(bus.key);
    const cls = bus.proposed ? 'proposed' : 'approved';
    let parts = st.buses.get(bus.key);
    if (!parts) {
      parts = { trunk: el('path'), stem: el('path'), stubs: [], joints: [] };
      st.gBuses.append(parts.trunk, parts.stem);
      st.buses.set(bus.key, parts);
    }
    while (parts.stubs.length > bus.stubs.length) parts.stubs.pop()!.remove();
    while (parts.stubs.length < bus.stubs.length) { const stub = el('path'); parts.stubs.push(stub); st.gBuses.append(stub); }
    // One dot per place a line joins the trunk. Without them a bus is just some lines that
    // happen to touch, and that these connections travel together is not drawn at all.
    while (parts.joints.length > bus.joints.length) parts.joints.pop()!.remove();
    while (parts.joints.length < bus.joints.length) { const dot = el('circle', { class: 'busjoint', r: 3.2 }); parts.joints.push(dot); st.gBuses.append(dot); }

    attr(parts.trunk, 'd', seg(bus.trunk));
    attr(parts.trunk, 'class', `bus trunk ${cls}`);
    // Arrowheads go on whichever end the links actually arrive at.
    attr(parts.stem, 'd', seg(bus.stem));
    attr(parts.stem, 'class', `bus ${cls}`);
    if (bus.stemIn) attr(parts.stem, 'marker-end', `url(#arrow-${cls})`);
    else parts.stem.removeAttribute('marker-end');
    bus.stubs.forEach((s2, j) => {
      const stub = parts!.stubs[j]!;
      attr(stub, 'd', seg(s2));
      attr(stub, 'class', `bus ${cls}`);
      if (bus.stemIn) stub.removeAttribute('marker-end');
      else attr(stub, 'marker-end', `url(#arrow-${cls})`);
    });
    bus.joints.forEach((p, j) => {
      attr(parts!.joints[j]!, 'cx', p.x);
      attr(parts!.joints[j]!, 'cy', p.y);
      attr(parts!.joints[j]!, 'class', `busjoint ${cls}`);
    });
  }
  reconcile(st.gBuses, st.buses, busKeys, 'busOrder', st, (v) => [v.trunk, v.stem, ...v.stubs, ...v.joints]);

  // ---------------------------------------------------------------- links
  const linkKeys: string[] = [];
  for (const line of g.lines) {
    linkKeys.push(line.key);
    const cls = line.proposed ? 'proposed' : 'approved';
    let parts = st.links.get(line.key);
    if (!parts) {
      parts = { path: el('path') };
      st.gLinks.append(parts.path);
      st.links.set(line.key, parts);
    }
    attr(parts.path, 'd', line.d);
    attr(parts.path, 'class', `link ${cls}${line.port ? ' port' : ''}${line.both ? ' both' : ''}`);
    attr(parts.path, 'marker-end', `url(#arrow-${cls})`);
    // A call and its answer drawn as one line carry an arrowhead at each end.
    if (line.both) attr(parts.path, 'marker-start', `url(#arrow-${cls})`);
    else parts.path.removeAttribute('marker-start');

    // A label on a line to a port says how the subsystem uses something reviewed one level
    // up. They crowd the frame's edge, so each waits until one of its ends is selected.
    if (line.labelAt && labelShown(line, m, selected)) {
      if (!parts.label) {
        parts.label = el('text', { class: 'linklabel' });
        st.gLinks.append(parts.label);
      }
      attr(parts.label, 'text-anchor', line.labelAt.anchor);
      setLines(parts.label, line.labels, Math.round(line.labelAt.x), Math.round(line.labelAt.y));
    } else if (parts.label) {
      parts.label.remove();
      delete parts.label;
    }
  }
  reconcile(st.gLinks, st.links, linkKeys, 'linkOrder', st, (v) => [v.path, v.label]);

  // ---------------------------------------------------------------- notes
  const noteKeys: string[] = [];
  m.notes.forEach((n, i) => {
    const b = boxById.get(n.target) ?? g.pills.find((p) => p.id === n.target)?.box;
    if (!b) return;
    const w = noteWidth(n.lines), hh = 14 * n.lines.length + 12;

    // Default position comes from the side the .md declared; a dragged note overrides it.
    let x = b.x + b.w + NOTE_GAP, y = b.y + (b.h - hh) / 2;
    if (n.side === 'left') x = b.x - w - NOTE_GAP;
    if (n.side === 'top') { x = b.x + (b.w - w) / 2; y = b.y - hh - 24; }
    if (n.side === 'bottom') { x = b.x + (b.w - w) / 2; y = b.y + b.h + 24; }
    const key = noteKey(n.target, i);
    const moved = layout[key];
    if (moved) { x = moved.x; y = moved.y; }
    noteKeys.push(key);
    extra.push({ x, y, w, h: hh });

    let parts = st.notes.get(key);
    if (!parts) {
      const g = el('g', { class: 'note' });
      const line = el('line');
      const rect = el('rect', { rx: 3 });
      g.append(line, rect);
      g.addEventListener('pointerdown', (ev) => st.h.onNoteDragStart?.(key, ev));
      st.gNotes.append(g);
      parts = { g, line, rect, texts: [] };
      st.notes.set(key, parts);
    }
    attr(parts.g, 'data-note', key);
    parts.g.classList.toggle('draggable', !!h.onNoteDragStart);

    // The leader line always re-aims at wherever the note ended up, so a dragged note stays
    // visibly attached to what it annotates.
    const from = anchor(b, { x: x + w / 2, y: y + hh / 2 });
    const toward = anchor({ x, y, w, h: hh }, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    attr(parts.line, 'x1', from.x); attr(parts.line, 'y1', from.y);
    attr(parts.line, 'x2', toward.x); attr(parts.line, 'y2', toward.y);
    attr(parts.rect, 'x', x); attr(parts.rect, 'y', y);
    attr(parts.rect, 'width', w); attr(parts.rect, 'height', hh);

    while (parts.texts.length > n.lines.length) parts.texts.pop()!.remove();
    n.lines.forEach((line, j) => {
      let t = parts!.texts[j];
      if (!t) { t = el('text'); parts!.g.append(t); parts!.texts[j] = t; }
      attr(t, 'x', x + 8);
      attr(t, 'y', y + 17 + j * 14);
      setText(t, line);
    });
  });
  reconcile(st.gNotes, st.notes, noteKeys, 'noteOrder', st, (v) => [v.g]);

  // ---------------------------------------------------------------- nodes
  const nodeKeys: string[] = [];
  // The subsystem's own blocks, then the pills. A port drawn twice is two nodes for one
  // element: both select it, and both light up when it is selected.
  const items = [
    ...m.elements.filter((e) => g.boxes.has(e.id)).map((e) => ({ key: e.id, e, b: g.boxes.get(e.id)!, isPort: false })),
    ...g.pills.map((p) => ({ key: p.key, e: m.elements.find((x) => x.id === p.id), b: p.box, isPort: true }))
      .filter((x): x is { key: string; e: Model['elements'][number]; b: Rect; isPort: true } => !!x.e),
  ];
  for (const { key, e, b, isPort } of items) {
    nodeKeys.push(key);

    let parts = st.nodes.get(key);
    if (!parts) {
      const g = el('g', { 'data-id': e.id });
      // A rect and a path, because only some kinds are rectangles. Whichever one this kind
      // does not use is hidden rather than removed, so a kind change costs no DOM churn.
      const rect = el('rect', { class: 'body', rx: 6 });
      const shape = el('path', { class: 'body shaped' });
      const kind = el('text', { class: 'kind', x: 10, y: 15 });
      const label = el('text', { class: 'label', y: 36, 'text-anchor': 'middle' });
      const title = el('title');
      g.append(rect, shape, kind, label, title);
      g.addEventListener('pointerdown', (ev) => { st.h.onSelect(e.id); st.h.onDragStart(e.id, ev); });
      g.addEventListener('dblclick', () => st.h.onRename(e.id));
      st.gNodes.append(g);
      parts = { g, rect, shape, kind, label, title, descLines: [] };
      st.nodes.set(key, parts);
    }

    // A block that opens into another diagram says so, and says where. It is a control of its
    // own: pressing it must neither select the block nor start dragging it.
    if (e.detail && !isPort) {
      if (!parts.open) {
        const open = el('g', { class: 'openDetail' });
        open.append(el('rect', { rx: 9, height: 18 }), el('text', { y: 12.5, 'text-anchor': 'middle' }, 'open ▸'));
        open.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        open.addEventListener('click', (ev) => { ev.stopPropagation(); st.h.onOpenDetail?.(e.id, open.getAttribute('data-path') ?? ''); });
        parts.g.append(open);
        parts.open = open;
      }
      const pillW = 58;
      attr(parts.open, 'data-path', e.detail);
      attr(parts.open, 'transform', `translate(${b.w - pillW - 8},${b.h - 9})`);
      attr(parts.open.firstElementChild!, 'width', pillW);
      attr(parts.open.lastElementChild!, 'x', pillW / 2);
      attr(parts.open, 'display', 'inline');
    } else if (parts.open) {
      attr(parts.open, 'display', 'none');
    }

    const focus = lit ? (lit.has(e.id) ? ' lit' : ' faded') : '';
    attr(parts.g, 'class', `node ${e.status} ${e.kind}${isPort ? ' port' : ''}${selected === e.id ? ' hl' : ''}${focus}`);
    attr(parts.g, 'transform', `translate(${b.x},${b.y})`);
    // A port is a pill whatever its kind: what it is was decided one level up, and here it
    // only has to read as "this lives elsewhere".
    attr(parts.rect, 'rx', isPort ? b.h / 2 : 6);

    const outline = isPort ? null : shapePath(e.kind, b.w, b.h);
    if (outline) {
      attr(parts.shape!, 'd', outline);
      attr(parts.shape!, 'display', 'inline');
      attr(parts.rect, 'display', 'none');
    } else {
      attr(parts.rect, 'width', b.w);
      attr(parts.rect, 'height', b.h);
      attr(parts.rect, 'display', 'inline');
      attr(parts.shape!, 'display', 'none');
    }

    // The kind is what the block IS; a pending decision is shown by the outline's colour and
    // dashes, so the stereotype no longer has to spend itself saying "proposed".
    setText(parts.kind, isPort ? '' : STEREOTYPE[e.kind] ?? '«component»');
    attr(parts.label, 'x', b.w / 2);
    attr(parts.label, 'y', isPort ? Math.round(b.h / 2 + 4.5) : 36);
    setText(parts.label, isPort ? `↗ ${e.name}` : e.name);
    // The full responsibility is always reachable, however little of it the block shows.
    const said = e.desc ? `${e.name} — ${e.desc}` : e.name;
    setText(parts.title!, isPort ? `${said}\n(part of the level above, drawn here as context)` : said);

    if (e.req.length && !isPort) {
      if (!parts.req) { parts.req = el('text', { class: 'req', y: 15, 'text-anchor': 'end' }); parts.g.append(parts.req); }
      attr(parts.req, 'x', b.w - 10);
      setText(parts.req, e.req.join(' '));
    } else if (parts.req) {
      parts.req.remove();
      delete parts.req;
    }

    // The responsibility, on the block. An architecture view whose boxes carry only names
    // makes the reader open each one in turn to find out what the system actually does.
    const wanted = e.desc && b.h >= NODE_H_DESC ? wrapText(e.desc, b.w - 20, 2) : [];
    while (parts.descLines.length > wanted.length) parts.descLines.pop()!.remove();
    wanted.forEach((line, i) => {
      let t = parts!.descLines[i];
      if (!t) { t = el('text', { class: 'desc', 'text-anchor': 'middle' }); parts!.g.append(t); parts!.descLines[i] = t; }
      attr(t, 'x', b.w / 2);
      attr(t, 'y', 56 + i * 15);
      setText(t, line);
    });
  }
  reconcile(st.gNodes, st.nodes, nodeKeys, 'nodeOrder', st, (v) => [v.g]);

  // ---------------------------------------------------------------- viewBox
  const drawn = extentOfGeometry(g);
  if (!drawn) return null;

  // The extent is what was actually drawn: blocks, pills, frames, labels, loops and notes. It
  // used to be the blocks plus a fixed 260 on the right for notes, which on a diagram with
  // none shrank everything to leave a blank strip down the side of the canvas.
  const all = [drawn, ...extra];
  const minX = Math.min(...all.map((b) => b.x)) - VIEW_MARGIN;
  const minY = Math.min(...all.map((b) => b.y)) - VIEW_MARGIN;
  const maxX = Math.max(...all.map((b) => b.x + b.w)) + VIEW_MARGIN;
  const maxY = Math.max(...all.map((b) => b.y + b.h)) + VIEW_MARGIN;
  // Never smaller than the pane divided by the largest enlargement, so a small diagram is
  // drawn generously but not blown up. Without a laid-out pane (tests), the fixed floor.
  const pane = svg.getBoundingClientRect?.();
  let fitted: Box;
  if (pane && pane.width > 0 && pane.height > 0) {
    // Fitted into the part of the pane nothing floats over, then the view is widened back
    // to the whole pane, so the space under the card is still canvas — just not needed.
    // The legend and the zoom bar float along the bottom, so that strip is kept clear too.
    const inset = Math.min(view?.inset ?? 0, pane.width * 0.4);
    const below = Math.min(BOTTOM_BAR, pane.height * 0.15);
    const w = maxX - minX, h = maxY - minY;
    const k = Math.min((pane.width - inset) / w, (pane.height - below) / h, MAX_SCALE);
    const vw = pane.width / k, vh = pane.height / k;
    fitted = { x: minX - inset / k - ((pane.width - inset) / k - w) / 2, y: minY - ((pane.height - below) / k - h) / 2, w: vw, h: vh };
  } else {
    // No laid-out pane (tests): the fixed floor.
    fitted = fitRect(minX, minY, maxX - minX, maxY - minY, MIN_VIEW.w, MIN_VIEW.h);
  }

  const zoom = view?.zoom ?? 1;
  const vw = fitted.w / zoom, vh = fitted.h / zoom;
  const cx = fitted.x + fitted.w / 2 + (view?.panX ?? 0);
  const cy = fitted.y + fitted.h / 2 + (view?.panY ?? 0);
  attr(svg, 'viewBox', `${cx - vw / 2} ${cy - vh / 2} ${vw} ${vh}`);
  // The fitted box is what zoom and pan are measured against, so the caller gets it back
  // rather than having to work out the extent of the diagram a second time.
  return fitted;
}
