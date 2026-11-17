/** Doppel architecture model. One file = one diagram = one Model. */

/**
 * What a block IS, which is most of what an architecture view has to communicate.
 *
 * Two kinds were not enough: with only component and interface, a database, a screen and a
 * third-party API all drew as the same rectangle, and a reviewer could not tell what ran,
 * what persisted and what was outside their control without reading every label.
 *
 * Each maps to a real Mermaid shape, so an approved file still renders in any Mermaid
 * tool rather than only in Doppel.
 */
export type ElementKind = 'component' | 'interface' | 'ui' | 'store' | 'external' | 'queue';
/** 'modified': an already-approved element whose block changed and awaits re-approval.
 *  It ships as current content (approvedOnly keeps it), and a link naming only modified
 *  and approved ends stays solid (refreshLinkStatus dashes a link only when one of its
 *  ends is 'proposed' — brand new, not yet in the architecture at all). The UI still
 *  shows it as a pending decision, distinct from 'approved', via its own color. */
export type Status = 'proposed' | 'approved' | 'modified';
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

export interface Model {
  title: string;
  elements: Element[];
  links: Link[];
  notes: Note[];
  /** Empty when the design never grouped anything, which is the ordinary case. */
  groups: Group[];
}

export const emptyModel = (): Model => ({ title: '', elements: [], links: [], notes: [], groups: [] });

export function findElement(m: Model, id: string): Element | undefined {
  return m.elements.find((e) => e.id === id);
}
