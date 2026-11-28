/**
 * Context as ports: what a subsystem diagram draws of the rest of the system.
 *
 * A Level 2 diagram repeats some blocks from the diagram above it — the apps that call the
 * subsystem, the external service it calls, a sibling subsystem it hands work to. Kiro has
 * to write them, or the subsystem's links would have nothing at the other end. But drawn as
 * full blocks they cost as much room as the subsystem's own parts, and on Kiro's trips
 * diagram they were 3 of 10 blocks: the diagram had to shrink to make room for things the
 * reviewer already approved one level up.
 *
 * So a block that is also on the parent diagram is drawn as a port instead: a small pill on
 * the edge of a frame around the subsystem, on the side its links come in by. The file is
 * not touched. Every link is still drawn, a click still goes to where the block lives, and
 * it can be slid along the frame — a port that sends in along the top or left edge, any
 * other along the right or bottom; it is only the drawing that says "this lives elsewhere".
 */
import type { Model } from './model.ts';
import { nodeHeight, nodeWidth, type Flow, type Layout } from './layout.ts';

export interface Box { x: number; y: number; w: number; h: number }

export const PORT_H = 32;
export const portWidth = (name: string): number => Math.round(name.length * 7 + 44);

/** The frame round a subsystem's own blocks: room for its name above, and margin round
 *  any subsystems inside it, whose own frames reach out this far from their members. */
const CONTEXT_PAD = 30;
const CONTEXT_TITLE = 30;
const GROUP_REACH = 18;
const GROUP_TITLE = 22;
/**
 * Clear space between a port and the subsystem's blocks inside the frame: a line's stub out of the
 * pill, the trunk it fans out on, and an arrowhead into each block. At 26 the three were squeezed
 * into one short dash (the drone's Estimation: one pill feeding two blocks), and the arrows touched;
 * The least there is: a side whose lines carry labels gets as much as its widest label needs
 * (labelRoom), so the gap fits what is written in it, neither cramped nor wide apart.
 */
export const PORT_CLEAR = 48;

/**
 * The wrap for a label on a line to a context pill (geometry.ts wraps it so): narrower than the
 * rest, so the band it needs beside the subsystem is narrower.
 */
export const PORT_LABEL_WRAP = 16;
const LABEL_CHAR_W = 6.1;
/** Beside a label: the stub into the block and its arrowhead. */
const LABEL_ROOM_EXTRA = 36;

/** The longest line of a label wrapped at PORT_LABEL_WRAP, as geometry.ts wrapLabel wraps it. */
function widestLine(text: string): number {
  const w = PORT_LABEL_WRAP;
  if (text.length <= w) return text.length;
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > w) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  const last = out[out.length - 1]!;
  if (out.length > 1 && last.length <= 10 && out[out.length - 2]!.length + 1 + last.length <= w + Math.round(w * 0.4)) out.splice(out.length - 2, 2, `${out[out.length - 2]} ${last}`);
  return Math.max(...out.map((l) => l.length));
}
/** Two ports side by side on one edge never touch. */
export const PORT_GAP = 14;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The blocks of `m` that the parent diagram already has: same id, or same name.
 *
 * Exact names only. Fuzzy matching would turn "Trip API" into a port for "Trips", and a
 * block wrongly drawn as context hides part of the subsystem from the person reviewing it,
 * which is worse than a context block drawn in full.
 *
 * A diagram that would be left with fewer than two blocks of its own is not split at all:
 * a frame with one block in it says nothing the plain diagram does not.
 *
 * Given `self`, the subsystem's own block in the parent, each port also gets the role the
 * parent draws it in (see roleOf).
 */
export function contextIds(m: Model, parent: Model | null | undefined, self?: string): Set<string> & Ports {
  if (!parent) return new Set();
  const ids = new Set(parent.elements.map((e) => e.id));
  const names = new Set(parent.elements.map((e) => norm(e.name)));
  const found: Set<string> & { roles?: Map<string, Role> } = new Set(m.elements.filter((e) => ids.has(e.id) || names.has(norm(e.name))).map((e) => e.id));
  if (m.elements.length - found.size < 2) return new Set();
  if (self) {
    const roles = new Map<string, Role>();
    for (const e of m.elements.filter((x) => found.has(x.id))) {
      const there = parent.elements.find((x) => x.id === e.id) ?? parent.elements.find((x) => norm(x.name) === norm(e.name));
      if (!there) continue;
      const into = parent.links.some((l) => l.from === there.id && l.to === self);
      const outOf = parent.links.some((l) => l.from === self && l.to === there.id);
      if (into || outOf) roles.set(e.id, into && outOf ? 'both' : into ? 'in' : 'out');
    }
    found.roles = roles;
  }
  return found;
}

/** Which way a port faces the subsystem: it sends in, is sent to, or both. */
export type Role = 'in' | 'out' | 'both';

/** Context blocks, with the role the level above draws each in, where that is known. */
export interface Ports extends ReadonlySet<string> { readonly roles?: ReadonlyMap<string, Role> }

/**
 * A port's role, which decides where its pill sits — an input where the flow starts, top or
 * left; an output where it ends, right or bottom — and whether it is drawn twice (pillOf).
 *
 * The level above decides, because that is where the subsystem's inputs and outputs are
 * actually drawn: Driver app sending into Trips is an input of Trips, even though inside
 * Trips the realtime gateway also pushes offers back to it. Read off the subsystem's own
 * lines instead, Driver app came out as both and was drawn twice, once at each end, which
 * did not match the diagram above at all. Only a port the level above does not connect to
 * this subsystem is read off its own lines. And one the level above has both ways is drawn
 * twice only if this diagram uses it both ways: otherwise one of the two pills has no line.
 */
export function roleOf(m: Model, ports: ReadonlySet<string>, id: string): Role {
  const sends = m.links.some((l) => l.from === id && !ports.has(l.to));
  const receives = m.links.some((l) => l.to === id && !ports.has(l.from));
  const local: Role = sends && receives ? 'both' : sends ? 'in' : 'out';
  const given = (ports as Ports).roles?.get(id);
  return given && given !== 'both' ? given : local;
}

/** The subsystem without its context: what the layout arranges and the limits count. */
export function withoutPorts(m: Model, ports: ReadonlySet<string>): Model {
  if (!ports.size) return m;
  return {
    ...m,
    elements: m.elements.filter((e) => !ports.has(e.id)),
    links: m.links.filter((l) => !ports.has(l.from) && !ports.has(l.to)),
    groups: m.groups.map((g) => ({ ...g, members: g.members.filter((id) => !ports.has(id)) })),
    notes: m.notes.filter((n) => !ports.has(n.target)),
  };
}

export interface Placed {
  /** The frame round the subsystem's own blocks; its name goes in the top-left corner. */
  frame: Box;
  /**
   * One box per pill, centred on the frame edge it belongs to, keyed by pill (see pillOf).
   * A port that only sends in, or is only sent to, has one pill keyed by its own id.
   */
  boxes: Map<string, Box>;
}

/** The element a pill stands for: `driver-app@in` and `driver-app@out` are both Driver app. */
export const elementOfPill = (key: string): string => key.split('@')[0]!;

/**
 * A pill's place is derived every draw (see the file doc above) unless a reviewer drags it,
 * which pins one instead: the point its centre was dragged to, which seatPills (geometry.ts)
 * puts back on the nearest edge the pill may sit on. The pin is stored under this key in the
 * same Layout as everything else — never a bare pill key, which would read as the saved
 * position of a block that used to be here — so it persists, undoes and survives a reload
 * exactly like a dragged block, with no change to how layouts are read or written.
 */
const PIN_PREFIX = '@pin:';
export const pinKey = (pillKey: string): string => `${PIN_PREFIX}${pillKey}`;

/** The pinned pills in a layout, by pill key. */
export function pinsOf(layout: Record<string, { x: number; y: number }>): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  for (const [k, v] of Object.entries(layout)) if (k.startsWith(PIN_PREFIX)) out.set(k.slice(PIN_PREFIX.length), v);
  return out;
}

/**
 * Which pill a link uses at a port end. A port whose role is both (roleOf) is drawn twice —
 * once where the flow starts (`@in`, the links it sends), once where it ends (`@out`, the
 * links it receives) — because as one box it closes a loop through the subsystem, and the
 * only way to draw a loop is a line round the outside. Any other port is one pill, and every
 * line to it, whichever way, goes to that one.
 */
export function pillOf(boxes: { has(key: string): boolean }, portId: string, role: 'in' | 'out'): string {
  return boxes.has(portId) ? portId : `${portId}@${role}`;
}

/**
 * Where the frame and the ports go, given where the subsystem's own blocks are.
 *
 * Derived on every draw rather than stored, so a port follows the blocks it connects to when
 * one of them is dragged, and a saved layout never has to know ports exist. A port that was
 * dragged is moved afterwards, by seatPills (geometry.ts), whichever engine drew the rest.
 *
 * An input (roleOf) sits on the edge the flow starts from (left, or top), an output on the
 * edge it ends at. Along that edge each port lines up with the
 * average of the blocks it links to, so its lines are as short and straight as they can be.
 */
export function placePorts(m: Model, layout: Layout, ports: ReadonlySet<string>, flow: Flow): Placed | null {
  if (!ports.size) return null;
  const inner = withoutPorts(m, ports);
  const H = nodeHeight(inner);
  const boxOf = (id: string): Box | null => {
    const e = inner.elements.find((x) => x.id === id);
    const p = layout[id];
    return e && p ? { x: p.x, y: p.y, w: nodeWidth(e.name), h: H } : null;
  };
  const own = inner.elements.map((e) => boxOf(e.id)).filter((b): b is Box => !!b);
  if (!own.length) return null;

  // A port with no line left (every one drawn as a stub) gets no pill: its stubs name it.
  const all = m.elements.map((e) => e.id).filter((id) => ports.has(id) && m.links.some((l) => l.from === id || l.to === id));
  /** Pills: one per role a port plays, with a key that says which when it plays both. */
  const role = new Map(all.map((id) => [id, roleOf(m, ports, id)] as const));
  const keyOf = (id: string, r: 'in' | 'out') => (role.get(id) === 'both' ? `${id}@${r}` : id);
  const first = all.filter((id) => role.get(id) !== 'out').map((id) => keyOf(id, 'in'));
  const last = all.filter((id) => role.get(id) !== 'in').map((id) => keyOf(id, 'out'));
  const nameOfKey = (key: string) => nameOf(m, elementOfPill(key));

  // A port straddles the frame edge, so the frame leaves room for half of it plus a gap on
  // the sides that carry ports. A fixed margin let a wide port sit on top of the block
  // nearest that edge — Payment processor over Payment ledger.
  const half = (ids: string[]) => (flow === 'LR'
    ? Math.max(0, ...ids.map((id) => portWidth(nameOfKey(id)) / 2))
    : (ids.length ? PORT_H / 2 : 0));
  // And room for what is written beside those lines: across the flow, the widest label on that side
  // (an arrow before it when the line runs both ways), plus the stub and arrowhead into the block. Too
  // little and PC simulation's labels hung past the frame on the drone's Sensors; a fixed lot was too
  // much on a side with no labels.
  const labelRoom = (start: boolean): number => {
    if (flow !== 'LR') return 0;
    const on = m.links.filter((l) => {
      if (!l.label || ports.has(l.from) === ports.has(l.to)) return false;
      const p = ports.has(l.from) ? l.from : l.to;
      const r = role.get(p);
      if (!r) return false;
      return r === 'both' ? (start ? l.from === p : l.to === p) : (start ? r === 'in' : r === 'out');
    });
    return on.length ? Math.max(...on.map((l) => widestLine(l.label) + 2)) * LABEL_CHAR_W + LABEL_ROOM_EXTRA : 0;
  };
  const padStart = Math.max(CONTEXT_PAD, half(first) + Math.max(PORT_CLEAR, labelRoom(true)));
  const padEnd = Math.max(CONTEXT_PAD, half(last) + Math.max(PORT_CLEAR, labelRoom(false)));

  const reach = inner.groups.some((g) => g.members.length) ? GROUP_REACH : 0;
  const lift = reach ? GROUP_TITLE : 0;
  const x0 = Math.min(...own.map((b) => b.x)) - reach - (flow === 'LR' ? padStart : CONTEXT_PAD);
  const y0 = Math.min(...own.map((b) => b.y)) - reach - lift - CONTEXT_TITLE - (flow === 'TD' ? padStart : CONTEXT_PAD);
  const x1 = Math.max(...own.map((b) => b.x + b.w)) + reach + (flow === 'LR' ? padEnd : CONTEXT_PAD);
  const y1 = Math.max(...own.map((b) => b.y + b.h)) + reach + (flow === 'TD' ? padEnd : CONTEXT_PAD);
  const frame = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };

  const lr = flow === 'LR';
  const crossLo = (b: Box) => (lr ? b.y : b.x);
  const crossHi = (b: Box) => (lr ? b.y + b.h : b.x + b.w);
  const flowLo = (b: Box) => (lr ? b.x : b.y);
  const flowHi = (b: Box) => (lr ? b.x + b.w : b.y + b.h);
  const size = (key: string) => (lr ? PORT_H : portWidth(nameOfKey(key)));
  /** What a pill links to: for a port drawn twice, only the links of its own role. */
  const linked = (key: string) => {
    const id = elementOfPill(key);
    const role = key.endsWith('@in') ? 'in' : key.endsWith('@out') ? 'out' : 'both';
    return m.links
      .filter((l) => l.from !== l.to && ((role !== 'out' && l.from === id) || (role !== 'in' && l.to === id)))
      .map((l) => (l.from === id ? l.to : l.from));
  };

  /**
   * Where along its edge a port goes: level with the blocks it links to, unless something it
   * does not link to stands between them and the edge. Its lines would have to detour round
   * that block, so the port moves just clear of it instead, whichever way is nearer.
   */
  const wanted = (id: string, atStart: boolean) => {
    const near = linked(id).map(boxOf).filter((b): b is Box => !!b);
    const mid = (lr ? (y0 + y1) : (x0 + x1)) / 2;
    if (!near.length) return mid;
    const ideal = near.reduce((s, b) => s + (crossLo(b) + crossHi(b)) / 2, 0) / near.length;
    const ids = new Set(linked(id));
    const reachTo = atStart ? Math.min(...near.map(flowLo)) : Math.max(...near.map(flowHi));
    const inTheWay = inner.elements.filter((e) => !ids.has(e.id)).map((e) => boxOf(e.id)).filter((b): b is Box => !!b)
      .filter((b) => (atStart ? flowHi(b) <= reachTo + 1 : flowLo(b) >= reachTo - 1));
    const sz = size(id);
    const cost = (c: number) => 1000 * inTheWay.filter((b) => crossLo(b) < c + sz / 2 + 6 && c - sz / 2 - 6 < crossHi(b)).length + Math.abs(c - ideal);
    const options = [ideal, ...inTheWay.flatMap((b) => [crossLo(b) - sz / 2 - 12, crossHi(b) + sz / 2 + 12])]
      .map((c) => Math.max(lr ? y0 + sz / 2 : x0 + sz / 2, Math.min(lr ? y1 - sz / 2 : x1 - sz / 2, c)));
    return options.reduce((best, c) => (cost(c) < cost(best) ? c : best), ideal);
  };

  const boxes = new Map<string, Box>();
  const lineUp = (ids: string[], edge: number, atStart: boolean) => {
    const want = ids.map((id) => ({ id, at: wanted(id, atStart) - size(id) / 2 }))
      .sort((a, b) => (a.at - b.at) || a.id.localeCompare(b.id));
    // Push apart in order, then pull the whole run back if it overshot the far end of the frame.
    let next = -Infinity;
    for (const w of want) { w.at = Math.max(w.at, next); next = w.at + size(w.id) + PORT_GAP; }
    const end = lr ? y1 : x1;
    const start = lr ? y0 : x0;
    const over = next - PORT_GAP - end;
    if (over > 0) for (const w of want) w.at -= Math.min(over, Math.max(0, want[0]!.at - start));
    for (const w of want) {
      const wPort = portWidth(nameOfKey(w.id));
      boxes.set(w.id, lr
        ? { x: Math.round(edge - wPort / 2), y: Math.round(w.at), w: wPort, h: PORT_H }
        : { x: Math.round(w.at), y: Math.round(edge - PORT_H / 2), w: wPort, h: PORT_H });
    }
  };
  lineUp(first, lr ? x0 : y0, true);
  lineUp(last, lr ? x1 : y1, false);
  return { frame, boxes };
}

const nameOf = (m: Model, id: string) => m.elements.find((e) => e.id === id)?.name ?? id;
