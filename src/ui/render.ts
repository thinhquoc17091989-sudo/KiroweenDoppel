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
import { bundled, buses, type Bus } from '../core/bus.ts';
import { NODE_H_DESC, NOTE_GAP, nodeHeight, noteWidth, nodeWidth, type Layout, type Pos } from '../core/layout.ts';
import { elbowRoute, freeRoute, toCurve, toPath, type Rect, type RouteStyle } from '../core/route.ts';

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

/** Breathing room between a subsystem's frame and the blocks inside it, and for its name. */
const FRAME_PAD = 18;
const FRAME_TITLE = 22;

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
export interface View { zoom: number; panX: number; panY: number }

function boxOf(m: Model, layout: Layout, id: string): Box | undefined {
  const e = m.elements.find((x) => x.id === id);
  const p = layout[id];
  if (!e || !p) return undefined;
  return { x: p.x, y: p.y, w: nodeWidth(e.name), h: nodeHeight(m) };
}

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

export function render(
  svg: SVGSVGElement,
  m: Model,
  layout: Layout,
  selected: string | null,
  h: RenderHandlers,
  style: RouteStyle = 'free',
  showBuses = true,
  view?: View,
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

  // ---------------------------------------------------------------- links
  const boxById = new Map<string, Rect>();
  for (const e of m.elements) {
    const b = boxOf(m, layout, e.id);
    if (b) boxById.set(e.id, b);
  }

  // ---------------------------------------------------------------- subsystem frames
  // Drawn from the boxes of the members, which is why the layout keeps a group's members
  // together: a frame is a claim that everything inside it belongs to that subsystem.
  const frameKeys: string[] = [];
  m.groups.forEach((g) => {
    const boxes = g.members.map((id) => boxById.get(id)).filter((b): b is Rect => !!b);
    if (!boxes.length) return;
    frameKeys.push(g.id);
    const x = Math.min(...boxes.map((b) => b.x)) - FRAME_PAD;
    const y = Math.min(...boxes.map((b) => b.y)) - FRAME_PAD - FRAME_TITLE;
    const w = Math.max(...boxes.map((b) => b.x + b.w)) + FRAME_PAD - x;
    const h = Math.max(...boxes.map((b) => b.y + b.h)) + FRAME_PAD - y;

    let parts = st.frames.get(g.id);
    if (!parts) {
      parts = {
        rect: el('rect', { class: 'frame', rx: 10, ry: 10 }),
        label: el('text', { class: 'framelabel' }),
      };
      st.gFrames.append(parts.rect, parts.label);
      st.frames.set(g.id, parts);
    }
    attr(parts.rect, 'x', x);
    attr(parts.rect, 'y', y);
    attr(parts.rect, 'width', w);
    attr(parts.rect, 'height', h);
    attr(parts.label, 'x', x + 12);
    attr(parts.label, 'y', y + 18);
    setText(parts.label, g.name);
  });
  reconcile(st.gFrames, st.frames, frameKeys, 'frameOrder', st, (v) => [v.rect, v.label]);

  // ---------------------------------------------------------------- buses
  // A fan of plain links across one gap becomes a trunk with a stub per peer. The model is
  // not touched: these are the same links, drawn as the one thing they are.
  const busList = showBuses ? buses(m, layout) : [];
  const inBus = bundled(busList);

  const busKeys: string[] = [];
  busList.forEach((bus, n) => {
    const hub = boxById.get(bus.hub);
    const peers = bus.peers.map((id) => boxById.get(id)).filter((r): r is Rect => !!r);
    if (!hub || peers.length !== bus.peers.length) return;
    const key = `${bus.direction}:${bus.hub}:${n}`;
    busKeys.push(key);
    const cls = bus.proposed ? 'proposed' : 'approved';

    let parts = st.buses.get(key);
    if (!parts) {
      parts = { trunk: el('path'), stem: el('path'), stubs: [], joints: [] };
      st.gBuses.append(parts.trunk, parts.stem);
      st.buses.set(key, parts);
    }
    while (parts.stubs.length > peers.length) parts.stubs.pop()!.remove();
    while (parts.stubs.length < peers.length) {
      const stub = el('path');
      parts.stubs.push(stub);
      st.gBuses.append(stub);
    }
    // One dot per place a line joins the trunk, plus one where the hub's own line does.
    // Without them a bus is just some lines that happen to touch, and the thing a reader is
    // supposed to see — that these connections travel together — is not drawn at all.
    const joints = peers.length + 1;
    while (parts.joints.length > joints) parts.joints.pop()!.remove();
    while (parts.joints.length < joints) {
      const dot = el('circle', { class: 'busjoint', r: 3.2 });
      parts.joints.push(dot);
      st.gBuses.append(dot);
    }

    // The trunk sits halfway across the gap the links cross; which side of the hub that is
    // depends on the direction of the flow, since a link can also point back up it.
    const rightwards = peers[0]!.x > hub.x;
    const hubEdge = rightwards ? hub.x + hub.w : hub.x;
    const peerEdge = rightwards ? Math.min(...peers.map((r) => r.x)) : Math.max(...peers.map((r) => r.x + r.w));
    const trunkX = Math.round((hubEdge + peerEdge) / 2);
    const midY = (r: Rect) => Math.round(r.y + r.h / 2);
    const ys = [...peers.map(midY), midY(hub)];

    attr(parts.trunk, 'd', `M${trunkX},${Math.min(...ys)} L${trunkX},${Math.max(...ys)}`);
    attr(parts.trunk, 'class', `bus trunk ${cls}`);

    // Arrowheads go on whichever end the links actually arrive at, so a bus reads the same
    // way round as the lines it replaced.
    const stemIn = bus.direction === 'in';
    attr(parts.stem, 'd', stemIn
      ? `M${trunkX},${midY(hub)} L${hubEdge},${midY(hub)}`
      : `M${hubEdge},${midY(hub)} L${trunkX},${midY(hub)}`);
    attr(parts.stem, 'class', `bus ${cls}`);
    if (stemIn) attr(parts.stem, 'marker-end', `url(#arrow-${cls})`);
    else parts.stem.removeAttribute('marker-end');

    const dotAt = (dot: SVGCircleElement, cy: number) => {
      attr(dot, 'cx', trunkX);
      attr(dot, 'cy', cy);
      attr(dot, 'class', `busjoint ${cls}`);
    };
    dotAt(parts.joints[0]!, midY(hub));

    peers.forEach((r, j) => {
      dotAt(parts!.joints[j + 1]!, midY(r));
      const stub = parts!.stubs[j]!;
      const edge = rightwards ? r.x : r.x + r.w;
      attr(stub, 'd', stemIn
        ? `M${edge},${midY(r)} L${trunkX},${midY(r)}`
        : `M${trunkX},${midY(r)} L${edge},${midY(r)}`);
      attr(stub, 'class', `bus ${cls}`);
      if (stemIn) stub.removeAttribute('marker-end');
      else attr(stub, 'marker-end', `url(#arrow-${cls})`);
    });
  });
  reconcile(st.gBuses, st.buses, busKeys, 'busOrder', st, (v) => [v.trunk, v.stem, ...v.stubs, ...v.joints]);

  const linkKeys: string[] = [];
  m.links.forEach((l, i) => {
    if (inBus.has(i)) return; // drawn as part of a trunk instead
    const a = boxById.get(l.from), b = boxById.get(l.to);
    if (!a || !b) return;
    const key = String(i);
    linkKeys.push(key);
    const cls = l.proposed ? 'proposed' : 'approved';

    let parts = st.links.get(key);
    if (!parts) {
      parts = { path: el('path') };
      st.gLinks.append(parts.path);
      st.links.set(key, parts);
    }

    let d: string;
    let labelAt: Pos | null = null;
    if (l.from === l.to) {
      d = `M${a.x + a.w - 20},${a.y} C${a.x + a.w + 30},${a.y - 40} ${a.x + a.w + 50},${a.y + 20} ${a.x + a.w},${a.y + a.h / 2}`;
    } else {
      // Everything except the two ends is something this line must not cut through.
      const obstacles = [...boxById.entries()].filter(([id]) => id !== l.from && id !== l.to).map(([, r]) => r);
      let points;
      if (style === 'elbow') {
        points = elbowRoute(a, b, obstacles);
        d = toPath(points);
      } else {
        const r = freeRoute(a, b, obstacles);
        points = r.points;
        d = r.points.length === 2 && r.curved ? toCurve(r.points[0]!, r.points[1]!) : toPath(r.points);
      }
      // Sit the label on the middle of the route, not the straight line between the ends --
      // on an elbow those are not the same place, and the label would float off the line.
      const mid = points[Math.floor(points.length / 2)]!;
      const prev = points[Math.max(0, Math.floor(points.length / 2) - 1)]!;
      labelAt = { x: (mid.x + prev.x) / 2, y: (mid.y + prev.y) / 2 - 6 };
    }

    attr(parts.path, 'd', d);
    attr(parts.path, 'class', `link ${cls}`);
    attr(parts.path, 'marker-end', `url(#arrow-${cls})`);

    if (l.label && labelAt) {
      if (!parts.label) {
        parts.label = el('text', { class: 'linklabel', 'text-anchor': 'middle' });
        st.gLinks.append(parts.label);
      }
      attr(parts.label, 'x', labelAt.x);
      attr(parts.label, 'y', labelAt.y);
      setText(parts.label, l.label);
    } else if (parts.label) {
      parts.label.remove();
      delete parts.label;
    }
  });
  reconcile(st.gLinks, st.links, linkKeys, 'linkOrder', st, (v) => [v.path, v.label]);

  // ---------------------------------------------------------------- notes
  const noteKeys: string[] = [];
  m.notes.forEach((n, i) => {
    const b = boxOf(m, layout, n.target);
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
  for (const e of m.elements) {
    const b = boxOf(m, layout, e.id);
    if (!b) continue;
    nodeKeys.push(e.id);

    let parts = st.nodes.get(e.id);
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
      st.nodes.set(e.id, parts);
    }

    attr(parts.g, 'class', `node ${e.status} ${e.kind}${selected === e.id ? ' hl' : ''}`);
    attr(parts.g, 'transform', `translate(${b.x},${b.y})`);

    const outline = shapePath(e.kind, b.w, b.h);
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
    setText(parts.kind, STEREOTYPE[e.kind] ?? '«component»');
    attr(parts.label, 'x', b.w / 2);
    setText(parts.label, e.name);
    // The full responsibility is always reachable, however little of it the block shows.
    setText(parts.title!, e.desc ? `${e.name} — ${e.desc}` : e.name);

    if (e.req.length) {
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
  const boxes = m.elements.map((e) => boxOf(m, layout, e.id)).filter((x): x is Box => !!x);
  if (!boxes.length) return null;

  // Frames stand outside the blocks they hold, so the extent has to include them or a
  // subsystem's outline would be cropped at the edge of the canvas.
  const pad = m.groups.length ? FRAME_PAD + FRAME_TITLE : 0;
  const minX = Math.min(...boxes.map((b) => b.x)) - 60 - pad;
  const minY = Math.min(...boxes.map((b) => b.y)) - 60 - pad;
  const maxX = Math.max(...boxes.map((b) => b.x + b.w)) + 260 + pad;
  const maxY = Math.max(...boxes.map((b) => b.y + b.h)) + 60 + pad;
  const fitted = fitRect(minX, minY, maxX - minX, maxY - minY, 600, 400);

  const zoom = view?.zoom ?? 1;
  const vw = fitted.w / zoom, vh = fitted.h / zoom;
  const cx = fitted.x + fitted.w / 2 + (view?.panX ?? 0);
  const cy = fitted.y + fitted.h / 2 + (view?.panY ?? 0);
  attr(svg, 'viewBox', `${cx - vw / 2} ${cy - vh / 2} ${vw} ${vh}`);
  // The fitted box is what zoom and pan are measured against, so the caller gets it back
  // rather than having to work out the extent of the diagram a second time.
  return fitted;
}
