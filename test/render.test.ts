/**
 * The renderer reuses DOM nodes between calls instead of rebuilding the SVG, which is what
 * keeps a file switch and a drag frame cheap. That reuse is easy to get subtly wrong — the
 * first version of it re-appended link paths without their labels, leaving every label
 * stranded in front of the lines — and none of it is covered by the pure-model tests.
 *
 * So these tests pin one invariant: a reused tree must always converge on exactly what a
 * freshly rendered tree looks like. There is no browser here, only the handful of DOM calls
 * render.ts actually makes, which is enough to compare structure, attributes and order.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from '../src/core/mermaid';
import { arrangeAll, nodeHeight, nodeWidth } from '../src/core/layout';
import { render, type RenderHandlers } from '../src/ui/render';
import type { Model } from '../src/core/model';

class El {
  attrs = new Map<string, string>();
  children: El[] = [];
  parent: El | null = null;
  listeners: [string, unknown][] = [];
  private text: string | null = null;
  readonly classList = {
    toggle: (name: string, on?: boolean) => {
      const set = new Set((this.attrs.get('class') ?? '').split(/\s+/).filter(Boolean));
      if (on) set.add(name); else set.delete(name);
      this.attrs.set('class', [...set].join(' '));
    },
  };
  constructor(readonly tagName: string) {}
  /** render.ts asks for this to tell a reused tree from one something else has cleared. */
  get parentNode(): El | null { return this.parent; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  getAttribute(k: string) { return this.attrs.has(k) ? this.attrs.get(k)! : null; }
  removeAttribute(k: string) { this.attrs.delete(k); }
  addEventListener(type: string, fn: unknown) { this.listeners.push([type, fn]); }
  append(...kids: El[]) {
    for (const k of kids) {
      if (k.parent) k.parent.children = k.parent.children.filter((c) => c !== k);
      k.parent = this;
      this.children.push(k);
    }
  }
  replaceChildren(...kids: El[]) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...kids);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  set textContent(v: string | null) { this.text = v === null ? null : String(v); this.children = []; }
  get textContent(): string {
    return this.text !== null ? this.text : this.children.map((c) => c.textContent).join('');
  }
}

/** Structure, attributes and order, as one comparable string. */
function serialize(node: El, depth = 0): string {
  const pad = '  '.repeat(depth);
  const attrs = [...node.attrs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}="${v}"`).join(' ');
  const head = `${pad}<${node.tagName}${attrs ? ' ' + attrs : ''}>`;
  if (!node.children.length) return node.textContent ? `${head}${node.textContent}` : head;
  return [head, ...node.children.map((c) => serialize(c, depth + 1))].join('\n');
}

const countListeners = (n: El): number => n.listeners.length + n.children.reduce((s, c) => s + countListeners(c), 0);

const svg = () => new El('svg') as unknown as SVGSVGElement;
const ser = (s: SVGSVGElement) => serialize(s as unknown as El);
const handlers: RenderHandlers = { onSelect() {}, onRename() {}, onDragStart() {}, onNoteDragStart() {} };

/** Every node in the drawing, so a test can ask what was actually produced. */
const all = (n: El, out: El[] = []): El[] => { out.push(n); for (const c of n.children) all(c, out); return out; };
const tags = (s: SVGSVGElement, tag: string) => all(s as unknown as El).filter((n) => n.tagName === tag);
const texts = (s: SVGSVGElement) => tags(s, 'text').map((t) => t.textContent);


/** What a brand-new canvas showing this model looks like. */
function fresh(m: Model, selected: string | null = null, style: 'free' | 'elbow' = 'free'): string {
  const s = svg();
  render(s, m, arrangeAll(m), selected, handlers, style);
  return ser(s);
}

beforeAll(() => {
  (globalThis as { document?: unknown }).document = { createElementNS: (_ns: string, tag: string) => new El(tag) };
});

describe('render reuses nodes without drifting from a fresh render', () => {
  let base: Model;
  beforeAll(() => { base = parse(readFileSync('test/fixtures/plant-watering/proposals.md', 'utf8')); });

  it('is idempotent: rendering the same model twice changes nothing', () => {
    const s = svg();
    render(s, base, arrangeAll(base), null, handlers);
    const once = ser(s);
    render(s, base, arrangeAll(base), null, handlers);
    expect(ser(s)).toBe(once);
  });

  it('keeps each link label with its own path, not stranded in front of them', () => {
    // The exact bug the reuse pass introduced: paths were re-appended in model order while
    // their labels stayed where they were, so every label jumped ahead of every line.
    const s = svg();
    render(s, base, arrangeAll(base), null, handlers);
    const links = (s as unknown as El).children[1]!; // defs, links, notes, nodes
    const tags = links.children.map((c) => c.tagName);
    const firstText = tags.indexOf('text');
    if (firstText !== -1) {
      expect(tags.slice(0, firstText).every((t) => t === 'path'), `link group order: ${tags.join(',')}`).toBe(true);
    }
    expect(ser(s)).toBe(fresh(base));
  });

  it('matches a fresh render after the status of every element changes', () => {
    // Opening the approved copy of the proposal being reviewed: same ids, different status.
    const approved: Model = {
      ...base,
      elements: base.elements.map((e) => ({ ...e, status: 'approved' as const })),
      links: base.links.map((l) => ({ ...l, proposed: false })),
    };
    const s = svg();
    render(s, base, arrangeAll(base), null, handlers);
    render(s, approved, arrangeAll(approved), null, handlers);
    expect(ser(s)).toBe(fresh(approved));
  });

  it('matches a fresh render after switching to an unrelated diagram and back', () => {
    const other = parse(['# other', '', '```mermaid', 'flowchart TD', '  Solo[Solo]', '```', ''].join('\n'));
    const s = svg();
    render(s, base, arrangeAll(base), null, handlers);
    render(s, other, arrangeAll(other), null, handlers);
    expect(ser(s), 'stale nodes from the previous diagram were left behind').toBe(fresh(other));
    render(s, base, arrangeAll(base), null, handlers);
    expect(ser(s)).toBe(fresh(base));
  });

  it('matches a fresh render when a selection, a route style or a description changes', () => {
    const id = base.elements[1]!.id;
    const described: Model = { ...base, elements: base.elements.map((e) => (e.id === id ? { ...e, desc: 'why it exists' } : e)) };
    const s = svg();
    render(s, base, arrangeAll(base), null, handlers);
    render(s, base, arrangeAll(base), id, handlers);
    expect(ser(s), 'selection').toBe(fresh(base, id));
    render(s, base, arrangeAll(base), id, handlers, 'elbow');
    expect(ser(s), 'route style').toBe(fresh(base, id, 'elbow'));
    render(s, described, arrangeAll(described), id, handlers, 'elbow');
    expect(ser(s), 'description added').toBe(fresh(described, id, 'elbow'));
    render(s, base, arrangeAll(base), id, handlers, 'elbow');
    expect(ser(s), 'description removed again').toBe(fresh(base, id, 'elbow'));
  });

  it('redraws from scratch when something else has cleared the svg', () => {
    // The real case: the dynamic renderer (render-dynamic.ts) draws a generated view into
    // this same element with replaceChildren, which leaves the reuse cache pointing at
    // groups that are no longer in the document. Reconciling into those put the whole
    // static diagram somewhere nothing could see it, so the canvas went on showing the
    // state machine that was open before while every other panel described the file just
    // selected. A render after a wipe has to rebuild, not reuse.
    const s = svg();
    render(s, base, arrangeAll(base), null, handlers);
    const expected = ser(s);

    (s as unknown as El).replaceChildren(new El('g')); // stand-in for the other renderer
    render(s, base, arrangeAll(base), null, handlers);
    expect(ser(s), 'the diagram must be back in the svg, not in a detached group').toBe(expected);
  });

  it('never accumulates listeners, however many times it redraws', () => {
    // Listeners are attached once at creation and read the current handlers indirectly.
    // Re-attaching them per render would quietly multiply every click.
    const s = svg();
    render(s, base, arrangeAll(base), null, handlers);
    const after1 = countListeners(s as unknown as El);
    for (let i = 0; i < 25; i++) render(s, base, arrangeAll(base), null, handlers);
    expect(countListeners(s as unknown as El)).toBe(after1);
  });
});

describe('what a block says about itself', () => {
  const SHAPES: Record<string, [string, string]> = {
    component: ['[', ']'], interface: ['([', '])'], ui: ['[/', '/]'],
    store: ['[(', ')]'], external: ['[[', ']]'], queue: ['>', ']'],
  };

  /** A one-element diagram of the given kind, written in the architecture format. */
  const build = (kind: string, desc = '') => {
    const [open, close] = SHAPES[kind]!;
    return parse([
      '# kinds', '',
      '```mermaid', 'flowchart TD', `  Thing${open}Thing${close}`, '```', '',
      '| Element | Responsibility | Requirements | Status |',
      '|---|---|---|---|',
      `| Thing | ${desc} |  | proposed |`, '',
    ].join('\n'));
  };

  it('names the kind in the stereotype rather than repeating the status', () => {
    // The outline already carries proposed/approved in its colour and dashes, so spending
    // the stereotype on "«proposed»" left nothing to say what the block actually is.
    const cases: Array<[string, string]> = [
      ['store', '«store»'], ['external', '«external»'], ['queue', '«queue»'], ['ui', '«ui»'],
    ];
    for (const [kind, stereotype] of cases) {
      const s = svg();
      const m = build(kind);
      render(s, m, arrangeAll(m), null, handlers);
      expect(texts(s), `${kind} should say ${stereotype}`).toContain(stereotype);
    }
  });

  it('draws a store and a queue as their own outline, not as a rectangle', () => {
    for (const kind of ['store', 'queue']) {
      const m = build(kind);
      const s = svg();
      render(s, m, arrangeAll(m), null, handlers);
      const shaped = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').includes('shaped'));
      expect(shaped.length, `${kind} needs a shaped outline`).toBe(1);
      expect(shaped[0]!.getAttribute('display')).toBe('inline');
      expect(tags(s, 'rect').find((r) => (r.getAttribute('class') ?? '').includes('body'))!.getAttribute('display')).toBe('none');
    }
  });

  it('keeps a plain component on a rectangle', () => {
    const m = build('component');
    const s = svg();
    render(s, m, arrangeAll(m), null, handlers);
    const shaped = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').includes('shaped'));
    expect(shaped[0]!.getAttribute('display')).toBe('none');
  });

  it('writes the responsibility on the block, wrapped, not only in a tooltip', () => {
    // An architecture view whose boxes carry only names makes the reader open each one in
    // turn to find out what the system does.
    const m = build('component', 'Coordinates sensor readings with pump timing and the schedule');
    const s = svg();
    render(s, m, arrangeAll(m), null, handlers);
    const lines = tags(s, 'text').filter((t) => (t.getAttribute('class') ?? '') === 'desc');
    expect(lines.length, 'a long description wraps onto two lines').toBe(2);
    expect(lines.map((l) => l.textContent).join(' ')).toContain('Coordinates sensor');
    const tooltip = tags(s, 'title').map((t) => t.textContent).join(' ');
    expect(tooltip, 'the untruncated text stays reachable on hover').toContain('pump timing and the schedule');
  });

  it('stays compact when nothing in the diagram has a description', () => {
    const m = build('component');
    const s = svg();
    render(s, m, arrangeAll(m), null, handlers);
    expect(tags(s, 'text').filter((t) => (t.getAttribute('class') ?? '') === 'desc').length).toBe(0);
  });
});

/**
 * Subsystem frames and bus lines.
 *
 * Both are drawn from the model and the layout and nothing else, so they are worth checking
 * here rather than only by eye: a frame is a claim about which blocks belong together, and a
 * bus replaces real links with one line. If either is drawn when it should not be, the
 * picture says something the file does not.
 */
describe('frames and buses', () => {
  const grouped = parse([
    '# grouped', '', '```mermaid', 'flowchart TD',
    '  subgraph ordering[Order handling]',
    '    OrderApi[Order API]',
    '    OrderStore[(Order store)]',
    '  end',
    '  Shell[/Shell/]',
    '  Shell --> OrderApi',
    '  OrderApi --> OrderStore',
    '```', '',
  ].join('\n'));

  const fanned = parse([
    '# fan', '', '```mermaid', 'flowchart TD',
    '  Hub[Gateway]', '  A[A]', '  B[B]', '  C[C]', '  D[D]',
    '  Hub --> A', '  Hub --> B', '  Hub --> C', '  Hub --> D',
    '```', '',
  ].join('\n'));

  it('draws one frame per subsystem, captioned with its name', () => {
    const s = svg();
    render(s, grouped, arrangeAll(grouped), null, handlers);
    const frames = tags(s, 'rect').filter((r) => r.getAttribute('class') === 'frame');
    expect(frames).toHaveLength(1);
    expect(texts(s)).toContain('Order handling');
  });

  it('draws no frame for a file that declared no subsystem', () => {
    const s = svg();
    render(s, fanned, arrangeAll(fanned), null, handlers);
    expect(tags(s, 'rect').filter((r) => r.getAttribute('class') === 'frame')).toHaveLength(0);
  });

  it('frames the members and nothing else', () => {
    const s = svg();
    const layout = arrangeAll(grouped);
    render(s, grouped, layout, null, handlers);
    const frame = tags(s, 'rect').find((r) => r.getAttribute('class') === 'frame')!;
    const fx = Number(frame.getAttribute('x')), fy = Number(frame.getAttribute('y'));
    const fw = Number(frame.getAttribute('width')), fh = Number(frame.getAttribute('height'));
    const H = nodeHeight(grouped);
    for (const e of grouped.elements) {
      const p = layout[e.id]!;
      const inside = p.x >= fx && p.x + nodeWidth(e.name) <= fx + fw && p.y >= fy && p.y + H <= fy + fh;
      expect(inside, `${e.id}`).toBe(grouped.groups[0]!.members.includes(e.id));
    }
  });

  it('replaces a fan of links with one trunk and a stub each', () => {
    const s = svg();
    render(s, fanned, arrangeAll(fanned), null, handlers);
    const bus = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').startsWith('bus'));
    // One trunk, one stem from the hub, and a stub per peer.
    expect(bus).toHaveLength(2 + 4);
    // The trunk is the part that has to read as a shared rail rather than another line.
    expect(bus.filter((p) => (p.getAttribute('class') ?? '').includes('trunk'))).toHaveLength(1);
    // A dot wherever a line joins it: one per peer, plus the hub's own.
    expect(tags(s, 'circle').filter((c) => (c.getAttribute('class') ?? '').startsWith('busjoint'))).toHaveLength(5);
    // None of the four links is drawn as an ordinary line as well.
    expect(tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').startsWith('link'))).toHaveLength(0);
  });

  it('draws the plain links instead when buses are turned off', () => {
    const s = svg();
    render(s, fanned, arrangeAll(fanned), null, handlers, 'free', false);
    expect(tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').startsWith('bus'))).toHaveLength(0);
    expect(tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').startsWith('link'))).toHaveLength(4);
  });

  it('switching buses off and on again lands back where it started', () => {
    const s = svg();
    render(s, fanned, arrangeAll(fanned), null, handlers);
    const once = ser(s);
    render(s, fanned, arrangeAll(fanned), null, handlers, 'free', false);
    render(s, fanned, arrangeAll(fanned), null, handlers);
    expect(ser(s)).toBe(once);
  });

  it('zooming shrinks the viewBox around the same centre', () => {
    const s = svg();
    const box = render(s, fanned, arrangeAll(fanned), null, handlers, 'free', true, { zoom: 1, panX: 0, panY: 0 })!;
    const fit = (s as unknown as El).getAttribute('viewBox')!.split(' ').map(Number);
    render(s, fanned, arrangeAll(fanned), null, handlers, 'free', true, { zoom: 2, panX: 0, panY: 0 });
    const inner = (s as unknown as El).getAttribute('viewBox')!.split(' ').map(Number);
    expect(inner[2]).toBeCloseTo(box.w / 2, 6);
    expect(inner[3]).toBeCloseTo(box.h / 2, 6);
    // Same centre: zooming looks closer at what was already in the middle.
    expect(inner[0]! + inner[2]! / 2).toBeCloseTo(fit[0]! + fit[2]! / 2, 6);
    expect(inner[1]! + inner[3]! / 2).toBeCloseTo(fit[1]! + fit[3]! / 2, 6);
  });

  it('panning moves the window and nothing else', () => {
    const s = svg();
    render(s, fanned, arrangeAll(fanned), null, handlers, 'free', true, { zoom: 2, panX: 0, panY: 0 });
    const before = (s as unknown as El).getAttribute('viewBox')!.split(' ').map(Number);
    render(s, fanned, arrangeAll(fanned), null, handlers, 'free', true, { zoom: 2, panX: 40, panY: -25 });
    const after = (s as unknown as El).getAttribute('viewBox')!.split(' ').map(Number);
    expect(after[0]! - before[0]!).toBeCloseTo(40, 6);
    expect(after[1]! - before[1]!).toBeCloseTo(-25, 6);
    expect(after[2]).toBeCloseTo(before[2]!, 6);
  });

  it('holds the view still while something is dragged, and fits again once it is let go', () => {
    const s = svg();
    const layout = arrangeAll(fanned);
    render(s, fanned, layout, null, handlers, 'free', true, { zoom: 1, panX: 0, panY: 0 });
    const before = (s as unknown as El).getAttribute('viewBox');
    // Dragged far out: refitted, the whole view would rescale under the pointer.
    const far = { ...layout, [fanned.elements[0]!.id]: { x: 2000, y: 1500 } };
    render(s, fanned, far, null, handlers, 'free', true, { zoom: 1, panX: 0, panY: 0, hold: true });
    expect((s as unknown as El).getAttribute('viewBox')).toBe(before);
    render(s, fanned, far, null, handlers, 'free', true, { zoom: 1, panX: 0, panY: 0 });
    expect((s as unknown as El).getAttribute('viewBox')).not.toBe(before);
  });
});

describe('a subsystem drawn with its context as ports', () => {
  const md = (title: string, body: string[]) => parse(['# ' + title, '', '```mermaid', 'flowchart LR', ...body.map((l) => '  ' + l), '```', ''].join('\n'));
  const child = md('shop/orders', [
    'Web[/Web shop/]', 'Pay[[Payment provider]]',
    'Api[Order API]', 'Store[(Order store)]', 'Worker[Fulfilment worker]',
    'Web -->|place order| Api', 'Api -->|save| Store', 'Store --> Worker', 'Worker -->|charge| Pay',
  ]);
  const ports = new Set(['web', 'pay']);
  const ctx = { ports, title: 'Orders' };
  const inner = { ...child, elements: child.elements.filter((e) => !ports.has(e.id)), links: child.links.filter((l) => !ports.has(l.from) && !ports.has(l.to)) };
  const nodeOf = (s: SVGSVGElement, id: string) => all(s as unknown as El).find((n) => n.getAttribute('data-id') === id)!;

  it('draws a port as a port, and a frame named after the subsystem', () => {
    const s = svg();
    render(s, child, arrangeAll(inner), null, handlers, 'elbow', true, undefined, null, ctx);
    expect(nodeOf(s, 'web').getAttribute('class')).toContain('port');
    expect(nodeOf(s, 'api').getAttribute('class')).not.toContain('port');
    expect(texts(s)).toContain('↗ Web shop');
    expect(texts(s)).toContain('Orders');
    // every link is still drawn, the ones leaving the subsystem marked as such
    const paths = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').startsWith('link'));
    expect(paths).toHaveLength(4);
    expect(paths.filter((p) => p.getAttribute('class')!.includes('port'))).toHaveLength(2);
  });

  it('keeps a port link quiet until one of its ends is selected, or the pointer is over it', () => {
    const s = svg();
    const labelOf = (text: string) => tags(s, 'text').find((t) => t.textContent === text);
    render(s, child, arrangeAll(inner), null, handlers, 'elbow', true, undefined, null, ctx);
    // Drawn but waiting (hidden until hover), so a hover needs no redraw.
    expect(labelOf('place order')?.getAttribute('class')).toContain('waiting');
    expect(labelOf('save')?.getAttribute('class')).not.toContain('waiting'); // an inner link's label is always shown
    render(s, child, arrangeAll(inner), 'api', handlers, 'elbow', true, undefined, null, ctx);
    expect(labelOf('place order')?.getAttribute('class')).not.toContain('waiting');
  });

  it('converges on a fresh render when ports come and go', () => {
    const s = svg();
    render(s, child, arrangeAll(child), null, handlers, 'elbow');
    render(s, child, arrangeAll(inner), null, handlers, 'elbow', true, undefined, null, ctx);
    const fresh2 = svg();
    render(fresh2, child, arrangeAll(inner), null, handlers, 'elbow', true, undefined, null, ctx);
    expect(ser(s)).toBe(ser(fresh2));
  });

  it('fits what was drawn, with no blank strip down one side', () => {
    const s = svg();
    const wide = md('w', Array.from({ length: 6 }, (_, i) => `N${i}[Node ${i}]`).concat(Array.from({ length: 5 }, (_, i) => `N${i} --> N${i + 1}`)));
    const box = render(s, wide, arrangeAll(wide), null, handlers, 'elbow')!;
    const layout = arrangeAll(wide);
    const xs = wide.elements.map((e) => layout[e.id]!.x);
    const left = Math.min(...xs) - box.x;
    const right = box.x + box.w - Math.max(...wide.elements.map((e) => layout[e.id]!.x + nodeWidth(e.name)));
    expect(Math.abs(left - right)).toBeLessThan(1);
  });
});

describe('two links between the same pair of blocks', () => {
  const m = parse(['# p', '', '```mermaid', 'flowchart LR', '  A[Support API]', '  B[Refund policy]',
    '  A -->|check refund rules| B', '  B -->|allowed or needs second approver| A', '```', ''].join('\n'));

  it('merged, are one two-headed line carrying both labels', () => {
    const s = svg();
    render(s, m, arrangeAll(m), null, handlers, 'elbow', true);
    const paths = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').startsWith('link'));
    expect(paths).toHaveLength(1);
    expect(paths[0]!.getAttribute('marker-start')).toBeTruthy();
    expect(paths[0]!.getAttribute('marker-end')).toBeTruthy();
    const label = tags(s, 'text').find((t) => (t.getAttribute('class') ?? '') === 'linklabel')!;
    expect(label.children.map((c) => c.textContent)).toEqual(['→ check refund rules', '← allowed or needs second approver']);
  });

  it('unmerged, are drawn as two lines side by side, not one on top of the other', () => {
    const s = svg();
    render(s, m, arrangeAll(m), null, handlers, 'elbow', false);
    const ds = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').startsWith('link')).map((p) => p.getAttribute('d'));
    expect(ds).toHaveLength(2);
    const ys = ds.map((d) => Number(/^M[-\d.]+,([-\d.]+)/.exec(d!)![1]));
    expect(Math.abs(ys[0]! - ys[1]!)).toBeGreaterThanOrEqual(10);
  });
});


describe('stubs on the canvas', () => {
  it('draws a stub with a wide hit area that names the block at the far end', async () => {
    const { candidates } = await import('../src/core/auto');
    const { readFileSync } = await import('node:fs');
    const m = parse(readFileSync('test/fixtures/kiro-meeting-room-booking.md', 'utf8'));
    const [best] = await candidates(m, { ports: new Set(), style: 'elbow', merge: true }, { w: 1500, h: 860 });
    const s = svg();
    render(s, m, best!.layout, null, handlers, 'elbow', true, undefined, null, null, best!.geometry);
    const stubs = tags(s, 'path').filter((p) => (p.getAttribute('class') ?? '').includes(' stub '));
    expect(tags(s, 'circle').filter((c) => (c.getAttribute('class') ?? '').startsWith('stubtag')).length).toBe(stubs.length);
    const hits = tags(s, 'path').filter((p) => p.getAttribute('class') === 'stubhit');
    expect(stubs.length).toBeGreaterThan(0);
    expect(hits.length).toBe(best!.geometry.lines.filter((l) => l.stub).length);
    expect(hits.every((h) => m.elements.some((e) => e.id === h.getAttribute('data-other')))).toBe(true);
  });
});

describe('connectors while arranging by hand', () => {
  it('keep their letters when a block is dragged, rather than every long line coming back', async () => {
    const { candidates } = await import('../src/core/auto');
    const { readFileSync } = await import('node:fs');
    const m = parse(readFileSync('test/fixtures/kiro-meeting-room-booking.md', 'utf8'));
    const [best] = await candidates(m, { ports: new Set(), style: 'elbow', merge: true }, { w: 1500, h: 860 });
    const letters = (s: SVGSVGElement) => tags(s, 'circle').filter((c) => (c.getAttribute('class') ?? '').startsWith('stubtag')).map((c) => c.getAttribute('data-letter')).sort();
    const s = svg();
    render(s, m, best!.layout, null, handlers, 'elbow', true, undefined, null, null, best!.geometry);
    const before = letters(s);
    expect(before.length).toBeGreaterThan(0);
    // drag one block 64 units to the right: the engine's drawing no longer fits
    const id = m.elements[0]!.id;
    const moved = { ...best!.layout, [id]: { x: best!.layout[id]!.x + 64, y: best!.layout[id]!.y } };
    render(s, m, moved, null, handlers, 'elbow', true, undefined, null, null, best!.geometry);
    expect(letters(s)).toEqual(before);
  });
});

describe('requirement chips', () => {
  it('shows as many as fit, then "+N", and never runs past the block', () => {
    const many = Array.from({ length: 14 }, (_, i) => `R${i + 1}`);
    const m = parse(['# r', '', '```mermaid', 'flowchart LR', '  A[Order API]', '  B[Order store]', '  A --> B', '```', ''].join('\n'));
    const tagged = { ...m, elements: m.elements.map((e, i) => (i === 0 ? { ...e, req: many } : { ...e, req: ['R1', 'R2'] })) };
    const s = svg();
    render(s, tagged, arrangeAll(tagged), null, handlers, 'elbow');
    const nodeA = all(s as unknown as El).find((n) => n.getAttribute('data-id') === tagged.elements[0]!.id)!;
    const chipsA = all(nodeA).filter((n) => (n.getAttribute('class') ?? '').startsWith('reqchip'));
    const more = chipsA.find((c) => c.getAttribute('class') === 'reqchip more')!;
    expect(more).toBeTruthy();
    const shown = chipsA.length - 1;
    expect(more.textContent).toBe(`+${many.length - shown}`);
    // every chip starts inside the block, after the kind label
    for (const c of chipsA) expect(Number(/translate\(([-\d.]+)/.exec(c.getAttribute('transform')!)![1])).toBeGreaterThan(10);
    // the other block's two fit, with no "+N"
    const nodeB = all(s as unknown as El).find((n) => n.getAttribute('data-id') === tagged.elements[1]!.id)!;
    expect(all(nodeB).filter((n) => n.getAttribute('class') === 'reqchip more')).toHaveLength(0);
    expect(all(nodeB).filter((n) => n.getAttribute('class') === 'reqchip')).toHaveLength(2);
  });
});
