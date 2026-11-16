/**
 * Properties the sequence layout must hold for every sequence.
 *
 * A sequence has no graph layout to get wrong, which is why it had no properties at first.
 * It has its own invariants though, and they are the ones a reader depends on to read the
 * diagram at all: lifelines in the order they were declared, rows in the order they were
 * written, and a gap wide enough for the caption that has to sit in it. Get any of those
 * wrong and the picture is not merely ugly, it says something the file does not.
 *
 * These go through the renderer rather than a layout function, because for a sequence the
 * renderer IS the layout — participants are columns and messages are rows, worked out in
 * place. The class below is the handful of DOM calls it makes, nothing more.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { renderSequence } from '../src/ui/render-dynamic';
import type { SequenceDiagram } from '../src/core/sequence';

class El {
  attrs = new Map<string, string>();
  children: El[] = [];
  parentNode: El | null = null;
  private text: string | null = null;
  readonly classList = {
    add: (n: string) => this.attrs.set('class', `${this.attrs.get('class') ?? ''} ${n}`.trim()),
    remove: () => {},
  };
  constructor(readonly tagName: string) {}
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  getAttribute(k: string) { return this.attrs.has(k) ? this.attrs.get(k)! : null; }
  addEventListener() { /* nothing in these views is interactive */ }
  append(...kids: El[]) { for (const k of kids) { k.parentNode = this; this.children.push(k); } }
  replaceChildren(...kids: El[]) { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...kids); }
  set textContent(v: string | null) { this.text = v === null ? null : String(v); }
  get textContent(): string { return this.text !== null ? this.text : this.children.map((c) => c.textContent).join(''); }
}

beforeAll(() => {
  (globalThis as { document?: unknown }).document = { createElementNS: (_ns: string, tag: string) => new El(tag) };
});

const all = (n: El, out: El[] = []): El[] => { out.push(n); for (const c of n.children) all(c, out); return out; };
const hasClass = (n: El, c: string) => (n.getAttribute('class') ?? '').includes(c);

/** Mirrors msgLabelWidth in render-dynamic.ts — the estimate the gaps are sized against. */
const captionWidth = (s: string) => (s ? s.length * 6.2 + 16 : 0);

const participantName = fc.stringMatching(/^[A-Z][A-Za-z]{2,13}$/);
const caption = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom('tick', 'run', 'ack', '') },
  { weight: 1, arbitrary: fc.constantFrom('rain probability 0.8 within the next twelve hours', 'store until the next scheduled tick') },
);

const sequence: fc.Arbitrary<SequenceDiagram> = fc
  .uniqueArray(participantName, { minLength: 1, maxLength: 6 })
  .chain((names) =>
    fc.record({
      names: fc.constant(names),
      msgs: fc.array(
        fc.record({
          from: fc.nat(names.length - 1),
          to: fc.nat(names.length - 1),
          label: caption,
          proposed: fc.boolean(),
          req: fc.array(fc.constantFrom('R1', 'R2', 'R8'), { maxLength: 2 }),
        }),
        { maxLength: 8 },
      ),
    }),
  )
  .map(({ names, msgs }) => ({
    title: 'generated',
    participants: names.map((n, i) => ({ id: `p${i}`, name: n, alias: n })),
    messages: msgs.map((m, i) => ({
      id: `m${i}`,
      from: `p${m.from}`,
      to: `p${m.to}`,
      label: m.label,
      req: m.req,
      status: m.proposed ? ('proposed' as const) : ('approved' as const),
    })),
  }));

function draw(d: SequenceDiagram, pinned?: Record<string, { x: number; y: number }>) {
  const svg = new El('svg');
  const drawn = renderSequence(svg as unknown as SVGSVGElement, d, pinned ? { pinned } : {});
  const lifelines = all(svg).filter((n) => n.tagName === 'line' && hasClass(n, 'lifeline'));
  return { svg, drawn, lifelines, xs: lifelines.map((n) => Number(n.getAttribute('x1'))) };
}

describe('sequence layout', () => {
  it('draws one lifeline per participant, in declaration order, left to right', () => {
    fc.assert(fc.property(sequence, (d) => {
      const { xs } = draw(d);
      expect(xs).toHaveLength(d.participants.length);
      for (let i = 1; i < xs.length; i++) {
        expect(xs[i]!, 'a lifeline is drawn left of the one declared before it').toBeGreaterThan(xs[i - 1]!);
      }
    }), { numRuns: 300 });
  });

  it('gives every gap room for the widest caption that crosses it', () => {
    // A message label is centred on its own arrow, so in a gap narrower than the caption it
    // runs under both lifelines it spans and over whatever else is drawn there.
    fc.assert(fc.property(sequence, (d) => {
      const { xs } = draw(d);
      const index = new Map(d.participants.map((p, i) => [p.id, i] as const));
      for (const m of d.messages) {
        const a = index.get(m.from)!, b = index.get(m.to)!;
        if (a === b) continue;
        expect(Math.abs(xs[b]! - xs[a]!), `no room for "${m.label}"`).toBeGreaterThanOrEqual(captionWidth(m.label));
      }
    }), { numRuns: 300 });
  });

  it('puts every message below the one written before it', () => {
    // Row order IS the content of a sequence diagram. Two messages out of order, or on the
    // same line, is the picture claiming the code does something it does not.
    fc.assert(fc.property(sequence, (d) => {
      const { svg } = draw(d);
      const ys = all(svg)
        .filter((n) => (n.tagName === 'line' || n.tagName === 'path') && hasClass(n, 'dynEdge'))
        .map((n) => {
          const y1 = n.getAttribute('y1');
          if (y1 !== null) return Number(y1);
          const m = /^M[\d.-]+,([\d.-]+)/.exec(n.getAttribute('d') ?? '');
          return m ? Number(m[1]) : NaN;
        });
      expect(ys).toHaveLength(d.messages.length);
      expect(ys.every((y) => Number.isFinite(y)), 'every message needs a row').toBe(true);
      for (let i = 1; i < ys.length; i++) {
        expect(ys[i]!, 'a message is drawn above the one written before it').toBeGreaterThan(ys[i - 1]!);
      }
    }), { numRuns: 300 });
  });

  it('leaves room below a self-message for the arrow that hangs off it', () => {
    fc.assert(fc.property(sequence, (d) => {
      const { svg } = draw(d);
      const edges = all(svg).filter((n) => (n.tagName === 'line' || n.tagName === 'path') && hasClass(n, 'dynEdge'));
      d.messages.forEach((m, i) => {
        if (m.from !== m.to || i === d.messages.length - 1) return;
        const self = edges[i]!;
        // A self-message is a path whose last point is the bottom of its loop; the next
        // message must start below that or the two are drawn through each other.
        const points = (self.getAttribute('d') ?? '').match(/[\d.-]+,[\d.-]+/g) ?? [];
        const lowest = Math.max(...points.map((p) => Number(p.split(',')[1])));
        const nextY = Number(edges[i + 1]!.getAttribute('y1') ?? /^M[\d.-]+,([\d.-]+)/.exec(edges[i + 1]!.getAttribute('d') ?? '')?.[1]);
        expect(nextY, `"${m.label}" runs into the message after it`).toBeGreaterThan(lowest);
      });
    }), { numRuns: 300 });
  });

  it('lines the head and the foot of each lifeline up on it', () => {
    fc.assert(fc.property(sequence, (d) => {
      const { svg, xs } = draw(d);
      const boxes = all(svg).filter((n) => n.tagName === 'rect' && hasClass(n, 'dynBody'));
      // One head and one foot per participant, and both centred on the lifeline.
      expect(boxes).toHaveLength(d.participants.length * 2);
      const groups = all(svg).filter((n) => n.tagName === 'g' && hasClass(n, 'dynNode'));
      for (const g of groups) {
        const t = /translate\(([\d.-]+),([\d.-]+)\)/.exec(g.getAttribute('transform') ?? '');
        if (!t) continue;
        const rect = g.children.find((c) => c.tagName === 'rect')!;
        const centre = Number(t[1]) + Number(rect.getAttribute('width')) / 2;
        expect(xs.some((x) => Math.abs(x - centre) < 0.5), 'a head or foot is off its own lifeline').toBe(true);
      }
    }), { numRuns: 200 });
  });

  it('reports a position for every participant, and honours sideways movement only', () => {
    fc.assert(fc.property(sequence, fc.integer({ min: -500, max: 500 }), fc.integer({ min: -400, max: 400 }), (d, dx, dy) => {
      const { drawn } = draw(d);
      for (const p of d.participants) expect(drawn[p.id], `no position for ${p.name}`).toBeTruthy();
      const first = d.participants[0]!;
      const put = { x: drawn[first.id]!.x + dx, y: drawn[first.id]!.y + dy };
      const moved = draw(d, { [first.id]: put }).drawn;
      expect(moved[first.id]!.x, 'a dragged lifeline keeps the column it was put in').toBe(put.x);
      expect(moved[first.id]!.y, 'a lifeline head stays at the top of its lifeline').toBe(drawn[first.id]!.y);
    }), { numRuns: 200 });
  });

  it('gives a finite viewBox that starts at or before everything drawn', () => {
    fc.assert(fc.property(sequence, (d) => {
      const { svg } = draw(d);
      const [vx, vy, vw, vh] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
      expect([vx, vy, vw, vh].every((v) => Number.isFinite(v)), 'viewBox must be a real box').toBe(true);
      expect(vw!).toBeGreaterThan(0);
      expect(vh!).toBeGreaterThan(0);
      for (const g of all(svg).filter((n) => n.tagName === 'g' && hasClass(n, 'dynNode'))) {
        const t = /translate\(([\d.-]+),([\d.-]+)\)/.exec(g.getAttribute('transform') ?? '');
        if (!t) continue;
        expect(Number(t[1]), 'a participant box starts left of the viewBox').toBeGreaterThanOrEqual(vx!);
        expect(Number(t[2]), 'a participant box starts above the viewBox').toBeGreaterThanOrEqual(vy!);
      }
    }), { numRuns: 200 });
  });

  it('draws an empty or single-participant sequence without throwing', () => {
    const empty: SequenceDiagram = { title: 'e', participants: [], messages: [] };
    expect(() => draw(empty)).not.toThrow();
    const lone: SequenceDiagram = {
      title: 'l',
      participants: [{ id: 'p0', name: 'Only', alias: 'Only' }],
      messages: [{ id: 'm', from: 'p0', to: 'p0', label: 'talks to itself', req: [], status: 'approved' }],
    };
    const { lifelines } = draw(lone);
    expect(lifelines).toHaveLength(1);
  });
});
