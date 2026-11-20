/**
 * Generated code marks which block and requirements it belongs to, so a later step can draw
 * diagrams from the code and trace each step back to the high-level design. These pin the
 * reader of those marks: any comment syntax, the attributes, and every malformed case named.
 */
import { describe, expect, it } from 'vitest';
import { regionsOf, scanMarkers } from '../src/core/markers.ts';

const TS = `import { Slot } from './slot';

// @doppel:begin block=booking-service req=R1,R2 design=clinic-system/scheduling
export class BookingService {
  // @doppel:req R1 -- a booking is created for a free slot
  book(slot: Slot) { return slot; }

  // @doppel:req R2 — overlapping bookings are rejected
  overlaps(a: Slot, b: Slot) { return a.start < b.end && b.start < a.end; }
}
// @doppel:end block=booking-service
`;

describe('reading the markers', () => {
  it('reads a region with its block, requirements, diagram and lines', () => {
    const { regions, problems } = scanMarkers(TS);
    expect(problems).toEqual([]);
    expect(regions).toHaveLength(1);
    expect(regions[0]).toMatchObject({ block: 'booking-service', req: ['R1', 'R2'], design: 'clinic-system/scheduling', start: 3, end: 11 });
  });

  it('reads the requirement tags inside it, with what each part does', () => {
    const [r] = scanMarkers(TS).regions;
    expect(r!.tags).toEqual([
      { req: ['R1'], line: 5, note: 'a booking is created for a free slot' },
      { req: ['R2'], line: 8, note: 'overlapping bookings are rejected' },
    ]);
  });

  it('works in any comment syntax', () => {
    const py = '# @doppel:begin block=report req=R7\ndef run():\n    # @doppel:req R7\n    pass\n# @doppel:end block=report\n';
    const sql = '-- @doppel:begin block=store req=R2,R6\nCREATE TABLE x();\n-- @doppel:end\n';
    const block = '/* @doppel:begin block=ui req=R1 */\n/* @doppel:end block=ui */\n';
    expect(scanMarkers(py).regions[0]).toMatchObject({ block: 'report', req: ['R7'], tags: [{ req: ['R7'], line: 3 }] });
    expect(scanMarkers(sql).regions[0]).toMatchObject({ block: 'store', req: ['R2', 'R6'] });
    expect(scanMarkers(block).regions[0]).toMatchObject({ block: 'ui', req: ['R1'] });
  });

  it('finds every region of a block in a file with several', () => {
    const two = '// @doppel:begin block=a req=R1\n// @doppel:end block=a\n// @doppel:begin block=b req=R2\n// @doppel:end block=b\n// @doppel:begin block=a req=R3\n// @doppel:end block=a\n';
    const scan = scanMarkers(two);
    expect(regionsOf(scan, 'a').map((r) => r.req)).toEqual([['R1'], ['R3']]);
  });
});

describe('saying what is wrong with them', () => {
  it('names a region that is never closed', () => {
    expect(scanMarkers('// @doppel:begin block=a req=R1\ncode\n').problems).toEqual(['line 1: @doppel:begin for "a" is never closed with @doppel:end']);
  });

  it('names an end that closes the wrong block, an end with nothing open, and a nested begin', () => {
    expect(scanMarkers('// @doppel:begin block=a\n// @doppel:end block=b\n').problems[0]).toMatch(/closes the region of "a"/);
    expect(scanMarkers('// @doppel:end block=a\n').problems[0]).toMatch(/no region open/);
    expect(scanMarkers('// @doppel:begin block=a\n// @doppel:begin block=b\n// @doppel:end block=b\n').problems[0]).toMatch(/do not nest/);
  });

  it('names a begin without a block and a requirement tag outside every region', () => {
    expect(scanMarkers('// @doppel:begin req=R1\n').problems[0]).toMatch(/without block=/);
    expect(scanMarkers('// @doppel:req R1\n').problems[0]).toMatch(/outside any/);
  });
});
