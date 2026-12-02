/** Review actions on a Model. Pure: each returns a new Model. */
import type { Element, ElementKind, Link, Model } from './model.ts';
import { aliasOf } from './mermaid-dsl.ts';
import { idFromKey } from './mermaid.ts';

/**
 * Lays a proposal over the approved diagram it changes, so the change is reviewed where it
 * will live rather than in a separate file.
 *
 * Kiro writes only what a change needs: new elements, and existing ones that must change.
 * So a proposal is a delta, never a replacement. An approved element it does not mention
 * stays exactly as it is, and approving can never quietly drop one.
 *
 * Everything a proposal says is a pending decision, whatever its Status column claims,
 * except where it repeats the approved diagram unchanged: naming an existing element to
 * draw a link to it is not changing it. A field the proposal leaves empty, a name that is
 * only the mermaid key, and the default `component` kind are read as saying nothing.
 */
export function overlay(base: Model, proposal: Model, moved: ReadonlySet<string> = new Set()): Model {
  const remap = new Map<string, string>(); // proposal id -> the approved element it names
  const sameReq = (a: string[], b: string[]) => a.join(' ') === b.join(' ');
  // Taking a block out is the one change a delta cannot say by leaving it out: the proposal
  // names it with Status `removed`, or it moved into a diagram the proposal splits off (movedOut).
  const takeOut = (e: Element): Element => (e.status === 'approved' || e.status === 'modified' ? { ...e, status: 'removed' } : e);

  const elements: Element[] = base.elements.map((e) => {
    const p = proposal.elements.find((x) => x.id === e.id) ?? proposal.elements.find((x) => x.alias === e.alias);
    if (!p) return moved.has(e.id) ? takeOut(e) : e;
    remap.set(p.id, e.id);
    if (p.status === 'removed') return takeOut(e);
    const said = (p.code ?? []).map((x) => x.trim()).filter((x) => x && x !== '-');
    // The same patterns in another order are the same Code: kept as approved, not a change to review.
    const sameSet = (a: readonly string[], b: readonly string[]) => [...a].sort().join('\n') === [...b].sort().join('\n');
    const proposedCode = said.length && e.code && sameSet(said, e.code.map((x) => x.trim())) ? [] : said;
    const next: Element = {
      ...e,
      name: p.name !== p.alias ? p.name : e.name,
      kind: p.kind === 'component' ? e.kind : p.kind,
      desc: p.desc || e.desc,
      req: p.req.length ? p.req : e.req,
      // Splitting a block that was already approved is a proposal like any other, so the link to
      // its new diagram has to survive the merge instead of being dropped as "nothing changed".
      ...(p.detail || e.detail ? { detail: p.detail ?? e.detail } : {}),
      // Like the kind: a proposal that names no subtype says nothing about it.
      ...(p.subtype || e.subtype ? { subtype: p.subtype ?? e.subtype } : {}),
      // Where it lives in the code. Left out of the merge, Kiro's update that added
      // test/promo.test.js to Seating's Code was shown, counted and approved without it, and the
      // file stayed outside any block. A proposal with no Code (or only '-') says nothing about it.
      ...(proposedCode.length || e.code ? { code: proposedCode.length ? proposedCode : e.code } : {}),
    };
    const sameCode = (next.code ?? []).join('\n') === (e.code ?? []).join('\n');
    const changed = next.name !== e.name || next.kind !== e.kind || next.desc !== e.desc || !sameReq(next.req, e.req) || next.detail !== e.detail || next.subtype !== e.subtype || !sameCode;
    return changed ? { ...next, status: e.status === 'approved' ? 'modified' : e.status } : e;
  });
  for (const p of proposal.elements) if (!remap.has(p.id) && p.status !== 'removed') elements.push({ ...p, status: 'proposed' });

  const idOf = (id: string) => remap.get(id) ?? id;
  const key = (l: Link) => `${l.from}\u0000${l.to}\u0000${l.label}`;
  const links = [...base.links];
  const seen = new Set(links.map(key));
  const known = new Set(base.elements.map((e) => e.id));
  const there = new Set(elements.map((e) => e.id));
  // A link the proposal draws between the same two blocks as an approved one, with a label that
  // says more or less of the same ("…, stall DTC" after "over-current, timeout DTC"), is that link
  // relabelled, not a second one: added beside it, Kiro's update of a firmware diagram left three
  // pairs of parallel lines, old label and new, drawn over each other. A label about something
  // else ("stock.low" beside "stock.reserved") is a second link, as is any link beside one the
  // proposal restates unchanged.
  const parts = (label: string) => label.toLowerCase().split(/\s*[,;]\s*|\s+and\s+/).map((x) => x.trim()).filter(Boolean);
  // Word by word too: "pre-arm and failsafe inputs" is in "pre-arm, failsafe and command-authority
  // inputs" though no part of it is word for word one of the other's, and both stayed drawn
  // (the drone's GCS change left three such pairs on the overview).
  // A plural is the same word ("mission uploads" kept as "mission upload and mission progress").
  const words = (label: string) => new Set((label.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => !['and', 'or', 'the', 'a', 'an', 'to', 'of', 'for', 'with'].includes(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)));
  const within = (x: Set<string>, y: Set<string>) => x.size > 0 && [...x].every((w) => y.has(w));
  const sameThing = (a: string, b: string) => {
    const x = parts(a), y = parts(b);
    if (x.length > 0 && y.length > 0 && (x.every((p) => y.includes(p)) || y.every((p) => x.includes(p)))) return true;
    const wa = words(a), wb = words(b);
    if (within(wa, wb) || within(wb, wa)) return true;
    // Most of its words kept, one swapped ("pre-arm inputs for arm commands" now "pre-arm refusal
    // for arm commands"): the same link said differently. "stock.low" beside "stock.reserved"
    // shares one word in three, and stays a second link.
    const shared = [...wa].filter((w) => wb.has(w)).length;
    return shared / (wa.size + wb.size - shared) >= 0.6;
  };
  const ends = (l: Link) => `${l.from}\u0000${l.to}`;
  const restated = new Set(proposal.links.map((l) => key({ ...l, from: idOf(l.from), to: idOf(l.to) })));
  const relabelled = new Set<number>();
  for (const l of proposal.links) {
    const next = { ...l, from: idOf(l.from), to: idOf(l.to) };
    if (!there.has(next.from) || !there.has(next.to)) continue; // to a block it takes out
    if (seen.has(key(next))) continue;
    seen.add(key(next));
    const old = links.findIndex((x, i) => i < base.links.length && !relabelled.has(i) && ends(x) === ends(next) && !restated.has(key(x)) && sameThing(x.label, next.label));
    if (old >= 0) {
      relabelled.add(old);
      links[old] = { ...links[old]!, label: next.label };
    } else {
      links.push(next);
    }
    // A new link between two approved elements changes what the first one does, so it is
    // marked for review. Otherwise the change would arrive drawn solid, looking settled.
    if (known.has(next.from) && known.has(next.to)) {
      const from = elements.find((e) => e.id === next.from);
      if (from?.status === 'approved') from.status = 'modified';
    }
  }

  const noteKey = (n: Model['notes'][number]) => `${n.target}\u0000${n.side}\u0000${n.lines.join('\n')}`;
  const notes = [...base.notes];
  const seenNotes = new Set(notes.map(noteKey));
  for (const n of proposal.notes) {
    const next = { ...n, target: idOf(n.target) };
    if (!seenNotes.has(noteKey(next))) { seenNotes.add(noteKey(next)); notes.push(next); }
  }

  // An element belongs to at most one group, and an approved grouping wins.
  const groups = base.groups.map((g) => ({ ...g, members: [...g.members] }));
  const grouped = new Set(groups.flatMap((g) => g.members));
  for (const pg of proposal.groups) {
    const members = pg.members.map(idOf).filter((id) => !grouped.has(id));
    members.forEach((id) => grouped.add(id));
    const into = groups.find((g) => g.id === pg.id);
    if (into) into.members.push(...members);
    else if (members.length) groups.push({ ...pg, members });
  }

  // The proposal's requirement statements join the approved ones: a change that adds R5
  // brings its sentence with it, and an existing one is only restated, never dropped.
  const requirements = [...base.requirements];
  for (const r of proposal.requirements) {
    const at = requirements.findIndex((x) => x.id === r.id);
    if (at >= 0) requirements[at] = r;
    else requirements.push(r);
  }
  return refreshLinkStatus({ title: base.title || proposal.title, elements, links, notes, groups, requirements });
}

/** An element the reviewer draws in themselves. It is proposed until approved, exactly like
 *  anything Kiro proposes, so the file only changes when someone presses Approve. */
export function addElement(m: Model, name: string, kind: ElementKind = 'component', more: { subtype?: string; desc?: string } = {}): Model {
  const clean = name.trim();
  if (!clean) return m;
  const aliases = new Set(m.elements.map((e) => e.alias));
  const ids = new Set(m.elements.map((e) => e.id));
  let alias = aliasOf(clean);
  for (let n = 2; aliases.has(alias); n++) alias = `${aliasOf(clean)}${n}`;
  let id = idFromKey(alias);
  for (let n = 2; ids.has(id); n++) id = `${idFromKey(alias)}-${n}`;
  const subtype = more.subtype?.trim();
  return { ...m, elements: [...m.elements, { id, kind, name: clean, alias, req: [], desc: more.desc?.trim() ?? '', status: 'proposed', ...(subtype ? { subtype } : {}) }] };
}

/**
 * Points a block at the diagram it opens into (`%% detail:`). An approved block becomes `modified`,
 * like any other change to it, so the new inner diagram is reviewed with it.
 */
export function setDetail(m: Model, id: string, detail: string): Model {
  return {
    ...m,
    elements: m.elements.map((e) => (e.id !== id || e.detail === detail ? e
      : { ...e, detail, status: e.status === 'approved' ? 'modified' : e.status })),
  };
}

/**
 * Takes the link out of every block that opens into the diagram `detail`, once that diagram is
 * deleted: the block has no inner diagram again (and can be asked for one). Nothing else about the
 * block changes, so it does not come back for review: a link to nothing is not a design decision.
 */
export function clearDetail(m: Model, detail: string): Model {
  if (!m.elements.some((e) => e.detail === detail)) return m;
  return { ...m, elements: m.elements.map((e) => { if (e.detail !== detail) return e; const { detail: _gone, ...rest } = e; return rest; }) };
}

/**
 * Changes what a block is: its kind, and the subtype that says which sort of that kind. An
 * approved block becomes `modified`, like any other change to it, so the change is reviewed.
 */
export function setKind(m: Model, id: string, kind: ElementKind, subtype?: string): Model {
  const clean = subtype?.trim() || undefined;
  return {
    ...m,
    elements: m.elements.map((e) => {
      if (e.id !== id || (e.kind === kind && e.subtype === clean)) return e;
      const { subtype: _old, ...rest } = e;
      return { ...rest, kind, ...(clean ? { subtype: clean } : {}), status: e.status === 'approved' ? 'modified' : e.status };
    }),
  };
}

/**
 * A link the reviewer draws. Like an added block it is a change to review: between two approved
 * blocks it marks the first one `modified` (overlay does the same for a proposed link), so it
 * never arrives looking settled. Drawing the same link twice changes nothing.
 */
export function addLink(m: Model, from: string, to: string, label = ''): Model {
  if (from === to || !m.elements.some((e) => e.id === from) || !m.elements.some((e) => e.id === to)) return m;
  if (m.links.some((l) => l.from === from && l.to === to && l.label === label)) return m;
  const elements = m.elements.map((e) => {
    const other = m.elements.find((x) => x.id === to);
    return e.id === from && e.status === 'approved' && other?.status === 'approved' ? { ...e, status: 'modified' as const } : e;
  });
  return refreshLinkStatus({ ...m, elements, links: [...m.links, { from, to, label: label.trim(), proposed: false }] });
}

/**
 * The approved blocks a proposal moves into a diagram it splits off: a block it now has open
 * into a diagram (`detail`) it did not open into before, and in that diagram, approved blocks
 * of this one the proposal no longer names. A block that is only repeated there as context
 * names no code of its own; one that moved keeps its code. `diagramAt` gives a diagram by its
 * path under architecture/ without `.md`: proposed in the same file, or already approved.
 */
export function movedOut(base: Model, proposal: Model, diagramAt: (target: string) => Model | undefined): Set<string> {
  const out = new Set<string>();
  const named = new Set(proposal.elements.flatMap((p) => [p.id, p.alias]));
  for (const y of proposal.elements) {
    if (!y.detail || y.status === 'removed') continue;
    const was = base.elements.find((e) => e.id === y.id || e.alias === y.alias);
    if (was?.detail === y.detail) continue; // it opened into that diagram already: nothing split now
    const inside = diagramAt(y.detail);
    if (!inside) continue;
    for (const x of base.elements) {
      if (named.has(x.id) || named.has(x.alias) || x.id === y.id) continue;
      const there = inside.elements.find((e) => e.id === x.id || e.alias === x.alias);
      if (!there || (x.code?.length && !there.code?.length)) continue;
      out.add(x.id);
    }
  }
  return out;
}

/** A link is a proposal while either end is still proposed, or is being taken out. */
export function refreshLinkStatus(m: Model): Model {
  const proposed = new Set(m.elements.filter((e) => e.status === 'proposed' || e.status === 'removed').map((e) => e.id));
  return { ...m, links: m.links.map((l) => ({ ...l, proposed: proposed.has(l.from) || proposed.has(l.to) })) };
}

export function accept(m: Model, id: string): Model {
  if (m.elements.find((e) => e.id === id)?.status === 'removed') return dropElements(m, new Set([id]));
  return refreshLinkStatus({
    ...m,
    elements: m.elements.map((e) => (e.id === id ? { ...e, status: 'approved' } : e)),
  });
}

/** The model without these elements, their links, notes and places in a group. */
function dropElements(m: Model, ids: ReadonlySet<string>): Model {
  return refreshLinkStatus({
    ...m,
    elements: m.elements.filter((e) => !ids.has(e.id)),
    links: m.links.filter((l) => !ids.has(l.from) && !ids.has(l.to)),
    notes: m.notes.filter((n) => !ids.has(n.target)),
    groups: m.groups.map((g) => ({ ...g, members: g.members.filter((x) => !ids.has(x)) })).filter((g) => g.members.length),
  });
}

/**
 * Accepts every element still pending a decision, in one step. This is what "Approve
 * architecture" calls before writing — a reviewer rejects or renames whatever they don't
 * want first, then approves the rest in one action, rather than clicking Accept on every
 * remaining element individually.
 */
export function acceptAll(m: Model): Model {
  // What the proposal took out goes; everything else it says is approved.
  const out = dropElements(m, new Set(m.elements.filter((e) => e.status === 'removed').map((e) => e.id)));
  return refreshLinkStatus({
    ...out,
    elements: out.elements.map((e) => (e.status === 'approved' ? e : { ...e, status: 'approved' })),
  });
}

/**
 * Known simplification: for a 'modified' element (already approved before, changed since),
 * the right behavior is arguably to revert to its prior approved content, not delete it
 * outright. That needs a stored snapshot of the pre-change block, which nothing here keeps
 * yet. Until then, reject removes the element the same way for every status — correct for
 * 'proposed' (never existed), too strong for 'modified' (existed, now gone instead of
 * reverted). Flagged rather than silently shipped as if it were right.
 */
/**
 * The reviewer deletes a block. One that was only proposed simply goes; one that is approved is
 * taken out (`removed`), drawn faded until Approve, exactly as when a proposal takes it out, so
 * deleting never changes the approved architecture behind the reviewer's back.
 */
export function deleteElement(m: Model, id: string): Model {
  const e = m.elements.find((x) => x.id === id);
  if (!e || e.status === 'removed') return m; // already taken out: Approve removes it
  if (e.status === 'approved' || e.status === 'modified') {
    return refreshLinkStatus({ ...m, elements: m.elements.map((x) => (x.id === id ? { ...x, status: 'removed' } : x)) });
  }
  return reject(m, id);
}

export function reject(m: Model, id: string): Model {
  // Not taking it out after all: it stays as it was approved.
  if (m.elements.find((e) => e.id === id)?.status === 'removed') {
    return refreshLinkStatus({ ...m, elements: m.elements.map((e) => (e.id === id ? { ...e, status: 'approved' } : e)) });
  }
  return {
    ...m,
    elements: m.elements.filter((e) => e.id !== id),
    links: m.links.filter((l) => l.from !== id && l.to !== id),
    notes: m.notes.filter((n) => n.target !== id),
  };
}

/** Rename keeps the id, so trace links survive. The alias follows the name. */
export function rename(m: Model, id: string, name: string): Model {
  const clean = name.trim();
  if (!clean) return m;
  let alias = aliasOf(clean);
  const taken = new Set(m.elements.filter((e) => e.id !== id).map((e) => e.alias));
  let n = 2;
  while (taken.has(alias)) alias = aliasOf(clean) + n++;
  return { ...m, elements: m.elements.map((e) => (e.id === id ? { ...e, name: clean, alias } : e)) };
}

/** Sets an element's free-text description. Never touches status, links or the id. */
export function setDescription(m: Model, id: string, desc: string): Model {
  return { ...m, elements: m.elements.map((e) => (e.id === id ? { ...e, desc: desc.trim() } : e)) };
}

/** Approved and modified elements ship; only 'proposed' (never yet approved) is held back. */
export function approvedOnly(m: Model): Model {
  const keep = new Set(m.elements.filter((e) => e.status === 'approved' || e.status === 'modified').map((e) => e.id));
  return {
    title: m.title,
    elements: m.elements.filter((e) => keep.has(e.id)),
    links: m.links.filter((l) => keep.has(l.from) && keep.has(l.to)).map((l) => ({ ...l, proposed: false })),
    notes: m.notes.filter((n) => keep.has(n.target)),
    // Requirements ship whole. One with no approved element yet is a gap worth seeing, not
    // a row to hide: it is the question "who is building this?" waiting for an answer.
    requirements: m.requirements,
    // A subsystem whose every member is still proposed has nothing left to frame.
    groups: m.groups.map((g) => ({ ...g, members: g.members.filter((id) => keep.has(id)) })).filter((g) => g.members.length),
  };
}
