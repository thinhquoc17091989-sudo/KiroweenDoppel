/**
 * The platform file: what a system runs on, per box. It has to survive a round trip through
 * Doppelgeist unchanged, carry the reviewer's own choices, and stay out of everything that reads
 * blocks (drift, trace, the MCP tools), since it holds none.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { approvePlatform, changeBox, comparePlatforms, isPlatformText, parsePlatform, pendingBoxes, placeOf, platformModel, printPlatform, suggestionsFor, type Platform, type PlatformBox } from '../src/core/platform.ts';
import { archPath } from '../src/core/paths.ts';
import { isApprovedArchitectureFile } from '../src/core/trace.ts';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { runInit } from '../bin/init.mjs';

const EV = `# platform

\`\`\`mermaid
flowchart TB
  phones[/Phones · Flutter/]
  services[Services · TypeScript on Node 24]
  gateway[Gateway · Java 21, Spring Boot]
  postgres[(PostgreSQL 16)]
  kafka>Kafka]
  chargers[[Chargers]]
  cluster[Runs on · Containers on Kubernetes]
  phones -->|HTTPS · REST| services
  chargers -->|OCPP · WebSocket| gateway
  gateway -->|events| kafka
  services -->|SQL| postgres
\`\`\`

| Box | Kind | Built with | Holds | Why | Source | Status |
|---|---|---|---|---|---|---|
| phones | client | Flutter | DriverApp | One codebase for iOS and Android | assumed | proposed |
| services | runtime | TypeScript on Node 24 | Stations, Charging, Billing | One language for every service | assumed | proposed |
| gateway | runtime | Java 21 · Spring Boot | OcppGateway | Mature OCPP libraries | prompt | proposed |
| postgres | store | PostgreSQL 16 | SessionStore, ChargeLedger | Transactions for sessions and money | assumed | approved |
| kafka | queue | Kafka | OcppEventLog | Ordered per charger; was PostgreSQL | assumed | changed |
| chargers | external | OCPP 1.6 | Chargers | Not ours to build | prompt | approved |
| cluster | host | Containers on Kubernetes | services, gateway, postgres, kafka | One container per service | assumed | proposed |

## Rules

- Must run on our Azure subscription
`;

describe('reading a platform file', () => {
  const p = parsePlatform(EV);

  it('reads every box with its kind, technology and what it holds', () => {
    expect(p.boxes.map((b) => [b.id, b.kind])).toEqual([
      ['phones', 'client'], ['services', 'runtime'], ['gateway', 'runtime'], ['postgres', 'store'],
      ['kafka', 'queue'], ['chargers', 'external'], ['cluster', 'host'],
    ]);
    const services = p.boxes.find((b) => b.id === 'services')!;
    expect(services).toMatchObject({ name: 'Services', tech: 'TypeScript on Node 24', holds: ['Stations', 'Charging', 'Billing'], source: 'assumed', status: 'proposed' });
    expect(p.boxes.find((b) => b.id === 'cluster')!.holds).toEqual(['services', 'gateway', 'postgres', 'kafka']);
  });

  it('reads the protocols on the lines, the rules, and what a changed box was', () => {
    expect(p.links).toContainEqual({ from: 'chargers', to: 'gateway', label: 'OCPP · WebSocket' });
    expect(p.rules).toEqual(['Must run on our Azure subscription']);
    expect(p.boxes.find((b) => b.id === 'kafka')!.was).toBe('PostgreSQL');
  });

  it('tells a platform file from a component diagram', () => {
    expect(isPlatformText(EV)).toBe(true);
    expect(isPlatformText('# shop\n\n| Element | Responsibility | Requirements | Status |\n')).toBe(false);
  });

  it('round-trips: printed and read again, nothing changes', () => {
    const again = parsePlatform(printPlatform(p));
    expect(again.boxes).toEqual(p.boxes);
    expect(again.links).toEqual(p.links);
    expect(again.rules).toEqual(p.rules);
  });
});

describe('the reviewer deciding', () => {
  it('a change becomes theirs, waits for approval, and remembers what it was', () => {
    const p = changeBox(parsePlatform(EV), 'services', 'Python 3.12 · FastAPI', 'our team writes Python', true);
    const s = p.boxes.find((b) => b.id === 'services')!;
    expect(s).toMatchObject({ tech: 'Python 3.12 · FastAPI', status: 'changed', source: 'yours', was: 'TypeScript on Node 24' });
    expect(s.why).toMatch(/our team writes Python; was TypeScript on Node 24/);
    expect(parsePlatform(printPlatform(p)).boxes.find((b) => b.id === 'services')!.was).toBe('TypeScript on Node 24');
  });

  it('approving approves every box and drops the "was" note', () => {
    const p = approvePlatform(parsePlatform(EV));
    expect(pendingBoxes(p)).toEqual([]);
    const kafka = p.boxes.find((b) => b.id === 'kafka')!;
    expect(kafka.was).toBeUndefined();
    expect(kafka.why).toBe('Ordered per charger');
  });

  it('offers choices per kind, and none for someone else’s system', () => {
    expect(suggestionsFor('runtime')).toContain('Java 21 · Spring Boot');
    expect(suggestionsFor('external')).toEqual([]);
  });
});

describe('platform.md is not a component diagram', () => {
  let root: string;
  let server: { url: string; close: () => Promise<void> } | null = null;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'doppel-plat-')); mkdirSync(join(root, 'architecture')); });
  afterEach(async () => { await server?.close(); server = null; rmSync(root, { recursive: true, force: true }); });

  it('is its own dialect, and no block reader counts it', () => {
    expect(archPath('architecture/platform.md').dialect).toBe('platform');
    expect(isApprovedArchitectureFile('platform.md')).toBe(false);
    expect(isApprovedArchitectureFile('shop.md')).toBe(true);
  });

  it('reaches the page, but adds no elements to drift or the trace', async () => {
    writeFileSync(join(root, 'architecture', 'platform.md'), EV);
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5490, autoOpen: false });
    const state = await (await fetch(`${server!.url}api/state`)).json() as { architectureFiles: Array<{ name: string }>; elementCount: number; entries: unknown[] };
    expect(state.architectureFiles.map((f) => f.name)).toContain('platform.md');
    expect(state.elementCount).toBe(0);
    expect(state.entries).toEqual([]);
  });

  it('the steering tells Kiro when to propose one, in this format', () => {
    runInit(root, process.cwd());
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const steering = readFileSync(join(root, '.kiro', 'steering', 'architecture.md'), 'utf8');
    expect(steering).toMatch(/## The platform/);
    expect(steering).toMatch(/\*\*New project\*\*/);
    expect(steering).toMatch(/\*\*Existing project\*\*/);
    // The example in the steering is itself a valid platform.
    const example = /```\n(# platform[\s\S]*?\n\| cluster[^\n]*)\n```/.exec(steering)?.[1] ?? '';
    const p = parsePlatform(example);
    expect(p.boxes.length).toBeGreaterThanOrEqual(6);
    expect(p.boxes.find((b) => b.kind === 'host')?.holds).toContain('services');
  });
});

describe('which box a block is built in', () => {
  const p = parsePlatform(EV);
  it('follows its subsystem, unless a box names the block itself', () => {
    expect(placeOf(p, ['start-session', 'Start session', 'charging', 'Charging'], 'component').runs?.id).toBe('services');
    expect(placeOf(p, ['ocpp-gateway', 'OCPP gateway', 'charging', 'Charging'], 'component').runs?.id).toBe('gateway');
    expect(placeOf(p, ['driver-app', 'Driver app'], 'ui').runs?.id).toBe('phones');
  });

  it('writes a store in its service language, kept in the database box', () => {
    const at = placeOf(p, ['session-store', 'Session store', 'charging', 'Charging'], 'store');
    expect(at.runs?.id).toBe('services');
    expect(at.uses?.id).toBe('postgres');
    // A database box holding a subsystem does not make every block in it a table.
    expect(placeOf(p, ['tariffs', 'Tariffs', 'billing', 'Billing'], 'component').uses).toBeUndefined();
  });

  it('takes the one runtime there is when nothing names the block', () => {
    const one = parsePlatform('# platform\n\n| Box | Kind | Built with | Holds | Why | Source | Status |\n|---|---|---|---|---|---|---|\n| api | runtime | Python 3.12 · FastAPI | | | assumed | approved |\n');
    expect(placeOf(one, ['anything', 'Anything'], 'component').runs?.tech).toBe('Python 3.12 · FastAPI');
    expect(placeOf(p, ['loose', 'Loose'], 'component').runs).toBeUndefined(); // two runtimes: not guessed
  });
});

describe('the platform drawn as a diagram', () => {
  const m = platformModel(parsePlatform(EV), (ref) => ({ Charging: 'Charging', Stations: 'Stations' }[ref] ?? ref));

  it('makes each box a block of the nearest kind, tagged with its own, and the host a frame', () => {
    const by = new Map(m.elements.map((e) => [e.id, e] as const));
    expect(by.get('phones')).toMatchObject({ kind: 'ui', tag: 'client' });
    expect(by.get('services')).toMatchObject({ kind: 'component', tag: 'runtime', status: 'proposed' });
    expect(by.get('postgres')).toMatchObject({ kind: 'store', status: 'approved' });
    expect(by.get('kafka')).toMatchObject({ kind: 'queue', status: 'modified' }); // changed waits for approval
    expect(by.has('cluster')).toBe(false);
    expect(m.groups).toEqual([{ id: 'cluster', name: 'Runs on · Containers on Kubernetes', members: ['services', 'gateway', 'postgres', 'kafka'] }]);
  });

  it('says what a box is built with and what runs in it, and nothing about itself', () => {
    const by = new Map(m.elements.map((e) => [e.id, e] as const));
    expect(by.get('services')!.desc).toBe('TypeScript on Node 24 · runs Stations, Charging, Billing');
    expect(by.get('postgres')!.desc).toBe('keeps SessionStore, ChargeLedger');
    expect(by.get('chargers')!.desc).toBe('OCPP 1.6');
  });

  it('keeps the protocols, dashing a link to a box not yet approved', () => {
    expect(m.links.find((l) => l.from === 'chargers')).toMatchObject({ to: 'gateway', label: 'OCPP · WebSocket', proposed: true });
    expect(m.links.find((l) => l.from === 'services' && l.to === 'postgres')).toMatchObject({ label: 'SQL', proposed: true });
  });
});

describe('two versions of the platform compared', () => {
  // The Séance Room's v1 → v2: a display for the hint screen, and the backend now also holds Hints.
  const box = (id: string, kind: PlatformBox['kind'], tech: string, holds: string[], why = ''): PlatformBox =>
    ({ id, name: id, kind, tech, holds, why, source: 'assumed', status: 'approved' });
  const v1: Platform = { title: 'platform', rules: [], boxes: [box('browser', 'client', 'plain HTML', ['Console']), box('backend', 'runtime', 'Node 22', ['ConsoleApi', 'Timer'])], links: [{ from: 'browser', to: 'backend', label: 'HTTP' }] };
  const v2: Platform = { title: 'platform', rules: [], boxes: [box('browser', 'client', 'plain HTML', ['Console']), box('roomdisplay', 'client', 'Browser on a display', ['HintScreen']), { ...box('backend', 'runtime', 'Node 24', ['ConsoleApi', 'Timer', 'Hints'], 'Also holds Hints now'), status: 'changed' }], links: [{ from: 'browser', to: 'backend', label: 'HTTP' }, { from: 'roomdisplay', to: 'backend', label: 'hints' }] };

  it('says which boxes are new, gone or changed, and each change field by field', () => {
    const c = comparePlatforms(v1, v2);
    expect(c.added.map((b) => b.id)).toEqual(['roomdisplay']);
    expect(c.removed).toEqual([]);
    expect(c.changed.map((x) => x.box.id)).toEqual(['backend']);
    const fields = c.changed[0]!.fields;
    expect(fields.find((f) => f.field === 'built with')).toMatchObject({ was: 'Node 22', now: 'Node 24' });
    expect(fields.find((f) => f.field === 'holds')).toMatchObject({ plus: ['Hints'], minus: [] });
    expect(fields.some((f) => f.field === 'why')).toBe(true);
    expect(c.linksAdded).toEqual([{ from: 'roomdisplay', to: 'backend', label: 'hints' }]);
  });

  it('does not count how a box was reviewed (its status) as a change', () => {
    const reviewed = { ...v1, boxes: v1.boxes.map((b) => ({ ...b, status: 'changed' as const })) };
    expect(comparePlatforms(v1, reviewed).changed).toEqual([]);
  });
});
