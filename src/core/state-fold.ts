/**
 * The exits a state machine shares, folded into one frame (UML's composite state).
 *
 * A state machine mapped from code sends the same transition out of nearly every state: "critical
 * fault" into Fault from five states, "shutdown request" into Shutdown from five (the EV battery
 * manager: 18 transitions, only 5 of them its main path). Drawn one line each, any layout turns
 * that into a knot. Here the states those exits leave are framed together, and each shared exit is
 * drawn once, from the frame: what an engineer would draw by hand. The file is not changed.
 *
 * The frame is the states every shared exit leaves (the intersection of their sources), when that
 * is three or more; otherwise the sources of the one exit shared most. An exit is shared when it
 * leaves three or more states for the same target.
 */

export interface FoldTransition { from: string; to: string; label: string }

export interface FoldedExit {
  to: string;
  /** What the frame's one line says: the words the folded labels share, "…" when they differ. */
  label: string;
  /** The transitions it stands for, by index, so their own labels and status stay reachable. */
  transitions: number[];
}

export interface StateFold {
  /** The framed states. */
  members: string[];
  exits: FoldedExit[];
  /** Every transition drawn by an exit instead of by a line of its own. */
  folded: Set<number>;
}

/** Fewest states an exit must leave, and a frame must hold, to be worth folding. */
const SHARED = 3;

export function foldExits(states: readonly string[], transitions: readonly FoldTransition[]): StateFold | null {
  const real = new Set(states);
  const sources = new Map<string, Set<string>>();
  transitions.forEach((t) => {
    if (!real.has(t.from) || !real.has(t.to) || t.from === t.to) return;
    if (!sources.has(t.to)) sources.set(t.to, new Set());
    sources.get(t.to)!.add(t.from);
  });
  const shared = [...sources].filter(([, s]) => s.size >= SHARED).sort((a, b) => b[1].size - a[1].size);
  if (!shared.length) return null;

  // The states every shared exit leaves; failing three of those, the sources of the biggest one.
  let members = new Set(shared[0]![1]);
  for (const [, s] of shared.slice(1)) members = new Set([...members].filter((x) => s.has(x)));
  for (const [to] of shared) members.delete(to);
  if (members.size < SHARED) members = new Set([...shared[0]![1]].filter((x) => x !== shared[0]![0]));
  if (members.size < SHARED) return null;

  const exits: FoldedExit[] = [];
  const folded = new Set<number>();
  for (const [to, s] of shared) {
    if (members.has(to) || ![...members].every((m) => s.has(m))) continue;
    const ids = transitions.flatMap((t, i) => (t.to === to && members.has(t.from) ? [i] : []));
    for (const i of ids) folded.add(i);
    exits.push({ to, label: sharedWords(ids.map((i) => transitions[i]!.label)), transitions: ids });
  }
  if (!exits.length) return null;
  return { members: [...members], exits, folded };
}

/** The words every label starts with ("critical fault"), with "…" when some say more. */
export function sharedWords(labels: readonly string[]): string {
  const words = labels.map((l) => l.trim().split(/\s+/).filter(Boolean));
  if (!words.length || !words[0]!.length) return '';
  let n = 0;
  while (words.every((w) => w[n] !== undefined && w[n]!.toLowerCase() === words[0]![n]!.toLowerCase())) n++;
  const all = words.every((w) => w.length === n);
  if (all) return words[0]!.join(' ');
  return n ? `${words[0]!.slice(0, n).join(' ').replace(/[,;:]$/, '')} …` : `${labels[0]} …`;
}
