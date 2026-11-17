/**
 * Doppel's architecture format: a markdown file holding a Mermaid flowchart and a table.
 *
 * This replaced a Mermaid subset, and the reason is worth keeping: an architecture file
 * should be readable by someone who does not have Doppel. Markdown with a Mermaid fence
 * renders as a picture on GitHub, in the IDE and in any ordinary markdown viewer, while a
 * .md file renders nowhere without an extension or a server. It is also the shape Kiro
 * already writes in a spec's design.md, so importing a design stopped being a conversion.
 *
 * The split between the two halves is deliberate and is the thing to preserve when editing:
 *
 *   the flowchart  says what exists and what connects to what; the bracket style says what
 *                  kind of thing each node is
 *   the table      says what each one is responsible for, which requirements it serves and
 *                  whether a reviewer has approved it
 *
 * Nothing is written twice, so the two cannot disagree. A node's identity is its key, which
 * is what the table joins on; `%% id:` overrides that when an id has to outlive a rename.
 */
import type { Element, ElementKind, Group, Link, Model, Note, NoteSide, Status } from './model.ts';

/** Bracket style per kind. All six are real Mermaid node shapes, so the fence renders. */
const SHAPE: Record<ElementKind, [string, string]> = {
  component: ['[', ']'],
  interface: ['([', '])'],
  ui: ['[/', '/]'],
  store: ['[(', ')]'],
  external: ['[[', ']]'],
  queue: ['>', ']'],
};

/** Longest opener first, or `[[` reads as `[` and an external system becomes a plain box. */
const OPENERS: Array<[string, string, ElementKind]> = [
  ['([', '])', 'interface'],
  ['[[', ']]', 'external'],
  ['[(', ')]', 'store'],
  ['[/', '/]', 'ui'],
  ['>', ']', 'queue'],
  ['[', ']', 'component'],
];

const RE_FENCE = /```mermaid\s*([\s\S]*?)```/;
const RE_META = /^%%\s*(id|status|desc|req)\s*:\s*(.*?)\s*$/;
const RE_EDGE = /^([A-Za-z0-9_]+)\s*(?:\[[^\]]*\]|\([^)]*\)|>[^\]]*\])?\s*(-->|-\.->)\s*(?:\|([^|]*)\|\s*)?([A-Za-z0-9_]+)\s*(?:\[[^\]]*\]|\([^)]*\)|>[^\]]*\])?\s*$/;
const RE_NOTE = /^%%\s*note\s+(right|left|top|bottom)\s+of\s+([A-Za-z0-9_]+)\s*:\s*(.*?)\s*$/;
/** `subgraph Ordering [Ordering]` or just `subgraph Ordering`. */
const RE_SUBGRAPH = /^subgraph\s+([A-Za-z0-9_]+)\s*(?:\[([^\]]*)\])?\s*$/;

const clean = (s: string) => s.trim().replace(/^"|"$/g, '').trim();

/** A readable, stable id from a node key: KanaData -> kana-data. */
export const idFromKey = (key: string) =>
  key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().replace(/^-+|-+$/g, '');

/** Reads a node declaration, returning its key, label and kind. */
function readNode(text: string): { key: string; label: string; kind: ElementKind } | null {
  const trimmed = text.trim();
  const m = /^([A-Za-z0-9_]+)\s*/.exec(trimmed);
  if (!m) return null;
  const key = m[1]!;
  const rest = trimmed.slice(m[0].length);
  if (!rest) return { key, label: key, kind: 'component' };
  for (const [open, close, kind] of OPENERS) {
    if (!rest.startsWith(open)) continue;
    // Stop at the FIRST matching close. Reading to the end of the line instead swallows
    // the arrow and the far node whenever an edge declares both of its ends.
    const end = rest.indexOf(close, open.length);
    if (end < 0) continue;
    return { key, label: clean(rest.slice(open.length, end)), kind };
  }
  return { key, label: key, kind: 'component' };
}

interface Row { req: string[]; desc: string; status: Status }

/** The attributes table, keyed by the node key the flowchart uses. */
function parseTable(markdown: string): Map<string, Row> {
  const rows = new Map<string, Row>();
  const lines = markdown.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i]!;
    if (!header.trim().startsWith('|')) continue;
    const cols = header.split('|').map((c) => c.trim().toLowerCase());
    const iName = cols.findIndex((c) => /^(element|module|component)s?$/.test(c));
    if (iName < 0 || !(lines[i + 1] ?? '').includes('---')) continue;
    const iResp = cols.findIndex((c) => c.includes('responsibilit'));
    const iReq = cols.findIndex((c) => c.includes('requirement') || c === 'req');
    const iStatus = cols.findIndex((c) => c.includes('status'));

    for (let j = i + 2; j < lines.length; j++) {
      const line = lines[j]!;
      if (!line.trim().startsWith('|')) break;
      const cells = line.split('|').map((c) => c.trim().replace(/`/g, ''));
      const key = clean(cells[iName] ?? '');
      if (!key) continue;
      const status = (cells[iStatus] ?? '').trim().toLowerCase();
      rows.set(key, {
        desc: clean(cells[iResp] ?? ''),
        req: (cells[iReq] ?? '').split(/[,;\s]+/).map(clean).filter(Boolean),
        status: status === 'approved' || status === 'modified' ? status : 'proposed',
      });
    }
    break;
  }
  return rows;
}

export function parse(markdown: string): Model {
  const titleLine = /^#\s+(.*)$/m.exec(markdown);
  const fence = RE_FENCE.exec(markdown);
  const table = parseTable(markdown);

  const elements: Element[] = [];
  const links: Link[] = [];
  const notes: Note[] = [];
  const groups: Group[] = [];
  // Subgraphs can nest in mermaid; Doppel keeps one level, so an inner one is read as a
  // group of its own rather than silently merged into its parent.
  const openGroups: Group[] = [];
  const byKey = new Map<string, Element>();
  let pendingId: string | null = null;

  const ensure = (key: string, label?: string, kind?: ElementKind): Element => {
    const found = byKey.get(key);
    if (found) {
      if (label && found.name === found.alias) found.name = label; // a later declaration names it
      if (kind && kind !== 'component') found.kind = kind;
      return found;
    }
    const row = table.get(key);
    const e: Element = {
      id: pendingId ?? idFromKey(key),
      kind: kind ?? 'component',
      name: label ?? key,
      alias: key,
      req: row?.req ?? [],
      desc: row?.desc ?? '',
      status: row?.status ?? 'proposed',
    };
    pendingId = null;
    openGroups[openGroups.length - 1]?.members.push(e.id);
    byKey.set(key, e);
    elements.push(e);
    return e;
  };

  for (const raw of (fence?.[1] ?? '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;

    const note = RE_NOTE.exec(line);
    if (note) {
      notes.push({ target: idFromKey(note[2]!), side: note[1] as NoteSide, lines: [clean(note[3] ?? '')] });
      continue;
    }
    const meta = RE_META.exec(line);
    if (meta) {
      // Only `id` has to survive to the next line; the rest live in the table.
      if (meta[1] === 'id') pendingId = clean(meta[2] ?? '') || null;
      continue;
    }
    const sub = RE_SUBGRAPH.exec(line);
    if (sub) {
      const g: Group = { id: idFromKey(sub[1]!), name: clean(sub[2] ?? sub[1]!), members: [] };
      groups.push(g);
      openGroups.push(g);
      continue;
    }
    if (/^end$/i.test(line)) { openGroups.pop(); continue; }
    if (/^(flowchart|graph|classDef|class |style |%%)/.test(line)) continue;

    const edge = RE_EDGE.exec(line);
    if (edge) {
      const [, from, arrow, label, to] = edge;
      const a = ensure(from!, ...declaredIn(line, from!));
      const b = ensure(to!, ...declaredIn(line, to!));
      links.push({ from: a.id, to: b.id, label: clean(label ?? ''), proposed: arrow === '-.->' });
      continue;
    }
    const node = readNode(line);
    if (node) ensure(node.key, node.label, node.kind);
  }

  // An element the table names but the diagram never drew is still part of the design.
  for (const [key, row] of table) {
    if (byKey.has(key)) continue;
    byKey.set(key, { id: idFromKey(key), kind: 'component', name: key, alias: key, req: row.req, desc: row.desc, status: row.status });
    elements.push(byKey.get(key)!);
  }

  return { title: clean(titleLine?.[1] ?? 'architecture'), elements, links, notes, groups: groups.filter((g) => g.members.length) };
}

/** Pulls a node's label and kind out of an edge line, where both ends may be declared. */
function declaredIn(line: string, key: string): [string?, ElementKind?] {
  const at = line.indexOf(key);
  if (at < 0) return [];
  const node = readNode(line.slice(at));
  return node && node.label !== node.key ? [node.label, node.kind] : [undefined, node?.kind];
}

const cell = (s: string) => s.replace(/\|/g, '\\|');

/** A subgraph key that reads back as the same id: underscores, since `-` is not allowed. */
const keyOfGroup = (g: Group) => g.id.replace(/-/g, '_') || 'group';

export function print(m: Model): string {
  const out: string[] = [`# ${m.title}`, '', '```mermaid', 'flowchart TD'];

  const groupOf = new Map<string, Group>();
  for (const g of m.groups) for (const id of g.members) groupOf.set(id, g);

  const declare = (e: Element, indent: string) => {
    // The id only needs writing when it is not what the key would produce, which keeps the
    // common case free of noise and still lets an id outlive a rename.
    if (e.id !== idFromKey(e.alias)) out.push(`${indent}%% id: ${e.id}`);
    const [open, close] = SHAPE[e.kind];
    out.push(`${indent}${e.alias}${open}${e.name}${close}`);
  };

  // A subgraph is written where its first member stands, so adding a grouping does not
  // reshuffle the rest of the file and the diff stays readable.
  const written = new Set<string>();
  for (const e of m.elements) {
    if (written.has(e.id)) continue;
    const g = groupOf.get(e.id);
    if (!g) {
      declare(e, '  ');
      written.add(e.id);
      continue;
    }
    out.push(`  subgraph ${keyOfGroup(g)}[${g.name}]`);
    for (const member of m.elements.filter((x) => groupOf.get(x.id) === g)) {
      declare(member, '    ');
      written.add(member.id);
    }
    out.push('  end');
  }
  for (const l of m.links) {
    const from = m.elements.find((e) => e.id === l.from)?.alias ?? l.from;
    const to = m.elements.find((e) => e.id === l.to)?.alias ?? l.to;
    const arrow = l.proposed ? '-.->' : '-->';
    out.push(`  ${from} ${arrow}${l.label ? `|${l.label}|` : ''} ${to}`);
  }
  for (const n of m.notes) {
    const target = m.elements.find((e) => e.id === n.target)?.alias ?? n.target;
    out.push(`  %% note ${n.side} of ${target}: ${n.lines.join(' ')}`);
  }
  out.push('```', '');

  out.push('| Element | Responsibility | Requirements | Status |', '|---|---|---|---|');
  for (const e of m.elements) {
    out.push(`| ${cell(e.alias)} | ${cell(e.desc)} | ${cell(e.req.join(' '))} | ${e.status} |`);
  }
  out.push('');
  return out.join('\n');
}
