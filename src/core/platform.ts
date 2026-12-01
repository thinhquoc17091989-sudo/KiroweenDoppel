/**
 * The platform: what a system runs on and is built with, decided per box, not per block.
 *
 * A box is a place things run (phones, a browser, a group of services, a gateway), a store or
 * a message broker, or an outside system. It holds subsystems or blocks of the logical
 * diagrams, so a 25-block system has a handful of decisions instead of 25. Lines between
 * boxes carry the protocol. A `host` box (Runs on) frames the boxes it hosts.
 *
 * The file is `architecture/platform.md`, and stays readable anywhere: a mermaid flowchart
 * (renders on GitHub), a table of decisions, and the reviewer's rules:
 *
 *   # platform
 *
 *   ```mermaid
 *   flowchart TB
 *     phones[Phones · Flutter]
 *     services[Services · TypeScript on Node 24]
 *     postgres[(PostgreSQL 16)]
 *     phones -->|HTTPS · REST| services
 *     services -->|SQL| postgres
 *   ```
 *
 *   | Box | Kind | Built with | Holds | Why | Source | Status |
 *   |---|---|---|---|---|---|---|
 *   | phones | client | Flutter | DriverApp | One codebase for iOS and Android | assumed | proposed |
 *
 *   ## Rules
 *   - Must run on our Azure subscription
 *
 * Source says where a choice came from: `assumed` (Kiro chose it), `prompt`, `repo` (read from
 * the project's own files) or `yours` (the reviewer set it, and Kiro keeps it). Status is
 * `proposed`, `changed` (with `was <old>` in Why) or `approved`.
 */
import type { Element, ElementKind, Model, Status } from './model.ts';

export type BoxKind = 'client' | 'runtime' | 'store' | 'queue' | 'external' | 'host';
export type BoxSource = 'assumed' | 'prompt' | 'repo' | 'yours';
export type BoxStatus = 'proposed' | 'changed' | 'approved';

export interface PlatformBox {
  id: string;
  /** What it is, as the reviewer says it: "Services", "Phones", "PostgreSQL 16". */
  name: string;
  kind: BoxKind;
  /** The technology: "TypeScript on Node 24". */
  tech: string;
  /** Subsystems or blocks it holds, by id or name; for a host, the boxes it hosts. */
  holds: string[];
  why: string;
  source: BoxSource;
  status: BoxStatus;
  /** The technology before a change, read from "was …" in Why. */
  was?: string;
}

export interface PlatformLink { from: string; to: string; label: string }

export interface Platform {
  title: string;
  boxes: PlatformBox[];
  links: PlatformLink[];
  rules: string[];
}

const KINDS: readonly BoxKind[] = ['client', 'runtime', 'store', 'queue', 'external', 'host'];
const SOURCES: readonly BoxSource[] = ['assumed', 'prompt', 'repo', 'yours'];
const STATUSES: readonly BoxStatus[] = ['proposed', 'changed', 'approved'];

/** The kind a mermaid shape implies, when the table does not say. */
function kindOfShape(open: string): BoxKind {
  if (open === '[(') return 'store';
  if (open === '>') return 'queue';
  if (open === '[[') return 'external';
  if (open === '[/') return 'client';
  return 'runtime';
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Whether a markdown text is a platform file rather than a component diagram. */
export function isPlatformText(text: string): boolean {
  return /^\|\s*Box\s*\|\s*Kind\s*\|/im.test(text);
}

export function parsePlatform(text: string): Platform {
  text = text.replace(/^\uFEFF/, '');
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? 'platform';
  const boxes = new Map<string, PlatformBox>();
  const links: PlatformLink[] = [];
  const rules: string[] = [];
  const box = (id: string): PlatformBox => {
    let b = boxes.get(id);
    if (!b) {
      b = { id, name: id, kind: 'runtime', tech: '', holds: [], why: '', source: 'assumed', status: 'proposed' };
      boxes.set(id, b);
    }
    return b;
  };

  const fence = /```mermaid\s*\n([\s\S]*?)```/.exec(text)?.[1] ?? '';
  for (const raw of fence.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('%%') || /^flowchart\b/.test(line)) continue;
    const link = /^([A-Za-z][\w-]*)\s*-->\s*(?:\|([^|]*)\|\s*)?([A-Za-z][\w-]*)\s*$/.exec(line);
    if (link) {
      box(link[1]!); box(link[3]!);
      links.push({ from: link[1]!, to: link[3]!, label: (link[2] ?? '').trim() });
      continue;
    }
    const node = /^([A-Za-z][\w-]*)\s*(\[\(|\[\[|\[\/|\[|>|\()(.+?)(\)\]|\]\]|\/\]|\]|\))\s*$/.exec(line);
    if (node) {
      const b = box(node[1]!);
      const label = node[3]!.trim();
      // "Services · TypeScript on Node 24": the name, then the technology.
      const [name, ...tech] = label.split(/\s+·\s+/);
      b.name = name!.trim();
      if (tech.length && !b.tech) b.tech = tech.join(' · ');
      b.kind = kindOfShape(node[2]!);
    }
  }

  const lines = text.split('\n');
  const head = lines.findIndex((l) => /^\|\s*Box\s*\|/i.test(l));
  if (head >= 0) {
    const cols = cells(lines[head]!).map((c) => c.toLowerCase());
    const at = (row: string[], name: string) => { const i = cols.indexOf(name); return i >= 0 ? (row[i] ?? '') : ''; };
    for (let i = head + 2; i < lines.length && lines[i]!.trim().startsWith('|'); i++) {
      const row = cells(lines[i]!);
      const id = at(row, 'box');
      if (!id) continue;
      const b = box(id);
      const kind = at(row, 'kind').toLowerCase() as BoxKind;
      if (KINDS.includes(kind)) b.kind = kind;
      const tech = at(row, 'built with');
      if (tech) b.tech = tech;
      b.holds = list(at(row, 'holds'));
      const why = at(row, 'why');
      const was = /\bwas\s+([^;.]+)/i.exec(why);
      b.why = why;
      if (was) b.was = was[1]!.trim();
      const source = at(row, 'source').toLowerCase() as BoxSource;
      if (SOURCES.includes(source)) b.source = source;
      const status = at(row, 'status').toLowerCase() as BoxStatus;
      if (STATUSES.includes(status)) b.status = status;
      if (b.name === b.id) b.name = id;
    }
  }

  const rulesAt = lines.findIndex((l) => /^##\s+Rules\b/i.test(l));
  if (rulesAt >= 0) {
    for (let i = rulesAt + 1; i < lines.length; i++) {
      const l = lines[i]!.trim();
      if (/^#/.test(l)) break;
      const item = /^[-*]\s+(.+)$/.exec(l);
      if (item) rules.push(item[1]!.trim());
    }
  }
  return { title, boxes: [...boxes.values()], links, rules };
}

const SHAPES: Record<BoxKind, [string, string]> = {
  client: ['[/', '/]'], runtime: ['[', ']'], store: ['[(', ')]'], queue: ['>', ']'], external: ['[[', ']]'], host: ['[', ']'],
};
const esc = (s: string) => s.replace(/\|/g, '/');

export function printPlatform(p: Platform): string {
  const out = [`# ${p.title}`, '', '```mermaid', 'flowchart TB'];
  for (const b of p.boxes) {
    const [o, c] = SHAPES[b.kind];
    out.push(`  ${b.id}${o}${b.tech && b.kind !== 'store' && b.kind !== 'queue' && b.kind !== 'external' ? `${b.name} · ${b.tech}` : b.name}${c}`);
  }
  for (const l of p.links) out.push(`  ${l.from} -->${l.label ? `|${l.label}|` : ''} ${l.to}`);
  out.push('```', '', '| Box | Kind | Built with | Holds | Why | Source | Status |', '|---|---|---|---|---|---|---|');
  for (const b of p.boxes) out.push(`| ${b.id} | ${b.kind} | ${esc(b.tech)} | ${b.holds.join(', ')} | ${esc(b.why)} | ${b.source} | ${b.status} |`);
  if (p.rules.length) out.push('', '## Rules', '', ...p.rules.map((r) => `- ${r}`));
  return `${out.join('\n')}\n`;
}

/** Boxes waiting for the reviewer: proposed or changed. */
export const pendingBoxes = (p: Platform): PlatformBox[] => p.boxes.filter((b) => b.status !== 'approved');

/** The platform as approved: every box approved, the "was" note gone. */
export function approvePlatform(p: Platform): Platform {
  return {
    ...p,
    boxes: p.boxes.map((b) => ({ ...b, status: 'approved', was: undefined, why: b.why.replace(/;?\s*\bwas\s+[^;.]+[;.]?/i, '').trim() })),
  };
}

/**
 * The reviewer changes a box's technology. It becomes their choice (Kiro keeps it) and waits
 * for approval, remembering what it was so the review shows the change.
 */
export function changeBox(p: Platform, id: string, tech: string, why: string, keep: boolean): Platform {
  return {
    ...p,
    boxes: p.boxes.map((b) => {
      if (b.id !== id || b.tech === tech) return b;
      const was = b.was ?? b.tech;
      return { ...b, tech, was, status: 'changed', source: keep ? 'yours' : b.source,
        why: `${why.trim() || 'changed by the reviewer'}; was ${was}` };
    }),
  };
}

/** Choices a reviewer is offered for a box, by its kind; they can always type their own. */
export function suggestionsFor(kind: BoxKind): string[] {
  switch (kind) {
    case 'client': return ['Flutter', 'React Native', 'Kotlin (Android) and Swift (iOS)', 'React · Vite', 'Next.js', 'Angular'];
    case 'runtime': return ['TypeScript on Node 24', 'Python 3.12 · FastAPI', 'Java 21 · Spring Boot', 'Go 1.23', 'C# · .NET 8'];
    case 'store': return ['PostgreSQL 16', 'MySQL 8', 'SQL Server', 'MongoDB', 'SQLite'];
    case 'queue': return ['Kafka', 'RabbitMQ', 'Azure Service Bus', 'Amazon SQS', 'a table in the database'];
    case 'host': return ['Containers on Kubernetes', 'Azure Container Apps', 'AWS ECS', 'A single server', 'Serverless functions'];
    default: return [];
  }
}

/** Where a block is built: the box whose language its code is written in, and the store or
 *  queue box it is kept in, when it is one. */
export interface BlockPlace { runs?: PlatformBox; uses?: PlatformBox }

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The boxes a block's code follows. `refs` is the block's id and name, then those of each
 * subsystem around it, innermost first, so a block named in a box of its own (one Java gateway
 * in a TypeScript subsystem) wins over the box that holds its subsystem. A store is still code
 * in a service's language (its repository), so it gets both: the runtime of its subsystem, and
 * the database box that holds it. With one runtime (or one client, for a screen) and nothing
 * naming the block, that one box is meant.
 */
export function placeOf(p: Platform, refs: readonly string[], kind: string): BlockPlace {
  const keys = refs.map(key);
  const holding = (b: PlatformBox) => new Set(b.holds.map(key));
  const first = (kinds: BoxKind[]) => {
    const boxes = p.boxes.filter((b) => kinds.includes(b.kind));
    for (const k of keys) { const b = boxes.find((x) => holding(x).has(k)); if (b) return b; }
    return undefined;
  };
  const only = (k: BoxKind) => { const all = p.boxes.filter((b) => b.kind === k); return all.length === 1 ? all[0] : undefined; };
  const runs = first(['client', 'runtime']) ?? (kind === 'ui' ? only('client') : undefined) ?? only('runtime');
  const named = (kinds: BoxKind[]) => p.boxes.find((b) => kinds.includes(b.kind) && keys.slice(0, 2).some((k) => holding(b).has(k)));
  const uses = kind === 'store' || kind === 'queue' ? named(['store', 'queue']) : undefined;
  return { ...(runs ? { runs } : {}), ...(uses ? { uses } : {}) };
}

const KIND_AS: Record<Exclude<BoxKind, 'host'>, ElementKind> = { client: 'ui', runtime: 'component', store: 'store', queue: 'queue', external: 'external' };
const STATUS_AS: Record<BoxStatus, Status> = { proposed: 'proposed', changed: 'modified', approved: 'approved' };

/**
 * The platform as an ordinary diagram, so it is laid out, routed and drawn by the same engines
 * as every other diagram, crossings and lettered connectors included. A box is a block of the
 * nearest kind, tagged with its own; the host is a frame round the boxes it runs. What a block
 * says is the box's technology and what runs in it, short: the full list and the reasons are in
 * the panel a click opens. `label` turns a held id into the name of that subsystem or block.
 */
export function platformModel(p: Platform, label: (ref: string) => string = (ref) => ref): Model {
  const boxes = p.boxes.filter((b) => b.kind !== 'host');
  const pending = new Set(boxes.filter((b) => b.status === 'proposed').map((b) => b.id));
  const elements: Element[] = boxes.map((b) => {
    const named = b.tech && b.tech.toLowerCase() !== b.name.toLowerCase() ? b.tech : '';
    // An outside system holding itself ("Microsoft Entra ID" holds "EntraId") says nothing.
    const held = b.holds.map(label).filter((n) => !key(b.name).includes(key(n)));
    const runs = held.length ? `${b.kind === 'store' || b.kind === 'queue' ? 'keeps' : 'runs'} ${held.join(', ')}` : '';
    return {
      id: b.id, kind: KIND_AS[b.kind as Exclude<BoxKind, 'host'>], name: b.name, alias: b.id, req: [],
      desc: [named, runs].filter(Boolean).join(' · '), status: STATUS_AS[b.status], tag: b.kind,
    };
  });
  const ids = new Set(elements.map((e) => e.id));
  const groups = p.boxes.filter((b) => b.kind === 'host').map((h) => ({
    id: h.id, name: `Runs on · ${h.tech || h.name}`, members: h.holds.filter((x) => ids.has(x)),
  })).filter((g) => g.members.length);
  // A box sits in one frame at most, as a block sits in one subsystem.
  const seen = new Set<string>();
  for (const g of groups) { g.members = g.members.filter((x) => !seen.has(x)); g.members.forEach((x) => seen.add(x)); }
  return {
    title: p.title || 'platform',
    elements,
    links: p.links.filter((l) => ids.has(l.from) && ids.has(l.to))
      .map((l) => ({ from: l.from, to: l.to, label: l.label, proposed: pending.has(l.from) || pending.has(l.to) })),
    notes: [],
    groups,
    requirements: [],
  };
}

/** One field of a box that changed between two versions of the platform. */
export interface BoxFieldChange { field: 'name' | 'kind' | 'built with' | 'holds' | 'why'; was: string; now: string; plus?: string[]; minus?: string[] }
/** What changed in the platform between two versions: the boxes and links Compare lists. */
export interface PlatformChange {
  added: PlatformBox[];
  removed: PlatformBox[];
  changed: Array<{ box: PlatformBox; fields: BoxFieldChange[] }>;
  linksAdded: PlatformLink[];
  linksRemoved: PlatformLink[];
}

/**
 * Two versions of the platform compared, box by box and field by field: what the review shows
 * when the platform is compared (where blocks run, on what), as the component diagrams' blocks are.
 * A box's status and source are how it was reviewed, not what it is, so they are not compared.
 */
export function comparePlatforms(was: Platform, now: Platform): PlatformChange {
  const before = new Map(was.boxes.map((b) => [b.id, b] as const));
  const after = new Map(now.boxes.map((b) => [b.id, b] as const));
  const changed: PlatformChange['changed'] = [];
  for (const b of now.boxes) {
    const o = before.get(b.id);
    if (!o) continue;
    const fields: BoxFieldChange[] = [];
    if (o.name !== b.name) fields.push({ field: 'name', was: o.name, now: b.name });
    if (o.kind !== b.kind) fields.push({ field: 'kind', was: o.kind, now: b.kind });
    if (o.tech !== b.tech) fields.push({ field: 'built with', was: o.tech, now: b.tech });
    const plus = b.holds.filter((x) => !o.holds.includes(x)), minus = o.holds.filter((x) => !b.holds.includes(x));
    if (plus.length || minus.length) fields.push({ field: 'holds', was: o.holds.join(', '), now: b.holds.join(', '), plus, minus });
    if (o.why.trim() !== b.why.trim()) fields.push({ field: 'why', was: o.why, now: b.why });
    if (fields.length) changed.push({ box: b, fields });
  }
  const linkKey = (l: PlatformLink) => `${l.from}>${l.to}`;
  const linksBefore = new Set(was.links.map(linkKey)), linksAfter = new Set(now.links.map(linkKey));
  return {
    added: now.boxes.filter((b) => !before.has(b.id)),
    removed: was.boxes.filter((b) => !after.has(b.id)),
    changed,
    linksAdded: now.links.filter((l) => !linksBefore.has(linkKey(l))),
    linksRemoved: was.links.filter((l) => !linksAfter.has(linkKey(l))),
  };
}
