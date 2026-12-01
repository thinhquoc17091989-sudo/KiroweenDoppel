/**
 * Positions for a Model. The diagram format has no coordinates, so they live in a sidecar
 * (architecture/layout.json), keyed by element id.
 *
 * Merge rule (design.md): an id that already has a position keeps it. Only ids
 * without one are placed, by a simple layered layout over the links. Nothing is
 * ever re-arranged behind the reviewer's back unless they press Arrange.
 */
import type { Model } from './model.ts';
import { rankByLongestPath, tightenSources } from './rank.ts';

export interface Pos { x: number; y: number }
export type Layout = Record<string, Pos>;

export const NODE_W = 170;
export const NODE_H = 56;
/** Extra height for the two description lines, when the diagram has any to show. */
export const NODE_H_DESC = 88;

/**
 * How tall every block in this diagram is.
 *
 * One height for the whole diagram rather than per element: a grid of equal boxes reads as
 * an architecture, while boxes of two different heights read as two kinds of thing, which
 * is a meaning the diagram does not intend. A diagram where nobody wrote a description
 * stays compact.
 */
export const nodeHeight = (m: { elements: ReadonlyArray<{ desc: string }> }): number =>
  m.elements.some((e) => e.desc) ? NODE_H_DESC : NODE_H;
const GAP_X = 110;
const GAP_Y = 36;
const MARGIN = 48;
/**
 * Vertical room between two subsystem bands: enough for both frames plus their captions,
 * so neither frame touches the other and each one's name has somewhere to sit.
 * The renderer's own padding and title height are the reason for the number.
 */
const BAND_GAP = 76;

export function nodeWidth(name: string): number {
  return Math.max(NODE_W, 24 + name.length * 8.2);
}

export const NOTE_GAP = 28;
export function noteWidth(lines: string[]): number {
  return Math.max(120, ...lines.map((s) => s.length * 6.2 + 16));
}

/** Extra horizontal room an element needs for a note drawn to its right. */
function rightNoteWidth(m: Model, id: string): number {
  const n = m.notes.find((x) => x.target === id && x.side === 'right');
  return n ? NOTE_GAP + noteWidth(n.lines) : 0;
}

/** Longest-path layering: an element sits one column right of everything that links into it. */
function layers(m: Model): Map<string, number> {
  const ids = m.elements.map((e) => e.id);
  // Tightening is applied to component diagrams only. A dynamic view has a real start node
  // and reads from it downwards, so pulling its entry point into the middle would be wrong.
  return tightenSources(rankByLongestPath(ids, m.links), ids, m.links);
}

/** Roughly how wide a link's label will be drawn, so a column gap can make room for it. */
function labelWidth(label: string): number {
  return label ? label.length * 6.6 + 12 : 0;
}

/**
 * Reorders the elements inside each column so that connected things line up and fewer
 * links cross. This is the ordering phase of the standard layered-graph method (Sugiyama):
 * sweep forward and back, and in each pass move every node to the average position of the
 * neighbours it is connected to in the adjacent column. A few sweeps settle it.
 *
 * Declaration order breaks every tie, so the same file always lays out identically — a
 * diagram that shuffled itself between openings would make the saved-position merge and
 * any visual diff worthless.
 */
/**
 * Counts how many pairs of links cross, using each element's column and its position
 * within that column as coordinates.
 *
 * Deliberately geometric rather than the textbook layer-by-layer count, because a link
 * that skips a column is invisible to the textbook version and is exactly the kind that
 * cuts across a diagram. Two links that share an endpoint are not counted: they meet at a
 * block, which reads as a join rather than a crossing.
 */
function countCrossings(columns: Map<number, string[]>, m: Model, depth: Map<string, number>): number {
  const at = new Map<string, { x: number; y: number }>();
  for (const [d, ids] of columns) ids.forEach((id, i) => at.set(id, { x: d, y: i }));

  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

  const segments = m.links
    .filter((l) => l.from !== l.to && at.has(l.from) && at.has(l.to))
    .map((l) => ({ a: at.get(l.from)!, b: at.get(l.to)!, from: l.from, to: l.to }));

  let total = 0;
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      const p = segments[i]!, q = segments[j]!;
      if (p.from === q.from || p.from === q.to || p.to === q.from || p.to === q.to) continue;
      const d1 = side(p.a.x, p.a.y, p.b.x, p.b.y, q.a.x, q.a.y);
      const d2 = side(p.a.x, p.a.y, p.b.x, p.b.y, q.b.x, q.b.y);
      const d3 = side(q.a.x, q.a.y, q.b.x, q.b.y, p.a.x, p.a.y);
      const d4 = side(q.a.x, q.a.y, q.b.x, q.b.y, p.b.x, p.b.y);
      if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) total++;
    }
  }
  void depth;
  return total;
}

const snapshot = (columns: Map<number, string[]>): Map<number, string[]> =>
  new Map([...columns].map(([d, ids]) => [d, [...ids]]));

const restore = (columns: Map<number, string[]>, saved: Map<number, string[]>) => {
  for (const [d, ids] of saved) columns.set(d, [...ids]);
};

/**
 * Swaps neighbouring blocks while that removes crossings.
 *
 * Barycentre ordering alone leaves a lot on the table — on a real imported design it took
 * 18 crossings to 16 — because averaging a block's neighbours is a guess at a good position
 * rather than a check of the result. This checks: a swap is kept only when the diagram
 * measurably improves, so it can never make one worse.
 */
function transpose(columns: Map<number, string[]>, m: Model, depth: Map<string, number>): void {
  let best = countCrossings(columns, m, depth);
  for (let pass = 0; pass < 8; pass++) {
    let improved = false;
    for (const d of [...columns.keys()].sort((a, b) => a - b)) {
      const here = columns.get(d)!;
      for (let i = 0; i + 1 < here.length; i++) {
        [here[i], here[i + 1]] = [here[i + 1]!, here[i]!];
        const after = countCrossings(columns, m, depth);
        if (after < best) {
          best = after;
          improved = true;
        } else {
          [here[i], here[i + 1]] = [here[i + 1]!, here[i]!]; // put it back
        }
      }
    }
    if (!improved) return; // nothing left to win
  }
}

/**
 * Which band each element belongs to: its declared subsystem, or the shared band of
 * everything the design left ungrouped.
 *
 * The empty string is that shared band. It is not a subsystem and gets no frame — it is
 * where a block sits when the design did not say it belonged anywhere, which is a real and
 * common answer.
 */
const UNGROUPED = '';

function bandOf(m: Model): Map<string, string> {
  const band = new Map<string, string>(m.elements.map((e) => [e.id, UNGROUPED] as const));
  for (const g of m.groups) for (const id of g.members) if (band.has(id)) band.set(id, g.id);
  return band;
}

/**
 * Puts the bands in a vertical order, so a subsystem occupies the same rows in every column
 * it reaches.
 *
 * Trying to fit frames around whatever order the crossing-reduction produced does not work:
 * two subsystems that share columns need disjoint rows, and no amount of local nudging makes
 * seven of them disjoint at once. Giving each band its own rows makes that impossible by
 * construction — bands cannot overlap, so a frame can never cover a block from another
 * subsystem — and the only thing left to decide is their order.
 *
 * That order is chosen the same way element order is: barycentre over the graph BETWEEN
 * bands, so subsystems that talk to each other end up near each other. Ties break on
 * declaration order, so the file still decides.
 */
function orderBands(m: Model, band: Map<string, string>): Map<string, number> {
  const keys = [...new Set([...band.values()])];
  // Declaration order, with the ungrouped band last: it is a remainder, not a subsystem.
  const declared = new Map(m.groups.map((g, i) => [g.id, i] as const));
  keys.sort((a, b) => (declared.get(a) ?? m.groups.length) - (declared.get(b) ?? m.groups.length));

  const neighbours = new Map<string, string[]>(keys.map((k) => [k, []] as const));
  for (const l of m.links) {
    const a = band.get(l.from), b = band.get(l.to);
    if (a === undefined || b === undefined || a === b) continue;
    neighbours.get(a)!.push(b);
    neighbours.get(b)!.push(a);
  }

  let order = [...keys];
  for (let pass = 0; pass < 4; pass++) {
    const at = new Map(order.map((k, i) => [k, i] as const));
    const key = new Map<string, number>();
    for (const k of order) {
      const near = neighbours.get(k)!.map((n) => at.get(n)!);
      key.set(k, near.length ? near.reduce((s, v) => s + v, 0) / near.length : at.get(k)!);
    }
    order = [...order].sort((a, b) => (key.get(a)! - key.get(b)!) || (at.get(a)! - at.get(b)!));
  }
  return new Map(order.map((k, i) => [k, i] as const));
}

/**
 * Pulls each band's members together inside every column they share, in band order.
 *
 * Contiguity alone is not enough — the bands also have to appear in the SAME order in every
 * column, or a frame drawn across two columns would have to dodge around another subsystem.
 * So this does not use a per-column average: it sorts by the one global band order, which is
 * what turns the diagram into subsystem rows crossed by flow columns.
 */
function groupify(columns: Map<number, string[]>, band: Map<string, string>, bandRank: Map<string, number>): void {
  // Sorting on the band alone, and nothing else: the sort is stable, so whatever order the
  // crossing-reduction chose inside a band is exactly what survives.
  const rank = (id: string) => bandRank.get(band.get(id) ?? UNGROUPED) ?? 0;
  for (const [d, ids] of columns) columns.set(d, [...ids].sort((a, b) => rank(a) - rank(b)));
}

/**
 * Reorders the elements inside each column so that connected things line up and fewer
 * links cross. This is the ordering phase of the standard layered-graph method (Sugiyama),
 * and it now has all three of its parts rather than only the first:
 *
 *   barycentre  put each block near the average position of its neighbours — a good guess
 *   transpose   swap neighbouring blocks while that measurably removes crossings — a check
 *   restarts    run the above from several starting orders and keep the best result
 *
 * The guess alone was worth little: on a real imported design it took 18 crossings to 16,
 * which is why a from-scratch engine beat us on the one thing a reader notices.
 *
 * Determinism matters as much as the result. Ties break by declaration order, a swap is
 * kept only on a strict improvement, and the restarts are a fixed list — so the same file
 * always lays out identically and a saved layout never fights the automatic one.
 */
function orderWithinColumns(columns: Map<number, string[]>, m: Model, declOrder: Map<string, number>, depth: Map<string, number>, bandRank?: Map<string, number>): void {
  const neighbours = new Map<string, string[]>();
  for (const e of m.elements) neighbours.set(e.id, []);
  for (const l of m.links) {
    if (l.from === l.to) continue;
    neighbours.get(l.from)?.push(l.to);
    neighbours.get(l.to)?.push(l.from);
  }

  const depths = [...columns.keys()].sort((a, b) => a - b);
  const indexOf = new Map<string, number>();
  const reindex = () => {
    for (const d of depths) columns.get(d)!.forEach((id, i) => indexOf.set(id, i));
  };

  /** One barycentre sweep in each direction, as before. */
  const barycentreSweeps = () => {
    reindex();
    for (let sweep = 0; sweep < 4; sweep++) {
      const order = sweep % 2 ? [...depths].reverse() : depths;
      const towards = sweep % 2 ? 1 : -1;
      for (const d of order) {
        const adjacent = columns.get(d + towards);
        if (!adjacent) continue;
        const here = columns.get(d)!;
        const key = new Map<string, number>();
        for (const id of here) {
          const positions = (neighbours.get(id) ?? [])
            .filter((n) => adjacent.includes(n))
            .map((n) => indexOf.get(n) ?? 0);
          // No neighbour in that direction: keep where it is rather than drifting to the top.
          key.set(id, positions.length
            ? positions.reduce((a, b) => a + b, 0) / positions.length
            : (indexOf.get(id) ?? 0));
        }
        here.sort((a, b) => (key.get(a)! - key.get(b)!) || (declOrder.get(a)! - declOrder.get(b)!));
        reindex();
      }
    }
  };

  // A few fixed starting orders. Barycentre is a local method, so where it begins decides
  // which arrangement it settles into; trying the obvious handful costs nothing at these
  // sizes and regularly finds a better one than declaration order alone.
  const byDeclaration = (ids: string[]) => [...ids].sort((a, b) => declOrder.get(a)! - declOrder.get(b)!);
  const byDegree = (ids: string[]) => [...ids].sort((a, b) =>
    ((neighbours.get(b)?.length ?? 0) - (neighbours.get(a)?.length ?? 0)) || (declOrder.get(a)! - declOrder.get(b)!));
  const starts: Array<(ids: string[]) => string[]> = [
    byDeclaration,
    (ids) => byDeclaration(ids).reverse(),
    byDegree,
  ];

  let best = snapshot(columns);
  let bestCount = Number.POSITIVE_INFINITY;

  const band = bandRank ? bandOf(m) : null;
  const toBands = () => {
    if (band && bandRank) groupify(columns, band, bandRank);
  };

  for (const start of starts) {
    for (const d of depths) columns.set(d, start(columns.get(d)!));
    toBands();
    barycentreSweeps();
    toBands();
    transpose(columns, m, depth);
    // Transpose optimises crossings alone and will happily split a subsystem to win one, so
    // the band order is restored before the arrangement is scored.
    toBands();

    const count = countCrossings(columns, m, depth);
    if (count < bestCount) {
      bestCount = count;
      best = snapshot(columns);
    }
  }

  restore(columns, best);
}

/** Fresh positions for every element, ignoring the current layout. */
function place(m: Model, resortByPull: boolean): Layout {
  const H = nodeHeight(m);
  const depth = layers(m);
  const columns = new Map<number, string[]>();
  for (const e of m.elements) {
    const d = depth.get(e.id) ?? 0;
    if (!columns.has(d)) columns.set(d, []);
    columns.get(d)!.push(e.id);
  }

  const declOrder = new Map(m.elements.map((e, i) => [e.id, i] as const));
  // Bands only exist when the design declared subsystems. Without them this is the plain
  // layered layout it has always been, which is why an ungrouped file is unaffected.
  const band = m.groups.length ? bandOf(m) : null;
  const bandRank = band ? orderBands(m, band) : undefined;
  orderWithinColumns(columns, m, declOrder, depth, bandRank);

  const out: Layout = {};
  const nameOf = (id: string) => m.elements.find((e) => e.id === id)?.name ?? '';
  const depths = [...columns.keys()].sort((a, b) => a - b);

  // --- y: start each column stacked and centred, then pull nodes towards the things they
  // connect to on the left, resolving any overlap that creates. Pulling first and
  // separating afterwards is what makes a chain of linked elements come out level.
  const y = new Map<string, number>();

  // Each band gets its own slice of rows, tall enough for the column in which it has the
  // most members. Those slices do not overlap, which is the whole point: a frame drawn round
  // one band can never reach into another, whatever the pull step does afterwards.
  const bandTop = new Map<string, number>();
  const bandBottom = new Map<string, number>();
  if (band && bandRank) {
    const rows = new Map<string, number>();
    for (const key of bandRank.keys()) rows.set(key, 0);
    for (const ids of columns.values()) {
      const here = new Map<string, number>();
      for (const id of ids) {
        const k = band.get(id) ?? UNGROUPED;
        here.set(k, (here.get(k) ?? 0) + 1);
      }
      for (const [k, n] of here) rows.set(k, Math.max(rows.get(k) ?? 0, n));
    }
    let top = MARGIN;
    for (const key of [...bandRank.keys()].sort((a, b) => bandRank.get(a)! - bandRank.get(b)!)) {
      const h = Math.max(1, rows.get(key) ?? 1) * (H + GAP_Y) - GAP_Y;
      bandTop.set(key, top);
      bandBottom.set(key, top + h);
      // Every band needs the full gap, the ungrouped remainder included. It has no frame of its
      // own, but the frame of the band BELOW it starts a padding and a caption earlier than that
      // band's first row, so the ordinary gap left an unframed block inside the next frame.
      // Found on two of ten real Kiro designs.
      top += h + BAND_GAP;
    }
  }

  const maxRows = Math.max(1, ...[...columns.values()].map((c) => c.length));
  const totalH = maxRows * (H + GAP_Y) - GAP_Y;
  for (const d of depths) {
    const ids = columns.get(d)!;
    if (band) {
      // Within a band, stack from its top: an element sits in its subsystem's rows.
      const seen = new Map<string, number>();
      for (const id of ids) {
        const k = band.get(id) ?? UNGROUPED;
        const n = seen.get(k) ?? 0;
        seen.set(k, n + 1);
        y.set(id, bandTop.get(k)! + n * (H + GAP_Y));
      }
      continue;
    }
    const colH = ids.length * (H + GAP_Y) - GAP_Y;
    const y0 = MARGIN + (totalH - colH) / 2;
    ids.forEach((id, i) => y.set(id, y0 + i * (H + GAP_Y)));
  }

  const incoming = new Map<string, string[]>();
  for (const e of m.elements) incoming.set(e.id, []);
  for (const l of m.links) if (l.from !== l.to) incoming.get(l.to)?.push(l.from);

  /** Push a column apart in order until nothing overlaps, then recentre it so the whole
   *  column does not creep downwards every pass. */
  const separate = (ids: string[]) => {
    for (let i = 1; i < ids.length; i++) {
      const prev = y.get(ids[i - 1]!)!;
      const want = prev + H + GAP_Y;
      if (y.get(ids[i]!)! < want) y.set(ids[i]!, want);
    }
    const first = y.get(ids[0]!)!;
    if (first < MARGIN) {
      const shift = MARGIN - first;
      for (const id of ids) y.set(id, y.get(id)! + shift);
    }
  };

  for (let pass = 0; pass < 2; pass++) {
    for (const d of depths.slice(1)) {
      const ids = columns.get(d)!;
      for (const id of ids) {
        const parents = (incoming.get(id) ?? []).filter((p) => y.has(p));
        if (parents.length) {
          y.set(id, parents.reduce((s, p) => s + y.get(p)!, 0) / parents.length);
        }
      }
      // Re-sorting here rebuilds the sequence the ordering phase chose, using the pull
      // towards each block's parents. That is destructive on some diagrams and better on
      // others, so it is not a decision to make in the abstract: arrangeAll runs both and
      // keeps whichever actually draws fewer crossings.
      if (resortByPull) {
        ids.sort((a, b) => (y.get(a)! - y.get(b)!) || (declOrder.get(a)! - declOrder.get(b)!));
        // Sorting by pull can reshuffle the bands, so the band order is restored each time.
        if (band && bandRank) groupify(columns, band, bandRank);
      }
      if (band) {
        // Alignment is allowed, leaving the band is not: a block pulled past its subsystem's
        // rows would be drawn outside the frame that is supposed to contain it.
        for (const [k, top] of bandTop) {
          const here = columns.get(d)!.filter((id) => (band.get(id) ?? UNGROUPED) === k);
          if (!here.length) continue;
          separate(here);
          // Separating only ever pushes down, so a run can end up spread wider than the band
          // and no single shift would fit it back in — the first attempt at this oscillated
          // between passes, parking a block in the band below. Squeezing from the bottom and
          // then from the top instead cannot oscillate: each pass only tightens, and the band
          // is tall enough for the column that holds the most of its members.
          let ceiling = bandBottom.get(k)! - H;
          for (let i = here.length - 1; i >= 0; i--) {
            if (y.get(here[i]!)! > ceiling) y.set(here[i]!, ceiling);
            ceiling -= H + GAP_Y;
          }
          let floor = top;
          for (const id of here) {
            if (y.get(id)! < floor) y.set(id, floor);
            floor = y.get(id)! + H + GAP_Y;
          }
        }
        continue;
      }
      separate(columns.get(d)!);
    }
  }

  // --- x: a column is as wide as its widest element plus any note drawn to its right, and
  // each gap is widened for the widest link label that has to sit in it, so labels are not
  // painted over the boxes either side.
  let x = MARGIN;
  for (let i = 0; i < depths.length; i++) {
    const d = depths[i]!;
    const ids = columns.get(d)!;
    for (const id of ids) out[id] = { x: Math.round(x), y: Math.round(y.get(id)!) };

    const colW = Math.max(...ids.map((id) => nodeWidth(nameOf(id)) + rightNoteWidth(m, id)));
    const crossingLabels = m.links
      .filter((l) => (depth.get(l.from) ?? 0) === d && (depth.get(l.to) ?? 0) === d + 1)
      .map((l) => labelWidth(l.label));
    const gap = Math.max(GAP_X, crossingLabels.length ? Math.max(...crossingLabels) + 24 : 0);
    x += colW + gap;
  }
  return out;
}

/** Crossings in a finished layout, measured on the lines a reader actually sees. */
function crossingsOfLayout(m: Model, layout: Layout): number {
  const H = nodeHeight(m);
  const centre = (id: string) => {
    const p = layout[id];
    const e = m.elements.find((x) => x.id === id);
    return p && e ? { x: p.x + nodeWidth(e.name) / 2, y: p.y + H / 2 } : null;
  };
  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

  const lines = m.links
    .filter((l) => l.from !== l.to)
    .map((l) => ({ a: centre(l.from), b: centre(l.to), from: l.from, to: l.to }))
    .filter((l): l is { a: Pos; b: Pos; from: string; to: string } => !!l.a && !!l.b);

  let total = 0;
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const p = lines[i]!, q = lines[j]!;
      if (p.from === q.from || p.from === q.to || p.to === q.from || p.to === q.to) continue;
      const d1 = side(p.a.x, p.a.y, p.b.x, p.b.y, q.a.x, q.a.y);
      const d2 = side(p.a.x, p.a.y, p.b.x, p.b.y, q.b.x, q.b.y);
      const d3 = side(q.a.x, q.a.y, q.b.x, q.b.y, p.a.x, p.a.y);
      const d4 = side(q.a.x, q.a.y, q.b.x, q.b.y, p.b.x, p.b.y);
      if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) total++;
    }
  }
  return total;
}

/**
 * Fresh positions for every element, ignoring the current layout.
 *
 * Two arrangements are computed and the one that draws fewer crossings wins. The second
 * lets the coordinate pass rebuild each column's order from the pull towards its parents,
 * which contradicts the ordering phase on purpose: measured on real diagrams it is much
 * better on some and much worse on others (10 against 31 on one, 25 against 31 on
 * another), and neither rule wins often enough to be the only one. Counting is cheap at
 * these sizes and settles it per diagram instead of by argument.
 *
 * A tie keeps the ordering-respecting layout, so the cheaper, more predictable arrangement
 * is the default.
 */
export function arrangeAll(m: Model): Layout {
  const respected = place(m, false);
  const rebuilt = place(m, true);
  return crossingsOfLayout(m, rebuilt) < crossingsOfLayout(m, respected) ? rebuilt : respected;
}

/**
 * Which way a diagram reads: left to right, or top down.
 *
 * Kiro's diagrams are long rather than wide — a subsystem is typically four or five steps
 * deep with two or three things at each step — and drawn left to right that is a thin strip,
 * which a pane wider than it is tall can only fit by shrinking every word on it. The same
 * diagram turned on its side fills the pane. So the direction is chosen per diagram, not
 * fixed (see fit.ts).
 */
export type Flow = 'LR' | 'TD';

/**
 * Reads the direction back off a finished layout, so a layout someone saved keeps reading
 * the way it was arranged without the direction having to be stored beside it.
 *
 * It counts which way the links point rather than how far they reach. Along the flow nearly
 * every link points the same way (right, or down); across it they point either way and
 * cancel out. Distance would mislead: a wide row in a top-down layout has links that travel
 * further sideways than down.
 */
export function flowOf(m: Model, layout: Layout): Flow {
  let right = 0, down = 0;
  for (const l of m.links) {
    const a = layout[l.from], b = layout[l.to];
    if (!a || !b || l.from === l.to) continue;
    right += Math.sign(b.x - a.x);
    down += Math.sign(b.y - a.y);
  }
  return Math.abs(down) > Math.abs(right) ? 'TD' : 'LR';
}

/** Room between two rows of a top-down diagram: enough for a link label to sit in. */
const ROW_GAP = 70;
/** Room between two blocks side by side in one row. */
const COL_GAP = 34;

/**
 * The same arrangement, turned to read top down.
 *
 * Built from the left-to-right layout rather than computed afresh, so both directions share
 * one ordering — the crossing reduction, the band order, the restarts — and differ only in
 * which axis the steps run along. Each column becomes a row, in the same order.
 *
 * Without subsystems a row is packed and centred, which is what makes the result compact.
 * With them, packing would slide one subsystem's blocks under another's frame, so the
 * vertical positions are carried across to horizontal ones in proportion instead: every
 * band keeps its own slice, now a lane, and frames cannot overlap for the same reason they
 * cannot in the left-to-right layout.
 */
export function topDown(m: Model, lr: Layout = arrangeAll(m)): Layout {
  const H = nodeHeight(m);
  const width = new Map(m.elements.map((e) => [e.id, nodeWidth(e.name)] as const));
  const ids = m.elements.map((e) => e.id).filter((id) => lr[id]);
  const columns = [...new Set(ids.map((id) => lr[id]!.x))].sort((a, b) => a - b);
  const rows = columns.map((x) => ids.filter((id) => lr[id]!.x === x).sort((a, b) => lr[a]!.y - lr[b]!.y));
  const out: Layout = {};

  if (m.groups.length) {
    const slot = Math.max(...ids.map((id) => width.get(id)!)) + COL_GAP;
    const unit = H + GAP_Y;
    rows.forEach((row, i) => {
      for (const id of row) {
        out[id] = { x: Math.round(MARGIN + ((lr[id]!.y - MARGIN) / unit) * slot), y: MARGIN + i * (H + ROW_GAP) };
      }
    });
  } else {
    const rowWidth = (row: string[]) => row.reduce((s, id) => s + width.get(id)!, 0) + COL_GAP * (row.length - 1);
    const widest = Math.max(0, ...rows.map(rowWidth));
    rows.forEach((row, i) => {
      let x = MARGIN + (widest - rowWidth(row)) / 2;
      for (const id of row) {
        out[id] = { x: Math.round(x), y: MARGIN + i * (H + ROW_GAP) };
        x += width.get(id)! + COL_GAP;
      }
    });
  }
  // Notes are positioned relative to their element unless dragged, so none are carried over.
  return out;
}

/** Keep known positions; place only newcomers, beside their nearest linked element or at the bottom. */
export function mergeLayout(m: Model, current: Layout): Layout {
  const H = nodeHeight(m);
  const out: Layout = {};
  for (const e of m.elements) if (current[e.id]) out[e.id] = current[e.id]!;
  const missing = m.elements.filter((e) => !out[e.id]);
  if (!missing.length) return out;
  if (!Object.keys(out).length) return arrangeAll(m);
  const flow = flowOf(m, out);
  const td = flow === 'TD';
  const widthOf = new Map(m.elements.map((e) => [e.id, nodeWidth(e.name)] as const));
  const groupOf = new Map(m.groups.flatMap((g) => g.members.map((id) => [id, g.id] as const)));

  // Every block already placed, at its real width: a wide block, or one an engine put off the
  // grid, is a block the newcomer must clear, not a 170-wide slot it may half cover.
  const taken = Object.entries(out).map(([id, p]) => ({ x: p.x, y: p.y, w: widthOf.get(id) ?? NODE_W, h: H }));
  const free = (x: number, y: number, w: number) => x >= 0 && y >= 0
    && !taken.some((r) => x < r.x + r.w + PLACE_CLEAR && x + w + PLACE_CLEAR > r.x && y < r.y + r.h + PLACE_CLEAR && y + H + PLACE_CLEAR > r.y);

  let bottom = Math.max(...taken.map((r) => r.y + r.h)) + GAP_Y;
  for (const e of missing) {
    const w = widthOf.get(e.id) ?? NODE_W;
    // What it links to, its own subsystem's first; and whether the arrow comes in or goes out,
    // since a block that feeds another belongs before it, not after.
    const links = m.links.filter((l) => (l.from === e.id && out[l.to]) || (l.to === e.id && out[l.from]));
    links.sort((x, y) => Number(groupOf.get(other(y, e.id)) === groupOf.get(e.id)) - Number(groupOf.get(other(x, e.id)) === groupOf.get(e.id)));
    const link = links[0];
    let spot: Pos | undefined;
    if (link) {
      const nId = other(link, e.id);
      const n = out[nId]!, nw = widthOf.get(nId) ?? NODE_W;
      const after = link.to === e.id;
      // The nearest free place to the neighbour: one step along the flow from it, on the side
      // the arrow points to, or else a step across or a step further along, each counting the
      // same; the other side of the neighbour only when its own side is full.
      let best = Infinity;
      for (const dir of after ? [1, -1] : [-1, 1]) {
        for (let depth = 1; depth <= 4; depth++) {
          const along = td ? n.y + dir * depth * (H + ROW_GAP) : (dir > 0 ? n.x + nw + GAP_X + (depth - 1) * (NODE_W + GAP_X) : n.x - depth * (w + GAP_X));
          for (let off = -4; off <= 4; off++) {
            const cost = Math.abs(off) + (depth - 1) + (dir === (after ? 1 : -1) ? 0 : 2.5) + (off < 0 ? 0.1 : 0);
            if (cost >= best) continue;
            const x = td ? n.x + off * (Math.max(w, nw) + COL_GAP) : along;
            const y = td ? along : n.y + off * (H + GAP_Y);
            if (free(x, y, w)) { spot = { x, y }; best = cost; }
          }
        }
      }
    }
    if (!spot) {
      // Nothing it links to, or no room near it: a row of its own below everything.
      spot = { x: MARGIN, y: bottom };
      bottom += H + GAP_Y;
    }
    out[e.id] = spot;
    taken.push({ ...spot, w, h: H });
  }
  return out;
}

/** Room left round a block placed among blocks someone arranged, so it never touches one. */
const PLACE_CLEAR = 28;
const other = (l: { from: string; to: string }, id: string): string => (l.from === id ? l.to : l.from);

/**
 * Whether a diagram changed so much that an arrangement saved for it no longer fits it.
 *
 * A saved arrangement is the reviewer's, and survives Kiro adding or dropping a block or two:
 * the new block goes beside what it links to and the rest stays where they put it. But when Kiro
 * reworks the design, the saved positions belong to a diagram that no longer exists, and keeping
 * them drew the new one as a tangle beside an offer to lay it out again. So past a small change
 * (2 blocks, or a fifth of them on a big diagram; a quarter of the links, when the earlier
 * version is known) the diagram is laid out afresh. Earlier versions stay in the history.
 */
export function changedALot(ids: readonly string[], saved: Layout, links?: { before: readonly string[]; after: readonly string[] }): boolean {
  // Notes ("note:…") and pinned pills ("@pin:…") are kept with their blocks, not counted.
  const had = Object.keys(saved).filter((k) => !k.includes(':'));
  const now = new Set(ids), was = new Set(had);
  const blocks = ids.filter((id) => !was.has(id)).length + had.filter((k) => !now.has(k)).length;
  // One, two or three blocks added or taken away keep the arrangement: the rest stay where they were, so
  // the version before and this one are compared by eye (the Séance Room's platform, one box added,
  // was laid out afresh and the version before drawn on its places, all bends).
  if (blocks > Math.max(3, Math.round(ids.length * 0.2))) return true;
  if (!links) return false;
  const a = new Set(links.before), b = new Set(links.after);
  // Links only added, none taken away: the blocks still sit where they belong, and the new lines
  // are routed between them. Asked for one block's inner diagram, Kiro added the overview's return
  // arrows (what each subsystem hands back), and the overview the reviewer had arranged was laid
  // out afresh, for a change made inside one block.
  if (links.before.every((l) => b.has(l))) return false;
  // Only links taken away count: a new one is routed between blocks that stay where they are.
  const taken = links.before.filter((l) => !b.has(l)).length;
  return taken > Math.max(3, Math.round(links.before.length * 0.25));
}
