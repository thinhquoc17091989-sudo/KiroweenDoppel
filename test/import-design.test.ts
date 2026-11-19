/**
 * Importing a spec's design.
 *
 * A spec design used to be written straight into `architecture/<feature>.md`. That made it a
 * one-shot: the moment anyone approved an element there, the next design iteration was
 * refused outright with "leaving it alone so no decision is lost", and a spec's architecture
 * could never evolve. It also meant Doppel had two review pipelines — one for a chat
 * proposal, one for a spec — that agreed on intent and differed in every mechanism.
 *
 * It now writes the proposals scratchpad, like everything else. These tests pin the two
 * things that buys: a second design becomes a delta against what was approved, and the one
 * thing still worth protecting — somebody else's undecided proposal — is protected.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { planImport } from '../bin/import-design.mjs';
import { parse, print } from '../src/core/mermaid';
import type { Model } from '../src/core/model';

const proposalFor = (title: string, status: 'proposed' | 'approved') => print({
  title,
  elements: [{ id: 'a', kind: 'component', name: 'A', alias: 'A', req: [], desc: 'does a thing', status }],
  links: [], notes: [], groups: [], requirements: [],
} as Model);

describe('planImport', () => {
  it('writes when the scratchpad is empty', () => {
    expect(planImport('link-shortener', '').write).toBe(true);
    expect(planImport('link-shortener', '   ').write).toBe(true);
  });

  it('writes when the scratchpad holds nothing undecided', () => {
    // Everything in it was approved, so there is no pending decision to lose.
    expect(planImport('link-shortener', proposalFor('something-else', 'approved')).write).toBe(true);
  });

  it('replaces an earlier draft of the same design', () => {
    // This is the case the old code could not do at all: designing a feature twice.
    expect(planImport('link-shortener', proposalFor('link-shortener', 'proposed')).write).toBe(true);
  });

  it('matches the diagram name whatever the casing', () => {
    expect(planImport('Link-Shortener', proposalFor('link-shortener', 'proposed')).write).toBe(true);
  });

  it('refuses to bury an undecided proposal for a different diagram', () => {
    const plan = planImport('link-shortener', proposalFor('billing', 'proposed'));
    expect(plan.write).toBe(false);
    // The message has to say what is in the way and what to do, or it reads as a failure.
    expect(plan.why).toContain('billing');
    expect(plan.why).toContain('design.md');
  });
});

describe('what the import produces', () => {
  it('is titled so that approving lands it in the feature diagram', async () => {
    const { modelFromDesign } = await import('../src/core/spec-import');
    const { defaultTarget } = await import('../src/core/paths');
    const design = [
      '# Design', '', '## Architecture', '', '```mermaid', 'flowchart TD',
      '  Api[Shorten API]', '  Store[(Link store)]', '  Api --> Store', '```', '',
      '| Module | Responsibility | Requirements |',
      '|---|---|---|',
      '| Api | Shortens a URL | R1 |',
      '| Store | Keeps the links | R1 |', '',
    ].join('\n');
    const model = modelFromDesign(design, 'link-shortener');
    const written = print(model);

    // The heading is what decides the target, so it has to be the feature, not "proposals".
    expect(parse(written).title).toBe('link-shortener');
    expect(defaultTarget(parse(written).title)).toBe('link-shortener.md');
    // Nothing arrives approved: the whole point is that a person decides first.
    expect(parse(written).elements.every((e) => e.status === 'proposed')).toBe(true);
  });
});
