/**
 * What a version changed (src/core/changes.ts), on the case that made it necessary: a flat
 * design split into subsystems, where blocks vanish into the subsystems that now hold them.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid.ts';
import { describeChange } from '../src/core/changes.ts';
import type { Element } from '../src/core/model.ts';

const flat = parse(`# garage

\`\`\`mermaid
flowchart TD
  App[Console app]
  Garage[Garage]
  Floor[Floor]
  Pay[Pay station]
  Subs[(Subscriptions)]
  App -->|enter| Garage
  App -->|pay| Pay
  Garage -->|occupy| Floor
  Garage -->|plate| Subs
\`\`\`

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| App | Parses commands | R6 | approved | src/app/ |
| Garage | Issues tickets | R1 R2 R7 | approved | src/core/, test/GarageTest.java |
| Floor | Tracks spots | R1 | approved | src/space/ |
| Pay | Takes payment | R3 | approved | src/payment/PayStation.java |
| Subs | Stores subscribers | R7 | approved | src/subscription/ |

| Requirement | Statement |
|---|---|
| R1 | Entry gives a ticket. |
| R7 | Subscribers enter by plate. |
`);

const split = parse(`# garage

\`\`\`mermaid
flowchart TD
  App[Console app]
  %% detail: garage/parking
  Parking[Parking]
  %% detail: garage/payments
  Payments[Payments]
  Alerts[Occupancy alert]
  App -->|enter| Parking
  App -->|pay| Payments
  Parking -->|full| Alerts
\`\`\`

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| App | Parses commands, including plates | R6 R7 | approved | src/app/ |
| Parking | Tickets, spots and subscribers | R1 R2 R7 | approved | - |
| Payments | Pay station and ledger | R3 | approved | - |
| Alerts | Warns staff when a floor is nearly full | R11 | proposed | src/alerts/ |

| Requirement | Statement |
|---|---|
| R11 | Staff get an alert when a floor is nearly full. |
`);

// A subsystem maps to the code of the blocks inside the diagram it opens into.
const inside: Record<string, string[]> = {
  'garage/parking': ['src/core/', 'test/GarageTest.java', 'src/space/', 'src/subscription/'],
  'garage/payments': ['src/payment/'],
};
const codeOf = (e: Element) => (e.code?.length ? e.code : e.detail ? inside[e.detail] ?? [] : []);

describe('what a version changed', () => {
  const c = describeChange(flat, split, codeOf);

  it('says where removed blocks went, by the code they map to', () => {
    const into = Object.fromEntries(c.folds.map((f) => [f.into, f]));
    expect(into['parking']).toMatchObject({ from: ['Garage', 'Floor', 'Subscriptions'], by: 'code' });
    expect(into['payments']).toMatchObject({ from: ['Pay station'], by: 'code' });
    expect(c.removed.map((e) => e.name)).toEqual(['Garage', 'Floor', 'Pay station', 'Subscriptions']);
  });

  it('names the requirements the version delivers, with the blocks serving them', () => {
    expect(c.delivers).toEqual([{ id: 'R11', text: 'Staff get an alert when a floor is nearly full.', blocks: ['alerts'] }]);
    expect(c.drops).toEqual([]);
  });

  it('says what changed about a block that stayed', () => {
    expect(c.changed).toEqual([{ id: 'app', what: ['responsibility', '+R7'], said: { was: 'Parses commands', now: 'Parses commands, including plates' } }]);
    expect(c.added).toEqual(['parking', 'payments', 'alerts']);
  });

  it('lists the links added and gone', () => {
    expect(c.linksAdded.map((l) => `${l.from}>${l.to}`)).toEqual(['app>parking', 'app>payments', 'parking>alerts']);
    expect(c.linksRemoved).toHaveLength(4);
  });

  it('falls back to a block named in a responsibility, then to the requirements it served', () => {
    const before = parse(`# g\n\n\`\`\`mermaid\nflowchart TD\n  Model[Ticket and Money]\n  Ledger[Ledger]\n\`\`\`\n\n| Element | Responsibility | Requirements | Status |\n|---|---|---|---|\n| Model | Money | R2 | approved |\n| Ledger | Records | R3 R5 | approved |\n`);
    const after = parse(`# g\n\n\`\`\`mermaid\nflowchart TD\n  Parking[Parking]\n  Payments[Payments]\n\`\`\`\n\n| Element | Responsibility | Requirements | Status |\n|---|---|---|---|\n| Parking | Tickets and the ticket and money model | R1 R2 | approved |\n| Payments | Takes payments | R3 R5 | approved |\n`);
    const f = describeChange(before, after).folds;
    expect(f).toEqual([{ into: 'parking', from: ['Ticket and Money'], by: 'name' }, { into: 'payments', from: ['Ledger'], by: 'requirements' }]);
  });

  it('says which words of a requirement changed: a timing change is a reworded sentence', () => {
    const r = (text: string) => parse(`# fw

\`\`\`mermaid
flowchart TD
  Tasks[Tasks]
\`\`\`

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| Tasks | runs tasks | R1 | approved |

| Requirement | Statement |
|---|---|
| R1 | ${text} |
`);
    const c = describeChange(r('A 1 ms scheduler runs tasks by priority (input 5 ms/3, control 10 ms/2, diag 100 ms/1).'),
      r('A 1 ms scheduler runs tasks by priority (input 5 ms/3, diag 100 ms/2, control 50 ms/1).'));
    expect(c.reworded).toEqual([{ id: 'R1', was: '…5 ms/3, control 10 ms/2, diag 100 ms/1).', now: '…5 ms/3, diag 100 ms/2, control 50 ms/1).' }]);
  });
});

describe('word by word', () => {
  it('marks exactly the words that changed in a requirement', async () => {
    const { wordDiff } = await import('../src/core/changes.ts');
    const d = wordDiff('Control (10 ms, 3) and Diag (100 ms, 1)', 'Control (50 ms, 2) and Diag (100 ms, 3)');
    expect(d.filter((p) => p.kind === 'del').map((p) => p.text.trim())).toEqual(['(10', '3)', '1)']);
    expect(d.filter((p) => p.kind === 'ins').map((p) => p.text.trim())).toEqual(['(50', '2)', '3)']);
    expect(d.filter((p) => p.kind !== 'ins').map((p) => p.text).join('')).toBe('Control (10 ms, 3) and Diag (100 ms, 1)');
    expect(d.filter((p) => p.kind !== 'del').map((p) => p.text).join('')).toBe('Control (50 ms, 2) and Diag (100 ms, 3)');
  });
});

describe('links whose words changed', () => {
  it('reports a link kept between the same blocks that now says something else', () => {
    const at = (label: string) => parse(['# q', '', '```mermaid', 'flowchart TD', '  App[Flight application]', '  Control[Control]', `  App -->|${label}| Control`, '```', ''].join('\n'));
    const c = describeChange(at('setpoints in, motor demands out'), at('setpoints in, motor demands out, uploaded mission'));
    expect(c.linksAdded).toEqual([]);
    expect(c.linksReworded).toEqual([{ from: 'app', to: 'control', was: 'setpoints in, motor demands out', now: 'setpoints in, motor demands out, uploaded mission' }]);
    expect(describeChange(at('same'), at('same')).linksReworded).toEqual([]);
  });
});

describe('a block that opens into what was drawn inside it', () => {
  it('is not a changed block, and is said as opened', () => {
    const garage = flat.elements.find((e) => e.name === 'Garage')!;
    const opened = { ...flat, elements: flat.elements.map((e) => (e === garage ? { ...e, detail: 'garage/garage.state' } : e)) };
    const c = describeChange(flat, opened);
    expect(c.changed).toEqual([]);
    expect(c.opened).toEqual([{ id: garage.id, detail: 'garage/garage.state' }]);
  });
});
