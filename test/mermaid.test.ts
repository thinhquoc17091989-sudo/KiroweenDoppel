/**
 * The architecture format: markdown holding a Mermaid flowchart and an attributes table.
 *
 * The property that matters most is that the two halves never disagree, because nothing is
 * written twice: the flowchart says what exists and what each thing IS, the table says what
 * each is responsible for and whether anyone approved it. These tests pin that split, and
 * the round trip, because every other part of Doppel reads a Model that came through here.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parse, print, idFromKey } from '../src/core/mermaid';
import type { ElementKind, Model } from '../src/core/model';

const doc = (body: string[]) => ['# test', '', '```mermaid', 'flowchart TD', ...body, '```', ''].join('\n');

const withTable = (body: string[], rows: string[]) => [
  doc(body),
  '| Element | Responsibility | Requirements | Status |',
  '|---|---|---|---|',
  ...rows, '',
].join('\n');

describe('shapes carry the kind', () => {
  it('reads all six, and nothing else is needed to say what a thing is', () => {
    const m = parse(doc([
      '  Engine[Engine]',
      '  Reading([Reading])',
      '  Screen[/Dashboard/]',
      '  Store[(Readings)]',
      '  Weather[[Weather API]]',
      '  Events>Changes]',
    ]));
    expect(m.elements.map((e) => [e.id, e.kind])).toEqual([
      ['engine', 'component'], ['reading', 'interface'], ['screen', 'ui'],
      ['store', 'store'], ['weather', 'external'], ['events', 'queue'],
    ]);
  });

  it('does not read [[external]] as an ordinary box', () => {
    // The longest opener must be tried first, or the distinction is lost silently while
    // the file still looks like it parsed correctly.
    expect(parse(doc(['  W[[Weather]]'])).elements[0]!.kind).toBe('external');
    expect(parse(doc(['  S[(Store)]'])).elements[0]!.kind).toBe('store');
  });
});

describe('the table carries the attributes', () => {
  it('joins rows to nodes by the key the diagram uses', () => {
    const m = parse(withTable(['  Pump[Pump driver]'], ['| Pump | Drives the relay | R2 R5 | approved |']));
    expect(m.elements[0]).toMatchObject({
      id: 'pump', name: 'Pump driver', desc: 'Drives the relay', req: ['R2', 'R5'], status: 'approved',
    });
  });

  it('treats anything not marked approved as still awaiting a decision', () => {
    const m = parse(withTable(['  A[A]', '  B[B]'], ['| A | x |  | approved |', '| B | y |  |  |']));
    expect(m.elements.map((e) => e.status)).toEqual(['approved', 'proposed']);
  });

  it('keeps an element the table names but the diagram never drew', () => {
    const m = parse(withTable(['  A[A]'], ['| A | drawn |  | approved |', '| B | only in the table | R1 | approved |']));
    expect(m.elements.map((e) => e.id)).toEqual(['a', 'b']);
    expect(m.elements[1]!.desc).toBe('only in the table');
  });
});

describe('links and notes', () => {
  it('reads a label, and a dotted arrow as a proposed link', () => {
    const m = parse(doc(['  A[A] -->|reads| B[B]', '  A -.-> C[C]']));
    expect(m.links).toEqual([
      { from: 'a', to: 'b', label: 'reads', proposed: false },
      { from: 'a', to: 'c', label: '', proposed: true },
    ]);
  });

  it('declares both ends of an edge, with their shapes', () => {
    const m = parse(doc(['  Svc[Service] --> DB[(Store)]']));
    expect(m.elements.map((e) => [e.name, e.kind])).toEqual([['Service', 'component'], ['Store', 'store']]);
  });

  it('carries a note as a comment, which mermaid ignores and we do not', () => {
    const m = parse(doc(['  A[A]', '  %% note right of A: keeps 30 days']));
    expect(m.notes).toEqual([{ target: 'a', side: 'right', lines: ['keeps 30 days'] }]);
  });
});

describe('identity', () => {
  it('derives an id from the key, so a rename of the label keeps it', () => {
    expect(idFromKey('KanaData')).toBe('kana-data');
    const before = parse(doc(['  KanaData[Kana tables]']));
    const after = parse(doc(['  KanaData[Kana tables and romaji]']));
    expect(after.elements[0]!.id).toBe(before.elements[0]!.id);
  });

  it('lets an explicit id outlive a change of key', () => {
    const m = parse(doc(['  %% id: pump-driver', '  Pump[Pump]']));
    expect(m.elements[0]!.id).toBe('pump-driver');
  });

  it('writes the id only when the key would not produce it', () => {
    const plain = print({ title: 't', elements: [{ id: 'pump', kind: 'component', name: 'Pump', alias: 'Pump', req: [], desc: '', status: 'proposed' }], links: [], notes: [], groups: [] });
    expect(plain).not.toContain('%% id:');
    const renamed = print({ title: 't', elements: [{ id: 'old-id', kind: 'component', name: 'Pump', alias: 'Pump', req: [], desc: '', status: 'proposed' }], links: [], notes: [], groups: [] });
    expect(renamed).toContain('%% id: old-id');
  });
});

describe('round trip', () => {
  const kinds: ElementKind[] = ['component', 'interface', 'ui', 'store', 'external', 'queue'];
  const element = fc.record({
    key: fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,11}$/),
    name: fc.stringMatching(/^[A-Za-z0-9 ]{1,28}$/),
    kind: fc.constantFrom(...kinds),
    desc: fc.stringMatching(/^[A-Za-z0-9 ,.]{0,40}$/),
    req: fc.array(fc.stringMatching(/^R[0-9]{1,2}$/), { maxLength: 3 }),
    status: fc.constantFrom('proposed' as const, 'approved' as const, 'modified' as const),
  });

  it('survives print then parse, for any diagram', () => {
    // Unique by ID, not by key: `o` and `O` are two different mermaid keys that mean the
    // same element, and a model holding both has two elements with one identity, which is
    // not a diagram anyone can write — the id IS the element. Generating one and calling
    // the mismatch a round-trip failure tested the generator, not the format.
    fc.assert(fc.property(fc.uniqueArray(element, { selector: (e) => idFromKey(e.key), maxLength: 6 }), (raw) => {
      const model: Model = {
        title: 'round-trip',
        elements: raw.map((e) => ({
          id: idFromKey(e.key), kind: e.kind, name: e.name.trim() || e.key,
          alias: e.key, req: e.req, desc: e.desc.trim(), status: e.status,
        })),
        links: [],
        notes: [],
        groups: [],
      };
      const back = parse(print(model));
      expect(back.elements).toEqual(model.elements);
    }), { numRuns: 200 });
  });

  it('keeps links and their direction through a round trip', () => {
    const m = parse(doc(['  A[A] -->|one| B[B]', '  B -.->|two| C[C]']));
    expect(parse(print(m)).links).toEqual(m.links);
  });
});

/**
 * Subsystems. The grouping is the design's own statement about which parts belong together,
 * written as a mermaid `subgraph` so it survives in any mermaid renderer and is not a guess
 * Doppel makes afterwards. These tests pin that it is read, written and round-tripped.
 */
describe('groups', () => {
  it('reads a subgraph as a group of the elements declared inside it', () => {
    const m = parse(doc([
      '  Gateway[Gateway]',
      '  subgraph ordering[Order handling]',
      '    OrderService[Order service]',
      '    OrderStore[(Order store)]',
      '  end',
    ]));
    expect(m.groups).toEqual([
      { id: 'ordering', name: 'Order handling', members: ['order-service', 'order-store'] },
    ]);
    // Grouping changes nothing about what exists, only about how it reads.
    expect(m.elements.map((e) => e.id)).toEqual(['gateway', 'order-service', 'order-store']);
  });

  it('falls back to the key when a subgraph carries no label', () => {
    const m = parse(doc(['  subgraph Ordering', '    A[A]', '  end']));
    expect(m.groups).toEqual([{ id: 'ordering', name: 'Ordering', members: ['a'] }]);
  });

  it('leaves groups empty for a file that never grouped anything', () => {
    expect(parse(doc(['  A[A] --> B[B]'])).groups).toEqual([]);
  });

  it('drops a subgraph that declares nothing, rather than carrying an empty frame', () => {
    expect(parse(doc(['  A[A]', '  subgraph empty[Empty]', '  end'])).groups).toEqual([]);
  });

  it('survives a round trip, and keeps ungrouped elements where they were', () => {
    const text = doc([
      '  Gateway[Gateway]',
      '  subgraph ordering[Order handling]',
      '    OrderService[Order service]',
      '  end',
      '  Reporting[Reporting]',
      '  Gateway --> OrderService',
    ]);
    const once = parse(text);
    const twice = parse(print(once));
    expect(twice.groups).toEqual(once.groups);
    expect(twice.elements.map((e) => e.id)).toEqual(once.elements.map((e) => e.id));
    // Printing is idempotent, so approving a grouped file produces no churn in the diff.
    expect(print(twice)).toEqual(print(once));
  });

  it('writes the subgraph where its first member stood', () => {
    const printed = print(parse(doc([
      '  Gateway[Gateway]',
      '  subgraph ordering[Order handling]',
      '    OrderService[Order service]',
      '  end',
    ])));
    const lines = printed.split('\n').map((l) => l.trim());
    expect(lines.indexOf('Gateway[Gateway]')).toBeLessThan(lines.indexOf('subgraph ordering[Order handling]'));
  });
});
