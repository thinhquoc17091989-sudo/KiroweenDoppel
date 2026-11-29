import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { END, START, parse, print, type ActivityDiagram, type ActivityEdge, type ActivityNode } from '../src/core/activity';

const SAMPLE = readFileSync('test/fixtures/plant-watering/skip-watering-decision.activity.md', 'utf8');

describe('parse (activity)', () => {
  it('reads the skip-watering-decision sample', () => {
    const d = parse(SAMPLE);
    expect(d.title).toBe('skip-watering-decision');
    expect(d.nodes.map((n) => n.id)).toEqual(['check-moisture', 'rain-decision', 'skip-watering', 'run-pump']);
    expect(d.nodes[1]).toMatchObject({ kind: 'decision', status: 'proposed' });
    expect(d.edges).toHaveLength(6);
    expect(d.edges[0]).toEqual({ from: START, to: 'check-moisture', label: '', proposed: false });
    expect(d.edges.find((e) => e.to === END && e.from === 'run-pump')).toBeDefined();
    expect(d.edges.find((e) => e.label === 'yes')).toMatchObject({ proposed: true });
  });

  it('reads quoted text without its quotes (the drone failsafe)', () => {
    const d = parse(['```mermaid', 'flowchart TD', '  start((start)) --> Pick["Fallback = land"]', '  Pick --> Low{"Battery low?"}', '  Low -->|"yes"| End((end))', '```'].join('\n'));
    expect(d.nodes.map((n) => n.name)).toEqual(['Fallback = land', 'Battery low?']);
    expect(d.edges.find((e) => e.to === END)?.label).toBe('yes');
  });

  it('creates a node an edge mentions but never declares, as mermaid does', () => {
    // The PlantUML dialect dropped such an edge. Mermaid renders `A --> Ghost` as two
    // boxes, so dropping it would hide part of a diagram that renders fine elsewhere.
    const d = parse(['```mermaid', 'flowchart TD', '  A[A]', '  A --> Ghost', '```'].join('\n'));
    expect(d.edges).toHaveLength(1);
    expect(d.nodes.map((n) => n.id)).toEqual(['a', 'ghost']);
  });
});

describe('print (activity)', () => {
  it('never writes a lower-case `end` node, which stock Mermaid refuses to parse', () => {
    const t = print(parse(SAMPLE));
    expect(t).toContain('End((end))');
    expect(t).not.toMatch(/(^|[^\w])end\(\(/m);
    // The old spelling still reads, so files written before the change keep working.
    expect(parse(t.replace('End((end))', 'end((end))')).edges).toEqual(parse(t).edges);
  });

  it('is stable', () => {
    const once = print(parse(SAMPLE));
    expect(print(parse(once))).toBe(once);
  });
});

// ---------- property-based round trip ----------

// `start` and `end`, in any case, are the keys of the flow's two circles: never a step's.
const word = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,10}$/).filter((w) => !/^(start|end)$/i.test(w));
const kebab = fc.stringMatching(/^[a-z][a-z0-9]{0,6}(-[a-z0-9]{1,5}){0,2}$/);
const req = fc.array(fc.stringMatching(/^R[1-9][0-9]?$/), { maxLength: 3 }).map((a) => [...new Set(a)]);
const label = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,18}[A-Za-z0-9]$/).map((s) => s.trim());
const status = fc.constantFrom('proposed', 'approved', 'modified') as fc.Arbitrary<ActivityNode['status']>;

const arbDiagram: fc.Arbitrary<ActivityDiagram> = fc
  .uniqueArray(fc.tuple(kebab, word), {
    minLength: 1, maxLength: 6,
    comparator: (a, b) => a[0] === b[0] || a[1] === b[1],
  })
  .chain((pairs) => {
    const nodes: fc.Arbitrary<ActivityNode[]> = fc.tuple(
      ...pairs.map(([id, alias]) =>
        fc.record({
          id: fc.constant(id),
          kind: fc.constantFrom('action', 'decision'),
          name: fc.oneof(fc.constant(alias), label),
          alias: fc.constant(alias),
          req, status,
        }) as fc.Arbitrary<ActivityNode>,
      ),
    );
    // `[*]` is positional now, exactly as in the state dialect: it is the start on the left
    // of an arrow and the end on the right, so no real file produces from=END or to=START
    // and the generator must not either. An edge from the start straight to the end says
    // nothing at all and is dropped on parse, so it is excluded too.
    const ids = pairs.map((p) => p[0]);
    const edge: fc.Arbitrary<ActivityEdge> = fc.record({
      from: fc.constantFrom(...ids, START),
      to: fc.constantFrom(...ids, END),
      label: fc.oneof(fc.constant(''), label),
      proposed: fc.boolean(),
    }).filter((e) => !(e.from === START && e.to === END));
    return fc.record({
      title: fc.oneof(fc.constant(''), word),
      nodes,
      edges: fc.array(edge, { maxLength: 8 }),
    });
  });

describe('round trip (property, activity)', () => {
  it('parse(print(d)) deep-equals d', () => {
    fc.assert(fc.property(arbDiagram, (d) => { expect(parse(print(d))).toEqual(d); }), { numRuns: 300 });
  });
  it('print is idempotent over parse', () => {
    fc.assert(fc.property(arbDiagram, (d) => {
      const t = print(d);
      expect(print(parse(t))).toBe(t);
    }), { numRuns: 200 });
  });
});

// As Kiro writes a flow mapped from code (the hotel's front desk check-in): chains of arrows on
// one line, and an end circle under a key of its own. Read one arrow a line, the flow fell apart.
describe('parse (activity, as Kiro writes it)', () => {
  const d = parse(['```mermaid', 'flowchart TD',
    '  start((start))', '  Load[Load reservation]', '  Allowed{Status allows check-in?}', '  BadState[Reject]', '  CheckIn[Check in]', '  done((end))',
    '  start --> Load --> Allowed', '  Allowed -->|no| BadState --> done', '  Allowed -->|yes| CheckIn', '  CheckIn --> done', '```'].join('\n'));
  const flow = d.edges.map((e) => `${e.from}>${e.to}${e.label ? `:${e.label}` : ''}`);

  it('reads every arrow of a chain', () => {
    expect(flow).toEqual([`${START}>load`, 'load>allowed', 'allowed>bad-state:no', `bad-state>${END}`, 'allowed>check-in:yes', `check-in>${END}`]);
  });

  it('reads a circle that says end as the end, not a step', () => {
    expect(d.nodes.map((n) => n.name)).toEqual(['Load reservation', 'Status allows check-in?', 'Reject', 'Check in']);
  });
});

// A random key once came out as `graph`, and the step was read as the header and lost: only the
// header line itself is skipped, so a step keyed `graphics` or `flowchartView` stays a step.
describe('a step whose key starts like the header', () => {
  it('stays a step', () => {
    const d = parse(['```mermaid', 'flowchart TD', '  graphics[Render the map]', '  flowchartView[Show the flow]', '  graphics --> flowchartView', '```'].join('\n'));
    expect(d.nodes.map((n) => n.alias)).toEqual(['graphics', 'flowchartView']);
    expect(d.edges).toHaveLength(1);
  });
});
