/**
 * Buses: several links drawn as one trunk with short stubs.
 *
 * A gateway that calls six services, or a store that four services write to, draws six or
 * four long lines across the same gap, and every one of them can cross something else. The
 * reader gains nothing from the six: they already know it is a fan, and counting the lines
 * is not how anyone reads an architecture. Merging them into one trunk with a stub per peer
 * removes most of those crossings while still showing every endpoint, so nothing about what
 * connects to what is hidden.
 *
 * This is a VIEW decision and nothing else. The mermaid file keeps every link exactly as the
 * design wrote it, so the diagram still renders correctly anywhere mermaid renders, drift
 * detection still sees the real edges, and turning buses off shows the plain lines again.
 *
 * Two rules keep a bus from lying:
 *
 *   - only unlabelled links bundle. A label says something about one particular connection,
 *     and a trunk has nowhere honest to put four different labels.
 *   - every peer must stand in the same column, and the hub in a different one. A trunk is a
 *     straight segment in the gap between two columns; a peer somewhere else would need the
 *     trunk to bend around the diagram, which is the tangle this is meant to remove.
 *
 * In a top-down diagram the same rules hold with rows in place of columns, and the trunk
 * runs across the gap between two rows instead of down it.
 */
import type { Flow, Layout } from './layout.ts';
import type { Model } from './model.ts';

export interface Bus {
  /** The one element every link in the bundle touches. */
  hub: string;
  /** The other end of each link, in the order they are drawn. */
  peers: string[];
  /** 'out' when the links leave the hub, 'in' when they arrive at it. */
  direction: 'out' | 'in';
  /** Indices into `m.links`, so a renderer can draw these as a trunk instead of lines. */
  links: number[];
  /** True when the links are proposed rather than approved; a mixed bundle is not merged. */
  proposed: boolean;
}

/** Fewer than this is a fan a reader can follow, and a trunk would be ceremony. */
export const MIN_FANOUT = 3;

export function buses(m: Model, layout: Layout, minFanout = MIN_FANOUT, flow: Flow = 'LR'): Bus[] {
  const columnOf = (id: string) => (flow === 'TD' ? layout[id]?.y : layout[id]?.x);

  // Candidates: for each element, the unlabelled links that leave it for one column, and
  // the unlabelled links that arrive from one column, kept apart so a trunk has a direction.
  type Candidate = Bus & { column: number };
  const byKey = new Map<string, Candidate>();

  m.links.forEach((l, i) => {
    if (l.from === l.to || l.label) return;
    const fromX = columnOf(l.from);
    const toX = columnOf(l.to);
    if (fromX === undefined || toX === undefined || fromX === toX) return;

    for (const direction of ['out', 'in'] as const) {
      const hub = direction === 'out' ? l.from : l.to;
      const peer = direction === 'out' ? l.to : l.from;
      const column = direction === 'out' ? toX : fromX;
      // A bundle of mixed status would have to pick one line style and misstate the other.
      const key = `${direction}|${hub}|${column}|${l.proposed ? 'p' : 'a'}`;
      const found = byKey.get(key);
      if (found) {
        found.peers.push(peer);
        found.links.push(i);
      } else {
        byKey.set(key, { hub, peers: [peer], direction, links: [i], proposed: l.proposed, column });
      }
    }
  });

  // A link can only be drawn once, so the bundles compete for it. The biggest wins, because
  // it is the one removing the most lines; ties break on the key so the view never shuffles.
  const candidates = [...byKey.entries()]
    .filter(([, c]) => c.links.length >= minFanout)
    .sort((a, b) => (b[1].links.length - a[1].links.length) || a[0].localeCompare(b[0]))
    .map(([, c]) => c);

  const taken = new Set<number>();
  const out: Bus[] = [];
  for (const c of candidates) {
    const free = c.links.filter((i) => !taken.has(i));
    if (free.length < minFanout) continue;
    const peers = free.map((i) => (c.direction === 'out' ? m.links[i]!.to : m.links[i]!.from));
    for (const i of free) taken.add(i);
    out.push({ hub: c.hub, peers, direction: c.direction, links: free, proposed: c.proposed });
  }
  return out;
}

/** The indices of every link a bus has taken over, for a renderer to skip. */
export const bundled = (list: Bus[]): Set<number> => new Set(list.flatMap((b) => b.links));
