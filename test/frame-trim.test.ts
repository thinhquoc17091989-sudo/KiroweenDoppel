/**
 * A subsystem's frame holds what is in it, not bands of nothing (core/elk.ts, trimFrame). With its
 * context as ports on the edge, ELK sized the drone's Simulator 834 px wide round blocks that needed
 * far less, with empty strips down both sides.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from '../src/core/mermaid.ts';
import { candidates } from '../src/core/auto.ts';
import { contextIds } from '../src/core/ports.ts';
import { frameTitleBox, labelSize } from '../src/core/geometry.ts';
import { labelBox } from '../src/core/labels.ts';

describe('the frame round a subsystem with its context on the edge', () => {
  it('comes in to what it holds on the sides without pills, and its title clears every pill', async () => {
    const parent = parse(readFileSync('test/fixtures/simulator-parent.md', 'utf8'));
    const inner = parse(readFileSync('test/fixtures/simulator-inner.md', 'utf8'));
    const ports = contextIds(inner, parent, parent.elements.find((e) => e.detail === 'quadflight/simulator')!.id);
    const all = await candidates(inner, { ports, title: 'Simulator', style: 'square', merge: true } as never, { w: 1500, h: 900, inset: 324 } as never, 'elk');
    const c = all.find((x) => x.geometry.setting === 'ELK, top-down, context on the edge')!;
    const frame = c.geometry.frames.find((f) => f.context)!;
    const blocks = [...c.geometry.boxes.values()];
    const left = Math.min(...blocks.map((b) => b.x)) - frame.box.x;
    const right = frame.box.x + frame.box.w - Math.max(...blocks.map((b) => b.x + b.w));
    expect(left).toBeLessThan(100);
    expect(right).toBeLessThan(100);
    expect(c.metrics.collide ?? 0).toBe(0);
    const title = frameTitleBox(frame);
    for (const p of c.geometry.pills) {
      const over = p.box.x < title.x + title.w && p.box.x + p.box.w > title.x && p.box.y < title.y + title.h && p.box.y + p.box.h > title.y;
      expect(over).toBe(false);
    }
  }, 120_000);
});

import { PORT_CLEAR } from '../src/core/ports.ts';

describe('a small subsystem with one pill feeding two blocks', () => {
  // The drone's Estimation: at 26 between pill and blocks, the stub, the trunk and the arrowheads
  // were one short dash, and the arrows touched.
  it('leaves room between the pill and the blocks for a stub, a trunk and an arrowhead', async () => {
    const parent = parse('# q\n\n```mermaid\nflowchart LR\n  FlightApp[Flight application]\n  %% detail: q/estimation\n  Estimation[Estimation]\n  FlightApp -->|samples| Estimation\n  Estimation -->|estimates| FlightApp\n```\n');
    const inner = parse('# Estimation\n\n```mermaid\nflowchart LR\n  FlightApp[Flight application]\n  %% id: att\n  Att[Attitude estimator]\n  %% id: pos\n  Pos[Position estimator]\n  FlightApp -->|gyro, accel| Att\n  FlightApp -->|accel, fixes| Pos\n  Att -->|attitude| FlightApp\n  Pos -->|position| FlightApp\n```\n');
    const ports = contextIds(inner, parent, parent.elements.find((e) => e.detail === 'q/estimation')!.id);
    const all = await candidates(inner, { ports, title: 'Estimation', style: 'square', merge: true } as never, { w: 1500, h: 900, inset: 324 } as never, 'auto');
    const g = all.find((c) => c.geometry.setting === 'Doppelgeist, left to right')!.geometry;
    const blocks = [...g.boxes.values()];
    const x0 = Math.min(...blocks.map((b) => b.x)), x1 = Math.max(...blocks.map((b) => b.x + b.w));
    for (const p of g.pills) {
      const gap = p.box.x + p.box.w <= x0 ? x0 - (p.box.x + p.box.w) : p.box.x - x1;
      expect(gap).toBeGreaterThanOrEqual(PORT_CLEAR);
    }
    expect(PORT_CLEAR).toBeGreaterThanOrEqual(40);
  }, 120_000);
});

import { addStubs, CONNECTOR_R } from '../src/core/stubs.ts';
import type { Geometry } from '../src/core/geometry.ts';

describe('connectors near the edge of a subsystem', () => {
  // The drone's Control: A and B under Altitude controller sat on the frame's bottom line.
  it('are held inside the frame, clear of its edge', () => {
    const m = parse('# c\n\n```mermaid\nflowchart TD\n  %% id: alt\n  Alt[Altitude controller]\n  %% id: pid\n  Pid[PID]\n  Alt -->|setpoint| Pid\n```\n');
    const g = {
      engine: 'elk', setting: 'ELK', flow: 'TD', buses: [], lines: [],
      boxes: new Map([['alt', { x: 100, y: 100, w: 200, h: 88 }], ['pid', { x: 100, y: -300, w: 200, h: 88 }]]),
      pills: [], frames: [{ key: '@context', title: 'Control', context: true, box: { x: 60, y: -340, w: 280, h: 540 } }],
    } as unknown as Geometry;
    const out = addStubs(m, g, [], new Set([0]));
    const frame = out.frames.find((f) => f.context)!.box;
    for (const l of out.lines.filter((x) => x.connector)) {
      const c = l.connector!;
      expect(c.y + CONNECTOR_R).toBeLessThanOrEqual(frame.y + frame.h - 10);
      expect(c.y - CONNECTOR_R).toBeGreaterThanOrEqual(frame.y + 10);
    }
  });
});

import { roomForConnectors } from '../src/core/stubs.ts';
import type { LineShape } from '../src/core/geometry.ts';

describe('the frame round connectors on its edge', () => {
  const g = (pills: Geometry['pills'] = []) => ({
    engine: 'elk', setting: 'ELK', flow: 'LR', buses: [], lines: [], boxes: new Map(), pills,
    frames: [{ key: '@context', title: 'Control', context: true, box: { x: 0, y: 0, w: 1000, h: 950 } }],
  } as unknown as Geometry);
  // A and B under Altitude controller, centred on the frame's bottom line.
  const stub = (x: number, y: number) => ({ key: `s${x}`, connector: { x, y, r: CONNECTOR_R } } as unknown as LineShape);
  it('grows to hold them with room to spare', () => {
    const box = roomForConnectors(g(), [stub(490, 948), stub(524, 948)]).find((f) => f.context)!.box;
    expect(box.y + box.h).toBeGreaterThanOrEqual(948 + CONNECTOR_R + 14);
    expect(box.y).toBe(0);
  });
  it('does not move a side that has pills on it', () => {
    const pill = { key: 'p', id: 'p', box: { x: 700, y: 950 - 16, w: 120, h: 32 } };
    const box = roomForConnectors(g([pill]), [stub(490, 948)]).find((f) => f.context)!.box;
    expect(box.y + box.h).toBe(950);
  });
  it('keeps a circle under the title clear of the title strip', () => {
    const box = roomForConnectors(g(), [stub(40, 12)]).find((f) => f.context)!.box;
    expect(box.y).toBeLessThanOrEqual(12 - CONNECTOR_R - 14 - 28);
  });
  it('grows a subsystem to hold its own blocks\' connectors, and no one else\'s', () => {
    // midnight-manor's Ride sensing: A left of Message queue, on the frame's left line.
    const ride = { key: 'ride', title: 'Ride sensing', context: false, box: { x: 1415, y: 141, w: 258, h: 441 } };
    const geo = { ...g(), frames: [ride] } as unknown as Geometry;
    const own = { key: 'a', stub: 'out', from: 'mq', to: 'be', connector: { x: 1402, y: 505, r: CONNECTOR_R } } as unknown as LineShape;
    const theirs = { key: 'b', stub: 'in', from: 'be', to: 'pp', connector: { x: 1680, y: 300, r: CONNECTOR_R } } as unknown as LineShape;
    const box = roomForConnectors(geo, [own, theirs], [{ id: 'ride', members: ['sg', 'mq'] }])[0]!.box;
    expect(box.x).toBeLessThanOrEqual(1402 - CONNECTOR_R - 14);
    expect(box.x + box.w).toBe(1673);
    expect(box.y).toBe(141);
  });
});

import { wrapLabel } from '../src/core/geometry.ts';
import { PORT_LABEL_WRAP } from '../src/core/ports.ts';

describe('the room between a pill and the blocks', () => {
  // The drone's Sensors: PC simulation's labels hung past the frame in a fixed gap.
  const parent = parse('# q\n\n```mermaid\nflowchart LR\n  Sim[PC simulation]\n  App[Flight application]\n  %% detail: q/sensors\n  Sensors[Sensors]\n  Sim -->|raw samples| Sensors\n  Sensors -->|readings| App\n```\n');
  const inner = parse('# Sensors\n\n```mermaid\nflowchart LR\n  Sim[PC simulation]\n  App[Flight application]\n  %% id: gps\n  Gps[GPS driver]\n  %% id: imu\n  Imu[IMU driver]\n'
    + '  Sim -->|NMEA sentence to parse, checksum| Gps\n  Gps -->|parsed sentence, checksummed line| Sim\n  Sim -->|raw IMU sample| Imu\n  Gps --> App\n  Imu --> App\n```\n');
  it('fits the widest label on that side, and is the least there is on a side without labels', async () => {
    const ports = contextIds(inner, parent, parent.elements.find((e) => e.detail === 'q/sensors')!.id);
    const all = await candidates(inner, { ports, title: 'Sensors', style: 'square', merge: true } as never, { w: 1500, h: 900, inset: 324 } as never, 'auto');
    const g = all.find((c) => c.geometry.setting === 'Doppelgeist, left to right')!.geometry;
    const blocks = [...g.boxes.values()];
    const x0 = Math.min(...blocks.map((b) => b.x)), x1 = Math.max(...blocks.map((b) => b.x + b.w));
    const widest = Math.max(...['NMEA sentence to parse, checksum', 'parsed sentence, checksummed line', 'raw IMU sample']
      .flatMap((t) => wrapLabel([t], PORT_LABEL_WRAP)).map((l) => l.length)) + 2;
    const left = g.pills.filter((p) => p.box.x + p.box.w <= x0).map((p) => x0 - (p.box.x + p.box.w));
    const right = g.pills.filter((p) => p.box.x >= x1).map((p) => p.box.x - x1);
    expect(Math.min(...left)).toBeGreaterThanOrEqual(widest * 6.1);
    expect(Math.min(...right)).toBe(PORT_CLEAR);
  }, 120_000);
});

describe('the band past the pills on an edge', () => {
  // The drone's Flight application: ELK kept 70 to 115 units clear between the left pills and the
  // first line or label, and the whole drawing was that much wider.
  it('is closed up to a small gap past the widest pill, and the labels keep their room', async () => {
    const parent = parse(readFileSync('test/fixtures/quadflight-parent.md', 'utf8'));
    const inner = parse(readFileSync('test/fixtures/flight-app-inner.md', 'utf8'));
    const ports = contextIds(inner, parent, parent.elements.find((e) => e.detail === 'quadflight/flight-app')!.id);
    const all = await candidates(inner, { ports, title: 'Flight application', style: 'square', merge: true } as never, { w: 1550, h: 920, inset: 324 } as never, 'elk');
    const c = all.find((x) => x.geometry.setting.startsWith('ELK, left to right, context on the edge') && !/compact/.test(x.geometry.setting))!;
    const g = c.geometry;
    const frame = g.frames.find((f) => f.context)!.box;
    const left = g.pills.filter((p) => Math.abs(p.box.x + p.box.w / 2 - frame.x) < 3);
    const lip = Math.max(...left.map((p) => p.box.x + p.box.w));
    // The first line or label past them: labels may sit in the band, and lines then start after them.
    const labels = g.lines.filter((l) => l.labelAt && l.labels.length).map((l) => { const z = labelSize(l.labels, l.port); return labelBox(z.text, l.labelAt!, z.lines).x; });
    const first = Math.min(...[...g.lines.flatMap((l) => l.points.slice(1).map((q) => q.x)), ...labels].filter((x) => x > lip + 0.5));
    expect(first - lip).toBeLessThanOrEqual(40);
    expect(c.metrics.labelClash).toBe(0);
    expect(c.metrics.collide ?? 0).toBe(0);
  }, 180_000);
});

describe('a hub subsystem with blocks far back in a wide column', () => {
  // The drone's Flight application: Demo mission and Integration tests sat at the far left, in a
  // column as wide as the six lines into Flight controller needed below them, and the drawing was
  // 1466 wide. They slide on along their row and the strips of straight runs left are squeezed out.
  it('slides them on and squeezes the strips out, no label, line or block worse off', async () => {
    const parent = parse(readFileSync('test/fixtures/quadflight-parent.md', 'utf8'));
    const inner = parse(readFileSync('test/fixtures/flight-app-inner.md', 'utf8'));
    const ports = contextIds(inner, parent, parent.elements.find((e) => e.detail === 'quadflight/flight-app')!.id);
    const all = await candidates(inner, { ports, title: 'Flight application', style: 'square', merge: true } as never, { w: 1550, h: 920, inset: 324 } as never, 'elk');
    const c = all.find((x) => x.geometry.setting === 'ELK, left to right, context on the edge, 2 as stubs')!;
    const frame = c.geometry.frames.find((f) => f.context)!.box;
    expect(frame.w).toBeLessThan(1466 * 0.85);
    expect(frame.h).toBeLessThanOrEqual(868);
    expect(c.metrics.labelClash).toBe(0);
    expect(c.metrics.collide ?? 0).toBe(0);
    expect(c.metrics.crossings).toBeLessThanOrEqual(3);
    // Every block and pill still in the frame, apart from each other.
    const shapes = [...c.geometry.boxes.values()];
    for (const [i, a] of shapes.entries()) {
      expect(a.x >= frame.x && a.x + a.w <= frame.x + frame.w).toBe(true);
      for (const b of shapes.slice(i + 1)) expect(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y).toBe(false);
    }
    // Every line still square.
    for (const l of c.geometry.lines) l.points.slice(1).forEach((q, i) => {
      const p = l.points[i]!;
      expect(Math.abs(p.x - q.x) < 0.5 || Math.abs(p.y - q.y) < 0.5).toBe(true);
    });
  }, 180_000);
});

describe('compaction on the drone drafts', () => {
  const parent = parse(readFileSync('test/fixtures/drone-flight-parent-draft.md', 'utf8'));
  const drawn = async (file: string, detail: string, title: string) => {
    const inner = parse(readFileSync(file, 'utf8'));
    const ports = contextIds(inner, parent, parent.elements.find((e) => e.detail === detail)!.id);
    return candidates(inner, { ports, title, style: 'square', merge: true } as never, { w: 1550, h: 920, inset: 324 } as never, 'auto');
  };

  // Estimation: Attitude estimator slid on alone, off the column it shared with Position estimator,
  // and freed no room for it.
  it('keeps a column lined up', async () => {
    const all = await drawn('test/fixtures/drone-estimation.md', 'drone-flight/estimation', 'Estimation');
    const g = all.find((c) => c.geometry.setting === 'ELK, left to right, context on the edge')!.geometry;
    const xs = [...g.boxes.values()].map((b) => b.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1);
  }, 120_000);

  // Control: Rate controller, Attitude controller and Motor mixer, of different widths, were centred
  // on each other and their column had a ragged left edge.
  it('lines a column up on the edge the flow comes in on', async () => {
    const all = await drawn('test/fixtures/drone-control.md', 'drone-flight/control', 'Control');
    for (const c of all.filter((x) => x.geometry.engine === 'elk' && /left to right/.test(x.geometry.setting))) {
      const boxes = [...c.geometry.boxes.values()];
      for (const a of boxes) for (const b of boxes) {
        const sameColumn = a.x < b.x + b.w && b.x < a.x + a.w;
        if (sameColumn) expect(Math.abs(a.x - b.x)).toBeLessThan(1);
      }
    }
  }, 120_000);

  // Flight app: squeezed, four labels had nowhere to go, the drawing lost to one with its context
  // beside it, and the pills came off the frame. Labels beside an upright run are no longer counted on,
  // and compaction is kept only where labels are no worse off.
  it('never trades labels for room, so the context stays on the edge', async () => {
    const all = await drawn('test/fixtures/drone-flight-app-draft.md', 'drone-flight/flight-app', 'Flight app');
    const edge = all.find((c) => c.geometry.setting === 'ELK, left to right, context on the edge')!;
    expect(edge.metrics.labelClash).toBe(0);
    expect(all[0]!.geometry.setting).toMatch(/context on the edge/);
    // And still compact: 1521 wide uncompacted, squeezed only where every label keeps a level run.
    expect(edge.geometry.frames.find((f) => f.context)!.box.w).toBeLessThan(1400);
  }, 120_000);
});
