/**
 * Blocks with no links, framed for what they are (core/shared-blocks.ts). Found on the hotel's
 * overview: Domain model, SQLite store and Configuration floated with no line at all, because
 * Kiro left out the links every service has to them, and read as forgotten.
 */
import { describe, expect, it } from 'vitest';
import { parse, print } from '../src/core/mermaid.ts';
import { SHARED_GROUP, UNLINKED_GROUP, withSharedBlocks } from '../src/core/shared-blocks.ts';

const m = parse(['# hotel', '', '```mermaid', 'flowchart TD',
  '  Api[HTTP API]', '  Booking[Booking]', '  Billing[Billing]',
  '  %% shared: every application service', '  Store[(SQLite store)]',
  '  Domain[Domain model]', '  Legacy[Legacy export]',
  '  Api -->|book| Booking', '  Booking -->|invoice| Billing',
  '```', '',
  '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
  '| Api | REST | R1 | approved |', '| Booking | books | R1 | approved |', '| Billing | bills | R1 | approved |',
  '| Store | repositories | R2 | approved |',
  '| Domain | entities; used by every application service (links omitted to keep the diagram readable) | R1 | approved |',
  '| Legacy | old CSV export | R3 | approved |', ''].join('\n'));

describe('blocks with no links', () => {
  it('reads and writes the shared line', () => {
    expect(m.elements.find((e) => e.id === 'store')!.shared).toBe('every application service');
    expect(print(m)).toContain('%% shared: every application service');
    expect(parse(print(m)).elements.find((e) => e.id === 'store')!.shared).toBe('every application service');
  });

  it('frames the shared ones (marked, or saying their links were left out) together', () => {
    const d = withSharedBlocks(m);
    expect(d.groups.find((g) => g.id === SHARED_GROUP)!.members.sort()).toEqual(['domain', 'store']);
  });

  it('frames any other block with no link as not linked, for a reviewer to look at', () => {
    expect(withSharedBlocks(m).groups.find((g) => g.id === UNLINKED_GROUP)!.members).toEqual(['legacy']);
    expect(withSharedBlocks(m, new Set(), false).groups.some((g) => g.id === UNLINKED_GROUP)).toBe(false);
  });

  it('draws a subsystem of one block as the block alone, except while it is being drawn', () => {
    // The haunted ride's "Guest experience" was a border and a title round its one guest app.
    const plain = { ...m, elements: m.elements.filter((e) => ['api', 'booking', 'billing'].includes(e.id)) };
    const g = { ...plain, groups: [{ id: 'front', name: 'Front', members: ['api'] }, { id: 'core', name: 'Core', members: ['booking', 'billing'] }] };
    expect(withSharedBlocks(g).groups.map((x) => x.id)).toEqual(['core']);
    expect(withSharedBlocks(g, new Set(), false).groups.map((x) => x.id)).toEqual(['front', 'core']);
  });

  it('leaves the file as it was, and a diagram with nothing to frame as the same model', () => {
    expect(m.groups).toEqual([]);
    const plain = { ...m, elements: m.elements.filter((e) => ['api', 'booking', 'billing'].includes(e.id)) };
    expect(withSharedBlocks(plain)).toBe(plain);
  });
});

describe('usersOf', () => {
  it('names the blocks whose code refers to a shared block, most files first', async () => {
    const { usersOf } = await import('../src/core/shared-blocks');
    const files = ['src/config/mod.rs', 'src/math.rs', 'src/control/rate/mod.rs', 'src/control/pid/mod.rs', 'src/sensors/imu/mod.rs', 'src/logging/mod.rs'];
    const refs = { 'src/control/rate/mod.rs': ['src/config/mod.rs'], 'src/control/pid/mod.rs': ['src/math.rs'], 'src/sensors/imu/mod.rs': ['src/math.rs'] };
    const core = { id: 'core', name: 'Core', code: ['src/config/', 'src/math.rs'] };
    const elements = [core, { id: 'control', name: 'Control', code: ['src/control/'] }, { id: 'sensing', name: 'Sensing', code: ['src/sensors/'] }, { id: 'logging', name: 'Logging', code: ['src/logging/'] }];
    expect(usersOf(core, elements, files, refs)).toEqual([{ id: 'control', name: 'Control', files: 2 }, { id: 'sensing', name: 'Sensing', files: 1 }]);
  });
});
