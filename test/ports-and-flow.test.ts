/**
 * Making a subsystem diagram readable in the pane it is shown in.
 *
 * Three changes, each pinned here by the property that made it worth doing:
 *  - a diagram can be laid out top down, and keeps its ordering and its subsystems doing so;
 *  - blocks the level above already has are drawn as ports, and nothing is lost by it;
 *  - the direction is picked by how large the diagram will be drawn, not fixed.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid';
import { arrangeAll, flowOf, mergeLayout, nodeHeight, nodeWidth, topDown, type Layout } from '../src/core/layout';
import { contextIds, placePorts, roleOf, withoutPorts, PORT_H } from '../src/core/ports';
import { arrangeFor, scaleIn, tangle } from '../src/core/fit';
import { buses } from '../src/core/bus';
import { elbowRoute, planChannels } from '../src/core/route';
import { labelBox, placeLabels, straighten } from '../src/core/labels';
import type { Model } from '../src/core/model';

const diagram = (title: string, body: string[]) => parse(['# ' + title, '', '```mermaid', 'flowchart LR', ...body.map((l) => '  ' + l), '```', ''].join('\n'));

/** The overview: two apps, three subsystems, one external service. */
const overview = diagram('ride-hailing', [
  'RiderApp[/Rider app/]', 'DriverApp[/Driver app/]',
  'Trips[Trips]', 'Payments[Payments]', 'Support[Support]',
  'MapsProvider[[Maps provider]]',
  'RiderApp --> Trips', 'DriverApp --> Trips', 'Trips --> Payments', 'Support --> Payments', 'Trips --> MapsProvider',
]);

/** One subsystem, as Kiro writes it: its own blocks, plus the outside things it talks to. */
const trips = diagram('ride-hailing/trips', [
  'RiderApp[/Rider app/]', 'DriverApp[/Driver app/]', 'MapsProvider[[Maps provider]]',
  'TripApi[Trip API]', 'Matching[Matching service]', 'Route[Route service]', 'Ingest[Location ingest]',
  'Locations[(Driver location store)]', 'Gateway[Realtime gateway]', 'TripStore[(Trip store)]',
  'RiderApp -->|request ride| TripApi', 'DriverApp -->|accept trip| TripApi', 'DriverApp -->|GPS ping| Ingest',
  'TripApi -->|find driver| Matching', 'TripApi -->|route and ETA| Route', 'TripApi -->|create trip| TripStore',
  'Route -->|directions| MapsProvider', 'Matching -->|read nearby| Locations', 'Matching -->|assign driver| TripStore',
  'Matching -->|offer trip| Gateway', 'Ingest -->|latest position| Locations', 'Ingest -->|driver position| Gateway',
  'Gateway -->|trip status| RiderApp', 'Gateway -->|offers| DriverApp',
]);

const idOf = (m: Model, name: string) => m.elements.find((e) => e.name === name)!.id;
const boxesOf = (m: Model, layout: Layout) => m.elements.filter((e) => layout[e.id]).map((e) => ({
  id: e.id, x: layout[e.id]!.x, y: layout[e.id]!.y, w: nodeWidth(e.name), h: nodeHeight(m),
}));
const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('top-down layout', () => {
  it('turns each column into a row, keeping the order inside it', () => {
    const lr = arrangeAll(trips);
    const td = topDown(trips, lr);
    const ids = trips.elements.map((e) => e.id);
    for (const a of ids) for (const b of ids) {
      if (lr[a]!.x === lr[b]!.x) expect(td[a]!.y, `${a} and ${b} share a column, so share a row`).toBe(td[b]!.y);
      if (lr[a]!.x < lr[b]!.x) expect(td[a]!.y).toBeLessThan(td[b]!.y);
      if (lr[a]!.x === lr[b]!.x && lr[a]!.y < lr[b]!.y) expect(td[a]!.x).toBeLessThan(td[b]!.x);
    }
  });

  it('never puts two blocks on top of each other', () => {
    const td = topDown(trips);
    const boxes = boxesOf(trips, td);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      expect(overlap(boxes[i]!, boxes[j]!), `${boxes[i]!.id} / ${boxes[j]!.id}`).toBe(false);
    }
  });

  it('keeps each subsystem in a lane of its own, so no frame covers another', () => {
    const grouped = parse(['# g', '', '```mermaid', 'flowchart LR',
      '  subgraph A [Alpha]', '    A1[Alpha one]', '    A2[Alpha two]', '  end',
      '  subgraph B [Beta]', '    B1[Beta one]', '    B2[Beta two]', '  end',
      '  A1 --> A2', 'B1 --> B2', '  A1 --> B2', '  B1 --> A2', '```', ''].join('\n'));
    const td = topDown(grouped);
    const span = (g: Model['groups'][number]) => {
      const bs = boxesOf(grouped, td).filter((b) => g.members.includes(b.id));
      return { x0: Math.min(...bs.map((b) => b.x)), x1: Math.max(...bs.map((b) => b.x + b.w)) };
    };
    const [a, b] = grouped.groups.map(span);
    expect(a!.x1 < b!.x0 || b!.x1 < a!.x0, 'the two subsystems share columns').toBe(true);
  });

  it('is read back as top down, and an ordinary layout as left to right', () => {
    expect(flowOf(trips, arrangeAll(trips))).toBe('LR');
    expect(flowOf(trips, topDown(trips))).toBe('TD');
  });

  it('places a newcomer below what it links to, not beside it', () => {
    const td = topDown(trips);
    const grown = diagram('t', [...trips.elements.map((e) => `${e.alias}[${e.name}]`), 'Audit[Audit log]',
      ...trips.links.map((l) => `${trips.elements.find((e) => e.id === l.from)!.alias} --> ${trips.elements.find((e) => e.id === l.to)!.alias}`),
      'TripStore --> Audit']);
    const merged = mergeLayout(grown, td);
    const audit = idOf(grown, 'Audit log'), store = idOf(grown, 'Trip store');
    expect(merged[audit]!.y).toBeGreaterThan(merged[store]!.y);
  });
});

describe('context as ports', () => {
  it('finds the blocks the level above already has, by id or by name', () => {
    const ports = contextIds(trips, overview);
    expect([...ports].map((id) => trips.elements.find((e) => e.id === id)!.name).sort())
      .toEqual(['Driver app', 'Maps provider', 'Rider app']);
  });

  it('does not guess: a name that merely resembles one above is the subsystem\'s own', () => {
    const near = diagram('x', ['Trip[Trip API]', 'Store[(Trip store)]', 'Trip --> Store']);
    expect(contextIds(near, overview).size).toBe(0);
  });

  it('leaves a diagram alone when hardly anything of its own would be left', () => {
    const thin = diagram('x', ['RiderApp[/Rider app/]', 'DriverApp[/Driver app/]', 'One[Only block]', 'RiderApp --> One', 'DriverApp --> One']);
    expect(contextIds(thin, overview).size).toBe(0);
  });

  it('has no context at the top level', () => {
    expect(contextIds(overview, null).size).toBe(0);
  });

  it('draws each port the way the level above has it: the apps as inputs, once, though the gateway answers them', () => {
    const self = overview.elements.find((e) => e.name === 'Trips')!.id;
    const ports = contextIds(trips, overview, self);
    const id = (name: string) => trips.elements.find((e) => e.name === name)!.id;
    expect(roleOf(trips, ports, id('Rider app'))).toBe('in');
    expect(roleOf(trips, ports, id('Driver app'))).toBe('in');
    expect(roleOf(trips, ports, id('Maps provider'))).toBe('out');
    for (const flow of ['LR', 'TD'] as const) {
      const inner = withoutPorts(trips, ports);
      const layout = flow === 'LR' ? arrangeAll(inner) : topDown(inner);
      const placed = placePorts(trips, layout, ports, flow)!;
      expect([...placed.boxes.keys()].sort()).toEqual([id('Driver app'), id('Maps provider'), id('Rider app')].sort());
      // Inputs on the edge the flow starts from, the output on the one it ends at.
      const start = flow === 'LR' ? placed.frame.x : placed.frame.y;
      const end = flow === 'LR' ? placed.frame.x + placed.frame.w : placed.frame.y + placed.frame.h;
      const at = (k: string) => { const b = placed.boxes.get(k)!; return flow === 'LR' ? b.x + b.w / 2 : b.y + b.h / 2; };
      expect(Math.abs(at(id('Rider app')) - start)).toBeLessThanOrEqual(1);
      expect(Math.abs(at(id('Driver app')) - start)).toBeLessThanOrEqual(1);
      expect(Math.abs(at(id('Maps provider')) - end)).toBeLessThanOrEqual(1);
    }
  });

  it('reads a port off the subsystem\'s own lines only where the level above does not connect it', () => {
    const ports = contextIds(trips, overview); // no block named for the subsystem: nothing to read
    const id = (name: string) => trips.elements.find((e) => e.name === name)!.id;
    expect(roleOf(trips, ports, id('Rider app'))).toBe('both');
  });

  it('takes ports out of what is arranged, but keeps every link in the file', () => {
    const ports = contextIds(trips, overview);
    const inner = withoutPorts(trips, ports);
    expect(inner.elements).toHaveLength(7);
    expect(inner.links.every((l) => !ports.has(l.from) && !ports.has(l.to))).toBe(true);
    expect(trips.links).toHaveLength(14); // the model itself is untouched
  });

  for (const flow of ['LR', 'TD'] as const) {
    it(`puts ports on the frame edge, senders where the flow starts (${flow})`, () => {
      const ports = contextIds(trips, overview);
      const inner = withoutPorts(trips, ports);
      const layout = flow === 'LR' ? arrangeAll(inner) : topDown(inner);
      const placed = placePorts(trips, layout, ports, flow)!;
      const f = placed.frame;
      // every block of the subsystem is inside the frame
      for (const b of boxesOf(inner, layout)) {
        expect(b.x >= f.x && b.y >= f.y && b.x + b.w <= f.x + f.w && b.y + b.h <= f.y + f.h, b.id).toBe(true);
      }
      const centreOn = (id: string) => {
        const b = placed.boxes.get(id)!;
        return flow === 'LR' ? b.x + b.w / 2 : b.y + b.h / 2;
      };
      const start = flow === 'LR' ? f.x : f.y, end = flow === 'LR' ? f.x + f.w : f.y + f.h;
      // centred on the edge, give or take the rounding to whole pixels
      const on = (id: string, edge: number) => expect(Math.abs(centreOn(id) - edge), id).toBeLessThanOrEqual(1);
      // the apps both call in and are called back, so each is drawn twice: once where the
      // flow starts, for the calls it makes, and once where it ends, for the calls it gets
      on(`${idOf(trips, 'Rider app')}@in`, start);
      on(`${idOf(trips, 'Rider app')}@out`, end);
      on(`${idOf(trips, 'Driver app')}@in`, start);
      on(`${idOf(trips, 'Driver app')}@out`, end);
      on(idOf(trips, 'Maps provider'), end); // only called: drawn once
      expect(placed.boxes.get(idOf(trips, 'Maps provider'))!.h).toBe(PORT_H);
      expect(placed.boxes.has(idOf(trips, 'Rider app')), 'a two-way port has no single pill').toBe(false);
      // a port never covers one of the subsystem's own blocks
      for (const pb of placed.boxes.values()) for (const b of boxesOf(inner, layout)) expect(overlap(pb, b), b.id).toBe(false);
      // and no two ports touch
      const pb = [...placed.boxes.values()];
      for (let i = 0; i < pb.length; i++) for (let j = i + 1; j < pb.length; j++) expect(overlap(pb[i]!, pb[j]!)).toBe(false);
    });
  }
});

describe('choosing the direction', () => {
  it('draws Kiro\'s subsystem larger than the fixed left-to-right layout did', () => {
    const ports = contextIds(trips, overview);
    const pane = { w: 1150, h: 690 };
    const before = scaleIn(trips, arrangeAll(trips), pane);
    const { layout } = arrangeFor(trips, pane, ports);
    const after = scaleIn(trips, layout, pane, ports);
    expect(after).toBeGreaterThan(before * 1.3);
  });

  it('picks the larger drawing while one direction is too small to read', () => {
    const pane = { w: 1150, h: 690 };
    const lr = scaleIn(trips, arrangeAll(trips), pane);
    const td = scaleIn(trips, topDown(trips), pane);
    expect(Math.max(lr, td)).toBeGreaterThan(Math.min(lr, td) * 1.3); // a real difference
    expect(scaleIn(trips, arrangeFor(trips, pane).layout, pane)).toBeCloseTo(Math.max(lr, td), 5);
  });

  it('once both are large enough, picks the less tangled one', () => {
    const pane = { w: 5000, h: 5000 }; // room for either at full size
    const { layout } = arrangeFor(trips, pane);
    const mess = (l: Layout) => { const t = tangle(trips, l, new Set()); return t.crossings + t.detours; };
    expect(mess(layout)).toBe(Math.min(mess(arrangeAll(trips)), mess(topDown(trips))));
  });

  it('keeps left to right when there is nothing to gain', () => {
    const tiny = diagram('t', ['A[One]', 'B[Two]', 'A --> B']);
    expect(arrangeFor(tiny).flow).toBe('LR');
  });
});

describe('top down, the rest of the drawing follows', () => {
  it('bundles a fan across rows, not columns', () => {
    const fan = diagram('f', ['Hub[Gateway]', 'S0[Service 0]', 'S1[Service 1]', 'S2[Service 2]', 'Hub --> S0', 'Hub --> S1', 'Hub --> S2']);
    const td = topDown(fan);
    expect(buses(fan, td, 3, 'TD')).toHaveLength(1);
    // read as columns, a top-down layout has the peers in three different ones
    expect(buses(fan, td, 3, 'LR')).toHaveLength(0);
  });

  it('leaves by the bottom for the row below, even when that row is further away sideways', () => {
    const from = { x: 0, y: 0, w: 170, h: 56 };
    const to = { x: 500, y: 126, w: 170, h: 56 };
    expect(elbowRoute(from, to, [], 'LR')[0]).toEqual({ x: 170, y: 28 }); // geometry alone: out of the side
    expect(elbowRoute(from, to, [], 'TD')[0]).toEqual({ x: 85, y: 56 }); // top down: out of the bottom
  });
});

describe('lines that share a gap', () => {
  const box = (x: number, y: number) => ({ x, y, w: 170, h: 56 });
  it('gives unrelated links their own track, and lets a fork share one', () => {
    // three blocks above, three below; A->D and B->F overlap but are unrelated, A->E forks from A->D
    const A = box(0, 0), B = box(200, 0), D = box(0, 160), E = box(400, 160), F = box(400, 160);
    const ch = planChannels([
      { from: A, to: E, fromId: 'a', toId: 'e' },
      { from: B, to: F, fromId: 'b', toId: 'f' },
      { from: A, to: D, fromId: 'a', toId: 'd' },
    ], 'TD');
    expect(ch[0]).not.toBe(ch[1]); // a->e and b->f run over the same stretch: separate
    expect(ch[0]).toBe(ch[2]); // a->e and a->d leave the same block: one fork
  });

  it('leaves a link alone when nothing shares its gap', () => {
    const ch = planChannels([{ from: box(0, 0), to: box(0, 160), fromId: 'a', toId: 'b' }], 'TD');
    expect(ch[0]).toBe((0 + 56 + 18 + 160 - 18) / 2);
  });
});

describe('placing labels', () => {
  it('reads an elbow as its straight stretches', () => {
    expect(straighten([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }]))
      .toEqual([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }]);
  });

  it('keeps two labels on links from one block apart, and off the blocks', () => {
    const blocks = [{ x: 0, y: 0, w: 170, h: 56 }, { x: 400, y: 0, w: 170, h: 56 }, { x: 400, y: 160, w: 170, h: 56 }];
    // both leave the first block along the same stretch, then part
    const one = [{ x: 170, y: 28 }, { x: 285, y: 28 }, { x: 400, y: 28 }];
    const two = [{ x: 170, y: 28 }, { x: 285, y: 28 }, { x: 285, y: 188 }, { x: 400, y: 188 }];
    const spots = placeLabels([
      { key: '1', text: 'check refund rules', points: one, line: 0 },
      { key: '2', text: 'record review and decision', points: two, line: 1 },
    ], blocks, [one, two]);
    const b1 = labelBox('check refund rules', spots.get('1')!), b2 = labelBox('record review and decision', spots.get('2')!);
    expect(overlap(b1, b2)).toBe(false);
    for (const b of blocks) { expect(overlap(b1, b)).toBe(false); expect(overlap(b2, b)).toBe(false); }
  });
});

describe('arrow stems', () => {
  it('moves a bend back so the arrow has a straight stem before it', async () => {
    const { keepStems } = await import('../src/core/route');
    // across, then down only 4 units into the target: the arrow would sit on the corner
    const out = keepStems([{ x: 0, y: 0 }, { x: 0, y: 40 }, { x: 100, y: 40 }, { x: 100, y: 44 }]);
    expect(out[3]!.y - out[2]!.y).toBe(16);
    expect(out[1]!.y).toBe(out[2]!.y); // the crossing segment moved with it, still level
  });

  it('leaves a route alone when its stems are long enough', async () => {
    const { keepStems } = await import('../src/core/route');
    const pts = [{ x: 0, y: 0 }, { x: 0, y: 40 }, { x: 100, y: 40 }, { x: 100, y: 90 }];
    expect(keepStems(pts)).toEqual(pts);
  });
});

describe('a caller that reads back what it called', () => {
  // The drone's State estimation: the app calls both estimators and reads their estimates back.
  const inner = (back: boolean) => diagram('state-estimation', [
    'App[Flight controller app]', 'Att[Attitude estimator]', 'Pos[Position estimator]',
    'App -->|gyro, accel| Att', 'App -->|accel, attitude, fixes| Pos',
    ...(back ? ['Att -->|attitude| App', 'Pos -->|position estimate| App'] : []),
  ]);
  const top = (back: boolean) => diagram('quadflight', [
    'App[Flight controller app]', 'StateEstimation[State estimation]', 'Control[Control]',
    'App -->|gyro, accel, fixes| StateEstimation', 'App -->|setpoints| Control',
    ...(back ? ['StateEstimation -->|attitude, position estimate| App'] : []),
  ]);
  const roleOfApp = (backUp: boolean, backIn: boolean) => {
    const m = inner(backIn);
    const up = top(backUp);
    const ports = contextIds(m, up, up.elements.find((e) => e.name === 'State estimation')!.id);
    return roleOf(m, ports, m.elements.find((e) => e.name === 'Flight controller app')!.id);
  };

  it('is one input pill while only the call is drawn, as the overview has it', () => {
    expect(roleOfApp(false, false)).toBe('in');
    // A return drawn only inside still follows the overview: one pill, where the diagram above has it.
    expect(roleOfApp(false, true)).toBe('in');
  });
  it('is an input pill and an output pill once what comes back is drawn on both levels', () => {
    expect(roleOfApp(true, true)).toBe('both');
  });
});
