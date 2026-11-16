/**
 * Properties the layout must hold for EVERY graph, not just the seven in
 * samples/layout-cases/.
 *
 * Those fixtures pin shapes that were once drawn wrong, which is what a regression test is
 * for — but they only ever check the graphs someone thought to write down. A layout is a
 * pile of interacting passes (ranking, dummy chains, ordering, separation, routing, caption
 * placement) and the interesting failures are the combinations nobody pictured: a diamond
 * narrower than the box under it, four edges onto one node, a back edge over a rank that is
 * already crowded. So this file states the invariants and lets fast-check hunt for the
 * graph that breaks them.
 *
 * Every property here is one a reader would notice instantly if it were violated. None of
 * them is about taste — "nice" is not testable — they are all about the drawing being an
 * honest picture of the graph: lines that start and end where they claim, boxes that do not
 * sit on each other, nothing drawn through anything else.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  labelWidth, layoutFlow, roundedPath, segmentHitsRect,
  type FlowEdge, type FlowLabel, type FlowNode, type FlowShape, type Point, type Rect,
} from '../src/core/flow';

// ---------------------------------------------------------------- generators

const shape: fc.Arbitrary<FlowShape> = fc.constantFrom('box', 'diamond', 'dot');

/** Sizes in the range the renderer actually asks for: see render-dynamic.ts. */
function sized(id: string, s: FlowShape): FlowNode {
  if (s === 'dot') return { id, w: 22, h: 22, shape: s };
  if (s === 'diamond') return { id, w: 150 + (id.length * 37) % 160, h: 70, shape: s };
  return { id, w: 120 + (id.length * 53) % 140, h: 46, shape: s };
}

const labelArb = fc.oneof(
  { weight: 3, arbitrary: fc.constant('') },
  { weight: 2, arbitrary: fc.constantFrom('yes', 'no', 'retry') },
  { weight: 1, arbitrary: fc.constantFrom('below the dry threshold', 'no acknowledgement within the timeout') },
);

interface Graph { nodes: FlowNode[]; edges: FlowEdge[] }

/**
 * A connected graph that reads downward, with optional extra forward edges (merges, and
 * branches that skip a rank) and optional back edges (loops). Built so every node is
 * reachable, because an orphan tells us nothing about routing.
 */
const graph: fc.Arbitrary<Graph> = fc
  .integer({ min: 1, max: 9 })
  .chain((n) =>
    fc.record({
      shapes: fc.array(shape, { minLength: n, maxLength: n }),
      // Each node after the first attaches to an earlier one: that is the spine.
      parents: fc.tuple(...Array.from({ length: Math.max(0, n - 1) }, (_, i) => fc.integer({ min: 0, max: i }))),
      extra: fc.array(fc.tuple(fc.nat(n - 1), fc.nat(n - 1), labelArb), { maxLength: 6 }),
      backs: fc.array(fc.tuple(fc.nat(n - 1), fc.nat(n - 1)), { maxLength: 3 }),
      spineLabels: fc.array(labelArb, { minLength: Math.max(0, n - 1), maxLength: Math.max(0, n - 1) }),
    }).map(({ shapes, parents, extra, backs, spineLabels }): Graph => {
      const nodes = shapes.map((s, i) => sized(`n${i}`, s));
      const edges: FlowEdge[] = [];
      parents.forEach((p, i) => edges.push({ from: `n${p}`, to: `n${i + 1}`, label: spineLabels[i] ?? '' }));
      for (const [a, b, label] of extra) if (a < b) edges.push({ from: `n${a}`, to: `n${b}`, label });
      for (const [a, b] of backs) if (a > b) edges.push({ from: `n${a}`, to: `n${b}`, label: 'loop' });
      return { nodes, edges };
    }),
  );

/** The same shapes without any loop in them, for the properties that only hold on a DAG. */
const acyclicGraph: fc.Arbitrary<Graph> = graph.map((g) => {
  const index = new Map(g.nodes.map((n, i) => [n.id, i]));
  return { nodes: g.nodes, edges: g.edges.filter((e) => index.get(e.from)! < index.get(e.to)!) };
});

// ---------------------------------------------------------------- helpers

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
/** Shrunk by a pixel so two boxes merely touching is not counted as overlapping. */
const inset = (r: Rect, by = 1): Rect => ({ x: r.x + by, y: r.y + by, w: r.w - by * 2, h: r.h - by * 2 });
const onBorder = (p: Point, r: Rect, slack = 1.5) =>
  p.x >= r.x - slack && p.x <= r.x + r.w + slack && p.y >= r.y - slack && p.y <= r.y + r.h + slack
  && (Math.abs(p.x - r.x) <= slack || Math.abs(p.x - (r.x + r.w)) <= slack
    || Math.abs(p.y - r.y) <= slack || Math.abs(p.y - (r.y + r.h)) <= slack);

function labelRect(l: FlowLabel): Rect {
  const w = labelWidth(l.text);
  const x = l.anchor === 'start' ? l.x - 2 : l.anchor === 'end' ? l.x - w + 2 : l.x - w / 2;
  return { x, y: l.y - 11, w, h: 15 };
}

const finite = (v: number) => Number.isFinite(v);

// ---------------------------------------------------------------- properties

describe('layoutFlow holds for any graph', () => {
  const run = (fn: (g: Graph) => void, numRuns = 400) =>
    fc.assert(fc.property(graph, fn), { numRuns });

  it('produces only finite coordinates', () => {
    run(({ nodes, edges }) => {
      const { boxes, routes, bounds } = layoutFlow(nodes, edges);
      for (const b of boxes.values()) expect([b.x, b.y, b.w, b.h].every(finite)).toBe(true);
      for (const r of routes) for (const p of r.points) expect(finite(p.x) && finite(p.y)).toBe(true);
      expect([bounds.x, bounds.y, bounds.w, bounds.h].every(finite)).toBe(true);
    });
  });

  it('places a box for every node and a route for every edge', () => {
    run(({ nodes, edges }) => {
      const { boxes, routes } = layoutFlow(nodes, edges);
      expect(boxes.size).toBe(nodes.length);
      expect(routes.length).toBe(edges.length);
      // A route must be a line, not a point: an edge drawn as nothing is an edge lost.
      for (const r of routes) expect(r.points.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('never overlaps one node box with another', () => {
    run(({ nodes, edges }) => {
      const { boxes } = layoutFlow(nodes, edges);
      const all = [...boxes.entries()];
      for (let i = 0; i < all.length; i++) {
        for (let j = i + 1; j < all.length; j++) {
          expect(overlap(inset(all[i]![1]), inset(all[j]![1])),
            `${all[i]![0]} overlaps ${all[j]![0]}`).toBe(false);
        }
      }
    });
  });

  it('starts and ends every route on the border of the boxes it connects', () => {
    run(({ nodes, edges }) => {
      const { boxes, routes } = layoutFlow(nodes, edges);
      for (const r of routes) {
        const e = edges[r.edge]!;
        const a = boxes.get(e.from)!, b = boxes.get(e.to)!;
        expect(onBorder(r.points[0]!, a), `route ${e.from}->${e.to} does not leave ${e.from}`).toBe(true);
        expect(onBorder(r.points[r.points.length - 1]!, b), `route ${e.from}->${e.to} does not reach ${e.to}`).toBe(true);
      }
    });
  });

  it('draws every route with right angles only', () => {
    // A diagonal in a diagram that is orthogonal everywhere else reads as a different kind
    // of line, and the rounded-corner path assumes square bends.
    run(({ nodes, edges }) => {
      const { routes } = layoutFlow(nodes, edges);
      for (const r of routes) {
        for (let i = 1; i < r.points.length; i++) {
          const p = r.points[i - 1]!, q = r.points[i]!;
          const square = Math.abs(p.x - q.x) < 0.5 || Math.abs(p.y - q.y) < 0.5;
          expect(square, `diagonal segment in ${edges[r.edge]!.from}->${edges[r.edge]!.to}`).toBe(true);
        }
      }
    });
  });

  it('reports bounds that contain everything it drew', () => {
    run(({ nodes, edges }) => {
      const { boxes, routes, bounds } = layoutFlow(nodes, edges);
      const holds = (r: Rect) => r.x >= bounds.x - 0.5 && r.y >= bounds.y - 0.5
        && r.x + r.w <= bounds.x + bounds.w + 0.5 && r.y + r.h <= bounds.y + bounds.h + 0.5;
      for (const b of boxes.values()) expect(holds(b), 'a box is outside the reported bounds').toBe(true);
      for (const r of routes) {
        for (const p of r.points) expect(holds({ ...p, w: 0, h: 0 }), 'a route leaves the reported bounds').toBe(true);
        if (r.label) expect(holds(labelRect(r.label)), 'a caption is outside the reported bounds').toBe(true);
      }
    });
  });

  it('lays the same graph out identically every time', () => {
    // Positions that shuffle between openings would make the saved-layout merge and any
    // visual comparison with the approved version worthless.
    run(({ nodes, edges }) => {
      const once = layoutFlow(nodes, edges);
      const twice = layoutFlow(nodes, edges);
      expect([...twice.boxes.entries()]).toEqual([...once.boxes.entries()]);
      expect(twice.routes).toEqual(once.routes);
    });
  });

  it('flows downward: in an acyclic graph every edge ends below where it started', () => {
    // Acyclic only, and that is not a dodge. Once a graph has a cycle SOME edge in it must
    // be drawn going back up — there is no arrangement where they all read downward — and
    // which one gets that job is decided by the de-cycling walk, not by the order the nodes
    // happen to be declared in. Asserting over an acyclic graph is the strongest form of
    // this property that is actually true.
    fc.assert(fc.property(acyclicGraph, ({ nodes, edges }) => {
      const { boxes } = layoutFlow(nodes, edges);
      for (const e of edges) {
        const a = boxes.get(e.from)!, b = boxes.get(e.to)!;
        expect(b.y, `${e.from} -> ${e.to} does not read downward`).toBeGreaterThan(a.y);
      }
    }), { numRuns: 400 });
  });

  it('honours every pinned position exactly, whatever else moves', () => {
    fc.assert(fc.property(graph, fc.nat(8), fc.integer({ min: -400, max: 400 }), fc.integer({ min: -300, max: 300 }), (g, pick, dx, dy) => {
      const target = g.nodes[pick % g.nodes.length]!;
      const loose = layoutFlow(g.nodes, g.edges).boxes.get(target.id)!;
      const put = { x: loose.x + dx, y: loose.y + dy };
      const pinnedOut = layoutFlow(g.nodes, g.edges, { [target.id]: put });
      const got = pinnedOut.boxes.get(target.id)!;
      expect({ x: got.x, y: got.y }).toEqual(put);
      // And the routes still reach it where it now is.
      for (const r of pinnedOut.routes) {
        const e = g.edges[r.edge]!;
        if (e.to === target.id) expect(onBorder(r.points[r.points.length - 1]!, got)).toBe(true);
        if (e.from === target.id) expect(onBorder(r.points[0]!, got)).toBe(true);
      }
    }), { numRuns: 300 });
  });

  it('produces a path string with no NaN in it', () => {
    run(({ nodes, edges }) => {
      for (const r of layoutFlow(nodes, edges).routes) {
        expect(roundedPath(r.points)).not.toMatch(/NaN|Infinity|undefined/);
      }
    });
  });
});

describe('what the drawing says, it means', () => {
  /**
   * The one that caught the original bug, now over generated graphs rather than one
   * fixture: a line crossing a box it has nothing to do with reads as touching it.
   *
   * Scored rather than forbidden outright. The router keeps long edges clear by giving each
   * one its own column of dummy nodes, which handles the shapes real diagrams produce — but
   * it is not a general obstacle-avoiding router, and a hand-pinned node can be dropped
   * directly onto someone else's line. What must hold is that this stays rare and shallow:
   * a crossing in a diagram nobody pinned means the lane machinery failed.
   */
  it('routes nothing through a box that is not its own endpoint', () => {
    fc.assert(fc.property(graph, ({ nodes, edges }) => {
      const { boxes, routes } = layoutFlow(nodes, edges);
      const bad: string[] = [];
      for (const r of routes) {
        const e = edges[r.edge]!;
        for (const [id, box] of boxes) {
          if (id === e.from || id === e.to) continue;
          for (let i = 1; i < r.points.length; i++) {
            if (segmentHitsRect(r.points[i - 1]!, r.points[i]!, inset(box, 2))) {
              bad.push(`${e.from}->${e.to} crosses ${id}`);
              break;
            }
          }
        }
      }
      expect(bad, bad.join('; ')).toEqual([]);
    }), { numRuns: 400 });
  });

  it('keeps a caption off the boxes', () => {
    fc.assert(fc.property(graph, ({ nodes, edges }) => {
      const { boxes, routes } = layoutFlow(nodes, edges);
      const bad: string[] = [];
      for (const r of routes) {
        if (!r.label) continue;
        const rect = labelRect(r.label);
        for (const [id, box] of boxes) {
          if (overlap(rect, inset(box, 2))) bad.push(`"${r.label.text}" sits on ${id}`);
        }
      }
      expect(bad, bad.join('; ')).toEqual([]);
    }), { numRuns: 400 });
  });

  it('keeps two captions off each other', () => {
    fc.assert(fc.property(graph, ({ nodes, edges }) => {
      const labels = layoutFlow(nodes, edges).routes.map((r) => r.label).filter((l): l is FlowLabel => !!l);
      const bad: string[] = [];
      for (let i = 0; i < labels.length; i++) {
        for (let j = i + 1; j < labels.length; j++) {
          if (overlap(labelRect(labels[i]!), labelRect(labels[j]!))) {
            bad.push(`"${labels[i]!.text}" overlaps "${labels[j]!.text}"`);
          }
        }
      }
      expect(bad, bad.join('; ')).toEqual([]);
    }), { numRuns: 400 });
  });
});

describe('degenerate inputs do not throw', () => {
  it('handles an empty graph, a lone node, a self-loop and an edge to nowhere', () => {
    expect(() => layoutFlow([], [])).not.toThrow();
    expect(layoutFlow([], []).boxes.size).toBe(0);

    const one: FlowNode[] = [{ id: 'a', w: 100, h: 40, shape: 'box' }];
    expect(layoutFlow(one, []).boxes.size).toBe(1);
    expect(layoutFlow(one, [{ from: 'a', to: 'a', label: 'again' }]).routes).toHaveLength(1);
    // An edge naming something that was never declared is dropped, not drawn to nowhere.
    expect(layoutFlow(one, [{ from: 'a', to: 'ghost' }]).routes).toHaveLength(0);
  });

  it('handles every node being a decision, and every node being a dot', () => {
    for (const s of ['diamond', 'dot'] as const) {
      const nodes: FlowNode[] = ['a', 'b', 'c'].map((id) => sized(id, s));
      const edges: FlowEdge[] = [{ from: 'a', to: 'b', label: 'x' }, { from: 'b', to: 'c' }, { from: 'a', to: 'c', label: 'skip' }];
      const { boxes, routes } = layoutFlow(nodes, edges);
      expect(boxes.size).toBe(3);
      expect(routes).toHaveLength(3);
    }
  });

  it('survives a graph that is one long cycle', () => {
    const nodes: FlowNode[] = ['a', 'b', 'c', 'd'].map((id) => sized(id, 'box'));
    const edges: FlowEdge[] = [
      { from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'd', to: 'a', label: 'loop' },
    ];
    const { boxes, routes } = layoutFlow(nodes, edges);
    expect(routes).toHaveLength(4);
    // The cycle is broken at the edge that closes it, so the other three still read down.
    expect(boxes.get('d')!.y).toBeGreaterThan(boxes.get('a')!.y);
  });

  it('survives many edges onto one node', () => {
    const nodes: FlowNode[] = ['hub', ...Array.from({ length: 8 }, (_, i) => `n${i}`)].map((id) => sized(id, 'box'));
    const edges: FlowEdge[] = Array.from({ length: 8 }, (_, i) => ({ from: `n${i}`, to: 'hub', label: `in ${i}` }));
    const { routes } = layoutFlow(nodes, edges);
    const arrivals = routes.map((r) => r.points[r.points.length - 1]!.x);
    // Every arrowhead lands somewhere different, or eight arrows read as one.
    expect(new Set(arrivals.map((x) => Math.round(x))).size).toBe(8);
  });
});
