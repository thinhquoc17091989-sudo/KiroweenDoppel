/**
 * Several layout engines, measured, and the best drawing kept.
 *
 * What is pinned here is what makes that safe to rely on: every engine draws every link,
 * Doppel's own layout is always a candidate (so Auto is never worse than before), a saved
 * Arrange finds its drawing again, and a drawing that no longer matches the diagram is dropped
 * rather than drawn over blocks that have moved.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid';
import { arrangeAll, nodeWidth } from '../src/core/layout';
import { contextIds } from '../src/core/ports';
import { doppelGeometry, relationships } from '../src/core/geometry';
import { elkGeometry, ELK_SETTINGS } from '../src/core/elk';
import { candidates, matchSaved, measure, scoreOf } from '../src/core/auto';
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
  it('scores Doppel’s own layout too, and never keeps anything that scores worse', async () => {
    const all = await candidates(trips, opts, pane);
    expect(all.some((c) => c.geometry.engine === 'doppel')).toBe(true);
    expect(all.some((c) => c.geometry.engine === 'elk')).toBe(true);
    for (const c of all) expect(all[0]!.score).toBeGreaterThanOrEqual(c.score);
  });

  it('uses only the engine asked for', async () => {
    expect((await candidates(trips, opts, pane, 'doppel')).every((c) => c.geometry.engine === 'doppel')).toBe(true);
    expect((await candidates(trips, opts, pane, 'elk')).every((c) => c.geometry.engine === 'elk')).toBe(true);
  });

  it('beats Doppel’s own engine on Kiro’s trips diagram', async () => {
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
