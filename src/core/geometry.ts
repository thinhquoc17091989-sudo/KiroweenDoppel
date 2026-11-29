/**
 * What a diagram looks like once it has been laid out: every box, pill, frame, line and label,
 * in diagram coordinates. Nothing here touches the DOM.
 *
 * Two engines produce this — Doppelgeist's own (below) and ELK (elk.ts) — and the renderer draws
 * whichever one it is given. Keeping the drawing separate from the drawing CODE is what lets
 * Doppelgeist lay a diagram out several ways, measure each, and draw the best (auto.ts): a layout
 * that can only be judged by looking at the screen cannot be chosen automatically.
 */
import type { Link, Model } from './model.ts';
import { bundled, buses } from './bus.ts';
import { flowOf, nodeHeight, nodeWidth, type Flow, type Layout } from './layout.ts';
import { labelBox, placeLabels, type LabelAsk, type LabelSpot } from './labels.ts';
import { elementOfPill, placePorts, pillOf, roleOf, withoutPorts, PORT_GAP, PORT_LABEL_WRAP } from './ports.ts';
import { elbowRoute, freeRoute, keepStems, planChannels, tidyRoute, toCurve, toPath, type Point, type Rect, type RouteStyle } from './route.ts';

export type Engine = 'doppel' | 'elk';

export interface Pill { key: string; id: string; box: Rect }
export interface FrameShape { key: string; title: string; box: Rect; context: boolean }

/** The strip a frame's title takes along its top edge (render.ts draws it there): a line's
 *  label placed on it would print over the title, so label placement steers round it. */
export const frameTitleBox = (f: FrameShape): Rect => ({ x: f.box.x, y: f.box.y, w: Math.min(f.box.w, f.title.length * 7 + 28), h: 26 });

/** One drawn line. It can stand for more than one link: a call and its answer, merged. */
export interface LineShape {
  key: string;
  /** Indices into `m.links` this line draws. */
  links: number[];
  /** Box keys: an element id, or a pill key for a port. */
  from: string;
  to: string;
  d: string;
  /** The route as points, for measuring: a polyline, or a curve's control points. */
  points: Point[];
  curve: boolean;
  /** Arrowheads at both ends: one line for traffic both ways. */
  both: boolean;
  proposed: boolean;
  /** Leaves the subsystem for a port. */
  port: boolean;
  /** Label text, one entry per line of text. Empty for an unlabelled link. */
  labels: string[];
  /** Where the first label line is anchored; further lines stack below it. */
  labelAt?: LabelSpot;
  /**
   * Set when this is not a whole line but one end of a link drawn as a stub (stubs.ts): `out`
   * leaves the source and is labelled with where it goes, `in` arrives at the target.
   */
  stub?: 'out' | 'in';
  /** For a stub, the block at its far end: what hovering it picks out. */
  other?: string;
  /** For a stub, the whole link in words ("A: Trip API → Trip store — create trip"), as its tooltip. */
  tip?: string;
  /** For a stub, the lettered circle at its outer end; its partner circle has the same letter. */
  connector?: { x: number; y: number; r: number };
}

export interface BusShape {
  key: string;
  proposed: boolean;
  trunk: [Point, Point];
  stem: [Point, Point];
  /** True when the links arrive at the hub, so the arrowhead goes on the stem. */
  stemIn: boolean;
  stubs: [Point, Point][];
  joints: Point[];
}

export interface Geometry {
  engine: Engine;
  /** How it was laid out, in words, for the reviewer: "ELK, top-down". */
  setting: string;
  flow: Flow;
  /** The subsystem's own blocks, by element id. */
  boxes: Map<string, Rect>;
  pills: Pill[];
  frames: FrameShape[];
  lines: LineShape[];
  buses: BusShape[];
  /** The context drawn where the engine placed it (beside the frame, or on its edge as ports of
   *  the frame), not seated on the edge again afterwards. */
  beside?: boolean;
}

export interface GeometryOptions {
  /** Blocks drawn as context pills (ports.ts). */
  ports: ReadonlySet<string>;
  /** The subsystem's name, for the frame round it when there are ports. */
  title?: string;
  style: RouteStyle;
  /** Merge lines: fans become buses, and a call and its answer become one two-way line. */
  merge: boolean;
  /** A port line's label shows only while one of its ends is selected. */
  selected?: string | null;
}

/** Room a label line takes, for engines that reserve space for labels while laying out. */
export const LABEL_LINE = 14;

// ------------------------------------------------------------------ what to draw

/** One relationship to draw: a link, or several between the same two boxes, merged. */
export interface Rel {
  key: string;
  links: number[];
  from: string;
  to: string;
  both: boolean;
  proposed: boolean;
  port: boolean;
  labels: string[];
}

/** The box key a link uses at each end: the element itself, or the pill for its role. */
function endsOf(l: Link, ports: ReadonlySet<string>, pillKeys: ReadonlySet<string>): [string, string] {
  const from = ports.has(l.from) ? pillOf(pillKeys, l.from, 'in') : l.from;
  const to = ports.has(l.to) && !ports.has(l.from) ? pillOf(pillKeys, l.to, 'out') : l.to;
  return [from, to];
}

/** Which pill keys a diagram has, by the same rule placePorts uses. */
export function pillKeysOf(m: Model, ports: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const id of ports) {
    if (roleOf(m, ports, id) === 'both') { out.add(`${id}@in`); out.add(`${id}@out`); } else out.add(id);
  }
  return out;
}

const settled = new WeakMap<Model, { ports: ReadonlySet<string>; m: Model }>();
/**
 * The model as it is drawn: a link with an end on a block of this diagram that is still proposed
 * is proposed too, whichever arrow drew it. It cannot be approved before its block is, and Kiro
 * writes a new link as `-->` as often as `-.->`, so a new diagram showed approved links between
 * proposed blocks. Lines to context pills keep their own look. The same model gives back the same
 * object, so drawing it again costs nothing.
 */
export function settleLinks(m: Model, ports: ReadonlySet<string>): Model {
  const hit = settled.get(m);
  if (hit && hit.ports === ports) return hit.m;
  const pending = new Set(m.elements.filter((e) => e.status === 'proposed' && !ports.has(e.id)).map((e) => e.id));
  const lift = (l: Link) => !l.proposed && !ports.has(l.from) && !ports.has(l.to) && (pending.has(l.from) || pending.has(l.to));
  const out = m.links.some(lift) ? { ...m, links: m.links.map((l) => (lift(l) ? { ...l, proposed: true } : l)) } : m;
  settled.set(m, { ports, m: out });
  return out;
}

/**
 * The lines a diagram needs, before anything is placed.
 *
 * With merging on, two or more links between the same two boxes become one line: a call and
 * its answer become a two-headed line labelled "→ call" and "← answer". Drawn as two lines
 * they ran side by side all the way, and the reader had to work out that they were a pair.
 * A pair of mixed status is not merged, since one line cannot be both proposed and approved.
 */
export function relationships(m: Model, ports: ReadonlySet<string>, merge: boolean, skip: ReadonlySet<number> = new Set()): Rel[] {
  const pillKeys = pillKeysOf(m, ports);
  const single = (l: Link, i: number): Rel => {
    const [from, to] = endsOf(l, ports, pillKeys);
    return { key: String(i), links: [i], from, to, both: false, proposed: l.proposed, port: ports.has(l.from) || ports.has(l.to), labels: l.label ? [l.label] : [] };
  };
  const idx = m.links.map((l, i) => ({ l, i })).filter(({ i }) => !skip.has(i));
  if (!merge) return idx.map(({ l, i }) => single(l, i));

  const groups = new Map<string, { l: Link; i: number }[]>();
  const order: string[] = [];
  for (const x of idx) {
    if (x.l.from === x.l.to) { groups.set(`self:${x.i}`, [x]); order.push(`self:${x.i}`); continue; }
    const [a, b] = endsOf(x.l, ports, pillKeys);
    const k = `${[a, b].sort().join('|')}|${x.l.proposed ? 'p' : 'a'}`;
    if (!groups.has(k)) { groups.set(k, []); order.push(k); }
    groups.get(k)!.push(x);
  }
  return order.map((k) => {
    const g = groups.get(k)!;
    if (g.length === 1) return single(g[0]!.l, g[0]!.i);
    const first = single(g[0]!.l, g[0]!.i);
    const forward = g.filter(({ l }) => endsOf(l, ports, pillKeys)[0] === first.from);
    const back = g.filter((x) => !forward.includes(x));
    const two = back.length > 0;
    const say = (xs: typeof g, arrow: string) => xs.filter(({ l }) => l.label).map(({ l }) => (two ? `${arrow} ${l.label}` : l.label));
    return {
      ...first,
      key: `r:${g.map(({ i }) => i).join(',')}`,
      links: g.map(({ i }) => i),
      both: two,
      port: g.some(({ l }) => ports.has(l.from) || ports.has(l.to)),
      labels: [...say(forward, '→'), ...say(back, '←')],
    };
  });
}

/** The widest label line and how many lines: what a label needs room for. */
/** Characters a label line may run to before it wraps at a word. */
export const LABEL_WRAP = 26;

/**
 * A line's labels as they are drawn: each one wrapped at a word once it passes LABEL_WRAP.
 * Kiro writes labels like "co-payments, rejected claims fix and resend"; one line of that is
 * 250 px, wider than the gap between two blocks, so in a packed diagram it could not be put
 * anywhere without a line running through it. Two short lines fit beside the route.
 */
/**
 * The wrap for a label on a line to a context pill, narrower than the rest. It shows only when one
 * of its ends is selected, but its room is kept beside the subsystem all the same, and at the full
 * width that room was a wide empty band down each side of a subsystem (the drone's Control and
 * navigation). Three short lines fit in a narrower band than two long ones.
 */
export { PORT_LABEL_WRAP };
/** The wrap for a line's label: narrower for a line to a context pill. */
export const wrapFor = (port: boolean | undefined): number => (port ? PORT_LABEL_WRAP : LABEL_WRAP);

export function wrapLabel(labels: string[], width: number = LABEL_WRAP): string[] {
  return labels.flatMap((text) => {
    if (text.length <= width) return [text];
    const out: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
      if (line && line.length + 1 + word.length > width) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    if (line) out.push(line);
    // A word or two left alone on the last line ("approver") reads as a stray label of its
    // own: it goes back on the line before, which may then run a little past the wrap.
    const last = out[out.length - 1]!;
    if (out.length > 1 && last.length <= 10 && out[out.length - 2]!.length + 1 + last.length <= width + Math.round(width * 0.4)) {
      out.splice(out.length - 2, 2, `${out[out.length - 2]} ${last}`);
    }
    return out;
  });
}

/** The size a line's label takes when drawn: its longest line, and how many lines. */
export const labelSize = (labels: string[], port?: boolean) => {
  const lines = wrapLabel(labels, wrapFor(port));
  return { text: lines.reduce((a, b) => (b.length > a.length ? b : a), ''), lines: lines.length };
};

/** Whether a line's label is shown: always, except a port line's, which waits for a selection. */
export const labelShown = (line: { port: boolean; links: number[]; labels: string[]; stub?: 'out' | 'in' }, m: Model, selected?: string | null): boolean =>
  line.labels.length > 0 && (!!line.stub || !line.port || (!!selected && line.links.some((i) => m.links[i]?.from === selected || m.links[i]?.to === selected)));

// ------------------------------------------------------------------ Doppelgeist's own engine

const FRAME_PAD = 18;
const FRAME_TITLE = 22;

/**
 * The drawing Doppelgeist's own engine makes from a layout: the layered positions it was given,
 * ports round a frame, subsystem frames round their members, buses, elbow or curved routes
 * on planned channels, and labels placed clear of each other.
 */
export function doppelGeometry(m: Model, layout: Layout, o: GeometryOptions): Geometry {
  const ports = o.ports;
  const inner = withoutPorts(m, ports);
  // A saved position for a block that is now a port belongs to a drawing that no longer exists.
  const innerLayout: Layout = ports.size ? Object.fromEntries(Object.entries(layout).filter(([id]) => !ports.has(id))) : layout;
  const H = nodeHeight(inner);
  const flow = flowOf(inner, innerLayout);

  const boxes = new Map<string, Rect>();
  for (const e of inner.elements) {
    const p = innerLayout[e.id];
    if (p) boxes.set(e.id, { x: p.x, y: p.y, w: nodeWidth(e.name), h: H });
  }
  const placed = placePorts(m, innerLayout, ports, flow);
  const pills: Pill[] = placed ? [...placed.boxes].map(([key, box]) => ({ key, id: elementOfPill(key), box })) : [];
  const boxOf = (key: string): Rect | undefined => boxes.get(key) ?? pills.find((p) => p.key === key)?.box;

  const frames: FrameShape[] = [];
  if (placed) frames.push({ key: '@context', title: o.title ?? '', box: placed.frame, context: true });
  for (const g of m.groups) {
    const bs = g.members.map((id) => boxes.get(id)).filter((b): b is Rect => !!b);
    if (!bs.length) continue;
    const x = Math.min(...bs.map((b) => b.x)) - FRAME_PAD;
    const y = Math.min(...bs.map((b) => b.y)) - FRAME_PAD - FRAME_TITLE;
    frames.push({ key: g.id, title: g.name, context: false, box: {
      x, y, w: Math.max(...bs.map((b) => b.x + b.w)) + FRAME_PAD - x, h: Math.max(...bs.map((b) => b.y + b.h)) + FRAME_PAD - y,
    } });
  }

  // ---- buses: a fan of plain links across one gap becomes a trunk with a stub per peer.
  // The inner layout has no position for a port, so a link to one is never bundled.
  const busList = o.merge ? buses(m, innerLayout, undefined, flow) : [];
  const busShapes: BusShape[] = [];
  const busLines: Point[][] = [];
  busList.forEach((bus, n) => {
    const hub = boxes.get(bus.hub);
    const peers = bus.peers.map((id) => boxes.get(id)).filter((r): r is Rect => !!r);
    if (!hub || peers.length !== bus.peers.length) return;
    const td = flow === 'TD';
    const start = (r: Rect) => (td ? r.y : r.x);
    const size = (r: Rect) => (td ? r.h : r.w);
    const mid = (r: Rect) => Math.round(td ? r.x + r.w / 2 : r.y + r.h / 2);
    const P = (along: number, at: number): Point => (td ? { x: at, y: along } : { x: along, y: at });
    const forwards = start(peers[0]!) > start(hub);
    const hubEdge = forwards ? start(hub) + size(hub) : start(hub);
    const peerEdge = forwards ? Math.min(...peers.map(start)) : Math.max(...peers.map((r) => start(r) + size(r)));
    const spread = [...peers.map(mid), mid(hub)];
    // Halfway across the gap, unless other blocks stand in it (a wide row wrapped, spread.ts):
    // then halfway across what is left of it next to the peers, so the trunk runs clear of them.
    const lo = Math.min(...spread), hi = Math.max(...spread);
    const across = (r: Rect) => (td ? [r.x, r.x + r.w] : [r.y, r.y + r.h]);
    const inGap = [...boxes.entries()].filter(([id, r]) => id !== bus.hub && !bus.peers.includes(id)
      && across(r)[0]! < hi && across(r)[1]! > lo
      && (forwards ? start(r) >= hubEdge && start(r) + size(r) <= peerEdge : start(r) >= peerEdge && start(r) + size(r) <= start(hub)))
      .map(([, r]) => r);
    const near = !inGap.length ? hubEdge : forwards ? Math.max(...inGap.map((r) => start(r) + size(r))) : Math.min(...inGap.map(start));
    const trunk = Math.round((near + peerEdge) / 2);
    const stemIn = bus.direction === 'in';
    const shape: BusShape = {
      key: `${bus.direction}:${bus.hub}:${n}`,
      proposed: bus.proposed,
      trunk: [P(trunk, Math.min(...spread)), P(trunk, Math.max(...spread))],
      stem: stemIn ? [P(trunk, mid(hub)), P(hubEdge, mid(hub))] : [P(hubEdge, mid(hub)), P(trunk, mid(hub))],
      stemIn,
      stubs: peers.map((r) => {
        const edge = forwards ? start(r) : start(r) + size(r);
        return stemIn ? [P(edge, mid(r)), P(trunk, mid(r))] : [P(trunk, mid(r)), P(edge, mid(r))];
      }),
      joints: [P(trunk, mid(hub)), ...peers.map((r) => P(trunk, mid(r)))],
    };
    busShapes.push(shape);
    busLines.push(shape.trunk, shape.stem, ...shape.stubs);
  });

  // ---- lines, in two passes: every route first, then every label, since a label can only be
  // put somewhere clear once it is known where all the lines and other labels are.
  const rels = relationships(m, ports, o.merge, bundled(busList))
    .filter((r) => boxOf(r.from) && boxOf(r.to));
  const routed = rels.filter((r) => r.from !== r.to);
  const channels = o.style === 'elbow'
    ? planChannels(routed.map((r) => ({ from: boxOf(r.from)!, to: boxOf(r.to)!, fromId: r.from, toId: r.to })), flow)
    : [];
  // Lines still sharing a pair of boxes (merging off, or mixed status) are drawn side by side.
  const pairOf = (r: Rel) => [r.from, r.to].sort().join('|');
  const pairs = new Map<string, Rel[]>();
  for (const r of routed) pairs.set(pairOf(r), [...(pairs.get(pairOf(r)) ?? []), r]);
  const sideBySide = (r: Rel, points: Point[]): Point[] => {
    const group = pairs.get(pairOf(r)) ?? [];
    if (group.length < 2 || points.length < 2) return points;
    const shift = (group.indexOf(r) - (group.length - 1) / 2) * 12;
    const across = Math.abs(points[0]!.y - points[1]!.y) < 0.5;
    return points.map((p) => (across ? { x: p.x, y: p.y + shift } : { x: p.x + shift, y: p.y }));
  };

  const lines: LineShape[] = rels.map((r) => {
    const a = boxOf(r.from)!, b = boxOf(r.to)!;
    const base = { key: r.key, links: r.links, from: r.from, to: r.to, both: r.both, proposed: r.proposed, port: r.port, labels: r.labels };
    if (r.from === r.to) {
      const d = `M${a.x + a.w - 20},${a.y} C${a.x + a.w + 30},${a.y - 40} ${a.x + a.w + 50},${a.y + 20} ${a.x + a.w},${a.y + a.h / 2}`;
      return { ...base, d, points: [{ x: a.x + a.w + 30, y: a.y - 24 }, { x: a.x + a.w + 50, y: a.y - 24 }], curve: false };
    }
    const obstacles = [...boxes.entries()].filter(([id]) => id !== r.from && id !== r.to).map(([, x]) => x)
      .concat(pills.filter((p) => p.key !== r.from && p.key !== r.to).map((p) => p.box));
    if (o.style === 'elbow') {
      const points = keepStems(sideBySide(r, elbowRoute(a, b, obstacles, flow, channels[routed.indexOf(r)])));
      return { ...base, d: toPath(points), points, curve: false };
    }
    const fr = freeRoute(a, b, obstacles, flow);
    const d = fr.points.length === 2 && fr.curved ? toCurve(fr.points[0]!, fr.points[1]!) : toPath(fr.points);
    return { ...base, d, points: fr.points, curve: false };
  });

  // A label on a line to a context pill is placed too, though it shows only on selection or
  // hover: its spot is then kept free of the others, and it has one when the pointer comes.
  const asks: LabelAsk[] = lines.flatMap((x, n) => (labelShown(x, m, o.selected) || (x.port && !x.stub && x.labels.length > 0)
    ? [{ key: x.key, ...labelSize(x.labels, x.port), points: x.points, line: n }] : []));
  const spots = placeLabels(asks, [...boxes.values(), ...pills.map((p) => p.box), ...frames.filter((f) => f.title).map(frameTitleBox)], [...lines.map((x) => x.points), ...busLines]);
  for (const x of lines) {
    const s = spots.get(x.key);
    if (s) x.labelAt = s;
  }
  return { engine: 'doppel', setting: flow === 'TD' ? 'Doppelgeist, top-down' : 'Doppelgeist, left to right', flow, boxes, pills, frames, lines, buses: busShapes };
}

// ------------------------------------------------------------------ pills on the frame

export type Edge = 'top' | 'left' | 'right' | 'bottom';

/** Where a pill may sit: an input (roleOf) where the flow starts, top or left; an output
 *  where it ends, right or bottom. */
export function pillEdges(m: Model, ports: ReadonlySet<string>, key: string): Edge[] {
  const inbound = key.endsWith('@in') || (!key.endsWith('@out') && roleOf(m, ports, elementOfPill(key)) === 'in');
  return inbound ? ['top', 'left'] : ['right', 'bottom'];
}

/**
 * The centre a pill of this size takes on whichever of these frame edges `p` is nearest,
 * kept clear of the corners so the whole pill stays along that edge.
 *
 * The edge is chosen by distance to the edge itself, not to the spot the pill would take on
 * it: near a corner that spot is pulled in by half the pill, which made the choice lopsided —
 * dragging round a corner, the pill flipped between the two edges well before the diagonal.
 */
export function onEdges(frame: Rect, p: Point, edges: Edge[], size: { w: number; h: number }): { edge: Edge; at: Point } {
  const x1 = frame.x + frame.w, y1 = frame.y + frame.h;
  const along = (v: number, lo: number, hi: number, half: number) => Math.min(Math.max(v, lo + half), Math.max(lo + half, hi - half));
  const clampX = Math.min(Math.max(p.x, frame.x), x1), clampY = Math.min(Math.max(p.y, frame.y), y1);
  const spots = edges.map((edge) => {
    const flat = edge === 'top' || edge === 'bottom';
    const line = flat ? { x: clampX, y: edge === 'top' ? frame.y : y1 } : { x: edge === 'left' ? frame.x : x1, y: clampY };
    const at = flat ? { x: along(p.x, frame.x, x1, size.w / 2), y: line.y } : { x: line.x, y: along(p.y, frame.y, y1, size.h / 2) };
    return { edge, at, d: Math.hypot(line.x - p.x, line.y - p.y) };
  });
  return spots.reduce((a, b) => (b.d < a.d ? b : a));
}

/**
 * Puts every pill on the edge of the frame, whichever engine drew the rest. Doppelgeist's own engine
 * already does (placePorts); ELK lays pills out as a row of their own beyond the frame; and a
 * pill a reviewer dragged (`pins`, by pill key) is wherever it was let go. Each goes to the
 * nearest point on the edges it may sit on, pills along one edge kept apart as placePorts keeps
 * them, and only the lines to a pill that moved are routed again.
 *
 * The spacing is worked out as if nothing were pinned, and a pinned pill is put where it was
 * dropped only after: so dragging one pill never moves another.
 */
export function seatPills(m: Model, g: Geometry, ports: ReadonlySet<string>, pins: ReadonlyMap<string, Point>, style: RouteStyle): Geometry {
  const frame = g.frames.find((f) => f.context)?.box;
  if (!frame || !g.pills.length) return g;
  const seats = g.pills.map((p) => {
    const edges = pillEdges(m, ports, p.key);
    return { p, edges, ...onEdges(frame, { x: p.box.x + p.box.w / 2, y: p.box.y + p.box.h / 2 }, edges, p.box) };
  });
  for (const edge of ['top', 'left', 'right', 'bottom'] as const) {
    const flat = edge === 'top' || edge === 'bottom';
    const pos = (s: (typeof seats)[number]) => (flat ? s.at.x : s.at.y);
    const size = (s: (typeof seats)[number]) => (flat ? s.p.box.w : s.p.box.h);
    const row = seats.filter((s) => s.edge === edge).sort((a, b) => pos(a) - pos(b));
    if (row.length < 2) continue;
    // Pushed apart in order, then the whole run pulled back if it overshot the far corner.
    const starts: number[] = [];
    let next = -Infinity;
    for (const s of row) { const start = Math.max(pos(s) - size(s) / 2, next); starts.push(start); next = start + size(s) + PORT_GAP; }
    const over = next - PORT_GAP - (flat ? frame.x + frame.w : frame.y + frame.h);
    const back = over > 0 ? Math.min(over, Math.max(0, starts[0]! - (flat ? frame.x : frame.y))) : 0;
    row.forEach((s, k) => {
      const c = starts[k]! - back + size(s) / 2;
      s.at = flat ? { x: c, y: s.at.y } : { x: s.at.x, y: c };
    });
  }
  for (const s of seats) {
    const pin = pins.get(s.p.key);
    if (pin) Object.assign(s, onEdges(frame, pin, s.edges, s.p.box));
  }

  const edgeOf = new Map<string, Edge>();
  const shifted = new Set<string>();
  const pills = seats.map(({ p, edge, at }) => {
    edgeOf.set(p.key, edge);
    const box = { ...p.box, x: Math.round(at.x - p.box.w / 2), y: Math.round(at.y - p.box.h / 2) };
    if (box.x === p.box.x && box.y === p.box.y) return p;
    shifted.add(p.key);
    return { ...p, box };
  });
  if (!shifted.size) return g;

  const boxOf = (key: string): Rect | undefined => g.boxes.get(key) ?? pills.find((p) => p.key === key)?.box;
  const rerouted: number[] = [];
  const lines = g.lines.map((l, n): LineShape => {
    if (l.stub || l.from === l.to || (!shifted.has(l.from) && !shifted.has(l.to))) return l;
    const a = boxOf(l.from), b = boxOf(l.to);
    if (!a || !b) return l;
    // A line leaves a pill square to the edge it sits on, not the way the diagram reads.
    const edge = edgeOf.get(shifted.has(l.from) ? l.from : l.to);
    const flow = edge === 'top' || edge === 'bottom' ? 'TD' : 'LR';
    const obstacles = [...g.boxes].filter(([id]) => id !== l.from && id !== l.to).map(([, r]) => r)
      .concat(pills.filter((p) => p.key !== l.from && p.key !== l.to).map((p) => p.box));
    rerouted.push(n);
    if (style === 'elbow') {
      const points = tidyRoute(keepStems(elbowRoute(a, b, obstacles, flow)), a, b);
      return { ...l, points, d: toPath(points), curve: false, labelAt: undefined };
    }
    const fr = freeRoute(a, b, obstacles, flow);
    const d = fr.points.length === 2 && fr.curved ? toCurve(fr.points[0]!, fr.points[1]!) : toPath(fr.points);
    return { ...l, points: fr.points, d, curve: false, labelAt: undefined };
  });

  // A label that was showing goes with its line.
  const asks: LabelAsk[] = rerouted.filter((n) => g.lines[n]!.labelAt)
    .map((n) => ({ key: lines[n]!.key, ...labelSize(lines[n]!.labels, lines[n]!.port), points: lines[n]!.points, line: n }));
  if (asks.length) {
    const spots = placeLabels(asks, [...g.boxes.values(), ...pills.map((p) => p.box), ...g.frames.filter((f) => f.title).map(frameTitleBox)], lines.map((x) => x.points));
    for (const n of rerouted) {
      const s = spots.get(lines[n]!.key);
      if (s) lines[n] = { ...lines[n]!, labelAt: s };
    }
  }
  return { ...g, pills, lines };
}

/** Everything a geometry draws, for fitting it into the pane. */
export function extentOfGeometry(g: Geometry): Rect | null {
  const all: Rect[] = [...g.boxes.values(), ...g.pills.map((p) => p.box), ...g.frames.map((f) => f.box)];
  for (const l of g.lines) {
    if (l.labelAt && l.labels.length) all.push(labelBox(labelSize(l.labels, l.port).text, l.labelAt, labelSize(l.labels, l.port).lines));
    if (l.from === l.to) { const b = g.boxes.get(l.from); if (b) all.push({ x: b.x + b.w, y: b.y - 40, w: 50, h: 40 }); }
  }
  if (!all.length) return null;
  const x0 = Math.min(...all.map((b) => b.x)), y0 = Math.min(...all.map((b) => b.y));
  return { x: x0, y: y0, w: Math.max(...all.map((b) => b.x + b.w)) - x0, h: Math.max(...all.map((b) => b.y + b.h)) - y0 };
}
