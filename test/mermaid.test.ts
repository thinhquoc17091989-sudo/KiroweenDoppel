/**
 * The architecture format: markdown holding a Mermaid flowchart and an attributes table.
 *
 * The property that matters most is that the two halves never disagree, because nothing is
 * written twice: the flowchart says what exists and what each thing IS, the table says what
 * each is responsible for and whether anyone approved it. These tests pin that split, and
 * the round trip, because every other part of Doppelgeist reads a Model that came through here.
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
    const plain = print({ title: 't', elements: [{ id: 'pump', kind: 'component', name: 'Pump', alias: 'Pump', req: [], desc: '', status: 'proposed' }], links: [], notes: [], groups: [], requirements: [] });
    expect(plain).not.toContain('%% id:');
    const renamed = print({ title: 't', elements: [{ id: 'old-id', kind: 'component', name: 'Pump', alias: 'Pump', req: [], desc: '', status: 'proposed' }], links: [], notes: [], groups: [], requirements: [] });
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
        requirements: [],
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
 * Doppelgeist makes afterwards. These tests pin that it is read, written and round-tripped.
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

/**
 * Table rows the diagram never drew.
 *
 * This is from a real corrupted file. Kiro drew `ShortenApi[Shorten API]` and wrote the
 * table row as `src/shorten-api.ts`, the way the code would name it. Every row therefore
 * matched no node, and the parser invented an element per row using the row's text as a
 * mermaid key — so approving produced `src/shorten-api.ts[src/shorten-api.ts]`, which is
 * not valid mermaid and rendered nowhere, while the real elements kept blank descriptions
 * and sat beside phantom twins that held them.
 */
describe('a table row with no node of its own', () => {
  const withRows = (rows: string[]) => parse([
    '# shortener', '', '```mermaid', 'flowchart TD',
    '  SubmitForm[/Submit form/]',
    '  ShortenApi[Shorten API]',
    '  SubmitForm --> ShortenApi',
    '```', '',
    '| Element | Responsibility | Requirements | Status |',
    '|---|---|---|---|',
    ...rows, '',
  ].join('\n'));

  it('never adopts a key mermaid could not write back out', () => {
    const m = withRows(['| src/shorten-api.ts | Validates the URL | R1 | proposed |']);
    for (const e of m.elements) {
      expect(e.alias, `${e.alias} must be a legal mermaid key`).toMatch(/^[A-Za-z0-9_]+$/);
    }
  });

  it('moves the responsibility onto the element the row actually names', () => {
    const m = withRows([
      '| src/submit-form.ts | Collects a pasted URL | R1 | proposed |',
      '| src/shorten-api.ts | Validates the URL | R1 R4 | proposed |',
    ]);
    expect(m.elements).toHaveLength(2);
    expect(m.elements.find((e) => e.alias === 'ShortenApi')!.desc).toBe('Validates the URL');
    expect(m.elements.find((e) => e.alias === 'ShortenApi')!.req).toEqual(['R1', 'R4']);
    expect(m.elements.find((e) => e.alias === 'SubmitForm')!.desc).toBe('Collects a pasted URL');
  });

  it('still keeps a row that names an element the diagram forgot to draw', () => {
    // A legal key is a real omission, not a second name for something already there.
    const m = withRows(['| Reporting | Answers questions about past links | R5 | proposed |']);
    expect(m.elements.map((e) => e.alias)).toContain('Reporting');
    expect(m.elements.find((e) => e.alias === 'Reporting')!.desc).toBe('Answers questions about past links');
  });

  it('drops a row that names nothing, rather than inventing a block for it', () => {
    // `(external)` was a real row. It says nothing about which element it means, so there
    // is no honest way to place it — and a block called "(external)" is worse than none.
    const m = withRows(['| (external) | Opens a short URL | R2 | proposed |']);
    expect(m.elements).toHaveLength(2);
    expect(m.elements.map((e) => e.name)).not.toContain('(external)');
  });

  it('round-trips into something mermaid can read again', () => {
    const once = withRows(['| src/shorten-api.ts | Validates the URL | R1 | proposed |']);
    const printed = print(once);
    expect(printed).not.toContain('src/shorten-api.ts[');
    expect(parse(printed).elements.map((e) => e.alias)).toEqual(['SubmitForm', 'ShortenApi']);
  });
});

/**
 * Requirement statements.
 *
 * Elements have always carried requirement ids. `R2` is enough to trace with and not enough
 * to review with — it tells a reader nothing about whether the thing in front of them
 * satisfies it. The sentences were written in the proposal and thrown away on approve, so
 * the approved architecture could say what it was FOR only in a code nobody holds in their
 * head. These pin that they survive, in both shapes a design is written in.
 */
describe('requirement statements', () => {
  const body = ['```mermaid', 'flowchart TD', '  A[A]', '```', ''];

  it('reads the prose list an agent naturally writes', () => {
    const m = parse(['# f', '', 'Requirements:', '',
      '- R1: A person pastes a long URL and gets a short URL back.',
      '- R2: Visiting the short URL redirects to the long URL.', '', ...body].join('\n'));
    expect(m.requirements).toEqual([
      { id: 'R1', text: 'A person pastes a long URL and gets a short URL back.' },
      { id: 'R2', text: 'Visiting the short URL redirects to the long URL.' },
    ]);
  });

  it('reads an em dash or a hyphen as the separator', () => {
    const m = parse(['# f', '', '- R1 — pastes a URL', '* R2 - follows it', '', ...body].join('\n'));
    expect(m.requirements.map((r) => r.text)).toEqual(['pastes a URL', 'follows it']);
  });

  it('is not fooled by an ordinary bulleted list', () => {
    const m = parse(['# f', '', 'Notes:', '', '- Rewrite this later: it is a draft',
      '- Really: the store should be SQLite', '', ...body].join('\n'));
    expect(m.requirements).toEqual([]);
  });

  it('does not mistake the element table for a requirements table', () => {
    const m = parse(['# f', '', ...body,
      '| Element | Responsibility | Requirements | Status |',
      '|---|---|---|---|',
      '| A | does a thing | R1 R2 | proposed |', ''].join('\n'));
    expect(m.requirements).toEqual([]);
    expect(m.elements[0]!.req).toEqual(['R1', 'R2']);
  });

  it('reads the table Kiro writes, led by Id, as well as its own', () => {
    // Word for word from two evaluated apps, whose statements were all lost on approval.
    const m = parse(['# f', '', 'Requirements:', '', '| Id | Requirement |', '|---|---|',
      '| R1 | Customers see online which equipment is available at which depot |',
      '| R2 | Customers book equipment for dates; a machine can never be double-booked |', '', ...body,
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| A | does a thing | R1 R2 | proposed |', ''].join('\n'));
    expect(m.requirements.map((r) => r.id)).toEqual(['R1', 'R2']);
    expect(m.requirements[1]!.text).toMatch(/never be double-booked/);
    expect(parse(['# f', '', '| # | Description | Priority |', '|:--|:--|:--|', '| R3 | Late fees | must |', '', ...body].join('\n'))
      .requirements).toEqual([{ id: 'R3', text: 'Late fees' }]);
    // A table led by an id column that holds no requirement ids is something else.
    expect(parse(['# f', '', '| Id | Description |', '|---|---|', '| booking | takes bookings |', '', ...body].join('\n')).requirements).toEqual([]);
  });

  it('survives a round trip, as a table', () => {
    const once = parse(['# f', '', '- R1: A person pastes a long URL.', '', ...body].join('\n'));
    const printed = print(once);
    expect(printed).toContain('| Requirement | Statement |');
    expect(parse(printed).requirements).toEqual(once.requirements);
    // Printing is idempotent: approving twice must not grow the file.
    expect(print(parse(printed))).toBe(printed);
  });

  it('keeps a requirement nothing serves, because that is the gap worth seeing', () => {
    const m = parse(['# f', '', '- R9: Links expire after 30 days.', '', ...body].join('\n'));
    expect(m.requirements).toHaveLength(1);
    expect(m.elements.some((e) => e.req.includes('R9'))).toBe(false);
    expect(print(m)).toContain('R9');
  });

  it('writes no requirements table when nobody wrote any down', () => {
    expect(print(parse(['# f', '', ...body].join('\n')))).not.toContain('| Requirement |');
  });
});

/**
 * Several links on one line.
 *
 * Found in a real Kiro proposal: it drew the checkout as chains — `A --> B --> C` — and Doppelgeist
 * read four of its fourteen links, because the reader understood one arrow per line and dropped
 * a chain whole, without a word. A review page showing fifteen barely-connected blocks looks
 * like a design problem and is a parser one.
 */
describe('links written several to a line', () => {
  const links = (body: string[]) => parse(doc(body)).links.map((l) => `${l.from}>${l.to}${l.label ? `[${l.label}]` : ''}${l.proposed ? '~' : ''}`);

  it('reads every link in a chain', () => {
    expect(links(['  A[A] --> B[B] --> C[C] --> D[D]'])).toEqual(['a>b', 'b>c', 'c>d']);
  });

  it('keeps the label that sits on each arrow of a chain', () => {
    expect(links(['  A[A] -->|one| B[B] -->|two| C[C]'])).toEqual(['a>b[one]', 'b>c[two]']);
  });

  it('reads a fan: every left end to every right end', () => {
    expect(links(['  A[A] & B[B] --> C[C] & D[D]']).sort()).toEqual(['a>c', 'a>d', 'b>c', 'b>d']);
  });

  it('reads the other way of writing a label', () => {
    expect(links(['  A[A] -- sends mail --> B[B]'])).toEqual(['a>b[sends mail]']);
  });

  it('knows a dashed arrow is a proposed link, anywhere in a chain', () => {
    expect(links(['  A[A] --> B[B] -.-> C[C]'])).toEqual(['a>b', 'b>c~']);
  });

  it('reads an external system declared inline, which stopped at the first bracket before', () => {
    const m = parse(doc(['  A[A] --> X[[Card provider]]']));
    expect(m.links).toHaveLength(1);
    expect(m.elements.find((e) => e.alias === 'X')!.kind).toBe('external');
    expect(m.elements.find((e) => e.alias === 'X')!.name).toBe('Card provider');
  });

  it('declares each block in a chain by what it was written as', () => {
    const m = parse(doc(['  Form[/Sign up/] --> Api[Accounts] --> Db[(User store)]']));
    expect(m.elements.map((e) => [e.alias, e.kind, e.name])).toEqual([
      ['Form', 'ui', 'Sign up'], ['Api', 'component', 'Accounts'], ['Db', 'store', 'User store'],
    ]);
  });

  it('survives a trailing semicolon, which mermaid allows', () => {
    expect(links(['  A[A] --> B[B] --> C[C];'])).toEqual(['a>b', 'b>c']);
  });

  it('still reads a plain one-arrow link and a declaration', () => {
    expect(links(['  A[A] --> B[B]', '  C[C]'])).toEqual(['a>b']);
  });

  it('round-trips a chain as separate links', () => {
    const once = parse(doc(['  A[A] --> B[B] --> C[C]']));
    expect(parse(print(once)).links).toEqual(once.links);
  });
});

// Only the header and styling lines are skipped: a block keyed `graphQL` or `styleGuide` is a block.
describe('a block whose key starts like a header or a styling word', () => {
  it('stays a block', () => {
    const m = parse(['```mermaid', 'flowchart TD', '  graphQL[GraphQL API]', '  styleGuide[Style guide]', '  classifier[Classifier]', '  graphQL --> classifier', '  style graphQL fill:#fff', '```'].join('\n'));
    expect(m.elements.map((e) => e.alias)).toEqual(['graphQL', 'styleGuide', 'classifier']);
    expect(m.links).toHaveLength(1);
  });
});
