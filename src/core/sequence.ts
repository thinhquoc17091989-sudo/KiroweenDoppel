/**
 * Parser and printer for Doppel's sequence dialect (`*.seq.md`).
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

export interface SequenceDiagram {
  title: string;
  participants: SeqParticipant[];
  messages: SeqMessage[];
}

const HEADER = 'sequenceDiagram';
/** `participant Key as Display name` — mermaid puts the key first, unlike the old dialect. */
const RE_PARTICIPANT = /^participant\s+(\w+)(?:\s+as\s+(.*?))?\s*$/;
/**
 * Mermaid gives a dashed arrow of its own, `-->>`, so a proposed message says so in the
 * syntax rather than in a comment. `->>` is the ordinary solid one.
 */
const RE_MESSAGE = /^(\w+)\s*(->>|-->>)\s*(\w+)\s*:\s*(.*?)\s*$/;

export function parse(text: string): SequenceDiagram {
  const { title, lines } = stripFence(text);
  const participants: SeqParticipant[] = [];
  const byKey = new Map<string, SeqParticipant>();
  const messages: SeqMessage[] = [];
  let pending: Pending = {};
  let seq = 0;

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
  return { title, participants, messages };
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
