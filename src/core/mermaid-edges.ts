/**
 * Reading the links out of one line of a mermaid flowchart.
 *
 * Mermaid lets a single line say a great deal, and agents use all of it:
 *
 *   A --> B --> C                  a chain: two links
 *   A & B --> C & D                a fan: four links
 *   A -->|label| B                 a labelled link
 *   A -- label --> B               the same, written the other way
 *   A[Name] --> B[[Other]]         both ends declared inline
 *
 * The reader this replaces understood exactly one arrow per line. A chain therefore matched
 * nothing and was dropped without a word, so a proposal that drew fifteen connected blocks
 * arrived with four of its fourteen links and no sign that anything was missing. That was found
 * in a real Kiro proposal, not guessed at: chained arrows are the natural way to write a
 * sequence, and Kiro writes them.
 *
 * Nothing here knows about elements or models. It only turns a line into links, so the same
 * reader serves the architecture parser and the spec-design importer.
 */

/** One end of a link: its key, and the text it was written as, which may declare its shape. */
export interface NodeToken {
  key: string;
  /** The key plus any shape and label, exactly as written: `Store[(Link store)]`. */
  text: string;
}

export interface ChainEdge {
  from: NodeToken;
  to: NodeToken;
  label: string;
  /** `-.->` is how a proposed link is drawn. */
  dashed: boolean;
}

// Longest opener first, or `[[x]]` would be read as `[x]` followed by a stray `]`, which is how
// an external system written inline used to make its whole line unreadable.
const SHAPE = String.raw`(?:\[\[.*?\]\]|\[\(.*?\)\]|\[\/.*?\/\]|\(\[.*?\]\)|\(\(.*?\)\)|\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|>[^\]]*\])`;
const NODE = new RegExp(String.raw`([A-Za-z0-9_]+)\s*(${SHAPE})?`, 'y');
const ARROW = /\s*(?:(-->|-\.->|==>)|--\s+([^<>|]*?)\s+-->|-\.\s+([^<>|]*?)\s+\.->)\s*(?:\|([^|]*)\|\s*)?/y;

/**
 * The links on one line, or null when the line is not a link at all (a declaration, a comment,
 * a keyword). Null is "not mine", never "error": the caller carries on to the next reader.
 */
export function readEdgeChain(rawLine: string): ChainEdge[] | null {
  const line = rawLine.trim().replace(/;$/, '');
  let at = 0;

  /** One node, or several joined with `&`. */
  const group = (): NodeToken[] | null => {
    const found: NodeToken[] = [];
    for (;;) {
      NODE.lastIndex = at;
      const m = NODE.exec(line);
      if (!m) return found.length ? found : null;
      found.push({ key: m[1]!, text: m[0].trim() });
      at = NODE.lastIndex;
      const amp = /\s*&\s*/y;
      amp.lastIndex = at;
      if (amp.exec(line)) { at = amp.lastIndex; continue; }
      return found;
    }
  };

  let before = group();
  if (!before) return null;

  const edges: ChainEdge[] = [];
  while (at < line.length) {
    ARROW.lastIndex = at;
    const a = ARROW.exec(line);
    if (!a) break; // something after the last node that is not an arrow: stop, keep what we have
    at = ARROW.lastIndex;
    const after = group();
    if (!after) break;
    const dashed = a[1] === '-.->' || a[3] !== undefined;
    const label = (a[4] ?? a[2] ?? a[3] ?? '').trim().replace(/^"|"$/g, '');
    for (const from of before) for (const to of after) edges.push({ from, to, label, dashed });
    before = after;
  }
  return edges.length ? edges : null;
}
