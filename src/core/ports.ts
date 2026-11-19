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
 * not touched. Every link is still drawn, and a port can still be selected and inspected;
 * it is only the drawing that says "this lives elsewhere".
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
/** Clear space between a port and the subsystem's blocks inside the frame. */
const PORT_CLEAR = 26;
/** Two ports side by side on one edge never touch. */
const PORT_GAP = 14;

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
 */
export function contextIds(m: Model, parent: Model | null | undefined): Set<string> {
  if (!parent) return new Set();
  const ids = new Set(parent.elements.map((e) => e.id));
  const names = new Set(parent.elements.map((e) => norm(e.name)));
  const found = new Set(m.elements.filter((e) => ids.has(e.id) || names.has(norm(e.name))).map((e) => e.id));
  return m.elements.length - found.size >= 2 ? found : new Set();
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
 * Which pill a link uses at a port end. A port that both sends into the subsystem and is
 * sent to is drawn twice — once where the flow starts (`@in`, the links it sends), once where
 * it ends (`@out`, the links it receives) — because as one box it closes a loop through the
 * subsystem, and the only way to draw a loop is a line round the outside. On Kiro's trips
 * diagram that one change took 18 crossings to 1.
 */
export function pillOf(boxes: { has(key: string): boolean }, portId: string, role: 'in' | 'out'): string {
  return boxes.has(portId) ? portId : `${portId}@${role}`;
}

/**
 * Where the frame and the ports go, given where the subsystem's own blocks are.
 *
 * Derived on every draw rather than stored, so a port follows the blocks it connects to when
 * one of them is dragged, and a saved layout never has to know ports exist.
 *
 * A port that sends into the subsystem sits on the edge the flow starts from (left, or top),
 * everything else on the edge it ends at. Along that edge each port lines up with the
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
  const sends = (id: string) => m.links.some((l) => l.from === id && !ports.has(l.to));
  const receives = (id: string) => m.links.some((l) => l.to === id && !ports.has(l.from));
  /** Pills: one per role a port plays, with a key that says which when it plays both. */
  const twice = new Set(all.filter((id) => sends(id) && receives(id)));
  const keyOf = (id: string, role: 'in' | 'out') => (twice.has(id) ? `${id}@${role}` : id);
  const first = all.filter(sends).map((id) => keyOf(id, 'in'));
  const last = all.filter((id) => !sends(id) || receives(id)).map((id) => keyOf(id, 'out'));
  const nameOfKey = (key: string) => nameOf(m, elementOfPill(key));

  // A port straddles the frame edge, so the frame leaves room for half of it plus a gap on
  // the sides that carry ports. A fixed margin let a wide port sit on top of the block
  // nearest that edge — Payment processor over Payment ledger.
  const half = (ids: string[]) => (flow === 'LR'
    ? Math.max(0, ...ids.map((id) => portWidth(nameOfKey(id)) / 2))
    : (ids.length ? PORT_H / 2 : 0));
  const padStart = Math.max(CONTEXT_PAD, half(first) + PORT_CLEAR);
  const padEnd = Math.max(CONTEXT_PAD, half(last) + PORT_CLEAR);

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
