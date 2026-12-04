/**
 * What one version of a diagram changed from the version before, said the way a reviewer asks
 * it: what does it deliver, where did the blocks go, what is new, what changed, what is gone.
 *
 * Two pictures side by side do not answer that. When a flat design is split into subsystems,
 * ten blocks vanish and five appear, and nothing on either picture says that Garage, Floor and
 * Pricing policy now live inside Parking. That is worked out here, from what both versions
 * already carry: the code each block maps to (a subsystem's through the diagram it opens into),
 * a block named in another's responsibility, and the requirements each serves.
 */
import type { Element, Link, Model } from './model.ts';

export interface BlockChange {
  id: string;
  /** Its responsibility's words that changed, when they did: "10 ms" → "50 ms". */
  said?: Wording;
  /** What about it changed, in words: "renamed from Console app", "responsibility", "+R10". */
  what: string[];
}

export interface Fold {
  /** The block in the newer version the removed ones went into. */
  into: string;
  /** Removed blocks (by name) whose job it took over. */
  from: string[];
  /** How that was told: by the code they map to, by name in its responsibility, by requirements. */
  by: 'code' | 'name' | 'requirements';
}

export interface VersionChange {
  /** Requirements this version serves that the one before did not, with the blocks serving them. */
  delivers: Array<{ id: string; text: string; blocks: string[] }>;
  /** Requirements no block serves any more. */
  drops: Array<{ id: string; text: string }>;
  /** Requirements kept by id whose statement changed: a period, a limit, a rule. */
  reworded: Array<{ id: string } & Wording>;
  folds: Fold[];
  added: string[];
  changed: BlockChange[];
  /**
   * Blocks that now open into a diagram or views of their own, or no longer do. Not a change to the
   * block (its responsibility, links and code are as they were): what was drawn inside is the change,
   * said with that drawing. Counted as changed, two blocks whose behaviour views Kiro drew made
   * "2 of 15 blocks changed" on parking-gate, and the overview a draft to approve again.
   */
  opened: Array<{ id: string; detail?: string }>;
  /** Blocks that are gone, as they were: the ones folded into another are among them. */
  removed: Element[];
  linksAdded: Link[];
  linksRemoved: Link[];
  /** Links kept between the same two blocks whose words changed ("setpoints in, motor demands
   *  out" now "…, uploaded mission"): what the link carries is part of the design. */
  linksReworded: Array<{ from: string; to: string; was: string; now: string }>;
}

/** A code pattern as a path prefix: `src/a/**` and `src/a/` both cover `src/a/b.java`. */
const prefix = (p: string) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\*\*?(\/\*+)*$/, '').replace(/\/+$/, '');
const covers = (outer: string, inner: string) => {
  const o = prefix(outer), i = prefix(inner);
  return !!o && !!i && (i === o || i.startsWith(`${o}/`) || o.startsWith(`${i}/`));
};

const reqsOf = (m: Model) => new Set([...m.requirements.map((r) => r.id), ...m.elements.flatMap((e) => e.req)]);
const linkKey = (l: Link) => `${l.from}>${l.to}`;

/**
 * @param codeOf the code a block maps to; a subsystem block maps to none itself, so the caller
 *   passes one that looks inside the diagram it opens into. Defaults to the block's own.
 */
export function describeChange(beforeAll: Model, afterAll: Model, codeOf: (e: Element) => string[] = (e) => e.code ?? []): VersionChange {
  // A block a version takes out (Status removed) is gone from it, though still drawn faded.
  const live = (m: Model): Model => {
    const gone = new Set(m.elements.filter((e) => e.status === 'removed').map((e) => e.id));
    return gone.size ? { ...m, elements: m.elements.filter((e) => !gone.has(e.id)), links: m.links.filter((l) => !gone.has(l.from) && !gone.has(l.to)) } : m;
  };
  const before = live(beforeAll), after = live(afterAll);
  const was = new Map(before.elements.map((e) => [e.id, e] as const));
  const now = new Map(after.elements.map((e) => [e.id, e] as const));
  const added = after.elements.filter((e) => !was.has(e.id)).map((e) => e.id);
  const removed = before.elements.filter((e) => !now.has(e.id));

  const changed: BlockChange[] = [];
  const opened: VersionChange['opened'] = [];
  for (const e of after.elements) {
    const b = was.get(e.id);
    if (!b) continue;
    const what: string[] = [];
    if (b.name !== e.name) what.push(`renamed from ${b.name}`);
    if (b.kind !== e.kind) what.push(`now a ${e.kind}`);
    if (b.desc !== e.desc) what.push('responsibility');
    const said = b.desc && e.desc && b.desc !== e.desc ? wording(b.desc, e.desc) : undefined;
    const plus = e.req.filter((r) => !b.req.includes(r)), minus = b.req.filter((r) => !e.req.includes(r));
    if (plus.length) what.push(`+${plus.join(' +')}`);
    if (minus.length) what.push(`−${minus.join(' −')}`);
    if ((b.detail ?? '') !== (e.detail ?? '')) opened.push({ id: e.id, ...(e.detail ? { detail: e.detail } : {}) });
    if (JSON.stringify(b.code ?? []) !== JSON.stringify(e.code ?? [])) what.push('code');
    if (what.length) changed.push({ id: e.id, what, ...(said ? { said } : {}) });
  }

  // Where each removed block went. Its code is the surest sign; failing that, a newer block that
  // names it in its responsibility; failing that, the one block that serves every requirement it did.
  const into = new Map<string, Fold>();
  const fold = (to: Element, from: Element, by: Fold['by']) => {
    const f = into.get(to.id) ?? { into: to.id, from: [], by };
    f.from.push(from.name);
    if (by === 'code' || (by === 'name' && f.by === 'requirements')) f.by = by;
    into.set(to.id, f);
  };
  const candidates = after.elements;
  for (const x of removed) {
    const own = (codeOf(x) ?? []).filter((p) => p.trim() && p.trim() !== '-');
    if (own.length) {
      const score = (y: Element) => own.filter((p) => codeOf(y).some((q) => q.trim() !== '-' && covers(q, p))).length;
      const best = Math.max(0, ...candidates.map(score));
      if (best > 0) { for (const y of candidates) if (score(y) === best) fold(y, x, 'code'); continue; }
    }
    const named = candidates.filter((y) => y.desc.toLowerCase().includes(x.name.toLowerCase()));
    if (named.length === 1) { fold(named[0]!, x, 'name'); continue; }
    if (x.req.length) {
      const serving = candidates.filter((y) => x.req.every((r) => y.req.includes(r)));
      const fresh = serving.filter((y) => added.includes(y.id));
      const pick = fresh.length === 1 ? fresh : serving.length === 1 ? serving : [];
      if (pick.length) fold(pick[0]!, x, 'requirements');
    }
  }

  const reqsBefore = reqsOf(before), reqsAfter = reqsOf(after);
  const statement = (id: string) => after.requirements.find((r) => r.id === id)?.text ?? before.requirements.find((r) => r.id === id)?.text ?? '';
  const byId = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const delivers = [...reqsAfter].filter((r) => !reqsBefore.has(r)).sort(byId)
    .map((id) => ({ id, text: statement(id), blocks: after.elements.filter((e) => e.req.includes(id)).map((e) => e.id) }));
  const drops = [...reqsBefore].filter((r) => !reqsAfter.has(r)).sort(byId).map((id) => ({ id, text: statement(id) }));
  const reworded = after.requirements.flatMap((r) => {
    const was = before.requirements.find((x) => x.id === r.id);
    return was && was.text.trim() && r.text.trim() && was.text.trim() !== r.text.trim() ? [{ id: r.id, ...wording(was.text, r.text) }] : [];
  }).sort((a, b) => byId(a.id, b.id));

  const linksBefore = new Set(before.links.map(linkKey)), linksAfter = new Set(after.links.map(linkKey));
  // The words between two blocks, every link of the pair together, as each version says them.
  const said = (m: Model) => {
    const out = new Map<string, string>();
    for (const l of m.links) out.set(linkKey(l), [out.get(linkKey(l)), (l.label ?? '').trim()].filter(Boolean).join('; '));
    return out;
  };
  const saidBefore = said(before), saidAfter = said(after);
  const linksReworded = [...saidAfter].filter(([k, now]) => saidBefore.has(k) && saidBefore.get(k) !== now)
    .map(([k, now]) => { const [from, to] = k.split('>') as [string, string]; return { from, to, was: saidBefore.get(k)!, now }; });
  return {
    delivers, drops, reworded, folds: [...into.values()], added, changed, opened, removed,
    linksAdded: after.links.filter((l) => !linksBefore.has(linkKey(l))),
    linksRemoved: before.links.filter((l) => !linksAfter.has(linkKey(l))),
    linksReworded,
  };
}

/** The part of a sentence that changed, with a few words either side to place it. */
export interface Wording { was: string; now: string }

/**
 * Two wordings of one sentence reduced to what differs: the words they share at the start and the
 * end are dropped, keeping two of each for context. "Runs control every 10 ms" and "Runs control
 * every 50 ms" give "…control every 10 ms" and "…control every 50 ms".
 */
export function wording(was: string, now: string): Wording {
  const a = was.trim().split(/\s+/), b = now.trim().split(/\s+/);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const keep = 2;
  const from = Math.max(0, head - keep);
  const cut = (w: string[]) => {
    const end = Math.min(w.length, w.length - tail + keep);
    return `${from > 0 ? '…' : ''}${w.slice(from, end).join(' ')}${end < w.length ? '…' : ''}`;
  };
  return { was: cut(a), now: cut(b) };
}

/** A piece of a sentence in a word-by-word comparison: kept, taken out, or put in. */
export interface WordPiece { text: string; kind: 'same' | 'del' | 'ins' }

/**
 * Two wordings compared word by word (longest common run of words), for showing a requirement
 * as it was and as it is with exactly the changed words marked: "Control (10 ms, 3)" against
 * "Control (50 ms, 2)" marks "10" and "3" out and "50" and "2" in, and keeps the rest.
 */
export function wordDiff(was: string, now: string): WordPiece[] {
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
