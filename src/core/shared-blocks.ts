/**
 * Blocks drawn with no links, said for what they are.
 *
 * A block nearly every other block uses (the domain model, the store, configuration) would put a
 * line into every block on the diagram, so Kiro leaves its links out. Drawn as it was, such a
 * block floated on its own and read as forgotten (the hotel's overview: Domain model, SQLite
 * store and Configuration, three blocks with no line at all). So, for the drawing only:
 *
 * - blocks that say they are shared (`%% shared: every application service`), or whose
 *   responsibility says their links were left out, are framed together as used throughout;
 * - any other block with no link at all is framed as not linked to anything, which is what a
 *   reviewer should look at.
 *
 * The frames are groups added to the model the layout and the renderer see; the file is not
 * changed. A block already in a subsystem keeps it.
 */
import { filesOf } from './codemap.ts';
import type { Element, Model } from './model.ts';

export const SHARED_GROUP = '@shared';
export const UNLINKED_GROUP = '@unlinked';

/** Kiro's words when it leaves a block's links out (its own: "links omitted to keep the diagram readable"). */
const SAYS_SHARED = /\blinks? (?:are |were )?(?:omitted|left out|not drawn)\b|\bused by (?:every|all|each)\b/i;

export const isShared = (e: Pick<Element, 'shared' | 'desc'>): boolean => !!e.shared || SAYS_SHARED.test(e.desc ?? '');

const seen = new WeakMap<Model, Map<string, Model>>();

/**
 * The model as it is drawn: its shared and its unlinked blocks each in a frame of their own.
 * `ports` are the context of a subsystem's diagram, never framed; `unlinked` false leaves blocks
 * with no links where they are (Ghost mode, where a block just drawn has none yet).
 */
export function withSharedBlocks(m: Model, ports: ReadonlySet<string> = new Set(), unlinked = true): Model {
  const key = `${[...ports].sort().join(',')}|${unlinked}`;
  const hit = seen.get(m)?.get(key);
  if (hit) return hit;
  // A subsystem of one block is drawn as the block alone: its frame only repeated what the block
  // said, a border and a title round one box (the haunted ride's "Guest experience" round its app).
  // Not while it is being drawn (Ghost mode): a new subsystem gets its blocks one at a time.
  const framed = unlinked ? m.groups.filter((g) => g.members.length > 1) : m.groups;
  const grouped = new Set(framed.flatMap((g) => g.members));
  const linked = new Set(m.links.flatMap((l) => [l.from, l.to]));
  const free = m.elements.filter((e) => !grouped.has(e.id) && !ports.has(e.id) && e.status !== 'removed');
  const shared = free.filter((e) => isShared(e)).map((e) => e.id);
  // A diagram with no links yet is being drawn, not reviewed: nothing in it is "not linked".
  const loose = unlinked && m.links.length ? free.filter((e) => !isShared(e) && !linked.has(e.id)).map((e) => e.id) : [];
  const out = !shared.length && !loose.length && framed.length === m.groups.length ? m : {
    ...m,
    groups: [
      ...framed,
      ...(shared.length ? [{ id: SHARED_GROUP, name: 'Shared · used throughout, links not drawn', members: shared }] : []),
      ...(loose.length ? [{ id: UNLINKED_GROUP, name: 'Not linked to any block', members: loose }] : []),
    ],
  };
  if (!seen.has(m)) seen.set(m, new Map());
  seen.get(m)!.set(key, out);
  return out;
}

/**
 * Who uses a shared block, by the code: each other block of the diagram whose files refer to one
 * of its files, with how many of them do, most first. Its links are not drawn, so this, with
 * Kiro's `%% shared:` words on how (read, written, called), is what says it is really shared.
 */
export function usersOf(e: Pick<Element, 'id' | 'code'>, elements: readonly Pick<Element, 'id' | 'name' | 'code'>[],
  files: readonly string[], refs: Readonly<Record<string, readonly string[]>>): Array<{ id: string; name: string; files: number }> {
  const mine = new Set(filesOf(e, files));
  if (!mine.size) return [];
  return elements
    .filter((x) => x.id !== e.id && x.code?.length)
    .map((x) => ({ id: x.id, name: x.name, files: filesOf(x, files).filter((f) => !mine.has(f) && (refs[f] ?? []).some((r) => mine.has(r))).length }))
    .filter((u) => u.files > 0)
    .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));
}
