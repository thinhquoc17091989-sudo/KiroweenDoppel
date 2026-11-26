/**
 * A link is drawn proposed while a block of the diagram at one of its ends is (core/geometry.ts,
 * settleLinks). Found on an inner diagram Kiro wrote with `-->` throughout: every block dashed as
 * proposed, every link solid green as if already approved.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid.ts';
import { settleLinks } from '../src/core/geometry.ts';

const m = parse(['# car', '', '```mermaid', 'flowchart TD',
  '  Runner[Car runner]', '  Door[Car door machine]', '  Os[OS]', '  Hal[HAL]',
  '  Runner -->|door events| Door', '  Runner --> Os', '  Hal --> Os',
  '```', '',
  '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
  '| Runner | runs cars | R3 | proposed |', '| Door | door | R3 | proposed |', '| Os | scheduler | R8 | approved |', '| Hal | pins | R9 | approved |', ''].join('\n'));
const pending = (x: typeof m) => x.links.map((l) => `${l.from}>${l.to}:${l.proposed ? 'p' : 'a'}`);

describe('link status as drawn', () => {
  it('draws a link to a proposed block as proposed, whatever arrow Kiro wrote', () => {
    expect(pending(settleLinks(m, new Set()))).toEqual(['runner>door:p', 'runner>os:p', 'hal>os:a']);
  });

  it('leaves a line to a context pill as it is', () => {
    expect(pending(settleLinks(m, new Set(['os'])))).toEqual(['runner>door:p', 'runner>os:a', 'hal>os:a']);
  });

  it('gives back the same model when nothing changes, and the same result for the same model', () => {
    const approved = { ...m, elements: m.elements.map((e) => ({ ...e, status: 'approved' as const })) };
    const none = new Set<string>();
    expect(settleLinks(approved, none)).toBe(approved);
    expect(settleLinks(m, none)).toBe(settleLinks(m, none));
  });
});
