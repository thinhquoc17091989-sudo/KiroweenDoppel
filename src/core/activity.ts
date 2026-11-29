/**
 * Parser and printer for Doppelgeist's activity dialect (`*.activity.md`).
 *
 * Written as a Mermaid `flowchart`, which is the only one of Mermaid's diagram types that
 * can express the shapes these views actually need:
 *
 *  - Every node is declared with a key, so each one has a stable identity that a `%% id:`
 *    comment can pin and a trace row can point at.
 *  - Edges are explicit, so the graph can be any shape: an arbitrary merge, or a branch
 *    that leaves the flow three steps early. Both happen routinely in a real flow.
 *
 * A node's bracket says what it is, which is Mermaid's own convention rather than anything
 * invented here, so these files render as diagrams wherever markdown renders:
 *
 *   flowchart TD
 *     %% id: check-stock
 *     CheckStock[Check stock]
 *     InStock{In stock?}
 *     start((start)) --> CheckStock
 *     CheckStock --> InStock
 *     InStock -->|no| Backorder
 *     InStock -.->|yes| Ship               (dotted: proposed)
 *     Ship --> End((end))
 *
 * `{braces}` make a decision and `[brackets]` an ordinary step. `start` and `end` are
 * pseudostates rather than nodes: they are drawn where they are used, so the flow reads
 * from where it begins to where it finishes without either becoming an element of its own.
 *
 * While/repeat loops, fork/join and partitions are out of this slice; an edge pointing back
 * up the flow is a loop and is drawn, but there is no syntax for a structured one. A line
 * outside this grammar is dropped, same policy as elsewhere.
 */
import { idOf, label, printMeta, readMeta, stripFence, wrapFence, type Pending, type Status } from './mermaid-dsl.ts';

export type ActivityKind = 'action' | 'decision';

export interface ActivityNode {
  id: string;
  kind: ActivityKind;
  name: string;
  alias: string;
  req: string[];
  status: Status;
  /** The line of code this step is (`%% at:`), copied by whoever drew it from the code. */
  at?: string;
}

export interface ActivityEdge {
  from: string; // a node id, or the literal pseudostate below
  to: string;
  label: string;
  proposed: boolean;
}

export interface ActivityDiagram {
  title: string;
  nodes: ActivityNode[];
  edges: ActivityEdge[];
}

/** The flow's single entry and exit, both spelled `[*]`; which one a given `[*]` means is
 *  read off the arrow's direction, exactly as in the state dialect. */
export const START = 'start';
export const END = 'end';

const HEADER = 'flowchart TD';
/** An activity is a flowchart: `[action]`, `{decision}`, `((start))` and `End((end))`. */
/** A declaration anywhere on a line, so an edge that declares its ends still registers them. */
const RE_NODE = /(\w+)\s*(\[|\{|\(\()(.*?)(\]|\}|\)\))/g;
/** Either end may carry its shape, which is how mermaid usually writes a flowchart. */
// Every backslash is doubled: this is a string, not a regex literal, so `\w` written once
// arrives at RegExp as a plain w and the pattern silently matches nothing.
const SHAPE = '(?:\\[[^\\]]*\\]|\\{[^}]*\\}|\\(\\([^)]*\\)\\))?';
/** One end of an edge: a key, with its shape or without. */
const RE_END = new RegExp(`^(\\w+)\\s*${SHAPE}$`);
/** An arrow and its label. A line may chain several, `A --> B -->|no| C`, as Mermaid allows. */
const RE_ARROW = /\s*(-->|-\.->)\s*(?:\|([^|]*)\|\s*)?/g;


/** Mermaid's quoted text, `["Fallback = land"]`: the words, without the quotes that let them hold `=` or `(`. */
const unquote = (t: string) => t.trim().replace(/^"([\s\S]*)"$/, '$1').trim();

export function parse(text: string): ActivityDiagram {
  const { title, lines } = stripFence(text);
  const nodes: ActivityNode[] = [];
  const byKey = new Map<string, ActivityNode>();
  const edges: ActivityEdge[] = [];
  let pending: Pending = {};
  // Ids stacked one after another before any node wait for the node they name, and no id is given
  // out twice (core/state.ts: the same habit drew two states as one).
  const stacked = new Map<string, Pending>();
  const used = new Set<string>();

  /** Pseudostates are not nodes: they are where the flow begins and ends. */
  /** Where the flow begins and ends: `start` and `end`, or a circle that says so (`done((end))`). */
  const pseudoKeys = new Map<string, string>();
  const isPseudo = (key: string) => key.toLowerCase() === START || key.toLowerCase() === END || pseudoKeys.has(key);
  const idFor = (key: string): string => (isPseudo(key) ? pseudoKeys.get(key) ?? key.toLowerCase() : ensure(key).id);

  function ensure(key: string, name?: string, kind?: ActivityKind): ActivityNode {
    const found = byKey.get(key);
    if (found) {
      if (name && found.name === found.alias) found.name = name;
      if (kind) found.kind = kind;
      return found;
    }
    if (stacked.size && pending.id) { stacked.set(pending.id, pending); pending = {}; }
    const meta = (stacked.size ? stacked.get(idOf(key)) : pending) ?? {};
    if (stacked.size) stacked.delete(idOf(key));
    const id = meta.id && !used.has(meta.id) ? meta.id : idOf(key);
    used.add(id);
    const n: ActivityNode = {
      id,
      kind: kind ?? 'action',
      name: name ?? key,
      alias: key,
      req: meta.req ?? [],
      status: meta.status ?? 'approved',
      ...(meta.at ? { at: meta.at } : {}),
    };
    if (!stacked.size) pending = {};
    byKey.set(key, n);
    nodes.push(n);
    return n;
  }

  for (const raw of lines) {
    const line = raw.trim();
    if (/^%%\s*id\s*:/.test(line) && pending.id) { stacked.set(pending.id, pending); pending = {}; }
    if (readMeta(line, pending)) continue;
    // The header only (`flowchart TD`, `graph LR`): a step keyed `graphics[Render]` is a step.
    if (!line || line.startsWith('%%') || /^(flowchart|graph)(\s|$)/.test(line)) continue;

    // Declarations first: an edge line often names both of its ends and their shapes.
    for (const d of line.matchAll(RE_NODE)) {
      const [, key, open, text2] = d;
      const said = (text2 ?? '').trim().toLowerCase();
      if (open === '((' && (said === START || said === END)) pseudoKeys.set(key!, said);
      if (isPseudo(key!)) continue; // ((start)) is where the flow begins, not a node
      ensure(key!, unquote(text2 ?? '') || undefined, open === '{' ? 'decision' : 'action');
    }
    // Every arrow on the line is an edge from the end before it to the end after it.
    const arrows = [...line.matchAll(RE_ARROW)];
    if (!arrows.length) continue;
    const ends = line.split(RE_ARROW).filter((_, i) => i % 3 === 0).map((x) => RE_END.exec(x.trim())?.[1]);
    if (ends.length !== arrows.length + 1 || ends.some((x) => !x)) continue;
    arrows.forEach((a, i) => {
      edges.push({ from: idFor(ends[i]!), to: idFor(ends[i + 1]!), label: unquote(a[2] ?? ''), proposed: a[1] === '-.->' });
    });
  }
  return { title, nodes, edges };
}

/** `end` in lower case is a reserved word to Mermaid's flowchart parser, so a file that
 *  wrote `end((end))` would not render on GitHub at all. Mermaid's own advice is to
 *  capitalise it; the parser here reads either spelling. */
const pseudo = (key: string) => (key === START ? 'start((start))' : key === END ? 'End((end))' : key);

export function print(d: ActivityDiagram): string {
  const out: string[] = [HEADER];
  const keyById = new Map(d.nodes.map((n) => [n.id, n.alias] as const));
  const keyFor = (id: string) => (id === START || id === END ? id : keyById.get(id));

  for (const n of d.nodes) {
    printMeta(n.id, n.req, n.status, out, n.at);
    out.push(n.kind === 'decision' ? `  ${n.alias}{${label(n.name)}}` : `  ${n.alias}[${label(n.name)}]`);
  }
  for (const e of d.edges) {
    const from = keyFor(e.from);
    const to = keyFor(e.to);
    if (!from || !to) continue;
    // A pseudostate is drawn where it is used, so the flow reads start -> ... -> end.
    const a = pseudo(from);
    const b = pseudo(to);
    out.push(`  ${a} ${e.proposed ? '-.->' : '-->'}${e.label ? `|${label(e.label)}|` : ''} ${b}`);
  }
  return wrapFence(d.title, out);
}
