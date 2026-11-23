/**
 * Ghost mode: suggestions drawn on the canvas as faint blocks, kept with Tab and dropped with Esc.
 *
 * A ghost is not part of the diagram. Keeping one makes it a block like any the reviewer drew
 * (`proposed`, so Approve still decides what reaches architecture/), and dropping one is
 * remembered so it is never suggested again.
 *
 * Ghosts come from two places, and the difference is the point of this file:
 *
 *   hints  free, instant, made here from the block just drawn by fixed rules: a signal needs a
 *          reader, an outside system needs a port, a screen goes through an interface. No call
 *          to Kiro, so no tokens.
 *   kiro   what Kiro proposed when it was asked. Those blocks are already in the model (Kiro's
 *          answer arrives as a proposal like any other); Ghost mode only shows them as ghosts
 *          until the reviewer has decided on each.
 *
 * Kiro is asked sparingly (Budget): never on a drag or a selection, a change at a time is
 * counted, and the automatic check waits for several changes and a pause, and sends only those.
 */
import type { Element, ElementKind, Model } from './model.ts';
import { firstSubtype, type Pack } from './packs.ts';
import { addElement, addLink, reject } from './review.ts';

/** One suggested block, before it is placed: what it is, what it hangs off, and why. */
export interface Idea {
  kind: ElementKind;
  subtype?: string;
  name: string;
  /** `out`: the block it hangs off links to it. `in`: it links to that block. */
  dir: 'in' | 'out';
  why: string;
}

/** The first word of a name, capitalised: `UpdateStatus` and `update-status` both give `Update`. */
export const firstWord = (s: string): string => {
  const w = s.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s\-_/]+/).find(Boolean) ?? 'New';
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** Automotive has rules of its own: the generic ones would name an RTOS task "Update Consumer". */
function automotiveIdeas(e: Element): Idea[] {
  const w = firstWord(e.name);
  switch (e.kind) {
    case 'ui': return [{ kind: 'interface', subtype: 'Service port', name: `${w}Control`, dir: 'out', why: `${e.name} should reach the software through a defined port, not call a SW-C directly.` }];
    case 'interface': return [{ kind: 'component', subtype: 'SW-C', name: `${w} Manager`, dir: 'out', why: `A SW-C has to own the behaviour behind ${e.name}.` }];
    case 'component':
      if (/task|flash/i.test(e.name)) return [{ kind: 'external', subtype: 'Other ECU', name: 'Target ECU', dir: 'out', why: `${e.name} writes the image to the target ECU over the bus.` }];
      if (/diag|dtc/i.test(e.name)) return [{ kind: 'store', subtype: 'NVM block', name: 'DTC Memory', dir: 'out', why: 'Fault codes must survive ignition off for the workshop.' }];
      if (/crypto|signature/i.test(e.name)) return [{ kind: 'external', subtype: 'HSM', name: 'HSM', dir: 'out', why: 'Keys never leave the hardware security module.' }];
      return [
        { kind: 'queue', subtype: 'SOME/IP event', name: `${w}Status`, dir: 'out', why: `Other ECUs need ${e.name}'s progress without polling it.` },
        { kind: 'store', subtype: 'NVM block', name: `${w} State`, dir: 'out', why: `${e.name} must resume after a power loss.` },
      ];
    case 'queue': return [{ kind: 'component', subtype: 'RTOS task', name: `${w} Task`, dir: 'out', why: `A signal nobody reads is dead load on the bus. A task consumes ${e.name}.` }];
    case 'store': return [{ kind: 'component', subtype: 'Diag service', name: `${w} Diagnostics`, dir: 'in', why: `Workshop testers read ${e.name} over UDS.` }];
    case 'external': return [{ kind: 'interface', subtype: 'S/R port', name: `${w}Port`, dir: 'in', why: `Put ${e.name} behind a port so a hardware change stays in one place.` }];
  }
}

function genericIdeas(e: Element, pack: Pack): Idea[] {
  const w = firstWord(e.name);
  const n = pack.names;
  const sub = (k: ElementKind) => firstSubtype(pack, k);
  switch (e.kind) {
    case 'ui': return [{ kind: 'interface', subtype: sub('interface'), name: `${w} ${n.interface}`, dir: 'out', why: `${e.name} should go through one ${n.interface} instead of calling internals.` }];
    case 'interface': return [{ kind: 'component', subtype: sub('component'), name: `${w} ${n.component}`, dir: 'out', why: `Something has to own the logic behind ${e.name}.` }];
    case 'component': return [
      { kind: 'queue', subtype: sub('queue'), name: pack.id === 'web' ? `${w.toLowerCase()}-events` : `${w} ${n.queue}`, dir: 'out', why: `Work after ${e.name} can happen later. A ${n.queue} decouples it.` },
      { kind: 'store', subtype: sub('store'), name: `${w} ${n.store}`, dir: 'out', why: `${e.name} has state that must outlive a restart.` },
    ];
    case 'queue': return [{ kind: 'component', subtype: sub('component'), name: `${w} Consumer`, dir: 'out', why: `Nothing reads ${e.name} yet.` }];
    case 'store': return [];
    case 'external': return [{ kind: 'interface', subtype: sub('interface'), name: `${w} Adapter`, dir: 'in', why: `Wrap ${e.name} so its changes stay in one place.` }];
  }
}

/** Every rule that applies to a block, in the order they are worth offering. */
export function ideasFor(e: Element, pack: Pack): Idea[] {
  return (pack.id === 'automotive' ? automotiveIdeas(e) : genericIdeas(e, pack))
    .map((i) => (i.subtype ? i : { kind: i.kind, name: i.name, dir: i.dir, why: i.why }));
}

const named = (m: Model, name: string) => m.elements.some((e) => e.name.trim().toLowerCase() === name.trim().toLowerCase());

/**
 * The next free hint for a block: the first rule whose block is not on the diagram yet, was not
 * dropped before, and is not already waiting as a ghost (`skip`).
 */
export function nextHint(m: Model, id: string, pack: Pack, skip: (name: string) => boolean): Idea | null {
  const e = m.elements.find((x) => x.id === id);
  if (!e) return null;
  return ideasFor(e, pack).find((i) => !named(m, i.name) && !skip(i.name)) ?? null;
}

// ---------------------------------------------------------------- units

export interface GhostBlock {
  /** Unique within its unit. */
  key: string;
  kind: ElementKind;
  subtype?: string;
  name: string;
  why: string;
  state: 'pending' | 'kept' | 'dropped';
  /**
   * The model element this block is. A Kiro block has one from the start (Kiro's proposal put it
   * in the model); a hint gets one when it is kept, and has none while it is only a ghost.
   */
  ref?: string;
  /** Kept after the reviewer changed its name, kind or subtype. */
  edited?: boolean;
}

/** What the reviewer decides on in one go: a single hint, or everything one Kiro answer proposed. */
export interface GhostUnit {
  id: string;
  src: 'hint' | 'kiro';
  title: string;
  why: string;
  blocks: GhostBlock[];
  /** Links between the unit's blocks and the diagram. Each end is a block key or a model element id. */
  links: Array<[string, string]>;
}

export const pendingOf = (u: GhostUnit): GhostBlock[] => u.blocks.filter((b) => b.state === 'pending');
export const isOpen = (u: GhostUnit): boolean => pendingOf(u).length > 0;
/** The id a ghost has on the canvas while it is only a ghost. Never a model id: those are word characters and dashes. */
export const ghostId = (u: GhostUnit, key: string): string => `ghost~${u.id}~${key}`;

/** A hint: one block off the block it was made from, linked the way the rule says. */
export function hintUnit(id: string, from: string, idea: Idea): GhostUnit {
  return {
    id, src: 'hint', title: idea.name, why: idea.why,
    blocks: [{ key: 'x', kind: idea.kind, ...(idea.subtype ? { subtype: idea.subtype } : {}), name: idea.name, why: idea.why, state: 'pending' }],
    links: [idea.dir === 'in' ? ['x', from] : [from, 'x']],
  };
}

/**
 * Kiro's answer, as a unit: the blocks its proposal added or changed since `before`. Those are in
 * the model already; the unit only says they are still to be looked at.
 */
export function kiroUnit(id: string, title: string, before: Model | undefined, after: Model): GhostUnit | null {
  const was = new Map((before?.elements ?? []).map((e) => [e.id, e] as const));
  const fresh = after.elements.filter((e) => {
    const old = was.get(e.id);
    return e.status !== 'approved' && (!old || old.status === 'approved' || old.name !== e.name || old.kind !== e.kind);
  });
  if (!fresh.length) return null;
  return {
    id, src: 'kiro', title, why: fresh.map((e) => e.desc).filter(Boolean).join(' '),
    blocks: fresh.map((e, i) => ({ key: `k${i}`, kind: e.kind, ...(e.subtype ? { subtype: e.subtype } : {}), name: e.name, why: e.desc, state: 'pending' as const, ref: e.id })),
    links: [],
  };
}

/**
 * The model as the canvas draws it: open hints added as blocks of their own, and Kiro's blocks
 * still to be decided marked as ghosts. Links to a ghost are drawn dashed. Never saved.
 */
export function withGhosts(m: Model, units: readonly GhostUnit[], focus: string | null): Model {
  const elements: Element[] = m.elements.map((e) => ({ ...e }));
  const links = [...m.links];
  for (const u of units) {
    if (!isOpen(u)) continue;
    const mark = { src: u.src, focus: u.id === focus };
    const idOf = new Map<string, string>();
    for (const b of u.blocks) {
      if (b.state === 'dropped') continue;
      if (b.ref) { idOf.set(b.key, b.ref); if (b.state === 'pending') { const e = elements.find((x) => x.id === b.ref); if (e) e.ghost = mark; } continue; }
      if (b.state !== 'pending') continue;
      const id = ghostId(u, b.key);
      idOf.set(b.key, id);
      elements.push({ id, kind: b.kind, name: b.name, alias: id, req: [], desc: b.why, status: 'proposed', ghost: mark, ...(b.subtype ? { subtype: b.subtype } : {}) });
    }
    const there = new Set(elements.map((e) => e.id));
    for (const [a, z] of u.links) {
      const from = idOf.get(a) ?? a, to = idOf.get(z) ?? z;
      if (!there.has(from) || !there.has(to) || links.some((l) => l.from === from && l.to === to)) continue;
      links.push({ from, to, label: '', proposed: true });
    }
  }
  return { ...m, elements, links };
}

/** Where a unit's link end is in the model now, or nothing while it is still only a ghost. */
function realEnd(m: Model, u: GhostUnit, end: string): string | undefined {
  const b = u.blocks.find((x) => x.key === end);
  if (!b) return m.elements.some((e) => e.id === end) ? end : undefined;
  return b.state === 'kept' ? b.ref : undefined;
}

/**
 * Keeps blocks of a unit (all its pending ones when `keys` is absent). A hint becomes a proposed
 * block of the diagram, with its kind, subtype and links; a Kiro block is in the model already
 * and simply stops being a ghost. Returns the new model and the unit as it now stands.
 */
export function keepBlocks(m: Model, u: GhostUnit, keys?: readonly string[]): { model: Model; unit: GhostUnit } {
  let model = m;
  const blocks = u.blocks.map((b) => ({ ...b }));
  for (const b of blocks) {
    if (b.state !== 'pending' || (keys && !keys.includes(b.key))) continue;
    if (!b.ref) {
      const ids = new Set(model.elements.map((e) => e.id));
      model = addElement(model, b.name, b.kind, b.subtype ? { subtype: b.subtype } : {});
      b.ref = model.elements.find((e) => !ids.has(e.id))?.id;
    }
    b.state = 'kept';
  }
  const unit = { ...u, blocks };
  for (const [a, z] of u.links) {
    const from = realEnd(model, unit, a), to = realEnd(model, unit, z);
    if (from && to) model = addLink(model, from, to);
  }
  return { model, unit };
}

/**
 * Drops blocks of a unit (all its pending ones when `keys` is absent). A hint just goes; a Kiro
 * block is rejected, which takes it out of the model as rejecting any proposal does.
 */
export function dropBlocks(m: Model, u: GhostUnit, keys?: readonly string[]): { model: Model; unit: GhostUnit; names: string[] } {
  let model = m;
  const names: string[] = [];
  const blocks = u.blocks.map((b) => {
    if (b.state !== 'pending' || (keys && !keys.includes(b.key))) return b;
    if (b.ref) model = reject(model, b.ref);
    names.push(b.name);
    return { ...b, state: 'dropped' as const };
  });
  return { model, unit: { ...u, blocks }, names };
}

// ---------------------------------------------------------------- Kiro budget

export type GhostMode = 'off' | 'hints' | 'smart';
/** Changes before Smart mode asks Kiro to check them. */
export const BATCH = 3;
/** How long the reviewer must leave the canvas alone before that check is sent. */
export const PAUSE_MS = 8000;
/** Calls per session the counter measures against. A guide, not a hard stop: an explicit ask is always sent. */
export const SESSION_LIMIT = 20;

export interface Budget {
  /** Kiro calls this session. */
  calls: number;
  /** Free hints shown this session. */
  hints: number;
  /** What changed since Kiro last looked: block names, most recent last, no repeats. */
  changed: string[];
  /** Bumped on every change, so an ask can tell whether anything moved since it was last sent. */
  version: number;
  /** The version each ask was last sent at, by what it was about. */
  asked: Record<string, number>;
}

export const emptyBudget = (): Budget => ({ calls: 0, hints: 0, changed: [], version: 0, asked: {} });

export function noteChange(b: Budget, what: string): Budget {
  const changed = [...b.changed.filter((x) => x !== what), what].slice(-12);
  return { ...b, changed, version: b.version + 1 };
}

/** Smart mode asks Kiro only once enough has changed; the caller waits for a pause first. */
export const dueForCheck = (b: Budget, mode: GhostMode): boolean => mode === 'smart' && b.changed.length >= BATCH;

/** The same question about the same diagram, with nothing changed since: not worth a call. */
export const alreadyAsked = (b: Budget, about: string): boolean => b.asked[about] === b.version;

/** A call was sent: counted, and what it covered is no longer waiting to be checked. */
export function spend(b: Budget, about: string): Budget {
  return { ...b, calls: b.calls + 1, changed: [], asked: { ...b.asked, [about]: b.version } };
}
