/**
 * Several layout engines, measured, and the best drawing kept.
 *
 * What is pinned here is what makes that safe to rely on: every engine draws every link,
 * Doppelgeist's own layout is always a candidate (so Auto is never worse than before), a saved
 * Arrange finds its drawing again, and a drawing that no longer matches the diagram is dropped
 * rather than drawn over blocks that have moved.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid';
import { arrangeAll, nodeWidth } from '../src/core/layout';
import { contextIds, withoutPorts } from '../src/core/ports';
import { doppelGeometry, relationships, seatPills, type Geometry } from '../src/core/geometry';
import { elkGeometry, ELK_SETTINGS } from '../src/core/elk';
import { candidates, matchSaved, measure, SAME_PICTURE, sameArrangement, scoreOf, type Candidate } from '../src/core/auto';
import { mutualSubsystems } from '../src/core/limits';
import { drawingFits } from '../src/ui/render';
import type { Model } from '../src/core/model';

const diagram = (title: string, body: string[]) => parse(['# ' + title, '', '```mermaid', 'flowchart LR', ...body.map((l) => '  ' + l), '```', ''].join('\n'));

const overview = diagram('ride-hailing', [
  'RiderApp[/Rider app/]', 'Trips[Trips]', 'Payments[Payments]', 'Maps[[Maps provider]]',
  'RiderApp --> Trips', 'Trips --> Payments', 'Trips --> Maps',
]);
const trips = diagram('ride-hailing/trips', [
  'RiderApp[/Rider app/]', 'Maps[[Maps provider]]',
  'TripApi[Trip API]', 'Matching[Matching service]', 'Route[Route service]', 'Store[(Trip store)]', 'Gateway[Realtime gateway]',
  'RiderApp -->|request ride| TripApi', 'TripApi -->|find driver| Matching', 'TripApi -->|route request| Route',
  'Route -->|route and ETA| TripApi', 'Route -->|directions| Maps', 'Matching -->|assign| Store',
  'Matching -->|offer| Gateway', 'Gateway -->|trip status| RiderApp',
]);
const ports = contextIds(trips, overview);
const pane = { w: 1500, h: 860, inset: 320 };
const opts = { ports, title: 'Trips', style: 'elbow' as const, merge: true };
const id = (m: Model, name: string) => m.elements.find((e) => e.name === name)!.id;

describe('what gets drawn', () => {
  it('merges a call and its answer into one two-headed line, labelled both ways', () => {
    const rels = relationships(trips, ports, true);
    const pair = rels.find((r) => r.links.length === 2)!;
    expect(pair.both).toBe(true);
    expect(pair.labels).toEqual(['→ route request', '← route and ETA']);
    expect(rels).toHaveLength(trips.links.length - 1);
  });

  it('keeps them as two lines when merging is off', () => {
    expect(relationships(trips, ports, false)).toHaveLength(trips.links.length);
  });

  it('does not merge a proposed link with an approved one', () => {
    const mixed: Model = { ...trips, links: trips.links.map((l) => (l.label === 'route and ETA' ? { ...l, proposed: true } : l)) };
    expect(relationships(mixed, ports, true).filter((r) => r.links.length === 2)).toHaveLength(0);
  });

  it('draws a port that calls in and is called back twice, each with its own lines', () => {
    const g = doppelGeometry(trips, arrangeAll(trips), opts);
    const rider = id(trips, 'Rider app');
    expect(g.pills.map((p) => p.key).sort()).toEqual([`${rider}@in`, `${rider}@out`, id(trips, 'Maps provider')].sort());
    expect(g.lines.find((l) => l.labels.includes('request ride'))!.from).toBe(`${rider}@in`);
    expect(g.lines.find((l) => l.labels.includes('trip status'))!.to).toBe(`${rider}@out`);
  });
});

describe('the ELK engine', () => {
  it('places every block, draws every link, and stores the positions it drew from', async () => {
    const { geometry: g, layout } = await elkGeometry(trips, opts, ELK_SETTINGS[0]!);
    for (const e of trips.elements.filter((x) => !ports.has(x.id))) {
      expect(g.boxes.get(e.id), e.name).toBeTruthy();
      expect(layout[e.id]).toEqual({ x: g.boxes.get(e.id)!.x, y: g.boxes.get(e.id)!.y });
    }
    const drawn = new Set(g.lines.flatMap((l) => l.links));
    trips.links.forEach((_, i) => expect(drawn.has(i), `link ${i}`).toBe(true));
    expect(g.lines.every((l) => l.points.length >= 2)).toBe(true);
  });

  it('puts a port where the flow starts when it calls in, and where it ends when it is called', async () => {
    const { geometry: g } = await elkGeometry(trips, opts, ELK_SETTINGS.find((s) => s.dir === 'DOWN')!);
    const rider = id(trips, 'Rider app');
    const top = Math.min(...[...g.boxes.values()].map((b) => b.y));
    const bottom = Math.max(...[...g.boxes.values()].map((b) => b.y + b.h));
    expect(g.pills.find((p) => p.key === `${rider}@in`)!.box.y).toBeLessThan(top);
    expect(g.pills.find((p) => p.key === `${rider}@out`)!.box.y).toBeGreaterThan(bottom);
  });

  it('draws the context frame round the subsystem, with every block inside it', async () => {
    const { geometry: g } = await elkGeometry(trips, opts, ELK_SETTINGS[0]!);
    const f = g.frames.find((x) => x.context)!.box;
    for (const b of g.boxes.values()) expect(b.x >= f.x && b.y >= f.y && b.x + b.w <= f.x + f.w && b.y + b.h <= f.y + f.h).toBe(true);
  });

  it('lays the same diagram out the same way every time', async () => {
    const a = await elkGeometry(trips, opts, ELK_SETTINGS[1]!);
    const b = await elkGeometry(trips, opts, ELK_SETTINGS[1]!);
    expect(a.layout).toEqual(b.layout);
  });
});

describe('Auto', () => {
  it('scores Doppelgeist’s own layout too, and never keeps anything that scores worse', async () => {
    const all = await candidates(trips, opts, pane);
    expect(all.some((c) => c.geometry.engine === 'doppel')).toBe(true);
    expect(all.some((c) => c.geometry.engine === 'elk')).toBe(true);
    for (const c of all) expect(all[0]!.score).toBeGreaterThanOrEqual(c.score);
  });

  it('uses only the engine asked for', async () => {
    expect((await candidates(trips, opts, pane, 'doppel')).every((c) => c.geometry.engine === 'doppel')).toBe(true);
    expect((await candidates(trips, opts, pane, 'elk')).every((c) => c.geometry.engine === 'elk')).toBe(true);
  });

  it('beats Doppelgeist’s own engine on Kiro’s trips diagram', async () => {
    const [best] = await candidates(trips, opts, pane);
    const own = doppelGeometry(trips, arrangeAll(trips), opts);
    expect(best!.metrics.crossings).toBeLessThanOrEqual(measure(trips, own, pane).crossings);
    expect(best!.score).toBeGreaterThanOrEqual(scoreOf(measure(trips, own, pane)));
  });

  it('finds the drawing a saved Arrange came from, and nothing for a layout someone dragged', async () => {
    const { layout } = await elkGeometry(trips, opts, ELK_SETTINGS[2]!);
    expect(await matchSaved(trips, layout, opts, pane)).not.toBeNull();
    const dragged = { ...layout, [id(trips, 'Trip API')]: { x: layout[id(trips, 'Trip API')]!.x + 40, y: layout[id(trips, 'Trip API')]!.y } };
    expect(await matchSaved(trips, dragged, opts, pane)).toBeNull();
  });

  it('drops an engine’s drawing once it no longer matches: a drag, a rename, a new link', async () => {
    const { geometry: g, layout } = await elkGeometry(trips, opts, ELK_SETTINGS[0]!);
    expect(drawingFits(trips, ports, layout, g)).toBe(true);
    const api = id(trips, 'Trip API');
    expect(drawingFits(trips, ports, { ...layout, [api]: { x: layout[api]!.x + 8, y: layout[api]!.y } }, g)).toBe(false);
    const renamed = { ...trips, elements: trips.elements.map((e) => (e.id === api ? { ...e, name: 'Trip API gateway service' } : e)) };
    expect(nodeWidth('Trip API gateway service')).not.toBe(nodeWidth('Trip API'));
    expect(drawingFits(renamed, ports, layout, g)).toBe(false);
    const linked = { ...trips, links: [...trips.links, { ...trips.links[0]!, from: api, to: id(trips, 'Trip store'), label: 'new' }] };
    expect(drawingFits(linked, ports, layout, g)).toBe(false);
  });
});

describe('subsystems that call each other both ways', () => {
  const both = parse(['# m', '', '```mermaid', 'flowchart LR',
    '  subgraph A [Room booking]', '    Svc[Booking service]', '    Store[(Booking store)]', '  end',
    '  subgraph B [Calendar]', '    Queue[[Sync queue]]', '    Worker[Sync worker]', '  end',
    '  Svc -->|booking changed| Queue', '  Worker -->|store event id| Store', '  Svc --> Store', '  Queue --> Worker',
    '```', ''].join('\n'));

  it('are reported, naming both and a link each way', () => {
    const [issue] = mutualSubsystems(both);
    expect(issue!.code).toBe('mutual-subsystems');
    expect(issue!.message).toContain('"Room booking" and "Calendar"');
    expect(issue!.message).toContain('Booking service → Sync queue (booking changed)');
    expect(issue!.message).toContain('Sync worker → Booking store (store event id)');
  });

  it('suggest moving the shared store only when that really breaks the cycle', () => {
    expect(mutualSubsystems(both)[0]!.message).toContain('Moving "Booking store" out of its subsystem would break the cycle');
    const tangled = { ...both, links: [...both.links, { ...both.links[0]!, from: id(both, 'Sync worker'), to: id(both, 'Booking service'), label: 'retry' }] };
    expect(mutualSubsystems(tangled)[0]!.message).not.toContain('would break the cycle');
  });

  it('are not reported when the dependency runs one way', () => {
    const oneWay = { ...both, links: both.links.filter((l) => l.label !== 'store event id') };
    expect(mutualSubsystems(oneWay)).toHaveLength(0);
  });
});

describe('fewer lines on a dense diagram: stubs', () => {
  // a small mesh: more than 1.25 links per block, with lines that have to cross
  const mesh = diagram('mesh', [
    'A[Alpha api]', 'B[Beta worker]', 'C[Gamma service]', 'D[(Delta store)]', 'E[Epsilon job]', 'F[Phi gateway]',
    'A -->|a to d| D', 'B -->|b to e| E', 'C -->|c to f| F', 'A --> E', 'B --> F', 'C --> D', 'D --> B', 'E --> C', 'F --> A',
  ]);
  const meshOpts = { ports: new Set<string>(), style: 'elbow' as const, merge: true };

  it('counts a diagram as dense above 1.25 links per block', async () => {
    const { isDense } = await import('../src/core/stubs');
    expect(isDense(mesh)).toBe(true);
    expect(isDense(overview)).toBe(false);
  });

  // a dense subsystem whose context lines travel: the apps call in and are called back
  const shopParent = diagram('sys', ['App[/Mobile app/]', 'Pay[[Card processor]]', 'Mail[[Mail service]]', 'Core[Core]', 'App --> Core', 'Core --> Pay', 'Core --> Mail']);
  const shop = diagram('sys/core', ['App[/Mobile app/]', 'Pay[[Card processor]]', 'Mail[[Mail service]]',
    'Api[Order API]', 'Cart[Cart service]', 'Price[Pricing]', 'Stock[(Stock store)]', 'Orders[(Order store)]', 'Notify[Notifier]',
    'App -->|place order| Api', 'App -->|browse| Cart', 'Api --> Cart', 'Api --> Price', 'Cart --> Stock', 'Price --> Stock',
    'Api -->|save| Orders', 'Orders --> Notify', 'Api -->|charge card| Pay', 'Notify -->|send receipt| Mail', 'Notify -->|push status| App', 'Price -->|quote| App']);
  const shopPorts = contextIds(shop, shopParent);

  it('keeps every line to the level above on its pill, never as a connector', async () => {
    const [best] = await candidates(shop, { ports: shopPorts, style: 'elbow', merge: true }, pane);
    expect(best!.geometry.lines.filter((l) => l.stub && l.port)).toHaveLength(0);
    for (const id of shopPorts) expect(best!.geometry.pills.some((p) => p.id === id), id).toBe(true);
  });

  it('turns the long internal lines of a crowded diagram into lettered connector pairs', async () => {
    const { readFileSync } = await import('node:fs');
    const meeting = parse(readFileSync('test/fixtures/kiro-meeting-room-booking.md', 'utf8'));
    const [best] = await candidates(meeting, { ports: new Set(), style: 'elbow', merge: true }, pane);
    const stubs = best!.geometry.lines.filter((l) => l.stub);
    expect(stubs.length).toBeGreaterThan(0);
    // each connection is a pair: one circle where it leaves, one with the same letter where it arrives
    const byLetter = new Map<string, string[]>();
    for (const x of stubs) byLetter.set(x.labels[0]!, [...(byLetter.get(x.labels[0]!) ?? []), x.stub!]);
    for (const [letter, kinds] of byLetter) expect(kinds.sort(), letter).toEqual(['in', 'out']);
    const drawn = new Set(best!.geometry.lines.flatMap((l) => l.links));
    meeting.links.forEach((_, i) => expect(drawn.has(i), `link ${i}`).toBe(true));
    expect(drawingFits(meeting, new Set(), best!.layout, best!.geometry)).toBe(true);
    expect(best!.metrics.wraps).toBe(0);
  });

  it('never stubs a short line between blocks that sit side by side, even one that crosses', async () => {
    const { chooseStubs } = await import('../src/core/stubs');
    const box = (x: number, y: number) => ({ x, y, w: 100, h: 50 });
    const line = (key: string, pts: [number, number][], port = false) => ({
      key, links: [Number(key)], from: 'a', to: 'b', d: '', points: pts.map(([x, y]) => ({ x, y })), curve: false, both: false, proposed: false, port, labels: [],
    });
    // two short lines that cross in the middle of four blocks
    const g = {
      engine: 'doppel' as const, setting: '', flow: 'LR' as const, pills: [], frames: [], buses: [],
      boxes: new Map([['a', box(0, 0)], ['b', box(200, 120)], ['c', box(0, 120)], ['d', box(200, 0)]]),
      lines: [line('0', [[100, 25], [200, 145]]), line('1', [[100, 145], [200, 25]])],
    };
    expect(chooseStubs(g, (l) => l.points).size).toBe(0);
    // a line far longer than the rest that crosses them is worth a connector…
    g.lines.push(line('2', [[50, 0], [50, -400], [150, -400], [150, 200]]));
    expect([...chooseStubs(g, (l) => l.points)]).toEqual([2]);
    // …unless it goes to the level above: that one keeps its pill on the boundary
    g.lines[2] = line('2', [[50, 0], [50, -400], [150, -400], [150, 200]], true);
    expect(chooseStubs(g, (l) => l.points).size).toBe(0);
  });

  it('says whether a saved arrangement was an engine\'s, apart from its positions and connectors', async () => {
    const { splitStubs, ENGINE_MARK } = await import('../src/core/stubs');
    const saved = { api: { x: 1, y: 2 }, '@stub:api>db': { x: 0, y: 0 }, [ENGINE_MARK]: { x: 0, y: 0 } };
    expect(splitStubs(saved)).toEqual({ layout: { api: { x: 1, y: 2 } }, stubs: ['@stub:api>db'], byEngine: true });
    expect(splitStubs({ api: { x: 1, y: 2 } }).byEngine).toBe(false);
  });

  it('counts density by the lines drawn, and gives links the same way between two blocks one connector', async () => {
    // The parcel locker's v2: three more links between blocks already joined, the same five lines.
    const { isDense, addStubs, withoutLinks } = await import('../src/core/stubs');
    const lockers = diagram('lockers', ['App[/Courier app/]', 'Back[Backend]', 'Mq>MQTT broker]', 'Ctl[[Locker controller]]', 'Sms[[SMS provider]]', 'Db[(Database)]',
      'App -->|drop| Back', 'Back -->|locker id| App', 'Back -->|unlock| Mq', 'Mq -->|unlock| Ctl', 'Ctl -->|closed| Mq', 'Mq -->|closed| Back',
      'Back -->|code| Sms', 'Back -->|rows| Db', 'App -->|overdue list| Back', 'Back -->|overdue parcels| App', 'Back -->|reminder| Sms']);
    expect(lockers.links).toHaveLength(11);
    expect(isDense(lockers)).toBe(false);
    // The two links from the backend to the SMS provider, as connectors: one letter, one pair.
    const drop = new Set([6, 10]);
    const { model, back } = withoutLinks(lockers, drop);
    const [best] = await candidates(model, { ports: new Set(), style: 'elbow', merge: true }, pane);
    const g = addStubs(lockers, best!.geometry, back, drop);
    const stubs = g.lines.filter((l) => l.stub);
    expect(stubs.map((l) => l.stub).sort()).toEqual(['in', 'out']);
    expect(new Set(stubs.map((l) => l.labels[0])).size).toBe(1);
    expect([...stubs[0]!.links].sort((x, y) => x - y)).toEqual([6, 10]);
  });

  it('joins a stub\'s blocks by a line again when they end up side by side with nothing between', async () => {
    // The haunted ride: laid out without them, the payment provider landed right beside the backend.
    const { neighbourStubs } = await import('../src/core/stubs');
    const m = diagram('pay', ['Back[Backend]', 'Pay[[Payment provider]]', 'Db[(Database)]', 'Far[Far away]',
      'Back -->|charge| Pay', 'Pay -->|result| Back', 'Back --> Far']);
    const box = (x: number, y: number) => ({ x, y, w: 160, h: 70 });
    const g = {
      engine: 'doppel' as const, setting: '', flow: 'LR' as const, pills: [], frames: [], buses: [], lines: [],
      boxes: new Map([['back', box(0, 0)], ['pay', box(260, 20)], ['db', box(0, 200)], ['far', box(900, 600)]]),
    };
    // beside each other (100 apart): both lines back; far apart: still a connector
    expect([...neighbourStubs(m, g, new Set([0, 1, 2]))].sort()).toEqual([0, 1]);
    // something between them: a connector
    g.boxes.set('db', box(180, 30));
    expect(neighbourStubs(m, g, new Set([0, 1])).size).toBe(0);
    g.boxes.set('db', box(0, 200));
    // arranged by hand, only where the words fit: 30 apart they do not
    g.boxes.set('pay', box(190, 20));
    expect(neighbourStubs(m, g, new Set([0, 1]), { fit: true }).size).toBe(0);
    expect(neighbourStubs(m, g, new Set([0, 1])).size).toBe(2);
  });

  it('draws every line when fewer lines is off', async () => {
    const all = await candidates(mesh, { ...meshOpts, merge: false }, pane);
    expect(all.every((c) => c.geometry.lines.every((l) => !l.stub))).toBe(true);
  });

  it('leaves a sparse diagram alone', async () => {
    const all = await candidates(overview, { ports: new Set(), style: 'elbow', merge: true }, pane);
    expect(all.every((c) => c.geometry.lines.every((l) => !l.stub))).toBe(true);
  });

  it('gives a port no pill once every line to it is a stub', async () => {
    const { placePorts } = await import('../src/core/ports');
    const maps = id(trips, 'Maps provider');
    const without = { ...trips, links: trips.links.filter((l) => l.to !== maps && l.from !== maps) };
    const placed = placePorts(without, arrangeAll(without), ports, 'LR')!;
    expect(placed.boxes.has(maps)).toBe(false);
  });
});

describe('pills on the frame', () => {
  const frameOf = (g: Geometry) => g.frames.find((f) => f.context)!.box;
  /** Which edge of the frame a pill's centre sits on, if any. */
  const edgeOf = (g: Geometry, key: string) => {
    const f = frameOf(g), b = g.pills.find((p) => p.key === key)!.box;
    const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const near = (a: number, z: number) => Math.abs(a - z) <= 1;
    const acrossX = c.x >= f.x && c.x <= f.x + f.w, acrossY = c.y >= f.y && c.y <= f.y + f.h;
    if (near(c.y, f.y) && acrossX) return 'top';
    if (near(c.y, f.y + f.h) && acrossX) return 'bottom';
    if (near(c.x, f.x) && acrossY) return 'left';
    if (near(c.x, f.x + f.w) && acrossY) return 'right';
    return null;
  };
  const rider = id(trips, 'Rider app');
  const elk = async () => seatPills(trips, (await elkGeometry(trips, opts, ELK_SETTINGS.find((s) => s.dir === 'DOWN')!)).geometry, ports, new Map(), 'elbow');

  it('seats every pill ELK draws on the frame: one sending in top or left, the rest right or bottom', async () => {
    for (const s of ELK_SETTINGS) {
      const g = seatPills(trips, (await elkGeometry(trips, opts, s)).geometry, ports, new Map(), 'elbow');
      for (const p of g.pills) {
        const sendsIn = p.key.endsWith('@in');
        expect(sendsIn ? ['top', 'left'] : ['right', 'bottom']).toContain(edgeOf(g, p.key));
      }
    }
  });

  it('never seats two pills on top of each other', async () => {
    const hit = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const s of ELK_SETTINGS) {
      const g = seatPills(trips, (await elkGeometry(trips, opts, s)).geometry, ports, new Map(), 'elbow');
      g.pills.forEach((p, i) => g.pills.slice(i + 1).forEach((q) => expect(hit(p.box, q.box)).toBe(false)));
    }
  });

  it('leaves room inside the frame for the half of each pill that sits in it', async () => {
    for (const s of ELK_SETTINGS) {
      const g = seatPills(trips, (await elkGeometry(trips, opts, s)).geometry, ports, new Map(), 'elbow');
      const hit = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      for (const p of g.pills) for (const b of g.boxes.values()) expect(hit(p.box, b)).toBe(false);
    }
  });

  it('leaves a drawing whose pills are already on the frame exactly as it is', () => {
    const g = doppelGeometry(trips, arrangeAll(withoutPorts(trips, ports)), opts);
    expect(seatPills(trips, g, ports, new Map(), 'elbow')).toBe(g);
  });

  it('slides a dragged pill along its own edges, and moves nothing else', async () => {
    const g0 = await elk();
    const f = frameOf(g0);
    // Let go well below and to the left of the frame: the nearest edge it may use is the bottom.
    const g = seatPills(trips, g0, ports, new Map([[`${rider}@out`, { x: f.x - 200, y: f.y + f.h + 200 }]]), 'elbow');
    expect(edgeOf(g, `${rider}@out`)).toBe('bottom');
    for (const p of g.pills) if (p.key !== `${rider}@out`) expect(p.box).toEqual(g0.pills.find((q) => q.key === p.key)!.box);
    expect([...g.boxes]).toEqual([...g0.boxes]);
    g.lines.forEach((l, n) => { if (l.from !== `${rider}@out` && l.to !== `${rider}@out`) expect(l).toBe(g0.lines[n]); });
  });

  it('keeps a pill that sends in on the top or left edge wherever it is let go', async () => {
    const g0 = await elk();
    const f = frameOf(g0);
    const g = seatPills(trips, g0, ports, new Map([[`${rider}@in`, { x: f.x + f.w + 300, y: f.y + f.h + 300 }]]), 'elbow');
    expect(['top', 'left']).toContain(edgeOf(g, `${rider}@in`));
  });

  it('routes the line to a moved pill so that it ends on the pill', async () => {
    const g0 = await elk();
    const f = frameOf(g0);
    const g = seatPills(trips, g0, ports, new Map([[`${rider}@out`, { x: f.x + f.w + 100, y: f.y + 40 }]]), 'elbow');
    const pill = g.pills.find((p) => p.key === `${rider}@out`)!.box;
    const line = g.lines.find((l) => l.to === `${rider}@out`)!;
    const end = line.points[line.points.length - 1]!;
    const onBorder = (Math.abs(end.x - pill.x) < 1 || Math.abs(end.x - (pill.x + pill.w)) < 1) && end.y >= pill.y && end.y <= pill.y + pill.h
      || (Math.abs(end.y - pill.y) < 1 || Math.abs(end.y - (pill.y + pill.h)) < 1) && end.x >= pill.x && end.x <= pill.x + pill.w;
    expect(onBorder).toBe(true);
  });
});

describe('sameArrangement', () => {
  // Kiro's update lengthened a line's label, so ELK moved its blocks a few pixels and matchSaved no
  // longer found the drawing Arrange had saved: the drone's diagram came back drawn with
  // Doppelgeist's own lines on ELK's positions, tangled, and said "arranged by hand".
  const m = diagram('drone', ['App[App]', 'Sensors[Sensors]', 'Control[Control]', 'App --> Sensors', 'App --> Control']);
  const [A, B, C] = ['App', 'Sensors', 'Control'].map((n) => id(m, n)) as [string, string, string];
  const at = (a: number[], b: number[], c: number[]) => ({ [A]: { x: a[0]!, y: a[1]! }, [B]: { x: b[0]!, y: b[1]! }, [C]: { x: c[0]!, y: c[1]! } });
  const saved = at([300, 0], [100, 200], [500, 200]);
  const cand = (layout: Record<string, { x: number; y: number }>, score = 1) => ({ layout, score, geometry: {} as Geometry, metrics: {} } as unknown as Candidate);

  it('finds the engine drawing that keeps every block where it was, shifted as a whole', () => {
    const near = cand(at([312, 14], [108, 228], [520, 226]));
    const moved = cand(at([100, 0], [300, 200], [500, 200]), 5);
    expect(sameArrangement(m, new Set(), saved, [moved, near])).toBe(near);
  });

  it('finds nothing when every drawing moved a block further than the same picture allows', () => {
    const far = cand(at([300, 0], [100 + SAME_PICTURE + 40, 200], [500, 200]));
    expect(sameArrangement(m, new Set(), saved, [far])).toBeNull();
  });

  it('finds nothing for a saved layout missing a block: a new block is a change, not the same picture', () => {
    expect(sameArrangement(m, new Set(), { [A]: saved[A]!, [B]: saved[B]! }, [cand(saved)])).toBeNull();
  });
});

describe('orderKept', () => {
  const saved = { a: { x: 0, y: 0 }, b: { x: 200, y: 150 }, c: { x: 20, y: 300 } };
  it('keeps a drawing whose old blocks are still above, below, left and right of one another as they were', async () => {
    const { orderKept } = await import('../src/core/auto.ts');
    expect(orderKept(saved, { a: { x: 50, y: 10 }, b: { x: 400, y: 200 }, c: { x: 60, y: 500 }, d: { x: 900, y: 0 } }, ['a', 'b', 'c'])).toBe(true);
  });
  it('turns down one that swapped two of them', async () => {
    const { orderKept } = await import('../src/core/auto.ts');
    expect(orderKept(saved, { a: { x: 300, y: 10 }, b: { x: 0, y: 200 }, c: { x: 60, y: 500 } }, ['a', 'b', 'c'])).toBe(false);
  });
  it('ignores blocks that were side by side within the slack', async () => {
    const { orderKept } = await import('../src/core/auto.ts');
    expect(orderKept(saved, { a: { x: 50, y: 10 }, b: { x: 400, y: 200 }, c: { x: 0, y: 500 } }, ['a', 'b', 'c'])).toBe(true);
  });
});
