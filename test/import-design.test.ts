/**
 * Importing a spec's design.
 *
 * A spec design used to be written straight into `architecture/<feature>.md`. That made it a
 * one-shot: the moment anyone approved an element there, the next design iteration was
 * refused outright with "leaving it alone so no decision is lost", and a spec's architecture
 * could never evolve. It also meant Doppelgeist had two review pipelines — one for a chat
 * proposal, one for a spec — that agreed on intent and differed in every mechanism.
 *
 * It now writes the proposals scratchpad, like everything else. These tests pin the two
 * things that buys: a second design becomes a delta against what was approved, and the one
 * thing still worth protecting — somebody else's undecided proposal — is protected.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { askForProposal, designPending, designToImport, offerProposal, planImport } from '../bin/import-design.mjs';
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

describe('designToImport', () => {
  it('finds the design Kiro just saved when the hook passes no path', () => {
    // Kiro runs the hook's command as written, with no file path. Without this every spec
    // design was skipped as "no design document to import", and Kiro called it a success.
    const root = mkdtempSync(join(tmpdir(), 'doppel-design-'));
    try {
      for (const f of ['old-feature', 'door-lock-ecu']) {
        mkdirSync(join(root, '.kiro', 'specs', f), { recursive: true });
        writeFileSync(join(root, '.kiro', 'specs', f, 'design.md'), '# Design');
      }
      const old = join(root, '.kiro', 'specs', 'old-feature', 'design.md');
      utimesSync(old, new Date(2020, 0, 1), new Date(2020, 0, 1));
      expect(designToImport(root, undefined)).toBe(join(root, '.kiro', 'specs', 'door-lock-ecu', 'design.md'));
      expect(designToImport(root, old)).toBe(old);
      expect(designToImport(join(root, 'nowhere'), undefined)).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('designPending', () => {
  it('names a design only when it changed since the last import', () => {
    // The stop hook asks this at the end of every turn; a turn that did not touch the design
    // must not import it, and open the review, again.
    const root = mkdtempSync(join(tmpdir(), 'doppel-pending-'));
    try {
      const dir = join(root, '.kiro', 'specs', 'door-lock');
      mkdirSync(dir, { recursive: true });
      const design = join(dir, 'design.md');
      writeFileSync(design, '# Design');
      expect(designPending(root), 'never imported').toBe(design);

      mkdirSync(join(root, '.doppel'), { recursive: true });
      const record = (at: number) => writeFileSync(join(root, '.doppel', 'spec-import.json'), JSON.stringify({ path: '.kiro/specs/door-lock/design.md', at }));
      record(statSync(design).mtimeMs);
      expect(designPending(root), 'imported as it is').toBeNull();

      utimesSync(design, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
      expect(designPending(root), 'written again since').toBe(design);
      expect(designPending(join(root, 'nowhere'))).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('leaves alone a spec designed long before, in a project never recorded', () => {
    // Doppelgeist's own repo: its spec from mid-November was proposed again at the end of an unrelated turn.
    const root = mkdtempSync(join(tmpdir(), 'doppel-pending-'));
    try {
      const dir = join(root, '.kiro', 'specs', 'review-loop');
      mkdirSync(dir, { recursive: true });
      const design = join(dir, 'design.md');
      writeFileSync(design, '# Design');
      const weeksAgo = new Date(Date.now() - 14 * 24 * 3600_000);
      utimesSync(design, weeksAgo, weeksAgo);
      expect(designPending(root), 'an old design').toBeNull();
      expect(JSON.parse(readFileSync(join(root, '.doppel', 'spec-import.json'), 'utf8')).action).toBe('seen');
      // Written again now: Kiro is changing it, so it is asked for.
      utimesSync(design, new Date(), new Date());
      expect(designPending(root), 'written again').toBe(design);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});


describe('askForProposal', () => {
  it('leaves Kiro the request for the proposal, once per change of the design', () => {
    // At the end of Kiro's turn a changed spec design is not translated: Kiro is asked for the
    // proposal, in Doppelgeist's own format, the way a chat asks for it.
    const root = mkdtempSync(join(tmpdir(), 'doppel-ask-'));
    try {
      const dir = join(root, '.kiro', 'specs', 'door-lock');
      mkdirSync(dir, { recursive: true });
      const design = join(dir, 'design.md');
      writeFileSync(design, '# Design');
      expect(designPending(root)).toBe(design);

      askForProposal(root, design);
      const ask = JSON.parse(readFileSync(join(root, '.doppel', 'ask-kiro.json'), 'utf8'));
      expect(ask.request).toContain('.kiro/specs/door-lock/design.md changed');
      expect(ask.request).toContain('publish_proposal');
      expect(designPending(root), 'asked already for this design').toBeNull();

      utimesSync(design, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
      expect(designPending(root), 'the design changed again').toBe(design);

      // Kiro published the proposal itself after writing the design, as the steering asks.
      writeFileSync(join(root, 'proposals.md'), '# door-lock\n\n```mermaid\nflowchart TD\n  A[Crash Handler]\n```\n');
      utimesSync(join(root, 'proposals.md'), new Date(Date.now() + 9000), new Date(Date.now() + 9000));
      expect(designPending(root), 'published by Kiro: nothing to ask').toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('offerProposal', () => {
  it('offers the reviewer the request for the proposal, never sending it, once per change of the design', async () => {
    // The review server sent the request on its own while Kiro was still drafting the proposal,
    // in a turn with a long pause: it landed in Kiro's chat, and Kiro published anyway.
    const root = mkdtempSync(join(tmpdir(), 'doppel-offer-'));
    try {
      const dir = join(root, '.kiro', 'specs', 'seance-room');
      mkdirSync(dir, { recursive: true });
      const design = join(dir, 'design.md');
      writeFileSync(design, '# Design');
      const offer = offerProposal(root, design);
      expect(offer.feature).toBe('seance-room');
      expect(offer.request).toContain('.kiro/specs/seance-room/design.md changed');
      // Nothing left for anyone to send: the reviewer asks.
      expect(existsSync(join(root, '.doppel', 'ask-kiro.json'))).toBe(false);
      expect(designPending(root), 'offered already for this design').toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
