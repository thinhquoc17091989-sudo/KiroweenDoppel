import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid';
import { acceptAll, addElement, approvedOnly, overlay } from '../src/core/review';

const FENCE = '```';

/** A diagram file as Doppelgeist and Kiro write them: a mermaid block, then the attributes table. */
const doc = (body: string, rows: string[]) => parse([
  '# plant-watering', '',
  `${FENCE}mermaid`, 'flowchart TD', body, FENCE, '',
  '| Element | Responsibility | Requirements | Status |',
  '|---|---|---|---|',
  ...rows, '',
].join('\n'));

const approvedBase = () => doc(
  ['  Sensor[Moisture sensor]', '  Pump[(Pump log)]', '  Sensor --> Pump'].join('\n'),
  ['| Sensor | Reads soil moisture | R1 | approved |', '| Pump | Every run of the pump | R2 | approved |'],
);

const byAlias = (m: ReturnType<typeof approvedBase>, alias: string) => m.elements.find((e) => e.alias === alias)!;

describe('overlay (proposals shown in the diagram they change)', () => {
  it('keeps every approved element the proposal does not mention, so approving never drops one', () => {
    const m = overlay(approvedBase(), doc('  Forecast[Rain forecast]', ['| Forecast | Asks about rain | R8 | approved |']));
    expect(m.elements.map((e) => [e.alias, e.status])).toEqual([['Sensor', 'approved'], ['Pump', 'approved'], ['Forecast', 'proposed']]);
  });

  it('does not flag an element the proposal only names to draw a link to it', () => {
    // In the approved file Pump is a store with a description; here it is only a link end.
    const m = overlay(approvedBase(), doc(['  Forecast[Rain forecast]', '  Forecast -.-> Pump'].join('\n'), []));
    expect(byAlias(m, 'Pump')).toMatchObject({ status: 'approved', kind: 'store', desc: 'Every run of the pump' });
    // ...and the new link still reads as proposed, because one end is new.
    expect(m.links.find((l) => l.to === byAlias(m, 'Pump').id && l.from === byAlias(m, 'Forecast').id)?.proposed).toBe(true);
  });

  it('takes the Code a proposal gives a block, and keeps it when the proposal names none', () => {
    const codeDoc = (rows: string[]) => parse([
      '# plant-watering', '', `${FENCE}mermaid`, 'flowchart TD', '  Sensor[Moisture sensor]', '  Pump[(Pump log)]', FENCE, '',
      '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|', ...rows, ''].join('\n'));
    const base = codeDoc(['| Sensor | Reads soil moisture | R1 | approved | src/sensor/ |', '| Pump | Every run of the pump | R2 | approved | src/pump.py |']);
    const m = overlay(base, codeDoc(['| Sensor | Reads soil moisture | R1 | modified | src/sensor/, test/sensor_test.py |', '| Pump | Every run of the pump | R2 | approved | - |']));
    expect(byAlias(m, 'Sensor')).toMatchObject({ status: 'modified', code: ['src/sensor/', 'test/sensor_test.py'] });
    expect(byAlias(m, 'Pump')).toMatchObject({ status: 'approved', code: ['src/pump.py'] });
    // Approved, it is written with its new Code.
    expect(approvedOnly(acceptAll(m)).elements.find((e) => e.alias === 'Sensor')?.code).toEqual(['src/sensor/', 'test/sensor_test.py']);
  });

  it('marks an approved element modified when the proposal changes it, and takes the change', () => {
    const m = overlay(approvedBase(), doc('  Sensor[Moisture sensor]', ['| Sensor | Reads soil moisture every minute | R1 | modified |']));
    expect(byAlias(m, 'Sensor')).toMatchObject({ status: 'modified', desc: 'Reads soil moisture every minute' });
  });

  it('marks the source of a new link between two approved elements for review', () => {
    const m = overlay(approvedBase(), doc('  Pump -.->|confirms| Sensor', []));
    expect(byAlias(m, 'Pump').status).toBe('modified');
    expect(m.links).toHaveLength(2);
  });

  it('is a no-op once the proposal has been approved into the file', () => {
    const p = doc(['  Forecast[Rain forecast]', '  Sensor --> Forecast'].join('\n'), ['| Forecast | Asks about rain | R8 | proposed |']);
    const saved = approvedOnly(acceptAll(overlay(approvedBase(), p)));
    const again = overlay(saved, p);
    expect(again.elements.every((e) => e.status === 'approved')).toBe(true);
    expect(again.links).toHaveLength(saved.links.length);
  });
});

describe('addElement', () => {
  it('adds a proposed element with a unique alias and id', () => {
    const m = addElement(addElement(approvedBase(), 'Moisture sensor'), 'Moisture sensor');
    expect(m.elements.slice(2).map((e) => e.status)).toEqual(['proposed', 'proposed']);
    expect(new Set(m.elements.map((e) => e.alias)).size).toBe(4);
    expect(new Set(m.elements.map((e) => e.id)).size).toBe(4);
  });

  it('ignores a blank name', () => {
    expect(addElement(approvedBase(), '   ').elements).toHaveLength(2);
  });
});
