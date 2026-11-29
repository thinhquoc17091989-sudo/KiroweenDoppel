/**
 * How big one diagram may be, and when a design has to be split.
 *
 * A reviewer approves what they can follow, so a diagram has to stay small enough to follow. The
 * numbers here are not taste: they come from running ten different applications through Kiro and
 * measuring what each came out as. Up to about twelve blocks every one stayed readable (at most
 * five crossings). From fourteen up it depended on how branching the design was — a linear flow
 * stayed clean at fifteen, a branching one had twenty-six crossings at fourteen — and past
 * eighteen it never stayed readable: a twenty-two block diagram had a hundred and six.
 *
 * So the unit of review is a LEVEL. A design too big for one diagram becomes an overview whose
 * blocks are whole subsystems, and one diagram per subsystem, and — only where a subsystem is
 * itself too big — one more per part of it. Three levels at most: past that the scope is too big
 * for one design, and the answer is to split the feature, not to nest further.
 *
 * Pure and free of the UI, because two different readers need the same verdict: the review page
 * shows it to a person, and the check tool gives it to the agent while it is still writing.
 */
import { arrangeAll, nodeHeight, nodeWidth } from './layout.ts';
import type { Model } from './model.ts';

/** Component diagrams only: a behaviour view (state, flow, sequence) shows what its code has, and has no block limit. */
export const LIMITS = {
  /**
   * Blocks a component diagram is best kept to. Up to here a reviewer takes it in at once; past it,
   * up to `blocks`, it can still be approved, but some of its blocks may really be one.
   */
  goodBlocks: 8,
  /** Most blocks an ordinary diagram holds: acceptable, though 8 or fewer is better. */
  blocks: 10,
  /** Most blocks in an overview, where every block is a whole subsystem and so carries more. */
  overviewBlocks: 8,
  /** Most framed subsystems inside one diagram. Past this, each should be its own diagram. */
  subsystems: 4,
  /** Most levels of diagram in one design. */
  levels: 3,
  /** Most crossings the layout may leave. The measure that actually hurts a reader. */
  crossings: 8,
} as const;

export type Verdict = 'split' | 'warn';

export interface Issue {
  code: 'too-many-blocks' | 'too-many-subsystems' | 'tangled' | 'too-deep' | 'missing-detail' | 'no-requirements' | 'mutual-subsystems';
  /** `split` means the diagram should not be approved as it is; `warn` is worth a look. */
  verdict: Verdict;
  message: string;
}

export interface Reading {
  level: number;
  blocks: number;
  links: number;
  subsystems: number;
  crossings: number;
  issues: Issue[];
}

/** Crossings between the lines a reader sees, measured on the layout the page will really draw. */
export function crossingsIn(m: Model): number {
  const layout = arrangeAll(m);
  const H = nodeHeight(m);
  const centre = (id: string) => {
    const p = layout[id];
    const e = m.elements.find((x) => x.id === id);
    return p && e ? { x: p.x + nodeWidth(e.name) / 2, y: p.y + H / 2 } : null;
  };
  const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const lines = m.links
    .filter((l) => l.from !== l.to)
    .map((l) => ({ a: centre(l.from), b: centre(l.to), from: l.from, to: l.to }))
    .filter((l) => l.a && l.b);
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const p = lines[i]!, q = lines[j]!;
      if (p.from === q.from || p.from === q.to || p.to === q.from || p.to === q.to) continue;
      const d1 = side(p.a!.x, p.a!.y, p.b!.x, p.b!.y, q.a!.x, q.a!.y);
      const d2 = side(p.a!.x, p.a!.y, p.b!.x, p.b!.y, q.b!.x, q.b!.y);
      const d3 = side(q.a!.x, q.a!.y, q.b!.x, q.b!.y, p.a!.x, p.a!.y);
      const d4 = side(q.a!.x, q.a!.y, q.b!.x, q.b!.y, p.b!.x, p.b!.y);
      if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) n++;
    }
  }
  return n;
}

/**
 * Whether a diagram is small enough to review, and if not, what to do about it.
 *
 * `known` is the set of diagram paths that exist or are being proposed, so a block that points
 * at a detail diagram nobody has written is caught here rather than discovered by a reviewer
 * clicking it. Leave it out and that one check is skipped.
 */
export function reviewability(all: Model, level: number, known?: ReadonlySet<string>): Reading {
  // Blocks a proposal takes out are on their way off the diagram, not part of what it will be.
  const gone = new Set(all.elements.filter((e) => e.status === 'removed').map((e) => e.id));
  const m = gone.size ? { ...all, elements: all.elements.filter((e) => !gone.has(e.id)), links: all.links.filter((l) => !gone.has(l.from) && !gone.has(l.to)) } : all;
  const blocks = m.elements.length;
  // A diagram whose blocks open into other diagrams is an overview, whatever level it sits at:
  // each block stands for a whole subsystem, so fewer fit.
  const isOverview = m.elements.some((e) => e.detail);
  const cap = isOverview ? LIMITS.overviewBlocks : LIMITS.blocks;
  const subsystems = m.groups.length;
  const crossings = blocks > 3 ? crossingsIn(m) : 0;
  const issues: Issue[] = [];

  if (level > LIMITS.levels) {
    issues.push({
      code: 'too-deep', verdict: 'split',
      message: `This diagram is level ${level}, and a design has at most ${LIMITS.levels} levels. Nesting further is not the answer: split the feature into separate designs.`,
    });
  }
  if (blocks > cap) {
    issues.push({
      code: 'too-many-blocks', verdict: 'split',
      message: `${blocks} blocks; ${isOverview ? 'an overview' : 'a diagram'} holds at most ${cap}. `
        + (level >= LIMITS.levels
          ? 'It is already at the deepest level, so the feature itself is too big for one design.'
          : 'Split it: make each subsystem its own diagram, and keep only the subsystems on this one.'),
    });
  }
  // Between the best size and the most: approvable, and said as a note, not a must. An overview's
  // cap is the best size already.
  if (!isOverview && blocks > LIMITS.goodBlocks && blocks <= cap) {
    issues.push({
      code: 'too-many-blocks', verdict: 'warn',
      message: `${blocks} blocks: fine to approve, but ${LIMITS.goodBlocks} or fewer is easier to follow. Parts that only serve each other could be one block, with all their files in its Code.`,
    });
  }
  if (subsystems > LIMITS.subsystems) {
    issues.push({
      code: 'too-many-subsystems', verdict: 'split',
      message: `${subsystems} subsystems framed on one diagram; more than ${LIMITS.subsystems} cannot be told apart at a glance. Give each its own diagram and show them here as single blocks.`,
    });
  }
  if (crossings > LIMITS.crossings) {
    issues.push({
      code: 'tangled', verdict: blocks > cap || subsystems > LIMITS.subsystems ? 'warn' : 'split',
      message: `${crossings} lines cross; more than ${LIMITS.crossings} is hard to follow. Fewer blocks per diagram, or fewer links between them, fixes it.`,
    });
  }
  issues.push(...mutualSubsystems(m));
  if (known) {
    for (const e of m.elements) {
      if (e.detail && !known.has(e.detail)) {
        issues.push({
          code: 'missing-detail', verdict: 'warn',
          message: `"${e.name}" opens into ${e.detail}, but there is no diagram there. Write it, or remove the link.`,
        });
      }
    }
  }
  if (blocks > 0 && !m.requirements.length && !m.elements.some((e) => e.req.length)) {
    issues.push({
      code: 'no-requirements', verdict: 'warn',
      message: 'No requirements are stated, so nothing says what each block is for. List them (R1, R2, …) and tag each block.',
    });
  }
  return { level, blocks, links: m.links.length, subsystems, crossings, issues };
}

/**
 * Subsystems that call each other both ways.
 *
 * A subsystem is drawn as one box with its blocks inside. Two boxes that each send to the
 * other cannot both come first, so one line always runs back against the flow, round the
 * boxes in between. On meeting-room-booking Doppelgeist's engine crossed 12 lines doing it, ELK sent
 * two round the outside and Graphviz one back up the side. It is a property of the design,
 * not of the layout, so it is reported where the design can change.
 */
export function mutualSubsystems(m: Model): Issue[] {
  const groupOf = new Map<string, string>();
  for (const g of m.groups) for (const id of g.members) groupOf.set(id, g.id);
  const nameOf = (id: string) => m.elements.find((e) => e.id === id)?.name ?? id;
  const across = new Map<string, Model['links']>();
  for (const l of m.links) {
    const a = groupOf.get(l.from), b = groupOf.get(l.to);
    if (!a || !b || a === b) continue;
    const k = `${a}>${b}`;
    across.set(k, [...(across.get(k) ?? []), l]);
  }
  const out: Issue[] = [];
  const said = new Set<string>();
  for (const [k, there] of across) {
    const [a, b] = k.split('>') as [string, string];
    const back = across.get(`${b}>${a}`);
    if (!back || said.has(`${b}>${a}`)) continue;
    said.add(k);
    const ga = m.groups.find((g) => g.id === a)!, gb = m.groups.find((g) => g.id === b)!;
    const eg = (l: Model['links'][number]) => `${nameOf(l.from)} → ${nameOf(l.to)}${l.label ? ` (${l.label})` : ''}`;
    // What both directions arrive at, if it is one store or queue, is the usual fix: on its own
    // it belongs to neither subsystem, and moving it out breaks the cycle.
    // The store or queue the two exchange most through is the one to move.
    const into = new Map<string, number>();
    for (const l of [...there, ...back]) {
      const e = m.elements.find((x) => x.id === l.to);
      if (e && (e.kind === 'store' || e.kind === 'queue')) into.set(e.id, (into.get(e.id) ?? 0) + 1);
    }
    const best = [...into].sort((p, q) => q[1] - p[1])[0]?.[0];
    // Said only when it is true: every link one way goes to or from that block, so with it
    // outside both subsystems they depend on each other one way only.
    const through = (ls: Model['links']) => !!best && ls.every((l) => l.to === best || l.from === best);
    const hint = best && (through(there) || through(back)) ? ` Moving "${nameOf(best)}" out of its subsystem would break the cycle.` : '';
    out.push({
      code: 'mutual-subsystems', verdict: 'warn',
      message: `"${ga.name}" and "${gb.name}" depend on each other both ways: ${eg(there[0]!)}, and ${eg(back[0]!)}. `
        + 'Drawn as two boxes, one direction always runs back against the flow, round everything in between. '
        + `Give each subsystem its own diagram and show them here as single blocks, or move what both use into a subsystem of its own.${hint}`,
    });
  }
  return out;
}

/** True when any issue says the diagram should not be approved as it stands. */
export const needsSplit = (r: Reading): boolean => r.issues.some((i) => i.verdict === 'split');
