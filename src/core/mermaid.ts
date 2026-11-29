/**
 * Doppelgeist's architecture format: a markdown file holding a Mermaid flowchart and a table.
 *
 * This replaced a Mermaid subset, and the reason is worth keeping: an architecture file
 * should be readable by someone who does not have Doppelgeist. Markdown with a Mermaid fence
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
import type { Element, ElementKind, Group, Link, Model, Note, NoteSide, Requirement, Status } from './model.ts';
import { bestMatch } from './match.ts';
import { readEdgeChain } from './mermaid-edges.ts';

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
const RE_META = /^%%\s*(id|status|desc|req|detail|type|shared)\s*:\s*(.*?)\s*$/;
/** One line of the diagram's brief (Model.brief): anywhere in the chart, in order. */
const RE_BRIEF = /^%%\s*brief\s*:\s?(.*)$/;
const RE_NOTE = /^%%\s*note\s+(right|left|top|bottom)\s+of\s+([A-Za-z0-9_]+)\s*:\s*(.*?)\s*$/;
/**
 * A key mermaid will actually accept. Anything else cannot be written back out as a node,
 * so it can never become an element's alias however it reached us.
 */
const LEGAL_KEY = /^[A-Za-z0-9_]+$/;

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

interface Row { req: string[]; desc: string; status: Status; code?: string[] }

/**
 * The requirement statements, in either of the two shapes a design is written in.
 *
 * Kiro writes a prose list in a proposal — `- R1: A person pastes a long URL...` — because
 * that is how anyone writes requirements. Doppelgeist writes a table, because that is how it
 * writes everything else and it survives a round trip unambiguously. Both are read, so the
 * sentences a proposal arrives with are not lost the moment it is approved.
 *
 * The table wins where both exist: it is what this file last wrote, and prose further up
 * may be the older draft the proposal was narrating.
 */
export function parseRequirementStatements(markdown: string): Requirement[] {
  const found = new Map<string, string>();

  // `- R1: text`, `* R2 — text`, `- R2.3 - text`. The id pattern is strict so an ordinary
  // bulleted list in the prose above cannot be mistaken for a requirement.
  // The separator is optional: Kiro writes `- R1: text`, `- R1 — text` and, as often, `- R1 text`.
  for (const m of markdown.matchAll(/^\s*[-*]\s*(R-?\d+(?:\.\d+)*)(?:\s*[:—.)-]\s*|\s+)(.+?)\s*$/gim)) {
    const id = m[1]!.toUpperCase().replace('-', '');
    if (!found.has(id)) found.set(id, clean(m[2] ?? ''));
  }

  // A table led by the id. Doppelgeist writes `| Requirement | Statement |`; Kiro writes
  // `| Id | Requirement |` as often as not, and reading only Doppelgeist's own header dropped every
  // statement of two evaluated apps on approval. So the first column is the id under any of
  // the usual names, and the text is the next column named like text. The element table also
  // has a Requirements column, but it is led by Element, never by an id.
  const lines = markdown.split(/\r?\n/);
  const isId = (c: string) => /^(requirements?|req|reqs|ids?|req\.? ?id|requirement ?id|ref|#|no\.?|key)$/.test(c);
  const isText = (c: string) => /^(statements?|text|descriptions?|details?|requirements?|summary|what)$/.test(c);
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i]!;
    if (!header.trim().startsWith('|') || !/^\s*\|[\s:|-]+\|?\s*$/.test(lines[i + 1] ?? '')) continue;
    const cols = header.split('|').map((c) => c.trim().toLowerCase().replace(/[*_`]/g, ''));
    if (!isId(cols[1] ?? '')) continue;
    const iText = cols.findIndex((c, k) => k > 1 && isText(c));
    if (iText < 0) continue;

    let rows = 0;
    for (let j = i + 2; j < lines.length; j++) {
      const line = lines[j]!;
      if (!line.trim().startsWith('|')) break;
      const cells = line.split('|').map((c) => c.trim().replace(/[`*]/g, ''));
      const id = clean(cells[1] ?? '').toUpperCase();
      // `R5`, or a bare `5`: a Kiro spec numbers its requirements without the R, and the blocks
      // carry them the same way. The table's header already says these are requirement ids.
      if (!/^(R-?)?\d+(\.\d+)*$/.test(id)) continue;
      found.set(id.replace('-', ''), clean(cells[iText] ?? ''));
      rows++;
    }
    if (rows) break;
  }

  return [...found]
    .filter(([, text]) => text)
    .map(([id, text]) => ({ id, text }))
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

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
    const iCode = cols.findIndex((c) => /^(code|paths?|files?|location|where)$/.test(c));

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
        status: status === 'approved' || status === 'modified' ? status : /^(removed|deleted|moved)/.test(status) ? 'removed' : 'proposed',
        // No column: nothing said. An empty cell or `-`: no code of its own (an outside system, a data file).
        ...(iCode < 0 ? {} : { code: (cells[iCode] ?? '').split(/[,;]\s*|\s+/).map((p) => p.trim()).filter((p) => p && p !== '-') }),
      });
    }
    break;
  }
  return rows;
}

export function parse(markdown: string): Model {
  markdown = markdown.replace(/^\uFEFF/, ''); // a byte-order mark would hide the title
  const titleLine = /^#\s+(.*)$/m.exec(markdown);
  const fence = RE_FENCE.exec(markdown);
  const table = parseTable(markdown);

  const elements: Element[] = [];
  const links: Link[] = [];
  const notes: Note[] = [];
  const groups: Group[] = [];
  // Subgraphs can nest in mermaid; Doppelgeist keeps one level, so an inner one is read as a
  // group of its own rather than silently merged into its parent.
  const openGroups: Group[] = [];
  const byKey = new Map<string, Element>();
  let pendingId: string | null = null;
  let pendingDetail: string | null = null;
  let pendingType: string | null = null;
  let pendingShared: string | null = null;
  const brief: string[] = [];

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
      ...(pendingDetail ? { detail: pendingDetail } : {}),
      ...(pendingType ? { subtype: pendingType } : {}),
      ...(pendingShared ? { shared: pendingShared } : {}),
      ...(row?.code ? { code: row.code } : {}),
    };
    pendingId = null;
    pendingDetail = null;
    pendingType = null;
    pendingShared = null;
    openGroups[openGroups.length - 1]?.members.push(e.id);
    byKey.set(key, e);
    elements.push(e);
    return e;
  };

  for (const raw of (fence?.[1] ?? '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;

    const said = RE_BRIEF.exec(line);
    if (said) { brief.push(said[1]!.trimEnd()); continue; }
    const note = RE_NOTE.exec(line);
    if (note) {
      notes.push({ target: idFromKey(note[2]!), side: note[1] as NoteSide, lines: [clean(note[3] ?? '')] });
      continue;
    }
    const meta = RE_META.exec(line);
    if (meta) {
      // Only `id` has to survive to the next line; the rest live in the table.
      if (meta[1] === 'id') pendingId = clean(meta[2] ?? '') || null;
      if (meta[1] === 'detail') pendingDetail = clean(meta[2] ?? '').replace(/\.md$/i, '') || null;
      if (meta[1] === 'type') pendingType = clean(meta[2] ?? '') || null;
      if (meta[1] === 'shared') pendingShared = clean(meta[2] ?? '') || 'every block';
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
    // The header and styling lines only: a block keyed `graphQL[GraphQL API]` is a block.
    if (/^(flowchart|graph|classDef|class|style)(\s|$)|^%%/.test(line)) continue;

    const chain = readEdgeChain(line);
    if (chain) {
      // A line can carry several links (a chain, or a fan), and either end may declare its own
      // shape and label inline. Each end is read for what it declares before it is linked.
      const end = (tok: { key: string; text: string }) => {
        const n = readNode(tok.text);
        return ensure(tok.key, n && n.label !== n.key ? n.label : undefined, n?.kind);
      };
      for (const e of chain) {
        const a = end(e.from);
        const b = end(e.to);
        links.push({ from: a.id, to: b.id, label: clean(e.label), proposed: e.dashed });
      }
      continue;
    }
    const node = readNode(line);
    if (node) ensure(node.key, node.label, node.kind);
  }

  /**
   * Rows the diagram did not draw.
   *
   * There are two very different reasons a row has no node, and treating them the same
   * corrupted real files. A row keyed `Reporting` is an element the author listed and
   * forgot to draw: keeping it is right. A row keyed `src/shorten-api.ts` is the SAME
   * element named the way the code names it — and adopting that as a mermaid key produced
   * `src/shorten-api.ts[src/shorten-api.ts]`, which is not valid mermaid, so the approved
   * file rendered nowhere. Worse, the real element kept the blank description while its
   * responsibility sat on a phantom twin.
   *
   * So: a legal key is kept as an element. Anything else is taken as another name for an
   * element already drawn, and its responsibility is moved onto that element rather than
   * dropped. A row that matches nothing and cannot be a key is prose in a table, and is
   * left alone — inventing an element from it is what caused the damage.
   */
  for (const [key, row] of table) {
    if (byKey.has(key)) continue;

    // A row named after a block's label rather than its key ("ExpensesDb" for
    // `Store[(ExpensesDb)]`) is that block's row. Read as a block of its own, it put a second
    // ExpensesDb on the diagram and left the real one with no description and no code.
    const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();
    const labelled = elements.find((e) => !table.has(e.alias) && squash(e.name) === squash(key));
    if (labelled) {
      if (!labelled.desc) labelled.desc = row.desc;
      if (!labelled.req.length) labelled.req = row.req;
      if (!labelled.code?.length && row.code) labelled.code = row.code;
      if (row.status !== 'proposed') labelled.status = row.status;
      continue;
    }

    if (LEGAL_KEY.test(key)) {
      byKey.set(key, { id: idFromKey(key), kind: 'component', name: key, alias: key, req: row.req, desc: row.desc, status: row.status, ...(row.code ? { code: row.code } : {}) });
      elements.push(byKey.get(key)!);
      continue;
    }

    const owner = bestMatch(key, elements, (e) => [e.alias, e.name]);
    if (!owner) continue;
    // The diagram is the authority on what exists; the table only adds what it knows.
    if (!owner.desc) owner.desc = row.desc;
    if (!owner.req.length) owner.req = row.req;
    if (!owner.code?.length && row.code) owner.code = row.code;
    if (row.status !== 'proposed') owner.status = row.status;
  }

  return {
    title: clean(titleLine?.[1] ?? 'architecture'),
    elements, links, notes,
    groups: groups.filter((g) => g.members.length),
    requirements: parseRequirementStatements(markdown),
    ...(brief.some(Boolean) ? { brief: brief.join('\n').trim() } : {}),
  };
}

const cell = (s: string) => s.replace(/\|/g, '\\|');

/** A subgraph key that reads back as the same id: underscores, since `-` is not allowed. */
const keyOfGroup = (g: Group) => g.id.replace(/-/g, '_') || 'group';

export function print(m: Model): string {
  const out: string[] = [`# ${m.title}`, '', '```mermaid', 'flowchart TD'];
  // The brief first: what the diagram is for, before what is in it.
  if (m.brief?.trim()) for (const line of m.brief.trim().split('\n')) out.push(`  %% brief: ${line.trimEnd()}`);

  const groupOf = new Map<string, Group>();
  for (const g of m.groups) for (const id of g.members) groupOf.set(id, g);

  const declare = (e: Element, indent: string) => {
    // The id only needs writing when it is not what the key would produce, which keeps the
    // common case free of noise and still lets an id outlive a rename.
    if (e.id !== idFromKey(e.alias)) out.push(`${indent}%% id: ${e.id}`);
    if (e.detail) out.push(`${indent}%% detail: ${e.detail}`);
    if (e.subtype) out.push(`${indent}%% type: ${e.subtype}`);
    if (e.shared) out.push(`${indent}%% shared: ${e.shared}`);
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

  // Where each block lives in the code, as a fifth column, only when some block says: a diagram
  // drawn before any code (the usual case) keeps the four columns it always had.
  const withCode = m.elements.some((e) => e.code !== undefined);
  out.push(withCode ? '| Element | Responsibility | Requirements | Status | Code |' : '| Element | Responsibility | Requirements | Status |',
    withCode ? '|---|---|---|---|---|' : '|---|---|---|---|');
  for (const e of m.elements) {
    out.push(`| ${cell(e.alias)} | ${cell(e.desc)} | ${cell(e.req.join(' '))} | ${e.status} |${withCode ? ` ${e.code?.length ? cell(e.code.join(', ')) : '-'} |` : ''}`);
  }
  out.push('');

  // The sentences behind the ids. Written as a table rather than left as the prose they
  // arrived in, so reading this file back gives exactly what was written — and so an
  // approved architecture still says what it is FOR, not only which codes it answers to.
  if (m.requirements.length) {
    out.push('| Requirement | Statement |', '|---|---|');
    for (const r of m.requirements) out.push(`| ${cell(r.id)} | ${cell(r.text)} |`);
    out.push('');
  }
  return out.join('\n');
}
