/**
 * A proposals file that holds more than one diagram.
 *
 * A design too big for one readable diagram is drawn as several: an overview whose blocks are
 * whole subsystems, then a diagram for each subsystem, and for any part of those that is still
 * too complex, one more. Each of those is its own diagram with its own place to land, so a
 * proposal for it has to be able to say which — and one file has to be able to carry all of them,
 * because Kiro writes one proposal, not eight.
 *
 * Each diagram is introduced by its own `#` heading, and the heading is where it is saved:
 *
 *   # ride-hailing                    the overview            architecture/ride-hailing.md
 *   # ride-hailing/matching           a subsystem             architecture/ride-hailing/matching.md
 *   # ride-hailing/matching/surge     a part of that          architecture/ride-hailing/matching/surge.md
 *
 * A file with a single heading is exactly what it always was, so nothing written before this
 * stops working.
 */

export interface ProposalDoc {
  /** The heading text: where this diagram lands. */
  title: string;
  /** The whole section, heading included, as it should be written back. */
  text: string;
}

/** Splits on `#` headings, ignoring any that sit inside a code fence. */
/**
 * A diagram's section that also holds the platform (its `| Box | Kind |` table, under a drawing of
 * its own) split in two: the diagram, then the platform under a `# platform` heading of its own.
 * Found on the BMS: Kiro put the platform under the `# ev-bms` diagram, the section read as the
 * platform, and approving it wrote the component diagram's text to platform.md while ev-bms.md
 * stayed as it was. Anything else is returned as it is.
 */
export function separatePlatform(text: string): string {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out: string[] = [];
  let section: string[] = [];
  let inFence = false;
  const flush = () => {
    const box = section.findIndex((l) => /^\|\s*Box\s*\|\s*Kind\s*\|/i.test(l));
    const element = section.findIndex((l) => /^\|\s*Element\s*\|/i.test(l));
    const heading = /^#\s+(.+?)\s*$/.exec(section[0] ?? '')?.[1];
    // The drawing the platform table belongs to: the last diagram fence above it, after the component table.
    let fence = -1;
    for (let i = box - 1; i > element && i >= 0; i--) if (/^\s*```mermaid/.test(section[i]!)) { fence = i; break; }
    if (heading && !/^platform$/i.test(heading) && box > 0 && element > 0 && fence > element) {
      const diagram = section.slice(0, fence);
      while (diagram.length && !diagram[diagram.length - 1]!.trim()) diagram.pop();
      out.push(...diagram, '', '# platform', '', ...section.slice(fence));
    } else out.push(...section);
    section = [];
  };
  for (const line of lines) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (!inFence && /^#\s+/.test(line) && section.length) flush();
    section.push(line);
  }
  flush();
  return out.join('\n');
}

/**
 * A fence closed at the end of a line (`Catalog -->|blocked seats| Holds```), as Kiro once wrote
 * one, put on a line of its own. A fence counts only at the start of a line, so the diagram never
 * closed: every heading after it read as code, the diagram and the platform became one document,
 * and that one was taken for the platform (the ticket-holds map approved a platform and nothing else).
 */
export const fencesOnTheirOwnLines = (text: string): string => text.replace(/^(?!\s*```)(.*\S)```[ \t]*$/gm, '$1\n```');

export function splitProposals(text: string): ProposalDoc[] {
  // A byte-order mark (Windows tools write one) hid the first `# ` heading, and with it the
  // first diagram: an overview Kiro rewrote was dropped and the old one stayed approved.
  text = separatePlatform(fencesOnTheirOwnLines(text.replace(/^\uFEFF/, '')));
  const docs: ProposalDoc[] = [];
  let current: { title: string; lines: string[] } | null = null;
  let inFence = false;

  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const h1 = !inFence ? /^#\s+(.+?)\s*$/.exec(line) : null;
    if (h1) {
      if (current) docs.push({ title: current.title, text: current.lines.join('\n') });
      current = { title: h1[1]!, lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
    // anything before the first heading is preamble, and belongs to no diagram
  }
  if (current) docs.push({ title: current.title, text: current.lines.join('\n') });

  // A heading with no diagram under it is a note, not a proposal: the scratchpad's own
  // "Nothing proposed" is one, and must not turn into an empty diagram to review.
  return docs.filter((d) => /```mermaid/.test(d.text));
}

/**
 * The file as it should read once one diagram has been approved: the others are untouched and
 * keep waiting. Null when that was the last one, so the caller can put the scratchpad back.
 */
export function withoutProposal(text: string, title: string): string | null {
  const rest = splitProposals(text).filter((d) => d.title !== title);
  if (!rest.length) return null;
  return `${rest.map((d) => d.text.replace(/\s+$/, '')).join('\n\n')}\n`;
}
