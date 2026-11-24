import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { END, START, parse, print, type StateDiagram, type StateNode, type StateTransition } from '../src/core/state';

const SAMPLE = readFileSync('test/fixtures/plant-watering/watering-controller.state.md', 'utf8');

describe('parse (state)', () => {
  it('reads the watering-controller sample', () => {
    const d = parse(SAMPLE);
    expect(d.title).toBe('watering-controller');
    expect(d.states.map((s) => s.id)).toEqual(['idle', 'watering', 'skipped']);
    expect(d.states[2]).toMatchObject({ status: 'proposed', req: ['R8'] });
    expect(d.transitions).toHaveLength(6);
    expect(d.transitions[0]).toEqual({ from: START, to: 'idle', label: '', proposed: false });
    expect(d.transitions.find((t) => t.to === END)).toMatchObject({ from: 'watering' });
    expect(d.transitions.find((t) => t.to === 'skipped')).toMatchObject({ proposed: true, label: 'rain forecast' });
  });

  it('reads a transition straight from start to end', () => {
    // Mermaid draws `[*] --> [*]` as a flow that begins and ends, so reading it is more
    // faithful than the old dialect's choice to drop it.
    const d = parse(['```mermaid', 'stateDiagram-v2', '  state "A" as A', '  [*] --> [*]', '```'].join('\n'));
    expect(d.transitions).toEqual([{ from: START, to: END, label: '', proposed: false }]);
  });

  it('creates a state a transition names but never declares', () => {
    const d = parse(['```mermaid', 'stateDiagram-v2', '  state "A" as A', '  A --> Ghost', '```'].join('\n'));
    expect(d.states.map((x) => x.id)).toEqual(['a', 'ghost']);
    expect(d.transitions).toHaveLength(1);
  });
});

describe('print (state)', () => {
  it('is stable', () => {
    const once = print(parse(SAMPLE));
    expect(print(parse(once))).toBe(once);
  });
});

// ---------- property-based round trip ----------

const word = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,10}$/);
const kebab = fc.stringMatching(/^[a-z][a-z0-9]{0,6}(-[a-z0-9]{1,5}){0,2}$/);
const req = fc.array(fc.stringMatching(/^R[1-9][0-9]?$/), { maxLength: 3 }).map((a) => [...new Set(a)]);
const label = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,18}[A-Za-z0-9]$/).map((s) => s.trim());
const status = fc.constantFrom('proposed', 'approved', 'modified') as fc.Arbitrary<StateNode['status']>;

const arbDiagram: fc.Arbitrary<StateDiagram> = fc
  .uniqueArray(fc.tuple(kebab, word), {
    minLength: 1, maxLength: 6,
    comparator: (a, b) => a[0] === b[0] || a[1] === b[1],
  })
  .chain((pairs) => {
    const states: fc.Arbitrary<StateNode[]> = fc.tuple(
      ...pairs.map(([id, alias]) =>
        fc.record({ id: fc.constant(id), name: fc.oneof(fc.constant(alias), label), alias: fc.constant(alias), req, status }),
      ),
    );
    // `[*]` is one token standing for two different pseudostates depending on which side
    // of the arrow it sits on (real PlantUML's own rule, and the prior editor's too): on the left
    // it can only mean "initial" (from), on the right only "final" (to) — parse() never
    // produces from=END or to=START from real text, so the generator should not either.
    // `[*] --> [*]` is the one case even real PlantUML treats as ambiguous and drops.
    const ids = pairs.map((p) => p[0]);
    const transition: fc.Arbitrary<StateTransition> = fc.record({
      from: fc.constantFrom(...ids, START),
      to: fc.constantFrom(...ids, END),
      label: fc.oneof(fc.constant(''), label),
      proposed: fc.boolean(),
    }).filter((t) => !(t.from === START && t.to === END));
    return fc.record({
      title: fc.oneof(fc.constant(''), word),
      states,
      transitions: fc.array(transition, { maxLength: 8 }),
    });
  });

describe('round trip (property, state)', () => {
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
