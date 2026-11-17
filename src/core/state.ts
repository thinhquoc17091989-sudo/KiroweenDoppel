/**
 * Parser and printer for Doppel's state-machine dialect (`*.state.md`).
 *
 * A deliberate simplification of real Mermaid state diagrams, matching the static
 * dialect's own "block dialect only" cut (see design.md): one flat machine, no composite
 * states, no concurrent regions, no choice/fork/history pseudostates — only `[*]` as the
 * machine's single start and end. States carry the same `%% id:` / `%% req:` / `%% status:`
 * triplet as static elements; transitions are secondary, like static Links, carrying only
 * `proposed` (dashed `..>`) vs not (solid `-->`) — never their own id or modified status.
 *
 *   state "Name" as Alias
 *   [*] --> Alias : label        (also Alias --> [*], Alias --> Alias2 : label)
 *
 * Composite states, concurrency and the full pseudostate set are tracked as follow-up
 * work (see tasks.md); a line using them is simply dropped, the same policy the static
 * dialect uses for anything outside its own subset.
 */
import { idOf, label, printMeta, readMeta, stripFence, wrapFence, type Pending, type Status } from './mermaid-dsl.ts';

export interface StateNode {
  id: string;
  name: string;
  alias: string;
  req: string[];
  status: Status;
}

export interface StateTransition {
  /** A state id, or START — never END. `[*]` on the left of an arrow always means the
   *  machine's initial pseudostate in this grammar (no reversed arrows are supported). */
  from: string;
  /** A state id, or END — never START, for the same reason. */
  to: string;
  label: string;
  proposed: boolean;
}

export interface StateDiagram {
  title: string;
  states: StateNode[];
  transitions: StateTransition[];
}

/** The machine's single entry and exit, both spelled `[*]` in Mermaid; which one a given
 *  `[*]` means is read off the arrow's direction (a prior in-house editor's rule, reused as an idea only). */
export const START = 'start';
export const END = 'end';

const HEADER = 'stateDiagram-v2';
/** `state "Long name" as Key`, which is mermaid's own way to give a state a display name. */
const RE_STATE = /^state\s+"([^"]*)"\s+as\s+(\w+)\s*$/;
/** A bare state, named by its key alone. */
const RE_BARE = /^(\w+)\s*$/;
/**
 * Mermaid state diagrams have one arrow and no dashed form, so a proposed transition is
 * marked by a `%% proposed` comment on the line before it. These views are generated from
 * code and are therefore approved in practice; the field exists so the shape matches the
 * other dialects, not because it is common.
 */
const RE_TRANS = /^(\[\*\]|\w+)\s*-->\s*(\[\*\]|\w+)\s*(?::\s*(.*?))?\s*$/;

export function parse(text: string): StateDiagram {
  const { title, lines } = stripFence(text);
  const states: StateNode[] = [];
  const byKey = new Map<string, StateNode>();
  const transitions: StateTransition[] = [];
  let pending: Pending = {};
  let proposedNext = false;

  const ensure = (key: string, name?: string): StateNode => {
    const found = byKey.get(key);
    if (found) {
      if (name && found.name === found.alias) found.name = name;
      return found;
    }
    const s: StateNode = {
      id: pending.id ?? idOf(key),
      name: name ?? key,
      alias: key,
      req: pending.req ?? [],
      status: pending.status ?? 'approved',
    };
    pending = {};
    byKey.set(key, s);
    states.push(s);
    return s;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (/^%%\s*proposed\s*$/.test(line)) { proposedNext = true; continue; }
    if (readMeta(line, pending)) continue;
    if (!line || line.startsWith('%%')) continue;

    let m: RegExpExecArray | null;
    if ((m = RE_STATE.exec(line))) { ensure(m[2]!, m[1]!); continue; }
    if ((m = RE_TRANS.exec(line))) {
      const [, from, to, lbl] = m;
      const fromId = from === '[*]' ? START : ensure(from!).id;
      const toId = to === '[*]' ? END : ensure(to!).id;
      transitions.push({ from: fromId, to: toId, label: (lbl ?? '').trim(), proposed: proposedNext });
      proposedNext = false;
      continue;
    }
    if ((m = RE_BARE.exec(line))) ensure(m[1]!);
  }

  // A transition into [*] means the machine ends there; one out of it means it starts.
  return { title, states, transitions };
}

export function print(d: StateDiagram): string {
  const out: string[] = [HEADER];
  const keyById = new Map(d.states.map((s) => [s.id, s.alias] as const));

  for (const s of d.states) {
    printMeta(s.id, s.req, s.status, out);
    out.push(`  state "${label(s.name)}" as ${s.alias}`);
  }
  for (const t of d.transitions) {
    const from = t.from === START ? '[*]' : keyById.get(t.from);
    const to = t.to === END ? '[*]' : keyById.get(t.to);
    if (!from || !to) continue;
    if (t.proposed) out.push('  %% proposed');
    out.push(`  ${from} --> ${to}${t.label ? `: ${label(t.label)}` : ''}`);
  }
  return wrapFence(d.title, out);
}
