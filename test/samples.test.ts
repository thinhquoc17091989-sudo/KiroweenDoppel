import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { parse as parseState, print as printState } from '../src/core/state';
import { parse as parseActivity, print as printActivity } from '../src/core/activity';
import { parse as parseSequence, print as printSequence } from '../src/core/sequence';

describe('Kiro-drafted samples parse correctly and round-trip', () => {
  it('watering-controller.state.md', () => {
    const text = readFileSync('test/fixtures/plant-watering/watering-controller.state.md', 'utf8');
    const d = parseState(text);
    expect(d.states.map((s) => s.id)).toEqual(['idle', 'watering', 'skipped']);
    expect(d.states.find((s) => s.id === 'skipped')).toMatchObject({ status: 'proposed', req: ['R8'] });
    expect(d.states.find((s) => s.id === 'idle')).toMatchObject({ status: 'approved' });
    expect(d.transitions).toHaveLength(6);
    expect(d.transitions.find((t) => t.to === 'skipped')).toMatchObject({ proposed: true, label: 'rain forecast' });
    const once = printState(d);
    expect(printState(parseState(once))).toBe(once); // stable
  });

  it('skip-watering-decision.activity.md', () => {
    const text = readFileSync('test/fixtures/plant-watering/skip-watering-decision.activity.md', 'utf8');
    const d = parseActivity(text);
    expect(d.nodes.map((n) => n.id)).toEqual(['check-moisture', 'rain-decision', 'skip-watering', 'run-pump']);
    expect(d.nodes.find((n) => n.id === 'rain-decision')).toMatchObject({ kind: 'decision', status: 'proposed' });
    expect(d.edges).toHaveLength(6);
    expect(d.edges.find((e) => e.label === 'yes')).toMatchObject({ proposed: true });
    const once = printActivity(d);
    expect(printActivity(parseActivity(once))).toBe(once);
  });

  it('skip-watering-on-rain.seq.md', () => {
    const text = readFileSync('test/fixtures/plant-watering/skip-watering-on-rain.seq.md', 'utf8');
    const d = parseSequence(text);
    expect(d.participants.map((p) => p.alias)).toEqual(['Scheduler', 'WateringController', 'WeatherForecast', 'PumpDriver']);
    expect(d.messages).toHaveLength(4);
    expect(d.messages.map((m) => m.id)).toEqual(['tick', 'get-forecast', 'forecast-reply', 'run-pump-msg']);
    expect(d.messages.find((m) => m.id === 'get-forecast')).toMatchObject({ status: 'proposed', req: ['R8'] });
    const once = printSequence(d);
    expect(printSequence(parseSequence(once))).toBe(once);
  });
});

/**
 * Every shipped diagram has to render where the reader already is, not only in Doppelgeist.
 * An architecture file lives in git and gets looked at on GitHub or in an editor, so a
 * file only this tool can open is worth less than the syntax it bought.
 *
 * That is why the format is markdown with a mermaid fence, and why these tests check the
 * fence and the dialect header rather than running a renderer: if the header is wrong the
 * diagram silently shows as a code block, which looks like nothing being wrong at all.
 */
describe('every shipped diagram is valid in its dialect', () => {
  // The old version of this suite checked the samples against stock PlantUML's grammar.
  // That question disappeared with the format: the files are mermaid now, and what matters
  // is that each one declares the dialect it claims and parses as that dialect.
  const files = [
    ...readdirSync('test/fixtures/plant-watering').map((f) => `test/fixtures/plant-watering/${f}`),
    ...readdirSync('samples/layout-cases').map((f) => `samples/layout-cases/${f}`),
  ].filter((f) => /\.(state|seq|activity)\.md$/.test(f));

  it('covers every dynamic sample', () => {
    expect(files.length, 'the glob should be finding files').toBeGreaterThanOrEqual(7);
  });

  const HEADER = { state: 'stateDiagram-v2', seq: 'sequenceDiagram', activity: 'flowchart' };
  const parserFor = { state: parseState, seq: parseSequence, activity: parseActivity };
  const printerFor = { state: printState, seq: printSequence, activity: printActivity };

  for (const path of files) {
    const dialect = (/\.(state|seq|activity)\.md$/.exec(path)![1]) as 'state' | 'seq' | 'activity';

    it(`${path} declares ${HEADER[dialect]} and parses as it`, () => {
      const text = readFileSync(path, 'utf8');
      expect(text, 'a renderer finds the diagram by its fence').toContain('```mermaid');
      expect(text).toContain(HEADER[dialect]);

      const d = parserFor[dialect](text) as { states?: unknown[]; participants?: unknown[]; nodes?: unknown[] };
      const size = (d.states ?? d.participants ?? d.nodes ?? []).length;
      expect(size, 'a sample that parses to nothing is not a sample').toBeGreaterThan(0);
    });

    it(`${path} is stable through print`, () => {
      const once = printerFor[dialect](parserFor[dialect](readFileSync(path, 'utf8')) as never);
      expect(printerFor[dialect](parserFor[dialect](once) as never)).toBe(once);
    });
  }
});

describe('the printers write mermaid, not the old dialect', () => {
  it('an activity writes a decision as a rhombus and a proposed edge as a dotted arrow', () => {
    const text = printActivity(parseActivity(readFileSync('test/fixtures/plant-watering/skip-watering-decision.activity.md', 'utf8')));
    expect(text).toContain('RainDecision{Rain forecast?}');
    expect(text).toContain('-.->');
    expect(text, 'no PlantUML stereotype survives').not.toContain('<<decision>>');
  });

  it('a sequence writes a proposed message as the dashed arrow mermaid provides', () => {
    const text = printSequence(parseSequence(readFileSync('test/fixtures/plant-watering/skip-watering-on-rain.seq.md', 'utf8')));
    expect(text).toContain('-->>');
    expect(text).not.toContain('..>');
  });

  it('a state machine marks a proposed transition with a comment, since mermaid has no dashed form', () => {
    const text = printState(parseState(readFileSync('test/fixtures/plant-watering/watering-controller.state.md', 'utf8')));
    expect(text).toContain('%% proposed');
    expect(text).not.toContain('-[dashed]->');
  });
});
