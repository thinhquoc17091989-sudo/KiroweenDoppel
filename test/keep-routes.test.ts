/**
 * Moving a block re-routes that block's lines and leaves every other line as it was drawn
 * (core/keep-routes.ts). Found on a firmware diagram: dragging one block re-routed all ten links.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid.ts';
import { arrangeAll } from '../src/core/layout.ts';
import { doppelThinned } from '../src/core/auto.ts';
import { keepRoutes } from '../src/core/keep-routes.ts';
import { addElement } from '../src/core/review.ts';

const m = parse(['# fw', '', '```mermaid', 'flowchart TD',
  '  Runtime[Runtime]', '  Can[CAN communication]', '  Door[Door control]', '  Hal[IO HAL]',
  '  Runtime -->|poll rx| Can', '  Runtime -->|steps| Door', '  Can -->|lock, unlock| Door', '  Door -->|motor pins| Hal', '  Runtime -->|critical section| Hal',
  '```', '',
  '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
  '| Runtime | schedules | R1 | approved |', '| Can | talks CAN | R1 | approved |', '| Door | door logic | R1 | approved |', '| Hal | pins | R1 | approved |', ''].join('\n'));
const o = { ports: new Set<string>(), style: 'elbow' as const, merge: false };
const ends = (g: { lines: Array<{ links: number[] }> }, i: number) => g.lines.find((l) => l.links.includes(i));

describe('moving a block', () => {
  const layout = arrangeAll(m);
  const drawn = doppelThinned(m, layout, o);
  const moved = { ...layout, can: { x: layout['can']!.x + 400, y: layout['can']!.y + 120 } };
  const fresh = doppelThinned(m, moved, o);
  const kept = keepRoutes(m, o.ports, moved, drawn, fresh)!;

  it('keeps every line that does not touch it exactly as it was drawn', () => {
    expect(kept).not.toBeNull();
    m.links.forEach((l, i) => {
      if (l.from === 'can' || l.to === 'can') return;
      expect(ends(kept, i), `${l.from} → ${l.to}`).toBe(ends(drawn, i));
    });
  });

  it('routes its own lines again from where it is now, and draws every link once', () => {
    m.links.forEach((l, i) => {
      if (l.from !== 'can' && l.to !== 'can') return;
      expect(ends(kept, i)).toBe(ends(fresh, i));
    });
    expect(kept.boxes.get('can')).toEqual(fresh.boxes.get('can'));
    expect(kept.boxes.get('door')).toEqual(drawn.boxes.get('door'));
    expect(kept.lines.flatMap((l) => l.links).sort()).toEqual(m.links.map((_, i) => i));
  });

  it('draws afresh when more than a move changed', () => {
    const grown = addElement(m, 'Watchdog');
    expect(keepRoutes(grown, o.ports, { ...moved, watchdog: { x: 0, y: 0 } }, drawn, doppelThinned(grown, { ...moved, watchdog: { x: 0, y: 0 } }, o))).toBeNull();
    expect(keepRoutes(m, o.ports, layout, drawn, drawn)).toBeNull(); // nothing moved: the drawing fits as it is
  });
});
