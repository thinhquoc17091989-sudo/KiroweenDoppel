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
import { extentOfGeometry, labelShown, seatPills, settleLinks, wrapFor, wrapLabel, type Geometry } from '../core/geometry.ts';
import { doppelThinned } from '../core/auto.ts';
import { SPOOKY } from '../core/theme.ts';
import { keepRoutes } from '../core/keep-routes.ts';
import { connectionPoints, endsOf, snapToPoints, type Face } from '../core/connect-points.ts';
import { stubbedIn } from '../core/stubs.ts';
import { KIND_NAMES, type BlockStyle } from '../core/appearance.ts';
import { LINE_STEP, labelBox } from '../core/labels.ts';
import { pinsOf, withoutPorts } from '../core/ports.ts';
import { elbowRoute, toPath, type Point, type Rect, type RouteStyle } from '../core/route.ts';
import { elementOfPill } from '../core/ports.ts';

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

/**
 * A one-line label cut to `room` pixels with an ellipsis, its whole text on hover. A platform's
 * "Runs on · PC simulation, Linux, macOS or Windows with mingw32-make" ran far past its frame.
 * Measured by the browser, once per text and room, so dragging does not measure every frame.
 */
function fitText(t: SVGTextElement, text: string, room: number): void {
  const key = `${room}|${text}`;
  if (t.getAttribute('data-fit') === key) return;
  t.setAttribute('data-fit', key);
  t.textContent = text;
  const len = () => { try { return t.getComputedTextLength(); } catch { return 0; } };
  if (room <= 0 || len() <= room) return;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    t.textContent = `${text.slice(0, mid).trimEnd()}…`;
    if (len() <= room) lo = mid; else hi = mid - 1;
  }
  t.textContent = `${text.slice(0, lo).trimEnd()}…`;
  setTitle(t, text);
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
  /** The same on the right: the inspector drawer, while it is open over the canvas. */
  insetRight?: number;
  /** How far down the pane the card reaches, px: below it the strip `inset` keeps clear is free. */
  insetBottom?: number;
  /**
   * Keep the view exactly as it is: set while something is being dragged. Refitted on every
   * move, the view rescaled under the pointer whenever the drawing's extent changed — a pill
   * turning a corner of the frame changes it by half the pill — and the pointer then mapped to
   * somewhere else in the diagram, so whatever was being dragged jumped back and forth.
   */
  hold?: boolean;
  /**
   * Draw on a fixed sheet instead of fitting the drawing to the pane after every change: Ghost
   * mode, where a diagram is drawn by hand. Refitted after every change, the view jumped whenever
   * a block went near the edge, and a block could not be put there at all. So the sheet is fitted
   * once, when this diagram (named here) is first drawn or `refit` asks, beside the card and never
   * larger than life size; after that only zoom and pan move it.
   */
  paper?: string;
  /** Fit Ghost mode's sheet again (Fit, Arrange). */
  refit?: boolean;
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
  /** Dragging a subsystem's title bar moves the whole subsystem: every block in it. */
  onFrameDragStart?(groupId: string, ev: PointerEvent): void;
  /** A block that opens into another diagram was asked to. Absent where nothing can open. */
  onOpenDetail?(id: string, path: string): void;
  /** Ghost mode: Kiro is drawing this block's inner diagram, or it waits its turn. Shown where "open" goes. */
  inside?(id: string): 'drawing' | 'queued' | null;
  /** A context pill (its centre at `at`) was pressed: dragging slides it along the frame's
   *  edge; a press that never moves goes to where that block lives, one level up, instead. */
  onPortDragStart?(key: string, id: string, at: Pos, ev: PointerEvent): void;
  /** A stub was clicked: go to the block at its far end. */
  onStubClick?(otherId: string): void;
  /** A requirement chip on a block was clicked: show that requirement. */
  onRequirement?(id: string, blockId: string): void;
  /**
   * The dot on a block's right edge was pressed: the reviewer is drawing a link from it (Ghost
   * mode). Absent where links cannot be drawn, and then no dot is shown.
   */
  onLinkStart?(id: string, ev: PointerEvent): void;
  /**
   * The handle at one end of a line was pressed: the reviewer is moving that end to another point,
   * on its block or on another one (Ghost mode). `anchor` is the line's other end, where it stays.
   */
  onEndDrag?(line: { from: string; to: string; links: number[]; end: 'from' | 'to'; anchor: Pos }, ev: PointerEvent): void;
}

interface NodeParts {
  g: SVGGElement;
  rect: SVGRectElement;
  shape?: SVGPathElement;
  kind: SVGTextElement;
  label: SVGTextElement;
  /** The block's requirements as chips along its top: as many as fit, then "+N". */
  req?: SVGGElement;
  title?: SVGTitleElement;
  descLines: SVGTextElement[];
  /** The "open" pill on a block that has a diagram of its own; made the first time one does. */
  open?: SVGGElement;
  /** A UI block's window bar, shown in the monochrome style where shape alone says the kind. */
  bar?: SVGGElement;
  barLine?: SVGLineElement;
  /** The connection points a link is drawn from, three a face; made the first time a block can have them. */
  linkDots?: SVGCircleElement[];
}
/** A link's path and label; a stub also has a wide invisible path, so it is easy to point at. */
/** Shows, or hides again, the waiting labels of the lines at one end of which `id` sits. */
function showWaiting(st: { gLinks: SVGGElement }, id: string | null, on: boolean): void {
  if (!id) return;
  for (const t of st.gLinks.querySelectorAll('.linklabel.waiting')) {
    if ((t.getAttribute('data-ends') ?? '').split(' ').includes(id)) t.classList.toggle('hover', on);
  }
}

interface LinkParts { path: SVGPathElement; label?: SVGTextElement; hit?: SVGPathElement; linehit?: SVGPathElement; tag?: SVGCircleElement; grips?: SVGCircleElement[] }
/** A subsystem's frame, its name, and the strip along its top that drags it. */
interface FrameParts { rect: SVGRectElement; label: SVGTextElement; handle: SVGRectElement }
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
  /** The box the view was last fitted to, kept while the view is held (View.hold). */
  fitted?: Box;
  /** Ghost mode's sheet: where its view starts and its scale, fitted once per diagram (View.paper). */
  paper?: { key: string; x: number; y: number; k: number; empty?: boolean };
  nodeOrder: string;
  linkOrder: string;
  noteOrder: string;
  frameOrder: string;
  busOrder: string;
  /** Per element: the blocks it links to, the lines that draw those links, and their letters. */
  related: Map<string, Related>;
  /** The selected element, whose highlight comes back when a hover ends. */
  selected: string | null;
  svg: SVGSVGElement;
}

interface Related { nodes: Set<string>; lines: Set<string>; letters: Set<string> }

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
    related: new Map(), selected: null, svg,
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
 * added link each break it, and the diagram is then drawn by Doppelgeist's own engine instead.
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

/**
 * Picks out a block's connections: its neighbours outlined, the lines between them in the
 * accent colour, their lettered circles lit, and everything else stepped back. Applied straight
 * to the drawing, so hovering costs no redraw.
 */
function light(st: RenderState, id: string | null, on: boolean): void {
  st.svg.classList.toggle('focusing', on && !!id);
  if (!id) return;
  const r = st.related.get(id);
  for (const n of st.gNodes.children) {
    const who = n.getAttribute('data-id');
    n.classList.toggle('focal', on && who === id);
    n.classList.toggle('peer', on && !!who && !!r?.nodes.has(who));
  }
  for (const [key, parts] of st.links) {
    const hot = on && !!r?.lines.has(key);
    parts.path.classList.toggle('hot', hot);
    parts.label?.classList.toggle('hot', hot);
    parts.tag?.classList.toggle('lit', on && !!r && r.letters.has(parts.tag.getAttribute('data-letter') ?? ''));
  }
}

/** Room the kind label takes at a block's top-left, so requirement chips start after it. */
function kindLabelWidth(kind: string, e?: { kind: string; tag?: string; subtype?: string }): number {
  if (blockStyle === 'mono') return kind === 'ui' ? 30 : 0; // no label; a UI block has its window dots
  if (e && (e.tag || e.subtype || kindWords)) return kindText(e).length * (blockStyle === 'tinted' ? 7 : 6) + (blockStyle === 'tinted' ? 4 : 0);
  if (blockStyle === 'tinted') return (KIND_NAMES[kind as keyof typeof KIND_NAMES] ?? 'Component').length * 7 + 4;
  return (STEREOTYPE[kind] ?? '«component»').length * 6;
}

const CHIP_H = 13;
const CHIP_GAP = 3;
const chipWidth = (text: string) => Math.round(text.length * 5.9 + 8);

/**
 * A block's requirements, as small chips along its top edge, right-aligned and clear of the
 * kind label. As many as fit are shown; the rest become one "+N" chip, and the tooltip lists
 * every one. A plain "R1 R2 R9" string ran into the kind label and the window bar, and with
 * enough requirements off the edge of the block.
 */
function drawRequirements(st: RenderState, g: SVGGElement, id: string, reqs: string[], w: number, labelW: number): void {
  const room = w - 10 - (10 + labelW + 8);
  let shown = reqs.length;
  const width = (n: number) => reqs.slice(0, n).reduce((s, r) => s + chipWidth(r) + CHIP_GAP, 0) - CHIP_GAP
    + (n < reqs.length ? CHIP_GAP + chipWidth(`+${reqs.length - n}`) : 0);
  while (shown > 0 && width(shown) > room) shown--;
  const chips = [...reqs.slice(0, shown), ...(shown < reqs.length ? [`+${reqs.length - shown}`] : [])];
  const sig = `${chips.join(',')}|${w}`;
  if (g.getAttribute('data-sig') !== sig) {
    g.setAttribute('data-sig', sig);
    const parts: SVGElement[] = [];
    let x = w - 10;
    for (const text of [...chips].reverse()) {
      const cw = chipWidth(text);
      x -= cw;
      const more = text.startsWith('+');
      const chip = el('g', { class: more ? 'reqchip more' : 'reqchip', transform: `translate(${x},3)` });
      chip.append(el('rect', { width: cw, height: CHIP_H, rx: 6.5 }), el('text', { x: cw / 2, y: 9.8, 'text-anchor': 'middle' }, text));
      chip.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      chip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (more) st.h.onSelect(id); else st.h.onRequirement?.(text, id);
      });
      parts.push(chip);
      x -= CHIP_GAP;
    }
    const tip = el('title', {}, `Requirements: ${reqs.join(', ')}`);
    g.replaceChildren(tip, ...parts);
  }
}

/**
 * Where a frame's title goes: its top-left corner, unless a pill seated on the frame's edge
 * covers it there; then the first of the other corners that is clear. On a subsystem the pills
 * along the top hid "IMPACT" behind "Pickups".
 */
function titleSpot(f: { title: string; box: Rect; context: boolean }, pills: Rect[]): { x: number; y: number; anchor: 'start' | 'end' } {
  const b = f.box;
  const w = f.title.length * (f.context ? 8.6 : 7.6) + 6, h = 18;
  const top = b.y + (f.context ? 21 : 18), bottom = b.y + b.h - 10;
  const spots = [
    { x: b.x + 14, y: top, anchor: 'start' as const },
    { x: b.x + b.w - 14, y: top, anchor: 'end' as const },
    { x: b.x + 14, y: bottom, anchor: 'start' as const },
    { x: b.x + b.w - 14, y: bottom, anchor: 'end' as const },
  ];
  const clear = (s: (typeof spots)[number]) => {
    const r = { x: s.anchor === 'start' ? s.x : s.x - w, y: s.y - h + 4, w, h };
    return !pills.some((p) => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y);
  };
  return spots.find(clear) ?? spots[0]!;
}

/** The block style in use: it decides what a block's kind label says. Set by the page. */
let blockStyle: BlockStyle = 'outline';
export function setBlockStyle(style: BlockStyle): void { blockStyle = style; }

/**
 * The words the project's pack uses for the kinds (core/packs.ts): a queue reads «Signal» in an
 * automotive project. Null for the generic pack, whose words are the kinds' own. Set by the page.
 */
let kindWords: Record<string, string> | null = null;
export function setKindWords(words: Record<string, string> | null): void { kindWords = words; }

/** What a block's kind label says: a platform tag, else its subtype, else its pack's word or kind. */
function kindText(e: { kind: string; tag?: string; subtype?: string }): string {
  const own = e.tag ?? e.subtype ?? kindWords?.[e.kind];
  if (blockStyle === 'tinted') return (own ?? KIND_NAMES[e.kind as keyof typeof KIND_NAMES] ?? 'Component').toUpperCase();
  return own ? `«${own}»` : STEREOTYPE[e.kind] ?? '«component»';
}

/**
 * How long the pointer rests on a block or a line before the rest of the diagram steps back. Lit
 * on every pointerenter, a pointer crossing the diagram on its way somewhere else dimmed and
 * undimmed it block after block, and the whole drawing flashed. A pause shows intent; leaving
 * undoes it at once.
 */
const HOVER_DELAY = 180;
let hoverTimer = 0;
let hoverUndo: (() => void) | null = null;
function hoverIn(apply: () => void, undo: () => void): void {
  clearTimeout(hoverTimer);
  hoverTimer = window.setTimeout(() => { hoverUndo?.(); apply(); hoverUndo = undo; }, HOVER_DELAY);
}
function hoverOut(): void {
  clearTimeout(hoverTimer);
  const undo = hoverUndo;
  hoverUndo = null;
  undo?.();
}

/** Picks out (or stops picking out) every node standing for one element: what a stub points at. */
function peer(st: RenderState, id: string | null, on: boolean): void {
  if (!id) return;
  for (const n of st.gNodes.children) if (n.getAttribute('data-id') === id) n.classList.toggle('peer', on);
}

/** Lights (or stops lighting) every connector circle with this letter: the pair it belongs to. */
function partner(st: RenderState, letter: string | null, on: boolean): void {
  if (!letter) return;
  for (const n of st.gLinks.children) {
    if (n.getAttribute('data-letter') === letter) n.classList.toggle('lit', on);
  }
}

/**
 * Picks out one line: the line and its label in the accent colour, the blocks at its two ends
 * outlined, everything else stepped back. A selected block's highlight steps aside meanwhile.
 */
function lightLine(st: RenderState, key: string, on: boolean): void {
  const parts = st.links.get(key);
  if (!parts) return;
  const ends = (parts.path.getAttribute('data-nodes') ?? '').split(' ').filter(Boolean);
  if (on && st.selected) light(st, st.selected, false);
  st.svg.classList.toggle('focusing', on);
  parts.path.classList.toggle('hot', on);
  parts.label?.classList.toggle('hot', on);
  for (const n of st.gNodes.children) {
    const who = n.getAttribute('data-id');
    if (who && ends.includes(who)) n.classList.toggle('peer', on);
  }
  if (!on && st.selected) light(st, st.selected, true);
}

/** A tooltip, created the first time it is needed. */
function setTitle(node: SVGElement, text: string): void {
  let t = node.querySelector?.('title') as SVGTitleElement | null | undefined;
  if (!t) { t = el('title'); node.append(t); }
  setText(t, text);
}

/** A label's lines as tspans, rewritten only when the text itself changes. */
/** The open pill when the bottom edge has no room for the full one: "▸" alone, "open" on hover. */
const PILL_COMPACT = 24;

/**
 * Where a block's open pill sits on its bottom edge, from its left, and whether it is the full
 * "open ▸" or the compact "▸". The pill is drawn after the layout, which knows nothing of it, so a
 * line routed to that part of the edge came out from under the pill, and the pill read as off the
 * block however often its own position was set right (Price quote, in the ticket-holds seating
 * diagram, three lines leaving its bottom edge). The full pill takes the right-most stretch with
 * no line end near it; with none wide enough, the compact one takes the right-most gap it fits in.
 */
function pillSeat(g: Geometry, id: string, b: { x: number; y: number; w: number; h: number }, w: number): { x: number; compact: boolean } {
  const edge = b.y + b.h;
  const ends: number[] = [];
  for (const l of g.lines) {
    const p = l.points;
    if (p.length < 2) continue;
    if (l.from === id && Math.abs(p[0]!.y - edge) < 3) ends.push(p[0]!.x - b.x);
    if (l.to === id && Math.abs(p[p.length - 1]!.y - edge) < 3) ends.push(p[p.length - 1]!.x - b.x);
  }
  const free = (x: number, width: number, clear: number) => ends.every((at) => at < x - clear || at > x + width + clear);
  for (let x = b.w - w - 8; x >= 8; x -= 2) if (free(x, w, 10)) return { x, compact: false };
  for (let x = b.w - PILL_COMPACT - 6; x >= 4; x -= 2) if (free(x, PILL_COMPACT, 6)) return { x, compact: true };
  return { x: b.w - w - 8, compact: false };
}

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

/** The drawing each canvas last showed, before its ends were put on connection points. */
const lastDrawn = new WeakMap<SVGSVGElement, Geometry>();
/**
 * What `render` last drew on `svg`. Ghost mode passes it back as the next frame's drawing, so a
 * drag re-routes only the moved block's lines and every other line stays exactly where it was.
 */
export const drawnOn = (svg: SVGSVGElement): Geometry | undefined => lastDrawn.get(svg);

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
   * only while it still matches the layout; otherwise Doppelgeist's own engine draws.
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
  // and Doppelgeist's own engine draws the diagram from the positions as they now are.
  const ports = context?.ports ?? new Set<string>();
  m = settleLinks(m, ports);
  // The fallback keeps whichever links the drawing showed as connectors, so dragging a block
  // moves its letters with it instead of bringing every long line back.
  // A dragged pill is pinned in the layout, not in any engine's drawing: it is seated last, on
  // whichever drawing is used, so moving it moves nothing else.
  let base: Geometry;
  if (drawing && drawingFits(m, ports, layout, drawing)) base = drawing;
  else {
    const fresh = doppelThinned(m, layout, { ports, title: context?.title, style, merge: showBuses, selected },
      drawing ? stubbedIn(m, drawing) : undefined);
    // A block was moved: only its own lines are routed again; the rest of the drawing stays (keep-routes.ts).
    base = (drawing && keepRoutes(m, ports, layout, drawing, fresh, !!view?.hold)) || fresh;
  }
  lastDrawn.set(svg, base);
  // A drawing chosen with its context beside the frame is drawn that way: seating its pills on
  // the edge again here is what put them on each other. Until a pill is dragged onto the edge.
  const pins = pinsOf(layout);
  // Every line meets a block at one of its connection points (connect-points.ts).
  const g = snapToPoints(base.beside && !pins.size ? base : seatPills(m, base, ports, pins, style), endsOf(layout));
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
      // The title strip is the handle, not the whole frame: the empty inside of a subsystem
      // is still canvas, and dragging it should move the view like anywhere else.
      const handle = el('rect', { class: 'framehandle', rx: 10, ry: 10 });
      const key = f.key;
      handle.addEventListener('pointerdown', (ev) => st.h.onFrameDragStart?.(key, ev));
      parts = { rect: el('rect', { rx: 10, ry: 10 }), label: el('text'), handle };
      st.gFrames.append(parts.rect, parts.label, parts.handle);
      st.frames.set(f.key, parts);
    }
    frameKeys.push(f.key);
    attr(parts.rect, 'class', cls);
    attr(parts.label, 'class', f.context ? 'framelabel context' : 'framelabel');
    attr(parts.rect, 'x', f.box.x);
    attr(parts.rect, 'y', f.box.y);
    attr(parts.rect, 'width', f.box.w);
    attr(parts.rect, 'height', f.box.h);
    const spot = titleSpot(f, f.context ? g.pills.map((p) => p.box) : []);
    attr(parts.label, 'x', spot.x);
    attr(parts.label, 'y', spot.y);
    attr(parts.label, 'text-anchor', spot.anchor);
    // The title stays inside its frame: from where it starts to the frame's far edge.
    const room = spot.anchor === 'end' ? spot.x - f.box.x - 14 : f.box.x + f.box.w - spot.x - 14;
    fitText(parts.label, f.title, room);
    // The handle lies over the title and takes the pointer: it carries the full title too, so
    // a title cut short ("Shared · used throughout, links n…") reads whole on hover.
    setTitle(parts.handle, f.title);
    // The frame round a whole subsystem diagram is not a group to move; only subsystems are.
    attr(parts.handle, 'display', f.context || !h.onFrameDragStart ? 'none' : 'inline');
    attr(parts.handle, 'x', f.box.x);
    attr(parts.handle, 'y', f.box.y);
    attr(parts.handle, 'width', f.box.w);
    attr(parts.handle, 'height', 28);
  }
  reconcile(st.gFrames, st.frames, frameKeys, 'frameOrder', st, (v) => [v.rect, v.label, v.handle]);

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
  // Selecting a block lights its lettered connectors and the blocks they lead to. Drawing those
  // connections in full instead brought back the long, tangled lines the letters replaced.
  // What each block is connected to, worked out once per draw so that hovering a block can
  // pick out its neighbours, its lines and its letters without redrawing anything.
  st.related = new Map();
  const rel = (id: string) => {
    let r = st.related.get(id);
    if (!r) { r = { nodes: new Set(), lines: new Set(), letters: new Set() }; st.related.set(id, r); }
    return r;
  };
  for (const l of m.links) {
    if (l.from === l.to) continue;
    rel(l.from).nodes.add(l.to);
    rel(l.to).nodes.add(l.from);
  }
  for (const line of g.lines) {
    for (const i of line.links) {
      const l = m.links[i];
      if (!l) continue;
      for (const id of [l.from, l.to]) {
        rel(id).lines.add(line.key);
        if (line.stub) rel(id).letters.add(line.labels[0]!);
      }
    }
  }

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
    attr(parts.path, 'class', `link ${cls}${line.port ? ' port' : ''}${line.both ? ' both' : ''}${line.stub ? ` stub ${line.stub}` : ''}`);
    // Which links it draws, `from>to`, so a page can pick out the ones a version added.
    attr(parts.path, 'data-ends', line.links.map((i) => (m.links[i] ? `${m.links[i]!.from}>${m.links[i]!.to}` : '')).join(' '));
    // The blocks it joins, picked out while the pointer is on the line or its label.
    attr(parts.path, 'data-nodes', `${elementOfPill(line.from)} ${elementOfPill(line.to)}`);
    // A stub names the block at its far end; pointing at it picks that block out, and clicking
    // it goes there. The wide invisible path is what the pointer actually lands on.
    if (line.stub && line.other) {
      if (!parts.hit) {
        const hit = el('path', { class: 'stubhit' });
        hit.addEventListener('pointerenter', () => peer(st, hit.getAttribute('data-other'), true));
        hit.addEventListener('pointerleave', () => peer(st, hit.getAttribute('data-other'), false));
        hit.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        hit.addEventListener('click', (ev) => { ev.stopPropagation(); const o = hit.getAttribute('data-other'); if (o) st.h.onStubClick?.(o); });
        st.gLinks.append(hit);
        parts.hit = hit;
      }
      attr(parts.hit, 'd', line.d);
      attr(parts.hit, 'data-other', elementOfPill(line.other));
      const tip = m.links[line.links[0]!];
      if (tip) setTitle(parts.hit, `${m.elements.find((e) => e.id === tip.from)?.name ?? tip.from} → ${m.elements.find((e) => e.id === tip.to)?.name ?? tip.to}${tip.label ? `: ${tip.label}` : ''}`);
    } else if (parts.hit) {
      parts.hit.remove();
      delete parts.hit;
    }
    // Ghost mode: a handle just off each end, to drag that end to another connection point. Set
    // back from the block along the line, so it never sits on the block's own dots.
    const ends = st.h.onEndDrag && !line.stub && !line.port && line.points.length > 1 && g.boxes.has(line.from) && g.boxes.has(line.to);
    if (ends) {
      if (!parts.grips) {
        parts.grips = (['from', 'to'] as const).map((end) => {
          const grip = el('circle', { class: 'endgrip', r: 4.5 });
          grip.append(el('title', {}, 'Drag this end to another point, on this block or on another one'));
          grip.addEventListener('pointerdown', (ev) => {
            ev.stopPropagation();
            const data = grip.getAttribute('data-line');
            if (data) st.h.onEndDrag?.({ ...JSON.parse(data), end }, ev);
          });
          st.gLinks.append(grip);
          return grip;
        });
      }
      const pts = line.points;
      const off = (a: Pos, b: Pos) => { const d = Math.hypot(b.x - a.x, b.y - a.y) || 1, t = Math.min(11, d / 2); return { x: a.x + ((b.x - a.x) / d) * t, y: a.y + ((b.y - a.y) / d) * t }; };
      const at = [off(pts[0]!, pts[1]!), off(pts[pts.length - 1]!, pts[pts.length - 2]!)];
      parts.grips.forEach((grip, i) => {
        attr(grip, 'cx', Math.round(at[i]!.x * 10) / 10);
        attr(grip, 'cy', Math.round(at[i]!.y * 10) / 10);
        const anchor = i === 0 ? pts[pts.length - 1]! : pts[0]!;
        attr(grip, 'data-line', JSON.stringify({ from: line.from, to: line.to, links: line.links, anchor: { x: anchor.x, y: anchor.y } }));
        attr(grip, 'display', 'inline');
      });
    } else if (parts.grips) {
      for (const grip of parts.grips) attr(grip, 'display', 'none');
    }
    attr(parts.path, 'marker-end', `url(#arrow-${cls})`);
    // A call and its answer drawn as one line carry an arrowhead at each end.
    if (line.both) attr(parts.path, 'marker-start', `url(#arrow-${cls})`);
    else parts.path.removeAttribute('marker-start');

    // A label on a line to a port says how the subsystem uses something reviewed one level
    // up. They crowd the frame's edge, so each waits until one of its ends is selected.
    // A label on a line to a context pill waits for one of its ends to be selected, or for the
    // pointer: over the line or over the pill, it shows. Drawn either way, so hovering needs no redraw.
    const shownNow = labelShown(line, m, selected);
    const waiting = !shownNow && line.port && !line.stub && line.labels.length > 0;
    // Every other line gets a wide invisible path the pointer lands on, the line itself being
    // too thin to find: over it, the line, its label and the blocks at its ends are picked out.
    if (!line.stub && !parts.linehit) {
      const hit = el('path', { class: 'linehit' });
      const key = line.key;
      hit.addEventListener('pointerenter', () => { parts!.label?.classList.add('hover'); hoverIn(() => lightLine(st, key, true), () => lightLine(st, key, false)); });
      hit.addEventListener('pointerleave', () => { parts!.label?.classList.remove('hover'); hoverOut(); });
      st.gLinks.append(hit);
      parts.linehit = hit;
    }
    if (!line.stub) attr(parts.linehit!, 'd', line.d);
    else if (parts.linehit) { parts.linehit.remove(); delete parts.linehit; }
    if (line.labelAt && (shownNow || waiting)) {
      if (!parts.label) {
        const label = el('text', { class: 'linklabel' });
        // A stub's label is part of the stub: the same hover, the same click.
        // Any other label stands for its line.
        const key = line.key;
        label.addEventListener('pointerenter', () => { if (label.getAttribute('data-other')) peer(st, label.getAttribute('data-other'), true); else hoverIn(() => lightLine(st, key, true), () => lightLine(st, key, false)); });
        label.addEventListener('pointerleave', () => { if (label.getAttribute('data-other')) peer(st, label.getAttribute('data-other'), false); else hoverOut(); });
        label.addEventListener('pointerdown', (ev) => { if (label.getAttribute('data-other')) ev.stopPropagation(); });
        label.addEventListener('click', (ev) => { const o = label.getAttribute('data-other'); if (o) { ev.stopPropagation(); st.h.onStubClick?.(o); } });
        parts.label = label;
        st.gLinks.append(parts.label);
      }
      attr(parts.label, 'class', `${line.stub ? 'linklabel stub' : 'linklabel'}${waiting ? ` waiting${/\bhover\b/.test(parts.label.getAttribute('class') ?? '') ? ' hover' : ''}` : ''}`);
      attr(parts.label, 'data-ends', `${elementOfPill(line.from)} ${elementOfPill(line.to)}`);
      // A stub ends in a lettered circle: an off-page connector. Its partner elsewhere on the
      // diagram has the same letter. The circle is the stub's tooltip and click target too.
      if (line.stub && line.connector) {
        if (!parts.tag) {
          const tag = el('circle', { class: 'stubtag' });
          tag.addEventListener('pointerenter', () => { peer(st, tag.getAttribute('data-other'), true); partner(st, tag.getAttribute('data-letter'), true); });
          tag.addEventListener('pointerleave', () => { peer(st, tag.getAttribute('data-other'), false); partner(st, tag.getAttribute('data-letter'), false); });
          tag.addEventListener('pointerdown', (ev) => ev.stopPropagation());
          tag.addEventListener('click', (ev) => { ev.stopPropagation(); const o = tag.getAttribute('data-other'); if (o) st.h.onStubClick?.(o); });
          st.gLinks.append(tag);
          parts.tag = tag;
        }
        attr(parts.tag, 'cx', line.connector.x);
        attr(parts.tag, 'cy', line.connector.y);
        attr(parts.tag, 'r', line.connector.r);
        attr(parts.tag, 'class', `stubtag ${line.stub}${line.port ? ' port' : ''}`);
        attr(parts.tag, 'data-letter', line.labels[0]!);
        if (line.other) attr(parts.tag, 'data-other', elementOfPill(line.other));
        if (line.tip) setTitle(parts.tag, line.tip);
      } else if (parts.tag) {
        parts.tag.remove();
        delete parts.tag;
      }
      if (line.stub && line.other) attr(parts.label, 'data-other', elementOfPill(line.other));
      else parts.label.removeAttribute('data-other');
      attr(parts.label, 'text-anchor', line.labelAt.anchor);
      setLines(parts.label, wrapLabel(line.labels, wrapFor(line.port)), Math.round(line.labelAt.x), Math.round(line.labelAt.y));
    } else {
      if (parts.label) { parts.label.remove(); delete parts.label; }
      if (parts.tag) { parts.tag.remove(); delete parts.tag; }
    }
  }
  reconcile(st.gLinks, st.links, linkKeys, 'linkOrder', st, (v) => [v.path, v.hit, v.linehit, v.tag, v.label, ...(v.grips ?? [])]);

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
      // Over a block or a pill, the waiting labels of its lines show (see the link labels above).
      g.addEventListener('pointerenter', () => showWaiting(st, g.getAttribute('data-id'), true));
      g.addEventListener('pointerleave', () => showWaiting(st, g.getAttribute('data-id'), false));
      // A rect and a path, because only some kinds are rectangles. Whichever one this kind
      // does not use is hidden rather than removed, so a kind change costs no DOM churn.
      const rect = el('rect', { class: 'body', rx: 6 });
      const shape = el('path', { class: 'body shaped' });
      const kind = el('text', { class: 'kind', x: 10, y: 15 });
      const label = el('text', { class: 'label', y: 36, 'text-anchor': 'middle' });
      const title = el('title');
      g.append(rect, shape, kind, label, title);
      // A context pill's place is derived from the blocks it links to, unless a reviewer
      // pins it by dragging. A press that never moves is the pill's other job: it goes to
      // where that block lives, one level up — see onPortDragStart for which happens.
      g.addEventListener('pointerdown', (ev) => {
        if (g.classList.contains('port')) {
          const t = g.transform.baseVal.consolidate();
          const w = Number(rect.getAttribute('width') ?? 0), hh = Number(rect.getAttribute('height') ?? 0);
          st.h.onPortDragStart?.(key, e.id, { x: (t?.matrix.e ?? 0) + w / 2, y: (t?.matrix.f ?? 0) + hh / 2 }, ev);
          return;
        }
        // Selecting waits for the release: a press that becomes a drag only moves the block,
        // and must not open the description panel over the diagram being arranged.
        st.h.onDragStart(e.id, ev);
      });
      // Pointing at a block picks out what it is connected to, for as long as the pointer is on it.
      g.addEventListener('pointerenter', () => {
        hoverIn(() => {
          if (st.selected && st.selected !== e.id) light(st, st.selected, false);
          light(st, e.id, true);
        }, () => {
          light(st, e.id, false);
          if (st.selected) light(st, st.selected, true);
        });
      });
      g.addEventListener('pointerleave', hoverOut);
      g.addEventListener('dblclick', () => st.h.onRename(e.id));
      st.gNodes.append(g);
      parts = { g, rect, shape, kind, label, title, descLines: [] };
      st.nodes.set(key, parts);
    }

    // A block that opens into another diagram says so, and says where. It is a control of its
    // own: pressing it must neither select the block nor start dragging it.
    const inside = !isPort && !e.ghost ? st.h.inside?.(e.id) ?? null : null;
    if ((e.detail || inside) && !isPort) {
      if (!parts.open) {
        const open = el('g', { class: 'openDetail' });
        open.append(el('rect', { rx: 9, height: 18 }), el('text', { y: 12.5, 'text-anchor': 'middle' }, 'open ▸'));
        open.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        open.addEventListener('click', (ev) => { ev.stopPropagation(); st.h.onOpenDetail?.(e.id, open.getAttribute('data-path') ?? ''); });
        parts.g.append(open);
        parts.open = open;
      }
      // While Kiro draws the inside, the pill says so; it opens the inner diagram once that is there.
      // Kiroween Night says it in its own words (src/core/theme.ts), unless Plain words is on.
      const night = document.documentElement.dataset['theme'] === 'kiroween' && document.documentElement.dataset['plainWords'] !== '1';
      const said = inside === 'drawing' ? (night ? SPOOKY.insideDrawing : '✦ Kiro drawing inside…')
        : inside === 'queued' ? (night ? SPOOKY.insideQueued : '✦ inside: queued') : 'open ▸';
      const fullW = inside ? Math.ceil(said.length * 5.9) + 14 : 58;
      const seat = pillSeat(g, e.id, b, fullW);
      const compact = seat.compact && !inside;
      const pillW = compact ? PILL_COMPACT : fullW;
      setText(parts.open.lastElementChild as SVGTextElement, compact ? '▸' : said);
      let tip = parts.open.querySelector<SVGTitleElement>(':scope > title');
      if (!tip) { const made = el('title'); parts.open.prepend(made); tip = made; }
      tip.textContent = compact ? `open ${e.detail ?? 'its diagram'}` : '';
      attr(parts.open, 'class', inside ? `openDetail busy ${inside}` : compact ? 'openDetail compact' : 'openDetail');
      attr(parts.open, 'data-path', e.detail ?? '');
      attr(parts.open, 'transform', `translate(${seat.x},${b.h - 9})`);
      attr(parts.open.querySelector('rect')!, 'width', pillW);
      attr(parts.open.lastElementChild!, 'x', pillW / 2);
      attr(parts.open, 'display', 'inline');
    } else if (parts.open) {
      attr(parts.open, 'display', 'none');
    }

    // A link starts from a dot on the block's right edge: a control of its own, like the open pill,
    // so pressing it neither selects nor drags the block. Not on a pill or a ghost, which a link
    // cannot start from until it is part of the diagram.
    if (st.h.onLinkStart && !isPort && !e.ghost) {
      const points = connectionPoints({ x: 0, y: 0, w: b.w, h: b.h });
      const faces: Face[] = ['top', 'right', 'bottom', 'left'];
      if (!parts.linkDots) {
        const id = e.id;
        parts.linkDots = faces.flatMap(() => [0, 1, 2]).map(() => {
          const dot = el('circle', { class: 'linkdot', r: 4.5 });
          dot.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); st.h.onLinkStart?.(id, ev); });
          dot.append(el('title', {}, 'Drag to another block to link them, or into empty space to add the next block'));
          parts!.g.append(dot);
          return dot;
        });
      }
      faces.flatMap((f) => points[f].map((pt, i) => ({ f, i, pt }))).forEach(({ f, i, pt }, n) => {
        const dot = parts!.linkDots![n]!;
        attr(dot, 'cx', pt.x);
        attr(dot, 'cy', pt.y);
        // Which point this is, so a link drawn from or to it stays on it (connect-points.ts).
        attr(dot, 'data-face', f);
        attr(dot, 'data-i', i);
        attr(dot, 'display', 'inline');
      });
    } else if (parts.linkDots) {
      for (const dot of parts.linkDots) attr(dot, 'display', 'none');
    }

    const focus = lit ? (lit.has(e.id) ? ' lit' : ' faded') : '';
    // A ghost (src/ui/ghost.ts) is a suggestion, not part of the diagram: drawn faint, and the one
    // Tab would keep is picked out.
    const ghost = e.ghost ? ` ghosted ghost-${e.ghost.src}${e.ghost.focus ? ' ghostfocus' : ''}` : '';
    attr(parts.g, 'class', `node ${e.status} ${e.kind}${isPort ? ' port' : ''}${selected === e.id ? ' hl' : ''}${focus}${ghost}`);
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
    // Tinted blocks name their kind as a header; the others keep the stereotype (the
    // monochrome style hides it in CSS, where the shape says the kind).
    setText(parts.kind, isPort ? '' : kindText(e));
    if (e.kind === 'ui' && !isPort) {
      if (!parts.bar) {
        const bar = el('g', { class: 'uibar' });
        // Deep enough for the requirement chips to sit inside the bar, above its line.
        const line = el('line', { x1: 0, y1: 19, y2: 19, 'stroke-width': 1 });
        bar.append(line, ...[9, 16, 23].map((cx) => el('circle', { cx, cy: 9.5, r: 2 })));
        parts.g.append(bar);
        parts.bar = bar;
        parts.barLine = line;
      }
      attr(parts.barLine!, 'x2', b.w);
    } else if (parts.bar) {
      parts.bar.remove();
      delete parts.bar;
      delete parts.barLine;
    }
    attr(parts.label, 'x', b.w / 2);
    attr(parts.label, 'y', isPort ? Math.round(b.h / 2 + 4.5) : 36);
    setText(parts.label, isPort ? `↗ ${e.name}` : e.name);
    // The full responsibility is always reachable, however little of it the block shows.
    const said = e.desc ? `${e.name} — ${e.desc}` : e.name;
    setText(parts.title!, isPort ? `${said}\n(part of the level above — click to go there)` : said);

    if (e.req.length && !isPort) {
      if (!parts.req) { parts.req = el('g', { class: 'reqs' }); parts.g.append(parts.req); }
      drawRequirements(st, parts.req, e.id, e.req, b.w, kindLabelWidth(e.kind, e));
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
  // The selected block keeps its neighbours picked out, through every redraw.
  st.selected = selected;
  light(st, selected, !!selected);

  if (view?.hold && st.fitted) return st.fitted;
  const drawn = extentOfGeometry(g);
  if (view?.paper) {
    const sheet = svg.getBoundingClientRect?.();
    const pw = sheet?.width || MIN_VIEW.w, ph = sheet?.height || MIN_VIEW.h;
    const kept = st.paper;
    // Kept as it was fitted: the pane may have changed size, the start and scale have not.
    // A sheet that started empty is fitted once there is something on it (Kiro's sketch).
    if (kept && kept.key === view.paper && !view.refit && !(kept.empty && drawn)) return showView(svg, st, { x: kept.x, y: kept.y, w: pw / kept.k, h: ph / kept.k }, view);
    // Nothing drawn yet: life size, starting clear of the card, so the first block goes where it is put.
    if (!drawn) {
      const inset = Math.min(view.inset ?? 0, pw * 0.4);
      st.paper = { key: view.paper, x: -inset, y: 0, k: 1, empty: true };
      return showView(svg, st, { x: -inset, y: 0, w: pw, h: ph }, view);
    }
  }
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
    const right = Math.min(view?.insetRight ?? 0, pane.width * 0.4);
    const free = Math.max(200, pane.width - inset - right);
    const below = Math.min(BOTTOM_BAR, pane.height * 0.15);
    const w = maxX - minX, h = maxY - minY;
    // Ghost mode's sheet is never enlarged: a block is drawn at the size it is placed at.
    const k = Math.min(free / w, (pane.height - below) / h, view?.paper ? 1 : MAX_SCALE);
    const vw = pane.width / k, vh = pane.height / k;
    fitted = { x: minX - inset / k - (free / k - w) / 2, y: minY - ((pane.height - below) / k - h) / 2, w: vw, h: vh };
    // The card covers only the top of that strip: centred beside it, the ticket-holds overview sat
    // well right of the middle with the whole left of the canvas empty below a short card. Centred
    // in the pane instead, as far as the shapes level with the card stay clear of it.
    if (inset && view?.insetBottom !== undefined && !view.paper) {
      const level = fitted.y + (view.insetBottom + 12) / k;
      const shapes: Box[] = [...g.boxes.values(), ...g.pills.map((p) => p.box), ...g.frames.map((f) => f.box)];
      for (const l of g.lines) for (const p of l.points) shapes.push({ x: p.x, y: p.y, w: 0, h: 0 });
      const beside = Math.min(...shapes.filter((b) => b.y < level).map((b) => b.x));
      const centred = minX - ((pane.width - right) / k - w) / 2;
      fitted.x = Math.max(fitted.x, Math.min(centred, beside - inset / k));
    }
    if (view?.paper) st.paper = { key: view.paper, x: fitted.x, y: fitted.y, k };
  } else {
    // No laid-out pane (tests): the fixed floor.
    fitted = fitRect(minX, minY, maxX - minX, maxY - minY, MIN_VIEW.w, MIN_VIEW.h);
  }

  return showView(svg, st, fitted, view);
}

/** Zoom and pan applied to the box the view is measured against, which goes back to the caller. */
function showView(svg: SVGSVGElement, st: RenderState, fitted: Box, view?: View): Box {
  const zoom = view?.zoom ?? 1;
  const vw = fitted.w / zoom, vh = fitted.h / zoom;
  const cx = fitted.x + fitted.w / 2 + (view?.panX ?? 0);
  const cy = fitted.y + fitted.h / 2 + (view?.panY ?? 0);
  attr(svg, 'viewBox', `${cx - vw / 2} ${cy - vh / 2} ${vw} ${vh}`);
  // The fitted box is what zoom and pan are measured against, so the caller gets it back
  // rather than having to work out the extent of the diagram a second time.
  st.fitted = fitted;
  return fitted;
}
