/**
 * Turning a Kiro spec's design document into a Doppel proposal.
 *
 * Kiro's spec workflow already decides the architecture: `design.md` carries a Mermaid
 * flowchart of the components and a Components table giving each one a responsibility and
 * the requirements it serves. That is the same content Doppel asks a reviewer to approve,
 * so asking them to redraw it by hand would be busywork, and competing with Kiro over who
 * proposes the design would be the wrong fight entirely.
 *
 * Reading `design.md` rather than `architecture_selection.md` is deliberate. The richer
 * file only exists when somebody remembers to type `/architecture-selection`, a manual
 * command nothing else invokes, so building for it would mean building for the rare case.
 * Every spec has a design document.
 *
 * What this does NOT do is decide anything. Everything it emits is `proposed`, because the
 * point of Doppel is that a person looks at the design before code exists.
 */
import type { Element, ElementKind, Model, Link } from './model.ts';
import { aliasOf } from './mermaid-dsl.ts';
import { parseRequirementStatements } from './mermaid.ts';
import { readEdgeChain } from './mermaid-edges.ts';
import { matchScore, tokens } from './match.ts';

/** A node as Mermaid declares it, before anything is known about its meaning. */
/** A node as Mermaid declares it. The bracket style is the author's own statement of what
 *  the thing is, and is worth far more than guessing from its name. */
type NodeShape = 'box' | 'store' | 'ui' | 'external' | 'queue';
interface FlowNode { key: string; label: string; shape: NodeShape }
/** A `subgraph` as Mermaid declares it, before its members are mapped to element ids. */
interface FlowGroup { key: string; name: string; members: string[] }

const SHAPE_OF: Record<string, NodeShape> = {
  '[[': 'external', // a system this project does not control
  '[(': 'store',    // database, cache, file
  '[/': 'ui',       // a screen, or anything a person touches
  '>': 'queue',     // a queue, topic or stream
  '[': 'box',       // a process, service or module
};

const RE_FENCE = /```mermaid\s*([\s\S]*?)```/g;
// Links are read by readEdgeChain (chains, fans, labels); here only nodes are declared.
// A node is declared the first time it is written with a label, often inline in an edge.
// Longest opener first, or `[[` would be read as `[` and an external system would
// silently become an ordinary box.
const RE_NODE = /([A-Za-z0-9_]+)\s*(\[\[|\[\(|\[\/|>|\[)([^\]]*?)(\]\]|\)\]|\/\]|\])/g;
// `subgraph Ordering [Order handling]`, or `subgraph Ordering` when the key reads well enough.
const RE_SUBGRAPH = /^subgraph\s+([A-Za-z0-9_]+)\s*(?:\[([^\]]*)\])?\s*$/;

const clean = (s: string) => s.trim().replace(/^["']|["']$/g, '').trim();

/**
 * A short alias, taken from the Mermaid key or the module filename rather than the label.
 *
 * aliasOf() strips a name to its alphanumerics, which is right for a hand-written diagram
 * but not for an imported one: a Mermaid label reads "UI views: Kana, Decks, Flashcards,
 * Quiz, Progress, Transfer" and collapses to an alias nobody can read on a diagram. The
 * key beside it is already `UI`.
 */
function shortAlias(source: string): string {
  const stem = source.replace(/\.[a-z0-9]+$/i, '');
  const pascal = stem
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => (/^[A-Z0-9]+$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join('');
  return aliasOf(pascal || source);
}

/** Two components can strip to the same alias, and a duplicate makes the diagram ambiguous. */
function uniqueAlias(name: string, taken: Set<string>): string {
  const base = aliasOf(name);
  let alias = base;
  for (let n = 2; taken.has(alias); n++) alias = `${base}${n}`;
  taken.add(alias);
  return alias;
}

/** A readable, stable id: the Mermaid key, kebab-cased. */
const idFor = (key: string) =>
  key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().replace(/^-+|-+$/g, '');

/** Every Mermaid flowchart in the document, flattened. The design has one, but a spec is
 *  free to draw more and dropping the extras silently would lose components. */
export function parseMermaid(markdown: string): { nodes: FlowNode[]; edges: Link[]; groups: FlowGroup[] } {
  const nodes = new Map<string, FlowNode>();
  const edges: Link[] = [];
  const groups: FlowGroup[] = [];
  const open: FlowGroup[] = [];

  for (const fence of markdown.matchAll(RE_FENCE)) {
    const body = fence[1] ?? '';
    // Only a flowchart draws components. A design with low-level detail also has state and
    // sequence diagrams, whose states and participants would otherwise become blocks.
    const header = body.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('%%')) ?? '';
    if (!/^(flowchart|graph)\b/i.test(header)) continue;
    for (const raw of body.split('\n')) {
      const line = raw.trim();
      // A subgraph is the design's own statement of which parts form one subsystem, and so
      // the one piece of grouping Doppel never has to guess at.
      const sub = RE_SUBGRAPH.exec(line);
      if (sub) {
        const g: FlowGroup = { key: sub[1]!, name: clean(sub[2] ?? sub[1]!), members: [] };
        groups.push(g);
        open.push(g);
        continue;
      }
      if (/^end$/i.test(line)) { open.pop(); continue; }
      if (!line || /^(flowchart|graph|classDef|class |style |%%)/.test(line)) {
        // the direction header and styling carry no components
        if (!/^(flowchart|graph)/.test(line)) continue;
        continue;
      }
      // Declarations first: an edge line usually declares both of its ends.
      for (const n of line.matchAll(RE_NODE)) {
        const key = n[1]!;
        if (nodes.has(key)) continue;
        nodes.set(key, { key, label: clean(n[3] ?? key), shape: SHAPE_OF[n[2] ?? '['] ?? 'box' });
        // First mention decides the owner, so an edge drawn later cannot steal a member.
        open[open.length - 1]?.members.push(key);
      }
      for (const e of readEdgeChain(line) ?? []) {
        for (const key of [e.from.key, e.to.key]) {
          if (!nodes.has(key)) nodes.set(key, { key, label: key, shape: 'box' });
        }
        edges.push({ from: idFor(e.from.key), to: idFor(e.to.key), label: clean(e.label), proposed: true });
      }
    }
  }
  return { nodes: [...nodes.values()], edges, groups: groups.filter((g) => g.members.length) };
}

/**
 * What kind of thing a diagram node is, from the only evidence a design document carries:
 * the Mermaid shape, and the words of the name.
 *
 * The shape is trusted first, because an author who drew a cylinder meant a data store.
 * The words are read by HEAD NOUN rather than by appearing anywhere, which is the
 * difference between classifying correctly and confidently getting it wrong: "Session
 * queue builder" is a builder, not a queue, and a plain keyword search calls it a queue.
 *
 * Anything unrecognised stays a component. A wrong kind is worse than a neutral one — it
 * tells a reviewer something false about the system in a shape they will believe.
 */
const STORE_NOUNS = new Set(['store', 'database', 'db', 'datastore', 'storage', 'cache', 'repository', 'repo', 'file', 'log']);
const UI_NOUNS = new Set(['ui', 'view', 'views', 'screen', 'screens', 'page', 'pages', 'dashboard', 'form', 'frontend']);
const QUEUE_NOUNS = new Set(['queue', 'topic', 'channel', 'stream', 'buffer', 'broker', 'bus']);
const EXTERNAL_WORDS = new Set(['external', 'third', 'thirdparty', 'vendor', 'remote', 'provider', 'saas', 'upstream']);

/** The clause that names the thing, before any ": " or " - " elaboration. */
function headClause(name: string): string[] {
  const first = name.split(/\s*[:—-]\s+|\s*:\s*/)[0] ?? name;
  return tokens(first);
}

export function inferKind(name: string, label: string, shape: NodeShape, responsibility = ''): ElementKind {
  // The author's own bracket beats any guess made from wording.
  if (shape !== 'box') return shape;

  const clause = headClause(label || name);
  const head = clause[clause.length - 1] ?? '';
  const all = [...tokens(label || name), ...tokens(responsibility)];

  // "external API" is external wherever the word sits; the rest are decided by head noun,
  // so a builder of queues stays a builder.
  if (all.some((t) => EXTERNAL_WORDS.has(t))) return 'external';
  if (QUEUE_NOUNS.has(head)) return 'queue';
  if (UI_NOUNS.has(head) || clause[0] === 'ui') return 'ui';
  if (STORE_NOUNS.has(head)) return 'store';
  return 'component';
}

interface TableRow { module: string; responsibility: string; req: string[] }

/**
 * Requirement references out of a table cell.
 *
 * Specs write these as "1.4, 4.3", as a span "7.1 to 7.7", and sometimes with a word in
 * front. A range is kept as one token rather than expanded, because 7.1 to 7.7 does not
 * promise that 7.4 exists, and inventing requirement numbers would be worse than keeping
 * the span the author wrote.
 */
export function parseRequirements(cell: string): string[] {
  return cell
    .replace(/`/g, '')
    .replace(/(\d(?:\.\d+)*)\s*(?:to|through|-|–)\s*(\d(?:\.\d+)*)/gi, '$1-$2')
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter((t) => /^(R-?)?\d+(\.\d+)*(-\d+(\.\d+)*)?$/i.test(t));
}


/**
 * The Components table, which is where the responsibilities and requirement links live.
 * Column order is not guaranteed, so columns are found by their headings rather than by
 * position — a table that puts Requirements second must still work.
 */
export function parseComponentsTable(markdown: string): TableRow[] {
  const rows: TableRow[] = [];
  const lines = markdown.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const header = lines[i]!;
    if (!header.trim().startsWith('|')) continue;
    const cols = header.split('|').map((c) => c.trim().toLowerCase());
    const iName = cols.findIndex((c) => /^(module|component|element)s?$/.test(c));
    const iResp = cols.findIndex((c) => c.includes('responsibilit'));
    const iReq = cols.findIndex((c) => c.includes('requirement'));
    if (iName < 0 || (iResp < 0 && iReq < 0)) continue;
    if (!(lines[i + 1] ?? '').includes('---')) continue; // not a table header after all

    for (let j = i + 2; j < lines.length; j++) {
      const row = lines[j]!;
      if (!row.trim().startsWith('|')) break;
      const cells = row.split('|').map((c) => c.trim());
      const name = clean((cells[iName] ?? '').replace(/`/g, ''));
      if (!name) continue;
      rows.push({
        module: name,
        responsibility: clean((cells[iResp] ?? '').replace(/`/g, '')),
        req: parseRequirements(cells[iReq] ?? ''),
      });
    }
    i = lines.length; // one components table is enough
  }
  return rows;
}

/**
 * Builds a proposal from a spec's design document.
 *
 * The flowchart supplies the structure and the table supplies the meaning, and the two are
 * written at different granularities — `KanaData` in the diagram is `kana-data.js` in the
 * table — so rows are matched to nodes by folded name rather than exactly. A row that
 * matches nothing becomes an element of its own: the table listing a module the diagram
 * omitted is a real part of the design, not noise to drop.
 */
export function modelFromDesign(markdown: string, title = 'proposals'): Model {
  const { nodes, edges, groups: flowGroups } = parseMermaid(markdown);
  const rows = parseComponentsTable(markdown);

  // Each table row joins the node it names best. Several rows can land on one node: a
  // diagram box called "Progress stats and streak" is two files, and splitting it into two
  // boxes would be inventing an architecture the design never drew.
  const forNode = new Map<string, TableRow[]>();
  const unmatched: TableRow[] = [];
  for (const r of rows) {
    let best: FlowNode | undefined;
    let bestScore = 0;
    for (const n of nodes) {
      const score = matchScore(r.module, [n.key, n.label]);
      if (score > bestScore) { bestScore = score; best = n; }
    }
    if (!best) { unmatched.push(r); continue; }
    const key = best.key;
    if (!forNode.has(key)) forNode.set(key, []);
    forNode.get(key)!.push(r);
  }

  const elements: Element[] = [];
  const taken = new Set<string>();

  for (const n of nodes) {
    const matched = forNode.get(n.key) ?? [];
    elements.push({
      id: idFor(n.key),
      // A data store is not a component to generate code for; an interface says so plainly.
      kind: inferKind(n.key, n.label, n.shape, matched.map((r) => r.responsibility).join(' ')),
      name: n.label,
      alias: uniqueAlias(shortAlias(n.key), taken),
      req: [...new Set(matched.flatMap((r) => r.req))],
      desc: matched.map((r) => r.responsibility).filter(Boolean).join('; '),
      status: 'proposed',
    });
  }

  // A module the diagram never drew is still part of the design, so it is kept rather than
  // dropped — but after the matching above this should be a handful, not a second column.
  for (const r of unmatched) {
    const id = idFor(r.module.replace(/\.[a-z0-9]+$/i, ''));
    if (elements.some((e) => e.id === id)) continue;
    elements.push({
      id,
      kind: inferKind(r.module, r.module, 'box', r.responsibility),
      name: r.module,
      alias: uniqueAlias(shortAlias(r.module), taken),
      req: r.req,
      desc: r.responsibility,
      status: 'proposed',
    });
  }

  // A design states its requirements in prose above the diagram. Keeping those sentences
  // is the difference between an approved architecture that says what it is FOR and one
  // that only carries ids.
  const requirements = parseRequirementStatements(markdown);
  const ids = new Set(elements.map((e) => e.id));
  return {
    title,
    elements,
    requirements,
    links: edges.filter((l) => ids.has(l.from) && ids.has(l.to)),
    notes: [],
    // A row the diagram never drew joins no subsystem, which is honest: the design did not
    // say where it belongs.
    groups: flowGroups
      .map((g) => ({ id: idFor(g.key), name: g.name, members: g.members.map(idFor).filter((id) => ids.has(id)) }))
      .filter((g) => g.members.length),
  };
}

/**
 * The statements of a Kiro spec's requirements.md, for the ids the blocks carry.
 *
 * Kiro writes each requirement as `### Requirement 5: Crash Unlock` with a user story under it,
 * in a file beside design.md. Reading the design alone left every requirement in the review as
 * "no statement written", although the sentences were one file away. A statement the design
 * itself wrote is kept; the file only fills the ones it did not.
 */
export function withSpecRequirements(model: Model, requirementsMd: string): Model {
  const found: Array<{ n: string; text: string }> = [];
  const lines = requirementsMd.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const head = /^#{2,4}\s*Requirement\s+(\d+(?:\.\d+)*)\s*[:.—-]?\s*(.*?)\s*$/i.exec(lines[i]!);
    if (!head) continue;
    let story = '';
    for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
      const m = /^\s*\**User Story:?\**:?\s*(.+?)\s*$/i.exec(lines[j]!);
      if (m) { story = m[1]!.replace(/\*\*/g, ''); break; }
      if (/^#{2,4}\s/.test(lines[j]!)) break;
    }
    const title = head[2]!.replace(/\*\*/g, '');
    const text = [title, story].filter(Boolean).join(': ');
    if (text) found.push({ n: head[1]!, text });
  }
  if (!found.length) return model;

  // The id as the blocks write it: `5` or `R5`.
  const used = new Set(model.elements.flatMap((e) => e.req));
  const prefixed = [...used].some((r) => /^R/i.test(r));
  const idFor = (n: string) => (used.has(n) ? n : used.has(`R${n}`) ? `R${n}` : prefixed ? `R${n}` : n);
  const have = new Map(model.requirements.map((r) => [r.id, r] as const));
  for (const { n, text } of found) {
    const id = idFor(n);
    if (!have.get(id)?.text) have.set(id, { id, text });
  }
  const requirements = [...have.values()].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { ...model, requirements };
}

