import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { parse as parseState, print as printState } from '../src/core/state';
import { parse as parseActivity, print as printActivity } from '../src/core/activity';
import { parse as parseSequence, print as printSequence } from '../src/core/sequence';

describe('Kiro-drafted samples parse correctly and round-trip', () => {
  it('watering-controller.state.puml', () => {
    const text = readFileSync('samples/plant-watering/watering-controller.state.puml', 'utf8');
    const d = parseState(text);
    expect(d.states.map((s) => s.id)).toEqual(['idle', 'watering', 'skipped']);
    expect(d.states.find((s) => s.id === 'skipped')).toMatchObject({ status: 'proposed', req: ['R8'] });
    expect(d.states.find((s) => s.id === 'idle')).toMatchObject({ status: 'approved' });
    expect(d.transitions).toHaveLength(6);
    expect(d.transitions.find((t) => t.to === 'skipped')).toMatchObject({ proposed: true, label: 'rain forecast' });
    const once = printState(d);
    expect(printState(parseState(once))).toBe(once); // stable
  });

  it('skip-watering-decision.activity.puml', () => {
    const text = readFileSync('samples/plant-watering/skip-watering-decision.activity.puml', 'utf8');
    const d = parseActivity(text);
    expect(d.nodes.map((n) => n.id)).toEqual(['check-moisture', 'rain-decision', 'skip-watering', 'run-pump']);
    expect(d.nodes.find((n) => n.id === 'rain-decision')).toMatchObject({ kind: 'decision', status: 'proposed' });
    expect(d.edges).toHaveLength(6);
    expect(d.edges.find((e) => e.label === 'yes')).toMatchObject({ proposed: true });
    const once = printActivity(d);
    expect(printActivity(parseActivity(once))).toBe(once);
  });

  it('skip-watering-on-rain.seq.puml', () => {
    const text = readFileSync('samples/plant-watering/skip-watering-on-rain.seq.puml', 'utf8');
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
 * Every shipped .puml has to render in stock PlantUML, not just in Doppel. An architecture
 * file lives in git and gets pasted into whatever viewer the reader already has; one that
 * only this tool can open is worth less than the syntax it bought.
 *
 * Two constructs broke that, both found by running the real PlantUML jar over these files:
 *  - `action` / `decision` keywords, which exist in no PlantUML diagram type (the activity
 *    dialect now writes PlantUML state syntax with a `<<decision>>` stereotype instead);
 *  - `..>`, which is a COMPONENT-diagram arrow and is rejected outright in a state,
 *    activity or sequence diagram (`-[dashed]->` there, `-->` in a sequence).
 *
 * This is a cheap textual guard, not a renderer. It cannot prove a file is valid PlantUML —
 * only re-running the jar does that — but it does stop the two specific constructs that
 * were wrong from coming back, which is what a regression test is for.
 */
describe('shipped diagrams stay readable by stock PlantUML', () => {
  const dynamic = [
    ...readdirSync('samples/plant-watering').map((n) => `samples/plant-watering/${n}`),
    ...readdirSync('samples/layout-cases').map((n) => `samples/layout-cases/${n}`),
  ].filter((p) => /\.(state|seq|activity)\.puml$/.test(p));

  it('covers every dynamic sample', () => {
    expect(dynamic.length, 'the glob should be finding files').toBeGreaterThanOrEqual(7);
  });

  for (const path of dynamic) {
    it(`${path} uses no construct PlantUML rejects`, () => {
      const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter((l) => !l.trim().startsWith("'"));
      const bad = lines.filter((l) => /\.\.>/.test(l) || /^\s*(action|decision)\s/.test(l));
      expect(bad, `these lines would be a syntax error outside Doppel:\n${bad.join('\n')}`).toEqual([]);
    });
  }
});

describe('the printers never write those constructs either', () => {
  it('activity writes state syntax with a decision stereotype and a dashed arrow', () => {
    const out = printActivity(parseActivity(readFileSync('samples/plant-watering/skip-watering-decision.activity.puml', 'utf8')));
    expect(out).toContain('state "Rain forecast?" as RainDecision <<decision>>');
    expect(out).toContain('-[dashed]->');
    expect(out).not.toContain('..>');
    expect(out).not.toMatch(/^\s*(action|decision)\s/m);
  });

  it('a sequence writes a proposed message as PlantUML\'s own dashed arrow', () => {
    const out = printSequence(parseSequence(readFileSync('samples/plant-watering/skip-watering-on-rain.seq.puml', 'utf8')));
    expect(out).toContain('-->');
    expect(out).not.toContain('..>');
  });

  it('a state machine writes a proposed transition as a dashed arrow', () => {
    const out = printState(parseState(readFileSync('samples/plant-watering/watering-controller.state.puml', 'utf8')));
    expect(out).toContain('-[dashed]->');
    expect(out).not.toContain('..>');
  });
});
