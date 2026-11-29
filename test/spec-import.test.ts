/**
 * Importing a Kiro spec's design document as a Doppelgeist proposal.
 *
 * Kiro's spec workflow already chooses the architecture, so the risk here is not that the
 * importer invents something: it is that it quietly drops part of the design. A component
 * in the diagram but not the table, or in the table but not the diagram, is still part of
 * the design, and losing either would mean approving something nobody wrote.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { modelFromDesign, parseComponentsTable, parseMermaid, parseRequirements, withSpecRequirements } from '../src/core/spec-import';
import { parse, print } from '../src/core/mermaid';

const design = () => readFileSync('samples/spec-import/design.md', 'utf8');

describe('parseMermaid', () => {
  it('reads nodes, their labels and the edges between them', () => {
    const { nodes, edges } = parseMermaid(design());
    const keys = nodes.map((n) => n.key);
    expect(keys).toEqual(expect.arrayContaining(['UI', 'Shelf', 'Reader', 'Notes', 'Stats', 'Store', 'LS', 'Export', 'File']));
    expect(nodes.find((n) => n.key === 'UI')!.label).toBe('Reader views: Shelf, Reading, Notes');
    expect(edges.length).toBe(10);
  });

  it('keeps an edge label, and marks a data store as one', () => {
    const { nodes, edges } = parseMermaid(design());
    expect(edges.find((e) => e.from === 'reader' && e.to === 'stats')!.label).toBe('on finish');
    expect(nodes.find((n) => n.key === 'LS')!.shape, 'a [(cylinder)] is a data store').toBe('store');
    expect(nodes.find((n) => n.key === 'Shelf')!.shape).toBe('box');
  });

  it('reads only flowcharts: states and participants of a low-level design are not blocks', () => {
    // Kiro's design-first spec with "Low-Level Design" adds state and sequence diagrams.
    const md = [
      '```mermaid', 'flowchart TD', '  CAN[CAN interface] --> Crash[Crash manager]', '```',
      '```mermaid', 'stateDiagram-v2', '  [*] --> Normal', '  Normal --> CrashLockout : crash', '```',
      '```mermaid', 'sequenceDiagram', '  participant CAN', '  CAN->>CrashMgr: frame', '```',
    ].join('\n');
    const r = parseMermaid(md);
    expect(r.nodes.map((n) => n.label)).toEqual(['CAN interface', 'Crash manager']);
    expect(r.edges).toHaveLength(1);
  });

  it('ignores prose, headings and the flowchart direction line', () => {
    const { nodes } = parseMermaid(design());
    expect(nodes.map((n) => n.key)).not.toContain('flowchart');
    expect(nodes.map((n) => n.key)).not.toContain('TD');
  });
});

describe('parseRequirements', () => {
  it('splits a list and keeps a span as one token', () => {
    // "7.1 to 7.7" does not promise 7.4 exists, so expanding it would invent requirements.
    expect(parseRequirements('1.1, 1.2, 8.5')).toEqual(['1.1', '1.2', '8.5']);
    expect(parseRequirements('6.1 to 6.3, 6.9')).toEqual(['6.1-6.3', '6.9']);
  });

  it('drops the words around the numbers', () => {
    expect(parseRequirements('Requirement 2.2 to 2.8')).toEqual(['2.2-2.8']);
    expect(parseRequirements('none')).toEqual([]);
    expect(parseRequirements('')).toEqual([]);
  });
});

describe('parseComponentsTable', () => {
  it('finds the table by its headings, not by position', () => {
    const rows = parseComponentsTable(design());
    expect(rows.map((r) => r.module)).toEqual([
      'shelf-service.js', 'note-taker.js', 'reading-stats.js', 'store.js', 'search.js',
    ]);
    expect(rows[0]!.responsibility).toBe('Create, rename and delete shelves');
    expect(rows[3]!.req).toEqual(['6.1-6.3', '6.9']);
  });
});

describe('modelFromDesign', () => {
  it('matches table rows to diagram nodes written differently', () => {
    // `note-taker.js` in the table is `Notes[Note taker]` in the diagram.
    const m = modelFromDesign(design());
    const notes = m.elements.find((e) => e.id === 'notes')!;
    expect(notes.desc).toBe('Capture and edit notes on a passage');
    expect(notes.req).toEqual(['3.1', '3.2']);
  });

  it('keeps a module that the diagram never drew', () => {
    // search.js is in the table only. Dropping it would silently lose part of the design.
    const m = modelFromDesign(design());
    const search = m.elements.find((e) => e.name.includes('search'));
    expect(search, 'a table-only module must still become an element').toBeTruthy();
    expect(search!.req).toEqual(['4.1']);
  });

  it('calls a data store a store, now that the model can say so', () => {
    // This asserted 'interface' when component and interface were the only two kinds
    // available: a cylinder had to borrow a shape that meant something else.
    const m = modelFromDesign(design());
    expect(m.elements.find((e) => e.id === 'ls')!.kind).toBe('store');
    expect(m.elements.find((e) => e.id === 'file')!.kind).toBe('store');
    expect(m.elements.find((e) => e.id === 'store')!.kind).toBe('store');
    expect(m.elements.find((e) => e.id === 'reader')!.kind).toBe('component');
  });

  it('proposes everything and decides nothing', () => {
    const m = modelFromDesign(design());
    expect(m.elements.every((e) => e.status === 'proposed'), 'a person reviews before code exists').toBe(true);
    expect(m.links.every((l) => l.proposed)).toBe(true);
  });

  it('takes a readable alias from the key, not the whole label', () => {
    // A Mermaid label can be a sentence. Collapsing it to alphanumerics gives an alias like
    // UIviewsKanaDecksFlashcardsQuizProgressTransfer, which is unreadable on a diagram.
    const m = modelFromDesign(design());
    expect(m.elements.find((e) => e.id === 'ui')!.alias).toBe('UI');
    expect(m.elements.find((e) => e.id === 'notes')!.alias).toBe('Notes');
    // search.js exists only in the table, so its alias comes from the filename.
    expect(m.elements.find((e) => e.name.includes('search'))!.alias).toBe('Search');
    for (const e of m.elements) expect(e.alias.length, `alias too long: ${e.alias}`).toBeLessThan(20);
  });

  it('gives every element a unique id and alias', () => {
    const m = modelFromDesign(design());
    expect(new Set(m.elements.map((e) => e.id)).size).toBe(m.elements.length);
    expect(new Set(m.elements.map((e) => e.alias)).size).toBe(m.elements.length);
  });

  it('never emits a link to an element it did not emit', () => {
    const m = modelFromDesign(design());
    const ids = new Set(m.elements.map((e) => e.id));
    for (const l of m.links) {
      expect(ids.has(l.from), `dangling link from ${l.from}`).toBe(true);
      expect(ids.has(l.to), `dangling link to ${l.to}`).toBe(true);
    }
  });

  it('produces a proposal that survives a round trip through the architecture printer', () => {
    // The import is only useful if Doppelgeist can then read back what it wrote.
    const m = modelFromDesign(design(), 'reading-room');
    const reparsed = parse(print(m));
    expect(reparsed.elements.map((e) => e.id)).toEqual(m.elements.map((e) => e.id));
    expect(reparsed.elements.map((e) => e.req)).toEqual(m.elements.map((e) => e.req));
    expect(reparsed.elements.map((e) => e.desc)).toEqual(m.elements.map((e) => e.desc));
    expect(reparsed.links.length).toBe(m.links.length);
  });

  it('returns an empty model for a document with no architecture in it', () => {
    const m = modelFromDesign('# Design\n\nJust prose, no diagram and no table.\n');
    expect(m.elements).toEqual([]);
    expect(m.links).toEqual([]);
  });
});

describe('matching a table row to the node it names', () => {
  it('merges a module into its diagram node instead of drawing a second box', () => {
    // note-taker.js and Notes[Note taker] are one component written two ways. Emitting both
    // produced a column of disconnected file-name boxes beside the real architecture.
    const m = modelFromDesign(design());
    expect(m.elements.some((e) => e.name.endsWith('.js') && e.name.startsWith('note')),
      'the module should have merged, not become its own box').toBe(false);
    expect(m.elements.find((e) => e.id === 'notes')!.req).toEqual(['3.1', '3.2']);
  });

  it('lets one node absorb several modules, merging their requirements', () => {
    // A box named for two files is one box in the design; splitting it would invent
    // an architecture the author never drew.
    const md = design().replace(
      '| `search.js` | Full text search across notes | `search(query)` | 4.1 |',
      '| `reading-progress.js` | Pages read | `pagesRead` | 5.4 |');
    const m = modelFromDesign(md);
    const stats = m.elements.find((e) => e.id === 'stats')!;
    expect(stats.req, 'both modules\' requirements land on the node').toEqual(expect.arrayContaining(['5.1', '5.2']));
  });

  it('refuses a match on one shared word alone', () => {
    // "quiz-builder" must not attach itself to "Session queue builder" just because both
    // say "builder"; every word of the module name has to be present.
    const md = [
      '## Architecture', '', '```mermaid', 'flowchart TD',
      '  Queue[Session queue builder] --> Store[Store]', '```', '',
      '| Module | Responsibility | Requirements |', '|---|---|---|',
      '| `quiz-builder.js` | Builds quizzes | 4.1 |', '',
    ].join('\n');
    const m = modelFromDesign(md);
    expect(m.elements.find((e) => e.id === 'queue')!.req, 'wrong node must stay empty').toEqual([]);
    expect(m.elements.some((e) => e.name === 'quiz-builder.js'), 'it stays its own element').toBe(true);
  });

  it('treats schedule and scheduler as the same word, but not quiz and queue', () => {
    const md = [
      '## Architecture', '', '```mermaid', 'flowchart TD',
      '  Sched[Review scheduler] --> Store[Store]', '```', '',
      '| Module | Responsibility | Requirements |', '|---|---|---|',
      '| `review-schedule.js` | Interval rules | 7.1 to 7.7 |', '',
    ].join('\n');
    const m = modelFromDesign(md);
    expect(m.elements.find((e) => e.id === 'sched')!.req).toEqual(['7.1-7.7']);
    expect(m.elements.some((e) => e.name === 'review-schedule.js')).toBe(false);
  });
});

describe('working out what kind of thing a block is', () => {
  const node = (label: string, cylinder = false) => [
    '## Architecture', '', '```mermaid', 'flowchart TD',
    `  N[${cylinder ? '(' : ''}${label}${cylinder ? ')' : ''}] --> Other[Other]`, '```', '',
  ].join('\n');
  const kindOf = (label: string, cylinder = false) =>
    modelFromDesign(node(label, cylinder)).elements.find((e) => e.id === 'n')!.kind;

  it('trusts the shape: a cylinder is a data store', () => {
    expect(kindOf('localStorage key app.v1', true)).toBe('store');
  });

  it('reads the head noun, so a builder of queues is not a queue', () => {
    // "Session queue builder" is the exact case a keyword search gets confidently wrong.
    expect(kindOf('Session queue builder - pure')).toBe('component');
    expect(kindOf('Event queue')).toBe('queue');
  });

  it('recognises a screen, a store and an outside system', () => {
    expect(kindOf('UI views: Shelf, Reading, Notes')).toBe('ui');
    expect(kindOf('Store: in-memory state and persistence')).toBe('store');
    expect(kindOf('Weather API - external provider')).toBe('external');
  });

  it('leaves anything it does not recognise as a plain component', () => {
    // A wrong kind is worse than a neutral one: it tells the reviewer something false
    // in a shape they will believe.
    expect(kindOf('Kana drill engine')).toBe('component');
    expect(kindOf('Answer matcher - pure')).toBe('component');
  });
});

describe('the author states the kind with the bracket they choose', () => {
  const md = [
    '## Architecture', '', '```mermaid', 'flowchart TD',
    '  Screen[/Shelf screen/] --> Svc[Shelf service]',
    '  Svc --> DB[(Shelf store)]',
    '  Svc --> Weather[[Weather service]]',
    '  Svc --> Events>Change events]',
    '```', '',
  ].join('\n');

  it('reads all five mermaid shapes as kinds', () => {
    const kinds = Object.fromEntries(modelFromDesign(md).elements.map((e) => [e.id, e.kind]));
    expect(kinds).toEqual({
      screen: 'ui', svc: 'component', db: 'store', weather: 'external', events: 'queue',
    });
  });

  it('prefers the shape over anything the name suggests', () => {
    // "Session queue builder" would be guessed a component from its head noun; drawn as a
    // queue, it is a queue, because the author said so.
    const drawn = ['## Architecture', '', '```mermaid', 'flowchart TD',
      '  Q>Session queue builder] --> X[Other]', '```', ''].join('\n');
    expect(modelFromDesign(drawn).elements.find((e) => e.id === 'q')!.kind).toBe('queue');
  });

  it('does not read [[external]] as an ordinary box', () => {
    // The longest opener has to be tried first or `[[` matches `[` and the distinction is
    // silently lost, which is the worst kind of wrong: it still looks like a valid import.
    expect(modelFromDesign(md).elements.find((e) => e.id === 'weather')!.name).toBe('Weather service');
  });
});

describe('a design that draws its flow as chains', () => {
  // The same fault as in the architecture parser, found the same way: a design written as
  // `A --> B --> C` lost every link but the first on each line.
  it('keeps every link of a chain', () => {
    const md = [
      '# Design', '', '## Architecture', '', '```mermaid', 'flowchart LR',
      '  Form[/Sign up/] --> Api[Accounts] --> Db[(User store)]', '```', '',
      '| Module | Responsibility |', '|---|---|',
      '| Accounts | Creates and checks accounts |', '',
    ].join('\n');
    const m = modelFromDesign(md);
    expect(m.links.map((l) => `${l.from}>${l.to}`)).toEqual(['form>api', 'api>db']);
  });
});

describe('withSpecRequirements', () => {
  it('fills each requirement from the spec requirements.md, in the id form the blocks use', () => {
    // Kiro keeps the statements in requirements.md beside the design; the review showed
    // "no statement written" for every one when only the design was read.
    const design = [
      '```mermaid', 'flowchart TD', '  CH[Crash Handler] --> LC[Lock Controller]', '```',
      '| Component | Responsibility | Requirements |', '|---|---|---|',
      '| Crash Handler | Unlocks all doors after a crash | 5, 6 |',
      '| Lock Controller | Locks and unlocks the doors | 1 |',
    ].join('\n');
    const reqs = [
      '# Requirements Document', '## Requirements',
      '### Requirement 1: Remote Key Lock Control', '',
      '**User Story:** As a driver, I want to lock the car, so that it is secure.',
      '### Requirement 5: Crash Unlock', '',
      '**User Story:** As an occupant, I want the doors unlocked after a crash, so that rescuers can open them.',
      '### Requirement 6: Lock Request Lockout After Crash',
    ].join('\n');
    const m = withSpecRequirements(modelFromDesign(design, 'door-lock'), reqs);
    expect(m.requirements.map((r) => r.id)).toEqual(['1', '5', '6']);
    expect(m.requirements[1]!.text).toBe('Crash Unlock: As an occupant, I want the doors unlocked after a crash, so that rescuers can open them.');
    expect(m.requirements[2]!.text).toBe('Lock Request Lockout After Crash');

    // And they survive the proposals file: numbered `5`, not `R5`, they were written and then
    // dropped when the review page read the file back.
    expect(parse(print(m)).requirements.map((r) => r.id)).toEqual(['1', '5', '6']);
  });
});

