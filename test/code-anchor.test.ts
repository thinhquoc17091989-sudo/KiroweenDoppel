/**
 * A step or state of a behaviour view can name the line of code it is (`%% at:`), so a right-click
 * lands there without guessing from the step's words. Found on the drone's activity views, where half
 * the steps ("First valid sample?" is `if !self.initialised`) were not found, or found on the wrong line.
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse as parseActivity, print as printActivity } from '../src/core/activity.ts';
import { parse as parseState, print as printState } from '../src/core/state.ts';
import { findAnchor } from '../src/core/codemap.ts';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';

const CODE = [
  'impl BatteryMonitor {',
  '    /// Feed a sample.',
  '    pub fn update(&mut self, s: BatterySample, dt: f32) {',
  '        if !s.voltage_v.is_finite() ||',
  '           s.voltage_v <= 0.0 {',
  '            return;',
  '        }',
  '        if !self.initialised {',
  '            self.initialised = true;',
  '        }',
  '    }',
  '}',
].join('\n');

const ACTIVITY = `# battery

\`\`\`mermaid
flowchart TD
  %% id: first-sample
  %% at: if !self.initialised {
  firstSample{First valid sample?}
  %% id: count
  count[Count]
  start((start)) --> firstSample
  firstSample -->|no| count
\`\`\`
`;

describe('a step that names its line of code', () => {
  it('is read from an activity view, and kept when it is printed again', () => {
    const d = parseActivity(ACTIVITY);
    expect(d.nodes.find((n) => n.id === 'first-sample')?.at).toBe('if !self.initialised {');
    expect(d.nodes.find((n) => n.id === 'count')?.at).toBeUndefined();
    expect(parseActivity(printActivity(d)).nodes.find((n) => n.id === 'first-sample')?.at).toBe('if !self.initialised {');
  });
  it('is read from a state machine too', () => {
    const text = '```mermaid\nstateDiagram-v2\n  %% id: idle\n  %% at: Mode::Idle => {\n  state "Idle" as Idle\n  [*] --> Idle\n```\n';
    const s = parseState(text).states.find((x) => x.id === 'idle');
    expect(s?.at).toBe('Mode::Idle => {');
    expect(parseState(printState(parseState(text))).states.find((x) => x.id === 'idle')?.at).toBe('Mode::Idle => {');
  });
});

describe('finding that line in the code', () => {
  const files = [{ path: 'src/sensors/battery/mod.rs', text: CODE }, { path: 'src/other.rs', text: '// if !self.initialised {\nlet x = 1;\n' }];
  it('finds it by its text, whatever the spacing, and says its line', () => {
    expect(findAnchor('if !self.initialised {', files)).toEqual({ path: 'src/sensors/battery/mod.rs', line: 8 });
    expect(findAnchor('if  !self.initialised   {', files)).toEqual({ path: 'src/sensors/battery/mod.rs', line: 8 });
  });
  it('never lands on a comment, and prefers the block\'s own files', () => {
    expect(findAnchor('Feed a sample', files)).toBeNull();
    expect(findAnchor('let x = 1;', files, ['src/sensors/'])).toBeNull();
    expect(findAnchor('let x = 1;', files)).toEqual({ path: 'src/other.rs', line: 2 });
  });
  it('finds nothing for a line that is not there, or too short to mean anything', () => {
    expect(findAnchor('if self.missing {', files)).toBeNull();
    expect(findAnchor('if', files)).toBeNull();
  });
});

describe('the right-click lookup', () => {
  it('uses the step\'s line when it has one, and the old guess when it has not', async () => {
    const root = mkdtempSync(join(tmpdir(), 'doppel-anchor-'));
    mkdirSync(join(root, 'src', 'sensors', 'battery'), { recursive: true });
    mkdirSync(join(root, 'architecture'));
    writeFileSync(join(root, 'src', 'sensors', 'battery', 'mod.rs'), CODE);
    const server = await startDoppel({ root, packageDir: process.cwd(), port: 5615, autoOpen: false });
    try {
      const ask = async (body: object) => (await fetch(`${server.url}api/open-symbol`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ patterns: ['src/sensors/battery/mod.rs'], part: false, ...body }),
      })).json() as Promise<{ path?: string; line?: number }>;
      // The words alone find nothing ("First valid sample?" is no name in the code).
      expect((await ask({ symbol: 'First valid sample?', phrase: 'First valid sample?' })).line).toBeUndefined();
      expect(await ask({ symbol: 'First valid sample?', phrase: 'First valid sample?', at: 'if !self.initialised {' }))
        .toMatchObject({ path: 'src/sensors/battery/mod.rs', line: 8 });
      // A line that is gone falls back to the guess instead of failing.
      expect((await ask({ symbol: 'update', at: 'if gone {' })).line).toBe(3);
    } finally { await server.close(); rmSync(root, { recursive: true, force: true }); }
  }, 30_000);
});

describe('a line that several functions share', () => {
  const TWO = [
    'impl M {',
    '    pub fn percent(&self) -> f32 {',
    '        if !self.initialised {',
    '            return 0.0;',
    '        }',
    '        1.0',
    '    }',
    '    pub fn update(&mut self) {',
    '        if !self.initialised {',
    '            self.initialised = true;',
    '        }',
    '    }',
    '}',
  ].join('\n');
  const files = [{ path: 'src/m.rs', text: TWO }];
  it('lands in the function it names', () => {
    expect(findAnchor('if !self.initialised {', files)?.line).toBe(3);
    expect(findAnchor('update | if !self.initialised {', files)?.line).toBe(9);
    expect(findAnchor('M::update | if !self.initialised {', files)?.line).toBe(9);
  });
  it('lands on the line anyway when the function is not found', () => {
    expect(findAnchor('gone | if !self.initialised {', files)?.line).toBe(3);
  });
});
