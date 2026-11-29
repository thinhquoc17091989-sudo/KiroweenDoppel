/**
 * The awkward cases under samples/layout-cases/ — see the README there for what each file
 * is for. Three things are asserted per file, in increasing order of what they catch:
 *
 *  1. it parses, and everything the dialect claims to support survives;
 *  2. it round-trips through the printer unchanged, so a file read and written back is not
 *     quietly rewritten;
 *  3. the renderer draws every node and every edge, and — the point of the whole exercise —
 *     no route passes through a box that is not one of its own two endpoints.
 *
 * (3) is the assertion that would have caught the original bug: a rank-skipping branch
 * drawn as a straight diagonal through the decision below it. Checking it geometrically
 * rather than by eye is the only way it stays fixed.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse as parseActivity, print as printActivity } from '../src/core/activity';
import { parse as parseState, print as printState } from '../src/core/state';
import { parse as parseSequence, print as printSequence } from '../src/core/sequence';
import { layoutFlow, segmentHitsRect, type FlowEdge, type FlowNode } from '../src/core/flow';
import { renderActivity, renderSequence, renderState } from '../src/ui/render-dynamic';
import { parse as parseArch } from '../src/core/mermaid';
import { arrangeAll, mergeLayout, nodeHeight, nodeWidth, type Layout } from '../src/core/layout';
import { buses, bundled } from '../src/core/bus';
import type { Model } from '../src/core/model';

/**
 * Crossings between the lines a reader actually sees, centre to centre, skipping any link a
 * bus has taken over. Centres rather than routed paths: a route that dodges a box still
 * reads as the same connection going the same way, and the count is about how tangled the
 * diagram looks, not about where each curve happens to bend.
 */
function crossingsOf(m: Model, layout: Layout, skip: Set<number>): number {
  const H = nodeHeight(m);
  const centre = (id: string) => {
    const p = layout[id];
    const e = m.elements.find((x) => x.id === id);
    return p && e ? { x: p.x + nodeWidth(e.name) / 2, y: p.y + H / 2 } : null;
  };
  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const lines = m.links
    .map((l, i) => ({ l, i }))
    .filter(({ l, i }) => l.from !== l.to && !skip.has(i))
    .map(({ l }) => ({ a: centre(l.from), b: centre(l.to), from: l.from, to: l.to }))
    .filter((l) => l.a && l.b);
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const p = lines[i]!, q = lines[j]!;
      if (p.from === q.from || p.from === q.to || p.to === q.from || p.to === q.to) continue;
      const d1 = side(p.a!.x, p.a!.y, p.b!.x, p.b!.y, q.a!.x, q.a!.y);
      const d2 = side(p.a!.x, p.a!.y, p.b!.x, p.b!.y, q.b!.x, q.b!.y);
      const d3 = side(q.a!.x, q.a!.y, q.b!.x, q.b!.y, p.a!.x, p.a!.y);
      const d4 = side(q.a!.x, q.a!.y, q.b!.x, q.b!.y, p.b!.x, p.b!.y);
      if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) n++;
    }
  }
  return n;
}

class El {
  attrs = new Map<string, string>();
  children: El[] = [];
  private text: string | null = null;
  private classes = () => (this.attrs.get('class') ?? '').split(' ').filter(Boolean);
  readonly classList = {
    add: (n: string) => this.attrs.set('class', [...this.classes().filter((c) => c !== n), n].join(' ')),
    remove: (n: string) => this.attrs.set('class', this.classes().filter((c) => c !== n).join(' ')),
    toggle: (n: string, on = !this.classes().includes(n)) => (on ? this.classList.add(n) : this.classList.remove(n), on),
    contains: (n: string) => this.classes().includes(n),
  };
  constructor(readonly tagName: string) {}
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  getAttribute(k: string) { return this.attrs.has(k) ? this.attrs.get(k)! : null; }
  addEventListener() { /* hover and click are tried in the page, not here */ }
  /** render-dynamic.ts reads this to tell a drawing it can move from one something else
   *  has cleared, so the stand-in has to keep it up to date the way a real node does. */
  parentNode: El | null = null;
  append(...kids: El[]) {
    for (const k of kids) { k.parentNode = this; this.children.push(k); }
  }
  replaceChildren(...kids: El[]) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...kids);
  }
  set textContent(v: string | null) { this.text = v === null ? null : String(v); }
  get textContent(): string { return this.text !== null ? this.text : this.children.map((c) => c.textContent).join(''); }
}

const svg = () => new El('svg') as unknown as SVGSVGElement;
const all = (n: El, out: El[] = []): El[] => { out.push(n); for (const c of n.children) all(c, out); return out; };
const tags = (s: SVGSVGElement, tag: string) => all(s as unknown as El).filter((n) => n.tagName === tag);
const texts = (s: SVGSVGElement) => tags(s, 'text').map((t) => t.textContent);
const read = (f: string) => readFileSync(`samples/layout-cases/${f}`, 'utf8');

beforeAll(() => {
  (globalThis as { document?: unknown }).document = { createElementNS: (_ns: string, tag: string) => new El(tag) };
});

/** Every route checked against every box that is not one of its own endpoints. */
function crossings(nodes: FlowNode[], edges: FlowEdge[]): string[] {
  const { boxes, routes } = layoutFlow(nodes, edges);
  const bad: string[] = [];
  for (const r of routes) {
    const e = edges[r.edge]!;
    for (const [id, box] of boxes) {
      if (id === e.from || id === e.to) continue;
      for (let i = 1; i < r.points.length; i++) {
        if (segmentHitsRect(r.points[i - 1]!, r.points[i]!, { x: box.x + 1, y: box.y + 1, w: box.w - 2, h: box.h - 2 })) {
          bad.push(`${e.from} -> ${e.to} crosses ${id}`);
          break;
        }
      }
    }
  }
  return bad;
}

const BOX = { w: 150, h: 46 } as const;
const DIAMOND = { w: 210, h: 70 } as const;

/** The same node list the activity renderer builds, so the geometry under test is the
 *  geometry that gets drawn. */
function activityFlow(text: string): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const d = parseActivity(text);
  const used = new Set<string>();
  for (const e of d.edges) { used.add(e.from); used.add(e.to); }
  const nodes: FlowNode[] = [
    ...(used.has('start') ? [{ id: 'start', w: 22, h: 22, shape: 'dot' as const }] : []),
    ...d.nodes.map((n) => n.kind === 'decision'
      ? { id: n.id, ...DIAMOND, shape: 'diamond' as const }
      : { id: n.id, ...BOX, shape: 'box' as const }),
    ...(used.has('end') ? [{ id: 'end', w: 22, h: 22, shape: 'dot' as const }] : []),
  ];
  return { nodes, edges: d.edges.map((e) => ({ from: e.from, to: e.to, label: e.label })) };
}

describe('skip-rank.activity.md — a branch that leaves the flow two ranks early', () => {
  const text = read('skip-rank.activity.md');

  it('parses, and the rank-skipping edge survives', () => {
    const d = parseActivity(text);
    expect(d.nodes.map((n) => n.id)).toEqual(['check-moisture', 'soil-dry', 'rain-decision', 'skip-and-log', 'run-pump']);
    expect(d.nodes.filter((n) => n.kind === 'decision').map((n) => n.id)).toEqual(['soil-dry', 'rain-decision']);
    expect(d.edges).toContainEqual({ from: 'soil-dry', to: 'end', label: 'no', proposed: false });
    expect(d.edges.find((e) => e.to === 'skip-and-log')).toMatchObject({ proposed: true, label: 'yes' });
    const once = printActivity(d);
    expect(printActivity(parseActivity(once))).toBe(once);
  });

  it('routes that edge around the decision it skips, not through it', () => {
    const { nodes, edges } = activityFlow(text);
    expect(crossings(nodes, edges)).toEqual([]);
  });

  it('gives the two guards out of one decision separate captions', () => {
    const { nodes, edges } = activityFlow(text);
    const { routes } = layoutFlow(nodes, edges);
    const guards = routes.filter((r) => edges[r.edge]!.from === 'rain-decision').map((r) => r.label!);
    expect(guards).toHaveLength(2);
    expect(Math.abs(guards[0]!.x - guards[1]!.x)).toBeGreaterThan(40);
  });

  it('draws every node and every edge', () => {
    const d = parseActivity(text);
    const s = svg();
    renderActivity(s, d);
    for (const n of d.nodes) expect(texts(s), `node "${n.name}" missing`).toContain(n.name);
    expect(tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').split(' ').includes('dynEdge')).length).toBe(d.edges.length);
  });
});

describe('retry-loop.activity.md — a back edge beside a rank-skipping one', () => {
  const text = read('retry-loop.activity.md');

  it('reads a back edge as a real edge, loop and all', () => {
    const d = parseActivity(text);
    expect(d.nodes.map((n) => n.id)).toEqual(['send-command', 'acknowledged', 'wait-backoff', 'attempts-left', 'raise-alarm']);
    expect(d.edges).toHaveLength(8);
    // The retry is a real edge even though it points back up the flow.
    expect(d.edges).toContainEqual({ from: 'wait-backoff', to: 'send-command', label: 'retry', proposed: false });
    const once = printActivity(d);
    expect(printActivity(parseActivity(once))).toBe(once);
  });

  it('bows the back edge outside the boxes it passes', () => {
    const { nodes, edges } = activityFlow(text);
    expect(crossings(nodes, edges)).toEqual([]);
  });
});

describe('three-way-triage.activity.md — three long guards out of one decision', () => {
  const text = read('three-way-triage.activity.md');

  it('derives the alias of an unquoted, unaliased declaration', () => {
    const d = parseActivity(text);
    expect(d.nodes.find((n) => n.id === 'do-nothing')).toMatchObject({ name: 'DoNothing', alias: 'DoNothing' });
    expect(d.nodes.find((n) => n.id === 'read-sensors')!.req).toEqual(['R1', 'R3']);
    const once = printActivity(d);
    expect(printActivity(parseActivity(once))).toBe(once);
  });

  it('keeps the three guards from overlapping each other', () => {
    const { nodes, edges } = activityFlow(text);
    const { routes } = layoutFlow(nodes, edges);
    const guards = routes.filter((r) => edges[r.edge]!.from === 'moisture-band').map((r) => r.label!);
    expect(guards).toHaveLength(3);
    const boxOf = (l: typeof guards[number]) => {
      const w = l.text.length * 6.4 + 10;
      const x = l.anchor === 'start' ? l.x : l.anchor === 'end' ? l.x - w : l.x - w / 2;
      return { x1: x, x2: x + w, y1: l.y - 11, y2: l.y + 4 };
    };
    for (let i = 0; i < guards.length; i++) {
      for (let j = i + 1; j < guards.length; j++) {
        const a = boxOf(guards[i]!), b = boxOf(guards[j]!);
        expect(a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1,
          `"${guards[i]!.text}" overlaps "${guards[j]!.text}"`).toBe(false);
      }
    }
  });

  it('routes nothing through a box', () => {
    const { nodes, edges } = activityFlow(text);
    expect(crossings(nodes, edges)).toEqual([]);
  });
});

describe('merge-and-rejoin.activity.md — two branches onto one action', () => {
  const text = read('merge-and-rejoin.activity.md');

  it('keeps a modified status and an out-of-order edge', () => {
    const d = parseActivity(text);
    expect(d.nodes.find((n) => n.id === 'flow-detected')).toMatchObject({ status: 'modified', kind: 'decision' });
    expect(d.edges).toContainEqual({ from: 'log-dry-run', to: 'close-valve', label: '', proposed: false });
    const once = printActivity(d);
    expect(printActivity(parseActivity(once))).toBe(once);
  });

  it('fans the two arrowheads across the top of the merge instead of stacking them', () => {
    const { nodes, edges } = activityFlow(text);
    const { routes } = layoutFlow(nodes, edges);
    const arriving = routes
      .filter((r) => edges[r.edge]!.to === 'close-valve')
      .map((r) => r.points[r.points.length - 1]!.x);
    expect(arriving).toHaveLength(2);
    expect(Math.abs(arriving[0]! - arriving[1]!)).toBeGreaterThan(20);
  });

  it('routes nothing through a box', () => {
    const { nodes, edges } = activityFlow(text);
    expect(crossings(nodes, edges)).toEqual([]);
  });
});

describe('escalating-alarm.state.md — a self-transition and a loop back', () => {
  const text = read('escalating-alarm.state.md');

  it('reads [*] as start on the left of an arrow and end on the right', () => {
    const d = parseState(text);
    expect(d.states.map((s) => s.id)).toEqual(['idle', 'watching', 'alarm-raised', 'acknowledged']);
    expect(d.transitions[0]).toMatchObject({ from: 'start', to: 'idle' });
    expect(d.transitions).toContainEqual({ from: 'watching', to: 'watching', label: 'sample again', proposed: false });
    expect(d.transitions.at(-1)).toMatchObject({ from: 'alarm-raised', to: 'end', label: 'shut down' });
    const once = printState(d);
    expect(printState(parseState(once))).toBe(once);
  });

  it('draws a transition for every line, self-transition included', () => {
    const d = parseState(text);
    const s = svg();
    renderState(s, d);
    expect(tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').split(' ').includes('dynEdge')).length).toBe(d.transitions.length);
    for (const st of d.states) expect(texts(s)).toContain(st.name);
  });
});

describe('forecast-fetch.seq.md — long captions over distant lifelines', () => {
  const text = read('forecast-fetch.seq.md');

  it('parses every arrow form', () => {
    const d = parseSequence(text);
    expect(d.participants).toHaveLength(5);
    expect(d.messages).toHaveLength(7);
    expect(d.messages.find((m) => m.id === 'fetch-forecast')).toMatchObject({ status: 'proposed' });
    expect(d.messages.find((m) => m.id === 'cache-miss')).toMatchObject({ status: 'approved', label: 'miss' });
    const once = printSequence(d);
    expect(printSequence(parseSequence(once))).toBe(once);
  });

  it('widens the column gap enough for the caption that crosses it', () => {
    const d = parseSequence(text);
    const s = svg();
    renderSequence(s, d);
    const lifelines = tags(s, 'line').filter((l) => (l.getAttribute('class') ?? '').includes('lifeline'));
    expect(lifelines).toHaveLength(d.participants.length);
    const xs = lifelines.map((l) => Number(l.getAttribute('x1')));
    const widest = Math.max(...d.messages.map((m) => m.label.length * 6.2 + 16));
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThan(90);
    // The caption that spans two columns has at least its own width of room across them.
    expect(xs.at(-1)! - xs[0]!).toBeGreaterThan(widest);
  });
});

describe('retry-with-self-call.seq.md — a self-message and a reply', () => {
  const text = read('retry-with-self-call.seq.md');

  it('keeps a self-message as a message, not a dropped line', () => {
    const d = parseSequence(text);
    expect(d.messages).toHaveLength(5);
    const self = d.messages.filter((m) => m.from === m.to);
    expect(self.map((m) => m.id)).toEqual(['self-check', 'retry-decision']);
    const once = printSequence(d);
    expect(printSequence(parseSequence(once))).toBe(once);
  });

  it('gives each self-message a loop path and room below it', () => {
    const d = parseSequence(text);
    const s = svg();
    renderSequence(s, d);
    const loops = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').split(' ').includes('dynEdge'));
    expect(loops).toHaveLength(2);
    // The row after a self-message starts below the loop that hangs off it.
    const ys = tags(s, 'line').filter((l) => !(l.getAttribute('class') ?? '').includes('lifeline')).map((l) => Number(l.getAttribute('y1')));
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeGreaterThan(ys[i - 1]!);
  });
});

describe('a dense diagram stays readable', () => {
  // 24 elements, 38 links, every kind, several links skipping a column and two pointing
  // back up the flow. This exists because the small samples hid a real problem: the
  // ordering phase was being discarded by the coordinate pass, and nothing noticed.
  const m = parseArch(readFileSync('samples/layout-cases/order-platform.md', 'utf8'));

  it('parses the whole thing, with every kind', () => {
    expect(m.elements).toHaveLength(24);
    expect(m.links).toHaveLength(38);
    expect(new Set(m.elements.map((e) => e.kind)).size, 'all six kinds are exercised').toBe(6);
    expect(m.elements.every((e) => e.desc), 'every block has a responsibility').toBe(true);
  });

  it('keeps crossings well under what an unordered layout produces', () => {
    // An unordered layout of this graph crosses 66 times. The budget is deliberately
    // loose: it guards against a regression of that size, not against a tidy-up.
    expect(crossingsOf(m, arrangeAll(m), new Set())).toBeLessThanOrEqual(30);
  });

  it('lays out the same way every time', () => {
    // Positions are persisted and shared, so a layout that shuffled between runs would
    // make a saved arrangement fight the automatic one.
    expect(arrangeAll(m)).toEqual(arrangeAll(m));
  });

  it('never moves an existing block when one is added', () => {
    const before = arrangeAll(m);
    const grown = {
      ...m,
      elements: [...m.elements, { id: 'newcomer', kind: 'component' as const, name: 'Newcomer', alias: 'Newcomer', req: [], desc: '', status: 'proposed' as const }],
      links: [...m.links, { from: m.elements[0]!.id, to: 'newcomer', label: '', proposed: true }],
    };
    const after = mergeLayout(grown, before);
    for (const e of m.elements) {
      expect(after[e.id], `${e.id} moved when a block was added`).toEqual(before[e.id]);
    }
    expect(after['newcomer'], 'the newcomer still gets a place').toBeDefined();
  });
});

/**
 * Subsystems, as the design declares them with a `subgraph`.
 *
 * A frame is drawn around the box its members occupy, so the layout has one obligation that
 * outranks tidiness: the frame must not cover anything that is not in the subsystem. A
 * frame that claims a stranger tells the reader something false about the architecture,
 * which is worse than a few extra crossings.
 */
describe('declared subsystems', () => {
  const H = nodeHeight({ elements: [{ desc: 'x' }] });

  const grouped = parseArch([
    '# grouped', '', '```mermaid', 'flowchart TD',
    '  Shell[/Shell/]',
    '  subgraph ordering[Order handling]',
    '    OrderApi[Order API]',
    '    OrderStore[(Order store)]',
    '  end',
    '  subgraph billing[Billing]',
    '    Invoice[Invoice service]',
    '    Ledger[(Ledger)]',
    '  end',
    '  Audit[Audit log]',
    '  Shell --> OrderApi',
    '  OrderApi --> OrderStore',
    '  OrderApi --> Invoice',
    '  Invoice --> Ledger',
    '  OrderStore --> Audit',
    '  Ledger --> Audit',
    '```', '',
    '| Element | Responsibility | Requirements | Status |',
    '|---|---|---|---|',
    '| OrderApi | Takes orders | R1 | proposed |',
    '| OrderStore | Keeps orders | R1 | proposed |',
    '| Invoice | Bills them | R2 | proposed |',
    '| Ledger | Keeps the money | R2 | proposed |',
    '| Shell | The app frame | R3 | proposed |',
    '| Audit | Records what happened | R4 | proposed |',
    '',
  ].join('\n'));

  /** The box a frame would be drawn in: over the members, as the renderer computes it. */
  const bandOf = (layout: Layout, m: typeof grouped, ids: string[]) => {
    const tops = ids.map((id) => layout[id]!.y);
    const lefts = ids.map((id) => layout[id]!.x);
    const rights = ids.map((id) => layout[id]!.x + nodeWidth(m.elements.find((e) => e.id === id)!.name));
    return { top: Math.min(...tops), bottom: Math.max(...tops) + H, left: Math.min(...lefts), right: Math.max(...rights) };
  };

  it('reads both subsystems out of the file', () => {
    expect(grouped.groups.map((g) => g.id)).toEqual(['ordering', 'billing']);
  });

  it('never covers a block the design left out of the subsystem', () => {
    const layout = arrangeAll(grouped);
    for (const g of grouped.groups) {
      const band = bandOf(layout, grouped, g.members);
      for (const e of grouped.elements) {
        if (g.members.includes(e.id)) continue;
        const p = layout[e.id]!;
        const inside = p.x + nodeWidth(e.name) > band.left && p.x < band.right
          && p.y + H > band.top && p.y < band.bottom;
        expect(inside, `${e.id} must not sit inside the ${g.id} frame`).toBe(false);
      }
    }
  });

  it('keeps the members of a subsystem together in every column they share', () => {
    const layout = arrangeAll(grouped);
    for (const g of grouped.groups) {
      const byColumn = new Map<number, Array<{ id: string; y: number }>>();
      for (const e of grouped.elements) {
        const p = layout[e.id]!;
        if (!byColumn.has(p.x)) byColumn.set(p.x, []);
        byColumn.get(p.x)!.push({ id: e.id, y: p.y });
      }
      for (const [, col] of byColumn) {
        col.sort((a, b) => a.y - b.y);
        const at = col.map((c, i) => (g.members.includes(c.id) ? i : -1)).filter((i) => i >= 0);
        if (at.length < 2) continue;
        expect(at[at.length - 1]! - at[0]!, `${g.id} is split in a column`).toBe(at.length - 1);
      }
    }
  });

  it('lays a grouped diagram out the same way every time', () => {
    expect(arrangeAll(grouped)).toEqual(arrangeAll(grouped));
  });
});

/**
 * Buses on the dense diagram.
 *
 * The point of merging a fan into a trunk is fewer lines for a reader to follow, so it is
 * worth measuring rather than asserting by eye. This pins both halves of the claim: that a
 * real diagram has enough fans to be worth it, and that the lines left over cross far less
 * than the full set did.
 */
describe('buses on a dense diagram', () => {
  const m = parseArch(readFileSync('samples/layout-cases/order-platform.md', 'utf8'));
  const layout = arrangeAll(m);

  it('finds the fans a reader would otherwise count line by line', () => {
    const list = buses(m, layout);
    expect(list.length).toBeGreaterThanOrEqual(3);
    // Over a third of the links on this diagram are part of some fan.
    expect(bundled(list).size).toBeGreaterThanOrEqual(12);
  });

  it('leaves far fewer plain lines to cross', () => {
    const before = crossingsOf(m, layout, new Set());
    const after = crossingsOf(m, layout, bundled(buses(m, layout)));
    // 25 crossings become 12. The budget guards the halving, not the exact number.
    expect(after).toBeLessThanOrEqual(before / 2);
  });

  it('changes nothing about the file it is showing', () => {
    const before = readFileSync('samples/layout-cases/order-platform.md', 'utf8');
    buses(m, layout);
    expect(readFileSync('samples/layout-cases/order-platform.md', 'utf8')).toBe(before);
    expect(m.links).toHaveLength(38);
  });
});

/**
 * The grouped twin of the dense diagram: the same 24 elements and 38 links, with the seven
 * subsystems the design has written down.
 *
 * This is the case the first attempt at frames failed on. Nudging strangers out of a frame
 * works on two groups and falls apart on seven, because subsystems that share columns need
 * disjoint rows and no local repair makes seven of them disjoint at once. Giving each band
 * its own rows makes the overlap impossible instead of fixing it afterwards, and this test
 * is what says so.
 */
describe('order-platform-grouped.md — seven subsystems over the same graph', () => {
  const m = parseArch(readFileSync('samples/layout-cases/order-platform-grouped.md', 'utf8'));
  const layout = arrangeAll(m);
  const H = nodeHeight(m);
  const widthOf = (id: string) => nodeWidth(m.elements.find((e) => e.id === id)!.name);

  it('is the same architecture as the flat version, only grouped', () => {
    const flat = parseArch(readFileSync('samples/layout-cases/order-platform.md', 'utf8'));
    expect(m.elements.map((e) => e.id).sort()).toEqual(flat.elements.map((e) => e.id).sort());
    expect(m.links).toHaveLength(flat.links.length);
    expect(m.groups).toHaveLength(7);
  });

  it('draws no frame over a block from another subsystem', () => {
    for (const g of m.groups) {
      const top = Math.min(...g.members.map((id) => layout[id]!.y));
      const bottom = Math.max(...g.members.map((id) => layout[id]!.y)) + H;
      const left = Math.min(...g.members.map((id) => layout[id]!.x));
      const right = Math.max(...g.members.map((id) => layout[id]!.x + widthOf(id)));
      for (const e of m.elements) {
        if (g.members.includes(e.id)) continue;
        const p = layout[e.id]!;
        const inside = p.x + nodeWidth(e.name) > left && p.x < right && p.y + H > top && p.y < bottom;
        expect(inside, `${e.id} must not sit inside the ${g.id} frame`).toBe(false);
      }
    }
  });

  it('never puts two blocks in the same place', () => {
    const seen = new Set<string>();
    for (const e of m.elements) {
      const p = layout[e.id]!;
      const at = `${p.x},${p.y}`;
      expect(seen.has(at), `${e.id} is stacked on another block`).toBe(false);
      seen.add(at);
    }
  });

  it('settles rather than oscillating between passes', () => {
    // The first version of the band clamp shifted a run up on one pass and down on the next,
    // which parked a block in the band below. A layout that has settled is one that comes
    // back identical, which is also what a shared, committed layout file depends on.
    expect(arrangeAll(m)).toEqual(layout);
  });

  it('still merges the fans into buses', () => {
    expect(bundled(buses(m, layout)).size).toBeGreaterThanOrEqual(12);
  });
});

/**
 * The block that landed inside another subsystem's frame.
 *
 * Found by running ten different applications through Kiro: two of them (meeting rooms and
 * telemedicine) drew an unframed block, an external system, on top of the frame of the
 * subsystem below it. The gap after the unframed band was the ordinary one, but the next
 * band's frame starts a padding and a caption above its first row.
 */
describe('an unframed band above a framed one', () => {
  const m = parseArch(readFileSync('samples/kiro-trials/telemed.md', 'utf8'));
  const H2 = nodeHeight(m);
  const layout = arrangeAll(m);

  it('never puts a block inside the frame of a subsystem it does not belong to', () => {
    const owner = new Map<string, string>();
    for (const g of m.groups) for (const id of g.members) owner.set(id, g.id);
    for (const g of m.groups) {
      const bs = g.members.map((id) => ({ x: layout[id]!.x, y: layout[id]!.y, w: nodeWidth(m.elements.find((e) => e.id === id)!.name) }));
      const f = { x: Math.min(...bs.map((b) => b.x)) - 18, y: Math.min(...bs.map((b) => b.y)) - 40, r: Math.max(...bs.map((b) => b.x + b.w)) + 18, b: Math.max(...bs.map((b) => b.y)) + H2 + 18 };
      for (const e of m.elements) {
        if (owner.get(e.id) === g.id) continue;
        const p = layout[e.id]!;
        const inside = p.x + nodeWidth(e.name) > f.x && p.x < f.r && p.y + H2 > f.y && p.y < f.b;
        expect(inside, `${e.name} sits inside the ${g.name} frame`).toBe(false);
      }
    }
  });
});
