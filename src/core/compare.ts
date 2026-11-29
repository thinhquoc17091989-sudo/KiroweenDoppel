/**
 * Two moments of a design compared: the version of every diagram in effect at each, then what
 * changed between them, said the way a reviewer checks a change: which requirements read
 * differently (word by word), which blocks serve each before and after, and what each diagram
 * changed. The Compare view (src/main.ts) draws it; this file only works it out.
 */
import type { Element, Model } from './model.ts';
import { describeChange, type VersionChange } from './changes.ts';

export interface Recorded {
  at: string; text: string; why?: string; request?: string;
  /** Who approved it, and when, and the commit the code was at then (dev/history.mjs, markApproved). */ approved?: { by?: string; at: string; head?: string };
  /** The commit the code was at when it was recorded, where there is git. */ head?: string;
  /** The code moved forward inside the version: built by Generate, or confirmed by "Looks the same". */
  built?: { head: string; at: string }; confirmed?: { head: string; at: string; by?: string };
  /** A draft after the last approval, shown once in Compare: not a version yet. */ proposed?: boolean;
  /** Not recorded: the approved file as edited outside Doppelgeist, shown in Compare to be reviewed. */ outsideEdit?: boolean;
  /** The commits behind a change found in the code, per block that changed (dev/commits.mjs). */ commits?: VersionCommits;
  /** Approved from an edit made to its file outside Doppelgeist (dev/history.mjs, outsideEdits). */ outside?: boolean;
}

/** A commit, as git has it: `files` are the block's own among those it touched. */
export interface CommitRef { hash: string; author: string; date: string; subject: string; body?: string; files?: string[] }
/** The commits behind one block's change, newest first; `more` were left out. `id` `(new)` is new code no block covered. */
export interface BlockCommits { id: string; name: string; commits: CommitRef[]; more?: number }
export interface VersionCommits { blocks: BlockCommits[]; uncommitted?: string[] }

/** Versions recorded together, within ten minutes of each other: one approval, or one update Kiro made diagram by diagram.
 *  A second version of the same diagram always starts another: a map and the update after it are two moments. */
export interface Moment { at: string; titles: string[] }

export function moments(history: Readonly<Record<string, readonly Recorded[]>>, gapMs = 600_000): Moment[] {
  const all = Object.entries(history).flatMap(([title, vs]) => vs.map((v) => ({ title, at: v.at })))
    .sort((a, b) => a.at.localeCompare(b.at));
  const out: Moment[] = [];
  for (const v of all) {
    const last = out[out.length - 1];
    if (last && Date.parse(v.at) - Date.parse(last.at) <= gapMs && !last.titles.includes(v.title)) {
      last.at = v.at;
      last.titles.push(v.title);
    } else {
      out.push({ at: v.at, titles: [v.title] });
    }
  }
  return out;
}

/** Each diagram's version in effect at `at`: the last one recorded then or before. */
export function designAt(history: Readonly<Record<string, readonly Recorded[]>>, at: string): Map<string, Recorded> {
  const out = new Map<string, Recorded>();
  for (const [title, vs] of Object.entries(history)) {
    const v = [...vs].reverse().find((x) => x.at <= at);
    if (v) out.set(title, v);
  }
  return out;
}

/** A word kept, taken out or put in, in a word-by-word comparison of two wordings. */
export interface WordPiece { text: string; kind: 'same' | 'del' | 'ins' }

/**
 * Two wordings compared word by word (the longest run of words they share), so a requirement
 * shows exactly what changed: "Control (10 ms, 3)" against "Control (50 ms, 2)" marks "(10" and
 * "3)" out and "(50" and "2)" in, and keeps the rest. Words that changed next to each other come
 * out as one phrase taken out, then one put in: interleaved word by word ("or any~~door~~ CAN")
 * a changed clause could not be read either way.
 */
export function wordDiff(was: string, now: string): WordPiece[] {
  const pieces = wordPieces(was, now);
  const out: WordPiece[] = [];
  for (let i = 0; i < pieces.length;) {
    if (pieces[i]!.kind === 'same') { out.push(pieces[i]!); i++; continue; }
    // A run of changes, with the spaces between them: all it took out, then all it put in.
    let del = '', ins = '';
    for (; i < pieces.length; i++) {
      const p = pieces[i]!;
      const space = p.kind === 'same' && !p.text.trim();
      if (p.kind === 'same' && !(space && pieces[i + 1] && pieces[i + 1]!.kind !== 'same')) break;
      if (p.kind !== 'ins') del += p.text;
      if (p.kind !== 'del') ins += p.text;
    }
    // A space after the run is kept once when both sides end in one; on one side only, it is that side's.
    const d = del.replace(/\s+$/, ''), n = ins.replace(/\s+$/, '');
    const dGap = del.slice(d.length), nGap = ins.slice(n.length);
    if (d && n) {
      out.push({ text: d, kind: 'del' }, { text: n, kind: 'ins' });
      if (dGap && nGap) out.push({ text: dGap, kind: 'same' });
      else if (dGap) out.push({ text: dGap, kind: 'del' });
      else if (nGap) out.push({ text: nGap, kind: 'ins' });
    } else if (d) out.push({ text: del, kind: 'del' });
    else if (n) out.push({ text: ins, kind: 'ins' });
  }
  return out;
}

function wordPieces(was: string, now: string): WordPiece[] {
  const a = was.split(/(\s+)/).filter(Boolean), b = now.split(/(\s+)/).filter(Boolean);
  const n = a.length, m = b.length;
  const len: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    len[i]![j] = a[i] === b[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
  }
  const out: WordPiece[] = [];
  const push = (text: string, kind: WordPiece['kind']) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ text, kind });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { push(a[i]!, 'same'); i++; j++; }
    else if (len[i + 1]![j]! >= len[i]![j + 1]!) push(a[i++]!, 'del');
    else push(b[j++]!, 'ins');
  }
  while (i < n) push(a[i++]!, 'del');
  while (j < m) push(b[j++]!, 'ins');
  return out;
}

export interface RequirementRow {
  id: string;
  /** Its statement then and now; absent where it did not exist. */
  was?: string;
  now?: string;
  kind: 'same' | 'reworded' | 'new' | 'dropped';
  /** Blocks serving it then and now, by id. */
  servedWas: string[];
  servedNow: string[];
}

export interface DiagramChange {
  title: string;
  kind: 'same' | 'changed' | 'new' | 'removed';
  change: VersionChange | null;
}

export interface DesignComparison {
  requirements: RequirementRow[];
  diagrams: DiagramChange[];
  /** Block names by id, from either moment, for showing a row or a column by name. */
  names: Map<string, string>;
  /** Blocks whose definition changed, in any diagram. */
  changedBlocks: Set<string>;
}

const byId = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
/** The overview first: a requirement stated in several diagrams reads as the overview says it. */
const overviewFirst = (titles: string[]) => [...titles].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
const live = (e: Element) => e.status !== 'removed';

function statements(models: Map<string, Model>): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of overviewFirst([...models.keys()])) {
    for (const r of models.get(t)!.requirements) if (!out.has(r.id) && r.text.trim()) out.set(r.id, r.text.trim());
  }
  return out;
}

function servers(models: Map<string, Model>): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const m of models.values()) for (const e of m.elements.filter(live)) for (const r of e.req) {
    out.set(r, (out.get(r) ?? new Set()).add(e.id));
  }
  return out;
}

/** The design at one moment against the design at another, both as diagram title → model. */
export function compareDesign(from: Map<string, Model>, to: Map<string, Model>, codeOf?: (e: Element) => string[]): DesignComparison {
  const saidWas = statements(from), saidNow = statements(to);
  const servedWas = servers(from), servedNow = servers(to);
  const ids = [...new Set([...saidWas.keys(), ...saidNow.keys(), ...servedWas.keys(), ...servedNow.keys()])].sort(byId);
  const requirements: RequirementRow[] = ids.map((id) => {
    const was = saidWas.get(id), now = saidNow.get(id);
    const inWas = was !== undefined || servedWas.has(id), inNow = now !== undefined || servedNow.has(id);
    const kind: RequirementRow['kind'] = !inWas ? 'new' : !inNow ? 'dropped' : (was ?? '') !== (now ?? '') ? 'reworded' : 'same';
    return { id, ...(was !== undefined ? { was } : {}), ...(now !== undefined ? { now } : {}), kind,
      servedWas: [...(servedWas.get(id) ?? [])].sort(), servedNow: [...(servedNow.get(id) ?? [])].sort() };
  });

  const diagrams: DiagramChange[] = overviewFirst([...new Set([...from.keys(), ...to.keys()])]).map((title) => {
    const a = from.get(title), b = to.get(title);
    if (!a) return { title, kind: 'new', change: null };
    if (!b) return { title, kind: 'removed', change: null };
    const change = describeChange(a, b, codeOf);
    const quiet = !change.added.length && !change.removed.length && !change.changed.length && !change.linksAdded.length
      && !change.linksRemoved.length && !change.linksReworded.length && !change.reworded.length && !change.delivers.length && !change.drops.length;
    return { title, kind: quiet ? 'same' : 'changed', change };
  });

  const names = new Map<string, string>();
  for (const m of [...from.values(), ...to.values()]) for (const e of m.elements) if (!names.has(e.id)) names.set(e.id, e.name);
  const changedBlocks = new Set(diagrams.flatMap((d) => d.change?.changed.map((c) => c.id) ?? []));
  return { requirements, diagrams, names, changedBlocks };
}
