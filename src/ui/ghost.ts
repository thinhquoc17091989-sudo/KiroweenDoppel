/**
 * Ghost mode: drawing a diagram by hand, with suggestions drawn as ghosts beside it.
 *
 * Off until the Ghost switch is turned on, and it changes as little of the page as it can. The
 * left panel keeps the file tree and gains a tab beside it; the inspector stays on the right:
 *
 *   Files          the file tree, exactly as without Ghost mode.
 *   Draw · Kiro    the six kinds in the project's pack words, to drag or click onto the canvas; under
 *                  them Kiro: the CLI requests go to, the suggestion settings, the budget and the asks,
 *                  and what was kept or dropped.
 *   the tab        the open draft's tab carries its name (✎ renames a new one, and its file) and
 *                  whether it is saved: drafts/<name>.md, saved as it is drawn (main.ts draws it).
 *   the tab row    at its right, the brief, what Kiro is doing, and ⋯ (rename, delete the draft).
 *   the canvas     ghosts: Tab or a tap keeps one, Esc or ✕ drops it, a double-click edits it first.
 *                  A block's dot links it, or opens the ring of kinds in empty space.
 *   the info bar   on the canvas, bottom left: what the focused ghost is, why, and the keys.
 *
 * The rules and units are in core/ghost.ts; this file is only their place on the page. A kept ghost
 * is a proposed block like any the reviewer drew, and Approve still decides what reaches
 * architecture/.
 */
import type { ElementKind, Model } from '../core/model.ts';
import { KINDS, PACKS, firstSubtype, isPackId, kindLabel, type Pack, type PackId } from '../core/packs.ts';
import {
  BATCH, PAUSE_MS, SESSION_LIMIT, alreadyAsked, dropBlocks, dueForCheck, emptyBudget, ghostId, isOpen,
  keepBlocks, kiroUnit, noteChange, pendingOf, spend, withGhosts,
  type Budget, type GhostMode, type GhostUnit,
} from '../core/ghost.ts';
import { addElement, addLink, deleteElement, rename, setKind } from '../core/review.ts';
import { BEHAVIOUR_VIEW } from '../core/inner.ts';
import type { Face, PinnedEnd } from '../core/connect-points.ts';

/** The connection point a dot on the canvas stands for, read off the dot itself (render.ts). */
const dotEnd = (el: Element | null): PinnedEnd | undefined => {
  const face = el?.getAttribute('data-face') as Face | null;
  const i = Number(el?.getAttribute('data-i'));
  return face && Number.isInteger(i) ? { face, i } : undefined;
};
/** The dot of a block nearest a point on the screen: where a link let go over the block ends. */
const nearestDot = (node: Element, x: number, y: number): PinnedEnd | undefined => {
  let best: Element | null = null, d = Infinity;
  for (const dot of node.querySelectorAll('.linkdot')) {
    const r = dot.getBoundingClientRect();
    const dd = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
    if (dd < d) { d = dd; best = dot; }
  }
  return dotEnd(best);
};

/** What Ghost mode needs from the page. Kept small so main.ts stays the one owner of its state. */
export interface GhostHost {
  /** The diagram Ghost mode works on, or nothing when the open one cannot be drawn on. */
  file(): { name: string; label: string; model: Model } | undefined;
  /** Replaces the diagram's model: saves the draft, lays out and redraws. `select` picks out a block
   *  in the same redraw, which is what a block just placed wants. */
  setModel(m: Model, select?: string): void;
  /** Redraws the canvas and everything around it. */
  redraw(): void;
  toast(msg: string): void;
  select(id: string | null): void;
  /** Picks a block out for the right-click menu, without opening the inspector over the canvas. */
  mark(id: string): void;
  selected(): string | null;
  /** Puts a new block at a point on the canvas (client coordinates), so it lands where it was dropped. */
  pin(id: string, clientX: number, clientY: number): void;
  /** A kept ghost becomes block `id`: it stays where the ghost was drawn. */
  carry(ghostId: string, id: string): void;
  /** Where a block is on the diagram (its top-left), and putting one there: for copy and paste. */
  positionOf(id: string): { x: number; y: number } | undefined;
  /** A link drawn from one dot to another keeps those dots (connect-points.ts). */
  pinEnds(from: string, to: string, ends: { from?: PinnedEnd; to?: PinnedEnd }): void;
  /** Moves one end of link `index` to block `to`, at point `dot`: the link, its label and its other end kept. */
  relink(index: number, end: 'from' | 'to', to: string, dot: PinnedEnd | undefined): void;
  place(id: string, at: { x: number; y: number }): void;
  clientToSvg(x: number, y: number): { x: number; y: number };
  /** The canvas pane the editor, the ring and the info bar float over. */
  pane: HTMLElement;
  svg: SVGSVGElement;
  /** In the left panel: where the Files · Draw · Kiro tabs go, and where Draw and Kiro are drawn. */
  tabs: HTMLElement;
  left: HTMLElement;
  /** The info bar on the canvas, and the diagram's name in the header. */
  hud: HTMLElement;
  head: HTMLElement;
  /** Shows the file tree (the Files tab) or Draw and Kiro in its place. */
  showFiles(on: boolean): void;
  /** The draft file and its text as it stands now, for Kiro. */
  draft(): { path: string; text: string } | undefined;
  /**
   * Where the diagram is saved. `started` is false for an approved diagram nothing has been changed
   * in yet: its working copy starts with the first change. Only a new diagram can be renamed.
   */
  saved(): { path: string; at: number | null; error?: string; started: boolean; renamable: boolean } | undefined;
  /** The server wrote the draft (for Kiro): nothing on screen is unsaved. */
  draftSaved(): void;
  /** Puts the open draft's name up for typing, in its tab: Enter renames it and its file. */
  renameInTab(): void;
  /** Deletes the open draft: a new diagram goes, a working copy leaves the approved diagram as it was. */
  discard(): Promise<void>;
  /** The Kiro CLI the reviewer picked, if they did. */
  cli(): number | null;
  /** Where Kiro requests go: the Kiro CLI found for this project, a picker when there are several,
   *  and Show it, which brings that window to the front. The same row Generate shows. */
  cliRow(): HTMLElement;
  /**
   * A Kiro CLI to type the next ask into: one is started when none is running, and the reviewer
   * confirms which when some are. False when there is none to ask.
   */
  ensureCli(): Promise<boolean>;
  /** Something else has the keyboard (a sheet, a menu, the compare view): Ghost mode stays out of it. */
  busyElsewhere(): boolean;
  /** The pack's words for the kinds, for the renderer; null for the generic pack. */
  setKindWords(words: Record<string, string> | null): void;
  /**
   * Starts block `id`'s inner diagram: its own draft, beside the diagram (core/inner.ts), and the
   * block pointed at it, so it opens there once Kiro has drawn it. What Kiro is to edit, or why not.
   */
  /** `force`: draw it again although the block already has an inner diagram. */
  makeInner(diagram: string, id: string, force?: boolean): InnerStart | string;
  /** Whether the code `code` (a block's Code patterns) only declares modules: nothing to draw inside it. */
  declaresOnly(code: string[]): Promise<boolean>;
  /** Opens a block's inner diagram, `path` as the block's `%% detail:` names it. */
  openInner(path: string): void;
  /** The text of every file whose name starts with `prefix`, by name: what a block's behaviour views say now. */
  textsUnder(prefix: string): Record<string, string>;
  /** The component diagram block `id` of `diagram` already opens into, if any (not a behaviour view). */
  insideOf(diagram: string, id: string): { name: string; model: Model } | null;
  /**
   * What drawing inside block `id` of the open diagram makes (core/inner.ts, innerKindOf): a
   * component diagram, or for a block whose code is one module, its behaviour views.
   */
  innerKind(id: string): 'component' | 'behaviour';
  /** Kiro drew block `id`'s behaviour views (`names`, under architecture/): the block opens into the first. */
  viewsDrawn(diagram: string, id: string, names: string[]): void;
  /** Turns Ghost mode on for the open diagram, when it can be drawn on: a menu item picked outside it. */
  enterGhost(): boolean;
  /** The open diagram when Ghost mode could be turned on for it, whether or not it is on. */
  drawable(): { name: string; label: string; model: Model } | undefined;
}

/** An inner diagram just started, for Kiro to fill. */
export interface InnerStart {
  /** The inner diagram's own name, as the page knows it once its draft is there. */
  file: string;
  path: string;
  text: string;
  before: Model;
  /** The block's name, and the diagram it is in (drafts/…), for the request. */
  block: string;
  parent: string;
  /** The block's Code: with any, its inside is mapped from that code rather than designed. */
  code: string[];
  /** One module: its behaviour views are drawn, under `file` (architecture/<diagram>/<id>) plus .state.md and the like. */
  views?: boolean;
  /** The project's behaviour views already, so Kiro draws none of them again. */
  existing?: string[];
}

type AskKind = 'next' | 'check' | 'review' | 'sketch' | 'inner';
interface PendingAsk {
  file: string; label: string; before: Model; at: number;
  /** When a Kiro CLI took this ask (its prompt hook said so): only a turn that ends after it is the answer's. */
  tookAt?: number;
  /** Drawing a block's inside: the diagram the block is in, and the block. */
  /** `was`: redrawing views that exist, what they said when asked, so only a changed one is Kiro's answer. */
  inner?: { parent: string; block: string; name: string; views?: boolean; mapped?: boolean; deep?: number; force?: boolean; was?: Record<string, string> };
}
/**
 * How long Doppelgeist waits for Kiro's answer before it stops saying Kiro is working. A request handed to
 * a window where no Kiro is running, or one Kiro answered by changing nothing, would otherwise wait
 * for ever, and hold back every ask after it.
 */
const ASK_WAIT_MS = 4 * 60_000;
/** What a draft says, for telling whether Kiro changed it: blocks and links, not where they are drawn. */
const said = (m: Model) => JSON.stringify([m.elements.map((e) => [e.id, e.name, e.kind, e.subtype ?? '', e.desc, e.status]), m.links.map((l) => [l.from, l.to, l.label])]);
type Tab = 'files' | 'draw';

/**
 * Every ghost is Kiro's: the free local hints (core/ghost.ts nextHint) guessed from a block's name
 * and were wrong too often to be worth the attention, so they are not offered for now.
 * Auto: one Kiro check after a few changes and a pause. Manual: Kiro is asked only when the
 * reviewer asks, from a block's right-click menu or with K and R.
 */
type Mode = 'auto' | 'manual';
const MODE_NOTE: Record<Mode, string> = {
  auto: `Kiro looks at what you changed after ${BATCH} changes, once you pause, and proposes what is missing. It gets only what changed.`,
  manual: 'Kiro proposes only when you ask: right-click a block and choose Propose next blocks (or press K), or press R for a review.',
};
/** The same, in a line: under the mode switch, with the full sentence on hover. */
const MODE_SHORT: Record<Mode, string> = {
  auto: `Kiro checks after ${BATCH} changes and a pause.`,
  manual: 'Right-click a block: Propose next blocks.',
};
/** The budget's own word for a mode: Auto checks with Kiro by itself, Manual never does. */
const budgetMode = (m: Mode): GhostMode => (m === 'auto' ? 'smart' : 'off');

const div = (cls: string, text?: string): HTMLDivElement => { const d = document.createElement('div'); d.className = cls; if (text !== undefined) d.textContent = text; return d; };
const span = (cls: string, text?: string): HTMLSpanElement => { const s = document.createElement('span'); s.className = cls; if (text !== undefined) s.textContent = text; return s; };
const bold = (text: string): HTMLElement => { const b = document.createElement('b'); b.textContent = text; return b; };
const kbd = (text: string): HTMLElement => { const k = document.createElement('kbd'); k.textContent = text; return k; };
const button = (cls: string, text: string, title?: string): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  if (title) b.title = title;
  return b;
};
const swatch = (kind: ElementKind) => span(`gSw k-${kind}`);
const coreName = (k: ElementKind) => (k === 'ui' ? 'UI' : k.charAt(0).toUpperCase() + k.slice(1));
const readMode = (): Mode => {
  try { return localStorage.getItem('doppel.ghostMode') === 'manual' ? 'manual' : 'auto'; } catch { return 'auto'; }
};

export function createGhostMode(host: GhostHost) {
  let mode: Mode = readMode();
  let pack: Pack = PACKS.generic;
  let packReason = '';
  let packSaved = false;
  let budget: Budget = emptyBudget();
  let tab: Tab = 'draw';
  /** Open and closed units per diagram; a closed one is a decision, for the history. */
  const units = new Map<string, GhostUnit[]>();
  const focus = new Map<string, string | null>();
  let seq = 0;
  let asking: PendingAsk | null = null;
  let note = '';
  let armed: { kind: ElementKind; subtype?: string } | null = null;
  let openSubs: ElementKind | null = null;
  let pauseTimer = 0;
  let pauseAt = 0;
  let tapTimer = 0;
  /** The ⋯ menu at the right of the tab row is open. */
  let moreOpen = false;
  let askTimer = 0;
  /** The header is asking whether to delete the draft. */
  let confirming = false;
  /** Inner diagrams waiting for Kiro: one CLI answers one request at a time. */
/** `deep`: drawn all the way down (Generate everything inside), this many levels below the block asked for. */
  const innerQueue: Array<{ parent: string; block: string; name: string; force?: boolean; deep?: number }> = [];
  /** New diagrams the reviewer chose to start blank: no start screen for them. */
  const blank = new Set<string>();
  /** The brief is open for editing from the header. */
  let editingBrief = false;
  /** The CLI row, made once and kept across redraws; made again whenever the Kiro tab is opened. */
  let cliRowEl: HTMLElement | null = null;
  const undo: Array<{ file: string; model: Model; units: GhostUnit[] }> = [];
  /** The block Ctrl+C copied, and how many times it was pasted: each paste steps further along. */
  let clip: { kind: ElementKind; subtype?: string; name: string; desc: string; at?: { x: number; y: number }; pasted: number } | null = null;
  /** Where the pointer last was over the canvas, so a paste lands there. */
  let pointer: { x: number; y: number; at: number } | null = null;
  host.svg.addEventListener('pointermove', (ev) => { pointer = { x: ev.clientX, y: ev.clientY, at: Date.now() }; });
  host.svg.addEventListener('pointerleave', () => { pointer = null; });

  // ------------------------------------------------------------ state helpers
  const unitsOf = (name: string): GhostUnit[] => units.get(name) ?? [];
  const openUnits = (name: string): GhostUnit[] => unitsOf(name).filter(isOpen);
  const focused = (name: string): GhostUnit | undefined => {
    const open = openUnits(name);
    return open.find((u) => u.id === focus.get(name)) ?? open[0];
  };
  const setUnit = (name: string, u: GhostUnit) => units.set(name, unitsOf(name).map((x) => (x.id === u.id ? u : x)));
  const addUnit = (name: string, u: GhostUnit) => {
    units.set(name, [...unitsOf(name), u]);
    if (focus.get(name) == null || !openUnits(name).some((x) => x.id === focus.get(name))) focus.set(name, u.id);
  };
  /** Which unit and block a canvas id is, while it is still a ghost. */
  function ghostAt(name: string, id: string): { unit: GhostUnit; key: string } | null {
    for (const u of openUnits(name)) {
      for (const b of pendingOf(u)) if (ghostId(u, b.key) === id || b.ref === id) return { unit: u, key: b.key };
    }
    return null;
  }
  const remember = (name: string, model: Model) => {
    undo.push({ file: name, model, units: unitsOf(name).map((u) => ({ ...u, blocks: u.blocks.map((b) => ({ ...b })) })) });
    if (undo.length > 40) undo.shift();
  };
  const say = (msg: string) => { note = msg; host.toast(msg); };

  // ------------------------------------------------------------ dom
  const drawPane = div('gPane');
  const kiroPane = div('gPane gKiro');
  host.left.append(drawPane, kiroPane);
  const editor = div('ghostEditor');
  const ring = div('ghostRing');
  editor.hidden = true;
  ring.hidden = true;
  host.pane.append(editor, ring);
  const menu = div('ghostMenu');
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  host.pane.append(menu);
  const floatEl = div('ghostFloat');
  floatEl.hidden = true;
  document.body.append(floatEl);
  const startEl = div('gStart');
  startEl.hidden = true;
  // Typing and clicking in it belong to it, not to the canvas under it.
  startEl.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  host.pane.append(startEl);

  // ------------------------------------------------------------ pack
  function usePack(id: PackId) {
    pack = PACKS[id];
    host.setKindWords(id === 'generic' ? null : { ...pack.names });
  }
  async function loadPack() {
    try {
      const r = await (await fetch('/api/pack')).json() as { pack?: string; reason?: string; saved?: boolean };
      if (isPackId(r.pack)) { usePack(r.pack); packReason = r.reason ?? ''; packSaved = !!r.saved; host.redraw(); }
    } catch {
      try { const v = localStorage.getItem('doppel.pack'); if (isPackId(v)) { usePack(v); packSaved = true; host.redraw(); } } catch { /* fine */ }
    }
  }
  async function choosePack(id: PackId) {
    usePack(id);
    packSaved = true;
    try { localStorage.setItem('doppel.pack', id); } catch { /* fine */ }
    try { await fetch('/api/pack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pack: id }) }); } catch { /* no server: kept in this browser */ }
    host.toast(`new blocks now use ${pack.label} terms`);
    host.redraw();
  }

  // ------------------------------------------------------------ units
  function keep(name: string, u: GhostUnit, keys?: string[]) {
    const f = host.file();
    if (!f || f.name !== name) return;
    remember(name, f.model);
    const r = keepBlocks(f.model, u, keys);
    setUnit(name, r.unit);
    for (const b of r.unit.blocks) {
      const was = u.blocks.find((x) => x.key === b.key);
      if (was && !was.ref && b.ref) host.carry(ghostId(u, b.key), b.ref);
    }
    const kept = r.unit.blocks.filter((b) => b.state === 'kept' && (!keys || keys.includes(b.key)) && b.ref).map((b) => b.ref!);
    if (r.model !== f.model) host.setModel(r.model);
    else { afterChange(kept.map((id) => r.model.elements.find((e) => e.id === id)?.name ?? id)); host.redraw(); }
  }

  function drop(name: string, u: GhostUnit, keys?: string[]) {
    const f = host.file();
    if (!f || f.name !== name) return;
    remember(name, f.model);
    const r = dropBlocks(f.model, u, keys);
    setUnit(name, r.unit);
    if (r.model !== f.model) host.setModel(r.model); else host.redraw();
  }

  function nextUnit(name: string) {
    const open = openUnits(name);
    if (!open.length) return;
    const i = open.findIndex((u) => u.id === focused(name)?.id);
    focus.set(name, open[(i + 1) % open.length]!.id);
    host.redraw();
  }

  // ------------------------------------------------------------ budget
  function afterChange(what: string[]) {
    for (const w of what) budget = noteChange(budget, w);
    if (dueForCheck(budget, budgetMode(mode))) armPause();
  }
  function armPause() {
    clearTimeout(pauseTimer);
    pauseAt = Date.now() + PAUSE_MS;
    pauseTimer = window.setTimeout(autoCheck, PAUSE_MS);
  }
  /** Any press or key while the check waits means the reviewer has not paused yet. */
  function active() { if (pauseAt) armPause(); }
  function autoCheck() {
    if (asking || !editor.hidden || !ring.hidden || !host.file()) { if (host.file()) armPause(); return; }
    pauseAt = 0;
    if (dueForCheck(budget, budgetMode(mode))) void ask('check');
  }
  setInterval(() => { if (pauseAt && host.file()) { drawKiro(); drawHud(); } }, 500);

  /**
   * Asks Kiro, through the CLI the reviewer already has open. The draft is saved first and Kiro
   * edits that file; the change comes back through the drafts watcher, and `reloaded` turns the
   * blocks it brings into a ghost unit.
   */
  async function ask(kind: 'next' | 'check' | 'review') {
    const f = host.file();
    const d = host.draft();
    if (!f || !d) { say('Open a diagram to draw on first.'); return; }
    if (asking) { say(`Kiro is still working on “${asking.label}”.`); return; }
    const sel = host.selected();
    const block = sel ? f.model.elements.find((e) => e.id === sel) : undefined;
    if (kind === 'next' && !block) { say('Select a block first, then ask Kiro to propose what comes next.'); return; }
    const about = `${kind}:${f.name}:${kind === 'next' ? block!.id : ''}`;
    if (alreadyAsked(budget, about)) { say('Nothing changed since Kiro last looked at this. No request sent.'); return; }
    const label = kind === 'next' ? `Next blocks from ${block!.name}`
      : kind === 'check' ? `Check ${budget.changed.length} changed blocks`
        : 'Review the diagram';
    await send({ file: f.name, path: d.path, text: d.text, before: f.model }, kind, label, { block: block?.name, changed: budget.changed }, about);
  }

  /**
   * Sends one request to Kiro about draft `t`, which the server saves first. Kiro edits that file;
   * its change comes back through the drafts watcher (`reloaded`). False when it was not sent.
   */
  async function send(t: { file: string; path: string; text: string; before: Model }, kind: AskKind, label: string,
    extra: Record<string, unknown>, about: string | null, inner?: PendingAsk['inner']): Promise<boolean> {
    asking = { file: t.file, label, before: t.before, at: Date.now(), ...(inner ? { inner } : {}) };
    host.redraw();
    // Asked from a block with no Kiro CLI chosen yet: started, or picked on the left, first.
    if (!(await host.ensureCli())) {
      asking = null;
      innerQueue.splice(0); // the blocks waiting their turn would wait for a CLI nobody chose
      say('Kiro was not asked: no Kiro CLI to type into. Start or choose one under Kiro, then ask again.');
      host.redraw();
      return false;
    }
    const body = { path: t.path, draft: t.text, pack: pack.id, cli: host.cli() ?? undefined, ask: { kind, label, ...extra } };
    try {
      const res = await fetch('/api/ghost-ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const r = await res.json() as { ok?: boolean; saved?: boolean; where?: string; hint?: string; scope?: string };
      if (r.saved && !inner) host.draftSaved();
      if (!r.ok) { asking = null; say(r.hint ?? 'Could not reach Kiro.'); host.redraw(); nextInner(); return false; }
      budget = spend(budget, about ?? `${kind}:${t.file}:${Date.now()}`);
      clearTimeout(pauseTimer);
      pauseAt = 0;
      note = `Sent to ${r.where ?? 'Kiro'}: “${label}”.${r.scope ? ` Context: ${r.scope}.` : ''}`;
      host.toast(note);
      clearTimeout(askTimer);
      // Asked for a block's behaviour, Kiro writes nothing when the views there already show it all,
      // and says so in its reply: that is an answer, not a silence.
      askTimer = window.setTimeout(() => stopWaiting(inner?.views
        ? `Kiro drew no new behaviour view of ${label.replace(/^Behaviour of /, '')} in ${ASK_WAIT_MS / 60_000} minutes: its reply says whether the views there already show it all.`
        : `Kiro has not changed the draft in ${ASK_WAIT_MS / 60_000} minutes. Check its window, then ask again.`), ASK_WAIT_MS);
    } catch {
      asking = null;
      say('No project server: Kiro cannot be asked from here.');
      host.redraw();
      return false;
    }
    host.redraw();
    return true;
  }

  /** Sketch from the brief: the brief goes into the draft (`%% brief:`), and Kiro sketches the top level from it. */
  async function sketch(brief: string) {
    const f = host.file();
    if (!f) return;
    if (asking) { say(`Kiro is still working on “${asking.label}”.`); return; }
    const m = { ...f.model, brief: brief.trim() };
    host.setModel(m);
    const d = host.draft();
    if (!d) return;
    editingBrief = false;
    await send({ file: f.name, path: d.path, text: d.text, before: m }, 'sketch', 'Sketch from the brief', {}, null);
  }

  /**
   * Generate inner diagram: Kiro draws what is inside block `id`, in that block's own draft, while
   * the reviewer keeps drawing here. One at a time: asked while Kiro is busy, it waits its turn.
   * `force` asks again for a block that has one, which Kiro then redraws as a change to review.
   */
  function drawInside(id: string, force = false, deep?: number) {
    // Asked from the right-click menu, which works with Ghost mode off: the diagram on screen, drawn on or not.
    const f = host.file() ?? host.drawable();
    const e = f?.model.elements.find((x) => x.id === id);
    if (!f || !e) return;
    if (!run.started && !asking && !innerQueue.length) run.root = e.name;
    // Everything inside a block that opens into its diagram already: what is missing in there, not it again.
    if (deep !== undefined && e.detail && !force) {
      const n = deepen(f.name, id, deep);
      say(n ? `Kiro draws what is still missing inside ${e.name}: ${n} block${n === 1 ? '' : 's'}, one at a time.` : `Everything inside ${e.name} is drawn already.`);
      host.redraw();
      nextInner();
      return;
    }
    if (asking?.inner?.parent === f.name && asking.inner.block === id) { say(`Kiro is already drawing inside ${e.name}.`); return; }
    if (innerQueue.some((j) => j.parent === f.name && j.block === id)) { say(`${e.name} is already waiting its turn.`); return; }
    if (asking) {
      innerQueue.push({ parent: f.name, block: id, name: e.name, ...(force ? { force } : {}), ...(deep !== undefined ? { deep } : {}) });
      say(`Queued: Kiro draws inside ${e.name} once it is done with “${asking.label}”.`);
      host.redraw();
      return;
    }
    void startInner(f.name, id, force, deep);
  }
  /** How many levels below the block asked for Generate everything inside goes at most. */
  const DEEPEST = 4;
  /**
   * Queues, for drawing all the way down, the blocks of diagram `name` that have code and open into
   * nothing yet; a block that opens into a diagram already is gone into instead. Only blocks with code:
   * their inside is mapped from it, where one without would be designed, level after level, by Kiro.
   */
  function queueInside(name: string, model: Model, depth: number, force = false): number {
    if (depth > DEEPEST) return 0;
    let n = 0;
    for (const e of model.elements) {
      if (!e.code?.length) continue;
      // Filling what is missing: a block that opens into something already is gone into, not redrawn.
      if (e.detail && !force) { n += deepen(name, e.id, depth); continue; }
      if (innerQueue.some((j) => j.parent === name && j.block === e.id) || (asking?.inner?.parent === name && asking.inner.block === e.id)) continue;
      innerQueue.push({ parent: name, block: e.id, name: e.name, deep: depth, ...(force && e.detail ? { force: true } : {}) });
      n++;
    }
    return n;
  }
  function deepen(diagram: string, id: string, depth: number, force = false): number {
    const inside = host.insideOf(diagram, id);
    return inside ? queueInside(inside.name, inside.model, depth + 1, force) : 0;
  }
  async function startInner(parent: string, id: string, force = false, deep?: number) {
    run.starting++;
    try { await askInner(parent, id, force, deep); } finally { run.starting--; }
  }
  async function askInner(parent: string, id: string, force = false, deep?: number) {
    if (!run.started) run.since = Date.now();
    run.started++;
    run.at = Date.now();
    const r = host.makeInner(parent, id, force);
    if (typeof r === 'string') { say(r); host.redraw(); nextInner(); return; }
    // A block that is only a file of `pub mod` lines has no states, calls or decisions: Kiro would answer
    // "I wrote no files", after a CLI was found or started and a request paid for. Said here instead.
    if (r.views && r.code.length && await host.declaresOnly(r.code)) {
      say(`${r.block}: its code only declares modules (no states, calls or decisions), so there is nothing to draw inside it. The modules it declares have their own blocks.`);
      host.redraw();
      nextInner();
      return;
    }
    await send(r, 'inner', r.views ? `Behaviour of ${r.block}` : `Inside ${r.block}`, { block: r.block, parent: r.parent, code: r.code, existing: r.existing ?? [], ...(r.views ? { views: true } : {}) },
      null, { parent, block: id, name: r.file, ...(r.views ? { views: true } : {}), ...(r.code.length ? { mapped: true } : {}), ...(deep !== undefined ? { deep } : {}), ...(force ? { force: true } : {}),
        // Views that exist already: only once one of them says something else is it Kiro's answer.
        ...(r.views && force ? { was: { ...host.textsUnder(`${r.file}.`), ...host.textsUnder(`${r.file}/`) } } : {}) });
  }
  /**
   * Generate inside, block after block, can keep Kiro busy for many minutes: a bar says how far it has
   * got (done of all asked so far, the one Kiro is on, how long it has been on it) and stops the rest.
   * Without it, a reviewer who asked for everything inside a block saw a toast now and then and could
   * not tell whether Kiro was still going.
   */
  // `starting`: requests on their way to Kiro (a CLI being chosen, the request being sent). The bar
  // took that moment, with nothing asked and nothing queued, for the end of the run, counted from 0
  // again, and said "-1 of 0 done" inside "the blocks" once the request had gone.
  const run = { started: 0, starting: 0, root: '', since: 0, at: 0, doneTimer: 0 };
  const progEl = div('gProgress');
  progEl.hidden = true;
  progEl.setAttribute('role', 'status');
  document.body.append(progEl);
  const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  // Made once and updated in place: drawn anew every half second, the sweep of the block Kiro is on
  // started over each time and only its first moment was ever seen, a flash at the left.
  const gp = (() => {
    const head = div('gpHead');
    const title = span('gpTitle', '');
    const count = span('gpCount', '');
    const stop = button('gpStop', '✕', 'Stop: the blocks still waiting are not asked, and Kiro is no longer waited for');
    stop.addEventListener('click', () => {
      const dropped = innerQueue.splice(0).length;
      run.started = 0;
      run.root = '';
      progEl.hidden = true;
      if (asking?.inner) stopWaiting(`Stopped generating inside${dropped ? `: ${dropped} block${dropped === 1 ? '' : 's'} not asked` : ''}. What Kiro already drew stays to review.`);
      else say(`Stopped: ${dropped} block${dropped === 1 ? '' : 's'} not asked.`);
    });
    head.append(title, count, stop);
    const track = div('gpTrack');
    const fill = div('gpFill');
    const cur = div('gpNow');
    track.append(fill, cur);
    const line = span('gpLine', '');
    progEl.append(head, track, line);
    return { title, count, stop, fill, cur, line };
  })();
  const setText = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
  const setTrack = (done: number, current: number) => {
    gp.fill.style.width = `${Math.round(done * 100)}%`;
    gp.cur.hidden = current <= 0;
    gp.cur.style.left = `${Math.round(done * 100)}%`;
    gp.cur.style.width = `${Math.max(2, Math.round(current * 100))}%`;
  };
  function drawProgress() {
    const now = asking?.inner ? asking : null;
    const left = innerQueue.length;
    if (!now && !left) {
      if (run.starting) return; // still on its way: not the end of the run
      // Nothing counted as run: nothing to say done about, and nothing left on screen either. A bar
      // whose count went wrong stayed up, its clock stopped where Kiro's turn ended, and looked stuck.
      if (!run.started) { if (!progEl.classList.contains('done')) progEl.hidden = true; return; }
      if (!progEl.hidden && progEl.classList.contains('done')) return;
      // The last one answered: the bar fills, says so, and goes.
      const n = run.started;
      progEl.classList.add('done');
      setText(gp.title, `Done inside ${run.root}`);
      setText(gp.count, `${n} of ${n}`);
      gp.stop.hidden = true;
      setTrack(1, 0);
      setText(gp.line, `Kiro answered ${n} request${n === 1 ? '' : 's'} in ${clock(Date.now() - run.since)}. Each drawing is a change to review.`);
      progEl.hidden = false;
      clearTimeout(run.doneTimer);
      run.doneTimer = window.setTimeout(() => { progEl.hidden = true; progEl.classList.remove('done'); }, 6000);
      run.started = 0;
      run.root = '';
      return;
    }
    clearTimeout(run.doneTimer);
    progEl.classList.remove('done');
    if (!run.started) run.since = Date.now();
    run.root ||= innerQueue[0]?.name ?? 'the blocks';
    // Never fewer started than the one Kiro is on (a request asked from outside a run has none counted).
    if (now && !run.started) { run.started = 1; run.since = Date.now(); run.at = now.at; run.root ||= now.label.replace(/^(Behaviour of|Inside) /, ''); }
    const total = run.started + left;
    const done = Math.max(0, run.started - (now ? 1 : 0));
    setText(gp.title, `Generating inside ${run.root}`);
    setText(gp.count, `${done} of ${total} done`);
    gp.stop.hidden = false;
    setTrack(done / total, now ? 1 / total : 0);
    setText(gp.line, now ? `Kiro: ${now.label} · ${clock(Date.now() - run.at)}`
      : asking ? `Waiting for Kiro to finish “${asking.label}”` : 'Starting the next one…');
    progEl.hidden = false;
  }
  setInterval(drawProgress, 500);

  /** The next inner diagram in line, once Kiro is free. */
  function nextInner() {
    if (asking) return;
    const j = innerQueue.shift();
    if (j) void startInner(j.parent, j.block, j.force, j.deep);
  }

  /** No longer waiting for Kiro: its answer came, the reviewer stopped waiting, or it took too long. */
  function stopWaiting(why: string) {
    if (!asking) return;
    clearTimeout(askTimer);
    asking = null;
    note = why;
    host.redraw();
    nextInner();
  }
  /** "Kiro working…", with a ✕ that stops waiting for it. */
  function working(text: string): HTMLElement {
    const w = span('gWorking');
    const stop = button('gStop', '✕', 'Stop waiting for Kiro: nothing is undone, and you can ask again');
    stop.addEventListener('click', () => stopWaiting('Stopped waiting for Kiro. Ask again when it is ready.'));
    w.append(text, stop);
    return w;
  }

  // ------------------------------------------------------------ several inner diagrams
  /**
   * Generate inner diagrams for several blocks: a list of the diagram's blocks that have none yet,
   * those with code ticked (in a mapped project, their inside is mapped from it), and All. Kiro
   * draws them one at a time, as the queue does for blocks asked one by one.
   */
  let picker: HTMLElement | null = null;
  function closeInnerPicker() { picker?.remove(); picker = null; }
  function openInnerPicker(focus?: string) {
    const f = host.file() ?? host.drawable();
    if (!f) return;
    closeInnerPicker();
    // Those with an inside already are listed too, unticked: chosen with Everything inside, what is missing
    // in them is drawn, or all of it again with Redraw.
    const blocks = f.model.elements.filter((e) => !e.detail || !!e.code?.length);
    if (!blocks.some((e) => !e.detail) && !blocks.length) { say('Every block here has an inner diagram already.'); return; }
    const anyCode = blocks.some((e) => e.code?.length);
    const box = div('gPick');
    box.setAttribute('role', 'dialog');
    box.append(div('gPickHead', 'Generate with Kiro'),
      div('gPickSub', anyCode ? 'Kiro maps what is inside each from its code, one block at a time.' : 'Kiro draws what is inside each, one block at a time.'));
    const boxes: Array<{ id: string; cb: HTMLInputElement }> = [];
    const allRow = document.createElement('label');
    allRow.className = 'gPickRow gPickAll';
    const all = document.createElement('input');
    all.type = 'checkbox';
    allRow.append(all, span('', 'All'), span('gPickHint', `${blocks.length} block${blocks.length === 1 ? '' : 's'}`));
    const list = div('gPickList');
    for (const e of blocks) {
      const row = document.createElement('label');
      row.className = 'gPickRow';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = e.detail ? e.id === focus : focus ? e.id === focus || !!e.code?.length : anyCode ? !!e.code?.length : true;
      // What it will get: a block of one module gets its behaviour views, not a diagram of one block.
      const n = e.code?.length ?? 0;
      const views = host.innerKind(e.id) === 'behaviour';
      const has = e.detail ? (/\.(state|seq|activity)$/.test(e.detail) ? 'has its behaviour views' : 'has its inner diagram') : '';
      row.append(cb, span('gPickName', e.name), span(`gPickHint${views ? ' views' : ''}`, has || (views ? 'behaviour views' : n ? `inner diagram · ${n} code path${n === 1 ? '' : 's'}` : 'inner diagram')));
      list.append(row);
      boxes.push({ id: e.id, cb });
    }
    // All the way down: each one's inner diagram, then the blocks in it, to their behaviour views.
    const deepRow = document.createElement('label');
    deepRow.className = 'gPickRow gPickDeep';
    const deep = document.createElement('input');
    deep.type = 'checkbox';
    deepRow.append(deep, span('', 'Everything inside, down to behaviour views'), span('gPickHint', `up to ${DEEPEST} levels`));
    const redoRow = document.createElement('label');
    redoRow.className = 'gPickRow gPickDeep gPickRedo';
    const redo = document.createElement('input');
    redo.type = 'checkbox';
    redoRow.append(redo, span('', 'Redraw what is already drawn'), span('gPickHint', 'otherwise kept'));
    const go = button('gPickGo', '');
    const count = () => {
      const n = boxes.filter((b) => b.cb.checked).length;
      all.checked = n === boxes.length;
      all.indeterminate = n > 0 && n < boxes.length;
      go.textContent = `✦ Generate ${n || ''}`.trim();
      go.disabled = !n;
    };
    all.addEventListener('change', () => { for (const b of boxes) b.cb.checked = all.checked; count(); });
    for (const b of boxes) b.cb.addEventListener('change', count);
    const cancel = button('gPickCancel', 'Cancel');
    cancel.addEventListener('click', closeInnerPicker);
    go.addEventListener('click', () => {
      const ids = boxes.filter((b) => b.cb.checked).map((b) => b.id);
      closeInnerPicker();
      for (const id of ids) drawInside(id, redo.checked, deep.checked ? 0 : undefined);
      if (ids.length > 1) say(`Kiro draws inside ${ids.length} blocks, one at a time.`);
    });
    box.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); closeInnerPicker(); } ev.stopPropagation(); });
    const acts = div('gPickActs');
    acts.append(cancel, go);
    // Which Kiro CLI takes it, and whether it works without asking (Auto approve), as everywhere a
    // request goes to Kiro: the dialog had neither, and a run of many blocks stopped at Kiro's questions.
    const cli = host.cliRow();
    cli.classList.add('gPickCli');
    box.append(allRow, list, deepRow, redoRow, cli, acts);
    host.pane.append(box);
    picker = box;
    count();
    go.focus();
  }

  // ------------------------------------------------------------ the right-click menu
  /** Right-click: what can be done to the block (or ghost, or empty canvas) under the pointer. */
  function openMenu(ev: MouseEvent) {
    // Outside Ghost mode the menu is offered as it is in it; picking an item that changes the
    // diagram or asks Kiro turns Ghost mode on first. Right-clicking alone never does.
    const off = !host.file();
    const f = host.file() ?? host.drawable();
    if (!f) return;
    closeRing();
    const id = (ev.target as Element).closest('.node')?.getAttribute('data-id') ?? null;
    const g = id ? ghostAt(f.name, id) : null;
    const e = id && !g ? f.model.elements.find((x) => x.id === id) : undefined;
    // The fourth entry marks an item that works without Ghost mode.
    const items: Array<[string, string, () => void, boolean?] | null> = [];
    if (g) {
      items.push(['Keep', 'Tab', () => keep(f.name, g.unit, [g.key])],
        ['Edit, then keep', 'Dbl-click', () => openEditor(id!)],
        ['Drop', 'Esc', () => drop(f.name, g.unit, [g.key])]);
    } else if (e) {
      host.mark(e.id);
      // One ask for what comes next: Kiro adds up to three blocks, with their links.
      items.push(['Propose next blocks', 'K', () => void ask('next')],
        e.detail ? [/\.(state|seq|activity)$/.test(e.detail) ? 'Open behaviour view' : 'Open inner diagram', '▸', () => host.openInner(e.detail!), true]
          : [host.innerKind(e.id) === 'behaviour' ? 'Generate behaviour views' : 'Generate inner diagram', '✦ Kiro', () => drawInside(e.id), true],
        // Everything else Kiro can draw inside (several blocks, all levels, again over what is there) is one
        // dialog, its choices said there: four items here (regenerate, what is missing, all of it again,
        // several) read as four different things to choose between before knowing what each did.
        ['Generate…', 'options', () => openInnerPicker(e.id), true],
        null,
        ['Edit', 'Dbl-click', () => openEditor(e.id)],
        ['Copy', 'Ctrl+C', () => { copy(); }],
        ['Duplicate', 'Ctrl+D', () => { if (copy()) paste(true); }],
        null,
        [e.status === 'approved' || e.status === 'modified' ? 'Delete (taken out on Approve)' : 'Delete', 'Del', () => deleteBlock(e.id)]);
    } else {
      if (clip) items.push([`Paste ${clip.name}`, 'Ctrl+V', () => { pointer = { x: ev.clientX, y: ev.clientY, at: Date.now() }; paste(); }]);
      items.push(['Ask Kiro for a review', 'R', () => void ask('review')],
        ['Generate…', 'options', () => openInnerPicker(), true]);
    }
    menu.replaceChildren(...items.map((it) => {
      if (!it) return div('gMenuSep');
      const [text, key, act, plain] = it;
      const run = off && !plain ? () => { if (host.enterGhost()) act(); } : act;
      const b = button('gMenuItem', '');
      b.setAttribute('role', 'menuitem');
      b.append(span('', text), span('gMenuKey', key));
      b.addEventListener('click', () => { closeMenu(); run(); });
      return b;
    }));
    if (off) menu.prepend(div('gMenuNote', 'Editing turns Ghost mode on'));
    menu.hidden = false;
    const pane = host.pane.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(ev.clientX - pane.left, pane.width - menu.offsetWidth - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(ev.clientY - pane.top, pane.height - menu.offsetHeight - 6))}px`;
    (menu.querySelector<HTMLButtonElement>('.gMenuItem'))?.focus();
  }
  function closeMenu() { menu.hidden = true; }
  // A press anywhere outside it closes the menu. With Ghost mode off it can still be open (a
  // right-click on a block), and then no press on the canvas reaches Ghost mode to close it.
  document.addEventListener('pointerdown', (ev) => {
    if (!menu.hidden && !(ev.target instanceof Node && menu.contains(ev.target))) closeMenu();
  }, true);
  host.svg.addEventListener('contextmenu', (ev) => {
    // Outside Ghost mode, a block of a diagram that can be drawn on has the same menu (see openMenu).
    if (!host.file() && !((ev.target as Element).closest('.node') && host.drawable())) return;
    ev.preventDefault();
    openMenu(ev);
  });
  menu.addEventListener('keydown', (ev) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('.gMenuItem')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'Escape') { ev.preventDefault(); closeMenu(); }
    if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    ev.stopPropagation();
  });

  /** Delete: a block of the reviewer's goes; an approved one is taken out until Approve. */
  function deleteBlock(id: string) {
    const f = host.file();
    if (!f) return;
    remember(f.name, f.model);
    const e = f.model.elements.find((x) => x.id === id);
    host.select(null);
    host.setModel(deleteElement(f.model, id));
    if (e) say(e.status === 'approved' || e.status === 'modified' ? `${e.name} is taken out: Approve removes it.` : `Deleted ${e.name}. Ctrl+Z brings it back.`);
  }

  // ------------------------------------------------------------ placing blocks
  /** Adds a block of the reviewer's, where it was dropped, linked to `from` when there is one. */
  function addBlock(kind: ElementKind, subtype: string | undefined, name: string, at: { x: number; y: number } | null,
    from?: { id: string; dir: 'in' | 'out' }, desc = ''): string | null {
    const f = host.file();
    if (!f) return null;
    remember(f.name, f.model);
    const ids = new Set(f.model.elements.map((e) => e.id));
    let m = addElement(f.model, name, kind, { ...(subtype ? { subtype } : {}), ...(desc ? { desc } : {}) });
    const id = m.elements.find((e) => !ids.has(e.id))?.id;
    if (!id) return null;
    if (from) m = from.dir === 'in' ? addLink(m, id, from.id) : addLink(m, from.id, id);
    if (at) host.pin(id, at.x, at.y);
    host.setModel(m, id);
    return id;
  }
  function placeNew(kind: ElementKind, subtype: string | undefined, x: number, y: number) {
    const sub = subtype ?? firstSubtype(pack, kind);
    const id = addBlock(kind, sub, `New ${sub ?? pack.names[kind]}`, { x, y });
    if (id) requestAnimationFrame(() => openEditor(id, true));
  }

  // ------------------------------------------------------------ copy and paste
  /** Ctrl+C on a selected block: what it is and where, kept in the page so it pastes into any diagram. */
  function copy(): boolean {
    const f = host.file();
    const id = host.selected();
    const e = id ? f?.model.elements.find((x) => x.id === id) : undefined;
    if (!f || !e) return false;
    const at = host.positionOf(e.id);
    clip = { kind: e.kind, ...(e.subtype ? { subtype: e.subtype } : {}), name: e.name, desc: e.desc, ...(at ? { at } : {}), pasted: 0 };
    say(`Copied ${e.name}. Ctrl+V pastes it where the pointer is.`);
    return true;
  }
  /** A name no block of the diagram has yet: `Update Manager 2`, `3`, … */
  function freshName(m: Model, name: string): string {
    const taken = new Set(m.elements.map((e) => e.name.trim().toLowerCase()));
    const base = name.replace(/\s+\d+$/, '');
    for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
  }
  /** Ctrl+V: the copied block, under the pointer when it is over the canvas, else beside the original (always, for Ctrl+D). */
  function paste(beside = false): boolean {
    const f = host.file();
    if (!f || !clip) return false;
    clip.pasted++;
    const step = 32 * clip.pasted;
    const id = addBlock(clip.kind, clip.subtype, freshName(f.model, clip.name), null, undefined, clip.desc);
    if (!id) return true;
    const here = !beside && pointer && Date.now() - pointer.at < 60_000 ? host.clientToSvg(pointer.x, pointer.y) : null;
    host.place(id, here ? { x: here.x - 80, y: here.y - 28 } : { x: (clip.at?.x ?? 40) + step, y: (clip.at?.y ?? 40) + step });
    host.redraw();
    return true;
  }

  // ------------------------------------------------------------ editor
  let editing: { id: string; fresh: boolean; kind: ElementKind; subtype?: string } | null = null;
  function openEditor(id: string, fresh = false) {
    const f = host.file();
    if (!f) return;
    const e = decorate(f.name, f.model).elements.find((x) => x.id === id);
    if (!e) return;
    clearTimeout(tapTimer);
    closeRing();
    editing = { id, fresh, kind: e.kind, ...(e.subtype ? { subtype: e.subtype } : {}) };
    const g = ghostAt(f.name, id);
    editor.replaceChildren();
    editor.append(div(`gEdHead${g ? ' kiro' : ''}`, g ? '✦ Kiro · edit before keeping' : fresh ? 'Name the new block' : 'Edit block'));
    const input = document.createElement('input');
    input.type = 'text';
    input.value = e.name;
    input.setAttribute('aria-label', 'Block name');
    editor.append(input);
    const kinds = div('gEdKinds');
    const subs = div('gEdSubs');
    const relabel = (was: string) => { if (input.value === was) input.value = `New ${editing!.subtype ?? pack.names[editing!.kind]}`; };
    const drawPick = () => {
      kinds.replaceChildren(...KINDS.map((k) => {
        const b = button('', '', coreName(k));
        b.append(swatch(k), span('', pack.names[k]));
        b.setAttribute('aria-pressed', String(editing!.kind === k));
        b.addEventListener('click', () => {
          const was = `New ${editing!.subtype ?? pack.names[editing!.kind]}`;
          editing!.kind = k;
          const s = firstSubtype(pack, k);
          if (s) editing!.subtype = s; else delete editing!.subtype;
          relabel(was);
          drawPick();
        });
        return b;
      }));
      subs.replaceChildren(...(pack.subtypes[editing!.kind] ?? []).map((s) => {
        const b = button('', s);
        b.setAttribute('aria-pressed', String(editing!.subtype === s));
        b.addEventListener('click', () => {
          const was = `New ${editing!.subtype ?? pack.names[editing!.kind]}`;
          if (editing!.subtype === s) delete editing!.subtype; else editing!.subtype = s;
          relabel(was);
          drawPick();
        });
        return b;
      }));
    };
    drawPick();
    editor.append(kinds, subs);
    if (g && e.desc) editor.append(div('gEdWhy', e.desc));
    const row = div('gEdBtns');
    const cancel = button('', 'Cancel');
    const save = button('primary', g ? 'Keep with edits' : fresh ? 'Place' : 'Save');
    row.append(cancel, save);
    editor.append(row);
    cancel.addEventListener('click', () => closeEditor(false, input.value));
    save.addEventListener('click', () => closeEditor(true, input.value));
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); closeEditor(true, input.value); }
      if (ev.key === 'Escape') { ev.preventDefault(); closeEditor(false, input.value); }
      ev.stopPropagation();
    });
    editor.hidden = false;
    placePopover(editor, id);
    input.focus();
    input.select();
  }
  function closeEditor(save: boolean, value: string) {
    if (!editing || editor.hidden) return;
    editor.hidden = true;
    const { id, fresh, kind, subtype } = editing;
    editing = null;
    const f = host.file();
    if (!f) return;
    const name = value.trim();
    if (!save) return;
    const g = ghostAt(f.name, id);
    if (g) {
      const b = g.unit.blocks.find((x) => x.key === g.key)!;
      const changed = (!!name && name !== b.name) || kind !== b.kind || subtype !== b.subtype;
      if (b.ref) {
        // A Kiro block is in the model: the edit is made there, then it stops being a ghost.
        let m = f.model;
        if (name && name !== b.name) m = rename(m, b.ref, name);
        m = setKind(m, b.ref, kind, subtype);
        if (m !== f.model) host.setModel(m);
      }
      const next: GhostUnit = { ...g.unit, blocks: g.unit.blocks.map((x) => (x.key === g.key
        ? { ...x, name: name || x.name, kind, subtype, edited: changed } : x)) };
      setUnit(f.name, next);
      keep(f.name, next, [g.key]);
      return;
    }
    const e = f.model.elements.find((x) => x.id === id);
    if (!e) return;
    let m = f.model;
    if (name && name !== e.name) m = rename(m, id, name);
    m = setKind(m, id, kind, subtype);
    if (m !== f.model) { remember(f.name, f.model); host.setModel(m); }
    if (fresh) host.redraw();
  }

  /** Puts a popover under (or over) a block on the canvas, inside the pane. */
  function placePopover(pop: HTMLElement, id: string) {
    const node = host.svg.querySelector(`g[data-id="${CSS.escape(id)}"]`);
    const pane = host.pane.getBoundingClientRect();
    const r = node?.getBoundingClientRect() ?? { left: pane.left + pane.width / 2, bottom: pane.top + pane.height / 2, top: pane.top + pane.height / 2 };
    const w = pop.offsetWidth, h = pop.offsetHeight;
    const left = Math.max(8, Math.min(r.left - pane.left, pane.width - w - 8));
    let top = r.bottom - pane.top + 10;
    if (top + h > pane.height - 8) top = Math.max(8, r.top - pane.top - h - 10);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  // ------------------------------------------------------------ ring of kinds
  let ringAt: { from: string; x: number; y: number } | null = null;
  function openRing(from: string, x: number, y: number) {
    const f = host.file();
    if (!f) return;
    ringAt = { from, x, y };
    const pane = host.pane.getBoundingClientRect();
    const rx = Math.max(70, Math.min(118, pane.width / 2 - 80));
    ring.style.left = `${Math.max(rx + 62, Math.min(x - pane.left, pane.width - rx - 62))}px`;
    ring.style.top = `${Math.max(100, Math.min(y - pane.top, pane.height - 100))}px`;
    const hole = div('gHole');
    hole.append(span('', 'From'), bold(f.model.elements.find((e) => e.id === from)?.name ?? ''), span('', 'pick a block'));
    ring.replaceChildren(hole);
    const angles = [-90, -30, 30, 90, 150, 210];
    KINDS.forEach((k, i) => {
      const a = (angles[i]! * Math.PI) / 180;
      const b = button('gRb', '');
      b.style.setProperty('--dx', `${Math.round(Math.cos(a) * rx)}px`);
      b.style.setProperty('--dy', `${Math.round(Math.sin(a) * 76)}px`);
      b.append(swatch(k), span('', pack.names[k]));
      b.addEventListener('click', () => {
        const at = ringAt;
        closeRing();
        if (!at) return;
        const sub = firstSubtype(pack, k);
        const id = addBlock(k, sub, `New ${sub ?? pack.names[k]}`, { x: at.x, y: at.y }, { id: at.from, dir: 'out' });
        if (id) requestAnimationFrame(() => openEditor(id, true));
      });
      ring.append(b);
    });
    ring.hidden = false;
    ring.querySelector<HTMLButtonElement>('.gRb')?.focus();
  }
  function closeRing() { ring.hidden = true; ringAt = null; }

  // ------------------------------------------------------------ the left panel's tabs
  function drawTabs() {
    const f = host.file();
    const ghosts = f ? openUnits(f.name).length : 0;
    // Draw and Kiro share one tab for now: the elements first, Kiro under them.
    host.tabs.replaceChildren(...([['files', 'Files'], ['draw', 'Draw · Kiro']] as Array<[Tab, string]>).map(([id, text]) => {
      const b = button(`lTab${id !== 'files' ? ' g' : ''}${tab === id ? ' on' : ''}`, text);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(tab === id));
      if (id === 'draw' && (asking || ghosts)) b.append(span('lTabN', asking ? '…' : String(ghosts)));
      b.addEventListener('click', () => { if (id === 'draw') cliRowEl = null; tab = id; redrawUi(); });
      return b;
    }));
    host.showFiles(tab === 'files');
    drawPane.hidden = tab !== 'draw';
    kiroPane.hidden = tab !== 'draw';
  }

  function drawDraw() {
    const f = host.file();
    drawPane.replaceChildren();
    if (tab !== 'draw') return;
    if (!f) { drawPane.append(div('gEmpty', 'This diagram cannot be drawn on. Open a component diagram from Files, or start a new one.')); return; }
    const head = div('gTitle');
    head.append(span('', 'Elements'), span('gTitleNote', 'drag or click'));
    const sel = document.createElement('select');
    sel.className = 'gPack';
    sel.setAttribute('aria-label', 'Element pack');
    for (const p of Object.values(PACKS)) { const o = document.createElement('option'); o.value = p.id; o.textContent = p.label; sel.append(o); }
    sel.value = pack.id;
    sel.addEventListener('change', () => { if (isPackId(sel.value)) void choosePack(sel.value); });
    drawPane.append(head, sel);
    if (!packSaved && packReason) drawPane.append(div('gPackWhy', `✦ Picked for this repo: ${packReason}`));
    const waitingKinds = new Set(openUnits(f.name).flatMap((u) => pendingOf(u).map((b) => b.kind)));
    const list = div('gList');
    KINDS.forEach((k, i) => {
      const row = div('gRow');
      const item = button(`gItem${armed?.kind === k && !armed.subtype ? ' armed' : ''}`, '',
        waitingKinds.has(k) ? `A suggested ${pack.names[k]} is waiting on the canvas` : 'Drag onto the canvas, or click and then click the canvas');
      item.dataset['kind'] = k;
      const lbl = span('gLbl');
      lbl.append(span('', pack.names[k]));
      if (pack.id !== 'generic') lbl.append(span('gCore', coreName(k)));
      const count = f.model.elements.filter((e) => e.kind === k && e.status !== 'removed').length;
      item.append(swatch(k), lbl, span('gKey', String(i + 1)), span(`gCnt${count ? '' : ' zero'}`, String(count)));
      if (waitingKinds.has(k)) item.append(span('gWait', '✦'));
      row.append(item);
      const subs = pack.subtypes[k] ?? [];
      if (subs.length) {
        const more = button('gMore', '›', `${pack.names[k]} types`);
        more.setAttribute('aria-expanded', String(openSubs === k));
        more.addEventListener('click', () => { openSubs = openSubs === k ? null : k; drawDraw(); });
        row.append(more);
      }
      list.append(row);
      if (openSubs === k) {
        const box = div('gSubs');
        for (const s of subs) {
          const b = button(`gItem sub${armed?.kind === k && armed.subtype === s ? ' armed' : ''}`, '');
          b.dataset['kind'] = k;
          b.dataset['sub'] = s;
          b.append(swatch(k), span('gLbl', s));
          box.append(b);
        }
        list.append(box);
      }
    });
    drawPane.append(list);
  }

  function drawKiro() {
    const f = host.file();
    kiroPane.replaceChildren();
    if (tab !== 'draw') return;
    if (!f) { kiroPane.append(div('gEmpty', 'Kiro suggests blocks for a diagram you can draw on. Open one from Files, or start a new one.')); return; }
    // Kiro, compact: where requests go, how often it is asked, what it has cost, and the asks.
    cliRowEl ??= host.cliRow();
    kiroPane.append(div('gTitle', 'Kiro'), cliRowEl);
    const seg = div('gSeg');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', 'Suggestion mode');
    for (const [m, text] of [['auto', 'Auto'], ['manual', 'Manual']] as const) {
      const b = button('', text, MODE_NOTE[m]);
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(mode === m));
      b.addEventListener('click', () => {
        mode = m;
        try { localStorage.setItem('doppel.ghostMode', m); } catch { /* fine */ }
        if (dueForCheck(budget, budgetMode(mode))) armPause(); else { clearTimeout(pauseTimer); pauseAt = 0; }
        host.redraw();
      });
      seg.append(b);
    }
    const modeNote = div('gNote', MODE_SHORT[mode]);
    modeNote.title = MODE_NOTE[mode];
    kiroPane.append(seg, modeNote);

    // The budget on one line: calls against the session guide, and what the next check waits for.
    const meter = div('gBudget');
    meter.title = `Kiro calls this session, against a guide of ${SESSION_LIMIT}. An explicit ask is always sent.`;
    const line = div('gBl');
    const calls = span('');
    calls.append('Calls ', bold(`${budget.calls}/${SESSION_LIMIT}`));
    line.append(calls, asking ? working('Kiro working…') : span('gBlNext', mode === 'auto' && pauseAt ? `check in ${Math.max(0, Math.ceil((pauseAt - Date.now()) / 1000))} s`
        : mode === 'auto' ? `${Math.min(budget.changed.length, BATCH)}/${BATCH} changes`
          : `${budget.changed.length} changed`));
    const barEl = div('gBar');
    const fill = document.createElement('i');
    fill.style.width = `${Math.min(100, (budget.calls / SESSION_LIMIT) * 100)}%`;
    barEl.append(fill);
    meter.append(line, barEl);
    kiroPane.append(meter);

    const asks = div('gAsks2');
    const askNext = button('gBtn', '', 'Kiro proposes up to 3 blocks that come next from the selected block, with their links (K)');
    askNext.append(span('', 'Propose next blocks'), kbd('K'));
    askNext.addEventListener('click', () => void ask('next'));
    const askReview = button('gBtn', '', 'Ask Kiro to review this diagram (R)');
    askReview.append(span('', 'Review'), kbd('R'));
    askReview.addEventListener('click', () => void ask('review'));
    asks.append(askNext, askReview);
    kiroPane.append(asks);
    if (note) kiroPane.append(div('gKnote', note));

    // What was suggested here, and what the reviewer kept or dropped.
    const head = div('gTitle');
    head.append(span('', 'History'), span('gTitleNote', 'kept and dropped'));
    kiroPane.append(head);
    const done = unitsOf(f.name).filter((u) => !isOpen(u)).reverse();
    if (!done.length) kiroPane.append(div('gNote', 'Nothing decided here yet.'));
    for (const u of done) {
      const card = div('gHistCard');
      const kept = u.blocks.filter((b) => b.state === 'kept').length;
      const t = div('gHistTop');
      t.append(span('gPill', `✦ Kiro · ${u.id}`), bold(u.title), span('gWhy', `kept ${kept} of ${u.blocks.length}`));
      card.append(t);
      for (const b of u.blocks) {
        const li = div(`gHistItem ${b.state}`);
        li.append(swatch(b.kind), span('', `${b.name}${b.edited ? ' (edited)' : ''}`), span('gWhy', b.state));
        card.append(li);
      }
      kiroPane.append(card);
    }
  }

  // ------------------------------------------------------------ the header and the info bar
  /** The diagram's name in the header: a new one can be renamed (its file with it); and where it is saved. */
  /**
   * The right of the tab row, for the open draft: its brief, what Kiro is doing, and ⋯. Its name and
   * whether it is saved are on its tab (main.ts), so the header keeps to the page's own controls.
   */
  function drawHead() {
    const f = host.file();
    const s = host.saved();
    host.head.replaceChildren();
    if (!f || !s) return;
    // The brief, in a line: what the diagram is for. Opens it to read or change.
    if (f.model.brief || f.model.elements.length) {
      const first = f.model.brief?.split('\n').find(Boolean) ?? '';
      const chip = button('gBrief', '', f.model.brief ? `Brief:\n${f.model.brief}\n\nClick to edit it` : 'Write down what this diagram is for: Kiro reads it with every request');
      chip.append(bold('Brief'), span('gBriefText', first || '+ add'));
      chip.addEventListener('click', () => { editingBrief = true; redrawUi(); });
      host.head.append(chip);
    }
    if (asking) host.head.append(working(asking.inner ? `✦ Drawing ${asking.inner.views ? 'the behaviour of' : 'inside'} ${asking.label.replace(/^(Inside|Behaviour of) /, '')}` : '✦ Kiro is working…'));
    // Deleting the draft, asked here rather than in a dialog: a new diagram is gone with it; a
    // working copy only takes the changes away, and the approved diagram shows again as it was.
    const what = s.renamable ? 'Delete draft' : 'Discard changes';
    if (confirming) {
      const sure = button('gDel sure', `${what}?`, `Delete ${s.path}`);
      sure.addEventListener('click', async () => { confirming = false; await host.discard(); });
      const keep = button('gDelNo', 'Keep');
      keep.addEventListener('click', () => { confirming = false; drawHead(); });
      host.head.append(sure, keep);
      return;
    }
    if (!s.renamable && !s.started) return; // an approved diagram not changed yet: nothing to rename or delete
    const more = button('gMore', '⋯', 'More for this draft');
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', String(moreOpen));
    more.addEventListener('click', () => { moreOpen = !moreOpen; drawHead(); });
    host.head.append(more);
    if (!moreOpen) return;
    const list = div('gMoreMenu');
    list.setAttribute('role', 'menu');
    const item = (text: string, tip: string, run: () => void, cls = '') => {
      const b = button(`gMenuItem${cls}`, text, tip);
      b.setAttribute('role', 'menuitem');
      b.addEventListener('click', () => { moreOpen = false; run(); });
      list.append(b);
    };
    if (s.renamable) item('Rename', 'Rename this diagram: its file is renamed with it', () => { drawHead(); host.renameInTab(); });
    if (s.started) item(`${what}…`, s.renamable ? `Delete ${s.path}: this new diagram is gone`
      : `Delete ${s.path}: your changes go, and the approved diagram stays as it is`, () => { confirming = true; drawHead(); }, ' danger');
    host.head.append(list);
  }
  // A press anywhere else closes ⋯.
  document.addEventListener('pointerdown', (ev) => {
    if (moreOpen && !(ev.target instanceof Element && ev.target.closest('.gMore, .gMoreMenu'))) { moreOpen = false; drawHead(); }
  }, true);

  function drawHud() {
    const f = host.file();
    host.hud.replaceChildren();
    host.hud.classList.remove('gAsk');
    if (!f) return;
    const line = div('gWhyLine');
    const u = focused(f.name);
    if (u) {
      // A question waits for the reviewer: keep or drop. It flashes, so it is not missed while they draw.
      host.hud.classList.add('gAsk');
      const open = openUnits(f.name);
      const many = pendingOf(u).length > 1;
      const first = pendingOf(u)[0]!;
      line.append(span('gPill', `✦ Kiro · ${u.id}`),
        bold(many ? u.title : `${kindLabel(pack, first.kind, first.subtype)} · ${first.name}`),
        span('gWhy', many ? u.why : first.why || u.why));
      host.hud.append(line);
      if (many) {
        const items = div('gItems');
        for (const b of pendingOf(u)) items.append(span('', `+ ${kindLabel(pack, b.kind, b.subtype)} ${b.name}`));
        host.hud.append(items);
      }
      const keys = div('gKeys');
      const k = (key: string, text: string) => { const s = span(''); s.append(kbd(key), ` ${text}`); keys.append(s); };
      k('Tab', many ? `keep all ${pendingOf(u).length}` : 'or tap to keep');
      keys.append(span('', many ? 'tap one block to keep just it' : 'double-click to edit first'));
      k('Shift+Tab', `next (${open.indexOf(u) + 1} of ${open.length})`);
      k('Esc', many ? 'drop all' : 'drop');
      host.hud.append(keys);
      return;
    }
    if (asking) line.append(span('gPill', '✦ Kiro'), span('gWhy', `Working on “${asking.label}”. Its answer appears here as ghosts.`), working(''));
    else if (!f.model.elements.length) line.append(span('gWhy', 'Drag an element from Draw onto the canvas, or press 1–6 and click the canvas, to start drawing.'));
    else line.append(span('gWhy', mode === 'manual'
      ? "Manual: right-click a block and choose Propose next blocks. Drag from one of a block's dots to link it."
      : "Drag from one of a block's dots to link it or add the next block. Right-click a block for more."));
    host.hud.append(line);
  }

  function redrawUi() { drawTabs(); drawDraw(); drawKiro(); drawHead(); drawHud(); drawStart(); }

  /**
   * The start screen: a new, empty diagram opens on "What are you building?", to write the idea
   * down before drawing. Kiro sketches the top level from it; or the reviewer starts blank. The
   * same card edits the brief later, from the header.
   */
  function drawStart() {
    const f = host.file();
    const s = host.saved();
    const fresh = !!f && !!s?.renamable && !f.model.elements.length && !blank.has(f.name);
    const show = !!f && (editingBrief || fresh);
    startEl.hidden = !show;
    if (!show || !f) { startEl.replaceChildren(); return; }
    // Typing: a redraw must not take the text or the caret away.
    if (startEl.contains(document.activeElement) && startEl.dataset['file'] === f.name && startEl.dataset['busy'] === String(!!asking)) return;
    startEl.dataset['file'] = f.name;
    startEl.dataset['busy'] = String(!!asking);
    const card = div('gStartCard');
    const sketching = asking?.file === f.name && !asking.inner;
    card.append(div('gStartTitle', editingBrief && !fresh ? 'What is this diagram for?' : 'What are you building?'),
      div('gStartSub', fresh
        ? 'Jot the idea down first, in any order. Kiro turns it into numbered requirements and sketches the top level from them, as ghosts you keep or drop, as Spec mode would. The brief stays with the draft, so later requests use it too.'
        : 'The brief is kept in the draft, and Kiro reads it with every request.'));
    const text = document.createElement('textarea');
    text.className = 'gStartText';
    text.rows = 7;
    text.value = f.model.brief ?? '';
    text.placeholder = 'Remote unlock from the phone app\n- under 3 s from tap to unlocked\n- must reuse the central gateway\n- not now: key sharing';
    text.setAttribute('aria-label', 'Your idea');
    text.disabled = sketching;
    const chips = div('gStartChips');
    for (const c of ['Who uses it', 'Must have', 'Talks to', 'Limits', 'Not now']) {
      const b = button('gStartChip', `+ ${c}`, `Add a "${c}" line`);
      b.addEventListener('click', () => {
        text.value = `${text.value.trimEnd()}${text.value.trim() ? '\n' : ''}${c}: `;
        text.focus();
        text.setSelectionRange(text.value.length, text.value.length);
      });
      chips.append(b);
    }
    const row = div('gStartRow');
    if (sketching) row.append(working('✦ Kiro is sketching from your brief…'));
    else {
      const go = button('gStartGo', '✦ Sketch with Kiro', 'Kiro writes the requirements from this brief and sketches the top level: up to 10 blocks (8 or fewer is best), each with the requirements it serves');
      go.addEventListener('click', () => {
        if (!text.value.trim()) { say('Write a line or two first.'); text.focus(); return; }
        void sketch(text.value);
      });
      if (fresh || !f.model.elements.length) row.append(go);
      if (editingBrief) {
        const save = button(fresh ? 'gStartAlt' : 'gStartGo', 'Save brief');
        save.addEventListener('click', () => {
          editingBrief = false;
          const brief = text.value.trim();
          if (brief !== (f.model.brief ?? '')) host.setModel({ ...f.model, ...(brief ? { brief } : { brief: undefined }) });
          redrawUi();
        });
        const cancel = button('gStartAlt', 'Cancel');
        cancel.addEventListener('click', () => { editingBrief = false; redrawUi(); });
        row.append(save, cancel);
      } else {
        const none = button('gStartAlt', 'Start blank', 'Draw without a brief; add one later from the header');
        none.addEventListener('click', () => { blank.add(f.name); redrawUi(); });
        row.append(none);
      }
    }
    card.append(text, chips, row);
    startEl.replaceChildren(card);
  }

  // Dragging from the palette: a press that moves becomes a block where it is let go; one that does
  // not arms that kind for the next click on the canvas.
  let dockDrag: { kind: ElementKind; subtype?: string; x: number; y: number; moved: boolean } | null = null;
  drawPane.addEventListener('pointerdown', (ev) => {
    const b = (ev.target as Element).closest<HTMLElement>('.gItem');
    if (!b) return;
    dockDrag = { kind: b.dataset['kind'] as ElementKind, ...(b.dataset['sub'] ? { subtype: b.dataset['sub'] } : {}), x: ev.clientX, y: ev.clientY, moved: false };
  });
  window.addEventListener('pointermove', (ev) => {
    if (!dockDrag) return;
    if (!dockDrag.moved && Math.hypot(ev.clientX - dockDrag.x, ev.clientY - dockDrag.y) < 8) return;
    dockDrag.moved = true;
    floatEl.hidden = false;
    floatEl.className = `ghostFloat k-${dockDrag.kind}`;
    floatEl.textContent = dockDrag.subtype ?? pack.names[dockDrag.kind];
    floatEl.style.left = `${ev.clientX}px`;
    floatEl.style.top = `${ev.clientY}px`;
  });
  window.addEventListener('pointerup', (ev) => {
    if (!dockDrag) return;
    const d = dockDrag;
    dockDrag = null;
    floatEl.hidden = true;
    if (!d.moved) {
      armed = armed && armed.kind === d.kind && armed.subtype === d.subtype ? null : { kind: d.kind, ...(d.subtype ? { subtype: d.subtype } : {}) };
      host.redraw();
      return;
    }
    const r = host.svg.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return;
    placeNew(d.kind, d.subtype, ev.clientX, ev.clientY);
  });

  // ------------------------------------------------------------ the decorated model
  function decorate(name: string, m: Model): Model {
    const open = openUnits(name);
    if (!open.length) return m;
    return withGhosts(m, open, focused(name)?.id ?? null);
  }

  return {
    load: loadPack,

    /** The model the canvas should draw for this diagram: the real one, plus its ghosts. */
    decorate,

    /** Ghost mode was switched on: it opens on Draw, the toolbox. */
    opened() { tab = 'draw'; cliRowEl = null; editingBrief = false; moreOpen = false; confirming = false; },

    /** A new diagram was just made: its name is ready to type. */
    nameNew() { requestAnimationFrame(() => host.renameInTab()); },

    /** Whether a canvas id is a ghost, which a press keeps rather than selects. */
    isGhost(id: string): boolean { const f = host.file(); return !!f && !!ghostAt(f.name, id); },

    /** A press on a ghost: kept on release, unless a double-click (edit) follows. */
    press(id: string, ev: PointerEvent) {
      ev.preventDefault();
      const f = host.file();
      if (!f) return;
      const g = ghostAt(f.name, id);
      if (!g) return;
      focus.set(f.name, g.unit.id);
      const up = () => {
        window.removeEventListener('pointerup', up);
        clearTimeout(tapTimer);
        tapTimer = window.setTimeout(() => { const again = ghostAt(f.name, id); if (again) keep(f.name, again.unit, [again.key]); }, 280);
      };
      window.addEventListener('pointerup', up);
      host.redraw();
    },

    /** A double-click on a block: edit it here (name, kind, subtype). */
    edit(id: string): boolean {
      if (!host.file()) return false;
      openEditor(id);
      return true;
    },

    /** A drag from a block's dot: to another block links them, into empty space opens the ring. */
    linkStart(id: string, ev: PointerEvent) {
      ev.preventDefault();
      const fromDot = dotEnd(ev.target as Element);
      const start = host.clientToSvg(ev.clientX, ev.clientY);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('class', 'ghostLinkLine');
      for (const [k, v] of [['x1', start.x], ['y1', start.y], ['x2', start.x], ['y2', start.y]] as const) line.setAttribute(k, String(v));
      host.svg.append(line);
      const from = { x: ev.clientX, y: ev.clientY };
      const move = (e: PointerEvent) => {
        const p = host.clientToSvg(e.clientX, e.clientY);
        line.setAttribute('x2', String(p.x));
        line.setAttribute('y2', String(p.y));
      };
      const up = (e: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        line.remove();
        const f = host.file();
        if (!f) return;
        const under = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
        const node = under?.closest('.node') ?? null;
        const hit = node?.getAttribute('data-id');
        if (hit && hit !== id) {
          const g = ghostAt(f.name, hit);
          let to = hit;
          if (g) {
            keep(f.name, g.unit, [g.key]);
            const kept = unitsOf(f.name).find((u) => u.id === g.unit.id)?.blocks.find((b) => b.key === g.key);
            if (!kept?.ref) return;
            to = kept.ref;
          }
          const now = host.file();
          if (!now) return;
          // Drawn dot to dot: both ends stay on the dots chosen, whatever the routing would pick.
          const toDot = g ? undefined : dotEnd(under?.closest('.linkdot') ?? null) ?? (node ? nearestDot(node, e.clientX, e.clientY) : undefined);
          host.pinEnds(id, to, { ...(fromDot ? { from: fromDot } : {}), ...(toDot ? { to: toDot } : {}) });
          const m = addLink(now.model, id, to);
          if (m !== now.model) { remember(now.name, now.model); host.setModel(m); } else host.redraw();
          return;
        }
        if (!hit && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 40) openRing(id, e.clientX, e.clientY);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },

    /**
     * A drag from the handle at one end of a line: let go on a point of the same block and that end
     * moves there, and stays; on another block, the link is moved to that block, its label kept.
     */
    endDrag(line: { from: string; to: string; links: number[]; end: 'from' | 'to'; anchor: { x: number; y: number } }, ev: PointerEvent) {
      ev.preventDefault();
      const f = host.file();
      if (!f) return;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      path.setAttribute('class', 'ghostLinkLine');
      const start = host.clientToSvg(ev.clientX, ev.clientY);
      for (const [k, v] of [['x1', line.anchor.x], ['y1', line.anchor.y], ['x2', start.x], ['y2', start.y]] as const) path.setAttribute(k, String(v));
      host.svg.append(path);
      const move = (e: PointerEvent) => {
        const p = host.clientToSvg(e.clientX, e.clientY);
        path.setAttribute('x2', String(p.x));
        path.setAttribute('y2', String(p.y));
      };
      const up = (e: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        path.remove();
        const now = host.file();
        if (!now) return;
        const under = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
        const node = under?.closest('.node') ?? null;
        const target = node?.getAttribute('data-id');
        if (!target || ghostAt(now.name, target)) return;
        const dot = dotEnd(under?.closest('.linkdot') ?? null) ?? nearestDot(node!, e.clientX, e.clientY);
        const current = line[line.end];
        if (target === current) {
          // The same block: only the point changes, and it stays there.
          if (dot) { host.pinEnds(line.from, line.to, { [line.end]: dot }); host.redraw(); }
          return;
        }
        // Another block: the link moves there. One link a line; a merged line is left as it is.
        if (line.links.length !== 1 || target === line[line.end === 'from' ? 'to' : 'from']) { say('That line draws more than one link: move its ends on the same block only.'); return; }
        remember(now.name, now.model);
        host.relink(line.links[0]!, line.end, target, dot);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },

    /** A press on empty canvas places the armed kind there, at once. True when it did. */
    canvasClick(ev: MouseEvent): boolean {
      if (!armed || !host.file()) return false;
      const a = armed;
      armed = null;
      placeNew(a.kind, a.subtype, ev.clientX, ev.clientY);
      return true;
    },

    /**
     * The page changed the diagram (any edit, a kept ghost included): what changed is noted for the
     * budget, and Smart mode starts waiting for a pause once enough has.
     */
    edited(before: Model, after: Model) {
      const was = new Map(before.elements.map((e) => [e.id, e] as const));
      const what: string[] = [];
      for (const e of after.elements) {
        const o = was.get(e.id);
        if (!o || o.name !== e.name || o.kind !== e.kind || o.subtype !== e.subtype || o.desc !== e.desc) what.push(e.name);
      }
      const links = new Set(before.links.map((l) => `${l.from}>${l.to}`));
      for (const l of after.links) if (!links.has(`${l.from}>${l.to}`)) what.push(after.elements.find((e) => e.id === l.from)?.name ?? l.from);
      afterChange([...new Set(what)]);
    },

    /**
     * The project was read again. Kiro's answer to the last ask, if it has arrived, becomes one
     * ghost unit: every block it added to the draft, to keep or drop.
     */
    reloaded(files: ReadonlyArray<{ name: string; model: Model }>) {
      if (!asking) return;
      // Behaviour views are files of their own, not blocks in a draft: any of them there is the answer.
      if (asking.inner?.views) {
        const base = `${asking.file}.`;
        // Beside the block's file (`sensors.state.md`), or in the folder named for it (`sensors/gps-feed.seq.md`):
        // Kiro writes either, and both are where the tree looks for a block's views.
        const was = asking.inner.was;
        const got = files.filter((x) => (x.name.startsWith(base) || x.name.startsWith(`${asking!.file}/`)) && BEHAVIOUR_VIEW.test(x.name)
          && (!was || was[x.name] !== (x as { text?: string }).text)).map((x) => x.name);
        if (!got.length) return;
        clearTimeout(askTimer);
        const inner = asking.inner;
        const who = asking.label.replace(/^Behaviour of /, '');
        asking = null;
        host.viewsDrawn(inner.parent, inner.block, got);
        note = `Kiro drew the behaviour of ${who}: ${got.map((n) => (n.split('/').pop() ?? n).replace(/\.md$/, '')).join(', ')}.`;
        host.toast(note);
        nextInner();
        return;
      }
      const f = files.find((x) => x.name === asking!.file);
      if (!f) return;
      const u = kiroUnit(`K${++seq}`, asking.label, asking.before, f.model);
      if (!u) {
        // The draft as it was: Kiro has not answered yet. Changed without a new block: it has, with nothing to add.
        if (said(f.model) !== said(asking.before)) {
          const was = asking.inner;
          if (was?.deep !== undefined) queueInside(f.name, f.model, was.deep + 1, !!was.force);
          stopWaiting(was?.force ? `Kiro redrew inside ${was.name.split('/').pop()}.` : 'Kiro changed the draft but proposed no new blocks.');
        }
        return;
      }
      clearTimeout(askTimer);
      const inner = asking.inner;
      asking = null;
      // What Kiro read from the block's own code is a map of what is there, for the reviewer to check their
      // understanding of the code against: its blocks are kept as they come (and can be opened for their own
      // behaviour at once). Only blocks drawn from an idea, with no code behind them, wait for a decision.
      const mapped = !!inner?.mapped;
      note = inner ? (mapped ? `Kiro mapped ${u.blocks.length} block(s) inside ${u.title.replace(/^Inside /, '')} from its code: open it to check them.`
        : `Kiro drew ${u.blocks.length} block(s) inside ${u.title.replace(/^Inside /, '')}: open it to keep or drop them.`)
        : `Kiro proposed ${u.blocks.length} block(s): ${u.title}.`;
      addUnit(f.name, u);
      if (mapped) setUnit(f.name, keepBlocks(f.model, u).unit); // kept, in the history
      else focus.set(f.name, u.id);
      // Generate everything inside: the blocks Kiro just mapped are drawn inside next, level by level.
      if (inner?.deep !== undefined && mapped) {
        const more = queueInside(f.name, f.model, inner.deep + 1, !!inner.force);
        if (more) note += ` Next, inside ${more} of them.`;
      }
      if (inner) host.toast(note);
      nextInner();
    },

    /** Whether Kiro is drawing inside a block of this diagram, or the block is waiting its turn. */
    inside(diagram: string, id: string): 'drawing' | 'queued' | null {
      if (asking?.inner?.parent === diagram && asking.inner.block === id) return 'drawing';
      return innerQueue.some((j) => j.parent === diagram && j.block === id) ? 'queued' : null;
    },

    /** A Kiro CLI took a prompt at `at` (cli-hook.mjs): if it is the ask being waited on, remember when. */
    cliTook(at: string) {
      const t = Date.parse(at);
      if (asking && !asking.tookAt && Number.isFinite(t) && t >= asking.at - 2000) asking.tookAt = t;
    },

    /**
     * A Kiro CLI finished a turn at `at`, saying `reply`. If that turn was the one answering the ask
     * being waited on, and no answer has come a few seconds on (a file written first is read first),
     * Kiro is done and drew nothing new: said at once, not after the wait runs out. A turn that ended
     * before the CLI took this ask is an earlier one's, and means nothing here.
     */
    cliStopped(at: string, reply: string) {
      const t = Date.parse(at);
      const mine = asking;
      if (!mine?.tookAt || !Number.isFinite(t) || t < mine.tookAt) return;
      const said = reply ? ` Kiro said: “${reply.length > 160 ? `${reply.slice(0, 157)}…` : reply}”` : ' Its reply in the CLI window says why.';
      window.setTimeout(() => {
        if (asking !== mine) return; // the answer came, or the ask was stopped or replaced
        const why = mine.inner?.views
          ? `Kiro finished and drew no new behaviour view of ${mine.label.replace(/^Behaviour of /, '')}.${said}`
          : `Kiro finished without adding anything to “${mine.label}”.${said}`;
        stopWaiting(why);
        host.toast(why);
      }, 4000);
    },

    /** The draft was renamed: its ghosts and decisions go with it. */
    renamed(from: string, to: string) {
      if (units.has(from)) { units.set(to, units.get(from)!); units.delete(from); }
      if (focus.has(from)) { focus.set(to, focus.get(from)!); focus.delete(from); }
      if (asking?.file === from) asking.file = to;
      if (asking?.inner?.parent === from) asking.inner.parent = to;
      for (const j of innerQueue) if (j.parent === from) j.parent = to;
      if (blank.delete(from)) blank.add(to);
      for (const u of undo) if (u.file === from) u.file = to;
    },

    /** Ctrl+Z: the last Ghost mode action. False when there is none, and the page undoes its own. */
    undo(): boolean {
      const f = host.file();
      const last = undo.at(-1);
      if (!f || !last || last.file !== f.name) return false;
      undo.pop();
      units.set(f.name, last.units);
      host.setModel(last.model);
      return true;
    },

    /** Keys while the canvas has them. True when Ghost mode used the key. */
    key(ev: KeyboardEvent): boolean {
      const f = host.file();
      if (!f || host.busyElsewhere()) return false;
      if (ev.target instanceof Element && ev.target.closest('input, textarea, select, [contenteditable]')) return false;
      active();
      if (!menu.hidden) { if (ev.key === 'Escape') { closeMenu(); return true; } return false; }
      if (!ring.hidden) { if (ev.key === 'Escape') { closeRing(); return true; } return false; }
      if (!editor.hidden) return false;
      const u = focused(f.name);
      if (ev.key === 'Tab' && u) { ev.preventDefault(); if (ev.shiftKey) nextUnit(f.name); else keep(f.name, u); return true; }
      if (ev.key === 'Escape') {
        if (armed) { armed = null; host.redraw(); return true; }
        if (u && !host.selected()) { drop(f.name, u); return true; }
        return false;
      }
      if ((ev.key === 'Delete' || ev.key === 'Backspace') && u && !host.selected()) { ev.preventDefault(); drop(f.name, u); return true; }
      if (ev.key === 'Delete' && host.selected() && f.model.elements.some((e) => e.id === host.selected())) { ev.preventDefault(); deleteBlock(host.selected()!); return true; }
      if (ev.key === 'Enter' && u && !host.selected()) {
        const b = pendingOf(u)[0]!;
        ev.preventDefault();
        openEditor(b.ref ?? ghostId(u, b.key));
        return true;
      }
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey) {
        const k = ev.key.toLowerCase();
        if (k === 'c' && copy()) { ev.preventDefault(); return true; }
        if (k === 'v' && paste()) { ev.preventDefault(); return true; }
        if (k === 'd' && copy()) { ev.preventDefault(); paste(true); return true; }
      }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      if (/^[1-6]$/.test(ev.key)) {
        const k = KINDS[Number(ev.key) - 1]!;
        armed = armed?.kind === k && !armed.subtype ? null : { kind: k };
        host.redraw();
        return true;
      }
      if (ev.key.toLowerCase() === 'k') { void ask('next'); return true; }
      if (ev.key.toLowerCase() === 'r') { void ask('review'); return true; }
      return false;
    },

    /** Any press on the canvas: the reviewer is still working, so a waiting check waits longer. */
    /** The Kiro CLIs changed, or one waits to be confirmed: the Kiro section is shown and drawn again. */
    cliChanged() {
      cliRowEl = null;
      tab = 'draw';
      redrawUi();
    },

    pressed() {
      active();
      confirming = false;
      closeMenu();
      if (!editor.hidden) closeEditor(false, (editor.querySelector('input') as HTMLInputElement | null)?.value ?? '');
      if (!ring.hidden) closeRing();
    },

    /** Redraws the tabs, Draw, Kiro, the header name and the info bar, while Ghost mode is on. */
    draw(on: boolean) {
      if (!on) { editor.hidden = true; startEl.hidden = true; closeRing(); host.showFiles(true); return; }
      redrawUi();
      host.pane.classList.toggle('ghostArmed', !!armed && !!host.file());
    },
  };
}

export type GhostUi = ReturnType<typeof createGhostMode>;
