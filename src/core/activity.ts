/**
 * Parser and printer for Doppel's activity dialect (`*.activity.puml`).
 *
 * Written in PlantUML's STATE syntax, not its activity syntax, and that is the whole point
 * of this file:
 *
 *  - Real PlantUML activity syntax chains steps implicitly (`:Step one;` then `:Step two;`
 *    connects them without naming either), so there is nowhere to hang a stable `' id:` —
 *    and it is structured, so it cannot express an arbitrary merge or a branch that leaves
 *    the flow three steps early. Both are things these diagrams routinely need.
 *  - State syntax declares every node with an alias and connects them with explicit edges,
 *    which gives each one an addressable identity AND lets the graph be any shape.
 *
 * An earlier cut of this dialect invented its own `action` / `decision` keywords and
 * `start` / `end` tokens for exactly those reasons. They worked, and they were documented
 * as a deliberate trade — but the cost turned out to be real: the files were valid in
 * Doppel and in nothing else, so pasting one into any other PlantUML tool got a syntax
 * error instead of a diagram. An architecture file that lives in git and cannot be read by
 * the ecosystem's own renderer is not worth the keywords. Every other dialect here (state,
 * sequence, static) already renders in stock PlantUML; this one now does too.
 *
 *   state "Check moisture" as CheckMoisture
 *   state "Rain forecast?" as RainDecision <<decision>>
 *   [*] --> CheckMoisture
 *   CheckMoisture --> RainDecision
 *   RainDecision --> SkipWatering : yes
 *   RainDecision ..> RunPump : no          (proposed)
 *   RunPump --> [*]
 *
 * `<<decision>>` is what separates a branch from a step. PlantUML ignores a stereotype it
 * does not know, so a decision renders as a plain labelled box there while Doppel draws it
 * as a diamond — the question text survives everywhere, which matters far more than the
 * shape does. (`<<choice>>` would give a real diamond in PlantUML, but its shape carries no
 * label, so "Rain forecast?" would simply vanish outside Doppel.)
 *
 * `[*]` is positional, exactly as in the state dialect: on the left of an arrow it is where
 * the flow starts, on the right it is where it ends. A transition between two `[*]` tokens
 * is ambiguous and is dropped on parse, the same choice state.ts makes.
 *
 * While/repeat loops, fork/join and partitions are out of this slice; an edge pointing back
 * up the flow is a loop and is drawn, but there is no syntax for a structured one. A line
 * outside this grammar is dropped, same policy as elsewhere.
 */
import { aliasOf, idOf, printMeta, quote, readMeta, stripEnvelope, type Pending, type Status } from './dsl.ts';

export type ActivityKind = 'action' | 'decision';

export interface ActivityNode {
  id: string;
  kind: ActivityKind;
  name: string;
  alias: string;
  req: string[];
  status: Status;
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

/** `<<decision>>` marks a branch. Any other stereotype, or none, is a plain step — a file
 *  that picked up a stereotype from somewhere else should still read as a diagram. */
const RE_NODE = /^state\s+(?:"([^"]*)"|(\S+))(?:\s+as\s+(\w+))?(?:\s+<<\s*(\w+)\s*>>)?\s*$/;
/**
 * How a proposed edge is spelled. `..>` reads naturally and is what the static (component)
 * dialect uses — but it is a COMPONENT-diagram arrow, and stock PlantUML rejects it outright
 * in a state, activity or sequence diagram. Every file in those dialects therefore failed to
 * render anywhere but in Doppel, which is the same interoperability bug the `action` /
 * `decision` keywords had. `-[dashed]->` is PlantUML's own way to say the same thing and
 * draws the dashed line a proposal is supposed to have. `..>` is still READ, so a file
 * written before this change still opens.
 */
const PROPOSED_ARROW = '-[dashed]->';
const RE_EDGE = /^(\[\*\]|\w+)\s+(-\[dashed\]->|-->|->|\.\.>)\s+(\[\*\]|\w+)\s*(?::\s*(.*?))?\s*$/;
const isProposed = (arrow: string) => arrow === '-[dashed]->' || arrow === '..>';

export function parse(text: string): ActivityDiagram {
  const { title, lines } = stripEnvelope(text);
  const nodes: ActivityNode[] = [];
  const byAlias = new Map<string, ActivityNode>();
  const rawEdges: Array<{ from: string; to: string; label: string; proposed: boolean }> = [];
  let pending: Pending = {};

  for (const line of lines) {
    if (readMeta(line, pending)) continue;
    let m: RegExpExecArray | null;
    if ((m = RE_NODE.exec(line))) {
      const name = m[1] ?? m[2] ?? '';
      const alias = m[3] ?? aliasOf(name, 'N');
      const kind: ActivityKind = m[4] === 'decision' ? 'decision' : 'action';
      const n: ActivityNode = {
        id: pending.id ?? idOf(alias),
        kind, name, alias,
        req: pending.req ?? [],
        status: pending.status ?? 'approved',
      };
      nodes.push(n);
      byAlias.set(alias, n);
      pending = {};
      continue;
    }
    if ((m = RE_EDGE.exec(line))) {
      rawEdges.push({ from: m[1]!, to: m[3]!, label: m[4] ?? '', proposed: isProposed(m[2]!) });
      continue;
    }
    // unrecognized line (while/repeat, fork/join, partition, …): dropped by design.
  }

  // `[*]` is read by position: the source of an arrow is the start, the target is the end.
  // An edge from one `[*]` straight to another says nothing at all and is dropped.
  const edges: ActivityEdge[] = [];
  for (const e of rawEdges) {
    if (e.from === '[*]' && e.to === '[*]') continue;
    const from = e.from === '[*]' ? START : byAlias.get(e.from)?.id;
    const to = e.to === '[*]' ? END : byAlias.get(e.to)?.id;
    if (from && to) edges.push({ from, to, label: e.label, proposed: e.proposed });
  }
  return { title, nodes, edges };
}

export function print(d: ActivityDiagram): string {
  const out: string[] = [d.title ? `@startuml ${d.title}` : '@startuml'];
  const aliasById = new Map(d.nodes.map((n) => [n.id, n.alias] as const));

  for (const n of d.nodes) {
    out.push('');
    printMeta(n.id, n.req, n.status, out);
    out.push(`state ${quote(n.name)} as ${n.alias}${n.kind === 'decision' ? ' <<decision>>' : ''}`);
  }

  if (d.edges.length) out.push('');
  for (const e of d.edges) {
    const from = e.from === START ? '[*]' : aliasById.get(e.from);
    const to = e.to === END ? '[*]' : aliasById.get(e.to);
    if (!from || !to) continue;
    out.push(`${from} ${e.proposed ? PROPOSED_ARROW : '-->'} ${to}${e.label ? ` : ${e.label}` : ''}`);
  }
  out.push('@enduml');
  return out.join('\n') + '\n';
}
