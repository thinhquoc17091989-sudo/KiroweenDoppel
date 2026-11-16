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

class El {
  attrs = new Map<string, string>();
  children: El[] = [];
  private text: string | null = null;
  readonly classList = { add: (n: string) => this.attrs.set('class', `${this.attrs.get('class') ?? ''} ${n}`.trim()) };
  constructor(readonly tagName: string) {}
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  getAttribute(k: string) { return this.attrs.has(k) ? this.attrs.get(k)! : null; }
  addEventListener() { /* nothing in these views is interactive */ }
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

describe('skip-rank.activity.puml — a branch that leaves the flow two ranks early', () => {
  const text = read('skip-rank.activity.puml');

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
    expect(tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').includes('dynEdge')).length).toBe(d.edges.length);
  });
});

describe('retry-loop.activity.puml — a back edge beside a rank-skipping one', () => {
  const text = read('retry-loop.activity.puml');

  it('drops the unsupported PlantUML lines without losing the declarations around them', () => {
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

describe('three-way-triage.activity.puml — three long guards out of one decision', () => {
  const text = read('three-way-triage.activity.puml');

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

describe('merge-and-rejoin.activity.puml — two branches onto one action', () => {
  const text = read('merge-and-rejoin.activity.puml');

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

describe('escalating-alarm.state.puml — a self-transition and a loop back', () => {
  const text = read('escalating-alarm.state.puml');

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
    expect(tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').includes('dynEdge')).length).toBe(d.transitions.length);
    for (const st of d.states) expect(texts(s)).toContain(st.name);
  });
});

describe('forecast-fetch.seq.puml — long captions over distant lifelines', () => {
  const text = read('forecast-fetch.seq.puml');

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

describe('retry-with-self-call.seq.puml — a self-message and a reply', () => {
  const text = read('retry-with-self-call.seq.puml');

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
    const loops = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').includes('dynEdge'));
    expect(loops).toHaveLength(2);
    // The row after a self-message starts below the loop that hangs off it.
    const ys = tags(s, 'line').filter((l) => !(l.getAttribute('class') ?? '').includes('lifeline')).map((l) => Number(l.getAttribute('y1')));
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeGreaterThan(ys[i - 1]!);
  });
});
