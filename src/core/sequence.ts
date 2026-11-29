/**
 * Parser and printer for Doppelgeist's sequence dialect (`*.seq.md`).
 *
 * Unlike state and activity, sequence diagrams ARE naturally addressable in real
 * A message is already one line, in order, between two named participants. So
 * this dialect stays close to the real syntax — the departure is only that the MESSAGE,
 * not the participant, is the tracked content unit (it carries the `%% id:` / `%% req:` /
 * `%% status:` triplet), because a message is what a change set actually adds or edits;
 * participants are structural, like a static diagram's declared names.
 *
 *   participant "Name" as Alias
 *   Alias -> Other : label           (approved; also --> accepted on read)
 *   Alias ..> Other : label          (proposed)
 *
 * No fragments (alt/opt/loop) and no activation bars in this slice — plain ordered
 * messages only; a line outside this grammar is dropped, same policy as elsewhere.
 */
import { idOf, label, readMeta, stripFence, wrapFence, type Pending, type Status } from './mermaid-dsl.ts';

export interface SeqParticipant {
  id: string;
  name: string;
  alias: string;
}

export interface SeqMessage {
  id: string;
  from: string; // participant id
  to: string;
  label: string;
  req: string[];
  status: Status;
}

/**
 * A block round some of the messages (Mermaid's loop, opt, alt, par, critical, break … end): what
 * repeats, what is optional, which branch runs. `from` and `to` are message indexes, `to` one past
 * the last; `sections` are where an alt's `else` (or a par's `and`) starts, with its condition.
 */
export interface SeqFragment {
  kind: string;
  label: string;
  from: number;
  to: number;
  depth: number;
  sections: Array<{ at: number; label: string }>;
}

export interface SequenceDiagram {
  title: string;
  participants: SeqParticipant[];
  messages: SeqMessage[];
  /** Read for drawing only: the blocks and their conditions (never printed back). */
  fragments?: SeqFragment[];
}

const HEADER = 'sequenceDiagram';
/** `participant Key as Display name` — mermaid puts the key first, unlike the old dialect. */
const RE_PARTICIPANT = /^participant\s+(\w+)(?:\s+as\s+(.*?))?\s*$/;
/**
 * Mermaid gives a dashed arrow of its own, `-->>`, so a proposed message says so in the
 * syntax rather than in a comment. `->>` is the ordinary solid one.
 */
// Every arrow Mermaid draws (solid or dotted; open, filled, cross or async head), with or
// without an activation mark (->>+ / -->>-). Only `->>` and `-->>` were read before, and a
// message written another way vanished from the view.
const RE_MESSAGE = /^(\w+)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))[+-]?\s*(\w+)\s*:\s*(.*?)\s*$/;
const RE_BLOCK = /^(loop|opt|alt|par|critical|break)\b\s*(.*)$/;
const RE_SECTION = /^(else|and|option)\b\s*(.*)$/;

export function parse(text: string): SequenceDiagram {
  const { title, lines } = stripFence(text);
  const participants: SeqParticipant[] = [];
  const byKey = new Map<string, SeqParticipant>();
  const messages: SeqMessage[] = [];
  let pending: Pending = {};
  let seq = 0;
  const fragments: SeqFragment[] = [];
  const open: SeqFragment[] = [];

  const ensure = (key: string, name?: string): SeqParticipant => {
    const found = byKey.get(key);
    if (found) {
      if (name && found.name === found.alias) found.name = name;
      return found;
    }
    const p: SeqParticipant = { id: idOf(key), name: name ?? key, alias: key };
    byKey.set(key, p);
    participants.push(p);
    return p;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (readMeta(line, pending)) continue;
    if (!line || line.startsWith('%%')) continue;

    let m: RegExpExecArray | null;
    if ((m = RE_BLOCK.exec(line))) {
      open.push({ kind: m[1]!, label: (m[2] ?? '').trim(), from: messages.length, to: messages.length, depth: open.length, sections: [] });
      continue;
    }
    if ((m = RE_SECTION.exec(line))) {
      open[open.length - 1]?.sections.push({ at: messages.length, label: (m[2] ?? '').trim() });
      continue;
    }
    if (/^end\b/.test(line)) {
      const f = open.pop();
      if (f) { f.to = messages.length; fragments.push(f); }
      continue;
    }
    if ((m = RE_PARTICIPANT.exec(line))) {
      ensure(m[1]!, (m[2] ?? '').trim() || undefined);
      pending = {};
      continue;
    }
    if ((m = RE_MESSAGE.exec(line))) {
      const [, from, arrow, to, lbl] = m;
      messages.push({
        id: pending.id ?? `msg-${++seq}`,
        from: ensure(from!).id,
        to: ensure(to!).id,
        label: (lbl ?? '').trim(),
        req: pending.req ?? [],
        // A message's status comes from its own marker, so a dashed arrow and a status
        // comment cannot disagree about the same message.
        status: pending.status ?? (arrow === '-->>' ? 'proposed' : 'approved'),
      });
      pending = {};
    }
  }
  for (const f of open.reverse()) { f.to = messages.length; fragments.push(f); }
  return { title, participants, messages, ...(fragments.some((f) => f.to > f.from) ? { fragments: fragments.filter((f) => f.to > f.from) } : {}) };
}

export function print(d: SequenceDiagram): string {
  const out: string[] = [HEADER];
  const keyById = new Map(d.participants.map((p) => [p.id, p.alias] as const));

  for (const p of d.participants) out.push(`  participant ${p.alias} as ${label(p.name)}`);
  for (const msg of d.messages) {
    const from = keyById.get(msg.from);
    const to = keyById.get(msg.to);
    if (!from || !to) continue;
    // A message's id is how a trace row points at it, so it has to survive a round trip.
    // Only an auto-numbered one can be left out, because parsing regenerates it.
    if (!/^msg-\d+$/.test(msg.id)) out.push(`  %% id: ${msg.id}`);
    if (msg.req.length) out.push(`  %% req: ${msg.req.join(' ')}`);
    if (msg.status !== 'approved') out.push(`  %% status: ${msg.status}`);
    out.push(`  ${from} ${msg.status === 'approved' ? '->>' : '-->>'} ${to}: ${label(msg.label)}`);
  }
  return wrapFence(d.title, out);
}
