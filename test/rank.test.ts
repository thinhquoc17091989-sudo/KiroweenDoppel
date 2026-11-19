import { describe, expect, it } from 'vitest';
import { rankByLongestPath, tightenSources } from '../src/core/rank';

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

/**
 * Tightening sources.
 *
 * Longest-path ranking puts every source in column 0, because that is what "longest path
 * from a source" means when you are one. On a real proposal that stranded a redirect
 * endpoint beside an unrelated form, three columns from the only thing it talks to, with a
 * long line crossing everything between — while stock Mermaid, which ranks by minimising
 * edge length, drew it in the obvious place. Stock Mermaid read better, so this closes that
 * particular gap.
 */
describe('tightenSources', () => {
  const rank = (ids: string[], edges: Array<{ from: string; to: string }>) =>
    Object.fromEntries(tightenSources(rankByLongestPath(ids, edges), ids, edges));

  it('pulls a source down to just before the one thing it feeds', () => {
    // a -> b -> c, and d -> c. Longest path puts d at 0; it belongs at 1, beside b.
    const r = rank(['a', 'b', 'c', 'd'], [
      { from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'd', to: 'c' },
    ]);
    expect(r).toEqual({ a: 0, b: 1, c: 2, d: 1 });
  });

  it('stops at the earliest thing it feeds, never past it', () => {
    // e feeds both b (rank 1) and c (rank 2); it must stay left of the earlier one.
    const r = rank(['a', 'b', 'c', 'e'], [
      { from: 'a', to: 'b' }, { from: 'b', to: 'c' },
      { from: 'e', to: 'b' }, { from: 'e', to: 'c' },
    ]);
    expect(r['e']).toBe(0);
  });

  it('leaves a node that something feeds exactly where it was', () => {
    const edges = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }];
    expect(rank(['a', 'b', 'c'], edges)).toEqual(Object.fromEntries(rankByLongestPath(['a', 'b', 'c'], edges)));
  });

  it('leaves an island alone rather than inventing a place for it', () => {
    const r = rank(['a', 'b', 'lonely'], [{ from: 'a', to: 'b' }]);
    expect(r['lonely']).toBe(0);
  });

  it('never moves a node backwards', () => {
    // Only forward moves are allowed, so no edge can be reversed by tightening.
    const ids = ['a', 'b', 'c', 'd'];
    const edges = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'd', to: 'c' }];
    const before = rankByLongestPath(ids, edges);
    const after = tightenSources(new Map(before), ids, edges);
    for (const id of ids) expect(after.get(id)!).toBeGreaterThanOrEqual(before.get(id)!);
    for (const e of edges) expect(after.get(e.from)!).toBeLessThan(after.get(e.to)!);
  });

  it('is not confused by a cycle, which has no source to tighten', () => {
    const ids = ['a', 'b'];
    const edges = [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }];
    expect(() => rank(ids, edges)).not.toThrow();
  });
});
