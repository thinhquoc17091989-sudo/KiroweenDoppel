/**
 * Where generated code says which design block and requirements it belongs to.
 *
 * Kiro wraps the code it generates for an element in markers (the steering says how):
 *
 *   // @doppel:begin block=booking-service req=R1,R2 design=clinic-system/scheduling
 *   ...
 *     // @doppel:req R2 -- overlapping bookings are rejected
 *   ...
 *   // @doppel:end block=booking-service
 *
 * so any line of code can be traced back to its block, its diagram and the requirements it
 * serves. That is what lets a later step draw sequence and state diagrams from the code and
 * still say which high-level block each step belongs to.
 *
 * The comment syntax is the file's own (`//`, `#`, `--`, `/* *\/`): only the `@doppel:` words are
 * read, so one reader serves every language. Lines are 1-based, as an editor shows them.
 */

export interface ReqTag {
  /** Requirement ids the tagged code implements. */
  req: string[];
  line: number;
  /** What the code does for them, when the tag says. */
  note?: string;
}

export interface MarkedRegion {
  block: string;
  req: string[];
  /** The diagram the block is drawn in, under architecture/ and without `.md`. */
  design?: string;
  start: number;
  end: number;
  tags: ReqTag[];
}

export interface MarkerScan {
  regions: MarkedRegion[];
  /** What is wrong with the markers, one sentence each, with the line. */
  problems: string[];
}

const BEGIN = /@doppel:begin\b(.*)$/;
const END = /@doppel:end\b(.*)$/;
const REQ = /@doppel:req\s+([^\s].*?)\s*$/;

/** `key=value` pairs after a marker; values run to the next space. */
function attrs(rest: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of rest.matchAll(/(\w+)=([^\s*]+)/g)) out[m[1]!] = m[2]!.replace(/[,;]+$/, '');
  return out;
}

const ids = (value: string | undefined): string[] =>
  (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Reads every marked region in one file's text. */
export function scanMarkers(text: string): MarkerScan {
  const regions: MarkedRegion[] = [];
  const problems: string[] = [];
  let open: MarkedRegion | null = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const begin = BEGIN.exec(raw);
    if (begin) {
      const a = attrs(begin[1]!);
      if (open) problems.push(`line ${line}: @doppel:begin for "${a['block'] ?? '?'}" inside the region of "${open.block}" (line ${open.start}); regions do not nest`);
      if (!a['block']) { problems.push(`line ${line}: @doppel:begin without block=`); return; }
      open = { block: a['block'], req: ids(a['req']), ...(a['design'] ? { design: a['design'] } : {}), start: line, end: line, tags: [] };
      return;
    }
    const end = END.exec(raw);
    if (end) {
      const block = attrs(end[1]!)['block'];
      if (!open) { problems.push(`line ${line}: @doppel:end with no region open`); return; }
      if (block && block !== open.block) problems.push(`line ${line}: @doppel:end block=${block} closes the region of "${open.block}" (line ${open.start})`);
      open.end = line;
      regions.push(open);
      open = null;
      return;
    }
    const req = REQ.exec(raw);
    if (req) {
      // "R2 -- what it does", or "R2, R3 — what it does".
      const [head, ...rest] = req[1]!.split(/\s+(?:--|—|-)\s+/);
      const tag: ReqTag = { req: ids(head!.replace(/\s+/g, '')), line, ...(rest.length ? { note: rest.join(' - ') } : {}) };
      if (open) open.tags.push(tag);
      else problems.push(`line ${line}: @doppel:req outside any @doppel:begin region`);
    }
  });
  if (open) {
    const left = open as MarkedRegion;
    problems.push(`line ${left.start}: @doppel:begin for "${left.block}" is never closed with @doppel:end`);
  }
  return { regions, problems };
}

/** The regions of one block in a file, for checking that generated code is marked. */
export const regionsOf = (scan: MarkerScan, block: string): MarkedRegion[] => scan.regions.filter((r) => r.block === block);
