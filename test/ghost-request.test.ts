/**
 * What Ghost mode asks Kiro (bin/ghost-request.mjs). A sketch from a brief gives what Spec mode gives
 * from the same words: numbered requirements, each served by a block, and a top level of up to ten.
 * The small asks (what comes next, a check, a review) stay small.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { ghostRequest } from '../bin/ghost-request.mjs';

describe('a sketch from the brief', () => {
  const { request } = ghostRequest({ path: 'drafts/queue.md', ask: { kind: 'sketch' } });
  it('asks for numbered requirements, each served by a block', () => {
    expect(request).toMatch(/write its requirements first/);
    expect(request).toMatch(/R1, R2/);
    expect(request).toMatch(/every requirement is served by at least one block/);
  });
  it('sizes the top level as any design: 8 or fewer best, 10 at most', () => {
    expect(request).toMatch(/8 or fewer is best/);
    expect(request).toMatch(/at most 10 blocks/);
  });
  it('leaves the next-blocks ask small', () => {
    expect(ghostRequest({ path: 'drafts/queue.md', ask: { kind: 'next', block: 'Backend' } }).request).toMatch(/at most 3 blocks/);
  });
});
