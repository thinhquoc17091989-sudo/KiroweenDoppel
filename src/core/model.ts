/** Doppelgeist architecture model. One file = one diagram = one Model. */

/**
 * What a block IS, which is most of what an architecture view has to communicate.
 *
 * Two kinds were not enough: with only component and interface, a database, a screen and a
 * third-party API all drew as the same rectangle, and a reviewer could not tell what ran,
 * what persisted and what was outside their control without reading every label.
 *
 * Each maps to a real Mermaid shape, so an approved file still renders in any Mermaid
 * tool rather than only in Doppelgeist.
 */
export type ElementKind = 'component' | 'interface' | 'ui' | 'store' | 'external' | 'queue';
/** 'modified': an already-approved element whose block changed and awaits re-approval.
 *  It ships as current content (approvedOnly keeps it), and a link naming only modified
 *  and approved ends stays solid (refreshLinkStatus dashes a link only when one of its
 *  ends is 'proposed' — brand new, not yet in the architecture at all). The UI still
 *  shows it as a pending decision, distinct from 'approved', via its own color. */
export type Status = 'proposed' | 'approved' | 'modified' | 'removed';
/* 'removed': an approved element a proposal takes out of this diagram, deleted or moved into
 * another one (a subsystem's own diagram, when a diagram is split). It is a decision like the
 * others: drawn faded until approved, then dropped; kept, as it was, if the proposal is not. */
export type NoteSide = 'right' | 'left' | 'top' | 'bottom';

export interface Element {
  /** Stable identity. Rename keeps it, so trace links survive. */
  id: string;
  kind: ElementKind;
  /** Display name, may contain spaces. */
  name: string;
  /** The mermaid node key used in edge lines. Word characters only. */
  alias: string;
  /** Requirement ids this element satisfies, e.g. ["R1", "R2"]. */
  req: string[];
  /** Free-text description, from a `' desc:` comment. Empty string when there is none —
   *  never undefined, so a diagram's note count stays a plain .filter(e => e.desc). */
  desc: string;
  status: Status;
  /**
   * The diagram that opens this block up, as a path under architecture/ with no extension:
   * `ride-hailing/matching`. A block that is a whole subsystem is drawn small on the overview
   * and in full in its own diagram, and this is how a reviewer gets from one to the other.
   * Absent for an ordinary block, which is nearly all of them.
   */
  detail?: string;
  /**
   * Who uses this block when nearly every other block does (`%% shared: every application
   * service`): its links are left out on purpose, and it is drawn with the other shared blocks
   * rather than looking forgotten (core/shared-blocks.ts).
   */
  shared?: string;
  /**
   * The label over the block when it is not its kind's: the platform view draws its boxes as
   * blocks, and a runtime box reads «runtime», not «component». Never written to a file.
   */
  tag?: string;
  /**
   * What sort of its kind the block is, in its field's words: a `SOME/IP event` is a queue, an
   * `RTOS task` a component (core/packs.ts). Written as a `%% type:` line above the node, which
   * Mermaid ignores, so the file still renders anywhere. Absent for a block that is just its kind.
   */
  subtype?: string;
  /**
   * A suggestion drawn on the canvas but not part of the diagram (src/ui/ghost.ts): a free hint,
   * or a block Kiro just proposed that the reviewer has not looked at yet. Never written to a file.
   */
  ghost?: { src: 'hint' | 'kiro'; focus: boolean };
  /**
   * Where the block lives in the code, as path patterns (`src/orders/**`, `app/billing.py`):
   * the map of a project that existed before its architecture was drawn. Its files are traced
   * by these, without a marker in any of them; code Doppelgeist generates is traced by its markers.
   */
  code?: string[];
}

export interface Link {
  /** Element ids, not aliases. */
  from: string;
  to: string;
  label: string;
  /** Drawn as a dotted arrow, `-.->`. A solid `-->` when false. */
  proposed: boolean;
}

export interface Note {
  /** Element id the note is attached to. */
  target: string;
  side: NoteSide;
  lines: string[];
}

/**
 * A named set of elements that belong together: a subsystem.
 *
 * Written as a mermaid `subgraph`, so the grouping is part of the architecture rather than
 * something a tool guesses afterwards, and a file with groups still renders as a grouped
 * diagram anywhere mermaid renders. Membership is by element id, and an element belongs to
 * at most one group.
 */
export interface Group {
  id: string;
  name: string;
  members: string[];
}

/**
 * What a requirement id actually says.
 *
 * Elements have always carried requirement ids, which is enough to trace with and not enough
 * to review with: `R2` tells a reader nothing about whether the thing in front of them
 * satisfies it. The sentences were written — in the proposal, in a spec's requirements.md —
 * and then thrown away on approve, so the approved architecture could say what it was FOR
 * only in a code nobody holds in their head.
 *
 * A requirement with no element is kept like any other: that is the gap worth seeing.
 */
export interface Requirement {
  /** As written: `R1`, `R2.3`. The same string elements carry in their `req` list. */
  id: string;
  text: string;
}

export interface Model {
  title: string;
  elements: Element[];
  links: Link[];
  notes: Note[];
  /** Empty when the design never grouped anything, which is the ordinary case. */
  groups: Group[];
  /** Empty when nobody wrote the requirements down, which is common and is not an error. */
  requirements: Requirement[];
  /**
   * What the diagram is for, in the designer's words, written before drawing (Ghost mode's start
   * screen). Kept in the file as `%% brief:` lines, which Mermaid ignores and Kiro reads.
   */
  brief?: string;
}

export const emptyModel = (): Model => ({ title: '', elements: [], links: [], notes: [], groups: [], requirements: [] });

export function findElement(m: Model, id: string): Element | undefined {
  return m.elements.find((e) => e.id === id);
}
