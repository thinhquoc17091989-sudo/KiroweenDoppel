/**
 * When one diagram is too big to review.
 *
 * The cases are not invented: they are what Kiro actually wrote when given one paragraph about an
 * application (samples/kiro-trials). The numbers they pin were measured, not chosen: up to a dozen
 * blocks everything stayed readable, and past that it depended on how branching the design was.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIMITS, needsSplit, reviewability } from '../src/core/limits';
import { parse } from '../src/core/mermaid';
import { levelOfTarget, defaultTarget } from '../src/core/paths';
import { splitProposals, withoutProposal } from '../src/core/proposals';
import type { Model } from '../src/core/model';

const trial = (name: string): Model => parse(readFileSync(`samples/kiro-trials/${name}.md`, 'utf8'));
const codes = (m: Model, level = 1) => reviewability(m, level).issues.map((i) => i.code);

describe('real proposals, read in full', () => {
  it('reads every link of a design drawn as chains', () => {
    // Fifteen blocks and fifteen links. Before chains were understood this read four.
    const m = trial('checkout');
    expect(m.elements).toHaveLength(15);
    expect(m.links.length).toBe(15);
  });

  it('reads requirements written without a colon', () => {
    // "- R1 Rider requests a ride": Kiro writes this as often as "- R1: ...".
    const m = trial('rides');
    expect(m.requirements.length).toBe(10);
    expect(m.requirements[0]).toEqual({ id: 'R1', text: 'Rider requests a ride from a pickup point to a destination.' });
  });
});

describe('what is small enough', () => {
  it('lets a small design through untouched', () => {
    const r = reviewability(trial('plants'), 1);
    expect(r.blocks).toBe(10);
    expect(needsSplit(r)).toBe(false);
  });

  it('says a design over the block limit has to be split, and says how', () => {
    const r = reviewability(trial('rides'), 1);
    expect(r.blocks).toBeGreaterThan(LIMITS.blocks);
    expect(needsSplit(r)).toBe(true);
    const msg = r.issues.find((i) => i.code === 'too-many-blocks')!.message;
    expect(msg).toContain('18 blocks');
    expect(msg).toContain('own diagram');
  });

  it('calls the worst real case tangled as well as big', () => {
    const r = reviewability(trial('learning'), 1);
    expect(r.crossings).toBeGreaterThan(50);
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['too-many-blocks', 'too-many-subsystems', 'tangled']));
  });

  it('flags too many framed subsystems on one diagram', () => {
    expect(codes(trial('learning'))).toContain('too-many-subsystems');
    expect(codes(trial('plants'))).not.toContain('too-many-subsystems');
  });

  it('holds an overview to fewer blocks than an ordinary diagram', () => {
    // Each block of an overview is a whole subsystem, so fewer fit.
    const ten: Model = { ...parse('# o\n\n```mermaid\nflowchart TD\n' + Array.from({ length: 10 }, (_, i) => `  %% detail: o/part${i}\n  P${i}[Part ${i}]`).join('\n') + '\n```\n') };
    expect(ten.elements.every((e) => e.detail)).toBe(true);
    expect(codes(ten)).toContain('too-many-blocks');
    // The same ten blocks without drill-downs are an ordinary diagram: they fit, with a note that
    // 8 or fewer is easier to follow.
    const plain: Model = { ...ten, elements: ten.elements.map(({ detail, ...e }) => e) };
    const r = reviewability(plain, 1);
    expect(needsSplit(r)).toBe(false);
    expect(r.issues.find((i) => i.code === 'too-many-blocks')?.verdict).toBe('warn');
  });

  it('says nothing about size at 8 blocks or fewer', () => {
    const eight: Model = parse('# e\n\n```mermaid\nflowchart TD\n' + Array.from({ length: LIMITS.goodBlocks }, (_, i) => `  P${i}[Part ${i}]`).join('\n') + '\n```\n');
    expect(codes(eight)).not.toContain('too-many-blocks');
  });

  it('refuses a fourth level, and says the feature is what is too big', () => {
    const r = reviewability(trial('plants'), LIMITS.levels + 1);
    const msg = r.issues.find((i) => i.code === 'too-deep')!.message;
    expect(needsSplit(r)).toBe(true);
    expect(msg).toContain('split the feature');
  });

  it('does not ask for a split at the deepest level, because there is nowhere left to split to', () => {
    const r = reviewability(trial('rides'), LIMITS.levels);
    const msg = r.issues.find((i) => i.code === 'too-many-blocks')!.message;
    expect(msg).toContain('feature itself is too big');
  });

  it('notices a block that opens into a diagram nobody wrote', () => {
    const m = parse('# o\n\n```mermaid\nflowchart TD\n  %% detail: o/billing\n  Bill[Billing]\n  Web[/Web/]\n  Web --> Bill\n```\n');
    expect(reviewability(m, 1, new Set(['o'])).issues.map((i) => i.code)).toContain('missing-detail');
    expect(reviewability(m, 1, new Set(['o', 'o/billing'])).issues.map((i) => i.code)).not.toContain('missing-detail');
  });

  it('only mentions missing requirements as a warning, never as a reason to split', () => {
    // checkout states none and tags none, though the steering asks for both.
    const r = reviewability(trial('checkout'), 1);
    const issue = r.issues.find((i) => i.code === 'no-requirements');
    expect(issue?.verdict).toBe('warn');
  });
});

describe('levels', () => {
  it('are how deep the diagram sits', () => {
    expect(levelOfTarget('ride-hailing.md')).toBe(1);
    expect(levelOfTarget('ride-hailing/matching.md')).toBe(2);
    expect(levelOfTarget('ride-hailing/matching/surge.md')).toBe(3);
  });

  it('come straight from the heading a proposal is written under', () => {
    expect(defaultTarget('ride-hailing/matching')).toBe('ride-hailing/matching.md');
    expect(defaultTarget('Ride Hailing / Surge Pricing')).toBe('ride-hailing/surge-pricing.md');
    expect(defaultTarget('proposals')).toBe('architecture.md');
  });
});

describe('a proposals file with several diagrams', () => {
  const diagram = (title: string) => `# ${title}\n\n\`\`\`mermaid\nflowchart TD\n  A[A] --> B[B]\n\`\`\`\n`;
  const file = [diagram('shop'), diagram('shop/orders'), diagram('shop/orders/refunds')].join('\n');

  it('splits at each heading, and each heading is where its diagram lands', () => {
    expect(splitProposals(file).map((d) => defaultTarget(d.title))).toEqual(['shop.md', 'shop/orders.md', 'shop/orders/refunds.md']);
  });

  it('leaves a file with one heading exactly as it was', () => {
    const docs = splitProposals(diagram('only'));
    expect(docs).toHaveLength(1);
    expect(parse(docs[0]!.text).elements).toHaveLength(2);
  });

  it('does not mistake a # inside a code fence for a new diagram', () => {
    const tricky = '# real\n\n```mermaid\nflowchart TD\n  %% # not a heading\n  A[A]\n```\n';
    expect(splitProposals(tricky)).toHaveLength(1);
  });

  it('does not treat the empty scratchpad as a proposal', () => {
    expect(splitProposals('# Nothing proposed\n\nJust words, no diagram.\n')).toEqual([]);
  });

  it('removes one approved diagram and leaves the rest waiting', () => {
    const rest = withoutProposal(file, 'shop')!;
    expect(splitProposals(rest).map((d) => d.title)).toEqual(['shop/orders', 'shop/orders/refunds']);
  });

  it('returns null once the last one is approved, so the scratchpad can go back', () => {
    expect(withoutProposal(diagram('only'), 'only')).toBeNull();
  });
});

describe('splitting a real design into levels', () => {
  // The same eighteen blocks Kiro drew as one tangle, split the way the steering says to.
  // Hand-written, to prove the format and the limits agree about what "split" looks like.
  const text = readFileSync('samples/split-example/ride-hailing-levels.md', 'utf8');
  const docs = splitProposals(text);
  const read = docs.map((d) => ({ target: defaultTarget(d.title).replace(/\.md$/, ''), model: parse(d.text) }));
  const known = new Set(read.map((d) => d.target));

  it('is three diagrams, one per level the headings imply', () => {
    expect(read.map((d) => [d.target, levelOfTarget(d.target)])).toEqual([
      ['ride-hailing', 1], ['ride-hailing/trip-booking', 2], ['ride-hailing/pricing-and-payments', 2],
    ]);
  });

  it('is accepted at every level', () => {
    for (const d of read) {
      const r = reviewability(d.model, levelOfTarget(d.target), known);
      expect(needsSplit(r), `${d.target}: ${r.issues.map((i) => i.message).join(' | ')}`).toBe(false);
    }
  });

  it('leaves each diagram well inside the limits, where the single diagram was far outside', () => {
    const single = reviewability(trial('rides'), 1);
    const worst = Math.max(...read.map((d) => reviewability(d.model, levelOfTarget(d.target), known).crossings));
    expect(single.crossings).toBeGreaterThan(40);
    // The measured result: 49 crossings in one diagram, at most a handful in any of three.
    expect(worst).toBeLessThanOrEqual(LIMITS.crossings);
    expect(worst).toBeLessThan(single.crossings / 4);
  });

  it('loses no block of the original design', () => {
    const original = new Set(trial('rides').elements.map((e) => e.name));
    const split = new Set(read.flatMap((d) => d.model.elements.map((e) => e.name)));
    const missing = [...original].filter((n) => !split.has(n) && !['Trip API', 'Driver matcher'].includes(n));
    // only the names the two designs spell differently are excused; everything else must survive
    expect(missing).toEqual([]);
  });

  it('points every subsystem block at a diagram that exists', () => {
    const overview = read[0]!.model;
    const links = overview.elements.filter((e) => e.detail).map((e) => e.detail!);
    expect(links).toEqual(['ride-hailing/trip-booking', 'ride-hailing/pricing-and-payments']);
    for (const l of links) expect(known.has(l), `${l} is not written`).toBe(true);
  });

  it('carries the requirement statements on the overview only, as the steering asks', () => {
    expect(read[0]!.model.requirements).toHaveLength(10);
    expect(read[1]!.model.requirements).toHaveLength(0);
    // yet every block below still says which requirement it serves
    expect(read[1]!.model.elements.every((e) => e.req.length > 0)).toBe(true);
  });
});
