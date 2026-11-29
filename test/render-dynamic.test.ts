/**
 * The three dynamic dialects actually draw something.
 *
 * These views are generated from code and were, until now, pushed through the component
 * renderer — which found no components, drew an empty canvas, and reported "0 elements"
 * for a file with twenty lines in it. So the thing worth asserting is the opposite of
 * subtle: that a real diagram produces real shapes, and that every node and edge in the
 * source reaches the drawing.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse as parseState } from '../src/core/state';
import { parse as parseSequence } from '../src/core/sequence';
import { parse as parseActivity } from '../src/core/activity';
import { endsFor, nameLines, renderActivity, renderDynamic, renderSequence, renderState } from '../src/ui/render-dynamic';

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
const nodes = (s: SVGSVGElement) => all(s as unknown as El);
const tags = (s: SVGSVGElement, tag: string) => nodes(s).filter((n) => n.tagName === tag);
const texts = (s: SVGSVGElement) => tags(s, 'text').map((t) => t.textContent);

const sample = (f: string) => readFileSync(`test/fixtures/plant-watering/${f}`, 'utf8');

beforeAll(() => {
  (globalThis as { document?: unknown }).document = { createElementNS: (_ns: string, tag: string) => new El(tag) };
});

describe('state machines', () => {
  it('draws every state, with its transitions and labels', () => {
    const d = parseState(sample('watering-controller.state.md'));
    const s = svg();
    renderState(s, d);

    expect(d.states.length, 'fixture should have states').toBeGreaterThan(0);
    for (const st of d.states) expect(texts(s), `state "${st.name}" missing`).toContain(st.name);
    // one path or line per transition, plus the arrow marker's own path
    expect(tags(s, 'path').length + tags(s, 'line').length).toBeGreaterThanOrEqual(d.transitions.length);
    for (const t of d.transitions) if (t.label) expect(texts(s)).toContain(t.label);
    expect(s.getAttribute('viewBox'), 'viewBox must fit the content').toBeTruthy();
  });

  it('draws the start pseudostate as a circle, and only when it is used', () => {
    const withStart = parseState(['```mermaid', 'stateDiagram-v2', '  state "A" as A', '  [*] --> A', '```'].join('\n'));
    const s1 = svg();
    renderState(s1, withStart);
    expect(tags(s1, 'circle').length).toBeGreaterThan(0);

    const noStart = parseState(['```mermaid', 'stateDiagram-v2', '  state "A" as A', '  state "B" as B', '  A --> B', '```'].join('\n'));
    const s2 = svg();
    renderState(s2, noStart);
    expect(tags(s2, 'circle').length, 'no pseudostate should be invented').toBe(0);
  });
});

describe('sequences', () => {
  it('gives every participant a head and a lifeline, and every message an arrow', () => {
    const d = parseSequence(sample('skip-watering-on-rain.seq.md'));
    const s = svg();
    renderSequence(s, d);

    expect(d.participants.length).toBeGreaterThan(0);
    for (const p of d.participants) expect(texts(s), `participant "${p.name}" missing`).toContain(p.name);
    const lifelines = tags(s, 'line').filter((l) => (l.getAttribute('class') ?? '').includes('lifeline'));
    expect(lifelines.length, 'one lifeline per participant').toBe(d.participants.length);
    for (const m of d.messages) if (m.label) expect(texts(s)).toContain(m.label);
  });

  it('draws a self-message as a loop rather than a zero-length arrow', () => {
    const d = parseSequence(['```mermaid', 'sequenceDiagram', '  participant A as A', '  A ->> A: retry', '```'].join('\n'));
    const s = svg();
    renderSequence(s, d);
    const loop = tags(s, 'path').find((p) => (p.getAttribute('class') ?? '').split(' ').includes('dynEdge'));
    expect(loop, 'a self-message needs a path, not a line').toBeTruthy();
    expect(texts(s)).toContain('retry');
  });
});

describe('activities', () => {
  it('draws actions as boxes and decisions as diamonds', () => {
    const d = parseActivity(sample('skip-watering-decision.activity.md'));
    const s = svg();
    renderActivity(s, d);

    for (const n of d.nodes) expect(texts(s), `node "${n.name}" missing`).toContain(n.name);
    const decisions = d.nodes.filter((n) => n.kind === 'decision');
    const diamonds = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').includes('decision'));
    expect(diamonds.length, 'one diamond per decision').toBe(decisions.length);
    const actions = d.nodes.filter((n) => n.kind === 'action');
    expect(tags(s, 'rect').length, 'one box per action').toBeGreaterThanOrEqual(actions.length);
  });
});

describe('renderDynamic', () => {
  it('routes each dialect to its own renderer and refuses static', () => {
    // Each dynamic dialect answers with the positions it drew at — that is what lets the
    // page pick a node up from where it can actually be seen. Static answers null: it has
    // its own renderer, and an empty map would read as "drawn, with nothing in it".
    expect(renderDynamic(svg(), 'state', sample('watering-controller.state.md'))).toBeTruthy();
    expect(renderDynamic(svg(), 'seq', sample('skip-watering-on-rain.seq.md'))).toBeTruthy();
    expect(renderDynamic(svg(), 'activity', sample('skip-watering-decision.activity.md'))).toBeTruthy();
    expect(renderDynamic(svg(), 'static', '# x'), 'static has its own renderer').toBeNull();
  });

  it('reports a position for every node it drew, keyed by the id the layout is saved under', () => {
    const d = parseActivity(sample('skip-watering-decision.activity.md'));
    const drawn = renderActivity(svg(), d);
    for (const n of d.nodes) expect(drawn[n.id], `no position for "${n.id}"`).toBeTruthy();
    expect(drawn['start'], 'the start pseudostate is draggable too').toBeTruthy();
  });

  it('honours a hand-placed position and lays the rest out around it', () => {
    const d = parseActivity(sample('skip-watering-decision.activity.md'));
    const loose = renderActivity(svg(), d);
    const put = { x: loose['run-pump']!.x + 400, y: loose['run-pump']!.y + 120 };
    const withPin = renderActivity(svg(), d, { pinned: { 'run-pump': put } });
    expect(withPin['run-pump'], 'a pinned node is drawn exactly where it was put').toEqual(put);
    // Everything else still arranges itself; nothing is dragged along with it.
    expect(withPin['check-moisture']).not.toEqual(put);
  });

  it('moves the existing drawing on a redraw of the same file, instead of rebuilding it', () => {
    // This is what makes dragging smooth. Recomputing the layout is cheap (~0.15ms for a
    // diagram this size); throwing away every element and making the browser re-shape all
    // the caption text sixty times a second is not. A redraw of the same file is a MOVE.
    const text = sample('skip-watering-decision.activity.md');
    const s = svg();
    renderDynamic(s, 'activity', text);
    const before = nodes(s);
    const box = before.find((n) => n.getAttribute('data-id') === 'run-pump')!;

    const drawn = renderDynamic(s, 'activity', text, { pinned: { 'run-pump': { x: 900, y: 700 } } })!;
    const after = nodes(s);
    expect(after.length, 'no element should have been added or dropped').toBe(before.length);
    expect(after.every((n, i) => n === before[i]), 'every element should be the same object').toBe(true);
    expect(box.getAttribute('transform'), 'the node should have been moved').toBe('translate(900,700)');
    expect(drawn['run-pump']).toEqual({ x: 900, y: 700 });
  });

  const ONE_STATE = ['```mermaid', 'stateDiagram-v2', '  state "A" as A', '  [*] --> A', '```'].join('\n');
  const TWO_STATES = ['```mermaid', 'stateDiagram-v2', '  state "A" as A', '  state "B" as B', '  [*] --> A', '  A --> B', '```'].join('\n');

  it('rebuilds when the file itself has changed', () => {
    const s = svg();
    renderDynamic(s, 'activity', ONE_STATE);
    const before = nodes(s);
    renderDynamic(s, 'activity', TWO_STATES);
    const after = nodes(s);
    expect(after.length).toBeGreaterThan(before.length);
    expect(texts(s)).toContain('B');
  });

  it('moves a sequence participant sideways only, however far down the drag goes', () => {
    const d = parseSequence(sample('skip-watering-on-rain.seq.md'));
    const loose = renderSequence(svg(), d);
    const id = d.participants[2]!.id;
    const put = { x: loose[id]!.x - 260, y: loose[id]!.y + 300 };
    const withPin = renderSequence(svg(), d, { pinned: { [id]: put } });
    expect(withPin[id]!.x).toBe(put.x);
    expect(withPin[id]!.y, 'a lifeline head stays at the top of its lifeline').toBe(loose[id]!.y);
  });

  it('draws an empty diagram without throwing', () => {
    // The agent can write a file with nothing in it; that must read as empty, not crash.
    expect(() => renderDynamic(svg(), 'state', ['```mermaid', 'stateDiagram-v2', '```'].join('\n'))).not.toThrow();
    expect(() => renderDynamic(svg(), 'seq', ['```mermaid', 'sequenceDiagram', '```'].join('\n'))).not.toThrow();
    expect(() => renderDynamic(svg(), 'activity', ['```mermaid', 'flowchart TD', '```'].join('\n'))).not.toThrow();
  });
});

// Flows Kiro maps from code: steps that are sentences, and many ways out (the BMS's SOC estimator).
describe('activity, as mapped from code', () => {
  it('wraps a long step between words, about thirty characters a line', () => {
    const lines = nameLines('Look up SOC from OCV table, move remaining charge a quarter of the way to it, clamp');
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.every((l) => l.length <= 30)).toBe(true);
    expect(lines.join(' ')).toBe('Look up SOC from OCV table, move remaining charge a quarter of the way to it, clamp');
    expect(nameLines('Short step')).toEqual(['Short step']);
  });

  it('gives each of three or more ways out its own end, and leaves one or two on the one end', () => {
    const three = [{ to: 'a' }, { to: 'end' }, { to: 'end' }, { to: 'b' }, { to: 'end' }];
    expect(endsFor(three, 'end')).toEqual(['a', 'end', 'end~2', 'b', 'end~3']);
    expect(endsFor([{ to: 'end' }, { to: 'end' }], 'end')).toEqual(['end', 'end']);
  });
});
