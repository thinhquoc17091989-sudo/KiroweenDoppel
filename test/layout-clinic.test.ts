/**
 * A clinic overview Kiro drew: six blocks, twelve links, where every subsystem talks to the
 * ones after it. Auto picked Doppelgeist's drawing, which stacked the subsystems in one column and
 * sent the skipping lines down two shared trunks, three of them with a slanted stretch. Each
 * part of that is pinned here: the slant, the score that preferred it, and connectors being
 * allowed to take out crossing lines.
 */
import { describe, expect, it } from 'vitest';
import { elbowRoute, nudgeClearOfBoxes, type Point, type Rect } from '../src/core/route.ts';
import { parse } from '../src/core/mermaid.ts';
import { candidates, measure, scoreOf, type Metrics } from '../src/core/auto.ts';
import { chooseStubs } from '../src/core/stubs.ts';
import { flatten } from '../src/core/route.ts';
import type { Geometry } from '../src/core/geometry.ts';

const CLINIC = `# clinic-system

\`\`\`mermaid
flowchart TD
  PatientPortal[/Patient portal/]
  StaffApp[/Staff app/]
  Scheduling[Scheduling]
  Clinical[Clinical]
  Billing[Billing]
  Oversight[Oversight]
  PatientPortal -->|book, view appointments| Scheduling
  PatientPortal -->|join video consult, request data copy or deletion| Clinical
  StaffApp -->|phone booking, check-in, co-payment entry| Scheduling
  StaffApp -->|history, notes, prescriptions, lab alerts| Clinical
  StaffApp -->|co-payments, rejected claims fix and resend| Billing
  StaffApp -->|dashboard, audit review| Oversight
  Scheduling -->|patient arrived, patient lookup| Clinical
  Scheduling -->|synced co-payments| Billing
  Clinical -->|completed visit charges| Billing
  Scheduling -->|appointment and check-in events, audit events| Oversight
  Clinical -->|visit start events, audit events| Oversight
  Billing -->|claim and revenue events, audit events| Oversight
\`\`\`
`;

const slanted = (pts: Point[]) => pts.some((p, i) => i > 0 && Math.abs(p.x - pts[i - 1]!.x) > 0.5 && Math.abs(p.y - pts[i - 1]!.y) > 0.5);
const PANE = { w: 1860, h: 900, inset: 324 };

describe('a line moved clear of a block stays square', () => {
  // Scheduling above Clinical above Billing, all in one column: Scheduling → Billing has to
  // leave straight down, then step aside round Clinical.
  const top: Rect = { x: 100, y: 0, w: 140, h: 60 };
  const middle: Rect = { x: 100, y: 160, w: 140, h: 60 };
  const bottom: Rect = { x: 100, y: 320, w: 140, h: 60 };

  it('keeps the stub leaving the block straight, and steps aside with a corner', () => {
    const pts = elbowRoute(top, bottom, [middle], 'TD');
    expect(slanted(pts), JSON.stringify(pts)).toBe(false);
    expect(pts[0]!.x).toBe(pts[1]!.x); // the stub out of the block is still vertical
  });

  it('never grows a route without end, however often it has to move', () => {
    const blocks = Array.from({ length: 6 }, (_, i) => ({ x: 60 + (i % 2) * 40, y: 80 + i * 40, w: 140, h: 30 }));
    const pts = nudgeClearOfBoxes([{ x: 170, y: 0 }, { x: 170, y: 20 }, { x: 170, y: 300 }, { x: 170, y: 340 }, { x: 170, y: 360 }], blocks);
    expect(pts.length).toBeLessThanOrEqual(5 + 6);
    expect(slanted(pts)).toBe(false);
  });
});

describe('the score', () => {
  const base: Metrics = { crossings: 0, wraps: 0, overlap: 0, corners: 0, through: 0, labelClash: 0, scale: 1, skew: 0, stubs: 0, shared: 0, lanes: 0 };

  it('prices a lane down the side well below a loop round the end', () => {
    expect(scoreOf({ ...base, lanes: 1 })).toBeGreaterThan(scoreOf({ ...base, wraps: 1 }) + 0.05);
  });

  it('prefers two connectors to one crossing', () => {
    expect(scoreOf({ ...base, stubs: 2 })).toBeGreaterThan(scoreOf({ ...base, crossings: 1 }));
  });

  it('counts a slanted stretch as badly as a line round the outside', () => {
    expect(scoreOf({ ...base, skew: 1 })).toBeCloseTo(scoreOf({ ...base, wraps: 1 }));
  });

  it('charges for lines from one block drawn on top of each other down a column', () => {
    expect(scoreOf({ ...base, shared: 1800 })).toBeLessThan(scoreOf(base) - 0.3);
    expect(scoreOf({ ...base, shared: 20 })).toBeGreaterThan(scoreOf(base) - 0.01); // a short fork is fine
  });

  it('charges a little for each connector, less than the crossing it saves', () => {
    expect(scoreOf({ ...base, stubs: 1 })).toBeLessThan(scoreOf(base));
    expect(scoreOf({ ...base, stubs: 1 })).toBeGreaterThan(scoreOf({ ...base, crossings: 1 }));
  });

  it('measures slants and shared stretches on a drawing', () => {
    const g = {
      engine: 'doppel', setting: 't', flow: 'TD', pills: [], frames: [], buses: [],
      boxes: new Map([['a', { x: 0, y: 0, w: 100, h: 40 }], ['b', { x: 0, y: 300, w: 100, h: 40 }], ['c', { x: 200, y: 300, w: 100, h: 40 }]]),
      lines: [
        { key: '1', links: [0], from: 'a', to: 'b', both: false, proposed: false, port: false, labels: [], d: '', curve: false,
          points: [{ x: 50, y: 40 }, { x: 10, y: 60 }, { x: 10, y: 280 }, { x: 50, y: 300 }] },
        { key: '2', links: [1], from: 'a', to: 'c', both: false, proposed: false, port: false, labels: [], d: '', curve: false,
          points: [{ x: 10, y: 60 }, { x: 10, y: 280 }, { x: 250, y: 280 }, { x: 250, y: 300 }] },
      ],
    } as unknown as Geometry;
    const t = measure(parse(CLINIC), g, PANE);
    expect(t.skew).toBe(1);
    // 220 run together; the first 60 of it is a fork, which is free.
    expect(t.shared).toBe(160);
  });
});

describe('the clinic overview', () => {
  it('is drawn without a slanted line, and not as one column of shared trunks', async () => {
    const m = parse(CLINIC);
    const [best] = await candidates(m, { ports: new Set(), style: 'elbow', merge: true }, PANE);
    expect(best!.metrics.skew).toBe(0);
    expect(best!.metrics.shared).toBeLessThan(200);
    // The lines that crossed are connectors instead, and none goes round an end.
    expect(best!.metrics.crossings).toBe(0);
    expect(best!.metrics.wraps).toBe(0);
    expect(best!.metrics.stubs).toBeLessThanOrEqual(Math.ceil(m.links.length / 3));
    for (const c of await candidates(m, { ports: new Set(), style: 'elbow', merge: true }, PANE, 'doppel')) {
      expect(c.metrics.skew, c.geometry.setting).toBe(0);
    }
  });

  it('may turn a short line that crosses others into a connector', async () => {
    const m = parse(CLINIC);
    const drawn = await candidates(m, { ports: new Set(), style: 'elbow', merge: false }, PANE, 'doppel');
    const g = drawn.find((c) => c.geometry.setting === 'Doppelgeist, left to right')!.geometry;
    expect(g.lines.some((l) => l.points.length > 1)).toBe(true);
    const travel = chooseStubs(g, (l) => flatten(l.points, l.curve));
    const crossing = chooseStubs(g, (l) => flatten(l.points, l.curve), 'crossing');
    // Crossing mode finds lines the long-line rule leaves alone, and never takes more than a third.
    expect(crossing.size).toBeGreaterThan(0);
    expect(crossing.size).toBeLessThanOrEqual(Math.ceil(m.links.length / 3));
    expect([...crossing].some((i) => !travel.has(i))).toBe(true);
  });
});

describe('long labels wrap at a word', () => {
  it('splits a long label into short lines, and leaves a short one alone', async () => {
    const { wrapLabel, labelSize, LABEL_WRAP } = await import('../src/core/geometry.ts');
    expect(wrapLabel(['patient arrived'])).toEqual(['patient arrived']);
    const lines = wrapLabel(['co-payments, rejected claims fix and resend']);
    expect(lines.length).toBe(2);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(LABEL_WRAP + 10);
    expect(lines.join(' ')).toBe('co-payments, rejected claims fix and resend');
    expect(labelSize(['co-payments, rejected claims fix and resend']).lines).toBe(2);
  });

  it('never leaves one short word alone on the last line', async () => {
    const { wrapLabel } = await import('../src/core/geometry.ts');
    expect(wrapLabel(['← allowed or needs second approver'])).toEqual(['← allowed or needs second approver']);
  });
});

describe('compact ELK', () => {
  it('packs the clinic overview larger than room-for-labels ELK, with every label placed', async () => {
    const m = parse(CLINIC);
    const all = await candidates(m, { ports: new Set(), style: 'elbow', merge: true }, PANE, 'elk');
    const compact = all.filter((c) => c.geometry.setting.includes('compact'));
    const roomy = all.filter((c) => !c.geometry.setting.includes('compact'));
    expect(compact.length).toBeGreaterThan(0);
    expect(Math.max(...compact.map((c) => c.metrics.scale))).toBeGreaterThan(Math.max(...roomy.map((c) => c.metrics.scale)));
    for (const c of compact) {
      const labelled = c.geometry.lines.filter((l) => l.labels.length && !l.stub && l.from !== l.to);
      expect(labelled.every((l) => l.labelAt), c.geometry.setting).toBe(true);
    }
  });
});
