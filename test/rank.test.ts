import { describe, expect, it } from 'vitest';
import { rankByLongestPath } from '../src/core/rank';

describe('rankByLongestPath', () => {
  it('ranks a chain in order', () => {
    const r = rankByLongestPath(['a', 'b', 'c'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }]);
    expect(r.get('a')).toBe(0);
    expect(r.get('b')).toBe(1);
    expect(r.get('c')).toBe(2);
  });

  it('ranks a node at the depth of its DEEPEST incoming path, not the first one found', () => {
    // a->c (short path) and a->b->c (long path): c must rank 2, not 1.
    const r = rankByLongestPath(['a', 'b', 'c'], [
      { from: 'a', to: 'c' }, { from: 'a', to: 'b' }, { from: 'b', to: 'c' },
    ]);
    expect(r.get('c')).toBe(2);
  });

  it('gives an isolated id rank 0', () => {
    const r = rankByLongestPath(['solo'], []);
    expect(r.get('solo')).toBe(0);
  });

  it('does not infinite-loop on a cycle, and ignores a self-loop', () => {
    const r = rankByLongestPath(['a', 'b'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'a', to: 'a' }]);
    expect(r.get('a')).toBeTypeOf('number');
    expect(r.get('b')).toBeTypeOf('number');
  });

  it('breaks a cycle at the edge that closes it, so the flow still reads forward', () => {
    // A retry loop: a -> b -> c -> a. The loop must be broken at c->a (the edge pointing
    // back at a step already on the path), not somewhere that leaves `a` ranked below the
    // step it leads to — that drew a whole activity diagram upside down.
    const r = rankByLongestPath(['a', 'b', 'c'], [
      { from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' },
    ]);
    expect(r.get('a')).toBe(0);
    expect(r.get('b')).toBe(1);
    expect(r.get('c')).toBe(2);
  });

  it('still takes the longest path when a cycle hangs off the middle of a chain', () => {
    // a -> b -> c -> d, plus c -> b. d is three deep whichever way the loop is broken.
    const r = rankByLongestPath(['a', 'b', 'c', 'd'], [
      { from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'c', to: 'b' },
    ]);
    expect(r.get('d')).toBe(3);
    expect(r.get('b')).toBeLessThan(r.get('c')!);
  });
});
