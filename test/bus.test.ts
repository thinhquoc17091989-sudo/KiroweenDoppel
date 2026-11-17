/**
 * Buses merge a fan of links into one trunk, in the view only.
 *
 * The property that matters is that merging never changes what the architecture says: the
 * model is untouched, every endpoint still appears, and anything carrying its own meaning —
 * a label, a different status — is left as a line of its own.
 */
import { describe, expect, it } from 'vitest';
import { buses, bundled } from '../src/core/bus';
import { arrangeAll } from '../src/core/layout';
import { parse as parseArch } from '../src/core/mermaid';

const fan = (n: number, extra: string[] = []) => parseArch([
  '# fan', '', '```mermaid', 'flowchart TD',
  '  Hub[Gateway]',
  ...Array.from({ length: n }, (_, i) => `  S${i}[Service ${i}]`),
  ...Array.from({ length: n }, (_, i) => `  Hub --> S${i}`),
  ...extra,
  '```', '',
].join('\n'));

describe('buses', () => {
  it('merges a wide fan out of one hub', () => {
    const m = fan(6);
    const list = buses(m, arrangeAll(m));
    expect(list).toHaveLength(1);
    expect(list[0]!.hub).toBe('hub');
    expect(list[0]!.direction).toBe('out');
    expect(list[0]!.peers).toHaveLength(6);
  });

  it('leaves a narrow fan as plain lines', () => {
    const m = fan(2);
    expect(buses(m, arrangeAll(m))).toEqual([]);
  });

  it('merges a fan arriving at one hub', () => {
    const m = parseArch([
      '# into', '', '```mermaid', 'flowchart TD',
      '  A[A]', '  B[B]', '  C[C]', '  D[D]',
      '  Store[(Store)]',
      '  A --> Store', '  B --> Store', '  C --> Store', '  D --> Store',
      '```', '',
    ].join('\n'));
    const list = buses(m, arrangeAll(m));
    expect(list).toHaveLength(1);
    expect(list[0]!.direction).toBe('in');
    expect(list[0]!.hub).toBe('store');
    expect(list[0]!.peers.sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never bundles a labelled link, because a trunk cannot carry its label', () => {
    const m = parseArch([
      '# labelled', '', '```mermaid', 'flowchart TD',
      '  Hub[Hub]', '  A[A]', '  B[B]', '  C[C]',
      '  Hub --> A', '  Hub --> B', '  Hub -->|on failure| C',
      '```', '',
    ].join('\n'));
    // Only two links are eligible, which is under the threshold: nothing merges.
    expect(buses(m, arrangeAll(m))).toEqual([]);
  });

  it('never mixes proposed and approved links in one trunk', () => {
    const m = parseArch([
      '# mixed', '', '```mermaid', 'flowchart TD',
      '  Hub[Hub]', '  A[A]', '  B[B]', '  C[C]',
      '  Hub --> A', '  Hub --> B', '  Hub -.-> C',
      '```', '',
    ].join('\n'));
    expect(buses(m, arrangeAll(m))).toEqual([]);
  });

  it('draws every link exactly once across all buses', () => {
    const m = parseArch([
      '# two hubs', '', '```mermaid', 'flowchart TD',
      '  A[A]', '  B[B]', '  C[C]', '  D[D]',
      '  W[(W)]', '  X[(X)]',
      '  A --> W', '  B --> W', '  C --> W', '  D --> W',
      '  A --> X', '  B --> X', '  C --> X', '  D --> X',
      '```', '',
    ].join('\n'));
    const list = buses(m, arrangeAll(m));
    const all = list.flatMap((b) => b.links);
    expect(new Set(all).size, 'no link is in two buses').toBe(all.length);
    expect(bundled(list).size).toBe(all.length);
  });

  it('picks the same buses every time', () => {
    const m = fan(5);
    const layout = arrangeAll(m);
    expect(buses(m, layout)).toEqual(buses(m, layout));
  });

  it('leaves the model alone', () => {
    const m = fan(6);
    const before = JSON.stringify(m);
    buses(m, arrangeAll(m));
    expect(JSON.stringify(m)).toBe(before);
  });
});
