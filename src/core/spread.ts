/**
 * The spread layout: a diagram drawn across the screen the way a designer arranges it by hand,
 * not as one tall column.
 *
 * Layered layout puts every block one row below whatever calls it. On an architecture that is
 * mostly a chain, or where two blocks call each other, that gives one block per row: a column
 * down the middle of a wide screen, with the space either side wasted. A designer draws the
 * same diagram differently, and these are their rules:
 *
 *   - Peers share a row. Two blocks that call each other (Runtime and CAN, polling and
 *     publishing) are partners, not a caller and its callee; neither goes above the other.
 *   - A run of blocks one after another reads across. A chain of three or more, each the only
 *     block on its row, is laid in one row, left to right, and snakes back along the next row
 *     once it is three long.
 *   - A row of more than five wraps, so a wide fan stays readable instead of being shrunk to fit:
 *     the blocks it wraps sit under the gaps of the row above, so their lines drop between blocks.
 *   - Parents sit centred over their children, and children under their parents: each block
 *     moves as near the middle of what it links to as the blocks beside it let it.
 *   - Rows and columns leave room for the labels on the lines between them.
 *
 * It is one more drawing for Auto to measure (auto.ts), not a replacement: a diagram it suits
 * gets it; one it does not (a dense web of cross-links) keeps whatever draws it more clearly.
 */
import type { Model } from './model.ts';
import { nodeHeight, nodeWidth, type Layout } from './layout.ts';
import { rankByLongestPath, tightenSources } from './rank.ts';

const MARGIN = 48;
/** Room between two blocks side by side, before labels ask for more. */
const GAP_X = 110;
/** Room between rows: a label sits beside the line crossing it. */
const GAP_Y = 96;
/** A row is wrapped beyond this many blocks. */
const ROW_MAX = 5;
/** A run of blocks one after another is folded across once it is this long, and wraps past CHAIN_MAX. */
const CHAIN_MIN = 3;
const CHAIN_MAX = 3;
const labelWidth = (label: string | undefined) => (label ? Math.min(label.length, 26) * 6.6 + 16 : 0);

/** Blocks that call each other, gathered into groups of partners (union-find over two-way pairs). */
function partners(m: Model): Map<string, string> {
  const root = new Map(m.elements.map((e) => [e.id, e.id] as const));
  const find = (id: string): string => { const r = root.get(id)!; if (r === id) return id; const top = find(r); root.set(id, top); return top; };
  const has = new Set(m.links.map((l) => `${l.from}>${l.to}`));
  for (const l of m.links) {
    if (l.from === l.to || !root.has(l.from) || !root.has(l.to) || !has.has(`${l.to}>${l.from}`)) continue;
    const a = find(l.from), b = find(l.to);
    if (a !== b) root.set(b, a);
  }
  return new Map(m.elements.map((e) => [e.id, find(e.id)] as const));
}

/**
 * One row of the drawing, its blocks left to right. A `fixed` row is a folded run: its order is
 * the run's and is never sorted. A row `under` another is the rest of a wide row wrapped: its
 * blocks sit below the gaps of that row, so the lines down to them pass between its blocks.
 */
interface Row { ids: string[]; fixed: boolean; under?: number }

/** The rows, top to bottom. */
function rowsOf(m: Model): Row[] {
  const group = partners(m);
  const groups = [...new Set(m.elements.map((e) => group.get(e.id)!))];
  const edges = m.links.filter((l) => group.has(l.from) && group.has(l.to) && group.get(l.from) !== group.get(l.to))
    .map((l) => ({ from: group.get(l.from)!, to: group.get(l.to)! }));
  const rank = tightenSources(rankByLongestPath(groups, edges), groups, edges);
  const byRank = new Map<number, string[]>();
  for (const e of m.elements) {
    const r = rank.get(group.get(e.id)!) ?? 0;
    byRank.set(r, [...(byRank.get(r) ?? []), e.id]);
  }
  const ranks = [...byRank.keys()].sort((a, b) => a - b).map((r) => byRank.get(r)!);
  const linked = (a: string, b: string) => m.links.some((l) => l.from === a && l.to === b);
  const decl = new Map(m.elements.map((e, i) => [e.id, i] as const));

  const rows: Row[] = [];
  for (let i = 0; i < ranks.length;) {
    // A run: ranks of one block each, every one called by the one before.
    let j = i;
    while (j + 1 < ranks.length && ranks[j]!.length === 1 && ranks[j + 1]!.length === 1 && linked(ranks[j]![0]!, ranks[j + 1]![0]!)) j++;
    const run = ranks.slice(i, j + 1).map((r) => r[0]!);
    if (ranks[i]!.length === 1 && run.length >= CHAIN_MIN) {
      // Across, in rows of at most CHAIN_MAX, shared out evenly: four are two and two, not three and one.
      const n = Math.ceil(run.length / CHAIN_MAX), per = Math.ceil(run.length / n);
      // Snaking: every other row runs back, so each row starts under where the one before ended.
      for (let k = 0; k < run.length; k += per) {
        const part = run.slice(k, k + per);
        rows.push({ ids: (k / per) % 2 ? part.reverse() : part, fixed: true });
      }
      i = j + 1;
      continue;
    }
    // In the order written, partners side by side.
    const ids = [...ranks[i]!].sort((a, b) => (decl.get(group.get(a)!)! - decl.get(group.get(b)!)!) || (decl.get(a)! - decl.get(b)!));
    const n = Math.ceil(ids.length / ROW_MAX);
    if (n === 2) {
      // A wide row wraps once: one more block on top than below, so each one below has a gap above it.
      const top = Math.ceil((ids.length + 1) / 2);
      rows.push({ ids: ids.slice(0, top), fixed: false });
      rows.push({ ids: ids.slice(top), fixed: false, under: rows.length - 1 });
    } else {
      const per = Math.ceil(ids.length / n);
      for (let k = 0; k < ids.length; k += per) rows.push({ ids: ids.slice(k, k + per), fixed: false });
    }
    i += 1;
  }
  return rows;
}

/**
 * Least movement that keeps a row's order and its gaps: each block wants to be at `want`, and
 * must stay at least `gap[i]` right of the end of the one before it. Pooling neighbours that
 * collide and putting the pool at their average is the exact answer (isotonic regression),
 * so a block moves only as far as its neighbours make it.
 */
function settle(want: number[], width: number[], gap: number[]): number[] {
  // In shifted coordinates (each x less everything that must come before it) the constraint is
  // just "never decreasing".
  const off: number[] = [];
  let acc = 0;
  for (let i = 0; i < want.length; i++) { off.push(acc); acc += width[i]! + (gap[i + 1] ?? 0); }
  const pools: Array<{ sum: number; n: number }> = [];
  for (let i = 0; i < want.length; i++) {
    pools.push({ sum: want[i]! - off[i]!, n: 1 });
    while (pools.length > 1 && pools.at(-2)!.sum / pools.at(-2)!.n > pools.at(-1)!.sum / pools.at(-1)!.n) {
      const b = pools.pop()!;
      pools.at(-1)!.sum += b.sum;
      pools.at(-1)!.n += b.n;
    }
  }
  const out: number[] = [];
  for (const p of pools) for (let k = 0; k < p.n; k++) out.push(p.sum / p.n + off[out.length]!);
  return out;
}

export function spread(m: Model): Layout {
  if (!m.elements.length) return {};
  const H = nodeHeight(m);
  const width = new Map(m.elements.map((e) => [e.id, nodeWidth(e.name)] as const));
  const rows = rowsOf(m);
  const rowOf = new Map<string, number>();
  rows.forEach((r, i) => r.ids.forEach((id) => rowOf.set(id, i)));
  const near = new Map(m.elements.map((e) => [e.id, [] as string[]] as const));
  for (const l of m.links) {
    if (l.from === l.to || !near.has(l.from) || !near.has(l.to)) continue;
    near.get(l.from)!.push(l.to);
    near.get(l.to)!.push(l.from);
  }
  const labelBetween = (a: string, b: string) => Math.max(0, ...m.links
    .filter((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a)).map((l) => labelWidth(l.label)));

  // Order within each free row: towards the middle of what each block links to in the rows
  // above, then below, a few sweeps; declaration order breaks ties, so it never shuffles.
  const decl = new Map(m.elements.map((e, i) => [e.id, i] as const));
  const slot = new Map<string, number>();
  rows.forEach((r) => r.ids.forEach((id, i) => slot.set(id, i / Math.max(1, r.ids.length - 1))));
  for (let sweep = 0; sweep < 4; sweep++) {
    const order = sweep % 2 ? [...rows.keys()].reverse() : [...rows.keys()];
    for (const i of order) {
      const r = rows[i]!;
      if (r.fixed || r.under !== undefined || r.ids.length < 2) continue;
      const pull = (id: string) => {
        const others = near.get(id)!.filter((o) => rowOf.get(o) !== i);
        return others.length ? others.reduce((s, o) => s + slot.get(o)!, 0) / others.length : slot.get(id)!;
      };
      const want = new Map(r.ids.map((id) => [id, pull(id)] as const));
      r.ids.sort((a, b) => (want.get(a)! - want.get(b)!) || (decl.get(a)! - decl.get(b)!));
      r.ids.forEach((id, k) => slot.set(id, k / Math.max(1, r.ids.length - 1)));
    }
  }

  // Each row's gaps: wide enough for the label on a line between neighbours.
  const gaps = rows.map((r) => r.ids.map((id, k) => (k === 0 ? 0 : Math.max(GAP_X, labelBetween(r.ids[k - 1]!, id) + 64))));
  // Start every row centred on 0, then pull each block towards the middle of what it links to.
  const x = new Map<string, number>();
  rows.forEach((r, i) => {
    const total = r.ids.reduce((s, id, k) => s + width.get(id)! + gaps[i]![k]!, 0);
    let at = -total / 2;
    r.ids.forEach((id, k) => { at += gaps[i]![k]!; x.set(id, at); at += width.get(id)!; });
  });
  const centre = (id: string) => x.get(id)! + width.get(id)! / 2;
  /** The rest of a wrapped row: each block centred under a gap of the row above, the middle gaps first. */
  const underGaps = (r: Row) => {
    const above = rows[r.under!]!.ids;
    const mids = above.slice(1).map((id, j) => (x.get(above[j]!)! + width.get(above[j]!)! + x.get(id)!) / 2);
    const start = Math.floor((mids.length - r.ids.length) / 2);
    r.ids.forEach((id, k) => x.set(id, mids[start + k]! - width.get(id)! / 2));
  };
  for (let sweep = 0; sweep < 8; sweep++) {
    const order = sweep % 2 ? [...rows.keys()].reverse() : [...rows.keys()];
    for (const i of order) {
      const r = rows[i]!;
      if (r.under !== undefined) { underGaps(r); continue; }
      const want = r.ids.map((id) => {
        const others = near.get(id)!.filter((o) => rowOf.get(o) !== i);
        const mid = others.length ? others.reduce((s, o) => s + centre(o), 0) / others.length : centre(id);
        return mid - width.get(id)! / 2;
      });
      // A folded run moves as one: its blocks keep their spacing, and it goes where they want on average.
      const got = r.fixed ? (() => {
        const shift = want.reduce((s, w, k) => s + w - x.get(r.ids[k]!)!, 0) / want.length;
        return r.ids.map((id) => x.get(id)! + shift);
      })() : settle(want, r.ids.map((id) => width.get(id)!), gaps[i]!);
      r.ids.forEach((id, k) => x.set(id, got[k]!));
    }
  }

  for (const r of rows) if (r.under !== undefined) underGaps(r);
  const left = Math.min(...[...x.values()]);
  const out: Layout = {};
  rows.forEach((r, i) => {
    for (const id of r.ids) out[id] = { x: Math.round(x.get(id)! - left + MARGIN), y: MARGIN + i * (H + GAP_Y) };
  });
  return out;
}
