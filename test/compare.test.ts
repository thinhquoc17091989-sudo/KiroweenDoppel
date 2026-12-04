/**
 * Two moments of a design compared (src/core/compare.ts): what the Compare view shows.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid.ts';
import { compareDesign, designAt, moments, wordDiff } from '../src/core/compare.ts';

const diagram = (title: string, rows: Array<[string, string]>, reqs: Array<[string, string]>) => parse([`# ${title}`, '', '```mermaid', 'flowchart TD',
  ...rows.map(([k]) => `  ${k}[${k}]`), '```', '', '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
  ...rows.map(([k, r]) => `| ${k} | does ${k} | ${r} | approved |`), '', '| Requirement | Statement |', '|---|---|',
  ...reqs.map(([id, t]) => `| ${id} | ${t} |`), ''].join('\n'));

describe('comparing two moments of a design', () => {
  it('marks exactly the words that changed in a requirement', () => {
    const d = wordDiff('Control (10 ms, 3) and Diag (100 ms, 1)', 'Control (50 ms, 2) and Diag (100 ms, 3)');
    expect(d.filter((p) => p.kind === 'del').map((p) => p.text.trim())).toEqual(['(10', '3)', '1)']);
    expect(d.filter((p) => p.kind === 'ins').map((p) => p.text.trim())).toEqual(['(50', '2)', '3)']);
    expect(d.filter((p) => p.kind !== 'ins').map((p) => p.text).join('')).toBe('Control (10 ms, 3) and Diag (100 ms, 1)');
    expect(d.filter((p) => p.kind !== 'del').map((p) => p.text).join('')).toBe('Control (50 ms, 2) and Diag (100 ms, 3)');
  });

  it('keeps a changed clause together: one phrase out, then one in, not word by word', () => {
    const was = 'and wake on a button press or any CAN frame.';
    const now = 'and wake on any CAN frame; a button press or door opening in SLEEP does not wake it.';
    const d = wordDiff(was, now);
    expect(d.filter((p) => p.kind !== 'ins').map((p) => p.text).join('')).toBe(was);
    expect(d.filter((p) => p.kind !== 'del').map((p) => p.text).join('')).toBe(now);
    // No more than one change between two kept words.
    expect(d.map((p) => p.kind).join(' ')).not.toMatch(/(del|ins) same (del|ins) same (del|ins)/);
  });

  it('groups versions recorded together into moments, and finds each diagram\'s version at one', () => {
    const history = {
      fw: [{ at: '2026-11-21T12:31:00Z', text: 'a' }, { at: '2026-11-21T23:46:10Z', text: 'b' }],
      'fw/runtime': [{ at: '2026-11-21T12:31:20Z', text: 'r1' }, { at: '2026-11-21T23:45:30Z', text: 'r2' }],
    };
    expect(moments(history).map((m) => [m.titles.length, m.at])).toEqual([[2, '2026-11-21T12:31:20Z'], [2, '2026-11-21T23:46:10Z']]);
    expect([...designAt(history, '2026-11-21T12:31:20Z')].map(([t, v]) => `${t}=${v.text}`)).toEqual(['fw=a', 'fw/runtime=r1']);
    // A map, then an update five minutes later: two moments, however close.
    const close = { fw: [{ at: '2026-11-21T12:00:00Z', text: 'map' }, { at: '2026-11-21T12:05:00Z', text: 'update' }] };
    expect(moments(close)).toHaveLength(2);
  });

  it('never puts a proposal in the moment of an approval minutes before it', () => {
    // The ticket-holds round: Holds approved at 06:22, then Kiro's update proposed the overview and Holds at 06:25.
    const ok = (at: string) => ({ by: 'T', at });
    const history = {
      'ticket-holds': [{ at: '2026-12-02T22:52:56Z', text: 'o5', approved: ok('2026-12-02T23:20:22Z') }, { at: '2026-12-02T23:25:06Z', text: 'o6', proposed: true }],
      'ticket-holds/holds': [{ at: '2026-12-02T22:52:56Z', text: 'h5', approved: ok('2026-12-02T23:20:22Z') }, { at: '2026-12-02T23:22:08Z', text: 'h6', approved: ok('2026-12-02T23:22:08Z') },
        { at: '2026-12-02T23:25:06Z', text: 'h7', proposed: true }],
    };
    const ms = moments(history);
    // Each version at its approval: 23:20 for the first, published at 22:52.
    expect(ms.map((m) => m.at)).toEqual(['2026-12-02T23:20:22Z', '2026-12-02T23:22:08Z', '2026-12-02T23:25:06Z']);
    expect(ms[2]!.titles.sort()).toEqual(['ticket-holds', 'ticket-holds/holds']);
  });

  it('dates a version by its approval: one publish approved in three goes is three versions, three times', () => {
    // The bakery: Kiro published the overview and its parts at 5:00 PM; the overview was approved that
    // day, offering and slot-rules the next, one after the other.
    const ok = (at: string) => ({ by: 'T', at });
    const history = {
      'bakery-orders': [{ at: '2026-12-02T10:00:00Z', text: 'b', approved: ok('2026-12-02T10:05:00Z') }],
      'bakery-orders/offering': [{ at: '2026-12-02T10:00:00Z', text: 'o', approved: ok('2026-12-04T03:50:00Z') }],
      'bakery-orders/offering/slot-rules': [{ at: '2026-12-02T10:00:00Z', text: 's', approved: ok('2026-12-04T03:58:00Z') }],
    };
    const ms = moments(history);
    expect(ms.map((m) => m.at)).toEqual(['2026-12-02T10:05:00Z', '2026-12-04T03:50:00Z', '2026-12-04T03:58:00Z']);
    expect(new Set(ms.map((m) => m.at)).size).toBe(3);
  });

  it('says which requirements were reworded, added or dropped, and who serves them before and after', () => {
    const before = new Map([['fw', diagram('fw', [['Runtime', 'R3'], ['Door', 'R5']], [['R3', 'Control every 10 ms.'], ['R5', 'Detect over-current.'], ['R9', 'Log faults.']])]]);
    const after = new Map([['fw', diagram('fw', [['Runtime', 'R3'], ['Door', 'R5'], ['Hal', 'R5 R10']], [['R3', 'Control every 50 ms.'], ['R5', 'Detect over-current.'], ['R10', 'Report door ajar.']])]]);
    const c = compareDesign(before, after);
    expect(c.requirements.map((r) => `${r.id}:${r.kind}`)).toEqual(['R3:reworded', 'R5:same', 'R9:dropped', 'R10:new']);
    expect(c.requirements.find((r) => r.id === 'R5')).toMatchObject({ servedWas: ['door'], servedNow: ['door', 'hal'] });
    expect(c.diagrams).toMatchObject([{ title: 'fw', kind: 'changed' }]);
  });
});

describe('a design that moves blocks into a diagram of their own', () => {
  // Found on the webhook relay demo: grown past ten blocks, the overview kept one Relay block and its
  // parts moved to webhook-relay/relay. Compare said every block was new and six were gone.
  it('compares each moved block with itself, not as one gone and one new', () => {
    const before = new Map([['relay', diagram('relay', [['Receiver', 'R1'], ['Worker', 'R5'], ['Store', 'R1']], [['R1', 'Store events.'], ['R5', 'Retry 8 times.']])]]);
    const after = new Map([
      ['relay', diagram('relay', [['Relay', 'R1 R5 R10']], [['R1', 'Store events.'], ['R5', 'Retry 8 times.'], ['R10', 'Dead-letter after the last try.']])],
      ['relay/parts', diagram('relay/parts', [['Receiver', 'R1'], ['Worker', 'R5 R10'], ['Store', 'R1'], ['DeadLetters', 'R10']], [])],
    ]);
    const c = compareDesign(before, after);
    const overview = c.diagrams.find((d) => d.title === 'relay')!;
    expect(overview.change?.removed.map((e) => e.id)).toEqual([]);
    expect(overview.change?.added).toEqual(['relay']);
    const parts = c.diagrams.find((d) => d.title === 'relay/parts')!;
    expect(parts.kind).toBe('new');
    expect(parts.change?.added).toEqual(['dead-letters']);
    expect(parts.change?.changed.map((x) => `${x.id}:${x.what.join(',')}`)).toEqual(['worker:+R10']);
  });

  it('still says a new diagram of new blocks is new throughout', () => {
    const before = new Map([['shop', diagram('shop', [['Api', 'R1']], [['R1', 'Take orders.']])]]);
    const after = new Map([['shop', diagram('shop', [['Api', 'R1']], [['R1', 'Take orders.']])], ['shop/api', diagram('shop/api', [['Router', 'R1'], ['Orders', 'R1']], [])]]);
    expect(compareDesign(before, after).diagrams.find((d) => d.title === 'shop/api')).toMatchObject({ kind: 'new', change: null });
  });
});
