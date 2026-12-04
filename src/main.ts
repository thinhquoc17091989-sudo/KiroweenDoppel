import { emptyModel, type Element as ArchElement, type Model } from './core/model.ts';
import { elkInWorker } from './core/elk-engine.ts';
import ElkWorker from 'elkjs/lib/elk-worker.min.js?worker';
import type { FileSymbols } from './core/code-symbols';
import { splitProposals } from './core/proposals.ts';
import { LIMITS, needsSplit, reviewability } from './core/limits.ts';
import { CODE_FILE, changesSince, coverageOf, filesOf, movesSince, newDependencies, newOutside, patternTest, symbolIn, type Snapshot } from './core/codemap.ts';
import { parse as parseSequenceView } from './core/sequence.ts';
import { parse as parseStateView } from './core/state.ts';
import { parse as parseActivityView } from './core/activity.ts';
import { parse, print } from './core/mermaid.ts';
import { arrangeAll, changedALot, mergeLayout, type Layout, type Pos } from './core/layout.ts';
import { ENGINE_MARK, splitStubs, stubEntries, stubsIn } from './core/stubs.ts';
import { DEFAULT_PANE, arrangeFor, type Pane } from './core/fit.ts';
import { contextIds, pinKey, withoutPorts } from './core/ports.ts';
import { candidates, doppelThinned, keptPlaces, type Candidate, matchSaved, measure, sameArrangement, scoreOf, type DirectionChoice, type EngineChoice, type Metrics } from './core/auto.ts';
import { doppelGeometry, type Geometry } from './core/geometry.ts';
import { acceptAll, addElement, addLink, approvedOnly, clearDetail, movedOut, overlay, rename, setDescription, setDetail } from './core/review.ts';
import { isShared, usersOf, withSharedBlocks } from './core/shared-blocks.ts';
import { BEHAVIOUR_VIEW, innerKindOf, innerSkeleton, innerTarget, modulesOf, type InnerKind } from './core/inner.ts';
import { describeChange, type VersionChange } from './core/changes.ts';
import { NIGHT_CANVAS, SPOOKY, nightColor } from './core/theme.ts';
import { startBoo, type BooTarget } from './ui/boo.ts';
import { compareDesign, designAt, moments, wordDiff, type BlockCommits, type CommitRef, type DiagramChange, type Moment, type Recorded, type RequirementRow, type VersionCommits } from './core/compare.ts';
import { hashElement, isApprovedArchitectureFile } from './core/trace.ts';
import { archPath, levelOfTarget, defaultTarget, normaliseTarget, slug, type Dialect } from './core/paths.ts';
import { drawnOn, render, setBlockStyle, setKindWords, type Context, type RenderHandlers } from './ui/render.ts';
import { createGhostMode } from './ui/ghost.ts';
import { endEntry, endKey } from './core/connect-points.ts';
import { DEFAULT_APPEARANCE, KINDS, KIND_NAMES, KIND_SHAPES, SWATCHES, appearanceVars, mix, normaliseAppearance, type Appearance } from './core/appearance.ts';
import { renderDynamic } from './ui/render-dynamic.ts';
import { approvePlatform, changeBox, comparePlatforms, isPlatformText, parsePlatform, pendingBoxes, placeOf, platformModel, printPlatform, suggestionsFor, type Platform, type PlatformBox, type PlatformChange } from './core/platform.ts';
import type { RouteStyle } from './core/route.ts';

// ELK lays diagrams out in a worker, off the page's thread (core/elk-engine.ts).
elkInWorker(() => new ElkWorker());

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const svg = $('#canvas') as unknown as SVGSVGElement;
const svgApproved = $('#canvasApproved') as unknown as SVGSVGElement;
/** For the compare pane only: it is a reference picture of the previous approved
 *  architecture, so nothing in it responds — selecting there would point the inspector at
 *  an element from a file the reviewer is not working on. */
const inertHandlers = { onSelect() {}, onRename() {}, onDragStart() {}, onOpenDetail() {} };

/**
 * One diagram the reviewer can open. Every component diagram can be changed here: blocks
 * moved, renamed, added, and whatever Kiro proposed for it laid over it. Nothing reaches the
 * file on disk until Approve, so a change is tentative until a person says otherwise.
 */
interface OpenFile {
  /** The lines its saved arrangement drew as lettered connectors (core/stubs.ts), drawn so again. */
  savedStubs?: string[];
  /** Its saved arrangement is one an engine made (Arrange), not one moved by hand (core/stubs.ts, ENGINE_MARK). */
  byEngine?: boolean;
  /** The approved diagram before a proposal was laid over it: what an earlier version is laid over too. */
  base?: Model;
  name: string;   // path as the project sees it, e.g. "architecture/checkout.md"
  label: string;  // what the tab and tree show
  model: Model;
  layout: Layout;
  /** True once the reviewer drags something. Positions are otherwise derived from the
   *  diagram itself, so nothing needs storing — see persistLayout for why that matters. */
  layoutDirty: boolean;
  editable: boolean;
  /** The proposals file whose changes are laid over this diagram. Approving this diagram
   *  settles them, so that file is emptied once this one is written. */
  proposedBy?: string;
  /** Which diagram in that file: its `#` heading. A file can propose several at once. */
  proposedTitle?: string;
  /** Nothing on disk yet: a proposal for a diagram that does not exist, shown where
   *  Approve will write it. */
  isNew?: boolean;
  /**
   * A new diagram drawn in Ghost mode: its Mermaid file in drafts/, saved as it is drawn. Shown
   * where Approve will write it (`name`), and deleted once it is approved.
   */
  draft?: string;
  /** When the draft file was last written, by the page or by Kiro. */
  draftAt?: number;
  /** Folder under architecture/; empty for a file sitting directly in it. */
  feature: string;
  /** static, or the dynamic view this file holds, read off the filename suffix. */
  dialect: Dialect;
  /** The file exactly as it is on disk. A dynamic view is not a component diagram, so
   *  reprinting it from `model` would show an empty diagram rather than its contents. */
  text: string;
  /** The diagram one level up, when there is one: `architecture/ride-hailing.md` for
   *  `architecture/ride-hailing/trips.md`. */
  parent?: string;
  /** Blocks the parent diagram already has, drawn here as ports on the frame's edge rather
   *  than as blocks of this subsystem. Worked out once every file is loaded (linkLevels). */
  ports: Set<string>;
  /** The drawing the chosen engine made, while it still matches the layout (render.ts checks). */
  geometry?: Geometry | null;
  /** Which engine and direction drew it, in words, for the card on the canvas. */
  laidOutBy?: string;
  /** How the drawing on screen measures: what the card reports, rather than an estimate. */
  metrics?: Metrics;
  /**
   * True from loading until the chosen engine's drawing is ready. Until then the diagram is not
   * shown: drawing Doppelgeist's quick arrangement first and swapping in the final one a moment later
   * made every diagram flash an intermediate picture on opening.
   */
  pending?: boolean;
  /** A saved layout is kept, but when Auto can draw the diagram clearly better, the card says
   *  so: this is what it would gain. */
  better?: { gains: string[]; setting: string };
  /** Changed in the page (renamed, added, removed) and not approved yet. Those changes live
   *  only here, so a reload would lose them: a new proposal must not reload over them unasked. */
  edited?: boolean;
  /** For platform.md: what the system runs on, by box (core/platform.ts). */
  platform?: Platform;
}

interface State {
  files: OpenFile[];
  openTabs: string[];
  activeName: string | null;
  selected: string | null;
  compareOn: boolean;
  source: string;
  routeStyle: RouteStyle;
  /** Merge fans of plain links into bus lines. A view setting; the file is never affected. */
  showBuses: boolean;
  /** Doppelgeist's own arrangement, or the file drawn by stock Mermaid exactly as any viewer would. */
  view: 'doppel' | 'mermaid';
  /** 1 fits the whole diagram in the pane; above that, part of it is off screen. */
  zoom: number;
  /** How far the view has been moved off the centre of the diagram, in diagram units. */
  panX: number;
  panY: number;
  /** Which of the two right-panel tabs is showing. Selecting an element always switches
   *  here to 'inspector', since that is the whole point of selecting something. */
  rightTab: 'inspector' | 'source' | 'requirements';
  /** The requirement whose full statement is open, or null. One at a time, so the list
   *  stays a scannable index rather than a wall of sentences. */
  openReq: string | null;
  filterText: string;
  filterStatus: StatusFilter;
  /** Group the tree by feature folder, or by literal path. Same files either way. */
  groupMode: 'feature' | 'folder';
  collapsed: Set<string>;
  /** Where Approve writes, relative to architecture/. Null until a proposals file loads. */
  /** Per-element drift from the server's trace, used to mark a file stale in the tree. */
  drift: Record<string, 'in-sync' | 'stale' | 'no-code'>;
  /** False when the reviewer has given the whole window to the diagram. The inspector then
   *  opens over the canvas whenever a block is selected, and closes with it. */
  panels: boolean;
  /** Which layout engines may be used: the best of all of them, or one in particular. */
  engine: EngineChoice;
  /** Which way diagrams read: whichever is clearest, or always across or down. */
  direction: DirectionChoice;
  /** Every link's label shown, also on lines to context pills (otherwise on hover or selection). */
  allLabels: boolean;
}

type StatusFilter = 'all' | 'proposed' | 'modified' | 'removed' | 'approved';

const state: State = { files: [], openTabs: [], activeName: null, selected: null, compareOn: false, source: 'loading…', routeStyle: 'elbow', showBuses: true, view: 'doppel', zoom: 1, panX: 0, panY: 0, rightTab: 'inspector', openReq: null, filterText: '', filterStatus: 'all',
  groupMode: 'feature', collapsed: new Set(), drift: {}, panels: readPanels(), engine: readEngine(),
  direction: readSetting('doppel.direction', ['across', 'down'], 'auto'), allLabels: readSetting('doppel.allLabels', ['on'], 'off') === 'on' };

/**
 * Ghost mode (src/ui/ghost.ts): drawing by hand on a component diagram, with free hints and Kiro's
 * answers drawn as ghosts to keep or drop. It owns none of the page's state; this is all it is given.
 */
const ghost = createGhostMode({
  file: () => ghostFile(),
  setModel: (m, select) => { if (select) state.selected = select; setModel(m); },
  redraw: () => draw(),
  toast: (msg) => toast(msg),
  select: (id) => selectElement(id),
  mark: (id) => { state.selected = id; menuTarget = id; draw(); },
  selected: () => state.selected,
  pin(id, clientX, clientY) {
    const f = ghostFile();
    if (!f) return;
    const p = clientToSvg(clientX, clientY);
    // Placed where it was dropped, which is an arrangement by hand like dragging a block there.
    f.layout[id] = { x: step(p.x - 80), y: step(p.y - 28) };
    f.layoutDirty = true;
  },
  carry(ghostId, id) {
    const f = ghostFile();
    // Kept where it was suggested, until Auto lays the diagram out with it; a diagram arranged by
    // hand keeps it there.
    const at = ghostPlaces[ghostId];
    if (f && at) f.layout[id] = { ...at };
  },
  positionOf: (id) => { const at = ghostFile()?.layout[id]; return at ? { ...at } : undefined; },
  relink(index, end, to, dot) {
    const f = ghostFile();
    const l = f?.model.links[index];
    if (!f || !l) return;
    const from2 = end === 'from' ? to : l.from, to2 = end === 'to' ? to : l.to;
    if (from2 === to2) return;
    // The other end keeps the point it had; this end takes the one it was dropped on.
    const other = end === 'from' ? 'to' : 'from';
    const kept = f.layout[endKey(l.from, l.to, other)];
    delete f.layout[endKey(l.from, l.to, 'from')];
    delete f.layout[endKey(l.from, l.to, 'to')];
    if (kept) f.layout[endKey(from2, to2, other)] = kept;
    if (dot) f.layout[endKey(from2, to2, end)] = endEntry(dot);
    f.layoutDirty = true;
    // As a change to review: drawn like any new link (addLink), the old one gone.
    setModel(addLink({ ...f.model, links: f.model.links.filter((_, i) => i !== index) }, from2, to2, l.label));
  },
  pinEnds(from, to, ends) {
    const f = ghostFile();
    if (!f) return;
    if (ends.from) f.layout[endKey(from, to, 'from')] = endEntry(ends.from);
    if (ends.to) f.layout[endKey(from, to, 'to')] = endEntry(ends.to);
    f.layoutDirty = true;
    persistLayout(f);
  },
  place(id, at) {
    const f = ghostFile();
    if (!f) return;
    f.layout[id] = { x: step(at.x), y: step(at.y) };
    f.layoutDirty = true;
    persistLayout(f);
  },
  clientToSvg: (x, y) => clientToSvg(x, y),
  pane: $('#paneProposal'),
  svg,
  tabs: $('#leftTabs'),
  left: $('#ghostLeft'),
  hud: $('#ghostHud'),
  head: $('#ghostHead'),
  showFiles(on) {
    // Ghost mode's panel, or with it off the one question (which Kiro CLI) while it is being asked.
    const panel = (ghostOn && !on) || (!ghostOn && !!cliChooser);
    $('#tree').classList.toggle('showTools', panel);
    $('#ghostLeft').hidden = !panel;
  },
  draft() {
    const f = ghostFile();
    return f ? { path: draftPathOf(f), text: print(f.model) } : undefined;
  },
  saved() {
    const f = ghostFile();
    if (!f) return undefined;
    const s = draftSaves.get(f.name);
    return { path: draftPathOf(f), at: s?.at ?? null, ...(s?.error ? { error: s.error } : {}), started: !!f.draft, renamable: isNewDraft(f) };
  },
  draftSaved() {
    const f = ghostFile();
    if (!f) return;
    f.draft = draftPathOf(f);
    f.edited = false;
    draftSaves.set(f.name, { at: Date.now() });
  },
  renameInTab,
  discard: () => { const f = ghostFile(); return f ? discardDraft(f) : Promise.resolve(); },
  cli: () => chosenCli,
  cliRow: () => destinationRow({ compact: true }),
  ensureCli: () => ensureCli(),
  busyElsewhere: () => !!sheetKind || !$('#cmpView').hidden || !$('#doppelMenu').hidden || !$('#appearancePanel').hidden,
  setKindWords(words) { setKindWords(words); },
  makeInner(diagram, id, force) {
    const f = state.files.find((x) => x.name === diagram);
    if (!f || f.dialect !== 'static' || !f.editable) return 'That diagram can no longer be drawn on.';
    const e = f.model.elements.find((x) => x.id === id);
    const skeleton = e ? innerSkeleton(f.model, id) : null;
    if (!e || !skeleton) return 'That block is no longer on the diagram.';
    const target = innerTarget(archPath(f.name).rel, id);
    const name = `architecture/${target}.md`;
    const existing = state.files.map((x) => x.name).filter((n) => BEHAVIOUR_VIEW.test(n));
    // One module: its behaviour is drawn, beside where its inner diagram would be. No draft for it;
    // the block opens into the first view once Kiro has written them (viewsDrawn).
    if (innerKindFor(e) === 'behaviour') {
      const base = `architecture/${target}.`;
      if (e.detail && !force) return `${e.name} has its behaviour drawn already: right-click it to open it.`;
      // Drawn before without the block pointing at it (a page closed while Kiro worked): it does now.
      const drawn = state.files.map((x) => x.name).filter((n) => n.startsWith(base) && BEHAVIOUR_VIEW.test(n));
      if (drawn.length && !force) {
        this.viewsDrawn(f.name, id, drawn);
        const opens = state.files.find((x) => x.name === f.name)?.model.elements.find((x) => x.id === id)?.detail;
        if (opens) openDetail(id, opens);
        return `${e.name} has its behaviour drawn already: opened it.`;
      }
      draw();
      return { file: `architecture/${target}`, path: `drafts/${target}.md`, text: '', before: skeleton, block: e.name, parent: draftPathOf(f), code: withBuiltCode([e])[0]!.code ?? [], views: true, existing };
    }
    if (!force && (e.detail || state.files.some((x) => x.name === name))) return `${e.name} already has an inner diagram: right-click it to open it.`;
    // The block opens into its inner diagram from now on (linkInside: not a change to this diagram).
    linkInside(f, id, target);
    // The block says Kiro is drawing inside it until the inner diagram is there; then it opens it.
    draw();
    return { file: name, path: `drafts/${target}.md`, text: print(skeleton), before: skeleton, block: e.name, parent: draftPathOf(f), code: withBuiltCode([e])[0]!.code ?? [], existing };
  },
  async declaresOnly(code) {
    try {
      const r = await (await fetch('/api/declares-only', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })).json() as { only?: boolean };
      return r.only === true;
    } catch { return false; } // no server: Kiro is asked, as before
  },
  openInner(path) { openDetail('', path); },
  textsUnder(prefix) {
    return Object.fromEntries(state.files.filter((x) => x.name.startsWith(prefix)).map((x) => [x.name, x.text] as const));
  },
  insideOf(diagram, id) {
    const f = state.files.find((x) => x.name === diagram);
    const e = f?.model.elements.find((x) => x.id === id);
    if (!e?.detail || /\.(state|seq|activity)$/i.test(e.detail)) return null;
    const inner = state.files.find((x) => isDiagram(x) && !x.platform && targetOf(x) === e.detail);
    return inner ? { name: inner.name, model: inner.model } : null;
  },
  innerKind(id) {
    const e = active()?.model.elements.find((x) => x.id === id);
    return e ? innerKindFor(e) : 'component';
  },
  viewsDrawn(diagram, id, names) {
    const f = state.files.find((x) => x.name === diagram);
    const e = f?.model.elements.find((x) => x.id === id);
    if (!f || !e) { draw(); return; }
    if (e.detail) {
      // Linked on reading the project again (relinkInner), in the page only: the file takes it too, so
      // Kiro and the tools reading the diagram see where the block opens.
      if (!(f.text ?? '').includes(`%% detail: ${e.detail}`)) linkInside(f, id, e.detail);
      draw();
      return;
    }
    // The block opens into its state machine first, else its flow, else its sequence: the others
    // are beside it in the file tree.
    const rank = (n: string) => ['.state.md', '.activity.md', '.seq.md'].findIndex((x) => n.endsWith(x));
    const first = [...names].sort((a, b) => rank(a) - rank(b))[0]!;
    linkInside(f, id, first.replace(/^architecture\//, '').replace(/\.md$/, ''));
  },
  drawable() {
    const f = active();
    return f && f.editable && !f.platform && f.dialect === 'static' && !versionView ? f : undefined;
  },
  enterGhost() {
    const f = active();
    if (ghostOn || !f || !f.editable || f.platform || f.dialect !== 'static' || versionView) return ghostOn;
    if (state.view !== 'doppel') { state.view = 'doppel'; applyView(); }
    ghostOn = true;
    ghost.opened();
    applyGhost();
    draw();
    return true;
  },
});

/** The diagram Ghost mode works on: the open one, when it is a component diagram on screen as it is now. */
function ghostFile(): OpenFile | undefined {
  const f = active();
  if (!ghostOn || !f || !f.editable || f.platform || f.dialect !== 'static' || versionView || state.view !== 'doppel') return undefined;
  return f;
}

/**
 * Where a diagram drawn in Ghost mode is saved as it changes: drafts/ beside architecture/, at the
 * same path. A new diagram has its draft from the start; an approved one gets a working copy there
 * with its first change, and architecture/ is only written by Approve.
 */
const draftPathOf = (f: OpenFile): string => f.draft ?? `drafts/${archPath(f.name).rel}`;
/** A diagram that exists only as a draft: the one kind that can be renamed (its file with it). */
const isNewDraft = (f: OpenFile): boolean => !!f.draft && !!f.isNew;

/**
 * Ghost mode is a mode of its own: off until the Ghost switch is turned on. It works on the diagram
 * that is open; with none open (or one that cannot be drawn on), it starts a new one. The page keeps
 * its layout: the left panel gains Draw and Kiro beside Files, the inspector stays on the right.
 */
let ghostOn = false;
/** Where the last drawing put each ghost, so keeping one leaves it exactly there. */
let ghostPlaces: Layout = {};
async function toggleGhost(): Promise<void> {
  if (ghostOn) { ghostOn = false; applyGhost(); draw(); return; }
  if (state.view !== 'doppel') { state.view = 'doppel'; applyView(); }
  const f = active();
  if (!f || !f.editable || f.platform || f.dialect !== 'static') { await newDraft(); return; }
  ghostOn = true;
  ghost.opened();
  applyGhost();
  draw();
}
function applyGhost(): void {
  // The diagram stays as it was on screen: same scale, same part of it in the middle. Ghost mode
  // used to start again at life size on a freshly fitted sheet, which looked like the diagram had
  // been laid out anew. A new, empty diagram still starts on a fresh sheet.
  const before = viewOnScreen();
  const changed = ghostOn !== ghostShown;
  ghostShown = ghostOn;
  document.body.classList.toggle('ghostOn', ghostOn);
  const btn = $('#btnGhost');
  btn.classList.toggle('on', ghostOn);
  btn.setAttribute('aria-checked', String(ghostOn));
  $('#leftTabs').hidden = !ghostOn;
  $('#ghostHud').hidden = !ghostOn;
  $('#ghostHead').hidden = !ghostOn;
  // The left panel stays docked in Ghost mode (style.css), so its drawer and button are not needed.
  document.body.classList.remove('treeOpen');
  if (!ghostOn && !cliChooser) { $('#tree').classList.remove('showTools'); $('#ghostLeft').hidden = true; }
  if (changed) showGhostNote();
  requestAnimationFrame(() => {
    resetView();
    const f = shown();
    if (ghostOn && !f?.model.elements.length) { paperRefit = true; redrawCanvasOnly(); return; }
    // Drawn once to learn where the new mode fits the diagram, then zoomed and moved to show what was shown.
    paperRefit = ghostOn;
    redrawCanvasOnly();
    if (!before || !fitted) return;
    const width = svg.getBoundingClientRect().width;
    if (!width) return;
    state.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, fitted.w / (before.unitsPerPx * width)));
    state.panX = before.cx - (fitted.x + fitted.w / 2);
    state.panY = before.cy - (fitted.y + fitted.h / 2);
    clampPan();
    showZoom();
    redrawCanvasOnly();
  });
}
/** Whether Ghost mode is drawn on screen as on: the note says so only when that changes. */
let ghostShown = false;

/** The middle of what the canvas shows, and its scale, in diagram units. */
function viewOnScreen(): { cx: number; cy: number; unitsPerPx: number } | null {
  const vb = svg.viewBox.baseVal;
  const width = svg.getBoundingClientRect().width;
  if (!vb || !vb.width || !width || !shown()?.model.elements.length) return null;
  return { cx: vb.x + vb.width / 2, cy: vb.y + vb.height / 2, unitsPerPx: vb.width / width };
}

/** A short note under the Ghost switch, saying what turning it on or off just did. */
let ghostNoteTimer = 0;
function showGhostNote(): void {
  let note = document.getElementById('ghostNote');
  if (!note) { note = elt('div', 'ghostNote'); note.id = 'ghostNote'; note.setAttribute('role', 'status'); document.body.append(note); }
  note.replaceChildren(elt('b', '', ghostOn ? 'Ghost mode on' : 'Ghost mode off'),
    document.createTextNode(ghostOn
      ? ' · Draw on this diagram: drag a kind from Draw, link from a block’s dots, right-click a block for Kiro. Changes are kept as a draft until you Approve.'
      : ' · Back to reviewing. Your draft is kept; turn Ghost on again to go on drawing.'));
  const r = $('#btnGhost').getBoundingClientRect();
  note.style.top = `${Math.round(r.bottom + 8)}px`;
  note.style.left = `${Math.round(Math.max(12, Math.min(r.left + r.width / 2 - 170, window.innerWidth - 352)))}px`;
  note.classList.add('on');
  clearTimeout(ghostNoteTimer);
  ghostNoteTimer = window.setTimeout(() => note!.classList.remove('on'), 4500);
}
$('#btnGhost').addEventListener('click', () => void toggleGhost());
$('#btnNewDiagram').addEventListener('click', () => void newDraft());

/** When each draft was last saved, or why it was not. */
const draftSaves = new Map<string, { at: number; error?: string }>();
const draftTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** A draft is saved half a second after the last change, so a burst of edits is one write. */
function saveDraftSoon(f: OpenFile): void {
  clearTimeout(draftTimers.get(f.name));
  draftTimers.set(f.name, setTimeout(() => void saveDraft(f), 500));
}
async function saveDraft(f: OpenFile): Promise<boolean> {
  clearTimeout(draftTimers.get(f.name));
  draftTimers.delete(f.name);
  if (!f.draft) return false;
  let error: string | undefined;
  try {
    const res = await fetch('/api/draft/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: f.draft, text: print(f.model) }) });
    const r = await res.json() as { ok?: boolean; error?: string };
    if (!r.ok) error = r.error ?? 'the server refused it';
  } catch {
    error = 'no project server';
  }
  if (!error) { f.edited = false; f.draftAt = Date.now(); } // on disk: a reload loses nothing
  draftSaves.set(f.name, { at: Date.now(), ...(error ? { error } : {}) });
  if (f === ghostFile()) { ghost.draw(true); drawTabs(); }
  return !error;
}
async function deleteDraft(path: string): Promise<void> {
  try { await fetch('/api/draft/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) }); } catch { /* no server: nothing to delete */ }
}

/**
 * Starts a new diagram: an empty draft, named untitled until the reviewer names it, opened in Ghost
 * mode with its name ready to type. The ＋ New diagram button, and the Ghost switch with nothing open.
 */
async function newDraft(): Promise<void> {
  const taken = new Set(state.files.map((f) => f.name));
  let name = 'untitled-diagram';
  for (let n = 2; taken.has(`architecture/${name}.md`); n++) name = `untitled-diagram-${n}`;
  const path = `drafts/${name}.md`;
  try {
    const res = await fetch('/api/draft/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, text: print({ ...emptyModel(), title: name }) }) });
    const r = await res.json() as { ok?: boolean; error?: string };
    if (!r.ok) { toast(`could not start a new diagram: ${r.error ?? 'refused'}`); return; }
  } catch {
    toast('a new diagram needs the project server (npm run dev, or doppel in the project)');
    return;
  }
  await reloadProject(false);
  if (state.view !== 'doppel') { state.view = 'doppel'; applyView(); }
  openFile(`architecture/${name}.md`);
  draftSaves.set(`architecture/${name}.md`, { at: Date.now() });
  ghostOn = true;
  ghost.opened();
  applyGhost();
  draw();
  ghost.nameNew();
}

/**
 * Deletes a draft. A new diagram is gone with it, and Ghost mode stops, since nothing it drew is
 * left; a working copy takes only the changes away, and the approved diagram shows as it was.
 */
async function discardDraft(f: OpenFile): Promise<void> {
  if (!f.draft) return;
  clearTimeout(draftTimers.get(f.name));
  draftTimers.delete(f.name);
  const path = f.draft;
  const wasNew = !!f.isNew;
  try {
    const r = await (await fetch('/api/draft/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) })).json() as { ok?: boolean; error?: string };
    if (!r.ok) { toast(`could not delete ${path}: ${r.error ?? 'refused'}`); return; }
  } catch { toast('no project server: the draft could not be deleted'); return; }
  draftSaves.delete(f.name);
  f.edited = false;
  ghost.renamed(f.name, `${f.name}#deleted`); // its ghosts and decisions go with it
  if (wasNew) {
    state.openTabs = state.openTabs.filter((n) => n !== f.name);
    if (state.activeName === f.name) state.activeName = null;
    ghostOn = false;
    applyGhost();
  }
  await reloadProject(false);
  toast(wasNew ? `deleted ${path}` : `discarded ${path}: showing the approved diagram`);
}

/**
 * A confirmation in the page's own words, not the browser's "127.0.0.1:5173 says": what is about to
 * happen as a short list, and a button that names it. Cancel has the focus, so Enter never deletes.
 */
function askConfirm(o: { title: string; sections?: Array<{ head: string; items: string[] }>; note?: string; confirm: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    const back = elt('div', 'dlgBack');
    const box = elt('div', 'dlg');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', o.title);
    box.append(elt('div', 'dlgTitle', o.title));
    for (const s of o.sections ?? []) {
      if (!s.items.length) continue;
      const sec = elt('div', 'dlgSec');
      sec.append(elt('div', 'dlgHead', s.head));
      const list = elt('ul', 'dlgList');
      for (const it of s.items) list.append(elt('li', '', it));
      sec.append(list);
      box.append(sec);
    }
    if (o.note) box.append(elt('div', 'dlgNote', o.note));
    const acts = elt('div', 'dlgActs');
    const cancel = elt('button', 'dlgBtn', 'Cancel');
    const go = elt('button', `dlgBtn primary${o.danger ? ' danger' : ''}`, o.confirm);
    cancel.type = 'button';
    go.type = 'button';
    const done = (ok: boolean) => { document.removeEventListener('keydown', onKey, true); back.remove(); resolve(ok); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      // Tab stays inside the two buttons.
      if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === cancel ? go : cancel).focus(); }
    };
    cancel.addEventListener('click', () => done(false));
    go.addEventListener('click', () => done(true));
    back.addEventListener('pointerdown', (e) => { if (e.target === back) done(false); });
    document.addEventListener('keydown', onKey, true);
    acts.append(cancel, go);
    box.append(acts);
    back.append(box);
    document.body.append(back);
    cancel.focus();
  });
}

/**
 * Deletes a diagram from the project (Files tree): its approved file, its draft, or its proposal, whichever
 * it has. Every block that opened into it loses that link at once, so no "open ▸" is left pointing at
 * nothing, and can be asked for its inner diagram again. The parent is rewritten straight away when it
 * has no changes of its own waiting; otherwise the link goes from its working copy, with the rest.
 * What goes is looked at first and said in the confirmation, so a draft is never "deleted" as if it
 * were an approved file, and nothing is removed that the person was not told about.
 */
async function deleteDiagram(f: OpenFile): Promise<void> {
  const rel = archPath(f.name).rel.replace(/\.md$/i, '');
  let had = { file: false, draft: false };
  try {
    const r = await (await fetch('/api/diagram/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: f.name, dry: true }) })).json() as { ok?: boolean; file?: boolean; draft?: boolean };
    if (!r.ok) { toast(`${f.label} cannot be deleted from here`); return; }
    had = { file: !!r.file, draft: !!r.draft };
  } catch { toast('no project server: the diagram could not be deleted'); return; }
  const proposal = !!f.proposedBy;
  if (!had.file && !had.draft && !proposal) { toast(`${f.label} has no file, draft or proposal to delete`); return; }

  const parents = state.files.filter((p) => p !== f && p.dialect === 'static' && p.model.elements.some((e) => e.detail === rel));
  const opens = f.model.elements.map((e) => e.detail).filter((d): d is string => !!d)
    .map((d) => state.files.find((x) => archPath(x.name).rel.replace(/\.md$/i, '') === d)).filter((x): x is OpenFile => !!x && x !== f);
  const pending = pendingCount(f.model);
  const goes: string[] = [];
  if (had.file) goes.push(`Its approved file, ${f.name}`);
  if (had.draft) goes.push(pending ? `Its draft, with ${pending} change${pending === 1 ? '' : 's'} still waiting for review` : 'Its draft');
  if (proposal) goes.push(`Its proposal in ${f.proposedBy}`);
  const kept = [...new Set(opens.map((x) => x.label))];
  const ok = await askConfirm({
    title: say(`Delete “${f.label}”?`, SPOOKY.banish(f.label)),
    sections: [
      { head: 'This removes', items: goes },
      { head: 'Blocks that open into it', items: parents.map((p) => `${p.label}: the block stops opening into it, and can be asked for an inner diagram again`) },
      { head: 'Kept', items: kept.length ? [`${kept.join(', ')} ${kept.length === 1 ? 'stays' : 'stay'}, with no diagram above ${kept.length === 1 ? 'it' : 'them'} any more`] : [] },
    ],
    note: f.platform ? 'The platform says what the project is built with. Doppelgeist shows none until one is drawn again. Code is not changed.' : 'Code is not changed.',
    confirm: had.file ? 'Delete diagram' : had.draft ? 'Delete draft' : 'Delete proposal',
    danger: true,
  });
  if (!ok) return;

  try {
    const r = await (await fetch('/api/diagram/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: f.name, allowMissing: proposal }) })).json() as { ok?: boolean; error?: string };
    if (!r.ok) { toast(`Could not delete ${f.label}: ${r.error ?? 'the server refused'}`); return; }
  } catch { toast('no project server: the diagram could not be deleted'); return; }
  if (proposal) await clearProposals(f.proposedBy!, f.proposedTitle);
  draftSaves.delete(f.name);
  ghost.renamed(f.name, `${f.name}#deleted`); // its ghosts and decisions go with it
  for (const p of parents) {
    const m = clearDetail(p.model, rel);
    if (p === active()) setModel(m); else p.model = m;
    if (!pendingCount(m) && !p.draft) await writeViaServer(archPath(p.name).rel, print(approvedOnly(m)));
    else { p.draft ??= draftPathOf(p); p.edited = true; saveDraftSoon(p); }
  }
  closeTab(f.name);
  await reloadProject(false);
  const what = [had.file ? 'file' : '', had.draft ? 'draft' : '', proposal ? 'proposal' : ''].filter(Boolean).join(', ');
  toast(`Deleted ${f.label} (${what})${parents.length ? `; ${parents.map((p) => p.label).join(', ')} no longer opens into it` : ''}.`);
}

/**
 * The architecture was cleaned (Doppelgeist: Clean the architecture): what the page still holds of it goes
 * too, unsaved edits and arrangements included, and nothing waiting to be written is written back.
 * The project is read again, and with code but no design it offers the map from the code.
 */
async function startOver(): Promise<void> {
  for (const t of draftTimers.values()) clearTimeout(t);
  draftTimers.clear();
  for (const t of layoutSaveTimers.values()) clearTimeout(t);
  layoutSaveTimers.clear();
  for (const f of state.files) { f.edited = false; f.draft = undefined; ghost.renamed(f.name, `${f.name}#cleaned`); }
  draftSaves.clear();
  projectLayouts = {};
  state.openTabs = [];
  state.activeName = null;
  mapStart = null;
  if (ghostOn) { ghostOn = false; applyGhost(); }
  $('#proposalBanner').hidden = true;
  await reloadProject(false);
  toast('The architecture was cleaned. Map it again from the code, or draw a new diagram.');
}

/**
 * Renames a new diagram's draft, and with it the file: drafts/<name>.md, and architecture/<name>.md
 * once it is approved. An approved diagram keeps its name here. Resolves to what went wrong, or null.
 */
async function renameDraft(f: OpenFile, title: string): Promise<string | null> {
  if (!isNewDraft(f)) return 'only a new diagram can be renamed here';
  const name = slug(title);
  const to = `drafts/${name}.md`;
  const next = `architecture/${name}.md`;
  if (to === f.draft) return null;
  if (state.files.some((x) => x.name === next && x !== f)) return `${next} already exists`;
  const res = await fetch('/api/draft/rename', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: f.draft, to, text: print({ ...f.model, title: name }) }) }).catch(() => null);
  const r = res ? await res.json() as { ok?: boolean; error?: string } : { ok: false, error: 'no project server' };
  if (!r.ok) return r.error ?? 'could not rename it';
  // Its arrangement and its ghosts go with it.
  if (f.layoutDirty) await flushLayout(next, f.layout);
  ghost.renamed(f.name, next);
  draftSaves.set(next, { at: Date.now() });
  await reloadProject(false);
  openFile(next);
  toast(`renamed to ${to}`);
  return null;
}

/** A press on a block: a ghost is kept by it (src/ui/ghost.ts); anything else drags or selects. */
function pressBlock(id: string, ev: PointerEvent): void {
  if (ghost.isGhost(id)) { ghost.press(id, ev); return; }
  onDragStart(id, ev);
}

/** A double-click on a block: edited in place (name, kind, subtype), or renamed where Ghost mode is off. */
function editBlock(id: string): void {
  if (ghostFile() && ghost.edit(id)) return;
  doRename(id);
}

// Ghost mode's keys (Tab keeps, Esc drops, 1–6 pick a kind, K and R ask Kiro) come first, and a
// key it uses goes no further; anything it does not use reaches the page as before.
window.addEventListener('keydown', (e) => { if (ghostFile() && ghost.key(e)) e.stopImmediatePropagation(); }, true);
// With a kind picked (1–6, or a click in Draw), pressing on empty canvas puts that block there at
// once: on the press, not the release, and before the press can start moving the view.
svg.addEventListener('pointerdown', (e) => {
  if (!ghostFile()) return;
  ghost.pressed();
  if (e.button !== 0 || (e.target as Element).closest('.node, .note, .framehandle')) return;
  if (ghost.canvasClick(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

/** A remembered view setting: one of `allowed`, or `fallback` (also in a private window). */
function readSetting<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v as T) ? (v as T) : fallback;
  } catch { return fallback; }
}

function readEngine(): EngineChoice {
  try {
    const v = localStorage.getItem('doppel.engine');
    return v === 'elk' || v === 'doppel' ? v : 'auto';
  } catch { return 'auto'; }
}

/** Canvas first: the side panels start hidden, until the reviewer asks for them once. */
function readPanels(): boolean {
  try { return localStorage.getItem('doppel.panels') === 'shown'; } catch { return false; }
}

let mapFolded = (() => { try { return localStorage.getItem('doppel.map') === 'folded'; } catch { return false; } })();

const active = (): OpenFile | undefined => state.files.find((f) => f.name === state.activeName);
/** The file drawn on the canvas: an earlier version when one is shown, else the file itself.
 *  What a drag moves, so rearranging an earlier version never touches the latest. */
const shown = (): OpenFile | undefined => {
  const f = active();
  return f && versionView?.name === f.name ? versionView.file : f;
};
/** May the blocks of this drawing be moved? Its own file when editable; an earlier version always,
 *  its arrangement being its own. */
const movable = (f: OpenFile | undefined): f is OpenFile => !!f && (f.editable || f === versionView?.file);
/** Where a drawing's arrangement history is kept: per version for an earlier one. */
const arrangeKey = (f: OpenFile): string => (f === versionView?.file ? `${f.name}@${versionView.at}` : f.name);
/** Drawn by the diagram engines (a component diagram, or the platform drawn as one): arranged, zoomed and panned alike. */
const isDiagram = (f: OpenFile): boolean => f.dialect === 'static' || f.dialect === 'platform';

/** What Kiro proposed, read from the proposals file. It is never a tab of its own: its
 *  changes are shown inside the diagram they change. */
interface Proposal {
  /** The proposals file. */
  name: string;
  /** The `#` heading of this diagram's section, which is where it lands. */
  title: string;
  model: Model;
}
/** Every diagram Kiro proposed. A design too big for one diagram arrives as several. */
let proposals: Proposal[] = [];

/**
 * Layout is DERIVED from the diagram wherever it can be. `arrangeAll` lays a diagram out from
 * its own elements and links, so a file nobody has dragged needs no layout data at all.
 *
 * Once a reviewer moves something by hand, that arrangement is worth keeping and worth
 * sharing: it goes to `.doppel/layout/<diagram>.json` in the project, committed with the
 * repo, so a teammate who pulls it opens the diagram as it was left instead of re-arranged
 * in their own browser. Browser storage remains as a fallback for static hosting, where
 * there is no server to write through.
 *
 * It stays out of `architecture/` deliberately: `.kiro/steering/architecture.md` feeds that
 * whole folder to Kiro as approved design, and a blob of pixel coordinates is not design.
 */
const lsKey = (fileName: string) => `doppel.layout.${fileName}`;

/** Layouts the project server supplied for this session, keyed by diagram path. */
let projectLayouts: Record<string, Layout> = {};
/** Those an engine made on its own, kept in .doppel/layout-auto (each person's, not committed). */
let projectAutoLayouts = new Set<string>();

/**
 * Whether a project server supplied the layouts. Then .doppel/layout is the only place they come
 * from: this browser's copy is keyed by the diagram's path alone, so every project reviewed at the
 * same address shares it, and a fresh copy of a project opened its original's arrangement (found
 * on the drone controller: a backup folder never arranged showed "arranged by hand", overlapping).
 */
let layoutsFromServer = false;

function savedLayout(fileName: string): Layout {
  const fromProject = projectLayouts[fileName];
  if (fromProject && Object.keys(fromProject).length) return fromProject;
  if (layoutsFromServer) return {};
  try { return JSON.parse(localStorage.getItem(lsKey(fileName)) ?? '{}') as Layout; } catch { return {}; }
}

/** Writes trail the dragging rather than racing it: one save after the moving stops. */
const layoutSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

const postLayout = (fileName: string, layout: Layout, auto = false) =>
  fetch('/api/layout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: fileName, layout, ...(auto ? { auto: true } : {}) }),
  }).catch(() => undefined); // no server: the browser copy is all there is

function rememberLayout(fileName: string, layout: Layout) {
  projectLayouts[fileName] = layout;
  // The browser keeps one only for a page with no project server, where it is all there is.
  if (layoutsFromServer) return;
  try { localStorage.setItem(lsKey(fileName), JSON.stringify(layout)); } catch { /* private window: fine */ }
}

function saveLayoutFor(fileName: string, layout: Layout, auto = false) {
  rememberLayout(fileName, layout);
  if (auto) projectAutoLayouts.add(fileName); else projectAutoLayouts.delete(fileName);
  clearTimeout(layoutSaveTimers.get(fileName));
  layoutSaveTimers.set(fileName, setTimeout(() => {
    layoutSaveTimers.delete(fileName);
    void postLayout(fileName, layout, auto);
  }, 400));
}

/** Saves now and waits for it to land. Anything about to re-read the project has to use
 *  this: a debounced write still in flight would be overwritten by the stale reload. */
/** `auto`: the arrangement is still an engine's own, kept where it was (.doppel/layout-auto), not made shared by an approval. */
async function flushLayout(fileName: string, layout: Layout, auto = projectAutoLayouts.has(fileName)) {
  clearTimeout(layoutSaveTimers.get(fileName));
  layoutSaveTimers.delete(fileName);
  rememberLayout(fileName, layout);
  await postLayout(fileName, layout, auto);
}

/**
 * `auto`: an engine arranged it on its own (the diagram opened, or a small change drawn on its
 * arrangement), kept in .doppel/layout-auto; a person's arrangement (a drag, Arrange, an undo) goes
 * to .doppel/layout, which is committed. One kept automatic stays so until a person arranges it.
 */
function persistLayout(f: OpenFile, { byEngine = false, auto = false } = {}) {
  if (!f.layoutDirty) return; // untouched: derivable from the diagram, nothing to store
  if (f === versionView?.file) { saveVersionLayout(f, versionView.at); return; }
  // An empty arrangement on file (one emptied before such files were removed) is none: kept as one,
  // every automatic layout after it went into the shared .doppel/layout and showed in git.
  const automatic = auto && (projectAutoLayouts.has(f.name) || !Object.keys(projectLayouts[f.name] ?? {}).length);
  // The lettered connectors go with the positions, or a reopened arrangement loses them; and whether
  // an engine made it (Arrange) or a hand moved it, which decides whether Kiro's next update redoes it.
  f.byEngine = byEngine;
  const stubs = stubEntries(f.model, f.geometry);
  f.savedStubs = Object.keys(stubs).length ? Object.keys(stubs) : undefined;
  saveLayoutFor(f.name, { ...f.layout, ...stubs, ...(byEngine ? { [ENGINE_MARK]: { x: 0, y: 0 } } : {}) }, automatic);
}

/** A hand-picked write target, remembered per proposals file so it survives a reload. */
const targetKey = (key: string) => `doppel.target.${key}`;
/** One proposals file can hold several diagrams, each with its own destination. */
const proposalKey = (p: Proposal) => `${p.name}#${p.title}`;
const savedTarget = (fileName: string): string | null => {
  try { return localStorage.getItem(targetKey(fileName)); } catch { return null; }
};
function persistTarget(fileName: string, target: string) {
  try { localStorage.setItem(targetKey(fileName), target); } catch { /* private window: fine */ }
}

/**
 * Where approving this proposals file should write, in order of preference: a path the
 * reviewer chose by hand, then the existing diagram of the same name wherever it already
 * lives, then a new file at the top level.
 *
 * The middle step is what stops a revision of `irrigation/irrigation.md` from landing as
 * a second, top-level `irrigation.md` — approving a revised diagram should replace the
 * one it revises, not fork it.
 */
function pickTarget(files: OpenFile[], p: Proposal): string {
  const saved = savedTarget(proposalKey(p));
  const cleaned = saved ? normaliseTarget(saved) : null;
  if (cleaned) return cleaned;

  // A heading that is a path names its diagram exactly; a plain one is matched to an existing
  // diagram of the same name wherever it lives, as before.
  const wanted = defaultTarget(p.title);
  const byPath = files.find((f) => f.dialect === 'static' && archPath(f.name).rel === wanted);
  if (byPath) return wanted;
  const stem = slug(p.title);
  const existing = p.title.includes('/') ? undefined : files.find((f) => f.dialect === 'static' && f.label === stem);
  return existing ? archPath(existing.name).rel : wanted;
}

/**
 * mergeLayout keeps only positions for `m`'s own elements. A pinned pill (or a dragged note)
 * is stored under a synthetic key that is neither, and would otherwise be silently dropped
 * every time a file is (re)loaded — see pinKey and noteKey.
 */
function mergeLayoutKeepExtra(m: Model, saved: Layout): Layout {
  const merged = mergeLayout(m, saved);
  const ownIds = new Set(m.elements.map((e) => e.id));
  for (const [k, v] of Object.entries(saved)) if (!ownIds.has(k)) merged[k] = v;
  return merged;
}

function toFile(name: string, text: string): OpenFile {
  const info = archPath(name);
  const dialect = info.dialect;
  // Only a static file is a component diagram. Read as one, a sequence's `participant` and
  // every activity step come back as "components" awaiting review, which then fills the
  // inspector with them and offers to Approve a file that has nothing to approve.
  const model = dialect === 'static' ? parse(text) : emptyModel();
  const platform = dialect === 'platform' ? parsePlatform(text) : undefined;
  const { layout: saved, stubs: savedStubs, byEngine } = splitStubs(savedLayout(name));
  const hadSaved = Object.keys(saved).length > 0;
  // A dynamic view's saved positions are keyed by ITS node ids, which the static parser
  // above knows nothing about — `model` is empty for these files. Merging against it would
  // therefore throw away every saved position as an id that no longer exists, so the
  // sidecar is taken as it stands and layoutFlow decides what to do with each entry.
  //
  // A static file is taken as saved too, unmerged: which of its blocks are ports is not known
  // here (that needs the parent diagram, read separately) and merging now would invent a
  // position for a block that turns out to be one — which then reads, in linkLevels, as a
  // position stale from before it became a port, and wipes the whole saved arrangement.
  // linkLevels merges in the newcomers once it knows which blocks those are.
  const layout = hadSaved ? saved : dialect === 'static' ? arrangeFor(model, paneSize()).layout : {};
  return {
    savedStubs,
    byEngine,
    name,
    label: info.label,
    text,
    feature: info.feature,
    dialect,
    model,
    layout,
    layoutDirty: hadSaved,
    // Any component diagram can be changed; the change only lands when it is approved.
    // A generated view's content comes from the code, so only its arrangement moves.
    editable: dialect === 'static' || dialect === 'platform',
    ports: new Set(),
    ...(platform ? { platform } : {}),
  };
}

/** The canvas the diagram will be fitted into, so the layout can pick the direction that
 *  draws it largest there. Before the page has laid itself out, a typical size stands in. */
function paneSize(): Pane {
  const r = document.querySelector('#canvasWrap')?.getBoundingClientRect();
  return r && r.width > 200 && r.height > 200 ? { w: r.width, h: r.height } : DEFAULT_PANE;
}

const targetOf = (f: OpenFile) => archPath(f.name).rel.replace(/\.md$/i, '');

/**
 * A behaviour view whose block's code was written after the view was last drawn: what it shows may no
 * longer be what the code does. Kiro's update reworded API routes and Version history in Review server,
 * their flows and sequences stayed as drawn the day before, and nothing said so. The block is the one
 * the view sits beside (<diagram>/<block id>.<kind>.md); when it was drawn, its last record.
 */
function viewStale(f: OpenFile): boolean {
  if (!codeMap || !/\.(state|seq|activity)$/i.test(targetOf(f))) return false;
  const title = targetOf(f);
  const recs = projectHistory[title];
  // Drawn, or said by Kiro to still match (confirm_unchanged) after it read the code, whichever is later.
  const said = codeMap.unchanged?.[title];
  const drawnAt = Math.max(recs?.length ? Date.parse(recs[recs.length - 1]!.at) : 0, said ? Date.parse(said.at) : 0);
  if (!drawnAt) return false;
  const at = /^(.*)\/([^/]+)\.(state|seq|activity)$/i.exec(title);
  if (!at) return false;
  const parent = state.files.find((x) => isDiagram(x) && !x.platform && targetOf(x) === at[1]);
  const e = parent && withBuiltCode(innerOf(parent).elements).find((x) => x.id === at[2]);
  if (!e?.code?.length) return false;
  return filesOf(e, codeMap.all).some((p) => (codeMap!.mtimes?.[p] ?? 0) > drawnAt + 2000);
}
/**
 * A diagram Kiro was asked about and answered: it still matches, or its update changed other diagrams
 * and left this one, while its code still differs from it. Taken as Kiro's by itself (acceptKiroAnswers).
 */
function awaitsDecision(f: OpenFile): boolean {
  if (!codeMap || f.dialect !== 'static' || f.platform) return false;
  const target = targetOf(f);
  const snap = codeMap.baselines[target];
  if (!snap || !kiroAnswerFor(target)) return false;
  return changesSince(ownMapped(f), snap, codeMap.files).size > 0;
}
/** The open diagram whose history title is `title`, if any. */
const diagramFileOf = (title: string): OpenFile | undefined => state.files.find((x) => isDiagram(x) && historyKey(x) === title);
const STALE_VIEW_TIP = 'Its block’s code changed after this view was drawn: it may no longer show what the code does. Ask Kiro to update the diagram it belongs to, which redraws it, or Generate… → Redraw.';

/**
 * Connects each diagram to the one above it, and decides which of its blocks are context.
 *
 * Done after every file is loaded, because a child can be read before its parent. A diagram
 * nobody arranged by hand is laid out again here with its ports left out, so the layout is
 * spent on the subsystem's own blocks. A saved arrangement is kept — unless it positions a
 * block that is now a port: it was arranged round that block, for a drawing that no longer
 * exists, so it is re-derived (and not written back until someone moves something).
 */
function linkLevels(files: OpenFile[], before?: ReadonlyMap<string, Model>): void {
  const statics = files.filter((f) => f.dialect === 'static');
  for (const f of files) if (f.platform) syncPlatform(f, files, before?.get(f.name));
  const byTarget = new Map(statics.map((f) => [targetOf(f), f] as const));
  for (const f of statics) {
    const t = targetOf(f);
    const up = t.includes('/') ? byTarget.get(t.slice(0, t.lastIndexOf('/'))) : undefined;
    f.parent = up?.name;
    // The subsystem's own block up there, whose arrows say which ports are inputs and outputs.
    const self = up?.model.elements.find((e) => e.detail === t)?.id;
    f.ports = contextIds(f.model, up?.model, self);
    f.pending = f.model.elements.length > 0;
    const stale = [...f.ports].some((id) => f.layout[id]);
    const reworked = f.layoutDirty && !stale && reworkedSince(withoutPorts(f.model, f.ports), f.layout, before?.get(f.name));
    if (!f.layoutDirty || stale || reworked) {
      f.layout = arrangeFor(f.model, paneSize(), f.ports).layout;
      if (stale || reworked) f.layoutDirty = false;
      if (reworked) { relaidOut.push(f.label); saveLayoutFor(f.name, {}); } // the old arrangement fits nothing now
    } else {
      // Fills in whatever toFile left raw: new blocks since the last save, and (ports aside)
      // nothing else, since mergeLayout only ever adds a position, never moves one.
      f.layout = mergeLayoutKeepExtra(withoutPorts(f.model, f.ports), f.layout);
    }
  }
}

/**
 * The platform drawn as a diagram: its model is derived from the platform each time the platform
 * changes, so it is laid out, routed and drawn exactly as every other diagram is. Held ids are
 * named from the component diagrams of `files`, which during a reload are not open yet.
 */
/** A platform as it is drawn, its held blocks named from the component diagrams: the review and Compare alike. */
function platformDrawing(p: Platform, files: readonly OpenFile[] = state.files): Model {
  const names = new Map<string, string>();
  for (const g of files) if (g.dialect === 'static') for (const e of g.model.elements) { names.set(e.id, e.name); names.set(norm(e.name), e.name); }
  return platformModel(p, (ref) => names.get(ref) ?? names.get(norm(ref)) ?? ref);
}

function syncPlatform(f: OpenFile, files: readonly OpenFile[] = state.files, previous?: Model): void {
  if (!f.platform) return;
  const before = f.model;
  f.model = platformDrawing(f.platform, files);
  f.ports = new Set();
  const same = before.elements.map((e) => e.id).join() === f.model.elements.map((e) => e.id).join()
    && before.links.map((l) => `${l.from}>${l.to}`).join() === f.model.links.map((l) => `${l.from}>${l.to}`).join();
  if (f.layoutDirty && reworkedSince(f.model, f.layout, previous ?? before)) { f.layoutDirty = false; relaidOut.push(f.label); saveLayoutFor(f.name, {}); }
  if (f.layoutDirty) f.layout = mergeLayoutKeepExtra(f.model, f.layout);
  else if (!same || !Object.keys(f.layout).length) { f.layout = arrangeFor(f.model, paneSize()).layout; f.geometry = undefined; f.pending = true; }
}

/** Diagrams laid out afresh on the last reload because Kiro reworked them; said once, then cleared. */
let relaidOut: string[] = [];

/** Whether a diagram changed too much since its saved arrangement for that to be kept (core/layout.ts). */
function reworkedSince(m: Model, saved: Layout, previous?: Model): boolean {
  const linkKeys = (x: Model) => x.links.map((l) => `${l.from}>${l.to}`);
  return changedALot(m.elements.map((e) => e.id), saved, previous && previous.elements.length ? { before: linkKeys(previous), after: linkKeys(m) } : undefined);
}

/** Room the card takes on the left of the canvas; diagrams are fitted beside it. */
const CARD_INSET = 324;

/**
 * Bumped whenever every layout has to be redone (a reload, or a change of engine, line style
 * or merging). A layout still being worked out for an older round is thrown away when it lands.
 */
let layoutRound = 0;

/**
 * What another layout would visibly gain over the one on screen, in words, or nothing. Only what
 * a reviewer sees counts, and only when nothing they see gets worse: the overall score also
 * weighs corners and lines running side by side, and offering a layout for those read as
 * "0 crossings instead of 0 crossings", which then changed nothing anyone could see.
 */
function clearerBy(own: Metrics, other: Metrics): string[] {
  const seen: Array<[keyof Metrics, string, string]> = [
    ['crossings', 'crossing', 'crossings'],
    ['wraps', 'line round the outside', 'lines round the outside'],
    ['through', 'line through a block', 'lines through a block'],
    ['labelClash', 'label on top of another', 'labels on top of others'],
  ];
  if (seen.some(([k]) => (other[k] as number) > (own[k] as number))) return [];
  const gains = seen.filter(([k]) => (other[k] as number) < (own[k] as number))
    .map(([k, one, many]) => { const n = other[k] as number; return `${n || 'no'} ${n === 1 ? one : many} instead of ${own[k] as number}`; });
  const pct = (s: number) => Math.round(Math.min(1, s) * 100);
  if (pct(other.scale) - pct(own.scale) >= 15) gains.push(`drawn at ${pct(other.scale)}% instead of ${pct(own.scale)}%`);
  return gains;
}

/**
 * Lays one diagram out with every engine allowed, measures each drawing and keeps the best
 * (core/auto.ts). Runs in the background: the diagram is already on screen, drawn by Doppelgeist's
 * own engine, and is redrawn when something better is ready.
 *
 * A layout someone arranged by hand is not replaced. If it is one an engine produced (they
 * pressed Arrange), that engine's drawing is found again and used, lines and labels included;
 * if they dragged it, it is drawn as they left it.
 */
async function layOut(f: OpenFile, round: number, fresh = false): Promise<void> {
  if ((f.dialect !== 'static' && f.dialect !== 'platform') || !f.model.elements.length) { f.pending = false; return; }
  const model = f.model;
  // Laid out as it is drawn: shared and unlinked blocks in frames of their own (core/shared-blocks.ts).
  const drawn = f.platform ? model : withSharedBlocks(model, f.ports, f !== ghostFile());
  const o = { ports: f.ports, title: contextOf(f)?.title, style: state.routeStyle, merge: state.showBuses };
  const pane = { ...paneSize(), inset: CARD_INSET };
  try {
    if (f.layoutDirty && !fresh) {
      const hit = await matchSaved(drawn, f.layout, o, pane);
      if (round !== layoutRound || f.model !== model) return;
      // A layout arranged by hand is drawn where it was left, with connectors on a dense diagram
      // as an engine's drawing would have them.
      f.geometry = hit?.geometry ?? doppelThinned(drawn, f.layout, { ...o, selected: null }, stubsIn(model, f.savedStubs));
      f.laidOutBy = hit ? hit.geometry.setting : 'arranged by hand'; 
      // Found exactly as an engine drew it: the engine's, whatever its file says. Marked now, so a
      // later change of labels that moves its blocks a little still finds it the engine's.
      if (hit && !f.byEngine && state.files.includes(f) && f !== ghostFile()) persistLayout(f, { byEngine: true, auto: true });
      // An engine's arrangement saved with its context hung beside the frame, from before Auto put
      // context on the frame's edge first whenever that reads clearly: kept as found, the seating
      // diagram drew its Email, Checkout and Holds pills far off the frame on every open. Taken
      // over once by a clear drawing with the context on the edge, if there is one; never one a
      // person arranged.
      if (hit && /context beside/.test(hit.geometry.setting) && f.ports.size) {
        const all = await candidates(drawn, o, pane, state.engine, state.direction);
        if (round !== layoutRound || f.model !== model) return;
        if (onEdgeInstead(f, all)) return;
      }
      // A saved layout is the reviewer's and is kept. But one saved before the engines got
      // better can be far worse than what they draw now, and nothing on screen would say so:
      // it is measured, and when Auto's best is clearly clearer the card offers it.
      const own = hit?.metrics ?? measure(drawn, f.geometry, pane);
      f.metrics = own;
      f.better = undefined;
      if (!hit) {
        const all = await candidates(drawn, o, pane, state.engine, state.direction);
        if (round !== layoutRound || f.model !== model) return;
        // An engine's arrangement whose drawing a change of labels made unfindable: the engine's
        // drawing that keeps every block where it was is the same picture with its own lines.
        // One saved before arrangements were marked (ENGINE_MARK) is the engine's if its positions are
        // exactly an engine's drawing of the approved diagram, the proposal not laid over it.
        let engineMade = !!f.byEngine;
        if (!engineMade && f.base) {
          engineMade = !!(await matchSaved(withSharedBlocks(f.base, f.ports, f !== ghostFile()), f.layout, o, pane));
          if (round !== layoutRound || f.model !== model) return;
        }
        const again = engineMade ? sameArrangement(drawn, f.ports, f.layout, all) : null; 
        // The same arrangement found again (labels changed, blocks a few pixels off), its context
        // still beside the frame: given up the same way as one found exactly.
        if (again && /context beside/.test(again.geometry.setting) && f.ports.size && onEdgeInstead(f, all)) return;
        if (again) {
          f.layout = again.layout;
          f.geometry = again.geometry;
          f.laidOutBy = again.geometry.setting;
          f.metrics = again.metrics;
          if (state.files.includes(f) && f !== ghostFile()) persistLayout(f, { byEngine: true, auto: true });
          f.pending = false;
          if (f.name === state.activeName) draw();
          return;
        }
        // A small change (linkLevels keeps the arrangement only then) to one an engine made: of Auto's
        // drawings, one where the blocks that were there keep the picture (each still above, below,
        // left or right of the others as it was), the new ones among them, comes first when it reads
        // clearly with the context on the edge. The reviewer compares the versions by eye.
        if (engineMade) {
          const had = withoutPorts(f.base ?? model, f.ports).elements.map((e) => e.id).filter((id) => f.layout[id]);
          const [kept] = keptPlaces(all, f.layout, had);
          if (kept && !kept.metrics.labelClash && !(kept.metrics.collide ?? 0) && !/context beside/.test(kept.geometry.setting)) {
            f.layout = kept.layout;
            f.geometry = kept.geometry;
            f.laidOutBy = kept.geometry.setting;
            f.metrics = kept.metrics;
            f.better = undefined;
            if (state.files.includes(f) && f !== ghostFile()) persistLayout(f, { byEngine: true, auto: true });
            f.pending = false;
            if (f.name === state.activeName) draw();
            return;
          }
        }
        const [best] = all;
        const gains = best && best.score > scoreOf(own) + 0.05 ? clearerBy(own, best.metrics) : [];
        // An arrangement an engine made, kept for a small change so the versions compare by eye, gives
        // way when the change made it messy: Auto's drawing clearly better (no worse in any way, and
        // two crossings or a line round the outside fewer) is taken instead; and always when kept it
        // cannot be read (a label on another, shapes on top of each other) and Auto's can: the places
        // are kept only while the drawing stays clean. One arranged by hand is the reviewer's: it is
        // only offered.
        const unreadable = (x: Metrics) => x.labelClash > 0 || (x.collide ?? 0) > 0;
        if (f.byEngine && best && ((gains.length && best.score > scoreOf(own) + 0.1) || (unreadable(own) && !unreadable(best.metrics)))) {
          f.layout = best.layout;
          f.geometry = best.geometry;
          f.laidOutBy = best.geometry.setting;
          f.metrics = best.metrics;
          if (state.files.includes(f) && f !== ghostFile()) persistLayout(f, { byEngine: true, auto: true });
        } else if (gains.length) f.better = { gains, setting: best!.geometry.setting };
      }
    } else {
      const [best] = await candidates(drawn, o, pane, state.engine, state.direction);
      if (round !== layoutRound || f.model !== model || !best) return; 
      f.layout = best.layout;
      // Kept whichever engine drew it: a drawing with stubs cannot be re-derived from the
      // positions alone. The renderer drops it the moment it stops matching the layout.
      f.geometry = best.geometry;
      f.laidOutBy = best.geometry.setting;
      f.metrics = best.metrics;
      f.better = undefined;
      // Kept as Arrange's is: Kiro's next small change is drawn on it, its new blocks beside the rest,
      // so a version and the one before it are compared by eye. Laid out afresh each time, the
      // Séance Room's platform moved every box for one box added. Not a version shown, nor a sketch.
      if (state.files.includes(f) && f !== ghostFile()) { f.layoutDirty = true; persistLayout(f, { byEngine: true, auto: true }); }
    }
  } catch (err) {
    // An engine that fails leaves the diagram exactly as Doppelgeist's own engine drew it.
    console.warn(`layout of ${f.name} failed`, err);
  }
  f.pending = false;
  if (f.name === state.activeName) draw();
}

/**
 * An engine's arrangement with its context hung beside the frame, given up for Auto's best drawing
 * when that one has the context on the frame's edge and reads clearly. Saved, so it is done once.
 */
function onEdgeInstead(f: OpenFile, all: readonly Candidate[]): boolean {
  const [best] = all; 
  if (!best || /context beside/.test(best.geometry.setting) || best.metrics.labelClash || (best.metrics.collide ?? 0)) return false;
  f.layout = best.layout;
  f.geometry = best.geometry;
  f.laidOutBy = best.geometry.setting;
  f.metrics = best.metrics;
  f.better = undefined;
  if (state.files.includes(f) && f !== ghostFile()) { f.layoutDirty = true; persistLayout(f, { byEngine: true, auto: true }); }
  f.pending = false;
  if (f.name === state.activeName) draw();
  return true;
}

/** Every diagram, the open one first so the one being looked at is never last in line. */
async function layOutAll(skip?: OpenFile, kept?: ReadonlySet<OpenFile>): Promise<void> {
  const round = ++layoutRound;
  const order = [...state.files].sort((a, b) => Number(b.name === state.activeName) - Number(a.name === state.activeName));
  for (const f of order) {
    if (round !== layoutRound) return;
    if (f === skip || kept?.has(f)) continue;
    await layOut(f, round);
  }
}

/** The subsystem's own name, as the diagram above calls it, for the frame round its blocks. */
function contextOf(f: OpenFile): Context | null {
  if (!f.ports.size) return null;
  const up = state.files.find((x) => x.name === f.parent);
  const me = up?.model.elements.find((e) => e.detail === targetOf(f));
  return { ports: f.ports, title: me?.name ?? f.label };
}

/** Lays a model out for a file, leaving its context out of the arrangement. */
const innerOf = (f: OpenFile, m: Model = f.model) => withoutPorts(m, f.ports);

/**
 * Lays Kiro's proposal over the diagram it is for, so it is reviewed where it will live.
 * A proposal for a diagram that does not exist yet becomes that diagram, marked new, in the
 * place Approve will write it.
 */
/** A diagram by its path under architecture/ without `.md`: proposed in the same file, else on file. */
function diagramFor(files: OpenFile[], t: string, except: Proposal): Model | undefined {
  const q = proposals.find((x) => x !== except && pickTarget(files, x).replace(/\.md$/i, '') === t);
  return q?.model ?? files.find((f) => archPath(f.name).rel.replace(/\.md$/i, '') === t)?.model;
}

function carryProposal(files: OpenFile[], p: Proposal, target: string): void {
  const name = `architecture/${target}`;
  let host = files.find((f) => f.name === name);
  if (!host) {
    host = toFile(name, '');
    host.model = { ...emptyModel(), title: p.model.title };
    host.isNew = true;
    files.push(host);
  }
  host.base = host.model;
  // Blocks a split moves into a subsystem's own diagram leave this one (core/review.ts movedOut).
  host.model = overlay(host.model, p.model, movedOut(host.model, p.model, (t) => diagramFor(files, t, p)));
  // A saved arrangement is left as saved, as toFile leaves it: linkLevels, which both callers run
  // next, knows which blocks are context and places only the newcomers. Merged here, the proposal's
  // context blocks got invented places, read there as positions stale from before they were context,
  // and Kiro adding three blocks to the ticket-holds Holds diagram moved the three that were there.
  if (!host.layoutDirty) host.layout = mergeLayout(innerOf(host), host.layout);
  host.proposedBy = p.name;
  host.proposedTitle = p.title;
}

/**
 * The page's data comes from the local tool (`npx doppel`, or the extension): /api/state
 * returns the HOST project's own files, so Doppelgeist dropped into someone else's repo shows THEIR
 * architecture. With no server the page opens empty and says so; it carries no sample of its own.
 */
/** Two models that say the same design, where each block opens into aside (core/changes.ts, opened). */
function sameButLinks(a: Model, b: Model): boolean {
  const unlinked = (x: Model) => print({ ...x, elements: x.elements.map(({ detail: _opens, ...e }) => e) });
  return unlinked(a) === unlinked(b);
}

async function loadProject(): Promise<{ files: OpenFile[]; proposals: { name: string; text: string } | null; source: string; drift: State['drift'] }> {
  try {
    const res = await fetch('/api/state');
    // A static host does not 404 this: it serves index.html with a 200 (SPA fallback), so
    // content type is what distinguishes "no server" from "real API", not the status code.
    const isJson = res.headers.get('content-type')?.includes('application/json');
    if (res.ok && isJson) {
      const data = await res.json() as {
        ok?: boolean;
        project?: string;
        proposalsFile?: { name: string; text: string } | null;
        architectureFiles?: { name: string; text: string }[];
        drafts?: { name: string; text: string; mtime?: number }[];
        entries?: { id: string; state: 'in-sync' | 'stale' | 'no-code' }[];
        layouts?: Record<string, Layout>; autoLayouts?: string[];
        appearance?: unknown;
        draft?: DraftStatus;
        history?: Record<string, Version[]>;
        historyCurrent?: Record<string, string>;
        historyBaseline?: { at: string } | null;
      };
      if (data.ok) {
        showDraft(data.draft);
        projectHistory = data.history ?? {};
        historyCurrent = data.historyCurrent ?? {};
        historyBaseline = data.historyBaseline ?? null;
        void refreshCodeMap();
        // Must land before toFile runs: that is where a file picks up its arrangement.
        projectLayouts = data.layouts ?? {};
        projectAutoLayouts = new Set(data.autoLayouts ?? []);
        layoutsFromServer = true;
        projectAppearance = data.appearance ? normaliseAppearance(data.appearance) : null;
        chooseAppearance();
        const files: OpenFile[] = [];
        for (const a of data.architectureFiles ?? []) {
          // platform.md is not a component diagram, but it is shown: as the Platform tab.
          if (!isApprovedArchitectureFile(a.name) && archPath(a.name).dialect !== 'platform') continue;
          files.push(toFile(`architecture/${a.name}`, a.text));
        }
        // Ghost mode's drafts, each shown where Approve will write it: a new diagram, or the working
        // copy of one that is approved, which is then what the canvas shows for it.
        for (const d of data.drafts ?? []) {
          const name = `architecture/${d.name.replace(/^drafts\//, '')}`;
          const there = files.find((f) => f.name === name);
          if (there) {
            // A working copy that says what the approved diagram says, links to what was drawn inside
            // blocks aside, is no draft: nothing in it to approve. The bakery's overview showed
            // "draft" in the tree and was missing from Approve. Its links are the approved file's too.
            const drafted = parse(d.text);
            if (sameButLinks(drafted, there.model)) {
              for (const e of drafted.elements) {
                const was = there.model.elements.find((x) => x.id === e.id);
                if (e.detail && was && was.detail !== e.detail) {
                  void fetch('/api/detail-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: archPath(there.name).rel, id: e.id, detail: e.detail }) }).catch(() => undefined);
                }
              }
              there.model = drafted;
              continue;
            }
            there.base = there.model;
            there.model = drafted;
            there.draft = d.name;
            if (d.mtime) there.draftAt = d.mtime;
            there.layoutDirty = true;
            continue;
          }
          const f = toFile(name, d.text);
          f.isNew = true;
          f.draft = d.name;
          if (d.mtime) f.draftAt = d.mtime;
          // Drawn by hand, its blocks stay where they were put (toFile reads the saved arrangement). One
          // nobody has arranged yet, Kiro's sketch or an inner diagram, is laid out like any diagram.
          files.push(f);
        }
        // What this names is the PROJECT, not the open file. Naming the proposals file here
        // read as though the canvas were showing it, which contradicted the tab and the
        // status bar whenever an architecture file was open.
        const source = data.project ?? 'this project';
        const drift: State['drift'] = {};
        for (const e of data.entries ?? []) drift[e.id] = e.state;
        return { files, proposals: data.proposalsFile ?? null, source, drift };
      }
    }
  } catch {
    // no local server: nothing to show
  }
  projectLayouts = {};
  return {
    files: [],
    proposals: null,
    source: 'no project server',
    drift: {},
  };
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * A short note at the bottom. Long enough to read: four seconds, and a little more for every word past
 * the first few (Kiro's replies and the reasons something was not done are a sentence or two), up to
 * twelve. A newer note replaces the one showing and starts its own time, not the older one's.
 */
function toast(msg: string) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer);
  const words = msg.trim().split(/\s+/).length;
  toastTimer = setTimeout(() => t.classList.remove('on'), Math.min(12_000, 4000 + Math.max(0, words - 8) * 350));
}

/** Replaces the active file's model after an edit, keeping positions already chosen. */
function setModel(m: Model) {
  const f = active();
  if (!f || f.platform) return; // the platform's blocks come from platform.md, changed in its panel
  const before = f.model;
  f.model = m;
  if (f === ghostFile()) ghost.edited(before, m);
  if (f === ghostFile() && !f.draft) f.draft = draftPathOf(f);
  // A draft is saved as it changes. An edit is not an arrangement: only a block placed by hand
  // (dragged, dropped where clicked, a line's end chosen) makes one. Marking every edit as one froze
  // a diagram Kiro drew where its ghosts happened to be, drawn without the engines, their routing or
  // their lettered connectors, and Auto never laid it out again.
  if (f.draft) saveDraftSoon(f);
  f.edited = true;
  // Pinned pills (`@pin:`) and chosen link ends (`@end:`) live in the layout too, and outlast an edit.
  // Only those: an old position for a block that became a pill is meant to go (see toFile).
  const kept = Object.fromEntries(Object.entries(f.layout).filter(([k]) => k.startsWith('@')));
  f.layout = { ...mergeLayout(innerOf(f, m), f.layout), ...kept };
  persistLayout(f);
  draw();
  // A diagram nobody arranged by hand is re-laid out once the edit is in; one they did keeps
  // its positions, and its new block goes beside what it links to.
  if (!f.layoutDirty) void layOut(f, layoutRound);
}

// ---------------------------------------------------------------- tree and tabs

/**
 * The diagrams looked at before and after this one, as Compare has them (cmpTrail): going down into
 * a block's diagram and back up, or between a diagram and its views, is one click or Alt+← / Alt+→,
 * not a hunt through the tabs or the tree.
 */
const reviewTrail = { back: [] as string[], fwd: [] as string[], stepping: false };
function reviewStep(dir: 'back' | 'fwd'): void {
  const from = dir === 'back' ? reviewTrail.back : reviewTrail.fwd, to = dir === 'back' ? reviewTrail.fwd : reviewTrail.back;
  let next: string | undefined;
  // A diagram since removed (approved under another name, a draft discarded) is skipped.
  while ((next = from.pop()) !== undefined && !state.files.some((f) => f.name === next));
  if (next === undefined) return;
  if (state.activeName) to.push(state.activeName);
  reviewTrail.stepping = true;
  try { openFile(next); } finally { reviewTrail.stepping = false; }
}
const reviewNameOf = (name: string): string => state.files.find((f) => f.name === name)?.label ?? name.split('/').pop()!.replace(/\.md$/i, '');
function drawReviewNav(): void {
  const nav = document.querySelector<HTMLElement>('#reviewNav');
  if (!nav) return;
  const live = (xs: string[]) => [...xs].reverse().find((n) => state.files.some((f) => f.name === n));
  const prev = live(reviewTrail.back), next = live(reviewTrail.fwd);
  const sig = `${prev ?? ''}|${next ?? ''}|${prev ? reviewNameOf(prev) : ''}`;
  if (nav.dataset.sig === sig) return;
  nav.dataset.sig = sig;
  const back = elt('button', 'small cmpNavBtn back');
  back.type = 'button';
  back.append(elt('span', 'arrow', '←'), elt('span', 'to', prev ? reviewNameOf(prev) : 'Back'));
  back.disabled = !prev;
  back.title = prev ? `Back to ${reviewNameOf(prev)} (Alt+←)` : 'Back: no diagram looked at before this one yet';
  back.addEventListener('click', () => reviewStep('back'));
  const fwd = elt('button', 'small cmpNavBtn fwd', '→');
  fwd.type = 'button';
  fwd.disabled = !next;
  fwd.title = next ? `Forward to ${reviewNameOf(next)} (Alt+→)` : 'Forward';
  fwd.addEventListener('click', () => reviewStep('fwd'));
  nav.replaceChildren(back, fwd);
}
// Alt+← and Alt+→ in the review, as in Compare and as a browser goes back and forward.
window.addEventListener('keydown', (ev) => {
  if (!$('#cmpView').hidden || !ev.altKey || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return;
  if ((ev.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]')) return;
  ev.preventDefault();
  reviewStep(ev.key === 'ArrowLeft' ? 'back' : 'fwd');
});

function openFile(name: string) {
  const f = state.files.find((x) => x.name === name);
  if (!f) return;
  if (!state.openTabs.includes(name)) state.openTabs.push(name);
  arrivedTabs.delete(name);
  seenFiles.add(name);
  // A draft is being drawn by hand: going to one goes into Ghost mode, which draws it. Switched off
  // while a draft is open, it stays off until another draft is opened.
  const moving = state.activeName !== name;
  // Where the reviewer was goes on the way back, unless they are stepping along it.
  if (moving && state.activeName && !reviewTrail.stepping) {
    if (reviewTrail.back[reviewTrail.back.length - 1] !== state.activeName) reviewTrail.back.push(state.activeName);
    reviewTrail.fwd = [];
  }
  state.activeName = name;
  if (moving) ghostFollows(f);
  state.selected = null;
  // A filter carried over from another file would open this one looking half-empty.
  state.filterText = '';
  state.filterStatus = 'all';
  ($('#filterText') as HTMLInputElement).value = '';
  // A zoom belongs to the diagram it was set on, so a new file opens showing all of itself.
  resetView();
  dynFresh = true;
  staticFresh = true;
  autoView = { zoom: state.zoom, panX: state.panX, panY: state.panY };
  draw();
}

/**
 * Goes to the diagram a block opens into. A block can point at a diagram that does not exist
 * yet (the proposal is still being written, or it was never written), and saying so beats a
 * click that appears to do nothing.
 */
function openDetail(_id: string, path: string) {
  const name = `architecture/${path}.md`;
  if (!state.files.some((f) => f.name === name)) { toast(`there is no diagram at ${path} yet`); return; }
  // A block with several behaviour views (a flow and a sequence of one scan) opened into only the
  // first: the others are opened beside it, each in a tab, and those not yet looked at pulse.
  const base = /\.(state|activity|seq)$/i.test(path) ? path.replace(/\.(state|activity|seq)$/i, '') : null;
  const others = base === null ? [] : state.files.filter((f) => f.name !== name && VIEW_DIALECTS.has(f.dialect)
    && new RegExp(`^architecture/${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(state|activity|seq)\\.md$`, 'i').test(f.name));
  const fresh = others.filter((f) => !state.openTabs.includes(f.name));
  for (const f of others) {
    if (!seenFiles.has(f.name)) markArrived(f.name);
    else if (!state.openTabs.includes(f.name)) state.openTabs.push(f.name);
  }
  openFile(name);
  if (fresh.length) toast(`${fresh.length === 1 ? 'Its other view is' : `Its ${fresh.length} other views are`} in ${fresh.length === 1 ? 'a tab' : 'tabs'} beside it`);
}

const VIEW_DIALECTS = new Set<Dialect>(['state', 'activity', 'seq']);
/** What each kind of view is called on a tab, where two tabs would otherwise read the same. */
const VIEW_WORD: Partial<Record<Dialect, string>> = { state: 'states', activity: 'flow', seq: 'sequence' };
/** The diagrams opened in this page so far: a view opened beside another pulses only if not yet seen. */
const seenFiles = new Set<string>();

function closeTab(name: string) {
  state.openTabs = state.openTabs.filter((n) => n !== name);
  arrivedTabs.delete(name);
  if (state.activeName === name) {
    state.activeName = state.openTabs[state.openTabs.length - 1] ?? null;
    const next = active();
    if (next) ghostFollows(next);
  }
  draw();
}

/**
 * Ghost mode follows the diagram that is open: a new, empty diagram opens in it, since there is
 * nothing to review yet, only to draw. Any other diagram opens without it, a draft with blocks
 * included, and the Ghost switch turns it on there when it is wanted.
 */
function ghostFollows(f: OpenFile): void {
  const drawing = !!f.draft && f.dialect === 'static' && !f.model.elements.length;
  if (drawing && !ghostOn) {
    if (state.view !== 'doppel') { state.view = 'doppel'; applyView(); }
    ghostOn = true;
    ghost.opened();
    applyGhost();
  } else if ((!f.draft || f.dialect !== 'static') && ghostOn) {
    // Moving between drafts keeps it as the reviewer set it; a reviewed diagram leaves it.
    ghostOn = false;
    applyGhost();
  }
}

/** A file is stale when code was generated for one of its elements and has since drifted
 *  from it. 'no-code' is not drift: nothing was generated, so nothing can disagree yet. */
function isStale(f: OpenFile): boolean {
  return f.model.elements.some((e) => state.drift[e.id] === 'stale');
}

/** Title case for a folder name, so "irrigation" reads as a feature, not a path fragment. */
const featureTitle = (feature: string) => feature ? feature.charAt(0).toUpperCase() + feature.slice(1) : 'System';

/** The dot carries the file's state and nothing else; the tag beside the name carries the
 *  dialect. One job per mark, so a healthy row never says the same thing twice. */
function statusClass(f: OpenFile): string {
  if (pendingCount(f.model)) return 'prop';
  if (isStale(f)) return 'stale';
  return isDiagram(f) ? 'app' : 'gen';
}

/** The words and mark for a behaviour view's kind, so a state machine and a flow of one block differ at a glance. */
const VIEW_KIND: Record<string, string> = { state: '◎ states', seq: '⇄ sequence', activity: '◇ flow' };

/**
 * One file in the tree. In the design tree it sits `depth` levels in, and a file with others under
 * it has a twist to fold them (`kids`: how many there are, shown while folded).
 */
function treeRow(f: OpenFile, depth = 0, kids = 0): HTMLButtonElement {
  const b = document.createElement('button');
  const view = f.dialect === 'state' || f.dialect === 'seq' || f.dialect === 'activity';
  b.className = `treeItem${f.name === state.activeName ? ' on' : ''}${view ? ' view' : ''}${depth ? ' nested' : ''}`;
  b.title = f.name; // the extension and the full path live here, not in the label
  b.style.setProperty('--depth', String(depth));

  if (state.groupMode === 'feature') {
    const folded = state.collapsed.has(f.name);
    const twist = document.createElement('span');
    twist.className = `twist${kids ? '' : ' none'}${folded ? ' closed' : ''}`;
    twist.textContent = kids ? '▾' : '';
    if (kids) {
      twist.title = folded ? `Show the ${kids} under it` : 'Fold';
      twist.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (folded) state.collapsed.delete(f.name); else state.collapsed.add(f.name);
        drawTree();
      });
    }
    b.append(twist);
  }

  const ic = document.createElement('i');
  ic.className = `ic ${statusClass(f)}`;
  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = f.label;
  b.append(ic, nm);
  // Code changed since this diagram was approved, as its tab says it (drawTabs); a view, since it was drawn.
  if (codeChangedSince(f) || viewStale(f)) {
    const warn = elt('span', 'tabDrift', '⚠');
    warn.title = viewStale(f) ? STALE_VIEW_TIP : 'Code changed since approved: open it to see the drift card';
    b.append(warn);
  }

  const tag = document.createElement('span');
  const pending = pendingCount(f.model);
  if (pending) {
    tag.className = 'tag pending';
    tag.textContent = f.draft ? `draft · ${pending}` : f.isNew ? `new · ${pending}` : `${pending} pending`;
  } else if (f.draft) {
    tag.className = 'tag pending';
    tag.textContent = 'draft';
  } else {
    tag.className = `kindTag${view ? ` ${f.dialect}` : ''}`;
    tag.textContent = VIEW_KIND[f.dialect] ?? (f.dialect === 'static' ? 'diagram' : f.dialect);
  }
  b.append(tag);
  if (kids && state.collapsed.has(f.name)) b.append(Object.assign(document.createElement('span'), { className: 'ct', textContent: `+${kids}` }));

  // Delete is on the row of the file it deletes, there when the row is pointed at. The platform too:
  // the confirmation says what it is.
  if (f.editable && f.name.startsWith('architecture/')) {
    const del = document.createElement('span');
    del.className = 'treeDel';
    del.textContent = '✕';
    del.title = f.draft ? `Delete ${f.label}: its draft${f.isNew ? '' : ' and file'}…` : `Delete ${f.name}…`;
    del.setAttribute('role', 'button');
    del.addEventListener('click', (ev) => { ev.stopPropagation(); void deleteDiagram(f); });
    b.append(del);
  }
  b.addEventListener('click', () => openFile(f.name));
  return b;
}

/**
 * Everything the tree draws from, as one short string. draw() runs on every selection,
 * drag and filter keystroke, and the tree is identical across almost all of them — so it
 * is rebuilt only when one of these actually changes.
 */
function treeSignature(): string {
  const files = state.files.map((f) => {
    const opens = f.dialect === 'static' ? f.model.elements.map((e) => e.detail ?? '').filter(Boolean).join(',') : '';
    return `${f.name}|${f.isNew ? 1 : 0}|${f.draft ? 1 : 0}|${f.label}|${f.feature}|${f.dialect}|${pendingCount(f.model)}|${isStale(f) ? 1 : 0}|${opens}|${codeChangedSince(f) || viewStale(f) ? 'drift' : ''}`;
  });
  return [state.activeName, state.groupMode, [...state.collapsed].sort().join(','), ...files].join('\n');
}

let lastTreeSig: string | null = null;

function drawTree() {
  const sig = treeSignature();
  if (sig === lastTreeSig) return;
  lastTreeSig = sig;

  const body = $('#treeBody');
  body.replaceChildren();

  for (const btn of document.querySelectorAll<HTMLButtonElement>('#groupMode button')) {
    btn.classList.toggle('on', btn.dataset['mode'] === state.groupMode);
  }

  // Every file is grouped the same way. There is no separate "under review" shelf any
  // more: a diagram is reviewed where it lives, and its own elements say whether anyone
  // has approved them, so a second place to look was just somewhere to forget to look.
  const approved = state.files;

  // Design mode: the diagrams as they open into each other, each behaviour view under the
  // diagram it belongs to. A flat list per folder put an inner diagram at the bottom, away from
  // the subsystem it is inside, and a block's state machine nowhere near its block.
  if (state.groupMode === 'feature') {
    drawDesignTree(body, approved);
    drawCrumb();
    return;
  }
  // Folder mode shows the literal containing directory.
  const keyOf = (f: OpenFile) => state.groupMode === 'feature'
    ? featureTitle(f.feature)
    : (f.name.split('/').slice(0, -1).join('/') || 'architecture');

  const groups = new Map<string, OpenFile[]>();
  for (const f of approved) {
    const k = keyOf(f);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(f);
  }

  const section = (title: string, files: OpenFile[]) => {
    const collapsed = state.collapsed.has(title);
    const head = document.createElement('button');
    head.className = `treeGroup${collapsed ? ' closed' : ''}`;
    const chev = document.createElement('span');
    chev.className = 'chev';
    chev.textContent = '▾';
    const nm = document.createElement('span');
    nm.className = 'gname';
    nm.textContent = title;
    head.append(chev, nm);

    const staleCount = files.filter(isStale).length;
    if (staleCount) {
      const warn = document.createElement('span');
      warn.className = 'warn';
      warn.textContent = `${staleCount} stale`;
      head.append(warn);
    }
    const ct = document.createElement('span');
    ct.className = 'ct';
    ct.textContent = String(files.length);
    head.append(ct);
    head.addEventListener('click', () => {
      if (collapsed) state.collapsed.delete(title); else state.collapsed.add(title);
      drawTree();
    });
    body.append(head);
    if (collapsed) return;
    for (const f of files) body.append(treeRow(f));
  };

  for (const [title, files] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    section(title, files);
  }
  if (!groups.size) {
    const e = document.createElement('div');
    e.className = 'treeEmpty';
    e.textContent = 'nothing approved yet';
    body.append(e);
  }

  drawCrumb();
}

/**
 * Where a file sits in the design tree: under the diagram with a block that opens into it, else
 * under the diagram its folder is named after (bms-firmware/measurement/temp-scan.seq.md is beside
 * Measurement, under bms-firmware/measurement.md). A file with neither is a root.
 */
function treeParents(files: readonly OpenFile[]): Map<OpenFile, OpenFile> {
  const relOf = (f: OpenFile) => archPath(f.name).rel.replace(/\.md$/i, '');
  const diagrams = files.filter((f) => f.dialect === 'static');
  const byRel = new Map(diagrams.map((f) => [relOf(f), f] as const));
  const opener = new Map<string, OpenFile>();
  for (const g of diagrams) for (const e of g.model.elements) if (e.detail && !opener.has(e.detail)) opener.set(e.detail, g);
  const parent = new Map<OpenFile, OpenFile>();
  for (const f of files) {
    const rel = relOf(f);
    const dir = rel.split('/').slice(0, -1).join('/');
    const p = opener.get(rel) ?? (dir ? byRel.get(dir) : undefined);
    if (p && p !== f) parent.set(f, p);
  }
  // A loop (two diagrams opening into each other) would hide both: the first one met is a root.
  for (const f of files) {
    const seen = new Set<OpenFile>([f]);
    for (let p = parent.get(f); p; p = parent.get(p)) {
      if (seen.has(p)) { parent.delete(f); break; }
      seen.add(p);
    }
  }
  return parent;
}

function drawDesignTree(body: HTMLElement, files: readonly OpenFile[]): void {
  const parent = treeParents(files);
  const kids = new Map<OpenFile, OpenFile[]>();
  const roots: OpenFile[] = [];
  for (const f of files) {
    const p = parent.get(f);
    if (p) { if (!kids.has(p)) kids.set(p, []); kids.get(p)!.push(f); } else roots.push(f);
  }
  // Diagrams before views, then by name; the platform first among the roots, as what all runs on.
  const rank = (f: OpenFile) => (f.dialect === 'platform' ? 0 : f.dialect === 'static' ? 1 : 2);
  const order = (xs: OpenFile[]) => xs.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
  const all = (f: OpenFile): number => (kids.get(f) ?? []).reduce((n, c) => n + 1 + all(c), 0);
  // The file open now is never folded out of sight.
  const open = files.find((f) => f.name === state.activeName);
  for (let p = open ? parent.get(open) : undefined; p; p = parent.get(p)) state.collapsed.delete(p.name);
  const walk = (f: OpenFile, depth: number) => {
    const under = order(kids.get(f) ?? []);
    body.append(treeRow(f, depth, under.length ? all(f) : 0));
    if (state.collapsed.has(f.name)) return;
    for (const c of under) walk(c, depth + 1);
  };
  for (const r of order(roots)) walk(r, 0);
  if (!files.length) {
    const e = document.createElement('div');
    e.className = 'treeEmpty';
    e.textContent = 'nothing approved yet';
    body.append(e);
  }
}

/** The destination, spelled out as a path and clickable to change. */
/** Where approving the file now open would write: always the diagram itself. */
function approveTarget(): string | null {
  const f = active();
  return f?.editable ? archPath(f.name).rel : null;
}

function drawCrumb() {
  const bar = $('#crumbBar');
  const btn = $('#crumbPath');
  const target = approveTarget();
  const f = active();
  const show = !!f?.editable && target !== null && (f.isNew || pendingCount(f.model) > 0);
  bar.hidden = !show;
  if (!show) return;

  btn.replaceChildren();
  ['architecture', ...target.split('/')].forEach((part, i) => {
    if (i) {
      const sep = document.createElement('span');
      sep.className = 'crumbSep';
      sep.textContent = '›';
      btn.append(sep);
    }
    const sp = document.createElement('span');
    sp.className = 'crumb';
    sp.textContent = part;
    btn.append(sp);
  });
}

/** Changing the destination by hand. Only a diagram that does not exist yet has one to
 *  choose; anything else is approved where it already is. Anything that would climb out of
 *  architecture/, overwrite a proposals file, or not be a diagram is refused. */
function editTarget() {
  const host = active();
  const hostTarget = host ? archPath(host.name).rel : null;
  const mine = proposals.find((x) => x.name === host?.proposedBy && x.title === host?.proposedTitle);
  if (!host?.isNew || !mine || hostTarget === null) { toast('this file is approved in place'); return; }
  const input = window.prompt(
    'Where should Approve write, relative to architecture/?\n\nUse a folder to group a feature, e.g. irrigation/irrigation.md',
    hostTarget);
  if (input === null) return;
  const next = normaliseTarget(input);
  if (!next) { toast('needs to be a .md path inside architecture/'); return; }
  // Move the proposal: the diagram it was going to create goes, and it lands on the new one.
  state.files = state.files.filter((x) => x !== host);
  state.openTabs = state.openTabs.filter((n) => n !== host.name);
  persistTarget(proposalKey(mine), next);
  carryProposal(state.files, mine, next);
  linkLevels(state.files);
  openFile(`architecture/${next}`);
  toast(`approve will write architecture/${next}`);
}

let lastDetailSig: string | null = null;
let lastTabsSig: string | null = null;

/** Tabs Kiro's answer opened that the reviewer has not looked at yet, with when each arrived. */
const arrivedTabs = new Map<string, number>();
/** How long an arrived tab pulses; after that it keeps a quiet marker until it is opened. */
const PULSE_MS = 4800;

/** Opens a diagram Kiro just proposed in a tab of its own, without going to it, and pulses the tab. */
function markArrived(name: string): void {
  if (!state.openTabs.includes(name)) state.openTabs.push(name);
  arrivedTabs.set(name, Date.now());
  // The pulse ends on its own; the tab is drawn again then to drop it, keeping the marker.
  setTimeout(() => { lastTabsSig = null; drawTabs(); }, PULSE_MS + 50);
}

function drawTabs() {
  drawReviewNav();
  if (renamingTab) return; // typing the new name in it
  const g = ghostFile();
  const sig = [state.activeName, g ? `${g.name}|${draftBadge(g).text}|${isNewDraft(g)}` : '', ...state.openTabs.map((n) => {
    const f = state.files.find((x) => x.name === n);
    const at = arrivedTabs.get(n);
    return `${n}|${f && pendingCount(f.model) ? 1 : 0}|${f?.label ?? ''}|${at === undefined ? '' : Date.now() - at < PULSE_MS ? 'pulse' : 'new'}|${f && (codeChangedSince(f) || viewStale(f)) ? 'drift' : ''}`;
  })].join('\n');
  if (sig === lastTabsSig) return;
  lastTabsSig = sig;

  const bar = $('#tabbar');
  bar.replaceChildren();
  for (const name of state.openTabs) {
    const f = state.files.find((x) => x.name === name);
    if (!f) continue;
    const tab = document.createElement('button');
    const at = arrivedTabs.get(name);
    tab.className = `tab${name === state.activeName ? ' on' : ''}${at === undefined ? '' : Date.now() - at < PULSE_MS ? ' arrived pulse' : ' arrived'}`;
    if (at !== undefined) tab.title = 'Kiro just proposed this: open it to review';
    tab.innerHTML = `<i class="ic ${pendingCount(f.model) ? 'editing' : 'approved'}"></i><span></span><span class="x">×</span>`;
    // Two views of one block both read "temp-scan": the kind of view tells them apart.
    const twin = VIEW_DIALECTS.has(f.dialect) && state.openTabs.some((n) => n !== name && state.files.find((x) => x.name === n)?.label === f.label);
    (tab.querySelector('span') as HTMLElement).textContent = twin ? `${f.label} · ${VIEW_WORD[f.dialect] ?? f.dialect}` : f.label;
    // Ghost mode: the open draft's tab is where its name is changed and where it says it is saved.
    if (f === g) {
      const b = draftBadge(f);
      const x = tab.querySelector('.x')!;
      if (isNewDraft(f)) {
        const pen = elt('span', 'tabPen', '✎');
        pen.title = 'Rename this diagram: its file is renamed with it';
        pen.addEventListener('click', (ev) => { ev.stopPropagation(); renameInTab(); });
        tab.insertBefore(pen, x);
        tab.addEventListener('dblclick', () => renameInTab());
      }
      const saved = elt('span', `tabSaved ${b.cls}`, b.text);
      tab.insertBefore(saved, x);
      tab.title = b.tip;
    }
    // Code changed since this diagram was approved: said on its tab, so it is seen from any other.
    if (codeChangedSince(f) || viewStale(f)) {
      const warn = elt('span', 'tabDrift', '⚠');
      warn.title = viewStale(f) ? STALE_VIEW_TIP : 'Code changed since approved: open it to see the drift card';
      tab.insertBefore(warn, tab.querySelector('.x'));
      if (at === undefined && f !== g) tab.title = warn.title;
    }
    tab.dataset.file = name;
    tab.addEventListener('click', () => openFile(name));
    (tab.querySelector('.x') as HTMLElement).addEventListener('click', (ev) => { ev.stopPropagation(); closeTab(name); });
    // Middle-click closes, the way it does in every editor and browser tab strip. It has to
    // be auxclick rather than mouseup: a middle press inside the bar otherwise starts the
    // browser's own autoscroll, which then eats the release.
    tab.addEventListener('auxclick', (ev) => {
      if ((ev as MouseEvent).button !== 1) return;
      ev.preventDefault();
      closeTab(name);
    });
    tab.addEventListener('pointerdown', (ev) => { if ((ev as PointerEvent).button === 1) ev.preventDefault(); });
    bar.append(tab);
  }
}

/** Whether the open draft is saved, for its tab: a word on the tab, the path and time on hover. */
function draftBadge(f: OpenFile): { text: string; cls: string; tip: string } {
  const path = draftPathOf(f);
  const s = draftSaves.get(f.name);
  if (!f.draft) return { text: 'approved', cls: 'copy', tip: `Approved. Your first change starts a working copy in ${path}` };
  if (s?.error) return { text: 'not saved', cls: 'err', tip: `${path} · not saved: ${s.error}` };
  // A draft read from disk and not changed since is saved, though this page has not saved it yet.
  const at = s?.at ?? (!f.edited ? f.draftAt : undefined);
  return at ? { text: '✓ saved', cls: '', tip: `${path} · saved ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` }
    : { text: 'saving…', cls: '', tip: `${path} · saving` };
}

/** The open draft's name, typed in its tab. Enter renames the diagram and its file; Esc keeps it. */
let renamingTab = false;
function renameInTab(): void {
  const f = ghostFile();
  const tab = $('#tabbar').querySelector<HTMLElement>('.tab.on');
  if (!f || !isNewDraft(f) || !tab || renamingTab) return;
  renamingTab = true;
  const box = elt('span', 'tab on renaming');
  const input = elt('input', 'gNameIn');
  input.type = 'text';
  input.value = f.label;
  input.spellcheck = false;
  input.title = 'Enter renames the file · Esc keeps the name';
  input.setAttribute('aria-label', 'Diagram name');
  box.append(input);
  tab.replaceWith(box);
  let done = false;
  const finish = async (save: boolean) => {
    if (done) return;
    done = true;
    const want = input.value.trim();
    if (save && want && want !== f.label) {
      const err = await renameDraft(f, want);
      if (err) toast(err);
    }
    renamingTab = false;
    lastTabsSig = '';
    drawTabs();
  };
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); void finish(true); }
    if (ev.key === 'Escape') { ev.preventDefault(); void finish(false); }
    ev.stopPropagation();
  });
  input.addEventListener('blur', () => void finish(true));
  input.focus();
  input.select();
}

// ---------------------------------------------------------------- element list

const STATUS_GROUPS = [
  { key: 'proposed', label: 'Proposed' },
  { key: 'modified', label: 'Modified' },
  { key: 'removed', label: 'Taken out' },
  { key: 'approved', label: 'Approved' },
] as const;

/** The block the right-click menu is for: picked out on the canvas, without opening the inspector. */
let menuTarget: string | null = null;

/** Selecting an element — from the canvas, the list, or a connection in the inspector —
 *  always means "show me its detail", so it always lands on the Inspector tab. */
function selectElement(id: string | null) {
  menuTarget = null;
  state.selected = id;
  state.rightTab = 'inspector';
  draw();
  if (id) showSelected(id);
}

/**
 * With the side panels hidden the inspector opens over the canvas; if it lands on the block
 * just selected, the view slides left just enough to show it. Sliding, never re-fitting: the
 * diagram keeps its size and nothing else moves.
 */
function showSelected(id: string): void {
  if (state.panels || state.view !== 'doppel') return;
  const node = document.querySelector<SVGGElement>(`#canvas .node[data-id="${CSS.escape(id)}"]`);
  const drawer = document.querySelector('aside')?.getBoundingClientRect();
  const k = svg.getScreenCTM()?.a;
  if (!node || !drawer || !drawer.width || !k) return;
  const r = node.getBoundingClientRect();
  const over = r.right - (drawer.left - 24);
  if (over <= 0) return;
  state.panX += over / k;
  clampPan();
  redrawCanvasOnly();
}

const DIALECT_NAMES: Record<Dialect, string> = {
  static: 'component', state: 'state machine', seq: 'sequence', activity: 'activity', platform: 'platform',
};

const activeModel = (): Model => active()?.model ?? emptyModel();

/**
 * One line per element: a status dot, the name, its kind, and a dot marking whether anyone
 * has described it. Writing that description happens in the detail view, so the row stays a
 * single line — which is what keeps a forty-element model readable without scrolling past
 * six of them. The full text is the row's tooltip.
 */
function listRow(e: Model['elements'][number]): HTMLElement {
  const row = document.createElement('div');
  row.className = `row${state.selected === e.id ? ' hl' : ''}`;
  if (e.desc) row.title = e.desc;

  const dot = document.createElement('span');
  dot.className = `dot ${e.status}`;
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = e.name;
  const kind = document.createElement('span');
  kind.className = `kind${e.kind === 'interface' ? ' iface' : ''}`;
  kind.textContent = e.kind;
  const hasDesc = document.createElement('span');
  hasDesc.className = `hasDesc${e.desc ? '' : ' off'}`;

  row.append(dot, name, kind, hasDesc);
  row.addEventListener('click', () => selectElement(e.id));
  return row;
}

const matchesFilter = (e: Model['elements'][number], q: string) =>
  !q || e.name.toLowerCase().includes(q) || e.id.toLowerCase().includes(q);

/** Renders the filter pills and the grouped rows. Called on its own while typing in the
 *  search box, so that a keystroke never rebuilds the input it was typed into. */
/**
 * The requirements panel: what each requirement says, and what serves it.
 *
 * Elements carry requirement ids, which is enough to trace with and not enough to review
 * with — `R2` says nothing about whether the thing in front of you satisfies it. So this
 * reads top-down: every requirement, one clipped line each, with the number of elements
 * serving it on the right. That number is the column worth scanning, and a 0 is the thing
 * worth finding — visible without reading any of the text.
 *
 * Opening one puts its full statement on the CANVAS rather than in this narrow column, and
 * lights the blocks that carry it while fading the rest. A long requirement squeezed into a
 * 330px panel was what made this hard to read; the diagram has the room.
 *
 * The reverse question is the one that catches mistakes, so it is answered too: an element
 * with no requirement at all is listed at the end as untraced — something nobody asked for,
 * or a tag somebody forgot.
 */
/**
 * Statements for requirements this diagram uses but does not state, from the diagrams above it.
 * Kiro states a design's requirements once, on the overview; a subsystem diagram only tags its
 * blocks with the ids. Read alone, every requirement there looked unexplained. The closest
 * diagram that states an id wins, and the row says which one it was.
 */
function inheritedStatements(f: OpenFile | undefined): Map<string, { text: string; from: string }> {
  const out = new Map<string, { text: string; from: string }>();
  let up = f?.parent ? state.files.find((x) => x.name === f.parent) : undefined;
  for (let depth = 0; up && depth < 5; depth++) {
    for (const r of up.model.requirements) if (!out.has(r.id) && r.text) out.set(r.id, { text: r.text, from: up.label });
    up = up.parent ? state.files.find((x) => x.name === up!.parent) : undefined;
  }
  return out;
}

/** Whether the requirements a selected block does not serve are unfolded, for the block selected. */
let reqOthers = { block: '', open: false };

function drawRequirements(m: Model, f?: OpenFile): void {
  const body = $('#reqsBody');
  const card = $('#reqCard');
  body.replaceChildren();
  const inherited = inheritedStatements(f);

  const servedBy = new Map<string, ArchElement[]>();
  for (const r of m.requirements) servedBy.set(r.id, []);
  for (const e of m.elements) {
    for (const id of e.req) {
      if (!servedBy.has(id)) servedBy.set(id, []); // an id used but never stated
      servedBy.get(id)!.push(e);
    }
  }
  // An id an element claims but no statement explains is a real requirement with its
  // sentence missing, so it is listed rather than hidden.
  const stated = new Set(m.requirements.map((r) => r.id));
  const rows: Array<{ id: string; text: string; from?: string }> = [
    ...m.requirements,
    ...[...servedBy.keys()].filter((id) => !stated.has(id)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((id) => ({ id, text: inherited.get(id)?.text ?? '', from: inherited.get(id)?.from })),
  ];

  if (!rows.length) {
    const none = document.createElement('p');
    none.className = 'reqNone';
    none.textContent = m.elements.length
      ? 'No requirements in this diagram. Elements can carry requirement ids, and a proposal can say what each one means.'
      : 'Nothing to show yet.';
    body.append(none);
    card.hidden = true;
    return;
  }

  const covered = rows.filter((r) => (servedBy.get(r.id) ?? []).length).length;
  const untraced = m.elements.filter((e) => !e.req.length);

  const stat = (n: number, label: string, bad = false) => {
    const d = document.createElement('div');
    d.className = `reqStat${bad && n ? ' bad' : ''}`;
    const num = document.createElement('div');
    num.className = 'n';
    num.textContent = String(n);
    const l = document.createElement('div');
    l.className = 'l';
    l.textContent = label;
    d.append(num, l);
    return d;
  };
  const stats = document.createElement('div');
  stats.className = 'reqStats';
  stats.append(
    stat(rows.length, 'requirements'),
    stat(covered, 'covered'),
    stat(rows.length - covered, 'no element', true),
  );
  body.append(stats);

  const cap = document.createElement('p');
  cap.className = 'reqCap';
  cap.textContent = 'Requirements';
  body.append(cap);

  const elementRow = (e: ArchElement, untracedRow = false) => {
    const row = document.createElement('div');
    row.className = 'reqSrow';
    const dot = document.createElement('span');
    dot.className = `reqDot ${untracedRow ? 'untraced' : e.status}`;
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = e.name;
    const kind = document.createElement('span');
    kind.className = 'reqKind';
    kind.textContent = e.kind;
    row.append(dot, nm, kind);
    row.addEventListener('click', () => { state.selected = e.id; draw(); });
    return row;
  };

  // A block selected (its requirement chip clicked): its own requirements first, the others folded
  // into one row below them, so the panel answers "what is this block for" at a glance. The fold
  // opens on a click, and by itself when the requirement open is one of the others.
  const selectedBlock = state.selected ? m.elements.find((e) => e.id === state.selected) : undefined;
  const mine = selectedBlock?.req.length ? selectedBlock.req : undefined;
  if (reqOthers.block !== (state.selected ?? '')) reqOthers = { block: state.selected ?? '', open: false };
  const ownRows = mine ? rows.filter((r) => mine.includes(r.id)) : rows;
  const otherRows = mine ? rows.filter((r) => !mine.includes(r.id)) : [];
  if (otherRows.some((r) => r.id === state.openReq)) reqOthers.open = true;
  if (mine && selectedBlock) cap.textContent = `${selectedBlock.name} serves ${ownRows.length} of ${rows.length}`;
  for (const [i, r] of [...ownRows, ...otherRows].entries()) {
    if (mine && i === ownRows.length) {
      const fold = elt('button', 'reqFold', `${reqOthers.open ? '▾' : '▸'} ${otherRows.length} other requirement${otherRows.length === 1 ? '' : 's'}, served by other blocks`);
      fold.type = 'button';
      fold.addEventListener('click', () => { reqOthers.open = !reqOthers.open; draw(); });
      body.append(fold);
      if (!reqOthers.open) break;
    }
    const serves = servedBy.get(r.id) ?? [];
    const open = state.openReq === r.id;
    const wrap = document.createElement('div');
    wrap.className = `req${serves.length ? '' : ' gap'}${open ? ' open' : ''}`;

    const head = document.createElement('div');
    head.className = 'reqHead';
    const id = document.createElement('span');
    id.className = 'reqId';
    id.textContent = r.id;
    const text = document.createElement('span');
    text.className = r.text ? 'reqText' : 'reqText missing';
    text.textContent = r.text || 'No statement written for this id.';
    const count = document.createElement('span');
    count.className = 'reqCount';
    count.textContent = String(serves.length);
    head.append(id, text);
    // Stated one level up, not here: said, so nobody goes looking for it in this file.
    if (r.from) {
      const from = document.createElement('span');
      from.className = 'reqFrom';
      from.textContent = `↑ ${r.from}`;
      from.title = `Stated in ${r.from}, the diagram above this one`;
      head.append(from);
    }
    head.append(count);
    // Clicking the open one closes it, so there is always a way back to the plain list.
    head.addEventListener('click', () => { state.openReq = open ? null : r.id; draw(); });
    wrap.append(head);

    if (open) {
      const list = document.createElement('div');
      list.className = 'reqServes';
      if (!serves.length) {
        const empty = document.createElement('p');
        empty.className = 'reqEmpty';
        empty.textContent = 'Nothing in this diagram serves this requirement yet.';
        list.append(empty);
      }
      for (const e of serves) list.append(elementRow(e));
      wrap.append(list);
    }
    body.append(wrap);
  }

  if (untraced.length) {
    const c = document.createElement('p');
    c.className = 'reqCap reqCapGap';
    c.textContent = 'Not traced to any requirement';
    body.append(c);
    for (const e of untraced) body.append(elementRow(e, true));
    const why = document.createElement('p');
    why.className = 'reqWhy';
    why.textContent = 'An element nobody asked for. Either it serves a requirement that was never written down, or it should not be built.';
    body.append(why);
  }

  // The open statement goes on the canvas, where there is room for a long sentence.
  const openRow = rows.find((r) => r.id === state.openReq);
  card.hidden = !openRow;
  if (!openRow) return;

  card.replaceChildren();
  const head = document.createElement('div');
  head.className = 'reqCardHead';
  const cid = document.createElement('span');
  cid.className = 'reqId';
  cid.textContent = openRow.id;
  const n = (servedBy.get(openRow.id) ?? []).length;
  const sub = document.createElement('span');
  sub.className = 'reqCardSub';
  sub.textContent = (n ? `serves ${n} element${n === 1 ? '' : 's'}` : 'nothing serves this yet')
    + (openRow.from ? ` · stated in ${openRow.from}` : '');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'reqCardX';
  close.textContent = '×';
  close.title = 'Close';
  close.addEventListener('click', () => { state.openReq = null; draw(); });
  head.append(cid, sub, close);

  const statement = document.createElement('p');
  statement.className = 'reqCardText';
  statement.textContent = openRow.text
    || 'No statement written for this id. An element claims it, but nothing says what it means.';
  card.append(head, statement);
}

/** The elements the open requirement covers, or null when nothing is open. */
function litByRequirement(m: Model): ReadonlySet<string> | null {
  if (state.rightTab !== 'requirements' || !state.openReq) return null;
  return new Set(m.elements.filter((e) => e.req.includes(state.openReq!)).map((e) => e.id));
}

/**
 * Says where this diagram sits in the design, and whether it is small enough to review.
 *
 * Both are read before the diagram is: a reviewer who is about to approve eighteen blocks
 * should be told it is too many before they start, not after they have given up following it.
 * A diagram inside a hierarchy also shows its way back up, because going down into a block's
 * own diagram is only comfortable if getting back is one click.
 */
function drawSizeNote(f: OpenFile | undefined) {
  const note = $('#sizeNote');
  note.replaceChildren();
  if (!f || f.dialect !== 'static' || !f.model.elements.length) { note.hidden = true; return; }

  const target = archPath(f.name).rel.replace(/\.md$/i, '');
  const level = levelOfTarget(target);
  // A block of one module opens into its behaviour view (front-desk.activity) rather than a
  // diagram of blocks: that is somewhere to open too, not a missing diagram.
  const known = new Set(state.files.filter((x) => x.dialect === 'static' || BEHAVIOUR_VIEW.test(x.name)).map((x) => archPath(x.name).rel.replace(/\.md$/i, '')));
  // Counted on what the reviewer has to read: context drawn as ports is not part of the load.
  const reading = reviewability(innerOf(f), level, known);
  const opensDown = f.model.elements.some((e) => e.detail);
  // Crossings are counted on the drawing actually on screen once one has been chosen. The
  // reading's own count is an estimate from a plain straight-line layout, and saying "9
  // crossings" over a drawing with 2 sends the reviewer looking for lines that are not there.
  const drawnCrossings = f.metrics?.crossings;
  if (drawnCrossings !== undefined) {
    reading.crossings = drawnCrossings;
    reading.issues = reading.issues.filter((i) => !(i.code === 'tangled' && drawnCrossings <= LIMITS.crossings));
  }
  const bad = needsSplit(reading);

  note.className = bad ? 'sizeNote bad' : 'sizeNote';
  const where = document.createElement('div');
  where.className = 'sizeWhere';
  // Where this diagram sits, said as a relationship rather than a number: "Level 2 of 3" told
  // a reviewer the rule, not the place. A subsystem is "part of" the diagram above it, linked;
  // an overview says what it opens into. The level limit is on hover, and an issue if broken.
  const parts = target.split('/');
  const here = document.createElement('b');
  here.className = 'here';
  here.textContent = parts[parts.length - 1]!;
  where.append(here);
  const ancestors = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/')).reverse();
  if (ancestors.length) {
    const rel = document.createElement('span');
    rel.className = 'rel';
    rel.textContent = '· part of';
    where.append(rel);
    ancestors.forEach((up, i) => {
      if (i) { const sep = document.createElement('span'); sep.className = 'rel'; sep.textContent = ', in'; where.append(sep); }
      const name = up.split('/').pop()!;
      const reachable = known.has(up);
      const el = document.createElement(reachable ? 'button' : 'span');
      el.className = reachable ? 'upLink' : 'here';
      el.textContent = name;
      if (reachable) { (el as HTMLButtonElement).title = `Open ${name}`; (el as HTMLButtonElement).addEventListener('click', () => openDetail('', up)); }
      where.append(el);
    });
  } else if (opensDown) {
    const n = f.model.elements.filter((e) => e.detail).length;
    const rel = document.createElement('span');
    rel.className = 'rel';
    rel.textContent = `· overview, opens into ${n} diagram${n === 1 ? '' : 's'}`;
    where.append(rel);
  }
  where.title = `Level ${level} of at most ${LIMITS.levels}: ${level === 1 ? 'a top-level diagram' : `inside ${ancestors.length} diagram${ancestors.length === 1 ? '' : 's'} above it`}.`;
  note.append(where);

  // One line, beside the tabs: the canvas is the scarce thing on this page, and a note that
  // grew a row per issue took it from the diagram the issues are about. Each issue is a
  // short pill; its whole sentence is on hover.
  for (const issue of reading.issues.filter((i) => i.code !== 'no-requirements')) {
    const pill = document.createElement('span');
    pill.className = issue.verdict === 'split' ? 'sizeIssue must' : 'sizeIssue';
    pill.textContent = ISSUE_SHORT[issue.code]?.(reading, level) ?? issue.code;
    pill.title = issue.message;
    note.append(pill);
  }
  if (f.better) {
    const offer = document.createElement('div');
    offer.className = 'betterLayout';
    offer.append(`A clearer layout is available: ${f.better.gains.join(', ')}. `);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'small';
    btn.textContent = 'Use it';
    btn.title = `${f.better.setting}. Your arrangement is replaced; Ctrl+Z brings it back.`;
    btn.addEventListener('click', () => arrangeActive());
    offer.append(btn);
    note.append(offer);
  }
  drawOutsideEdit(note, f);
  drawCodeMap(note, f);
  // The key to the lettered connectors on the canvas: which connection each letter is, or
  // which block, where the far end is not on this diagram.
  const connectors = new Map<string, string>();
  for (const l of f.geometry?.lines ?? []) {
    if (!l.stub || connectors.has(l.labels[0]!)) continue;
    const link = f.model.links[l.links[0]!];
    if (!link) continue;
    const name = (id: string) => f.model.elements.find((e) => e.id === id)?.name ?? id;
    const away = !f.geometry!.boxes.has(link.from) ? link.from : !f.geometry!.boxes.has(link.to) ? link.to : null;
    connectors.set(l.labels[0]!, away ? `${name(away)} (not on this diagram)` : `${name(link.from)} → ${name(link.to)}`);
  }
  if (connectors.size) {
    const key = document.createElement('div');
    key.className = 'connectorKey';
    for (const [letter, what] of [...connectors].sort((a, b) => a[0].localeCompare(b[0]))) {
      const row = document.createElement('div');
      const c = document.createElement('b');
      c.textContent = letter;
      row.append(c, ` ${what}`);
      key.append(row);
    }
    note.append(key);
  }
  const stats = document.createElement('span');
  stats.className = 'sizeStats';
  stats.textContent = `${reading.blocks} blocks${f.ports.size ? ` + ${f.ports.size} context` : ''} · ${reading.links} links`
    + (f.laidOutBy ? ` · ${f.laidOutBy}` : '')
    + (bad ? ` · limit ${opensDown ? LIMITS.overviewBlocks : LIMITS.blocks}` : '');
  note.append(stats);
  note.hidden = false;
}

const ISSUE_SHORT: Record<string, (r: ReturnType<typeof reviewability>, level: number) => string> = {
  'too-many-blocks': (r) => `${r.blocks} blocks: split it`,
  'too-many-subsystems': () => 'too many subsystems: split it',
  'tangled': (r) => `${r.crossings} crossings`,
  'too-deep': (_r, level) => `level ${level}: too deep`,
  'missing-detail': () => 'a detail diagram is missing',
  'mutual-subsystems': () => 'subsystems call each other both ways',
};

// ---------------------------------------------------------------- the map of the level above

let lastMapSig = '';

/**
 * The diagram one level up, small, with this subsystem picked out. It answers "where am I"
 * without leaving the diagram, and every block on it is a way to go there: a subsystem opens
 * its own diagram, anything else opens the parent with that block selected.
 */
function drawMap(f: OpenFile | undefined): void {
  const box = $('#mapBox');
  const up = f?.parent ? state.files.find((x) => x.name === f.parent) : undefined;
  if (!f || !up || !up.model.elements.length) { box.hidden = true; lastMapSig = ''; return; }
  box.hidden = false;
  const me = up.model.elements.find((e) => e.detail === targetOf(f));
  $('#mapName').textContent = up.label;
  $('#mapHere').textContent = me ? `you are in ${me.name}` : '';

  $('#mapCanvas').classList.toggle('folded', mapFolded);
  $('#mapFold').textContent = mapFolded ? '▸' : '▾';
  if (up.pending) return; // drawn once its own final drawing is ready
  const sig = [f.name, up.name, me?.id ?? '', mapFolded ? 1 : 0, up.laidOutBy ?? '', JSON.stringify(up.layout),
    up.model.elements.map((e) => `${e.id}:${e.name}:${e.status}`).join(','), up.model.links.length].join('|');
  if (sig === lastMapSig || mapFolded) return;
  lastMapSig = sig;
  const mapSvg = $('#mapCanvas') as unknown as SVGSVGElement;
  // The parent exactly as it is drawn when opened — same engine, same layout — so the map is
  // a picture of that diagram, not a second arrangement of it that looks like something else.
  render(mapSvg, up.model, up.layout, me?.id ?? null, {
    onSelect(id) {
      const el = up.model.elements.find((e) => e.id === id);
      if (el?.detail && state.files.some((x) => x.name === `architecture/${el.detail}.md`)) { openDetail(id, el.detail); return; }
      openFile(up.name);
      selectElement(id);
    },
    onRename() {}, onDragStart() {},
  }, state.routeStyle, state.showBuses, undefined, null, contextOf(up), up.geometry);
}

function drawList() {
  const m = activeModel();
  const host = $('#elementList');
  host.replaceChildren();

  const counts: Record<StatusFilter, number> = { all: m.elements.length, proposed: 0, modified: 0, removed: 0, approved: 0 };
  for (const e of m.elements) counts[e.status]++;
  // A filter aimed at a group that has since emptied would hide the whole list, so it
  // falls back to All rather than leaving the reviewer staring at nothing.
  if (counts[state.filterStatus] === 0) state.filterStatus = 'all';

  for (const pill of document.querySelectorAll<HTMLButtonElement>('#filterPills .pill')) {
    const key = pill.dataset['status'] as StatusFilter;
    (pill.querySelector('i') as HTMLElement).textContent = String(counts[key]);
    pill.classList.toggle('on', state.filterStatus === key);
    pill.disabled = key !== 'all' && counts[key] === 0;
  }

  const q = state.filterText.trim().toLowerCase();
  let shown = 0;
  for (const g of STATUS_GROUPS) {
    if (state.filterStatus !== 'all' && state.filterStatus !== g.key) continue;
    const items = m.elements.filter((e) => e.status === g.key && matchesFilter(e, q));
    if (!items.length) continue;
    shown += items.length;

    const head = document.createElement('div');
    head.className = 'groupLabel';
    const label = document.createElement('span');
    label.textContent = g.label;
    const count = document.createElement('em');
    count.textContent = String(items.length);
    head.append(label, count);

    host.append(head, ...items.map(listRow));
  }

  if (!shown) {
    const empty = document.createElement('div');
    empty.className = 'listEmpty';
    empty.textContent = m.elements.length ? 'Nothing matches that filter.' : 'No elements in this file.';
    host.append(empty);
  }
}

/**
 * The detail view for one selected element: name, status, requirements, an editable
 * description, and every link touching it (clicking a connection jumps the inspector to
 * that element instead). Replaces the plain list while something is selected.
 */
function renderDetail(e: Model['elements'][number], m: Model, editable: boolean): HTMLElement {
  const root = document.createElement('div');

  const back = document.createElement('div');
  back.className = 'backRow';
  back.textContent = '← back to list';
  back.addEventListener('click', () => selectElement(null));
  root.append(back);

  const head = document.createElement('div');
  head.className = 'iHead';
  const nameWrap = document.createElement('div');
  const name = document.createElement('div');
  name.className = 'iName';
  name.textContent = e.name;
  const meta = document.createElement('div');
  meta.className = 'iMeta';
  meta.textContent = `id: ${e.id}`;
  nameWrap.append(name, meta);
  const badge = document.createElement('span');
  badge.className = `badge ${e.status}`;
  badge.textContent = e.status;
  head.append(nameWrap, badge);
  root.append(head);

  if (e.detail) {
    const path = e.detail;
    const row = document.createElement('div');
    row.className = 'iDetail';
    const label = document.createElement('span');
    label.textContent = 'Opens into ';
    const code = document.createElement('code');
    code.textContent = path;
    const go = document.createElement('button');
    go.type = 'button';
    go.textContent = 'Open ▸';
    go.addEventListener('click', () => openDetail(e.id, path));
    row.append(label, code, go);
    root.append(row);
  }

  if (e.req.length) {
    const reqRow = document.createElement('div');
    reqRow.className = 'iReq';
    for (const r of e.req) {
      const span = document.createElement('span');
      span.textContent = r;
      reqRow.append(span);
    }
    root.append(reqRow);
  }

  root.append(sectionHead('Description'));

  if (editable) {
    const textarea = document.createElement('textarea');
    textarea.className = 'descBox';
    textarea.value = e.desc;
    textarea.placeholder = 'Add a description…';
    textarea.addEventListener('keydown', (kev) => {
      if (kev.key === 'Enter' && !kev.shiftKey) { kev.preventDefault(); textarea.blur(); }
      if (kev.key === 'Escape') { kev.preventDefault(); textarea.value = e.desc; textarea.blur(); }
    });
    textarea.addEventListener('blur', () => {
      const next = textarea.value.trim();
      if (next !== e.desc) { setModel(setDescription(activeModel(), e.id, next)); toast('description saved'); }
    });
    root.append(textarea);
  } else {
    const p = document.createElement('div');
    p.className = 'descText';
    p.textContent = e.desc || '—';
    root.append(p);
  }

  // A shared block's links are not drawn: what stands for them is how it is used, in Kiro's words
  // (`%% shared: read by every subsystem`), and who uses it, from the code.
  if (isShared(e) && !m.links.some((l) => l.from === e.id || l.to === e.id)) root.append(sharedZone(e, m));

  // Two lists, said in words, not one list told apart by a small arrow in front of each row:
  // "← Ordering" and "→ Ordering" side by side read as the same thing to most people.
  const incoming = m.links.filter((l) => l.to === e.id && l.from !== e.id);
  const outgoing = m.links.filter((l) => l.from === e.id);
  // Connections as the diagram draws them, then the block's code: each a zone of its own colour,
  // so the two are told apart at a glance and neither reads as part of the other.
  const conn = elt('section', 'iZone conn');
  if (incoming.length || outgoing.length) {
    conn.append(sectionHead('Connections', `${incoming.length} in · ${outgoing.length} out`));
    root.append(conn);
  }
  const list = (title: string, way: 'in' | 'out', ls: typeof m.links) => {
    if (!ls.length) return;
    const head = document.createElement('label');
    head.className = `fieldLabel linkHead ${way}`;
    const icon = document.createElement('span');
    icon.className = 'linkIcon';
    icon.textContent = way === 'in' ? '→■' : '■→';
    head.append(icon, document.createTextNode(` ${title} · ${ls.length}`));
    conn.append(head);
    const group = document.createElement('div');
    group.className = 'linkGroup';
    for (const l of ls) {
      const otherId = way === 'out' ? l.to : l.from;
      const other = m.elements.find((x) => x.id === otherId);
      const row = document.createElement('div');
      row.className = 'linkRow';
      const target = document.createElement('span');
      target.className = 'target';
      target.textContent = other?.name ?? otherId;
      target.title = way === 'in' ? `${other?.name ?? otherId} → ${e.name}` : `${e.name} → ${other?.name ?? otherId}`;
      target.addEventListener('click', () => selectElement(otherId));
      row.append(target);
      if (l.label) {
        const lbl = document.createElement('span');
        lbl.className = 'label';
        lbl.textContent = l.label;
        row.append(lbl);
      }
      group.append(row);
    }
    conn.append(group);
  };
  list('Receives from', 'in', incoming);
  list('Sends to', 'out', outgoing);
  // Where it lives in an existing project's code, and what changed there since approval.
  // A block designed first (a spec, Ghost mode) names no Code: its code is what Kiro recorded building it.
  const built = withBuiltCode([e])[0]!;
  if (built.code?.length && codeMap) {
    const zone = elt('section', 'iZone code');
    root.append(zone);
    drawCodeOf(zone, built);
    const f = active();
    const snap = f ? codeMap.baselines[archPath(f.name).rel.replace(/\.md$/i, '')] : undefined;
    const ch = snap ? changesSince([built], snap, codeMap.files).get(e.id) : undefined;
    if (ch) {
      const list = elt('div', 'codeChanged');
      for (const [what, xs] of [['changed', ch.changed], ['new', ch.added], ['gone', ch.removed]] as const) {
        for (const x of xs) list.append(elt('div', `codeFile ${what}`, `${what === 'changed' ? '~' : what === 'new' ? '+' : '−'} ${x}`));
      }
      zone.append(list);
    }
  }


  return root;
}

// ---------------------------------------------------------------- drawing

/** What a block on the canvas answers to: everything in a proposal, inspection only in an
 *  approved file. */
function handlersFor(f: OpenFile): RenderHandlers {
  const go = { onOpenDetail: openDetail, onPortDragStart, onStubClick: stubClick, onRequirement: showRequirement };
  if (f === versionView?.file) return { onSelect, onRename() {}, onDragStart, onFrameDragStart, ...go };
  if (f.platform) return { onSelect, onRename() {}, onDragStart, onFrameDragStart, ...go };
  return f.editable
    ? { onSelect, onRename: editBlock, onDragStart: pressBlock, onNoteDragStart, onFrameDragStart, ...(f === ghostFile() ? { onLinkStart: (id: string, ev: PointerEvent) => ghost.linkStart(id, ev), onEndDrag: (line, ev) => ghost.endDrag(line, ev) } : {}),
      // Kiro drawing inside a block is shown with Ghost mode off too: it is asked from the right-click menu either way.
      ...(f.dialect === 'static' ? { inside: (id: string) => ghost.inside(f.name, id) } : {}), ...go }
    : { onSelect, onRename() {}, onDragStart: selectOnRelease, ...go };
}

/**
 * Goes to where a context block lives. A sibling subsystem opens its own diagram; anything
 * else (an app, an outside service) opens the diagram one level up with that block selected.
 */
function openContext(id: string): void {
  const f = active();
  const up = f?.parent ? state.files.find((x) => x.name === f.parent) : undefined;
  const here = f?.model.elements.find((e) => e.id === id);
  const there = up?.model.elements.find((e) => e.id === id || (here && e.name.trim().toLowerCase() === here.name.trim().toLowerCase()));
  if (!up || !there) { toast('that block is not on the diagram above'); return; }
  if (there.detail && state.files.some((x) => x.name === `architecture/${there.detail}.md`)) { openDetail(there.id, there.detail); return; }
  openFile(up.name);
  selectElement(there.id);
}

/**
 * A requirement chip on a block opens that requirement's statement, with what serves it lit.
 * The block is selected too: with the side panels hidden, that is what opens the drawer the
 * Requirements tab lives in.
 */
function showRequirement(id: string, blockId: string): void {
  state.selected = blockId;
  state.rightTab = 'requirements';
  state.openReq = id;
  draw();
}

/** A stub names the block at its far end; clicking it goes there. */
function stubClick(otherId: string): void {
  const f = active();
  if (!f) return;
  // On this diagram (as a block or as a pill): select it, which also draws its stubs in full.
  if (f.model.elements.some((e) => e.id === otherId) && !f.ports.has(otherId)) { selectElement(otherId); return; }
  openContext(otherId);
}

/** Draws the open component diagram. The one call every redraw goes through, so the canvas
 *  can never be painted with a different set of options by one path than by another. */
function paint(f: OpenFile): void {
  // Ghost mode draws its suggestions with the diagram: placed beside what they hang off, never saved.
  const ghosting = f === ghostFile();
  const m = ghosting ? ghost.decorate(f.name, f.model) : f.model;
  const layout = m === f.model ? f.layout : mergeLayout(innerOf(f, m), f.layout);
  if (m !== f.model) ghostPlaces = layout;
  // Drawing by hand, every link is a line of its own, never part of a bus or cut to a stub: those
  // have no ends to hold on to, so a link drawn dot to dot on a busy block (a SOME/IP event with
  // three subscribers) lost its dots. Each frame starts from the one before while the links are
  // the same, so moving a block re-routes only its own lines.
  const links = ghosting ? JSON.stringify(m.links.map((l) => [l.from, l.to, l.label ?? ''])) : '';
  // Ghost mode shows the drawing the review shows, its lettered connectors and lines kept apart on
  // their own connection points: routing every line again ran several into one track and brought
  // long lines back across the diagram. Only the lines of a block moved or added are routed again
  // (render: keep-routes.ts), one per link.
  // Ghost mode's last frame is kept while the links and the review's drawing are the same: a new
  // drawing (Use it, Arrange, a layout landing) starts it again.
  const drawing = ghosting ? (ghostDrawn?.file === f && ghostDrawn.links === links && ghostDrawn.from === f.geometry ? ghostDrawn.g : f.geometry ?? null)
    : m === f.model ? f.geometry : null;
  fitted = render(svg, f.platform ? m : withSharedBlocks(m, f.ports, !ghosting), layout, f.platform ? platformBox : state.selected, handlersFor(f),
    state.routeStyle, ghosting ? false : state.showBuses, viewOf(), litByRequirement(f.model), contextOf(f), drawing);
  const g = ghosting ? drawnOn(svg) : undefined;
  ghostDrawn = g ? { file: f, links, g, from: f.geometry } : null;
  markChanges(f);
  markDrift(f);
}

/**
 * The drift card's findings on the drawing: a ⚠ on the corner of each block whose code changed since
 * approved, and an amber glow; hovered, the ⚠ says what changed and what to do. New code that no block
 * covers has no block to wear it: its ⚠ sits alone at the canvas's corner, and opens the card's details.
 */
function markDrift(f: OpenFile): void {
  const svg = $('#canvas');
  const mine = f === active() && !versionView;
  const on = mine ? driftIds : new Map<string, string>();
  const ns = 'http://www.w3.org/2000/svg';
  for (const g of svg.querySelectorAll<SVGGElement>('g.node[data-id]')) {
    const said = on.get(g.getAttribute('data-id') ?? '');
    g.classList.toggle('codeDrift', !!said);
    let mark = g.querySelector<SVGGElement>(':scope > g.driftMark');
    if (!said) { mark?.remove(); continue; }
    const body = g.querySelector<SVGGraphicsElement>('.body');
    if (!body) continue;
    const bb = body.getBBox();
    if (!mark) {
      mark = document.createElementNS(ns, 'g');
      mark.setAttribute('class', 'driftMark');
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('r', '9');
      const sign = document.createElementNS(ns, 'text');
      sign.setAttribute('text-anchor', 'middle');
      sign.setAttribute('y', '4');
      sign.textContent = '⚠';
      mark.append(dot, sign, document.createElementNS(ns, 'title'));
      g.append(mark);
    }
    mark.setAttribute('transform', `translate(${bb.x + bb.width},${bb.y})`);
    mark.querySelector('title')!.textContent = said;
  }
  // New code no block covers: its ⚠ on the code map's line that counts code outside any block, where
  // it belongs. At the canvas's corner it sat by nothing, and read as a stray symbol; there only when
  // that line is not shown.
  let lone = document.getElementById('driftNew');
  if (!(mine && driftNew)) { lone?.remove(); return; }
  if (!lone) {
    lone = elt('button', 'driftNew', '⚠');
    lone.id = 'driftNew';
    (lone as HTMLButtonElement).type = 'button';
    lone.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); if (driftNew) { driftOpen.add(driftNew.target); draw(); } });
  }
  const line = document.querySelector('.codeOutsideSum');
  lone.classList.toggle('inline', !!line);
  if (line) { if (lone.parentElement !== line) line.prepend(lone); }
  else if (lone.parentElement !== $('#paneProposal')) $('#paneProposal').append(lone);
  const n = driftNew.files.length;
  lone.title = [`New code no block covers, since approved ${driftNew.when}:`, ...driftNew.files.slice(0, 6).map((x) => `+ ${x}`),
    ...(n > 6 ? [`… and ${n - 6} more`] : []), 'Click for the drift card: Ask Kiro to update the diagram gives it a block.'].join('\n');
}
/** What Ghost mode last drew, and for which links: the next frame keeps it (paint). */
let ghostDrawn: { file: OpenFile; links: string; g: Geometry; from?: Geometry | null } | null = null;

function draw() {
  drawTree();
  drawTabs();

  const f = active();
  // An earlier version on screen is what the card and the status bar describe too.
  const described = versionView && versionView.name === f?.name ? withoutGhosts(versionView) : f;
  const m = described?.model ?? emptyModel();
  const empty = $('#canvasEmpty');
  drawSizeNote(described);
  drawMap(f);
  drawChangeCard(f);
  $('#navCard').hidden = $('#sizeNote').hidden && $('#mapBox').hidden && $('#changeBox').hidden;
  drawPanels();

  drawMapStart();
  if (!f) {
    svg.replaceChildren();
    empty.textContent = state.files.length ? 'Pick a file on the left.' : 'Nothing to show for this project yet.';
    empty.hidden = !!document.getElementById('mapStart');
  } else if (f.dialect !== 'static' && f.dialect !== 'platform') {
    // A state, sequence or activity view is not a component diagram and gets its own
    // renderer. Its CONTENT is derived from the code, so there is nothing here to rename,
    // add or delete — but its ARRANGEMENT is the reviewer's, exactly as it is for a static
    // diagram, and is kept in the same layout sidecar. So: no 'readonly' class, which is
    // what greys the canvas out, and a drag handler on every node.
    svg.classList.remove('readonly');
    try {
      // An earlier version of the view, while one is shown (the version picker), drawn from its own text.
      drawDynamicView(versionView?.name === f.name ? versionView.file : f);
      empty.hidden = true;
    } catch (err) {
      // A view that does not parse means the agent wrote something wrong, not a crash here.
      svg.replaceChildren();
      empty.textContent = `This ${DIALECT_NAMES[f.dialect]} view could not be read: ${(err as Error).message}`;
      empty.hidden = false;
    }
  } else {
    empty.hidden = true;
    // Selecting is reading, not editing, so a block answers a click in an approved file
    // exactly as it does in a proposal — the same click already worked from the list on
    // the right, and the canvas disagreeing with it was the inconsistency. What stays shut
    // on an approved file is changing it: renaming and dragging would edit architecture
    // that is only supposed to change by going through a review.
    const shown = versionView?.name === f.name ? versionView.file : f;
    svg.classList.toggle('readonly', !movable(shown));
    paint(shown);
    // Once its final drawing is in: fitted if that reads, else readable from its top.
    if (staticFresh && !shown.pending && fitted && ghostFile() !== shown && paneReady()) {
      staticFresh = false;
      if (openReadable(STATIC_READABLE, 1)) paint(shown);
      autoView = { zoom: state.zoom, panX: state.panX, panY: state.panY };
    }
    // Drawn but not shown while the final drawing is on its way, so only the final one is seen.
    svg.classList.toggle('pending', !!shown.pending);
    empty.textContent = 'Laying out…';
    empty.hidden = !shown.pending;
  }
  if (!f || (f.dialect !== 'static' && f.dialect !== 'platform')) svg.classList.remove('pending');

  $('#doppelSummary').textContent = `· ${state.engine === 'auto' ? 'Auto' : state.engine === 'elk' ? 'ELK' : 'Doppelgeist'}`;
  $('#readonlyNote').hidden = !f || f.editable || f.dialect !== 'static';
  // The hint has to describe the file actually open, or it offers gestures that do nothing.
  $('#legendRemoved').hidden = !m.elements.some((e) => e.status === 'removed');
  $('#canvasHint').textContent = !f ? ''
    : f.platform ? 'drag to place · click a box to change what it is built with'
    : f.editable ? 'drag to place · double-click to rename'
    : f.dialect === 'seq' ? 'drag a lifeline sideways to reorder · content is generated'
    : f.dialect !== 'static' ? 'drag to place · content is generated'
    : 'click a block to inspect · read-only';

  $('#tabInspector').classList.toggle('on', state.rightTab === 'inspector');
  $('#tabSource').classList.toggle('on', state.rightTab === 'source');
  $('#tabReqs').classList.toggle('on', state.rightTab === 'requirements');
  $('#inspectorBody').hidden = state.rightTab !== 'inspector';
  $('#sourceBody').hidden = state.rightTab !== 'source';
  $('#reqsBody').hidden = state.rightTab !== 'requirements';
  if (state.rightTab === 'requirements') drawRequirements(m, f);
  else { $('#reqCard').hidden = true; }

  const selectedEl = state.selected ? m.elements.find((e) => e.id === state.selected) : undefined;
  // Searching and filtering only make sense against the list, so the bar goes with it.
  $('#filterBar').hidden = state.rightTab !== 'inspector' || !!selectedEl;
  $('#elementList').hidden = !!selectedEl;
  $('#elementDetail').hidden = !selectedEl;
  if (selectedEl) {
    // Rebuilding this panel throws away the description box the reviewer may be typing in,
    // and makes the text visibly re-appear, so it happens only when something in it differs.
    const sig = JSON.stringify([
      selectedEl.id, selectedEl.name, selectedEl.kind, selectedEl.status, selectedEl.req, selectedEl.desc, !!f?.editable,
      // The name at the other end is shown too, so renaming a neighbour has to refresh this.
      m.links.filter((l) => l.from === selectedEl.id || l.to === selectedEl.id).map((l) => {
        const otherId = l.from === selectedEl.id ? l.to : l.from;
        return [l.from, l.to, l.label, m.elements.find((e) => e.id === otherId)?.name ?? ''];
      }),
    ]);
    if (sig !== lastDetailSig) {
      lastDetailSig = sig;
      $('#elementDetail').replaceChildren(renderDetail(selectedEl, m, !!f?.editable));
    }
  } else {
    lastDetailSig = null;
    drawList();
  }
  // Serialising the whole model is wasted on a tab nobody is looking at. Switching to the
  // Source tab redraws, so it is always filled by the time it becomes visible.
  if (state.rightTab === 'source') $('#sourceText').textContent = !f ? '' : f.dialect === 'static' ? print(m) : f.text;
  $('#source').textContent = state.source;

  const pending = m.elements.filter((e) => e.status !== 'approved').length;
  $('#statElements').textContent = f?.platform
    ? `platform, ${f.platform.boxes.length} box(es)`
    : f && f.dialect !== 'static'
    ? `${DIALECT_NAMES[f.dialect]} view, ${f.text.trim().split(/\s*\n\s*/).filter(Boolean).length} line(s)`
    : `${m.elements.length} element(s), ${m.links.length} link(s)`;
  $('#statPending').textContent = pending ? `${pending} awaiting a decision` : 'nothing pending';
  $('#statFile').textContent = f ? `${f.name}${f.editable ? '' : ' (read-only)'}` : 'no file open';

  // Approve and Generate say how much each would act on, across the project, and open a preview
  // of exactly that; nothing is written or sent from the header itself.
  const approvable = toApprove();
  const here = f?.editable ? pending : 0;
  const approve = $('#btnApprove') as HTMLButtonElement;
  // Approving while an earlier version is on screen would approve one not shown.
  approve.disabled = !approvable.length || !!versionView;
  $('#approveLabel').textContent = 'Approve';
  drawVersionNav(f);
  const ac = $('#approveCount');
  ac.hidden = !approvable.length;
  const allPending = approvable.reduce((n, x) => n + pendingOf(x), 0);
  ac.textContent = here && here !== allPending ? `${here} here · ${allPending} in all` : String(allPending);
  approve.title = approvable.length
    ? `${allPending} change(s) in ${approvable.length} diagram(s) wait for approval. Opens a preview of what will be written.`
    : 'Nothing to approve: no diagram has pending changes.';
  $('#btnAdd').hidden = !f?.editable || !!f.platform;

  const gen = toGenerate();
  const generate = $('#btnGenerate') as HTMLButtonElement;
  generate.disabled = !gen.length || platformWaiting();
  const gc = $('#generateCount');
  gc.hidden = !gen.length;
  gc.textContent = String(gen.length);
  generate.title = platformWaiting() ? 'Generate waits for the platform: approve it first, so the code is built on what you agreed.'
    : gen.length
    ? `${gen.length} approved block(s) have no code yet or have changed since it was written. Opens a preview of the request sent to the Kiro CLI.`
    : 'Every approved block already has code that matches it.';

  // Layout is still per-browser, so say so rather than implying the team shares it.
  $('#layoutFoot').textContent = 'Layout saved in this browser only';

  // The diagram's own path, "parking-garage / payments": architecture/ and .md say nothing the
  // reader needs, and the full name crowded out the version control beside it. On hover in full.
  $('#crumbFile').textContent = f ? targetOf(f).split('/').join(' / ') : 'no file open';
  $('#crumbFile').title = f ? f.name : '';
  // An earlier version is stored as it was proposed; nothing in it waits for a review now.
  const waiting = f?.editable && !(versionView && versionView.name === f.name) ? pending : 0;
  $('#reviewChip').hidden = !waiting;
  $('#reviewChip').textContent = `${waiting} to review`;
  drawPlatformPanel();
  ghost.draw(ghostOn);
  if (state.view === 'mermaid') void drawMermaid();
}

// ---------------------------------------------------------------- stock Mermaid view

/** Mermaid is large and only this view needs it, so it loads the first time it is asked for. */
let mermaidLib: Promise<typeof import('mermaid').default> | null = null;
let mermaidSeq = 0;
let lastMermaidSrc: string | null | undefined;

/** The diagram as Mermaid itself would read it: the fenced block, not Doppelgeist's model of it.
 *  A static file is reprinted first so renames made here show up in this view too. */
function mermaidSource(f: OpenFile): string | null {
  const md = f.dialect === 'static' ? print(f.model) : f.text;
  const fenced = /```mermaid[^\n]*\n([\s\S]*?)```/.exec(md);
  return (fenced ? fenced[1]! : md).trim() || null;
}

async function drawMermaid(): Promise<void> {
  const out = $('#mermaidOut');
  const f = active();
  const src = f ? mermaidSource(f) : null;
  if (src === lastMermaidSrc) return;
  lastMermaidSrc = src;
  const seq = ++mermaidSeq;
  if (!src) { out.textContent = f ? 'This file has no Mermaid diagram in it.' : 'Pick a file on the left.'; return; }
  try {
    mermaidLib ??= import('mermaid').then(({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict', suppressErrorRendering: true });
      return mermaid;
    });
    const lib = await mermaidLib;
    lib.initialize({ startOnLoad: false, theme: theme === 'kiroween' ? 'dark' : 'default', securityLevel: 'strict', suppressErrorRendering: true });
    const { svg: drawn } = await lib.render(`doppelMermaid${seq}`, src);
    if (seq === mermaidSeq) { out.innerHTML = drawn; mermaidFit(); }
  } catch (err) {
    if (isStaleBuild(err)) { mermaidLib = null; sayUpdated(); if (seq === mermaidSeq) out.textContent = 'Doppelgeist was updated while this page was open: reload it to draw this file.'; return; }
    if (seq === mermaidSeq) out.textContent = `Mermaid could not draw this file: ${(err as Error).message}`;
  }
}

/**
 * Doppelgeist updated while this page was open (a new version installed): the page still names the old
 * build's files, which are gone, so the part it loads late (Stock Mermaid, ELK) fails to load. Said
 * once, in words, with a reload; not reloaded for the person, who may have an edit in hand.
 */
let updatedSaid = false;
const isStaleBuild = (err: unknown): boolean =>
  /dynamically imported module|Importing a module script failed|error loading dynamically imported/i.test(String((err as Error)?.message ?? err));
/**
 * A spec design Kiro wrote and did not send for review (dev/api-plugin.mjs, specOffer), said once at
 * the top: the reviewer asks Kiro for its architecture, or lets it be. Doppelgeist used to type the
 * request into Kiro's chat by itself, and did so while Kiro was still drafting the proposal.
 */
interface SpecOffer { feature: string }
function showSpecOffer(offer: SpecOffer | null): void {
  document.getElementById('specOfferBar')?.remove();
  if (!offer) return;
  const bar = elt('div', 'updatedBar specOfferBar');
  bar.id = 'specOfferBar';
  const ask = elt('button', 'primary small', 'Ask Kiro for it') as HTMLButtonElement;
  ask.type = 'button';
  ask.addEventListener('click', async () => {
    ask.disabled = true;
    try {
      const r = await (await fetch('/api/spec-offer/ask', { method: 'POST' })).json() as { where?: string; hint?: string };
      toast(r.where ? `asked ${r.where} for the architecture` : r.hint ?? 'asked Kiro for the architecture');
    } catch { toast('could not reach the project server'); }
    bar.remove();
  });
  const no = elt('button', 'small', 'Dismiss') as HTMLButtonElement;
  no.type = 'button';
  no.addEventListener('click', () => { void fetch('/api/spec-offer/dismiss', { method: 'POST' }).catch(() => undefined); bar.remove(); });
  bar.append(elt('span', '', `Kiro wrote the spec design for ${offer.feature} but did not send its architecture for review.`), ask, no);
  document.body.append(bar);
}

function sayUpdated(): void {
  if (updatedSaid) return;
  updatedSaid = true;
  const bar = elt('div', 'updatedBar');
  bar.setAttribute('role', 'status');
  const reload = elt('button', 'small', 'Reload');
  reload.type = 'button';
  reload.addEventListener('click', () => location.reload());
  bar.append(elt('span', '', say('Doppelgeist was updated while this page was open. Reload to use the new version.', SPOOKY.updated)), reload);
  document.body.append(bar);
}
// Not prevented: the import still fails, so the part that asked for it says what happened in its place.
window.addEventListener('vite:preloadError', () => sayUpdated());
window.addEventListener('unhandledrejection', (e) => { if (isStaleBuild(e.reason)) { e.preventDefault(); sayUpdated(); } });

/** Zoom and pan for the Mermaid picture. It is Mermaid's finished drawing, so this moves the
 *  picture as a whole rather than laying anything out again. 1 is fitted to the pane. */
const mmView = { k: 1, x: 0, y: 0 };
const MM_MIN = 0.5;
const MM_MAX = 8;

function showMermaidView(): void {
  const drawn = $('#mermaidOut').querySelector('svg');
  if (drawn) drawn.style.transform = `translate(${mmView.x}px, ${mmView.y}px) scale(${mmView.k})`;
  $('#mmZoomPct').textContent = `${Math.round(mmView.k * 100)}%`;
  $('#mmZoomOut').toggleAttribute('disabled', mmView.k <= MM_MIN + 0.001);
  $('#mmZoomIn').toggleAttribute('disabled', mmView.k >= MM_MAX - 0.001);
}

/** Zooms about the pointer, or the middle of the pane, so what you aimed at stays put.
 *  The svg is scaled from its top-left corner, which is what makes this arithmetic hold. */
function mermaidZoom(next: number, at?: { clientX: number; clientY: number }): void {
  const k = Math.max(MM_MIN, Math.min(MM_MAX, next));
  const box = $('#mermaidOut').getBoundingClientRect();
  const px = (at ? at.clientX : box.left + box.width / 2) - box.left;
  const py = (at ? at.clientY : box.top + box.height / 2) - box.top;
  mmView.x = px - (k / mmView.k) * (px - mmView.x);
  mmView.y = py - (k / mmView.k) * (py - mmView.y);
  mmView.k = k;
  showMermaidView();
}

function mermaidFit(): void {
  mmView.k = 1; mmView.x = 0; mmView.y = 0;
  showMermaidView();
}

/** Layout controls only mean something in Doppelgeist's view, so they stand down in Mermaid's. */
function applyView(): void {
  const mm = state.view === 'mermaid';
  document.body.classList.toggle('mermaidView', mm);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#viewMode button')) {
    b.classList.toggle('on', b.dataset['view'] === state.view);
  }
  $('#paneProposal').hidden = mm;
  $('#paneApproved').hidden = mm || !state.compareOn;
  $('#paneMermaid').hidden = !mm;
  draw();
}

function onSelect(id: string) {
  // A platform box is decided in its own panel, not inspected as a block.
  if (active()?.platform) { platformBox = id; draw(); return; }
  selectElement(id);
}

function doRename(id: string) {
  const f = active();
  if (!f?.editable) return;
  const e = f.model.elements.find((x) => x.id === id);
  if (!e) return;
  const name = window.prompt(`Rename "${e.name}" (id ${e.id} stays the same)`, e.name);
  if (name && name.trim() && name.trim() !== e.name) {
    setModel(rename(f.model, id, name));
    toast(`renamed, id ${e.id} kept`);
  }
}

// ---------------------------------------------------------------- drag

/**
 * How far the pointer must travel before a press counts as a drag rather than a click.
 *
 * Without this every click on a block ran the whole release path: it marked the file as
 * hand-arranged although nothing had moved, wrote the layout to storage, queued a save to
 * the project, and fired a second redraw that rebuilt the description panel the click had
 * just put on screen. Selecting something should cost none of that.
 *
 * 5, not 3: an ordinary click wobbles that far, and a wobble that counted as a drag moved the
 * block, saved the diagram as arranged by hand, and swapped Auto's drawing for a worse one.
 */
const DRAG_SLOP = 5;

/**
 * A drag moves a thing in whole grid steps from where it was. Snapping its position to the grid
 * instead moved anything an engine had placed off the grid (ELK places everything off it) the
 * moment it was touched, so a click with a wobble rearranged the diagram. And only a whole step:
 * rounding moved a block 8 the moment the pointer had gone 4, which a zoomed-in click can.
 */
const step = (d: number): number => Math.trunc(d / 8) * 8;

/** How near, in diagram units, a dragged block's centre must come to another's to line up with it. */
const ALIGN = 12;
/**
 * A dragged block lines up with a block it is near: its centre on the other's, across or down,
 * when within ALIGN. Snapped to the grid alone, blocks of different heights sat a few units off,
 * and every line between them drew a small kink (a reviewer arranging the BMS overview by hand).
 * Blocks it links to come first; then any other block on the diagram.
 */
function alignNear(f: OpenFile, id: string, at: { x: number; y: number }, sizes: ReadonlyMap<string, { w: number; h: number }> | undefined,
  linked: ReadonlySet<string>): { x: number; y: number } {
  const me = sizes?.get(id);
  if (!me) return at;
  let best = { x: Infinity, y: Infinity, dx: 0, dy: 0 };
  for (const [other, p] of Object.entries(f.layout)) {
    if (other === id || other.startsWith('@') || f.ports.has(other)) continue;
    const b = sizes!.get(other);
    if (!b) continue;
    // A neighbour counts as nearer than it is, so it wins over a block that merely happens to be close.
    const weight = linked.has(other) ? 0.5 : 1;
    const dx = p.x + b.w / 2 - (at.x + me.w / 2), dy = p.y + b.h / 2 - (at.y + me.h / 2);
    if (Math.abs(dx) <= ALIGN && Math.abs(dx) * weight < best.x) best = { ...best, x: Math.abs(dx) * weight, dx };
    if (Math.abs(dy) <= ALIGN && Math.abs(dy) * weight < best.y) best = { ...best, y: Math.abs(dy) * weight, dy };
  }
  return { x: Math.round(at.x + best.dx), y: Math.round(at.y + best.dy) };
}
const samePos = (a: { x: number; y: number } | undefined, b: { x: number; y: number }): boolean => !!a && a.x === b.x && a.y === b.y;

/** Takes back the snapshot a drag took when it turned out to move nothing. */
function forgetArrangement(f: OpenFile): void {
  const snap = layoutHistory.get(arrangeKey(f))?.pop();
  if (!snap) return;
  f.layout = snap.layout;
  f.geometry = snap.geometry;
  f.laidOutBy = snap.laidOutBy;
  f.metrics = snap.metrics;
  f.better = snap.better;
  f.layoutDirty = snap.dirty;
}

/**
 * Where the last render of a dynamic view actually put each node. Auto-layout decides the
 * position of everything that has not been moved, so a drag cannot start from `f.layout` —
 * it is empty for exactly the nodes nobody has touched yet. Starting from the drawn
 * position instead means the first drag of a node picks it up where the reviewer can see
 * it, rather than teleporting it to the origin.
 */
let drawnPositions: Record<string, { x: number; y: number }> = {};

/**
 * Dragging a node of a generated view. This pins that one node: the auto-layout keeps
 * arranging everything else, including the routes, around wherever it was dropped, so a
 * reviewer can fix the one branch that came out on the wrong side without taking
 * responsibility for placing the other twenty boxes by hand.
 *
 * A sequence moves horizontally only — see renderSequence on why its rows are content and
 * its columns are not.
 */
function onDynamicDragStart(id: string, ev: PointerEvent) {
  const f = active();
  if (!f || f.dialect === 'static' || f.dialect === 'platform') return;
  const start = f.layout[id] ?? drawnPositions[id];
  if (!start) return;
  if (ev.button !== 0) return;
  // A state machine with its shared exits folded into a frame is ELK's drawing, which cannot keep
  // a position someone chose: dragging would draw it again without the frame, every exit a line.
  if (f.dialect === 'state' && svg.querySelector('.dynFrame')) {
    toast('This state machine is laid out with its shared exits folded into a frame, so its states stay where they are.');
    return;
  }
  ev.preventDefault();

  const horizontalOnly = f.dialect === 'seq';
  const pt0 = clientToSvg(ev.clientX, ev.clientY);
  const origin = { ...start };
  const from = { x: ev.clientX, y: ev.clientY };
  let dragging = false;

  // A high-polling-rate mouse fires pointermove far more often than the screen refreshes,
  // and redrawing on every one of them is work nobody ever sees — it just competes with the
  // frame that would have shown it. So a move only records where the pointer is, and at most
  // one redraw is scheduled per animation frame.
  let pending: PointerEvent | null = null;
  let frame = 0;
  const apply = () => {
    frame = 0;
    const e = pending;
    pending = null;
    if (!e) return;
    const pt = clientToSvg(e.clientX, e.clientY);
    f.layout[id] = {
      x: origin.x + step(pt.x - pt0.x),
      y: horizontalOnly ? origin.y : origin.y + step(pt.y - pt0.y),
    };
    redrawDynamic(f);
  };

  const move = (e: PointerEvent) => {
    if (!dragging) {
      if (Math.abs(e.clientX - from.x) < DRAG_SLOP && Math.abs(e.clientY - from.y) < DRAG_SLOP) return;
      dragging = true;
      // The first move in a view nobody has arranged: every node is pinned where it is drawn now,
      // so moving one moves that one. Pinned only the one, the rest were laid out again from
      // scratch by another engine, and the whole diagram changed under the pointer.
      if (!Object.keys(f.layout).length) Object.assign(f.layout, structuredClone(drawnPositions));
    }
    pending = e;
    if (!frame) frame = requestAnimationFrame(apply);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (!dragging) return; // a click on a generated view does nothing: there is nothing to select
    apply(); // the last pointermove may still be unspent; the node must land where it was let go
    f.layoutDirty = true;
    persistLayout(f);
    draw();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/** Redraws just the canvas mid-drag. The full draw() rebuilds the sidebar, tabs and
 *  inspector too, which is wasted on every frame of a gesture. */
function redrawDynamic(f: OpenFile) {
  if (f.dialect === 'static' || f.dialect === 'platform') return;
  try {
    drawDynamicView(f);
  } catch { /* the error state is already on screen from the last full draw */ }
}

/** How big a behaviour view opens, at least, in screen pixels per diagram unit: readable text. */
const READABLE = 0.85;
/**
 * Below this (block names under about 10 px), a component diagram fitted whole is too small to read,
 * and opens at full size instead. It was 0.8: the haunted ride's queue, whole at 82% once it lost
 * its frames of one block, still opened at full size with its push service cut off below.
 */
const STATIC_READABLE = 0.75;
/** A component diagram just opened, its opening view not yet decided. */
let staticFresh = true;
/** The view a diagram was opened at: while it is still so, it may be decided again. */
let autoView: { zoom: number; panX: number; panY: number } | null = null;
const untouched = () => !!autoView && state.zoom === autoView.zoom && state.panX === autoView.panX && state.panY === autoView.panY;

/**
 * Where a diagram opens. Fitted whole when that is big enough to read; when fitting would shrink it
 * below `min` screen pixels per diagram unit, it opens at `target` instead, showing its first part:
 * its top, centred on where it starts (a state machine's start dot), its middle, or its left edge
 * (a sequence's first participant). The rest is a drag away, and Fit still shows all of it.
 */
/**
 * The canvas has its size: opened from the IDE, the page is first laid out in a webview still
 * opening, a few hundred pixels across. Measured then, a diagram looked too small to read and was
 * zoomed right in; a moment later the canvas was full size and the zoom far too close.
 */
function paneReady(): boolean {
  const r = svg.getBoundingClientRect();
  return r.width >= 480 && r.height >= 280;
}

// The canvas resized before anyone zoomed or moved the view (the IDE's webview settling, the side
// panels opened): where the diagram opens is decided again, for the size it has now.
let resizeTimer = 0;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (!untouched() || !paneReady()) return;
    staticFresh = true;
    dynFresh = true;
    resetView();
    draw();
  }, 120);
}).observe(svg);

function openReadable(min: number, target: number, anchor?: number | 'left'): boolean {
  if (!fitted) return false;
  const pane = svg.getBoundingClientRect();
  const scale = Math.min(pane.width / fitted.w, pane.height / fitted.h);
  if (!(scale > 0 && scale < min)) return false;
  state.zoom = Math.min(ZOOM_MAX, target / scale);
  let box: { x: number; y: number; w: number; h: number } = fitted;
  try { const b = svg.getBBox(); if (b.width && b.height) box = { x: b.x, y: b.y, w: b.width, h: b.height }; } catch { /* not laid out */ }
  const vw = fitted.w / state.zoom, vh = fitted.h / state.zoom;
  const cx = fitted.x + fitted.w / 2, cy = fitted.y + fitted.h / 2;
  state.panY = Math.max(box.y - 24, fitted.y) + vh / 2 - cy;
  // Sideways: on the anchor, but never past the diagram's edge. Centred on flight-mode's start
  // dot, at its far right, half the screen was empty and the states on the left were cut off;
  // held to the edge, the dot stays in view and the screen fills with the diagram.
  const lo = box.x - 24 + vw / 2, hi = box.x + box.w + 24 - vw / 2;
  // With nothing to start from (a component diagram), it stays centred as fitted, which leaves room
  // for the card over the canvas's left; but one wider than the room beside the card starts at its
  // left edge, clear of the card. Centred, a narrow panel in the IDE drew the seating diagram's
  // context on the frame's left edge under the card, and its right side off the canvas.
  const card = document.querySelector<HTMLElement>('#navCard');
  const under = card && !card.hidden ? Math.min(card.offsetWidth + 24, pane.width * 0.4) * (vw / pane.width) : 0;
  const besideCard = box.w + 48 > vw - under ? box.x - 24 - under + vw / 2 : null;
  state.panX = anchor === undefined ? (besideCard === null ? 0 : besideCard - cx)
    : (lo > hi ? box.x + box.w / 2 : Math.max(lo, Math.min(hi, anchor === 'left' ? lo : anchor))) - cx;
  clampPan();
  showZoom();
  return true;
}
/** A view just opened: it starts readable, from its top, rather than shrunk to fit. */
let dynFresh = true;

/**
 * Draws a state, sequence or activity view, zoomed and panned the way a diagram is. Fitted whole,
 * a 15-message sequence or a 7-state machine was drawn at a third of its size with no way to
 * zoom in. Opened, a view too big to read whole starts at a readable size, scrolled to its top;
 * Fit shows all of it.
 */
function drawDynamicView(f: OpenFile): void {
  drawnPositions = renderDynamic(svg, f.dialect, f.text, {
    pinned: f.layout, handlers: dynamicHandlers(f),
    // A state machine's ELK layout arrives a moment later: drawn again then, if it is still open.
    // Its size is only known then, so where it opens is decided again, unless it was moved since.
    onLayout: () => {
      if (shown() !== f) return;
      if (untouched()) { dynFresh = true; resetView(); }
      redrawDynamic(f);
    },
  }) ?? {};
  const vb = svg.viewBox.baseVal;
  if (!vb || !vb.width) return;
  fitted = { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
  if (dynFresh && paneReady()) {
    dynFresh = false;
    // A sequence is read message by message, so it opens a little larger than other views, from
    // its first participant; a state machine or a flow from its start dot.
    const readable = f.dialect === 'seq' ? 1 : READABLE;
    const start = drawnPositions['start'];
    openReadable(readable, readable, f.dialect === 'seq' ? 'left' : start ? start.x : undefined);
    autoView = { zoom: state.zoom, panX: state.panX, panY: state.panY };
  }
  const w = fitted.w / state.zoom, h = fitted.h / state.zoom;
  const cx = fitted.x + fitted.w / 2 + state.panX, cy = fitted.y + fitted.h / 2 + state.panY;
  svg.setAttribute('viewBox', `${cx - w / 2} ${cy - h / 2} ${w} ${h}`);
}

/**
 * Layout undo. An Arrange pressed by mistake throws away an arrangement someone may have spent
 * a while on, and a drag can land somewhere unintended; both go back with Ctrl+Z. Only the
 * arrangement is undone here — what the diagram says is changed by approving, not here.
 */
interface LayoutSnapshot { layout: Layout; geometry: Geometry | null | undefined; laidOutBy?: string; metrics?: Metrics; dirty: boolean; better?: OpenFile['better'] }
const layoutHistory = new Map<string, LayoutSnapshot[]>();

function rememberArrangement(f: OpenFile): void {
  const stack = layoutHistory.get(arrangeKey(f)) ?? [];
  stack.push({ layout: structuredClone(f.layout), geometry: f.geometry, laidOutBy: f.laidOutBy, metrics: f.metrics, dirty: f.layoutDirty, better: f.better });
  if (stack.length > 30) stack.shift();
  layoutHistory.set(arrangeKey(f), stack);
}

function undoArrangement(): boolean {
  const f = shown();
  const snap = f && layoutHistory.get(arrangeKey(f))?.pop();
  if (!f || !snap) return false;
  layoutRound++; // a layout still being worked out must not land over the restored one
  f.layout = snap.layout;
  f.geometry = snap.geometry;
  f.laidOutBy = snap.laidOutBy;
  f.metrics = snap.metrics;
  f.better = snap.better;
  f.layoutDirty = true; // the restored arrangement is the one to keep
  persistLayout(f);
  draw();
  toast('arrangement restored');
  return true;
}

window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.shiftKey) return;
  if (e.target instanceof Element && e.target.closest('textarea, input')) return;
  if (ghost.undo() || undoArrangement()) e.preventDefault();
});

/** A press on a block that cannot move: it selects the block if it ends where it began. */
function selectOnRelease(id: string, ev: PointerEvent): void {
  const from = { x: ev.clientX, y: ev.clientY };
  const up = (e: PointerEvent) => {
    window.removeEventListener('pointerup', up);
    if (Math.abs(e.clientX - from.x) < DRAG_SLOP && Math.abs(e.clientY - from.y) < DRAG_SLOP) onSelect(id);
  };
  window.addEventListener('pointerup', up);
}

function onDragStart(id: string, ev: PointerEvent) {
  // Only the main button moves or selects a block. A right-click is for its menu: selecting on
  // release opened the inspector over the canvas behind the menu.
  if (ev.button !== 0) return;
  const f = shown();
  if (!movable(f)) return;
  // A port drags through onPortDragStart instead, which pins a position rather than moving
  // the block itself — the block is drawn here only because it also lives one level up.
  if (f.ports.has(id)) return;
  const start = f.layout[id];
  if (!start) { selectOnRelease(id, ev); return; }
  ev.preventDefault();

  const g = ev.currentTarget as SVGGElement;
  const pt0 = clientToSvg(ev.clientX, ev.clientY);
  const origin = { ...start };
  const from = { x: ev.clientX, y: ev.clientY };
  let dragging = false;
  // The blocks' sizes as drawn, and which blocks this one links to: what it lines up with.
  const sizes = drawnOn(svg)?.boxes;
  const linked = new Set(f.model.links.flatMap((l) => (l.from === id ? [l.to] : l.to === id ? [l.from] : [])));

  const move = (e: PointerEvent) => {
    if (!dragging) {
      if (Math.abs(e.clientX - from.x) < DRAG_SLOP && Math.abs(e.clientY - from.y) < DRAG_SLOP) return;
      dragging = true;
      holdView = true;
      rememberArrangement(f);
      g.classList.add('dragging');
    }
    const pt = clientToSvg(e.clientX, e.clientY);
    f.layout[id] = alignNear(f, id, { x: origin.x + step(pt.x - pt0.x), y: origin.y + step(pt.y - pt0.y) }, sizes, linked);
    paint(f);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    holdView = false;
    if (!dragging) { onSelect(id); return; } // a click: select the block, and that is all
    g.classList.remove('dragging');
    // Moved less than a grid step: a click after all, and the drawing stays Auto's.
    if (samePos(f.layout[id], origin)) { forgetArrangement(f); draw(); onSelect(id); return; }
    f.layoutDirty = true; // only now is there a position worth remembering
    persistLayout(f);
    draw();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/**
 * Dragging a subsystem by its title moves every block in it together, so a whole subsystem can
 * be put somewhere else without taking it apart block by block. Undo brings it back.
 */
function onFrameDragStart(groupId: string, ev: PointerEvent) {
  const f = shown();
  const group = f?.model.groups.find((g) => g.id === groupId);
  if (!movable(f) || !group) return;
  ev.preventDefault();
  ev.stopPropagation();
  const members = group.members.filter((id) => f.layout[id] && !f.ports.has(id));
  const origins = new Map(members.map((id) => [id, { ...f.layout[id]! }] as const));
  const pt0 = clientToSvg(ev.clientX, ev.clientY);
  const from = { x: ev.clientX, y: ev.clientY };
  let dragging = false;

  const move = (e: PointerEvent) => {
    if (!dragging) {
      if (Math.abs(e.clientX - from.x) < DRAG_SLOP && Math.abs(e.clientY - from.y) < DRAG_SLOP) return;
      dragging = true;
      holdView = true;
      rememberArrangement(f);
      svg.classList.add('panning');
    }
    const pt = clientToSvg(e.clientX, e.clientY);
    const dx = Math.round((pt.x - pt0.x) / 8) * 8, dy = Math.round((pt.y - pt0.y) / 8) * 8;
    for (const [id, o] of origins) f.layout[id] = { x: o.x + dx, y: o.y + dy };
    paint(f);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    svg.classList.remove('panning');
    holdView = false;
    if (!dragging) return;
    f.layoutDirty = true;
    persistLayout(f);
    draw();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/**
 * Notes move independently of the element they annotate: the leader line re-aims at
 * wherever the note is put, so a note can be pushed out of the way of a link without
 * detaching from its subject. Stored under a note: key in the same Layout as elements.
 */
function onNoteDragStart(key: string, ev: PointerEvent) {
  const f = shown();
  if (!movable(f)) return;
  ev.preventDefault();
  ev.stopPropagation();
  const g = ev.currentTarget as SVGGElement;
  const rect = g.querySelector('rect');
  const startX = f.layout[key]?.x ?? Number(rect?.getAttribute('x') ?? 0);
  const startY = f.layout[key]?.y ?? Number(rect?.getAttribute('y') ?? 0);
  const pt0 = clientToSvg(ev.clientX, ev.clientY);
  const from = { x: ev.clientX, y: ev.clientY };
  let dragging = false;

  const move = (e: PointerEvent) => {
    if (!dragging) {
      if (Math.abs(e.clientX - from.x) < DRAG_SLOP && Math.abs(e.clientY - from.y) < DRAG_SLOP) return;
      dragging = true;
      holdView = true;
    }
    const pt = clientToSvg(e.clientX, e.clientY);
    f.layout[key] = { x: startX + step(pt.x - pt0.x), y: startY + step(pt.y - pt0.y) };
    paint(f);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    holdView = false;
    if (!dragging || samePos(f.layout[key], { x: startX, y: startY })) return; // nothing moved
    f.layoutDirty = true;
    persistLayout(f);
    draw();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/**
 * A context pill's place is normally derived from the blocks it connects to (core/ports.ts)
 * and costs nothing to store. Dragging it pins where its centre was taken instead, under a
 * synthetic key in the same Layout as everything else, so it persists, undoes and reloads
 * exactly like a dragged block (see pinKey); seatPills keeps it on the frame's edge, so it
 * slides along the edges it may use rather than leaving them. A press that never moves is
 * the pill's other job: it goes to where that block lives, one level up.
 */
function onPortDragStart(key: string, elementId: string, at: Pos, ev: PointerEvent): void {
  const f = shown();
  if (!f) return;
  ev.preventDefault();
  ev.stopPropagation();
  const g = ev.currentTarget as SVGGElement;
  const pk = pinKey(key);
  const pt0 = clientToSvg(ev.clientX, ev.clientY);
  const from = { x: ev.clientX, y: ev.clientY };
  let dragging = false;
  let moved = false; // the pill left its place at some point, even if it was put back

  const move = (e: PointerEvent) => {
    if (!f.editable) return; // an approved file can still be navigated, never rearranged
    if (!dragging) {
      if (Math.abs(e.clientX - from.x) < DRAG_SLOP && Math.abs(e.clientY - from.y) < DRAG_SLOP) return;
      dragging = true;
      holdView = true;
      rememberArrangement(f);
      g.classList.add('dragging');
    }
    const pt = clientToSvg(e.clientX, e.clientY);
    f.layout[pk] = { x: at.x + step(pt.x - pt0.x), y: at.y + step(pt.y - pt0.y) };
    if (!samePos(f.layout[pk], at)) moved = true;
    paint(f);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    holdView = false;
    if (!dragging) { openContext(elementId); return; } // a click: go to where it lives
    g.classList.remove('dragging');
    // Back where it started: a wobble was a click and goes where the pill lives; a pill moved
    // and put back is a change of mind, and stays here.
    if (samePos(f.layout[pk], at)) { forgetArrangement(f); draw(); if (!moved) openContext(elementId); return; }
    f.layoutDirty = true;
    persistLayout(f);
    draw();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/**
 * Zoom and pan.
 *
 * The canvas has always scaled the whole diagram to fit its pane, which is the right thing
 * to show first and the wrong thing to be stuck with: subsystem bands make an architecture
 * tall, and a tall diagram squeezed into a short pane puts every responsibility line below
 * reading size. So 1 means fit — there is no reason to shrink further — and above that the
 * view shows part of the diagram at a size a person can actually read.
 *
 * Pan is clamped to the fitted box, so the diagram can never be scrolled off into empty
 * space with nothing on screen to navigate back by.
 */
const ZOOM_MIN = 1;
const ZOOM_MAX = 5;
const ZOOM_STEP = 1.25;

/** The box the last render fitted the diagram into; pan and zoom are measured against it. */
let fitted: { x: number; y: number; w: number; h: number } | null = null;

/** True while something on the canvas is being dragged: the view stays put until it is let go. */
let holdView = false;

/** The card floats over the top left of the canvas; the diagram is fitted beside it. */
const viewOf = () => {
  const card = document.querySelector<HTMLElement>('#navCard');
  const inset = card && !card.hidden ? card.offsetWidth + 24 : 0;
  // Where the card ends, down the canvas: below it the left of the canvas is free (render.ts).
  const insetBottom = inset ? Math.max(0, card!.getBoundingClientRect().bottom - svg.getBoundingClientRect().top) : undefined;
  // Not refitted for the inspector drawer: re-fitting on every selection moved the diagram out
  // from under the pointer mid-click. The drawer instead slides the view (showSelected).
  // The Appearance panel is different: it is opened on purpose, to watch the diagram change,
  // so the diagram is fitted beside it.
  const panel = document.querySelector<HTMLElement>('#appearancePanel');
  const insetRight = panel && !panel.hidden ? panel.offsetWidth + 28 : 0;
  const g = ghostFile();
  const refit = paperRefit;
  paperRefit = false;
  return { zoom: state.zoom, panX: state.panX, panY: state.panY, inset, ...(insetBottom !== undefined ? { insetBottom } : {}), insetRight, hold: holdView, ...(g ? { paper: g.name, refit } : {}) };
};
/** Ghost mode's sheet is fitted again on the next drawing: Fit, Arrange, or Ghost mode turned on. */
let paperRefit = false;

/** Keeps the visible window inside the fitted box, so panning cannot lose the diagram. */
function clampPan(): void {
  if (!fitted || ghostFile()) return; // on Ghost mode's sheet the view goes wherever the blocks are
  // The view can always be moved a good way, even fitted: the reviewer decides what to look
  // at, and the window is kept from losing the diagram altogether.
  const slackX = Math.max((fitted.w * (1 - 1 / state.zoom)) / 2, fitted.w * 0.35);
  const slackY = Math.max((fitted.h * (1 - 1 / state.zoom)) / 2, fitted.h * 0.35);
  state.panX = Math.max(-slackX, Math.min(slackX, state.panX));
  state.panY = Math.max(-slackY, Math.min(slackY, state.panY));
}

function showZoom(): void {
  $('#zoomPct').textContent = `${Math.round(state.zoom * 100)}%`;
  $('#btnZoomOut').toggleAttribute('disabled', state.zoom <= ZOOM_MIN + 0.001);
  $('#btnZoomIn').toggleAttribute('disabled', state.zoom >= ZOOM_MAX - 0.001);
}

/**
 * Changes the zoom while keeping one point of the diagram under the pointer.
 *
 * Measuring the point before and after rather than working it out from the pane size is
 * deliberate: the svg letterboxes its viewBox to preserve the aspect ratio, so the mapping
 * from pane to diagram has margins in it, and a calculation that ignores them drifts.
 */
function zoomTo(next: number, at?: { clientX: number; clientY: number }): void {
  const want = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next));
  if (want === state.zoom) return;
  const before = at ? clientToSvg(at.clientX, at.clientY) : null;
  state.zoom = want;
  clampPan();
  redrawCanvasOnly();
  if (before && at) {
    const after = clientToSvg(at.clientX, at.clientY);
    state.panX += before.x - after.x;
    state.panY += before.y - after.y;
    clampPan();
    redrawCanvasOnly();
  }
  showZoom();
}

/** Redraws the diagram and nothing else: zooming does not change what is selected or open. */
function redrawCanvasOnly(): void {
  // The drawing on screen: an earlier version stays the earlier version when the view moves.
  const f = shown();
  if (!f) return;
  if (!isDiagram(f)) { redrawDynamic(f); return; }
  paint(f);
}

/** Back to showing everything, which is where every file starts. */
function resetView(): void {
  state.zoom = ZOOM_MIN;
  state.panX = 0;
  state.panY = 0;
  showZoom();
}

function clientToSvg(cx: number, cy: number) {
  const pt = svg.createSVGPoint();
  pt.x = cx; pt.y = cy;
  const ctm = svg.getScreenCTM();
  return ctm ? pt.matrixTransform(ctm.inverse()) : { x: cx, y: cy };
}

// ---------------------------------------------------------------- file system access

let projectDir: FileSystemDirectoryHandle | null = null;

async function getProjectDir(): Promise<FileSystemDirectoryHandle | null> {
  if (projectDir) return projectDir;
  const w = window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> };
  if (!w.showDirectoryPicker) return null;
  try {
    projectDir = await w.showDirectoryPicker({ mode: 'readwrite' });
    return projectDir;
  } catch (err) {
    if ((err as Error).name !== 'AbortError') console.warn(err);
    return null;
  }
}

async function loadApprovedArchitecture(dir: FileSystemDirectoryHandle): Promise<Model> {
  const merged: Model = { title: 'architecture', elements: [], links: [], notes: [], groups: [], requirements: [] };
  let archDir: FileSystemDirectoryHandle;
  try {
    archDir = await dir.getDirectoryHandle('architecture');
  } catch {
    return merged; // no architecture/ folder yet: nothing approved, not an error
  }
  const anyDir = archDir as unknown as { values(): AsyncIterable<FileSystemHandle> };
  for await (const entry of anyDir.values()) {
    if (entry.kind !== 'file' || !isApprovedArchitectureFile(entry.name)) continue;
    const file = await (entry as FileSystemFileHandle).getFile();
    const m = parse(await file.text());
    merged.elements.push(...m.elements);
    merged.links.push(...m.links);
    merged.notes.push(...m.notes);
  }
  return merged;
}

async function refreshCompare() {
  if (!state.compareOn) return;
  const empty = $('#approvedEmpty');
  const dir = await getProjectDir();
  if (!dir) {
    svgApproved.replaceChildren();
    empty.textContent = 'this browser, or you, declined folder access — Chromium-based browsers only';
    empty.style.display = 'flex';
    return;
  }
  const approved = await loadApprovedArchitecture(dir);
  if (!approved.elements.length) {
    svgApproved.replaceChildren();
    empty.textContent = 'nothing approved in this project yet';
    empty.style.display = 'flex';
    return;
  }
  empty.style.display = 'none';
  render(svgApproved, approved, arrangeAll(approved), null, inertHandlers, state.routeStyle, state.showBuses);
}

async function writeFile(dir: FileSystemDirectoryHandle, name: string, content: string) {
  const fh = await dir.getFileHandle(name, { create: true });
  const ws = await (fh as unknown as { createWritable(): Promise<{ write(s: string): Promise<void>; close(): Promise<void> }> }).createWritable();
  await ws.write(content);
  await ws.close();
}

function download(name: string, content: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------------------------------------------------------------- live proposals

const pendingCount = (m: Model) => m.elements.filter((e) => e.status !== 'approved').length;

/** Each proposed diagram's text as last loaded, by its heading: how a new or changed proposal is
 *  told from one already on screen. */
let proposalTexts = new Map<string, string>();

/**
 * Reads the project again. With `showChanged`, opens the diagram a new or changed proposal is
 * for: Kiro proposing something while another diagram was on screen otherwise brought the
 * review to the front still showing the old one.
 */
/**
 * A block opens into the inner diagram, or the behaviour views, that Kiro drew for it, even when the
 * block's own file never said so: a link the page made but lost at a reload (it was only in the page),
 * a file written by hand, views Kiro put in the block's folder. Found by the name an inner diagram has
 * (core/inner.ts, innerTarget): `<diagram>/<block id>.md`, else views named for it. A link the file has
 * is never changed, and the block's status is not: a door that was already there is nothing to review.
 */
function relinkInner(files: OpenFile[]): void {
  const rels = new Map(files.map((f) => [archPath(f.name).rel.replace(/\.md$/i, ''), f] as const));
  const rank = (r: string) => ['.state', '.activity', '.seq'].findIndex((x) => r.endsWith(x));
  for (const f of files) {
    if (f.dialect !== 'static' || f.platform) continue;
    const parent = archPath(f.name).rel.replace(/\.md$/i, '');
    let linked = false;
    const elements = f.model.elements.map((e) => {
      if (e.detail) return e;
      const target = innerTarget(parent, e.id);
      let to: string | undefined = rels.get(target)?.dialect === 'static' ? target : undefined;
      if (!to) {
        to = [...rels.keys()].filter((r) => (r.startsWith(`${target}.`) || r.startsWith(`${target}/`)) && rank(r) >= 0)
          .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0];
      }
      if (!to) return e;
      linked = true;
      return { ...e, detail: to };
    });
    if (linked) f.model = { ...f.model, elements };
  }
}

/**
 * What a drawing is made from: the blocks, the names that size them, their kinds and groups, the
 * links and their labels. Not where a block opens to, its status or its responsibility, which the
 * renderer draws on the block as it is. A reload that changed only those keeps the drawing it had:
 * asking for one block's inner diagram adds its "opens into" link to the overview, and that redrew
 * every line of an overview arranged by hand with Doppelgeist's own router (the drone, after
 * "Inside Simulator").
 */
function shapeOf(m: Model): string {
  return JSON.stringify([
    m.elements.map((e) => [e.id, e.name, e.kind, e.subtype ?? '', e.shared ? 1 : 0]),
    m.links.map((l) => [l.from, l.to, l.label, l.proposed ? 1 : 0]),
    m.groups.map((g) => [g.id, g.name, g.members]),
    m.notes.length,
  ]);
}

async function reloadProject(announce = true, showChanged = false) {
  const { files, proposals: proposalsFile, source, drift } = await loadProject();
  // An emptied proposals file, or one with nothing in it yet, proposes nothing.
  // One with several headings proposes several diagrams, each laid over the one it is for.
  const split = proposalsFile ? splitProposals(proposalsFile.text) : [];
  const platformDocs = split.filter((d) => d.title.trim().toLowerCase() === 'platform' || isPlatformText(d.text));
  proposals = proposalsFile
    ? split.filter((d) => !platformDocs.includes(d))
        .map((d) => ({ name: proposalsFile.name, title: d.title, model: parse(d.text) }))
        .filter((p) => p.model.elements.length)
    : [];
  const texts = new Map(split.map((d) => [d.title, d.text] as const));
  const changed: string[] = [];
  for (const p of proposals) {
    const target = pickTarget(files, p);
    carryProposal(files, p, target);
    if (proposalTexts.get(p.title) !== texts.get(p.title)) changed.push(`architecture/${target}`);
  }
  // A platform proposal replaces what the Platform tab shows until it is approved.
  for (const d of platformDocs) {
    let host = files.find((f) => f.dialect === 'platform');
    if (!host) { host = toFile('architecture/platform.md', ''); host.isNew = true; files.push(host); }
    host.platform = parsePlatform(d.text);
    host.text = d.text;
    host.proposedBy = proposalsFile!.name;
    host.proposedTitle = d.title;
    if (proposalTexts.get(d.title) !== d.text) changed.push(host.name);
  }
  proposalTexts = texts;
  relaidOut = [];
  relinkInner(files);
  linkLevels(files, new Map(state.files.map((x) => [x.name, x.model] as const)));
  // A diagram whose content did not change keeps the drawing it already had: a reload (Kiro
  // writing a file, say) must not blank every diagram while it is laid out again to the same result.
  const before = new Map(state.files.map((x) => [x.name, x] as const));
  // The ones that keep their drawing are not laid out again after the reload either: arranged by hand,
  // that would route every line afresh with Doppelgeist's own router, for a change that moved nothing.
  const kept = new Set<OpenFile>();
  for (const f of files) {
    const old = before.get(f.name);
    if (!old || old.pending || !old.geometry || (f.dialect !== 'static' && f.dialect !== 'platform') || shapeOf(old.model) !== shapeOf(f.model)) continue;
    Object.assign(f, { layout: old.layout, geometry: old.geometry, laidOutBy: old.laidOutBy, metrics: old.metrics, layoutDirty: old.layoutDirty, pending: false });
    kept.add(f);
  }
  // A diagram Kiro just mapped where the page had none (a project with no architecture yet, or one
  // emptied): there is no earlier drawing whose places matter, so it is laid out afresh, as Arrange
  // would, whatever arrangement was saved under its name. Mapped over a diagram that was there, the
  // saved arrangement is the baseline and only the new blocks are placed (linkLevels).
  if (showChanged) {
    for (const f of files) {
      if (f.dialect !== 'static' || !f.layoutDirty || before.get(f.name)?.model.elements.length) continue;
      f.layoutDirty = false;
      f.layout = arrangeFor(f.model, paneSize(), f.ports).layout;
      f.geometry = undefined;
      f.pending = true;
      saveLayoutFor(f.name, {});
    }
  }
  state.files = files;
  ghost.reloaded(files);
  // Doppelgeist's engine has drawn everything already; the best drawing replaces it as it lands.
  queueMicrotask(() => void layOutAll(undefined, kept));
  state.source = source;
  state.drift = drift;
  state.openTabs = state.openTabs.filter((n) => files.some((f) => f.name === n));
  // A platform waiting for a decision comes first: for a new app, nothing is built before it.
  const plat = files.find((f) => f.dialect === 'platform' && pendingOf(f) > 0);
  if (plat && !state.openTabs.includes(plat.name)) state.openTabs.unshift(plat.name);
  const wasOn = state.activeName && files.some((f) => f.name === state.activeName) ? state.activeName : null;
  if (!state.activeName || !files.some((f) => f.name === state.activeName)) {
    // Open where the decisions are, if there are any; otherwise on the architecture, not the platform
    // (which sorts first), and its top diagram rather than one inside it. Code that changed since
    // approved is only known once the code map arrives: refreshCodeMap moves there then.
    const depth = (f: OpenFile) => archPath(f.name).rel.split('/').length;
    const top = files.filter((f) => f.dialect === 'static').sort((a, b) => depth(a) - depth(b))[0];
    // A proposal is where the decisions are only while something in it waits: the platform, kept in
    // proposals.md, stays Kiro's proposal after every box in it is approved.
    const waiting = files.find((f) => f.proposedBy && pendingOf(f) > 0);
    const first = waiting ?? top ?? files[0];
    state.activeName = first?.name ?? null;
    if (first && !state.openTabs.includes(first.name)) state.openTabs.push(first.name);
    openedBySelf = first && !waiting ? first.name : null;
  }
  state.selected = null;
  versionView = null;
  changesOpen = false;
  $('#proposalBanner').hidden = true;
  // What Kiro's answer brought: the diagrams it proposed or changed, and those that appeared (an inner
  // diagram, the platform). Each gets a tab that pulses, and the page stays where the reviewer is: a
  // map writing five diagrams, each taking the screen in turn, left them no idea what had arrived, and
  // a platform that only had a file went unseen. It moves only when there is nothing to stay on (an
  // emptied project being mapped), and then to the architecture, not the platform.
  const arrived = showChanged
    ? [...new Set([...changed, ...files.filter((f) => !before.has(f.name)).map((f) => f.name)])].filter((n) => files.some((f) => f.name === n))
    : [];
  if (arrived.length) answeredByKiro();
  const here = files.find((f) => f.name === state.activeName);
  const stay =!!here && (here.dialect === 'platform' ? !!here.platform?.boxes.length : here.model.elements.length > 0);
  const show = stay ? undefined : arrived.find((n) => files.find((f) => f.name === n)?.dialect !== 'platform') ?? arrived[0];
  for (const n of arrived) if (n !== show && n !== state.activeName) markArrived(n);
  if (show) openFile(show); // draws
  else draw();
  // The code map can arrive before the diagrams it is about: then the move to drift is made here.
  if (codeMap) moveToDrift();
  const named = (ns: string[]) => ns.map((n) => files.find((f) => f.name === n)?.label ?? n).join(', ');
  const tabbed = arrived.filter((n) => n !== show && n !== state.activeName);
  // Opened just now, because nothing was open before it (an empty project mapped).
  const landed = show ?? (!wasOn && state.activeName && arrived.includes(state.activeName) ? state.activeName : undefined);
  if (landed) toast(`Kiro proposed ${named([landed])}: showing it${tabbed.length ? `; ${named(tabbed)} in new tabs` : ''}`);
  else if (tabbed.length) toast(`Kiro proposed ${named(tabbed)}: in ${tabbed.length > 1 ? 'new tabs' : 'a new tab'}`);
  if (relaidOut.length) toast(`Kiro reworked ${relaidOut.join(', ')}: laid out again (◀ in the header shows earlier versions)`);
  else if (announce) toast(`loaded from ${source}`);
  // The project may have just become empty (its last diagram deleted, or its files removed): a project
  // with code but no architecture is offered Kiro's map again, not only when the page first opens.
  void offerMapStart();
}

/**
 * Listens for Kiro finishing. The server watches the proposals file and pushes an event; a
 * browser page cannot watch the filesystem itself. If the reviewer has nothing in flight the
 * proposal loads straight away; if they are part-way through deciding, it waits behind a
 * banner rather than yanking the diagram out from under them mid-review.
 */
function listenForProposals() {
  if (typeof EventSource === 'undefined') return; // static hosting: nothing to listen to
  let es: EventSource;
  try { es = new EventSource('/api/events'); } catch { return; }
  // A spec design waiting for its architecture already, when the review opens.
  void fetch('/api/spec-offer').then((r) => r.json()).then((j: { offer?: SpecOffer | null }) => showSpecOffer(j.offer ?? null)).catch(() => undefined);

  es.onmessage = (ev) => {
    let data: { type?: string; file?: string } & Partial<DraftStatus>;
    try { data = JSON.parse(ev.data); } catch { return; }
    if (data.type === 'draft') { showDraft({ exists: !!data.exists, waiting: !!data.waiting }); return; }
    if (data.type === 'spec-offer') { showSpecOffer((data as { offer?: SpecOffer | null }).offer ?? null); return; }
    if (data.type === 'reveal') { revealFile(String((data as { path?: string }).path ?? '')); return; }
    if (data.type === 'asked') {
      // Kiro's turn ended with a spec design changed, and Doppelgeist asked Kiro for its proposal.
      const a = data as { where?: string | null; hint?: string | null; request?: string };
      if (a.where) awaitReceipt(String(a.request ?? ''), a.where, 'Asked for the architecture of Kiro’s spec design; it comes back here as a proposal to review.', false);
      else showRun(`Kiro’s spec design changed, but Doppelgeist could not ask Kiro for its proposal: ${a.hint ?? 'no Kiro to send to'}.`, false);
      return;
    }
    if (data.type === 'cli-received') {
      const at = String((data as { at?: string }).at ?? '');
      ghost.cliTook(at);
      gotReceipt(String((data as { prompt?: string }).prompt ?? ''), at);
      return;
    }
    if (data.type === 'cleaned') { void startOver(); return; }
    if (data.type === 'unchanged') { void refreshCodeMap(); return; }
    if (data.type === 'cli-stopped') { kiroWorkEnded(); ghost.cliStopped(String((data as { at?: string }).at ?? ''), String((data as { reply?: string }).reply ?? '')); return; }
    if (data.type !== 'proposals-changed') return;

    // Nothing changed in the page: show the new proposal straight away, on its own diagram.
    // Reloading is only held back when it would throw away the reviewer's unapproved edits.
    const edited = state.files.filter((f) => f.edited);
    if (!edited.length) { void reloadProject(false, true); if (theme === 'kiroween' && !plainWords) toast(SPOOKY.proposalArrives); return; }
    // Edits to a diagram go to its draft first, then the project reloads and reads them back: nothing is
    // lost, so there is nothing to ask. Only what cannot be a draft (the platform) is held and asked about.
    if (edited.every((f) => f.editable && !f.platform && f.dialect === 'static')) {
      void (async () => {
        const saved = await Promise.all(edited.map((f) => { f.draft ??= draftPathOf(f); return saveDraft(f); }));
        if (saved.every(Boolean)) { await reloadProject(false, true); return; }
        askToReload(data.file, edited);
      })();
      return;
    }
    askToReload(data.file, edited);
  };
  /** The banner: Kiro proposed something, and showing it would lose these edits, which could not be saved. */
  const askToReload = (file: string | undefined, edited: OpenFile[]) => {
    // Built from text nodes: a file name or label is not markup.
    const bold = (text: string) => { const b = document.createElement('b'); b.textContent = text; return b; };
    const parts: Array<string | Node> = ['Kiro proposed a change in ', bold(file ?? 'the proposals file'),
      '. Showing it reloads the project, and your unapproved edits in '];
    edited.forEach((f, i) => { if (i) parts.push(', '); parts.push(bold(f.label)); });
    parts.push(' would be lost.');
    $('#proposalText').replaceChildren(...parts);
    $('#proposalBanner').hidden = false;
  };
  es.onerror = () => { /* EventSource retries on its own; not worth bothering the reviewer */ };
}

// ---------------------------------------------------------------- wiring

$('#btnLoadProposal').addEventListener('click', () => void reloadProject(true, true));
$('#btnDismissBanner').addEventListener('click', () => { $('#proposalBanner').hidden = true; });

/**
 * Kiro's draft (mcp/publish.mjs). While Kiro works on it, the header says so and nothing else
 * moves: the canvas changes once, when Kiro publishes. If Kiro's turn ended without publishing,
 * the reviewer can show the draft themselves.
 */
interface DraftStatus { exists: boolean; waiting: boolean }
function showDraft(d: DraftStatus | undefined): void {
  $('#draftNote').hidden = !d?.exists || d.waiting;
  const banner = $('#draftBanner');
  const wasHidden = banner.hidden;
  banner.hidden = !d?.exists || !d.waiting;
  if (banner.hidden || !wasHidden) return;
  $('#draftText').textContent = 'Kiro stopped with a draft proposal it did not publish.';
  $('#btnDraftForce').hidden = true;
  $('#btnShowDraft').hidden = false;
}
async function publishDraftFromPage(force: boolean): Promise<void> {
  try {
    const res = await fetch('/api/publish-draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force }) });
    const r = await res.json() as { ok: boolean; error?: string; report?: string[] };
    if (r.ok) { $('#draftBanner').hidden = true; toast('showing the draft'); return; } // the proposal watcher reloads
    const split = (r.report ?? []).filter((l) => l.startsWith('SPLIT')).length;
    $('#draftText').textContent = split
      ? `Kiro's draft has ${split} diagram(s) too big to review. Ask Kiro to split them, or show it as it is.`
      : (r.error ?? 'The draft could not be shown.');
    $('#btnDraftForce').hidden = !split;
    $('#btnShowDraft').hidden = !!split; // it would only be refused again
  } catch { toast('no project server: the draft cannot be shown from here'); }
}
$('#btnShowDraft').addEventListener('click', () => void publishDraftFromPage(false));
$('#btnDraftForce').addEventListener('click', () => void publishDraftFromPage(true));
$('#btnDraftLater').addEventListener('click', () => { $('#draftBanner').hidden = true; });
$('#btnReset').addEventListener('click', () => { void reloadProject(); void refreshKiroStatus(); });
// The CLI is installed or signed in outside this page, usually in a terminal while the page is
// open. Asking only on load left "CLI missing" on the button long after it stopped being true.
let lastKiroCheck = 0;
window.addEventListener('focus', () => {
  if (Date.now() - lastKiroCheck < 10_000) return;
  lastKiroCheck = Date.now();
  void refreshKiroStatus();
});

$('#tabInspector').addEventListener('click', () => { state.rightTab = 'inspector'; draw(); });
$('#tabSource').addEventListener('click', () => { state.rightTab = 'source'; draw(); });
$('#tabReqs').addEventListener('click', () => { state.rightTab = 'requirements'; draw(); });

$('#filterText').addEventListener('input', (ev) => {
  state.filterText = (ev.target as HTMLInputElement).value;
  drawList();
});
for (const pill of document.querySelectorAll<HTMLButtonElement>('#filterPills .pill')) {
  pill.addEventListener('click', () => {
    state.filterStatus = pill.dataset['status'] as StatusFilter;
    drawList();
  });
}

$('#crumbPath').addEventListener('click', editTarget);

for (const btn of document.querySelectorAll<HTMLButtonElement>('#groupMode button')) {
  btn.addEventListener('click', () => {
    state.groupMode = btn.dataset['mode'] === 'folder' ? 'folder' : 'feature';
    drawTree();
  });
}

$('#btnZoomIn').addEventListener('click', () => zoomTo(state.zoom * ZOOM_STEP));
$('#btnZoomOut').addEventListener('click', () => zoomTo(state.zoom / ZOOM_STEP));
$('#btnFit').addEventListener('click', () => { resetView(); paperRefit = true; redrawCanvasOnly(); });

// The canvas pane does not scroll, so the wheel has nothing else to do here. `passive: false`
// because the page would otherwise scroll behind the diagram on a trackpad.
svg.addEventListener('wheel', (e: WheelEvent) => {
  const f = active();
  if (!f) return;
  e.preventDefault();
  zoomTo(state.zoom * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), e);
}, { passive: false });

/**
 * Dragging the background moves the view. A press that lands on a block is that block's
 * drag, and never reaches here, so this is only ever the empty space between them.
 */
svg.addEventListener('pointerdown', (e: PointerEvent) => {
  if ((e.target as Element).closest('.node, .note, .framehandle, .dynNode, .dynMsgTarget')) return;
  const f = active();
  if (!f) return;

  // Where the pointer last was, in diagram units. It is re-read after each redraw rather
  // than remembered from the press: the view has moved by then, and the clamp may have
  // allowed less than was asked for, so only a fresh reading still agrees with the screen.
  let last = clientToSvg(e.clientX, e.clientY);
  svg.classList.add('panning');

  const move = (ev: PointerEvent) => {
    const at = clientToSvg(ev.clientX, ev.clientY);
    state.panX += last.x - at.x;
    state.panY += last.y - at.y;
    clampPan();
    redrawCanvasOnly();
    last = clientToSvg(ev.clientX, ev.clientY);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    svg.classList.remove('panning');
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});

/**
 * The side panels, or the whole window for the diagram.
 *
 * Hidden, the canvas takes the full width, and the inspector comes back as a drawer over
 * the canvas whenever a block is selected — selecting something is asking about it, so the
 * answer has to appear wherever the panel went. Closing the drawer deselects.
 */
function drawPanels(): void {
  document.body.classList.toggle('panelsHidden', !state.panels);
  // A block picked out for the right-click menu is not asked about: the drawer stays shut.
  document.body.classList.toggle('drawerOpen', !state.panels && !!state.selected && state.selected !== menuTarget);
  const btn = $('#btnPanels');
  btn.classList.toggle('on', state.panels);
  btn.setAttribute('aria-checked', String(state.panels));
}

// The largest a diagram is drawn depends on the pane, so a resized window re-fits it.
window.addEventListener('resize', () => redrawCanvasOnly());

$('#btnPanels').addEventListener('click', () => {
  state.panels = !state.panels;
  try { localStorage.setItem('doppel.panels', state.panels ? 'shown' : 'hidden'); } catch { /* private window: fine */ }
  draw();
});
$('#btnDrawerClose').addEventListener('click', () => selectElement(null));
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || state.panels) return;
  if (e.target instanceof Element && e.target.closest('textarea, input')) return;
  document.body.classList.remove('treeOpen');
  if (state.selected) selectElement(null);
});
// With the panels hidden the file tree is a drawer too, opened from the tab row, and it
// closes as soon as a file is picked from it.
$('#btnFiles').addEventListener('click', () => document.body.classList.toggle('treeOpen'));
$('#treeBody').addEventListener('click', (e) => {
  if ((e.target as Element).closest('.treeItem')) document.body.classList.remove('treeOpen');
});
$('#mapFold').addEventListener('click', () => {
  mapFolded = !mapFolded;
  try { localStorage.setItem('doppel.map', mapFolded ? 'folded' : 'open'); } catch { /* private window: fine */ }
  lastMapSig = '';
  draw();
});
// With the panels hidden, a click on empty canvas closes the drawer, the way clicking away
// from a popover does. A drag across it pans instead, and leaves the drawer alone.
let pressAt = { x: 0, y: 0 };
let pressOnItem = false;
svg.addEventListener('pointerdown', (e) => {
  pressAt = { x: e.clientX, y: e.clientY };
  // A press that starts on a block (or a stub, a label, a note) is about that thing, even if
  // the drawing moves before the button comes up and the release lands on empty canvas.
  pressOnItem = !!(e.target as Element).closest('.node, .note, .stubhit, .stubtag, .linklabel, .framehandle');
}, true);
svg.addEventListener('click', (e) => {
  if (pressOnItem) return;
  if (!state.panels) document.body.classList.remove('treeOpen');
  if (active()?.platform) {
    if (platformBox && Math.abs(e.clientX - pressAt.x) <= DRAG_SLOP && Math.abs(e.clientY - pressAt.y) <= DRAG_SLOP) { platformBox = null; draw(); }
    return;
  }
  if (state.panels || !state.selected) return;
  if ((e.target as Element).closest('.node, .note')) return;
  if (Math.abs(e.clientX - pressAt.x) > DRAG_SLOP || Math.abs(e.clientY - pressAt.y) > DRAG_SLOP) return;
  selectElement(null);
});
$('#mapUp').addEventListener('click', () => {
  const f = active();
  if (f?.parent) openFile(f.parent);
});

// Which way diagrams read. Like picking an engine, it redraws the open diagram that way, even
// one arranged before; Ctrl+Z brings that arrangement back.
for (const btn of document.querySelectorAll<HTMLButtonElement>('#dirMode button')) {
  btn.classList.toggle('on', btn.dataset['dir'] === state.direction);
  btn.addEventListener('click', () => {
    const v = btn.dataset['dir'];
    state.direction = v === 'across' || v === 'down' ? v : 'auto';
    try { localStorage.setItem('doppel.direction', state.direction); } catch { /* private window: fine */ }
    for (const b of document.querySelectorAll<HTMLButtonElement>('#dirMode button')) b.classList.toggle('on', b === btn);
    const f = active();
    const redo = f && isDiagram(f) && f.layoutDirty ? f : undefined;
    void layOutAll(redo);
    if (redo) arrangeActive();
  });
}

// Every link label on show: a view setting, nothing is laid out again (their room is kept anyway).
const showAllLabels = () => {
  document.body.classList.toggle('allLabels', state.allLabels);
  $('#btnAllLabels').classList.toggle('on', state.allLabels);
  $('#btnAllLabels').setAttribute('aria-checked', String(state.allLabels));
};
showAllLabels();
$('#btnAllLabels').addEventListener('click', () => {
  state.allLabels = !state.allLabels;
  try { localStorage.setItem('doppel.allLabels', state.allLabels ? 'on' : 'off'); } catch { /* private window: fine */ }
  showAllLabels();
});

$('#btnBus').addEventListener('click', () => {
  state.showBuses = !state.showBuses;
  void layOutAll();
  $('#btnBus').classList.toggle('on', state.showBuses);
  $('#btnBus').setAttribute('aria-checked', String(state.showBuses));
  draw();
  if (state.compareOn) void refreshCompare();
});

for (const btn of document.querySelectorAll<HTMLButtonElement>('#routeMode button')) {
  btn.addEventListener('click', () => {
    state.routeStyle = btn.dataset['route'] === 'free' ? 'free' : 'elbow';
    for (const b of document.querySelectorAll<HTMLButtonElement>('#routeMode button')) b.classList.toggle('on', b === btn);
    draw();
    void layOutAll();
    if (state.compareOn) void refreshCompare();
  });
}

for (const btn of document.querySelectorAll<HTMLButtonElement>('#engineMode button')) {
  btn.classList.toggle('on', btn.dataset['engine'] === state.engine);
  btn.addEventListener('click', () => {
    const v = btn.dataset['engine'];
    state.engine = v === 'elk' || v === 'doppel' ? v : 'auto';
    try { localStorage.setItem('doppel.engine', state.engine); } catch { /* private window: fine */ }
    for (const b of document.querySelectorAll<HTMLButtonElement>('#engineMode button')) b.classList.toggle('on', b === btn);
    // Picking an engine with a diagram open is asking to see it drawn that way: an arrangement
    // saved earlier (by Arrange, or by hand) would otherwise make every engine look the same.
    // Kept like Arrange, and Ctrl+Z brings the earlier one back. The others are laid out first,
    // in a new round, so that round does not cancel this one or redraw the arrangement over it.
    const f = active();
    const redo = f && isDiagram(f) && f.layoutDirty ? f : undefined;
    void layOutAll(redo);
    if (redo) arrangeActive();
  });
}

/**
 * The Doppelgeist layout button and its menu. Everything that only changes how Doppelgeist draws —
 * engine, line style, fewer lines, Arrange — opens from the button it belongs to. Pressing the
 * button while its view is already showing opens the menu; the arrow always does.
 */
function closeDoppelMenu(): void { $('#doppelMenu').hidden = true; }
for (const btn of document.querySelectorAll<HTMLButtonElement>('#viewMode button')) {
  btn.addEventListener('click', (ev) => {
    const want = btn.dataset['view'] === 'mermaid' ? 'mermaid' : 'doppel';
    const onCaret = (ev.target as Element).closest('#doppelCaret');
    if (want === 'doppel' && (state.view === 'doppel' || onCaret)) {
      $('#doppelMenu').hidden = !$('#doppelMenu').hidden;
    } else {
      closeDoppelMenu();
    }
    if (state.view !== want) { state.view = want; applyView(); }
  });
}
document.addEventListener('pointerdown', (e) => {
  if (!(e.target as Element).closest('.viewWrap')) closeDoppelMenu();
});
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDoppelMenu(); });

$('#btnAdd').addEventListener('click', () => {
  const f = active();
  if (!f?.editable) { toast('elements can be added to a component diagram'); return; }
  const name = window.prompt('Name of the new element', '');
  if (!name?.trim()) return;
  const before = new Set(f.model.elements.map((e) => e.id));
  setModel(addElement(f.model, name));
  const added = f.model.elements.find((e) => !before.has(e.id));
  if (added) selectElement(added.id);
  toast('added as proposed — Approve saves it to the file');
});

// The Mermaid view moves the same way the Doppelgeist canvas does: wheel to zoom, drag to pan.
const mmOut = $('#mermaidOut');
mmOut.addEventListener('wheel', (e: WheelEvent) => {
  e.preventDefault();
  mermaidZoom(mmView.k * Math.exp(-e.deltaY * 0.0015), e);
}, { passive: false });
mmOut.addEventListener('pointerdown', (e: PointerEvent) => {
  if (e.button !== 0) return;
  const from = { x: e.clientX - mmView.x, y: e.clientY - mmView.y };
  mmOut.setPointerCapture(e.pointerId);
  mmOut.classList.add('panning');
  const move = (ev: PointerEvent) => { mmView.x = ev.clientX - from.x; mmView.y = ev.clientY - from.y; showMermaidView(); };
  const up = () => {
    mmOut.classList.remove('panning');
    mmOut.removeEventListener('pointermove', move);
    mmOut.removeEventListener('pointerup', up);
    mmOut.removeEventListener('pointercancel', up);
  };
  mmOut.addEventListener('pointermove', move);
  mmOut.addEventListener('pointerup', up);
  mmOut.addEventListener('pointercancel', up);
});
mmOut.addEventListener('dblclick', mermaidFit);
$('#mmZoomIn').addEventListener('click', () => mermaidZoom(mmView.k * ZOOM_STEP));
$('#mmZoomOut').addEventListener('click', () => mermaidZoom(mmView.k / ZOOM_STEP));
$('#mmFit').addEventListener('click', mermaidFit);

$('#btnArrange').addEventListener('click', () => arrangeActive());
$('#btnArrangeMenu').addEventListener('click', () => { closeDoppelMenu(); arrangeActive(); });

function arrangeActive(): void {
  const dyn = active();
  if (dyn && !isDiagram(dyn)) {
    // Arrange on a generated view means "forget what I placed by hand": with nothing
    // pinned, layoutFlow lays the whole thing out again from the file alone.
    dyn.layout = {};
    dyn.layoutDirty = true;
    persistLayout(dyn);
    draw();
    return;
  }
  // The diagram on the canvas: an earlier version when one is shown. Arranging the latest instead
  // left the version on screen as it was and quietly rearranged, and saved, the one in effect.
  const f = shown();
  if (!f) return;
  // Arrange re-derives everything from the diagram, including dropping any note a reviewer
  // dragged -- leaving notes pinned beside boxes that have just moved looks broken.
  // Arrange is "lay this out again, as well as you can": the same choice Auto makes, now, and
  // kept. The current drawing stays on screen until the new one is ready, then changes once:
  // showing a quick arrangement first only to replace it was a flash of a diagram nobody chose.
  rememberArrangement(f);
  f.better = undefined;
  void layOut(f, layoutRound, true).then(() => {
    f.layoutDirty = true; // an explicit arrange is a choice worth keeping
    persistLayout(f, { byEngine: true });
    if (f === ghostFile()) { paperRefit = true; redrawCanvasOnly(); } // Ghost mode's sheet fits the new arrangement
    toast(`arranged: ${f.laidOutBy ?? 'Doppelgeist'} · Ctrl+Z to undo`);
  });
}

// ---------------------------------------------------------------- appearance
/**
 * How diagrams look. A look saved "for me" lives in this browser and wins; one saved "for this
 * project" lives in .doppel/appearance.json, so a team reviews with the same colours. Either
 * way it is a view setting: the diagram files never change.
 */
let appearance: Appearance = DEFAULT_APPEARANCE;
let projectAppearance: Appearance | null = null;

function personalAppearance(): Appearance | null {
  try {
    const t = localStorage.getItem('doppel.appearance');
    return t ? normaliseAppearance(JSON.parse(t)) : null;
  } catch { return null; }
}

function chooseAppearance(): void {
  const mine = personalAppearance();
  appearance = mine && mine.savedFor === 'me' ? mine : projectAppearance ?? mine ?? DEFAULT_APPEARANCE;
  applyAppearance();
}

/**
 * The theme, Light or Kiroween Night (src/core/theme.ts), and whether Kiroween Night speaks in its own
 * words: a choice of this browser's, like where the panels are, not the project's.
 */
type Theme = 'light' | 'kiroween';
const readPref = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const writePref = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* private window: this visit only */ } };
let theme: Theme = readPref('doppelgeist.theme') === 'kiroween' ? 'kiroween' : 'light';
let plainWords = readPref('doppelgeist.plainWords') === '1';
/** Boo, Kiroween Night's little ghost: on unless switched off. */
let booOn = readPref('doppelgeist.boo') !== '0';
/** Kiroween Night's words where they are only telling (a headline, a wait, a toast); the plain ones otherwise. */
const say = (plain: string, spooky: string): string => (theme === 'kiroween' && !plainWords ? spooky : plain);
function setTheme(next: Theme, plain = plainWords): void {
  theme = next;
  plainWords = plain;
  writePref('doppelgeist.theme', next);
  writePref('doppelgeist.plainWords', plain ? '1' : '0');
  applyAppearance();
  draw();
}

/** Puts a look on the page: CSS custom properties and a few body attributes the stylesheet reads. */
function applyAppearance(): void {
  const night = theme === 'kiroween';
  if (night) document.documentElement.dataset['theme'] = 'kiroween'; else delete document.documentElement.dataset['theme'];
  // For the drawing code, which reads the page rather than these settings.
  document.documentElement.dataset['plainWords'] = plainWords ? '1' : '0';
  // Kiroween Night draws on the night canvas, the kinds' colours brightened to hold up on it.
  const vars = appearanceVars(night ? { ...appearance, background: 'dark' } : appearance);
  if (night) {
    Object.assign(vars, NIGHT_CANVAS);
    for (const k of KINDS) vars[`--k-${k}`] = nightColor(appearance.kinds[k].color);
  }
  for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  document.body.dataset['blocks'] = appearance.blocks;
  document.body.dataset['bg'] = theme === 'kiroween' ? 'dark' : appearance.background;
  document.body.dataset['grid'] = appearance.grid;
  for (const k of KINDS) document.body.setAttribute(`data-dash-${k}`, appearance.kinds[k].dashed ? '1' : '0');
  setBlockStyle(appearance.blocks);
  lastMapSig = '';
  if (!$('#appearancePanel').hidden) drawAppearancePanel();
}

let appearanceSave: ReturnType<typeof setTimeout> | undefined;
/** Saves a little after the last change, so dragging the colour picker does not write a file per step. */
function saveAppearance(): void {
  clearTimeout(appearanceSave);
  appearanceSave = setTimeout(async () => {
    try { localStorage.setItem('doppel.appearance', JSON.stringify(appearance)); } catch { /* private window: fine */ }
    if (appearance.savedFor !== 'project') return;
    try {
      const res = await fetch('/api/appearance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(appearance) });
      if (!res.ok) throw new Error(String(res.status));
      projectAppearance = appearance;
    } catch {
      toast('could not save for the project: saved in this browser only');
    }
  }, 400);
}

function changeAppearance(change: (a: Appearance) => void): void {
  const next = structuredClone(appearance);
  change(next);
  appearance = normaliseAppearance(next);
  applyAppearance();
  draw();
  saveAppearance();
}

/** A segmented control: one button per option, the current one marked. */
function seg<T extends string>(options: [T, string][], current: T, pick: (v: T) => void): HTMLElement {
  const box = document.createElement('span');
  box.className = 'seg';
  for (const [v, label] of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.classList.toggle('on', v === current);
    b.addEventListener('click', () => pick(v));
    box.append(b);
  }
  return box;
}

function drawAppearancePanel(): void {
  const panel = $('#appearancePanel');
  panel.replaceChildren();
  const row = (label: string, control: HTMLElement) => {
    const r = document.createElement('div');
    r.className = 'apRow';
    const l = document.createElement('span');
    l.className = 'lbl';
    l.textContent = label;
    r.append(l, control);
    return r;
  };
  const section = (text: string) => { const d = document.createElement('div'); d.className = 'apSection'; d.textContent = text; return d; };

  const head = document.createElement('div');
  head.className = 'apHead';
  const title = document.createElement('b');
  title.textContent = 'Appearance';
  const tools = document.createElement('span');
  const reset = document.createElement('button');
  reset.type = 'button'; reset.className = 'small'; reset.textContent = 'Reset';
  reset.title = 'Back to Doppelgeist’s own look';
  reset.addEventListener('click', () => changeAppearance((a) => Object.assign(a, structuredClone(DEFAULT_APPEARANCE), { savedFor: a.savedFor })));
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'small'; close.textContent = '×';
  close.addEventListener('click', () => { panel.hidden = true; $('#btnAppearance').classList.remove('on'); redrawCanvasOnly(); });
  tools.append(reset, ' ', close);
  head.append(title, tools);
  panel.append(head);

  // The theme, and Kiroween Night's words: this browser's own, whoever the rest is saved for.
  panel.append(row('Theme', seg([['light', 'Light'], ['kiroween', 'Kiroween Night']], theme, (v) => setTheme(v))));
  if (theme === 'kiroween') {
    const plain = document.createElement('label');
    plain.className = 'apCheck';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = plainWords;
    box.addEventListener('change', () => setTheme('kiroween', box.checked));
    plain.append(box, ' Plain words (no spooky headlines)');
    panel.append(row('', plain));
    const booRow = document.createElement('label');
    booRow.className = 'apCheck';
    const booBox = document.createElement('input');
    booBox.type = 'checkbox';
    booBox.checked = booOn;
    booBox.addEventListener('change', () => { booOn = booBox.checked; writePref('doppelgeist.boo', booOn ? '1' : '0'); });
    booRow.append(booBox, ' Boo, the little ghost (chase it at your own risk)');
    panel.append(row('', booRow));
  }

  panel.append(row('Block style', seg([['outline', 'Outlined'], ['tinted', 'Tinted'], ['mono', 'Mono']], appearance.blocks, (v) => changeAppearance((a) => { a.blocks = v; }))));

  panel.append(section('Each kind'));
  // Column headings, so a row of swatches reads as "this kind's colour" and not as decoration.
  const heads = document.createElement('div');
  heads.className = 'apKind apHeads';
  for (const t of ['Kind', 'Colour', 'Border', 'Shape']) { const h = document.createElement('span'); h.textContent = t; heads.append(h); }
  panel.append(heads);
  // Mono draws every kind in one neutral colour, so kind colours would change nothing there.
  // Saying so beats letting someone click swatches that seem to do nothing.
  const mono = appearance.blocks === 'mono';
  if (mono) {
    const why = document.createElement('div');
    why.className = 'note';
    why.textContent = 'Mono draws every kind in one neutral colour, so kind colours apply only to Outlined and Tinted. Borders apply in every style.';
    panel.append(why);
  }
  for (const k of KINDS) {
    const look = appearance.kinds[k];
    const r = document.createElement('div');
    r.className = 'apKind';
    const nm = document.createElement('span');
    nm.className = 'nm';
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.style.borderColor = look.color;
    chip.style.background = mix(look.color, '#ffffff', 0.85);
    nm.append(chip, KIND_NAMES[k]);
    const sw = document.createElement('span');
    sw.className = 'apSw';
    for (const c of [look.color, ...SWATCHES.filter((x) => x !== look.color)].slice(0, 4)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.background = c;
      b.title = c;
      b.classList.toggle('on', c === look.color);
      b.addEventListener('click', () => changeAppearance((a) => { a.kinds[k].color = c; }));
      sw.append(b);
    }
    // Any other colour: a rainbow circle that opens the system colour picker.
    const custom = document.createElement('label');
    custom.className = 'custom';
    custom.title = 'Custom colour…';
    const free = document.createElement('input');
    free.type = 'color';
    free.value = look.color;
    free.addEventListener('input', () => changeAppearance((a) => { a.kinds[k].color = free.value; }));
    custom.append(free);
    sw.append(custom);
    sw.classList.toggle('off', mono);
    const border = seg([['solid', '─'], ['dashed', '┄']], look.dashed ? 'dashed' : 'solid', (v) => changeAppearance((a) => { a.kinds[k].dashed = v === 'dashed'; }));
    const shape = document.createElement('span');
    shape.className = 'shape';
    shape.textContent = KIND_SHAPES[k];
    r.append(nm, sw, border, shape);
    panel.append(r);
  }

  panel.append(section('Canvas'));
  const bgs = document.createElement('span');
  bgs.className = 'bgsw';
  for (const [v, colour, label] of [['paper', '#f5f3ec', 'Paper'], ['white', '#ffffff', 'White'], ['dark', '#1c2027', 'Dark']] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.background = colour;
    b.title = label;
    b.classList.toggle('on', appearance.background === v);
    b.addEventListener('click', () => changeAppearance((a) => { a.background = v; }));
    bgs.append(b, ' ');
  }
  panel.append(row('Background', bgs));
  panel.append(row('Grid', seg([['lines', 'Lines'], ['dots', 'Dots'], ['none', 'None']], appearance.grid, (v) => changeAppearance((a) => { a.grid = v; }))));
  const size = document.createElement('span');
  const range = document.createElement('input');
  range.type = 'range'; range.min = '12'; range.max = '48'; range.step = '2';
  range.value = String(appearance.gridSize);
  range.disabled = appearance.grid === 'none';
  const px = document.createElement('span');
  px.textContent = ` ${appearance.gridSize} px`;
  range.addEventListener('input', () => { px.textContent = ` ${range.value} px`; changeAppearance((a) => { a.gridSize = Number(range.value); }); });
  size.append(range, px);
  panel.append(row('Grid size', size));

  panel.append(row('Saved for', seg([['me', 'Me'], ['project', 'This project']], appearance.savedFor, (v) => changeAppearance((a) => { a.savedFor = v; }))));
  const note = document.createElement('div');
  note.className = 'note';
  note.textContent = appearance.savedFor === 'project'
    ? 'Saved to .doppel/appearance.json: everyone who opens this project sees this look, unless they choose their own.'
    : 'Saved in this browser only. Choose “This project” to share it with everyone on the project.';
  panel.append(note);
}

// A click anywhere outside the Appearance panel closes it, as a menu would; its own button still toggles it.
document.addEventListener('pointerdown', (e) => {
  const panel = $('#appearancePanel');
  if (panel.hidden || !(e.target instanceof Element) || e.target.closest('#appearancePanel, #btnAppearance')) return;
  panel.hidden = true;
  $('#btnAppearance').classList.remove('on');
  redrawCanvasOnly();
});

$('#btnAppearance').addEventListener('click', () => {
  const panel = $('#appearancePanel');
  panel.hidden = !panel.hidden;
  $('#btnAppearance').classList.toggle('on', !panel.hidden);
  if (!panel.hidden) drawAppearancePanel();
  redrawCanvasOnly();
});


/** Asks the project server to write the file. False means there is no server (the page is
 *  statically hosted) or it refused, and the caller should fall back to the browser's own
 *  file access. The server validates the path again before writing. */
/**
 * Block `id` of diagram `f` opens into `detail`, what Kiro drew inside it. Not a change to the diagram
 * (core/changes.ts, opened): an approved one with no draft of its own takes it into its file as it is,
 * with nothing to approve again; parking-gate went into draft, and Compare called two blocks changed,
 * for the behaviour views drawn inside them. A diagram being drawn keeps it in its draft, as before:
 * a link only in the page was lost at the next reload.
 */
function linkInside(f: OpenFile, id: string, detail: string): void {
  const m = setDetail(f.model, id, detail);
  const inDraft = () => {
    if (f === active()) setModel(m);
    else { f.model = m; f.edited = true; draw(); }
    f.draft ??= draftPathOf(f);
    saveDraftSoon(f);
  };
  if (f.draft || isNewDraft(f) || !f.editable) { inDraft(); return; }
  f.model = m;
  if (f.base) f.base = setDetail(f.base, id, detail);
  draw();
  void fetch('/api/detail-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: archPath(f.name).rel, id, detail }) })
    .then((r) => r.json()).then((r: { ok?: boolean }) => { if (!r.ok) inDraft(); })
    .catch(() => inDraft()); // no server: kept in the draft, as before
}

async function writeViaServer(target: string, text: string, approved = false): Promise<boolean> {
  try {
    const res = await fetch('/api/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, text, ...(approved ? { approved } : {}) }),
    });
    if (!res.headers.get('content-type')?.includes('application/json')) return false;
    const data = await res.json() as { ok?: boolean; error?: string };
    if (!data.ok && data.error) console.warn(`approve: ${data.error}`);
    return data.ok === true;
  } catch {
    return false;
  }
}

/** Empties the proposals file once its changes are saved. Otherwise a proposal the reviewer
 *  rejected would come back on the next load, laid over the file it was rejected from. */
async function clearProposals(name: string, title?: string): Promise<void> {
  try {
    await fetch('/api/proposals/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // With a title only that diagram's section goes; the others are still waiting for review.
      body: JSON.stringify({ name, title }),
    });
  } catch { /* no server: nothing to clear */ }
}

/** Walks to a folder under the project, creating each level that is missing. The caller
 *  has already run the path through normaliseTarget, so no segment can be `..`. */
async function dirFor(root: FileSystemDirectoryHandle, segments: string[]): Promise<FileSystemDirectoryHandle> {
  let dir = root;
  for (const s of segments) dir = await dir.getDirectoryHandle(s, { create: true });
  return dir;
}

/**
 * Approves one diagram: everything still pending in it, written where it lives. True when the
 * project server wrote it; false when there is no server, and the caller falls back.
 */
async function approveFile(f: OpenFile): Promise<boolean> {
  if (f.platform) {
    f.platform = approvePlatform(f.platform);
    syncPlatform(f);
    if (!(await writeViaServer(archPath(f.name).rel, printPlatform(f.platform), true))) return false;
    if (f.proposedBy) await clearProposals(f.proposedBy, f.proposedTitle);
    return true;
  }
  f.model = acceptAll(f.model);
  f.edited = true;
  const text = print(approvedOnly(f.model));
  const target = archPath(f.name).rel;
  // The arrangement is saved before the reload reads it back, so the diagram comes back
  // exactly as it was laid out rather than re-arranged from scratch.
  if (f.layoutDirty || f.isNew) await flushLayout(f.name, { ...f.layout, ...stubEntries(f.model, f.geometry) });
  // Approved: the version is this text, hand edits included (docs/version-rules.html).
  if (!(await writeViaServer(target, text, true))) return false;
  if (f.proposedBy) await clearProposals(f.proposedBy, f.proposedTitle);
  if (f.draft) await deleteDraft(f.draft);
  // A mapped diagram, approved: its code as it is now is what later visits compare with; a block
  // the approval changed keeps its old definition until its code is updated.
  await snapshotDiagram(f, true);
  return true;
}

/** No project server: the open diagram is written through the browser, or downloaded. */
async function approveWithoutServer(f: OpenFile): Promise<void> {
  const text = print(approvedOnly(f.model));
  const target = archPath(f.name).rel;
  const segments = target.split('/');
  const fileName = segments[segments.length - 1]!;
  const root = await getProjectDir();
  if (root) {
    try {
      // 'architecture' plus whatever feature folders the target names, created as needed:
      // approving into a folder that does not exist yet is how a feature gets started.
      const dir = await dirFor(root, ['architecture', ...segments.slice(0, -1)]);
      await writeFile(dir, fileName, text);
      toast(`wrote architecture/${target}`);
      await reloadProject(false);
      if (state.compareOn) await refreshCompare();
      return;
    } catch (err) { console.warn(err); }
  }
  await navigator.clipboard?.writeText(text).catch(() => undefined);
  download(fileName, text);
  toast(`downloaded — put it in architecture/${target}`);
}

// ---------------------------------------------------------------- the code map of an existing project

/**
 * A project that had code before it had an architecture is mapped, not generated: each block
 * says where it lives (its Code column, core/codemap.ts). The card then says how much of the
 * code the blocks account for, and, against the snapshot taken when the diagram was approved,
 * which blocks' code changed since: what someone coming back to the architecture after a while
 * wants to know. From there it is theirs to say "still right" or to have Kiro update the diagram.
 */
/** An approved diagram whose file no longer says the version in effect (dev/history.mjs, outsideEdits). */
interface OutsideEdit { title: string; target: string; at: string; by: string; commits: CommitRef[]; uncommitted: boolean; was: string; now: string }
let codeMap: { files: Record<string, string>; all: string[]; mtimes?: Record<string, number>; baselines: Record<string, Snapshot & { project?: string[] }>; refs: Record<string, string[]>; outside?: OutsideEdit[]; traced?: Record<string, string[]>; building?: string[];
  /** Kiro's "still matches" answers to a drift request (confirm_unchanged), and when each diagram was last asked. */
  unchanged?: Record<string, { at: string; reason: string }>; asked?: Record<string, string>; head?: string } | null = null;
/** A block's Code, or, for one designed first that names none, the files Generate recorded for it. */
const withBuiltCode = (els: readonly ArchElement[]): ArchElement[] =>
  els.map((e) => (e.code?.length || !codeMap?.traced?.[e.id] ? e : { ...e, code: codeMap.traced[e.id]! }));

// ---------------------------------------------------------------- one block's code, traced

/**
 * The inspector's Code section: the block's patterns, each opening to its files (a filter once
 * there are many), Open ▸ into the editor, and what the code says about the block's links. All of
 * it from the code map, file by file: which block owns a file, and which files each file uses.
 * Reading the code is the editor's job; this answers where the code is, and whether the diagram
 * tells the truth about it.
 */
const codeOpen = new Set<string>();
const codeFilter = new Map<string, string>();
/** Lists shown in full (a pattern's files, a block's links in the code); otherwise the first three. */
const codeAll = new Set<string>();
const FEW = 3;
/** "Show all N ▾" / "Show fewer ▴" under a list cut to its first three. */
function moreButton(key: string, total: number, what: string): HTMLButtonElement {
  const all = codeAll.has(key);
  const b = elt('button', 'codeMore', all ? 'Show fewer ▴' : `Show all ${total} ${what} ▾`);
  b.type = 'button';
  b.addEventListener('click', () => { if (all) codeAll.delete(key); else codeAll.add(key); lastDetailSig = null; draw(); });
  return b;
}
/** A file the editor asked to be shown (Show in architecture): its pattern opens, its row is picked out. */
let revealedFile: string | null = null;

const isTestFile = (p: string) => /(^|\/)(tests?|spec|__tests__)\/|(^|\/)test_[^/]*$|[._-](test|spec)\.[a-z]+$/i.test(p);
const isInterfaceFile = (p: string) => /\.(h|hh|hpp|hxx|pyi)$|\.d\.ts$/i.test(p);
const roleOfFile = (p: string) => (isTestFile(p) ? 'test' : isInterfaceFile(p) ? 'interface' : '');

// ---------------------------------------------------------------- behaviour views to code

/**
 * Right-click in a behaviour view offers the code, in a menu: the reviewer chooses to jump to the
 * IDE, it is never done for them. A message offers the function it calls (looked for in the block
 * it goes to first) and that block's code, a step or state the name it carries, a participant its
 * block's main file. The blocks come from the diagrams, matched by id or name.
 */
function dynamicHandlers(f: OpenFile) {
  return {
    onDragStart: onDynamicDragStart,
    onNodeMenu: (id: string, ev: MouseEvent) => showCodeMenu(ev, nodeCode(f, id)),
    onMessageMenu: (i: number, ev: MouseEvent) => showCodeMenu(ev, messageCode(f, i)),
  };
}

interface CodeItem { text: string; hint: string; run: () => void }
let codeMenu: HTMLElement | null = null;
function closeCodeMenu(): void { codeMenu?.remove(); codeMenu = null; }
/** The menu at the pointer; closed by a pick, Escape, or a press anywhere else. */
function showCodeMenu(ev: MouseEvent, items: CodeItem[]): void {
  closeCodeMenu();
  if (!items.length) { toast('Nothing here maps to code in the diagrams'); return; }
  const menu = elt('div', 'ghostMenu codeMenu');
  menu.setAttribute('role', 'menu');
  for (const it of items) {
    const b = elt('button', 'gMenuItem');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.append(elt('span', '', it.text), elt('span', 'gMenuKey', it.hint));
    b.addEventListener('click', () => { closeCodeMenu(); it.run(); });
    menu.append(b);
  }
  menu.addEventListener('keydown', (e) => {
    const all = [...menu.querySelectorAll<HTMLButtonElement>('.gMenuItem')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); all[(at + 1) % all.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); all[(at - 1 + all.length) % all.length]?.focus(); }
  });
  document.body.append(menu);
  codeMenu = menu;
  menu.style.left = `${Math.max(6, Math.min(ev.clientX, window.innerWidth - menu.offsetWidth - 6))}px`;
  menu.style.top = `${Math.max(6, Math.min(ev.clientY, window.innerHeight - menu.offsetHeight - 6))}px`;
  menu.querySelector<HTMLButtonElement>('.gMenuItem')?.focus();
}
document.addEventListener('pointerdown', (e) => { if (codeMenu && !codeMenu.contains(e.target as Node)) closeCodeMenu(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCodeMenu(); });

/** The Code of the block a name stands for: by id, alias or name, in any component diagram. */
function codeNamed(name: string): string[] {
  const key = name.replace(/[^a-z0-9]/gi, '').toLowerCase();
  for (const g of state.files) {
    if (g.dialect !== 'static') continue;
    const e = g.model.elements.find((x) => x.code?.length && [x.id, x.alias ?? '', x.name].some((n) => n.replace(/[^a-z0-9]/gi, '').toLowerCase() === key));
    if (e) return e.code!;
  }
  return [];
}

/** The Code of the block that opens into this view (its `%% detail:`), or that it sits beside. */
function codeOfView(f: OpenFile): string[] {
  const rel = archPath(f.name).rel.replace(/\.md$/i, '');
  for (const g of state.files) {
    const e = g.dialect === 'static' ? g.model.elements.find((x) => x.detail === rel && x.code?.length) : undefined;
    if (e) return e.code!;
  }
  const named = codeNamed(archPath(f.name).label);
  if (named.length || !codeMap) return named;
  // A view no block opens into, beside a diagram (Kiro's system-mode.state next to the overview):
  // the source file of the same name (SystemMode.java), so its states are still found in the code.
  const key = archPath(f.name).label.replace(/\.(state|seq|activity)$/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  return modulesOf(Object.keys(codeMap.files)).filter((p) => fileName(p).replace(/\.[^.]+$/, '').replace(/[^a-z0-9]/gi, '').toLowerCase() === key);
}

/** A block's main source file: its first module, else its first file. */
function mainFileOf(code: string[]): string | undefined {
  if (!code.length || !codeMap) return undefined;
  const mine = filesOf({ code }, Object.keys(codeMap.files)).sort();
  return modulesOf(mine)[0] ?? mine[0];
}

async function openSymbol(symbol: string, patterns: string[], fallback?: string, part = false, phrase?: string, at?: string): Promise<void> {
  try {
    const r = await (await fetch('/api/open-symbol', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, patterns, part, ...(phrase ? { phrase } : {}), ...(at ? { at } : {}) }) })).json() as { ok?: boolean; hint?: string; path?: string; line?: number };
    if (r.ok) { toast(`${symbol} → ${r.path}:${r.line}`); return; }
    // Found, with no editor to open it in (the review in a plain browser): said, and copied.
    if (r.path) { await navigator.clipboard?.writeText(`${r.path}:${r.line}`).catch(() => undefined); toast(`${r.hint ?? `${symbol} is at ${r.path}:${r.line}`} · copied`); return; }
    if (fallback) { await openInEditor(fallback); return; }
    toast(r.hint ?? `${symbol} is not found in the code`);
  } catch { toast('could not reach the project server'); }
}

const fileName = (path: string) => path.split('/').pop() ?? path;
/** "Go to cell_meas_update() in the IDE": the name a label carries, found in the code when picked. */
const symbolItem = (label: string, patterns: string[], fallback?: string, at?: string): CodeItem[] => {
  const symbol = symbolIn(label);
  if (!symbol) return [];
  const call = new RegExp(`\\b${symbol}\\s*\\(`).test(label);
  return [{ text: `Go to ${symbol}${call ? '()' : ''} in the IDE`, hint: 'IDE ↗', run: () => void openSymbol(symbol, patterns, fallback, false, undefined, at) }];
};
/**
 * "Go to this step in the IDE": a step said in words ("IMU calibrated?"), found by its words in the
 * block's code (core/codemap.ts, findPhrase). Before, such a step only opened its file at the top.
 */
const phraseItem = (text: string, what: string, patterns: string[], fallback?: string, at?: string): CodeItem[] =>
  text.trim() && patterns.length ? [{ text: `Go to this ${what} in the IDE`, hint: 'IDE ↗', run: () => void openSymbol(text.trim().slice(0, 40), patterns, fallback, false, text, at) }] : [];

/** "Open CellMeas code in the IDE": a block's main file. */
const fileItem = (who: string, code: string[]): CodeItem[] => {
  const file = mainFileOf(code);
  return file ? [{ text: `Open ${who} code in the IDE`, hint: fileName(file), run: () => void openInEditor(file) }] : [];
};

function messageCode(f: OpenFile, i: number): CodeItem[] {
  const d = parseSequenceView(f.text);
  const m = d.messages[i];
  if (!m) return [];
  const nameOf = (id: string) => d.participants.find((p) => p.id === id)?.name ?? id;
  const to = codeNamed(nameOf(m.to)), from = codeNamed(nameOf(m.from));
  // A call is defined where it goes; a reply ("status and 12 cell mV") is the sender's code.
  const calls = symbolItem(m.label, [...to, ...from, ...codeOfView(f)], mainFileOf(to));
  return calls.length ? [...calls, ...fileItem(nameOf(m.to), to)]
    : [...phraseItem(m.label, 'message', [...to, ...from, ...codeOfView(f)], mainFileOf(to)), ...fileItem(nameOf(m.from), from), ...fileItem(nameOf(m.to), to)];
}

function nodeCode(f: OpenFile, id: string): CodeItem[] {
  if (f.dialect === 'seq') {
    const p = parseSequenceView(f.text).participants.find((x) => x.id === id);
    if (!p) return [];
    const own = codeNamed(p.name);
    if (own.length) return fileItem(p.name, own);
    // A participant no block is named for (the elevator's CarCtrlUnit, the unit the view is
    // about): looked for by its words in the view's own code, else that code's file.
    const view = codeOfView(f);
    return [...phraseItem(p.name, 'participant', view, mainFileOf(view)), ...fileItem('its block’s', view)];
  }
  const node = f.dialect === 'state' ? parseStateView(f.text).states.find((x) => x.id === id)
    : f.dialect === 'activity' ? parseActivityView(f.text).nodes.find((x) => x.id === id) : undefined;
  const name = node?.name;
  // The line the view itself says this is (`%% at:`), when whoever drew it from the code named it.
  const at = node?.at;
  const code = codeOfView(f);
  // A state is found where the code handles it (`case NORMAL ->`, `Mode::Landing =>`), else where it
  // is declared, and by the end of its constant's name when it has none of its own ("Precharge" of
  // BMS_STATE_PRECHARGE). Even a state named as code is (the baggage system's NORMAL) is looked up
  // so: looked up as a plain name, it landed on the enum's line, or on a comment that mentions it.
  if (name && f.dialect === 'state') {
    const word = symbolIn(name) ?? name.trim().replace(/\W+/g, '_');
    return [{ text: `Go to ${name} in the IDE`, hint: 'IDE \u2197', run: () => void openSymbol(word, code, mainFileOf(code), true, undefined, at) }, ...fileItem('its block\u2019s', code)];
  }
  const named = name ? symbolItem(name, code, mainFileOf(code), at) : [];
  return [...named, ...(name && !named.length ? phraseItem(name, 'step', code, mainFileOf(code), at) : []), ...fileItem('its block\u2019s', code)];
}

/** The Shared zone of the Inspector: how the block is used, and the blocks whose code uses it. */
function sharedZone(e: ArchElement, m: Model): HTMLElement {
  const zone = elt('section', 'iZone shared');
  const users = codeMap && e.code?.length ? usersOf(e, m.elements, Object.keys(codeMap.files), codeMap.refs) : null;
  zone.append(sectionHead('Shared', users ? `used by ${users.length} block${users.length === 1 ? '' : 's'} in the code` : 'links not drawn'));
  zone.append(elt('label', 'fieldLabel', 'How it is used'));
  zone.append(elt('div', `sharedHow${e.shared ? '' : ' none'}`, e.shared ?? 'Not said. Ask Kiro to say who reads it, who writes it, and what for.'));
  if (users) {
    zone.append(elt('label', 'fieldLabel', 'Used in the code by'));
    if (!users.length) zone.append(elt('div', 'sharedHow none', 'No other block’s code refers to it.'));
    for (const u of users) {
      const row = elt('button', 'sharedUser');
      row.type = 'button';
      row.title = `Select ${u.name}`;
      row.append(elt('span', 'target', u.name), elt('span', 'sharedFiles', `${u.files} file${u.files === 1 ? '' : 's'}`));
      row.addEventListener('click', () => selectElement(u.id));
      zone.append(row);
    }
  }
  return zone;
}

/** A project file in the editor (or a folder in its Explorer), brought to the front; else its path copied. */
async function openInEditor(path: string): Promise<void> {
  try {
    const r = await (await fetch('/api/open-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) })).json() as { ok?: boolean; hint?: string; path?: string };
    if (r.ok) return;
    await navigator.clipboard?.writeText(r.path ?? path).catch(() => undefined);
    toast(`${r.hint ?? 'could not open it'} · path copied`);
  } catch { toast('could not reach the project server'); }
}

/** What drawing inside a block makes, from its code as the code map knows it (core/inner.ts). */
function innerKindFor(e: ArchElement): InnerKind {
  const built = withBuiltCode([e])[0]!;
  return built.code?.length && codeMap ? innerKindOf(filesOf(built, Object.keys(codeMap.files))) : 'component';
}

function drawCodeOf(root: HTMLElement, e: ArchElement): void {
  const files = Object.keys(codeMap!.files);
  const mine = filesOf(e, files);
  root.append(sectionHead('Code', `${e.code!.length} pattern${e.code!.length === 1 ? '' : 's'} · ${mine.length} file${mine.length === 1 ? '' : 's'}`));

  const pats = elt('div', 'codePats');
  for (const p of e.code!) {
    const test = patternTest(p);
    const hits = files.filter((x) => test.test(x)).sort();
    const key = `${e.id}:${p}`;
    const single = hits.length === 1 && !/[*?]/.test(p) && !p.endsWith('/');
    if (revealedFile && test.test(revealedFile) && !single) codeOpen.add(key);
    const open = codeOpen.has(key) && !single;
    const row = elt('div', `codePat${single && hits[0] === revealedFile ? ' hit' : ''}`);
    const toggle = elt('button', 'codePatHead');
    toggle.type = 'button';
    toggle.append(elt('span', 'codeArrow', single ? '' : open ? '▾' : '▸'), elt('span', 'codePath', p),
      elt('span', 'codeMeta', single ? roleOfFile(hits[0]!) : `${hits.length} file${hits.length === 1 ? '' : 's'}`));
    toggle.title = single ? `Open ${hits[0]} in the editor` : open ? 'Hide its files' : 'Show its files';
    toggle.addEventListener('click', () => {
      if (single) { void openInEditor(hits[0]!); return; }
      if (open) codeOpen.delete(key); else codeOpen.add(key);
      // The detail panel redraws only when its signature changes, and this changes nothing in it.
      lastDetailSig = null;
      draw();
    });
    // A folder pattern shows the folder; a wildcard one, the folder its files share.
    const folder = p.replace(/\\/g, '/').replace(/\/?[^/]*[*?].*$/, '').replace(/\/$/, '') || hits[0]?.split('/').slice(0, -1).join('/') || '';
    const go = elt('button', 'codeGo', single ? 'Open ▸' : 'Reveal ▸');
    go.type = 'button';
    go.title = single ? 'Open it in the editor' : 'Show this folder in the editor’s Explorer';
    if (!single && !folder) go.disabled = true;
    go.addEventListener('click', () => void openInEditor(single ? hits[0]! : folder));
    row.append(toggle, go);
    pats.append(row);
    if (!open) continue;

    const box = elt('div', 'codeFiles');
    const list = elt('div', 'codeFileList');
    const fill = () => {
      const q = (codeFilter.get(key) ?? '').toLowerCase();
      let shown = q ? hits.filter((x) => x.toLowerCase().includes(q)) : hits;
      // The first three, unless asked for all (or filtering); a file the editor asked about is always one of them.
      const cut = !q && !codeAll.has(key) && shown.length > FEW;
      if (cut) shown = [...new Set([...(revealedFile && shown.includes(revealedFile) ? [revealedFile] : []), ...shown])].slice(0, FEW);
      list.replaceChildren(...shown.slice(0, 200).map((x) => {
        const r = elt('div', `codeFileRow${x === revealedFile ? ' hit' : ''}`);
        const name = elt('button', 'codeFileName', folder && x.startsWith(`${folder}/`) ? x.slice(folder.length + 1) : x);
        name.type = 'button';
        name.title = `Open ${x} in the editor`;
        name.addEventListener('click', () => void openInEditor(x));
        r.append(name, elt('span', 'codeMeta', roleOfFile(x)));
        return r;
      }), ...(shown.length > 200 ? [elt('div', 'codeMeta', `+ ${shown.length - 200} more: narrow the filter`)] : []),
      ...(!shown.length ? [elt('div', 'codeMeta', 'No file matches.')] : []),
      ...(!q && hits.length > FEW ? [moreButton(key, hits.length, 'files')] : []));
    };
    if (hits.length > 20 && codeAll.has(key)) {
      const input = elt('input', 'codeFilter');
      input.type = 'search';
      input.placeholder = `Filter ${hits.length} files`;
      input.value = codeFilter.get(key) ?? '';
      input.addEventListener('input', () => { codeFilter.set(key, input.value); fill(); });
      box.append(input);
    }
    fill();
    box.append(list);
    pats.append(box);
  }
  root.append(pats);
}

/** A section of the inspector: its name, and a few words on what is in it. */
function sectionHead(title: string, meta = ''): HTMLElement {
  const h = elt('div', 'iSec');
  h.append(elt('span', 'iSecTitle', title));
  if (meta) h.append(elt('span', 'iSecMeta', meta));
  return h;
}

/**
 * Show in architecture, from the editor: the diagram that owns the file opens, its block is
 * picked out, and the file's row in the Code section is marked. Of several blocks naming the file,
 * the narrowest pattern's, and of two as narrow, the deeper diagram's.
 */
function revealFile(path: string): void {
  let best: { file: OpenFile; id: string; len: number; depth: number } | null = null;
  for (const f of state.files) {
    if (f.dialect !== 'static') continue;
    const depth = archPath(f.name).rel.split('/').length;
    for (const x of innerOf(f).elements) for (const p of x.code ?? []) {
      if (!patternTest(p).test(path)) continue;
      if (!best || p.length > best.len || (p.length === best.len && depth > best.depth)) best = { file: f, id: x.id, len: p.length, depth };
    }
  }
  if (!best) { toast(`${path} is in no block yet`); return; }
  revealedFile = path;
  lastDetailSig = null;
  if (state.activeName !== best.file.name) openFile(best.file.name);
  selectElement(best.id);
  const name = innerOf(best.file).elements.find((x) => x.id === best!.id)?.name ?? best.id;
  toast(`${path} → ${name}`);
}

/**
 * The code map read again, one reading at a time: asked while one is under way, one more follows it,
 * shared by everyone who asked meanwhile, so each gets a reading begun after it asked. Approve read it
 * three times over, each half a second of the server's time, while the review waited.
 */
let codeMapRun: Promise<void> | null = null;
let codeMapNext: Promise<void> | null = null;
function refreshCodeMap(): Promise<void> {
  if (!codeMapRun) {
    codeMapRun = loadCodeMap().finally(() => { codeMapRun = null; });
    return codeMapRun;
  }
  codeMapNext ??= codeMapRun.then(() => { codeMapNext = null; return refreshCodeMap(); });
  return codeMapNext;
}

async function loadCodeMap(): Promise<void> {
  try {
    const res = await fetch('/api/codemap');
    if (!res.headers.get('content-type')?.includes('application/json')) return;
    const r = await res.json() as { ok: boolean; files: Record<string, string>; all?: string[]; mtimes?: Record<string, number>; baselines: Record<string, Snapshot>; refs?: Record<string, string[]>; outside?: OutsideEdit[]; traced?: Record<string, string[]>; building?: string[]; unchanged?: Record<string, { at: string; reason: string }>; asked?: Record<string, string>; head?: string; history?: Record<string, Version[]> };
    if (r.ok) {
      if (r.history) projectHistory = r.history;
      // Read again (a reload, a commit, an approval): git is asked again for the commits behind drift,
      // the answers in hand shown meanwhile.
      commitsAsked.clear();
      for (const k of commitsDone.keys()) commitsStale.add(k);
      codeMap = { files: r.files, all: r.all ?? Object.keys(r.files), mtimes: r.mtimes ?? {}, baselines: r.baselines, refs: r.refs ?? {}, outside: r.outside ?? [], traced: r.traced ?? {}, building: r.building ?? [], unchanged: r.unchanged ?? {}, asked: r.asked ?? {}, ...(r.head ? { head: r.head } : {}) };
      void acceptKiroAnswers();
      if (moveToDrift()) return; // draws
      draw();
    }
  } catch { /* no server: no map */ }
}

/**
 * The diagram the page opened on by itself, with no proposal to show, until the code map first
 * arrives: then every diagram whose code changed since approved gets a tab, marked (drawTabs), and
 * the page goes to the first of them unless the one it is on has drift itself. Once only, and the
 * page never moves once the reviewer has. Only the first was opened, and the Review diagram's two
 * out-of-date blocks waited unseen until someone opened it by hand.
 */
let openedBySelf: string | null = null;

function moveToDrift(): boolean {
  const was = openedBySelf;
  openedBySelf = null;
  if (!was) return false;
  const depth = (f: OpenFile) => archPath(f.name).rel.split('/').length;
  const drifting = state.files.filter((f) => f.dialect === 'static' && codeChangedSince(f)).sort((a, b) => depth(a) - depth(b));
  if (!drifting.length) return false;
  for (const f of drifting) if (!state.openTabs.includes(f.name)) state.openTabs.push(f.name);
  const here = active();
  if (here?.name === was && !codeChangedSince(here)) { openFile(drifting[0]!.name); return true; }
  lastTabsSig = null;
  draw();
  return true;
}

/** A diagram's blocks still getting their code, so not drifting (drawCodeMap says why). */
function stillBuilding(own: ArchElement[], snap: Snapshot): Set<string> {
  const snapFiles = Object.keys(snap.files);
  const beingBuilt = new Set(codeMap?.building ?? []);
  const awaitingBuild = (e: ArchElement) => beingBuilt.has(e.id) || (snap.blocks?.[e.id] !== undefined && snap.blocks[e.id] !== hashElement(e)) || !filesOf(e, snapFiles).length;
  return new Set(own.filter(awaitingBuild).map((e) => e.id));
}

/** A block's subsystem diagram, when it opens into one that has a baseline of its own (not a behaviour view). */
function subsystemOf(e: ArchElement | undefined): string | null {
  const d = e?.detail;
  return d && !/\.(state|seq|activity)$/i.test(d) && codeMap?.baselines[d] ? d : null;
}

/**
 * Whether the code inside a subsystem still drifts: its own diagram's drift, and so on down. A block
 * that opens into one is warned on the level above while it does, as the way down to where the code
 * changed; the warning goes when that diagram is settled there (approved, or accepted as it is).
 */
function driftsInside(path: string, seen = new Set<string>()): boolean {
  if (seen.has(path)) return false;
  seen.add(path);
  const f = state.files.find((x) => isDiagram(x) && !x.platform && targetOf(x) === path);
  return f ? codeChangedSince(f, seen) : true;
}

/** When Kiro's proposal waiting for this diagram was written, ms; 0 when none waits. */
function proposalAt(f: OpenFile): number {
  if (!f.proposedBy || !(f.editable && pendingCount(f.model) > 0)) return 0;
  const v = [...versionsOf(f)].reverse().find((x) => !x.approved);
  return v ? Date.parse(v.at) : 0;
}
/**
 * Whether the proposal waiting for this diagram answers a change to these files: none of them written
 * after it. It answered every change while it waited, so code changed after Kiro wrote it (the review's
 * own fixes, while Kiro's update of Review waited) showed no drift at all.
 */
function beforeProposal(f: OpenFile, files: readonly string[]): boolean {
  const at = proposalAt(f);
  return at > 0 && files.every((p) => (codeMap?.mtimes?.[p] ?? 0) <= at + 2000);
}

/**
 * For the end-to-end tests only (DoppelEval tools/agree.mjs), with ?check in the address: what the
 * review page itself decides about drift, so a test can hold Compare to it. Reads, never changes.
 */
if (/[?&]check(&|=|$)/.test(location.search)) {
  (window as unknown as { doppelCheck: () => unknown }).doppelCheck = () => {
    const diagrams = state.files.filter((x) => isDiagram(x) && !x.platform && x.dialect === 'static');
    const blocks: Record<string, string[]> = {};
    for (const f of diagrams) {
      const target = targetOf(f);
      const snap = codeMap?.baselines[target];
      if (!codeMap || !snap) continue;
      const own = ownMapped(f);
      const building = stillBuilding(own, snap);
      const kiroSaid = !!kiroAnswerFor(target);
      const names: string[] = [];
      for (const [id, c] of changesSince(own, snap, codeMap.files)) {
        const files = [...c.changed, ...c.added, ...c.removed];
        if (building.has(id) || !files.length || kiroSaid || beforeProposal(f, files)) continue;
        const e = own.find((x) => x.id === id);
        if (e && !subsystemOf(e)) names.push(e.name);
      }
      if (names.length) blocks[target] = names.sort();
    }
    const all = withBuiltCode(state.files.filter((x) => x.dialect === 'static').flatMap((x) => innerOf(x).elements));
    return {
      drifting: diagrams.filter((f) => codeChangedSince(f)).map((f) => targetOf(f)).sort(),
      // New code no block covers, as the top level's card lists it.
      fresh: codeMap ? [...new Set(diagrams.filter((f) => levelOfTarget(targetOf(f)) === 1 && codeMap!.baselines[targetOf(f)])
        // As codeChangedSince counts it: not what Kiro's update waiting there answers.
        .flatMap((f) => (kiroAnswerFor(targetOf(f)) || stillBuilding(ownMapped(f), codeMap!.baselines[targetOf(f)]!).size ? [] : newOutside(all, codeMap!.baselines[targetOf(f)]!, codeMap!.files).filter((p) => !beforeProposal(f, [p])))))].sort() : [],
      blocks,
      outside: codeMap ? coverageOf(all, Object.keys(codeMap.files), codeMap.all).outsideFiles : [],
      tabs: [...document.querySelectorAll<HTMLElement>('#tabbar .tab')].map((t) => {
        const f = state.files.find((x) => x.name === t.dataset.file);
        return { diagram: f ? targetOf(f) : t.dataset.file ?? '', drift: !!t.querySelector('.tabDrift') };
      }),
      tree: [...document.querySelectorAll<HTMLElement>('button.treeItem')].map((t) => ({ path: t.title, drift: !!t.querySelector('.tabDrift') })),
      pending: state.files.filter((x) => isDiagram(x) && pendingCount(x.model) > 0).map((x) => targetOf(x)),
      files: state.files.filter((x) => isDiagram(x)).map((x) => ({ name: x.name, draft: x.draft ?? null, isNew: !!x.isNew, editable: x.editable, edited: !!x.edited })),
      // What the drift is decided from, per diagram: to tell a rule that holds drift back from no drift.
      inputs: Object.fromEntries(diagrams.filter((f) => codeMap?.baselines[targetOf(f)]).map((f) => {
        const snap = codeMap!.baselines[targetOf(f)]!;
        const own = ownMapped(f);
        return [targetOf(f), { building: [...stillBuilding(own, snap)], kiroSaid: !!kiroAnswerFor(targetOf(f)), proposalAt: proposalAt(f),
          changes: Object.fromEntries([...changesSince(own, snap, codeMap!.files)].map(([id, c]) => [id, [...c.changed, ...c.added.map((x) => `+${x}`), ...c.removed.map((x) => `-${x}`)]])) }];
      })),
    };
  };
}

/** Whether a block of this diagram has code changed since it was approved, as its drift card counts it. */
function codeChangedSince(f: OpenFile, seen = new Set<string>()): boolean {
  if (!codeMap || f.dialect !== 'static') return false;
  const target = archPath(f.name).rel.replace(/.md$/i, '');
  const snap = codeMap.baselines[target];
  const own = ownMapped(f);
  if (!snap) return false;
  const building = stillBuilding(own, snap);
  // Drift nobody has answered yet: not what Kiro's update waiting here answers, nor what Kiro said
  // still matches (drawCodeMap marks neither). Counted so, a block on the level above was warned
  // to look inside, and inside there was nothing to decide but the same Approve as everything else.
  const kiroSaid = !!kiroAnswerFor(target);
  for (const [id, c] of changesSince(own, snap, codeMap.files)) {
    if (building.has(id) || !(c.changed.length || c.added.length || c.removed.length)) continue;
    const answered = kiroSaid || beforeProposal(f, [...c.changed, ...c.added, ...c.removed]);
    // A block with a subsystem of its own drifts while that subsystem does (driftsInside), and for
    // a file none of the subsystem's blocks covers, which only this level reports (drawCodeMap).
    const d = subsystemOf(own.find((e) => e.id === id));
    if (d) {
      const sub = state.files.find((x) => isDiagram(x) && !x.platform && targetOf(x) === d);
      const parts = sub ? ownMapped(sub) : [];
      const uncovered = [...c.changed, ...c.added, ...c.removed].some((file) => !parts.some((p) => filesOf(p, [file]).length > 0));
      if ((uncovered && !answered) || driftsInside(d, seen)) return true;
      continue;
    }
    if (!answered) return true;
  }
  // A block with no code of its own whose subsystem drifts (drawCodeMap: "changed inside its parts").
  for (const e of innerOf(f).elements) {
    if (e.code?.length) continue;
    const d = subsystemOf(e);
    if (d && driftsInside(d, seen)) return true;
  }
  // New code no block covers, which the top level's card reports (drawCodeMap): the design does not
  // say it is there. Plain Kiro added a reservation module wired to nothing yet; the card offered to
  // ask Kiro about it, and no tab or file in the tree said there was anything to look at.
  if (levelOfTarget(target) === 1 && !building.size && !kiroSaid) {
    const all = withBuiltCode(state.files.filter((x) => x.dialect === 'static').flatMap((x) => innerOf(x).elements));
    if (newOutside(all, snap, codeMap.files).some((p) => !beforeProposal(f, [p]))) return true;
  }
  return false;
}

const ownMapped =(f: OpenFile) => withBuiltCode(innerOf(f).elements).filter((e) => e.code?.length);

/** Whether the files outside any block were open when the card was last drawn: kept across redraws. */
let coverageOpen = false;

/**
 * The code files no block names, each by path, to be placed: Leave out (it is part of no block: a
 * test helper, a script) writes it to .doppelignore; Ask Kiro to place them sends one request for
 * all, Kiro adding each to the Code of its block as a proposal, or leaving it out. When Kiro was
 * asked and its update came back with files still outside, the same card says so and asks again
 * for those only, as the drift card does. It said "test/ · 2 files", with nothing to do about them.
 */
function outsideCard(files: readonly string[]): HTMLElement {
  const card = elt('div', 'codeOutside');
  const list = elt('div', 'codeOutsideList');
  const leaveOut = async (paths: readonly string[]) => {
    try {
      const res = await fetch('/api/codemap/ignore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths }) });
      const r = await res.json() as { ok: boolean; error?: string };
      if (!r.ok) { toast(r.error ?? 'could not leave it out'); return; }
      toast(`left out in .doppelignore: ${paths.length === 1 ? paths[0] : `${paths.length} files`}`);
      await refreshCodeMap();
    } catch { toast('could not reach the project server'); }
  };
  for (const f of files.slice(0, 20)) {
    const row = elt('div', 'codeOutsideRow');
    const cut = f.lastIndexOf('/');
    const path = elt('span', 'codeFilePath');
    path.append(elt('span', 'dir', cut >= 0 ? f.slice(0, cut + 1) : ''), elt('span', 'base', f.slice(cut + 1)));
    path.title = f;
    const out = elt('button', 'small ghost', 'Leave out');
    out.type = 'button';
    out.title = 'Part of no block (a helper, a script, generated code): the code map leaves it out, written to .doppelignore';
    out.addEventListener('click', () => void leaveOut([f]));
    row.append(path, out);
    list.append(row);
  }
  if (files.length > 20) list.append(elt('div', 'cmpMuted', `and ${files.length - 20} more`));
  card.append(list);
  // Kiro: asked once, its update back with files still outside (a version since, of any diagram), or still working on it.
  const asked = codeMap?.asked?.['(coverage)'];
  const back = asked ? updatedSinceAsked('(coverage)') : null;
  const n = files.length;
  const ask = elt('button', 'small codeAsk', back ? `Retry for ${n} file${n === 1 ? '' : 's'}` : asked ? 'Ask Kiro again' : `Ask Kiro to place ${n === 1 ? 'it' : 'them'}`);
  ask.type = 'button';
  ask.title = 'Kiro reads each file and adds it to the Code of the block it belongs to, as a proposal to review, or leaves it out when it belongs to none';
  ask.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/ask-place', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files, retry: !!back, cli: chosenCli ?? undefined }) });
      const data = await res.json() as { ok?: boolean; where?: string; hint?: string; request?: string };
      if (!data.ok) { toast(data.hint ?? 'could not ask Kiro'); return; }
      awaitReceipt(data.request ?? '', data.where ?? 'Kiro', 'Its answer comes back here as a proposal to review.');
    } catch { toast('could not reach the project server'); }
  });
  if (asked) {
    card.classList.add(back ? 'retry' : 'asked');
    card.append(elt('div', 'codeOutsideSaid', back
      ? `Kiro was asked ${askedWhen(asked)}; its update left ${n === 1 ? 'this file' : `these ${n} files`} in no block.`
      : `Kiro was asked ${askedWhen(asked)}; its answer comes back as a proposal to review.`));
  }
  const acts = elt('div', 'codeActs');
  const all = elt('button', 'small ghost', n === 1 ? 'Leave it out' : `Leave all ${n} out`);
  all.type = 'button';
  all.title = 'None of them is part of a block: the code map leaves them out, written to .doppelignore';
  all.addEventListener('click', () => void leaveOut(files));
  acts.append(ask, all);
  // Where the request goes, as on the drift and map cards.
  const dest = destinationRow({ compact: true });
  dest.classList.add('codeDest');
  card.append(dest, acts);
  return card;
}

/**
 * What Kiro answered for a diagram it was asked to bring up to date and left as it is: its own
 * words (confirm_unchanged), or, failing those, an update since the request that changed other
 * diagrams and not this one. Null while nothing says so.
 */
function kiroAnswerFor(target: string): { said: boolean; reason: string } | null {
  const said = codeMap?.unchanged?.[target];
  if (said) return { said: true, reason: said.reason };
  const asked = codeMap?.asked?.[target];
  if (!asked) return null;
  const since = (t: string) => (projectHistory[t] ?? []).some((v) => v.at > asked);
  // An update to a diagram asked about in the same request (askedTogether): Kiro integration, asked
  // about the day before, read as "Kiro's update left it" after every later run.
  const others = askedTogether(target).some((t) => since(t));
  return others && !since(target) ? { said: false, reason: '' } : null;
}

/**
 * Kiro's "no update needed", taken without the reviewer: a diagram Kiro was asked to bring up to date
 * and left as it is, its code still differing, is accepted as Kiro's (Compare says so, with its reason).
 * In its own words (confirm_unchanged) at once; left without a word (its update changed other diagrams)
 * only when a turn this page watched is over (`turnFrom`: when it began) and the diagram was asked about in
 * it: a request from the day before, still on record, had a diagram taken seconds after the page opened. Each had a flashing "!"
 * and an Accept to press, one by one, for what Kiro had already settled.
 */
const autoAccepting = new Set<string>();
async function acceptKiroAnswers(turnFrom: number | null = null): Promise<void> {
  for (const f of state.files) {
    if (!awaitsDecision(f) || autoAccepting.has(f.name)) continue;
    const answer = kiroAnswerFor(targetOf(f));
    if (!answer) continue;
    const asked = Date.parse(codeMap?.asked?.[targetOf(f)] ?? '');
    if (!answer.said && (turnFrom === null || !(asked >= turnFrom - 120_000))) continue;
    autoAccepting.add(f.name);
    try {
      if (await acceptStillMatches(f, { reason: answer.reason })) toast(`${f.label}: Kiro found no update needed, accepted`);
    } finally { autoAccepting.delete(f.name); }
  }
}

/**
 * The other diagrams one request asked about with this one: each is noted as asked (.doppel/asked.json)
 * within milliseconds of the others when the request goes. Kiro's own words for what it was asked,
 * kept with its versions, are no guide: it summed one request up as "bring the diagrams up to date".
 */
function askedTogether(target: string): string[] {
  const all = codeMap?.asked ?? {};
  const at = Date.parse(all[target] ?? '');
  if (!at) return [];
  return Object.keys(all).filter((t) => t !== target && !t.startsWith('(') && Math.abs(Date.parse(all[t]!) - at) < 5000);
}

async function clearKiroAnswer(target: string): Promise<void> {
  try { await fetch('/api/unchanged/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ diagram: target }) }); } catch { /* shown again until settled */ }
}

/** Kiro's "still matches" accepted: the code as it is now is what this diagram is compared with. */
async function acceptStillMatches(f: OpenFile, kiro: { reason: string } | null = null): Promise<boolean> {
  const target = archPath(f.name).rel.replace(/\.md$/i, '');
  if (!(await snapshotDiagram(f, false, true, kiro))) return false;
  await clearKiroAnswer(target);
  if (codeMap?.asked) delete codeMap.asked[target];
  await refreshCodeMap();
  return true;
}

/**
 * When Kiro was asked to bring this diagram up to date, if something came back since (a version of
 * any diagram, its update approved or put aside): drift still here is what that update left. Null otherwise.
 */
function updatedSinceAsked(target: string): string | null {
  const asked = codeMap?.asked?.[target];
  if (!asked) return null;
  // Its own update, or one to a diagram asked about in the same request (kiroAnswerFor): any later
  // version of any diagram used to count.
  return [target, ...askedTogether(target)].some((t) => (projectHistory[t] ?? []).some((v) => v.at > asked)) ? asked : null;
}

const askedWhen = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

type DriftBlock = { id: string; name: string; summary: string; files: string[] };
type DriftPart = { diagram: string; blocks: Array<{ name: string; files: string[] }> };

/**
 * What still differs inside a subsystem diagram and the ones below it, block by block: what a retry
 * from the block that opens into it names, so one request settles the warning all the way down.
 * Files no block in there covers stay with the block that opens into it, as on its card.
 */
function partsDrift(d: string, seen = new Set<string>()): DriftPart[] {
  if (!codeMap || seen.has(d)) return [];
  seen.add(d);
  const sub = state.files.find((x) => isDiagram(x) && !x.platform && targetOf(x) === d);
  const snap = codeMap.baselines[d];
  if (!sub || !snap) return [];
  const own = ownMapped(sub);
  const building = stillBuilding(own, snap);
  const kiroSaid = !!kiroAnswerFor(d);
  const blocks: DriftPart['blocks'] = [];
  const deeper: DriftPart[] = [];
  for (const [id, c] of changesSince(own, snap, codeMap.files)) {
    let files = [...c.changed, ...c.added, ...c.removed];
    if (building.has(id) || !files.length) continue;
    const e = own.find((x) => x.id === id)!;
    const dd = subsystemOf(e);
    if (dd) {
      const inner = state.files.find((x) => isDiagram(x) && !x.platform && targetOf(x) === dd);
      const parts = inner ? ownMapped(inner) : [];
      files = files.filter((file) => !parts.some((p) => filesOf(p, [file]).length > 0));
      deeper.push(...partsDrift(dd, seen));
    }
    if (files.length && !kiroSaid && !beforeProposal(sub, files)) blocks.push({ name: e.name, files });
  }
  return [...(blocks.length ? [{ diagram: d, blocks }] : []), ...deeper];
}

/**
 * A button whose action is running: it sweeps and shows a turning ring (style.css `button.busy`), and
 * cannot be pressed again. Approving, or typing a request into a Kiro CLI (started first when none
 * runs), can take many seconds, and the reviewer could not tell a slow one from one that did nothing.
 */
function setBusy(b: HTMLElement | null, on: boolean): void {
  if (!b || b.classList.contains('busy') === on) return;
  if (!on && b.classList.contains('kiroBusy') && kiroWork) return;
  b.classList.toggle('busy', on);
  b.setAttribute('aria-busy', String(on));
  if (on) {
    const spin = document.createElement('span');
    spin.className = 'busySpin';
    spin.setAttribute('aria-hidden', 'true');
    b.prepend(spin);
  } else b.querySelector(':scope > .busySpin')?.remove();
  // Not disabled: a disabled button greys out and reads as one that cannot run, not as one running.
  // style.css lets no click through to a busy one.
  b.setAttribute('aria-disabled', String(on));
}
async function busyWhile<T>(buttons: Array<HTMLElement | null>, run: () => Promise<T>): Promise<T> {
  for (const b of buttons) setBusy(b, true);
  try { return await run(); } finally { for (const b of buttons) setBusy(b, false); }
}
/** The button pressed, when a request starts from it: buttons take the focus when clicked. */
const pressedButton = (): HTMLButtonElement | null => (document.activeElement instanceof HTMLButtonElement ? document.activeElement : null);

/**
 * Kiro at work on a request sent from a button here (awaitReceipt): that button keeps turning until
 * Kiro's turn ends (the CLI says it stopped), the reviewer closes the banner, a CLI that cannot say it
 * took the request has its answer back or its wait ends, or half an hour passes. It turned only while
 * the request was being typed, and a reviewer could not tell Kiro working from Kiro done.
 * Matched by the button's label (or data-kiro), so a card drawn again turns its button again.
 */
let lastPress: { b: HTMLElement; at: number } | null = null;
document.addEventListener('click', (ev) => {
  const b = (ev.target as Element | null)?.closest?.('button');
  if (b) lastPress = { b: b as HTMLElement, at: Date.now() };
}, true);
let kiroWork: { key: string; timer: number; confirmed: boolean; pid: number | null; from: number } | null = null;
const kiroKey = (b: HTMLElement) => b.dataset.kiro ?? (b.textContent ?? '').trim();
function paintKiroWork(root: ParentNode = document): void {
  for (const b of root.querySelectorAll<HTMLElement>('button')) {
    const on = !!kiroWork && kiroKey(b) === kiroWork.key;
    if (!on && !b.classList.contains('kiroBusy')) continue;
    b.classList.toggle('kiroBusy', on);
    setBusy(b, on);
  }
}
function kiroWorkStarted(): void {
  const pressed = lastPress && Date.now() - lastPress.at < 120_000 ? lastPress.b : null;
  if (!pressed) return;
  if (kiroWork) clearTimeout(kiroWork.timer);
  kiroWork = { key: kiroKey(pressed), timer: window.setTimeout(() => kiroWorkEnded(), 30 * 60_000), confirmed: false, pid: chosenCli, from: lastPress!.at };
  // After the press's own handler has let go of the button (busyWhile, askKiroUpdate).
  window.setTimeout(() => paintKiroWork());
}
/**
 * The Kiro CLI that took the request, looked for every 10 seconds while its button turns: closed before
 * it said its turn ended (the window shut, the process gone), the button stops and the banner says so.
 * It turned on with "No Kiro CLI running" in the row beneath it, and nothing was left to wait for.
 */
window.setInterval(async () => {
  const work = kiroWork;
  if (!work) return;
  clisSeen = null;
  try {
    const { list, bridge } = await projectClis();
    if (!bridge || kiroWork !== work) return; // no way to see CLIs here (Kiro's chat): the other ends hold
    const gone = !list.length || (work.pid !== null && !list.some((c) => c.pid === work.pid));
    if (!gone) return;
    kiroWorkEnded();
    showRun('The Kiro CLI that took the request is no longer running: start one and ask again, or look at what it wrote before it closed.', false);
  } catch { /* looked for again in 10 seconds */ }
}, 10_000);
function kiroWorkEnded(): void {
  if (!kiroWork) return;
  clearTimeout(kiroWork.timer);
  const from = kiroWork.from;
  kiroWork = null;
  paintKiroWork();
  // Its turn is over: a diagram asked about in it and left without a word is its answer now (acceptKiroAnswers).
  void acceptKiroAnswers(from);
}
// Cards are drawn again while Kiro works: their button turns again.
new MutationObserver((records) => {
  if (!kiroWork) return;
  for (const r of records) for (const n of r.addedNodes) if (n instanceof HTMLElement) paintKiroWork(n.parentElement ?? n);
}).observe(document.body, { childList: true, subtree: true });

/** A drift request to Kiro through the chosen Kiro CLI; its update comes back as a proposal to review. */
async function askKiroUpdate(body: { diagram: string; blocks: DriftBlock[]; outside?: string[]; uses?: string[]; parts?: DriftPart[]; retry?: boolean; place?: string[] }): Promise<void> {
  const pressed = pressedButton();
  setBusy(pressed, true);
  try {
    const res = await fetch('/api/ask-update', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, cli: chosenCli ?? undefined }) });
    const data = await res.json() as { ok?: boolean; where?: string; hint?: string; request?: string };
    if (!data.ok) { toast(data.hint ?? 'could not ask Kiro'); return; }
    awaitReceipt(data.request ?? '', data.where ?? 'Kiro', 'Its update comes back here as a proposal to review.');
  } catch { toast('could not reach the project server'); } finally { setBusy(pressed, false); }
}

/** Compare →: the diagram's code beside its design, block by block, files, functions, diffs and commits. */
function compareButton(target: string): HTMLButtonElement {
  const b = elt('button', 'small ghost codeCompare', 'Compare →');
  b.type = 'button';
  b.title = 'Every changed block beside the design: its files, the functions they changed, the diffs and the commits';
  b.addEventListener('click', () => openCompareCode(target));
  return b;
}

/** The button that asks Kiro again for only the blocks its last update left differing from their code. */
function retryButton(count: number, send: () => Promise<void>): HTMLButtonElement {
  const b = elt('button', 'small codeAsk codeRetry', count ? `Retry for ${count} block${count === 1 ? '' : 's'}` : 'Retry for the new code');
  b.title = 'Kiro’s update left these blocks differing from their code: send the request again, for them only';
  b.addEventListener('click', async () => { b.disabled = true; await send(); b.disabled = false; });
  return b;
}

async function snapshotDiagram(f: OpenFile, keepChanged = false, confirm = false, kiro: { reason: string } | null = null): Promise<boolean> {
  const own = ownMapped(f);
  if (!own.length) return false;
  try {
    const res = await fetch('/api/codemap/baseline', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diagram: archPath(f.name).rel.replace(/\.md$/i, ''), patterns: own.flatMap((e) => e.code!),
        blocks: Object.fromEntries(own.map((e) => [e.id, hashElement(e)])), keepChanged, confirm, ...(kiro ? { kiro } : {}),
        codeOf: Object.fromEntries(own.map((e) => [e.id, e.code!])) }) });
    const ok = (await res.json() as { ok: boolean }).ok;
    await refreshCodeMap();
    return ok;
  } catch { return false; }
}

/**
 * The approved diagram changed outside Doppelgeist (docs/version-rules.html): its file no longer says the
 * version in effect. Said here in a line (what changed, whose commit); it is reviewed and decided in
 * Compare, where it stands as the next version, not approved yet, like any proposal.
 */
function drawOutsideEdit(note: HTMLElement, f: OpenFile): void {
  if (f === versionView?.file) return;
  const e = codeMap?.outside?.find((x) => x.target === archPath(f.name).rel);
  if (!e) return;
  const card = elt('div', 'codeSince changed outsideEdit');
  const head = elt('div', 'codeSinceHead');
  head.append(elt('i', 'codeSinceDot'), elt('b', '', say('Design changed outside Doppelgeist', SPOOKY.outsideHead)));
  card.append(head, elt('div', 'codeSinceWhen', outsideSummary(e)));
  const review = elt('button', 'small codeAsk', 'Review in Compare →');
  review.type = 'button';
  review.title = 'The edit beside the approved version: its requirements, blocks and commits; approve it or put the version back there';
  review.addEventListener('click', () => openCompareOnOutside(e));
  const acts = elt('div', 'codeActs');
  acts.append(review);
  card.append(acts);
  note.append(card);
}

/** "R11 reworded · 2 blocks changed · 7e50065 Mai": what an outside edit changed and whose commit. */
function outsideSummary(e: OutsideEdit): string {
  let what: string[] = [];
  try {
    const c = compareDesign(new Map([[e.title, parse(e.was)]]), new Map([[e.title, parse(e.now)]]));
    const reqs = c.requirements.filter((x) => x.kind !== 'same');
    const ch = c.diagrams[0]?.change;
    const blocks = (ch?.added.length ?? 0) + (ch?.changed.length ?? 0) + (ch?.removed.length ?? 0);
    what = [reqs.length === 1 ? `${reqs[0]!.id} ${reqs[0]!.kind}` : reqs.length ? `${reqs.length} requirements changed` : '',
      blocks ? `${blocks} block${blocks === 1 ? '' : 's'} changed` : ''].filter(Boolean);
  } catch { /* said without the details */ }
  const who = e.commits.length ? e.commits.slice(0, 2).map((c) => `${c.hash.slice(0, 7)} ${c.author}`).join(', ') : e.uncommitted ? 'not committed yet' : '';
  return [...(what.length ? what : ['its wording changed']), who].filter(Boolean).join(' · ');
}

/**
 * Each approved diagram changed outside Doppelgeist, as Compare reads it: after its versions, a version not
 * approved yet, at its newest commit's time (the same moment each time Compare draws).
 */
const outsideWhen = new Map<string, string>();
function historyForCompare(): Record<string, Recorded[]> {
  // A behaviour view's versions (dev/history.mjs, recordView) are stepped through in its own tab, not compared here.
  const out: Record<string, Recorded[]> = Object.fromEntries(Object.entries(projectHistory).filter(([t]) => !isViewTitle(t)));
  for (const e of codeMap?.outside ?? []) {
    const vs = out[e.title];
    if (!vs?.length) continue;
    const key = `${e.title}|${e.at}|${e.now.length}`;
    if (!outsideWhen.has(key)) {
      // When it was committed, after the last approval: not after every record. Put after Kiro's update
      // written since (project 22: the links to two behaviour views, committed, then Kiro's update), the
      // edit stood as the proposal in its place, with its older code.
      const approvedRecs = vs.filter((v) => v.approved);
      const last = Date.parse((approvedRecs.length ? approvedRecs[approvedRecs.length - 1]! : vs[vs.length - 1]!).at);
      outsideWhen.set(key, new Date(Math.max(Date.parse(e.commits[0]?.date ?? '') || Date.now(), last + 1000)).toISOString());
    }
    const who = e.commits.map((c) => `${c.hash.slice(0, 7)} ${c.author}`).join(', ');
    out[e.title] = [...vs, { at: outsideWhen.get(key)!, text: e.now, outsideEdit: true, outside: true,
      why: `Changed outside Doppelgeist${who ? ` (${who})` : e.uncommitted ? ' (not committed yet)' : ''}, not approved yet.`,
      ...(e.commits[0] ? { head: e.commits[0].hash } : {}) }].sort((a, b) => a.at.localeCompare(b.at));
  }
  // A diagram being drawn in Ghost mode (drafts/), as it is on screen: compared before it is published.
  // Only in the history once approved, the Layout engine's inner diagram, drawn there, was nowhere in
  // Compare, nor in Now. Each comes after its diagram's versions, against the code as it is.
  for (const f of state.files) {
    if (!f.draft || f.platform || f.dialect !== 'static' || !f.model.elements.length) continue;
    const title = targetOf(f).replace(/\.md$/i, '');
    const vs = out[title] ?? [];
    // A working copy that changed nothing yet is no version of its own.
    // Nor one that only links blocks to what was drawn inside them (core/changes.ts, opened).
    const unlinked = (x: Model) => print({ ...x, elements: x.elements.map(({ detail: _opens, ...e }) => e) });
    if (vs.length && unlinked(parse(vs[vs.length - 1]!.text)) === unlinked(f.model)) continue;
    const last = vs.length ? Date.parse(vs[vs.length - 1]!.at) : 0;
    const at = new Date(Math.max(f.draftAt ?? Date.now(), last + 1000)).toISOString();
    out[title] = [...vs, { at, text: print(f.model), ghost: true, why: 'Drawn in Ghost mode, not published or approved yet.', ...(codeMap?.head ? { head: codeMap.head } : {}) }];
  }
  return out;
}
const outsideOf = (at: string): OutsideEdit | undefined => {
  const m = moments(cmpHistory()).find((x) => x.at === at);
  const v = m ? versionsAt(m).find((x) => x.outsideEdit) : undefined;
  return v ? codeMap?.outside?.find((e) => (cmpHistory()[e.title] ?? []).some((x) => x.at === v.at && x.outsideEdit)) : undefined;
};

/** Compare opened on an outside edit: from the version it changed to the edit, ready to decide. */
function openCompareOnOutside(e: OutsideEdit): void {
  openCompare();
  const ms = moments(cmpHistory());
  const from = ms.find((m) => versionsAt(m).some((v) => v.at === e.at));
  const to = ms.find((m) => versionsAt(m).some((v) => v.outsideEdit));
  if (from) cmp.from = from.at;
  if (to) cmp.to = to.at;
  drawCompare();
}

/** Over Compare, when it shows an outside edit: what it is, and the two ways on. */
function outsideBar(e: OutsideEdit, ms: Moment[]): HTMLElement {
  const i = ms.findIndex((m) => versionsAt(m).some((y) => y.at === e.at));
  const label = i >= 0 ? momentName(ms, i) : 'the approved version';
  const next = cmpLabel(ms, cmp.to);
  const bar = elt('div', 'cmpCard outsideBar');
  const text = elt('div', 'outsideBarText');
  text.append(elt('b', '', `${next} was changed outside Doppelgeist and is not approved yet`), elt('span', 'cmpMuted', `${outsideSummary(e)} · compared here with ${label}`));
  const approve = elt('button', 'primary', `Approve as ${next}`);
  approve.type = 'button';
  approve.title = `The design as it is on file becomes ${next}, approved by you`;
  approve.addEventListener('click', async () => {
    try {
      const r = await (await fetch('/api/outside/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: e.title }) })).json() as { ok: boolean; error?: string };
      if (!r.ok) { toast(r.error ?? 'it could not be approved'); return; }
      await reloadProject(false);
      await refreshCodeMap();
      openCompare();
      toast(`${say('approved', SPOOKY.sealed)}: ${next}`);
    } catch { toast('no project server: it cannot be approved here'); }
  });
  const back = elt('button', 'ghost', `Put ${label} back`);
  back.type = 'button';
  back.title = `The file says ${label} again; the code is not changed`;
  back.addEventListener('click', async () => {
    const ok = await askConfirm({
      title: say(`Put ${label} back?`, SPOOKY.exorcise(label)),
      sections: [
        { head: 'This undoes the edit made outside Doppelgeist', items: [outsideSummary(e)] },
        { head: 'Kept', items: [`${label}${e.by ? `, as ${e.by} approved it` : ''}`, 'Every commit: the edit stays in git’s history'] },
      ],
      note: 'Code is not changed. Where it already does what the edit said, it shows as “design out of date”.',
      confirm: `Put ${label} back`,
    });
    if (!ok) return;
    try {
      const r = await (await fetch('/api/history/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: e.title, at: e.at }) })).json() as { ok: boolean; error?: string };
      if (!r.ok) { toast(r.error ?? 'it could not be put back'); return; }
      await reloadProject(false);
      await refreshCodeMap();
      openCompare();
      toast(`${label} is the architecture again`);
    } catch { toast('no project server: it cannot be put back here'); }
  });
  const acts = elt('div', 'outsideBarActs');
  acts.append(approve, back);
  bar.append(text, acts);
  return bar;
}

/**
 * The open diagram's drift, as its card last found it: each block whose code changed since approved,
 * with what its ⚠ says on hover; and new code no block covers. Marked on the drawing (markDrift), and
 * what Nosy Boo pokes first.
 */
let driftIds = new Map<string, string>();
let driftNew: { files: string[]; when: string; target: string } | null = null;

/** The diagrams whose drift card is opened to its details, kept while the panel is drawn again. */
const driftOpen = new Set<string>();

function drawCodeMap(note: HTMLElement, f: OpenFile): void {
  driftIds = new Map();
  driftNew = null;
  markDrift(f);
  if (f === versionView?.file) return; // an old design against today's code says nothing true
  const own = ownMapped(f);
  if (!own.length || !codeMap) return;
  const files = Object.keys(codeMap.files);
  const target = archPath(f.name).rel.replace(/\.md$/i, '');
  const allBlocks = withBuiltCode(state.files.filter((x) => x.dialect === 'static').flatMap((x) => innerOf(x).elements));
  const box = elt('div', 'codeMap');

  // How much of the code the architecture accounts for, project-wide.
  const cov = coverageOf(allBlocks, files, codeMap.all);
  const covLine = elt('div', 'codeCov');
  const pct = cov.total ? Math.round((100 * cov.covered) / cov.total) : 100;
  covLine.append(elt('b', '', 'Code map'), document.createTextNode(` · ${cov.covered} of ${cov.total} code files are in a block (${pct}%)`));
  box.append(covLine);
  if (cov.outside.length || cov.empty.length) {
    const more = document.createElement('details');
    more.className = 'codeMore';
    const sum = document.createElement('summary');
    sum.className = 'codeOutsideSum';
    sum.textContent = [cov.outside.length ? `${cov.total - cov.covered} outside any block` : '', cov.empty.length ? `${cov.empty.length} block(s) with no file` : ''].filter(Boolean).join(' · ');
    more.append(sum);
    // Kiro asked about them from the line itself, without opening it first.
    if (cov.outsideFiles.length) {
      const quick = elt('button', 'small codeAsk codeCovAsk', 'Ask Kiro to place them');
      quick.type = 'button';
      quick.title = `Kiro adds each to the Code of the block it belongs to, or to .doppelignore: ${cov.outsideFiles.slice(0, 8).join(', ')}${cov.outsideFiles.length > 8 ? ' …' : ''}`;
      quick.addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        try {
          const res = await fetch('/api/ask-place', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files: cov.outsideFiles, cli: chosenCli ?? undefined }) });
          const data = await res.json() as { ok?: boolean; where?: string; hint?: string; request?: string };
          if (!data.ok) { toast(data.hint ?? 'could not ask Kiro'); return; }
          awaitReceipt(data.request ?? '', data.where ?? 'Kiro', 'Its answer comes back here as a proposal to review.');
        } catch { toast('could not reach the project server'); }
      });
      sum.append(quick);
    }
    more.open = coverageOpen;
    more.addEventListener('toggle', () => { coverageOpen = more.open; });
    if (cov.outsideFiles.length) more.append(outsideCard(cov.outsideFiles));
    for (const id of cov.empty) more.append(elt('div', 'codeFile gone', `${allBlocks.find((e) => e.id === id)?.name ?? id}: its Code names no file`));
    box.append(more);
  }

  // What changed in this diagram's code since it was approved.
  const snap = codeMap.baselines[target];
  const pending = f.editable && pendingCount(f.model) > 0;
  if (!snap) {
    if (!pending) {
      const row = elt('div', 'codeSince');
      row.append(document.createTextNode('No snapshot of this diagram’s code yet. '));
      const take = elt('button', 'small', 'Take one now');
      take.title = 'Remember this diagram’s code as it is now, to see later what changed';
      take.addEventListener('click', async () => { if (await snapshotDiagram(f)) toast('snapshot taken'); });
      row.append(take);
      box.append(row);
    }
    note.append(box);
    return;
  }
  const when = new Date(snap.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // Files that only moved are said as moves, not as code gone and new code nobody covers.
  const moves = movesSince(own, snap, codeMap.files);
  const movedFrom = new Set(moves.map((m) => m.from)), movedTo = new Set(moves.map((m) => m.to));
  // A block still to be built (approved before it had code, or its design changed since its code was
  // taken) is getting its code, not drifting: whoever writes it (Generate, Kiro running a spec's tasks),
  // it shows in Generate as not built yet, and Kiro's update-trace makes it the version's code.
  // A build takes several tasks, so one stays a build until it is committed (the server's
  // `building`): Kiro adds files to a block whose first ones were taken, and writes a file before it
  // records it, which until then belongs to no block.
  const beingBuilt = new Set(codeMap.building ?? []);
  const building = stillBuilding(own, snap);
  const ch = new Map([...changesSince(own, snap, codeMap.files)].map(([id, c]) => [id, { ...c, removed: c.removed.filter((x) => !movedFrom.has(x)) }] as const)
    .filter(([id, c]) => !building.has(id) && (c.changed.length || c.added.length || c.removed.length)));
  // A changed block that opens into a subsystem diagram with a baseline of its own: that diagram's
  // card says what changed, block by block, and asks Kiro there, so it is not asked here again. Its
  // warning stays while the code inside still drifts (driftsInside, all the way down), as the way to
  // where it changed, and goes when that is settled there. A subsystem not yet approved has no card,
  // so its block is asked about here.
  const inside = new Map<string, { name: string; detail: string; files: number }>();
  for (const [id, c] of [...ch]) {
    const e = own.find((x) => x.id === id);
    const d = subsystemOf(e);
    if (!e || !d) continue;
    // Only what a block in there covers is the subsystem's to report: a new file none of them names
    // (the ticket-holds promo codes, src/pricing/promo.js) was reported nowhere. It stays here.
    const sub = state.files.find((x) => isDiagram(x) && !x.platform && targetOf(x) === d);
    const parts = sub ? ownMapped(sub) : [];
    const covered = (file: string) => parts.some((p) => filesOf(p, [file]).length > 0);
    const left = { changed: c.changed.filter((x) => !covered(x)), added: c.added.filter((x) => !covered(x)), removed: c.removed.filter((x) => !covered(x)) };
    if (left.changed.length || left.added.length || left.removed.length) ch.set(id, { ...c, ...left });
    else ch.delete(id);
    if (driftsInside(d)) inside.set(id, { name: e.name, detail: d, files: c.changed.length + c.added.length + c.removed.length });
  }
  // A block with no code of its own that opens into a subsystem whose code drifts: its parts hold all of
  // its code. Doppelgeist's own overview (Review, Setup, Kiro integration: no Code column) said its
  // code was unchanged while three of its subsystems drifted, and could not ask Kiro about them at once.
  for (const e of innerOf(f).elements) {
    if (inside.has(e.id) || e.code?.length) continue;
    const d = subsystemOf(e);
    if (!d || !driftsInside(d)) continue;
    const files = partsDrift(d).flatMap((p) => p.blocks.flatMap((b) => b.files)).length;
    inside.set(e.id, { name: e.name, detail: d, files });
  }
  const insideTip = (x: { name: string; files: number }) => `Code changed inside ${x.name} (${x.files} file${x.files === 1 ? '' : 's'}): open it to see where, and settle it there.`;
  const insideRow = (x: { name: string; detail: string; files: number }) => {
    const row = elt('div', 'codeBlock codeNote codeInside');
    const go = elt('button', 'codeName', `${x.name} →`);
    go.title = `Open ${x.detail}: its card says what changed, block by block`;
    go.addEventListener('click', () => { const file = state.files.find((y) => isDiagram(y) && targetOf(y) === x.detail); if (file) openFile(file.name); });
    row.append(go, elt('span', 'rel', `${x.files} file${x.files === 1 ? '' : 's'} changed inside: reported in its own diagram`));
    return row;
  };
  const fresh = (levelOfTarget(target) === 1 && !beingBuilt.size ? newOutside(allBlocks, snap, codeMap.files) : []).filter((x) => !movedTo.has(x));
  // Uses of one block by another that are new since approved and that no diagram draws.
  const linked = new Set(state.files.filter((x) => x.dialect === 'static').flatMap((x) => x.model.links.map((l) => `${l.from}>${l.to}`)));
  const nameOf = (id: string) => allBlocks.find((e) => e.id === id)?.name ?? id;
  // A shared block's uses are left undrawn on purpose (core/shared-blocks.ts): never "drawn nowhere".
  const sharedIds = new Set(allBlocks.filter((e) => isShared(e)).map((e) => e.id));
  const uses = newDependencies(own, allBlocks, snap, codeMap.refs, (a, b) => linked.has(`${a}>${b}`) || sharedIds.has(a) || sharedIds.has(b));
  if (!ch.size && !fresh.length && !moves.length && !uses.length) {
    if (inside.size) {
      // Nothing to decide at this level: where the code changed, and where that is decided.
      const card = elt('div', 'codeSince inside');
      const head = elt('div', 'codeSinceHead');
      head.append(elt('b', '', 'Code changed inside its parts'));
      card.append(head, elt('div', 'codeSinceWhen', `This diagram's blocks and links are not touched; each part's own diagram says what changed, since ${when}.`));
      for (const x of inside.values()) card.append(insideRow(x));
      // Kiro was asked (here or in a part) and its update left them differing: asked again from here,
      // for those parts only, rather than diagram by diagram.
      const asked = [target, ...[...inside.values()].map((x) => x.detail)].map(updatedSinceAsked).filter((x): x is string => !!x).sort()[0];
      const parts = asked ? [...inside.values()].flatMap((x) => partsDrift(x.detail)) : [];
      if (parts.length) {
        // Something to do again, so it reads as a change to act on: amber, as any drift card.
        card.className = 'codeSince changed retry';
        head.prepend(elt('i', 'codeSinceDot'));
        head.querySelector('b')!.textContent = 'Still changed inside its parts after Kiro’s update';
        card.querySelector('.codeSinceWhen')!.textContent = `Kiro was asked ${askedWhen(asked!)}; its update left code inside these parts differing from their diagrams.`;
        const acts = elt('div', 'codeActs');
        acts.append(retryButton(inside.size, () => askKiroUpdate({ diagram: target, blocks: [], parts, retry: true })));
        const dest = destinationRow({ compact: true });
        dest.classList.add('codeDest');
        card.append(dest, acts);
      } else if (!asked) {
        // Not asked yet: one request for every part that drifts, all the way down, instead of one per
        // diagram. Kiro brings each of them up to date (or says it still matches) in the same run.
        const all = [...inside.values()].flatMap((x) => partsDrift(x.detail));
        if (all.length) {
          card.className = 'codeSince changed';
          head.prepend(elt('i', 'codeSinceDot'));
          const n = inside.size;
          const ask = elt('button', 'small codeAsk', n === 1 ? `Ask Kiro to update ${[...inside.values()][0]!.name}` : `Ask Kiro to update all ${n}`);
          ask.type = 'button';
          ask.title = `One request for ${[...inside.values()].map((x) => x.name).join(', ')}: Kiro brings each diagram up to date with its code, or says it still matches`;
          ask.addEventListener('click', () => void askKiroUpdate({ diagram: target, blocks: [], parts: all }));
          const acts = elt('div', 'codeActs');
          acts.append(ask);
          const dest = destinationRow({ compact: true });
          dest.classList.add('codeDest');
          card.append(dest, acts);
        }
      }
      if (!card.querySelector('.codeActs')) card.append(elt('div', 'codeActs'));
      card.querySelector('.codeActs')!.append(compareButton(target));
      // Warned all the same, on the way down to where it changed.
      driftIds = new Map([...inside].map(([id, x]) => [id, insideTip(x)] as const));
      driftNew = null;
      markDrift(f);
      box.append(card);
      note.append(box);
      return;
    }
    box.append(elt('div', 'codeSince ok', say(`✓ Its code is unchanged since approved, ${when}`, `✓ ${SPOOKY.driftQuiet}, ${when}`)));
    note.append(box);
    return;
  }
  // A change is the one thing here that asks something of the reviewer: an amber callout that says
  // so in a line (how many blocks, since when, whose commits) with what to do; the blocks, their
  // commits and the Kiro CLI the request goes to are folded, opened when wanted.
  const since = elt('div', 'codeSince changed');
  const touched = ch.size + (fresh.length ? 1 : 0) + uses.length + (moves.length ? 1 : 0);
  const filesSaid = (xs: string[], mark: string) => xs.slice(0, 4).map((x) => `${mark} ${x}`).concat(xs.length > 4 ? [`… and ${xs.length - 4} more`] : []);
  // While Kiro's update waits, every changed block is answered by it: the ones it changes or adds,
  // and the ones it read and left as they are (IMU driver, whose file only gained the line declaring
  // a new sensor). Approving it records their code as it is now (snapshotDiagram, keepChanged), so
  // nothing is left to mark: no ⚠ on them meanwhile; the card still counts them and says the update is here.
  const kiroUpdate = pending && !!f.proposedBy;
  // Kiro's answer that this diagram still matches, said (confirm_unchanged) or shown by an update that
  // changed other diagrams and not this one: the blocks are answered too, the card says so.
  // Not while Kiro's own proposal for this diagram waits; changes it shows only because its parts' diagrams
  // changed (a subsystem's update) are no answer about this one.
  const kiro = kiroUpdate ? null : kiroAnswerFor(target);
  // Kiro's update answers only code written before it: a block changed after Kiro wrote it still drifts.
  const filesOfChange = (id: string) => { const c = ch.get(id); return c ? [...c.changed, ...c.added, ...c.removed] : []; };
  const answered = new Set(own.filter((e) => !!kiro || ((kiroUpdate || e.status === 'modified' || e.status === 'proposed') && beforeProposal(f, filesOfChange(e.id)))).map((e) => e.id));
  driftIds = new Map([...ch].filter(([id]) => !answered.has(id)).map(([id, c]) => [id, [`Code changed since approved, ${when}:`, ...filesSaid(c.changed, '~'), ...filesSaid(c.added, '+'), ...filesSaid(c.removed, '−'),
    'Ask Kiro to update the diagram, or Looks the same, in the drift card.'].join('\n')] as const));
  driftNew = fresh.length ? { files: fresh, when, target } : null;
  for (const [id, x] of inside) driftIds.set(id, insideTip(x));
  markDrift(f);
  const head = elt('div', 'codeSinceHead');
  head.append(elt('i', 'codeSinceDot'), elt('b', '', say('Code changed since approved', SPOOKY.driftHead)), elt('span', 'codeSinceCount', `${touched}`));
  const whoLine = elt('span', 'codeSinceWho');
  const sum = elt('div', 'codeSinceWhen');
  sum.append(`${ch.size ? `${ch.size} block${ch.size === 1 ? '' : 's'}` : `${touched} change${touched === 1 ? '' : 's'}`} · approved ${when}`, whoLine);
  since.append(head, sum);
  // Built for the request to Kiro, not shown: the blocks, files and commits are checked in Compare.
  const list = elt('div', 'codeSinceList');
  const summaries: Array<{ id: string; name: string; summary: string; files: string[] }> = [];
  const rowOf = new Map<string, HTMLElement>();
  for (const [id, c] of ch) {
    const e = own.find((x) => x.id === id)!;
    const summary = [c.changed.length ? `${c.changed.length} changed` : '', c.added.length ? `${c.added.length} new` : '', c.removed.length ? `${c.removed.length} gone` : ''].filter(Boolean).join(', ');
    summaries.push({ id, name: e.name, summary: `${summary}: ${[...c.changed, ...c.added, ...c.removed].slice(0, 4).join(', ')}`, files: [...c.changed, ...c.added, ...c.removed] });
    const row = elt('div', 'codeBlock');
    const name = elt('button', 'codeName', e.name);
    name.title = [...c.changed.map((x) => `~ ${x}`), ...c.added.map((x) => `+ ${x}`), ...c.removed.map((x) => `− ${x}`)].join('\n');
    name.addEventListener('click', () => onSelect(id));
    const chips = elt('span', 'codeChips');
    if (c.changed.length) chips.append(elt('span', 'codeChip changed', `${c.changed.length} changed`));
    if (c.added.length) chips.append(elt('span', 'codeChip new', `${c.added.length} new`));
    if (c.removed.length) chips.append(elt('span', 'codeChip gone', `${c.removed.length} gone`));
    row.append(name, chips);
    list.append(row);
    rowOf.set(id, row);
  }
  // The behaviour views drawn from a changed block's code (beside it, named after it) may no longer say
  // what it does: named here, and in the request to Kiro, which asks for them redrawn (dev/history.mjs,
  // viewsOfBlocks). Views inside its folder are its parts', named by their own diagram's card.
  const viewsOf = (id: string) => state.files.filter((x) => !isDiagram(x) && targetOf(x).startsWith(`${target}/${id}.`));
  for (const [id] of ch) {
    const vs = viewsOf(id);
    if (!vs.length) continue;
    const row = elt('div', 'codeBlock codeNote');
    row.append(elt('span', 'rel', `${own.find((e) => e.id === id)?.name ?? id}: its views may no longer match, ${vs.map((x) => x.label).join(', ')}`));
    row.title = 'Drawn from code that changed since approved; Ask Kiro to update the diagram asks for them to be redrawn too';
    list.append(row);
  }
  for (const x of inside.values()) list.append(insideRow(x));
  if (fresh.length) {
    const row = elt('div', 'codeBlock codeNote');
    row.append(elt('span', '', `New code no block covers: ${fresh.slice(0, 3).join(', ')}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ''}`), elt('span', 'codeChip new', `${fresh.length} new`));
    list.append(row);
    rowOf.set(NEW_CODE, row);
  }
  // Who changed it and what they said it was for: the commits behind each row, from git, when there is git.
  void showCommits(target, [...summaries.map(({ id, name, files }) => ({ id, name, files })),
    ...(fresh.length ? [{ id: NEW_CODE, name: 'New code no block covers', files: fresh }] : [])], new Map(), since, whoLine);
  const useLines = uses.map((u) => `${nameOf(u.from)} → ${nameOf(u.to)} (${u.file.split('/').pop()} uses ${u.uses.split('/').pop()}${u.reverse ? '; drawn only the other way' : ''})`);
  for (const [i, u] of uses.entries()) {
    const row = elt('div', 'codeBlock codeUse codeNote');
    const what = elt('span', '');
    what.append(elt('span', 'rel', u.reverse ? 'New use, drawn only the other way: ' : 'New use, drawn nowhere: '), elt('b', '', `${nameOf(u.from)} → ${nameOf(u.to)}`));
    row.append(what);
    row.title = useLines[i]!;
    list.append(row);
  }
  if (moves.length) {
    const dirOf = (x: string) => (x.includes('/') ? x.slice(0, x.lastIndexOf('/')) : '.');
    const pairs = [...new Set(moves.map((m) => `${dirOf(m.from)}/ → ${dirOf(m.to)}/`))];
    const row = elt('div', 'codeBlock codeMoved codeNote');
    row.append(elt('span', 'rel', `Moved: ${pairs.slice(0, 2).join(', ')}${pairs.length > 2 ? ` and ${pairs.length - 2} more` : ''} (${moves.length} file${moves.length === 1 ? '' : 's'}) `));
    row.title = moves.map((m) => `${m.from} → ${m.to}`).join('\n');
    const fix = elt('button', 'small', 'Fix the paths');
    fix.title = 'Point the blocks at where their files are now, in every diagram, and keep comparing their content';
    fix.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/codemap/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moves }) });
        const r = await res.json() as { ok: boolean; diagrams?: string[]; error?: string };
        if (!r.ok) { toast(r.error ?? 'could not fix the paths'); return; }
        await reloadProject(false);
        await refreshCodeMap();
        toast(`paths fixed in ${r.diagrams?.length ?? 0} diagram(s)`);
      } catch { toast('could not reach the project server'); }
    });
    row.append(fix);
    list.append(row);
  }
  const acts = elt('div', 'codeActs');
  const same = elt('button', 'small ghost', 'Looks the same');
  same.title = 'The diagram still says what this code does: remember the code as it is now';
  same.addEventListener('click', async () => { if (await snapshotDiagram(f, false, true)) toast('the design still matches: recorded in this version'); });
  const ask = elt('button', 'small codeAsk', 'Ask Kiro to update the diagram');
  ask.title = 'Kiro reads what changed and proposes the diagram as the code is now, for you to review';
  // Each block with its files, and new code as a block of its own, so the commits behind every row go to Kiro.
  const newBlock = fresh.length ? [{ id: NEW_CODE, name: 'New code no block covers', summary: `${fresh.length} new`, files: fresh }] : [];
  // The parts whose own diagrams differ from their code go in the same request, so one request
  // brings every level up to date: asked about the overview alone, Kiro updated it and left the
  // bakery's Checkout, Catalogue and Orders diagrams as they were, their blocks still warned.
  const partsAsk = [...inside.values()].flatMap((x) => partsDrift(x.detail));
  // Every finding in one request: the files in no block too, at the top level where the code map
  // counts them (the new ones are in it already). They were behind a line to open and a button of
  // their own, one request each, after the update was asked for.
  const place = levelOfTarget(target) === 1 ? cov.outsideFiles.filter((x) => !fresh.includes(x)) : [];
  const staleViews = state.files.filter((x) => viewStale(x) && targetOf(x).startsWith(`${target}/`)).length;
  const findings = [
    summaries.length ? `${summaries.length} changed block${summaries.length === 1 ? '' : 's'}` : '',
    fresh.length ? `${fresh.length} new file${fresh.length === 1 ? '' : 's'} in no block` : '',
    place.length ? `${place.length} older file${place.length === 1 ? '' : 's'} in no block` : '',
    partsAsk.length ? `${partsAsk.length} diagram${partsAsk.length === 1 ? '' : 's'} inside` : '',
    staleViews ? `${staleViews} view${staleViews === 1 ? '' : 's'} to redraw` : '',
  ].filter(Boolean);
  if (findings.length > 1) {
    ask.textContent = 'Ask Kiro to resolve all';
    ask.title = `One request for everything found here: ${findings.join(', ')}. Kiro proposes each diagram as the code is now, for you to review.`;
  }
  ask.addEventListener('click', () => void askKiroUpdate({ diagram: target, blocks: [...summaries, ...newBlock], outside: fresh, uses: useLines, parts: partsAsk, ...(place.length ? { place } : {}) }));
  acts.append(ask, same);
  // Kiro was asked and its update came back, yet blocks here still differ from their code: the card
  // says so, and asks again for those blocks only (with the parts still differing inside), not the diagram.
  const asked = kiroUpdate || kiro ? null : updatedSinceAsked(target);
  const left = summaries.filter((x) => driftIds.has(x.id));
  if (asked && (left.length || fresh.length || inside.size)) {
    since.classList.add('retry');
    head.querySelector('b')!.textContent = 'Still changed after Kiro’s update';
    // Counted as the blocks marked ⚠, so the button says what the diagram shows.
    const n = new Set([...left.map((x) => x.id), ...inside.keys()]).size;
    const what = [n ? `${n} block${n === 1 ? '' : 's'} marked ⚠` : '', fresh.length ? 'new code no block covers' : ''].filter(Boolean).join(' and ');
    since.append(elt('div', 'codeSinceWhen', `Kiro was asked ${askedWhen(asked)}; its update left ${what} differing from the code.`));
    const parts = [...inside.values()].flatMap((x) => partsDrift(x.detail));
    acts.replaceChildren(retryButton(n, () => askKiroUpdate({ diagram: target, blocks: [...left, ...newBlock], outside: fresh, uses: useLines, parts, retry: true })), same);
  }
  if (kiro) {
    since.classList.add('answered');
    head.querySelector('b')!.textContent = kiro.said ? 'Kiro checked: still matches' : 'Kiro’s update did not change this diagram';
    since.append(elt('div', 'codeSinceWhen', kiro.said
      ? `“${kiro.reason}”`
      : 'Its update changed other diagrams and left this one as it is: accept that this one still matches, or ask again.'));
    const accept = elt('button', 'small codeAsk', 'Accept');
    accept.title = 'This diagram still says what the code does: remember the code as it is now';
    accept.addEventListener('click', async () => { if (await acceptStillMatches(f)) toast(`${f.label}: still matches, recorded`); });
    const again = elt('button', 'small ghost', 'Ask again');
    again.title = 'Send the request for this diagram to Kiro again';
    again.addEventListener('click', async () => { await clearKiroAnswer(target); ask.click(); });
    acts.replaceChildren(accept, again);
  }
  // Kiro's update is already here, waiting in this diagram: asking again would only send the same
  // request. The card says so and leads to the update; approving it makes this card go quiet.
  if (kiroUpdate && !kiro) {
    since.classList.add('answered');
    const review = elt('button', 'small codeAsk', 'Review Kiro’s update');
    review.title = 'What the proposal changes and why, beside the approved version; then Approve';
    review.addEventListener('click', () => { if (!changesOpen) $('#btnVerChanges').click(); });
    acts.replaceChildren(review);
    since.append(elt('div', 'codeSinceWhen', 'Kiro’s update for this code is waiting below: review it, then Approve. A block it left as it is counts as still matching.'));
    // Code written after Kiro's update: it cannot answer that. Said, so the ⚠ on those blocks reads right.
    const later = [...ch.keys()].filter((id) => !answered.has(id)).map((id) => own.find((e) => e.id === id)?.name ?? id);
    if (later.length) {
      since.append(elt('div', 'codeSinceWhen codeSinceLater', `Changed after Kiro wrote its update: ${later.join(', ')}. Kiro can add ${later.length === 1 ? 'it' : 'them'} to the update that is waiting.`));
      // Asked now, not after approving: the request has Kiro start from its own proposal that waits.
      const laterIds = new Set([...ch.keys()].filter((id) => !answered.has(id)));
      const add = elt('button', 'small codeAsk', `Ask Kiro to add ${later.length === 1 ? 'it' : `these ${later.length}`} to its update`);
      add.type = 'button';
      add.title = 'Kiro reads the code changed since its update and brings its waiting proposal up to date with it';
      add.addEventListener('click', () => void askKiroUpdate({ diagram: target, blocks: summaries.filter((x) => laterIds.has(x.id)) }));
      const acts = elt('div', 'codeActs');
      acts.append(add);
      since.append(acts);
    }
    // Its update is this diagram's; the parts still warned (⚠) differ in their own diagrams, which it
    // did not change. Asked about here, for those only, or again when they were asked before.
    if (inside.size && partsAsk.length) {
      const n = inside.size;
      since.append(elt('div', 'codeSinceWhen', `The code inside ${n} part${n === 1 ? '' : 's'} (${[...inside.values()].map((x) => x.name).join(', ')}) still differs from ${n === 1 ? 'its' : 'their'} own diagram${n === 1 ? '' : 's'}.`));
      const before = [...inside.values()].some((x) => updatedSinceAsked(x.detail));
      const partsBtn = before
        ? retryButton(n, () => askKiroUpdate({ diagram: target, blocks: [], parts: partsAsk, retry: true }))
        : elt('button', 'small codeAsk', `Ask Kiro about the ${n} part${n === 1 ? '' : 's'}`);
      if (!before) {
        partsBtn.title = 'Kiro brings the diagrams inside these blocks up to date with their code, as proposals to review';
        partsBtn.addEventListener('click', () => void askKiroUpdate({ diagram: target, blocks: [], parts: partsAsk }));
      }
      acts.append(partsBtn);
    }
  }
  // Which Kiro CLI the request is typed into, said before it is pressed, as in Ghost mode: the
  // one found running here (Show brings it forward), or Start when there is none. Sent, that CLI
  // comes to the front, so the person watches Kiro take it.
  const dest = destinationRow({ compact: true });
  dest.classList.add('codeDest');
  // What changed, in one line: each kind counted. The detail is in Compare.
  const kinds = [ch.size ? `${ch.size} block${ch.size === 1 ? '' : 's'} changed` : '', inside.size ? `code changed inside ${inside.size} part${inside.size === 1 ? '' : 's'}` : '',
    fresh.length ? `${fresh.length} new file${fresh.length === 1 ? '' : 's'} in no block` : '', uses.length ? `${uses.length} new use${uses.length === 1 ? '' : 's'} drawn nowhere` : '',
    moves.length ? `${moves.length} file${moves.length === 1 ? '' : 's'} moved` : ''].filter(Boolean);
  sum.after(elt('div', 'codeSinceKinds', kinds.join(' · ')));
  // Moved files keep their action here: Fix the paths.
  const moved = list.querySelector('.codeMoved');
  if (moved) since.append(moved);
  acts.append(compareButton(target));
  // Where the request goes, said openly above the buttons, as on the map card: a Kiro CLI found
  // (Show it), or Start Kiro CLI first. Folded away, a press sent it to a window opened blind.
  since.append(dest, acts);
  box.append(since);
  note.append(box);
}

// ---------------------------------------------------------------- commits behind a change

/** New code no block covers, as a block of its own, so the commits that added it are shown too. */
const NEW_CODE = '(new)';
const commitWhen = (iso: string) => { const d = new Date(iso); return Number.isNaN(+d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short' }); };

/**
 * Commits one after another by the same person whose titles say the same thing ("Signal DB: DBC 2.23",
 * "… 2.24"): one run each, so twenty of them read as one line (dev/commits.mjs tells Kiro the same way).
 */
function commitRuns(commits: readonly CommitRef[]): CommitRef[][] {
  const alike = (a: string, b: string) => {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n >= 8 && n >= 0.6 * Math.min(a.length, b.length);
  };
  const runs: CommitRef[][] = [];
  for (const c of commits) {
    const last = runs[runs.length - 1];
    if (last && last[0]!.author === c.author && alike(last[last.length - 1]!.subject, c.subject)) last.push(c);
    else runs.push([c]);
  }
  return runs;
}

/** A run of alike commits as one line, "24 commits · Signal DB: DBC 2.5 … 2.24", opened for each. */
function commitRunItem(run: CommitRef[]): HTMLElement {
  if (run.length < 3) { const box = elt('div', 'commitRun'); for (const c of run) box.append(commitItem(c)); return box; }
  const d = elt('details', 'commit commitRunMore');
  const head = elt('summary', 'commitHead');
  const first = run[run.length - 1]!.subject, last = run[0]!.subject;
  let n = 0;
  while (n < first.length && first[n] === last[n]) n++;
  head.append(elt('code', 'commitHash', `${run.length}×`), elt('span', 'commitSubject', `${last.slice(0, n)}${first.slice(n)} … ${last.slice(n)}`),
    elt('span', 'commitMeta', `${run[0]!.author}${run[0]!.date ? ` · ${commitWhen(run[0]!.date)}` : ''}`));
  d.append(head);
  for (const c of run) d.append(commitItem(c));
  return d;
}

/** One commit, folded to a line (hash, title, who, when); open, its whole message and the block's files it touched. */
function commitItem(c: CommitRef): HTMLElement {
  const d = elt('details', 'commit');
  d.dataset['hash'] = c.hash;
  const head = elt('summary', 'commitHead');
  head.append(elt('code', 'commitHash', c.hash.slice(0, 7)), elt('span', 'commitSubject', c.subject || '(no message)'),
    elt('span', 'commitMeta', `${c.author}${c.date ? ` · ${commitWhen(c.date)}` : ''}`));
  d.append(head);
  if (c.body) d.append(elt('div', 'commitBody', c.body));
  if (c.files?.length) d.append(elt('div', 'commitFiles', c.files.join('\n')));
  const copy = elt('button', 'small ghost commitCopy', 'Copy git show');
  copy.type = 'button';
  copy.title = 'The command that shows this commit’s whole change, for a terminal';
  copy.addEventListener('click', () => { void navigator.clipboard?.writeText(`git show ${c.hash}`).then(() => toast('copied'), () => toast(`git show ${c.hash}`)); });
  d.append(copy);
  return d;
}

/** A block's commits: the newest `shown` lines (a run of alike ones is one), the rest folded under "N more", nothing cut. */
function commitList(b: BlockCommits, shown = 2): HTMLElement {
  const box = elt('div', 'commitList');
  const runs = commitRuns(b.commits);
  for (const r of runs.slice(0, shown)) box.append(commitRunItem(r));
  const rest = runs.slice(shown);
  const hidden = rest.reduce((n, r) => n + r.length, 0) + (b.more ?? 0);
  if (hidden) {
    const more = elt('details', 'commitMore');
    more.append(elt('summary', '', `${hidden} more commit${hidden === 1 ? '' : 's'}`));
    for (const r of rest) more.append(commitRunItem(r));
    if (b.more) more.append(elt('div', 'commitFiles', `${b.more} older ones are not kept here: git log shows them.`));
    box.append(more);
  }
  return box;
}

/**
 * The commits behind each row of "Code changed since approved", under the row: who changed the
 * block's code since approval and what they said it was for. From git (dev/commits.mjs); without
 * it, or without a server, the card stays as it was.
 */
type CommitsAnswer = { ok: boolean; git?: boolean; blocks?: BlockCommits[]; uncommitted?: string[] };
/**
 * Git's answer per diagram and its changed files, kept until the code map is read again: the panel is
 * drawn again often, and asking each time drew the card without its commits, then with them. One in
 * hand is drawn with the card, at once; one on its way is asked for once.
 */
const commitsAsked = new Map<string, Promise<CommitsAnswer>>();
const commitsDone = new Map<string, CommitsAnswer>();
/** Answers in hand from before the code map was read again: shown, while git is asked again quietly. */
const commitsStale = new Set<string>();
async function showCommits(diagram: string, blocks: Array<{ id: string; name: string; files: string[] }>, rowOf: Map<string, HTMLElement>, card: HTMLElement, who?: HTMLElement): Promise<void> {
  if (!blocks.length) return;
  const key = JSON.stringify([diagram, blocks.map((b) => [b.id, b.files])]);
  const known = commitsDone.get(key);
  if (known) {
    fillCommits(known, rowOf, who);
    if (commitsStale.delete(key)) {
      // Drawn again only if git now says something else (a new commit), not to flash the same.
      void fetch('/api/commits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ diagram, blocks }) })
        .then((res) => res.json() as Promise<CommitsAnswer>)
        .then((r) => { if (JSON.stringify(r) !== JSON.stringify(known)) { commitsDone.set(key, r); draw(); } })
        .catch(() => undefined);
    }
    return;
  }
  try {
    let ask = commitsAsked.get(key);
    if (!ask) {
      ask = fetch('/api/commits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ diagram, blocks }) })
        .then((res) => res.json() as Promise<CommitsAnswer>);
      commitsAsked.set(key, ask);
      ask.then((r) => { commitsDone.set(key, r); }, () => { commitsAsked.delete(key); });
    }
    const r = await ask;
    if (card.isConnected) fillCommits(r, rowOf, who);
  } catch { /* no project server: the card says what changed, without who */ }
}
function fillCommits(r: CommitsAnswer, rowOf: Map<string, HTMLElement>, who?: HTMLElement): void {
  {
    if (!r.ok || !r.git) return;
    for (const b of r.blocks ?? []) {
      const row = rowOf.get(b.id);
      if (row && b.commits.length) row.after(commitList(b));
    }
    // In the card's one line: how many commits, by whom.
    const all = new Map((r.blocks ?? []).flatMap((b) => b.commits).map((c) => [c.hash, c] as const));
    const authors = [...new Set([...all.values()].map((c) => c.author))];
    if (who && all.size) who.textContent = ` · ${all.size} commit${all.size === 1 ? '' : 's'} by ${authors.slice(0, 3).join(', ')}${authors.length > 3 ? ` and ${authors.length - 3} more` : ''}`;
    else if (who && r.uncommitted?.length) who.textContent = ' · not committed yet';
    const list = [...rowOf.values()][0]?.parentElement;
    if (list && r.uncommitted?.length) {
      const row = elt('div', 'codeBlock codeNote');
      row.append(elt('span', '', `Not committed yet: ${r.uncommitted.slice(0, 3).join(', ')}${r.uncommitted.length > 3 ? ` and ${r.uncommitted.length - 3} more` : ''}`));
      row.title = r.uncommitted.join('\n');
      list.append(row);
    }
  }
}

/**
 * Kiro's reason with each commit it names made a link to that commit below, opened and shown, so a
 * reviewer checks the claim against its source rather than taking the summary on trust. A hash is a
 * run of 7 to 40 hex digits that starts a commit listed (`known`), or has a letter and a digit in it
 * (one of only digits, like 9319596, is a hash only when listed). One not listed (a commit inside a
 * merged branch) says so and copies the command that shows it.
 */
function withCommitLinks(text: string, scope: HTMLElement, known: readonly string[]): Array<string | HTMLElement> {
  const out: Array<string | HTMLElement> = [];
  let at = 0;
  for (const m of text.matchAll(/\b[0-9a-f]{7,40}\b/g)) {
    const h = m[0];
    if (!known.some((k) => k.startsWith(h)) && (!/[a-f]/.test(h) || !/\d/.test(h))) continue;
    out.push(text.slice(at, m.index));
    const b = elt('button', 'commitLink', h);
    b.type = 'button';
    b.title = 'Show this commit';
    b.addEventListener('click', () => {
      if (showCommitIn(scope, h)) return;
      // The commits are listed on the Code tab: it opens there, the commit shown once it is drawn.
      if (cmp.reportTab !== 'code') { cmp.focusCommit = h; cmp.reportTab = 'code'; drawCompare(); return; }
      void navigator.clipboard?.writeText(`git show ${h}`).catch(() => undefined);
      toast(`${h} is not on the main line (a commit inside a merged branch): git show ${h} copied`);
    });
    out.push(b);
    at = m.index + h.length;
  }
  out.push(text.slice(at));
  return out;
}

/** A commit listed in `scope` opened, with whatever folds it, scrolled to and flashed. Whether it was there. */
function showCommitIn(scope: ParentNode, h: string): boolean {
  const c = [...scope.querySelectorAll<HTMLDetailsElement>('.commit[data-hash]')].find((x) => x.dataset['hash']!.startsWith(h));
  if (!c) return false;
  for (let d = c.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
  c.open = true;
  c.scrollIntoView({ block: 'center', behavior: 'smooth' });
  c.classList.remove('flash');
  void c.offsetWidth;
  c.classList.add('flash');
  return true;
}

// ---------------------------------------------------------------- compare: the code

/** A file changed between two versions' code (dev/commits.mjs codeRange): its lines, and how (A, M, D, R from `was`). */
interface CodeFile { path: string; add: number | null; del: number | null; status: string; was?: string; when?: 'later' | 'working' }
interface CodeRange { ok: boolean; reason?: string; from?: string; to?: string; files?: CodeFile[]; moreFiles?: number; commits?: CommitRef[]; hidden?: string[]; later?: { files: CodeFile[]; commits: CommitRef[] }; uncommitted?: CodeFile[] }
/** One block's share of it: the files its Code names, those changed since the newer version, the commits that touched them. */
interface CodeBlockView { id: string; name: string; diagram: string; files: CodeFile[]; since: CodeFile[]; commits: CommitRef[]; hidden?: string[] }
interface CodeView { range: CodeRange; blocks: Map<string, CodeBlockView>; outside: CodeFile[]; outsideSince: CodeFile[] }

/** Each range asked for once while Compare is open: git answers the same way until it is opened again. */
const codeRanges = new Map<string, Promise<CodeRange>>();
function loadCodeRange(from: string, to: string, working: boolean): Promise<CodeRange> {
  const key = `${from}..${to}${working ? '+' : ''}`;
  let p = codeRanges.get(key);
  if (!p) {
    p = fetch('/api/code-compare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, working }) })
      .then((r) => r.json() as Promise<CodeRange>)
      .then((r) => withoutApproved(r, from, working))
      .catch(() => ({ ok: false, reason: 'no project server to read git from' }));
    codeRanges.set(key, p);
  }
  return p;
}

/**
 * The code ahead of the newest version, less what that version already took in: a file whose content is
 * what its approval recorded (the code map's baseline) is the version's, committed or not. Approved with
 * edits not committed yet, Doppelgeist's own repo showed its three fixed files as "code ahead of v3" and
 * their blocks "design out of date", though v3 had been drawn from them.
 */
function withoutApproved(r: CodeRange, from: string, working: boolean): CodeRange {
  if (!r.ok || !working || !codeMap) return r;
  const ms = moments(cmpHistory());
  const last = [...ms].reverse().find((m) => !versionsAt(m).every((v) => v.ghost));
  if (!last || codeAt(last.at) !== from) return r;
  const approvedAs = (path: string): string | undefined => {
    let best: { at: string; hash: string } | undefined;
    for (const b of Object.values(codeMap!.baselines)) {
      const hash = b.files[path];
      if (hash !== undefined && (!best || b.at > best.at)) best = { at: b.at, hash };
    }
    return best?.hash;
  };
  // A file the approval kept no hash of (a stylesheet: only code files are kept) is the version's when it
  // was last written before the approval. Approved at 6:08 PM, style.css edited at 3:52 PM was "ahead of
  // v4" and Review page out of date in Compare, while the review page said its code had not changed.
  const ahead = (path: string) => {
    const was = approvedAs(path);
    if (was === undefined) return (codeMap!.mtimes?.[path] ?? Infinity) > Date.parse(last.at) + 2000;
    return codeMap!.files[path] !== was;
  };
  const keep = (fs?: CodeFile[]) => fs?.filter((f) => ahead(f.path));
  return {
    ...r,
    ...(r.files ? { files: keep(r.files) } : {}),
    ...(r.uncommitted ? { uncommitted: keep(r.uncommitted) } : {}),
    ...(r.later ? { later: { ...r.later, files: keep(r.later.files) ?? [] } } : {}),
    ...(r.commits ? { commits: r.commits.filter((c) => !c.files?.length || c.files.some(ahead)) } : {}),
  };
}

/** The commit a moment's code was at: its newest version's, as approved, else as recorded. None before Doppelgeist kept it. */
function codeAt(at: string): string | undefined {
  if (isNow(at)) return cmpNow?.head ?? codeMap?.head;
  const d = draftOf(at);
  if (d) {
    const ms = moments(cmpHistory());
    const before = ms[ms.findIndex((x) => x.at === d.of) - 1];
    return before ? codeAt(before.at) : undefined;
  }
  const m = moments(cmpHistory()).find((x) => x.at === at);
  if (!m) return undefined;
  for (const v of [...versionsAt(m)].sort((a, b) => b.at.localeCompare(a.at))) {
    const h = versionCode(v);
    if (h) return h;
  }
  return undefined;
}

/**
 * The code a version stands for (docs/version-rules.html): the newest of its approval, its build
 * (the code Generate wrote, committed) and its confirmations ("Looks the same"). Drift that nobody
 * confirmed stays out: it is "since" the version, recorded in it, until it is.
 */
function versionCode(v: Recorded): string | undefined {
  const marks = [v.approved?.head ? { head: v.approved.head, at: v.approved.at } : null, v.built ?? null, v.confirmed ?? null]
    .filter((x): x is { head: string; at: string } => !!x?.head);
  if (!marks.length) return v.head;
  return marks.sort((a, b) => b.at.localeCompare(a.at))[0]!.head;
}

/**
 * Which block each changed file belongs to: the block whose Code pattern names it most closely, so
 * `src/screening/ScreeningTimeouts.java` goes to Screening timeouts, not to the Screening subsystem
 * that names all of `src/screening/`. Blocks of both versions count: a file deleted with its block
 * still belongs to it. A file no block names is outside any block.
 */
function codeView(range: CodeRange, ...designs: Array<Map<string, Model>>): CodeView {
  const blocks: Array<{ id: string; name: string; diagram: string; code: string[] }> = [];
  const seen = new Set<string>();
  for (const all of designs) {
    for (const [title, m] of [...all].sort((a, b) => a[0].split('/').length - b[0].split('/').length)) {
      // A diagram designed first names no Code: its blocks' code is what Kiro recorded when it built them.
      for (const e of withBuiltCode(m.elements)) if (e.code?.length && !seen.has(e.id)) { seen.add(e.id); blocks.push({ id: e.id, name: e.name, diagram: title, code: e.code }); }
    }
  }
  const ownerOf = (path: string) => {
    let best: (typeof blocks)[number] | undefined, score = -1;
    for (const b of blocks) for (const p of b.code) if (p.length > score && patternTest(p).test(path)) { best = b; score = p.length; }
    return best;
  };
  const out: CodeView = { range, blocks: new Map(), outside: [], outsideSince: [] };
  const viewOf = (b: (typeof blocks)[number]) => {
    let v = out.blocks.get(b.id);
    if (!v) { v = { id: b.id, name: b.name, diagram: b.diagram, files: [], since: [], commits: [] }; out.blocks.set(b.id, v); }
    return v;
  };
  // A file no block names counts only if it is code, as the code map counts it: logs, notes and Doppelgeist's own trace are not.
  for (const f of range.files ?? []) { const b = ownerOf(f.path); if (b) viewOf(b).files.push(f); else if (CODE_FILE.test(f.path)) out.outside.push(f); }
  // Build output left out by the server (dev/commits.mjs buildOutput), counted with the block that names it.
  for (const path of range.hidden ?? []) { const b = ownerOf(path); if (b) (viewOf(b).hidden ??= []).push(path); }
  // Since the newer version's code: committed after it (drift recorded in it), then not committed yet.
  const sinceFiles = [...(range.later?.files ?? []).map((f) => ({ ...f, when: 'later' as const })),
    ...(range.uncommitted ?? []).map((f) => ({ ...f, when: 'working' as const }))];
  for (const f of sinceFiles) {
    if (/^(\.doppel|\.kiro|architecture|eval|drafts)\//.test(f.path) || /(^|\/)proposals\.md$/.test(f.path)) continue;
    const b = ownerOf(f.path);
    if (b) viewOf(b).since.push(f); else if (CODE_FILE.test(f.path)) out.outsideSince.push(f);
  }
  for (const v of out.blocks.values()) {
    const mine = new Set([...v.files, ...v.since.filter((f) => f.when === 'later')].map((f) => f.path));
    v.commits = [...(range.commits ?? []), ...(range.later?.commits ?? [])].filter((c) => (c.files ?? []).some((f) => mine.has(f)));
  }
  return out;
}

const linesOf = (fs: readonly CodeFile[]) => fs.reduce((s, f) => ({ add: s.add + (f.add ?? 0), del: s.del + (f.del ?? 0) }), { add: 0, del: 0 });
function linesText(fs: readonly CodeFile[]): HTMLElement {
  const { add, del } = linesOf(fs);
  const s = elt('span', 'codeLines');
  if (add) s.append(elt('span', 'add', `+${add}`));
  if (del) s.append(elt('span', 'del', `−${del}`));
  if (!add && !del) s.append(elt('span', 'cmpMuted', fs.some((f) => f.add === null) ? 'binary' : '0'));
  return s;
}

/** Kiro's line for a block in the reasons compared ("Pack actuation: thermal control now derates…"), if it wrote one. */
function kiroLineFor(name: string): string | undefined {
  const want = name.trim().toLowerCase();
  for (const r of cmpReasons()) {
    if (r.who !== 'Kiro') continue;
    for (const line of r.text.split(/\r?\n/)) {
      const m = /^\s*([^:]{2,80}?):\s*(.+)$/.exec(line);
      if (m && m[1]!.replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase() === want) return m[2]!;
    }
  }
  return undefined;
}

/** What the design said changed about a block between the two moments, for the diff it goes with. */
// `linked`: blocks whose links the version added, removed or reworded, the block itself unchanged. Kiro
// often says a block's new work on its links ("telemetry state, rangefinder height"): that is its design
// moving with its code, not a design out of date.
type DesignMoves = { added: Set<string>; changed: Map<string, string[]>; gone: Map<string, string>; linked: Set<string> };
function designMovesOf(c: ReturnType<typeof compareDesign>, to = cmpModels(cmp.to), from = cmpModels(cmp.from)): DesignMoves {
  const added = new Set<string>(), changed = new Map<string, string[]>(), gone = new Map<string, string>(), linked = new Set<string>();
  // Blocks there before, in any diagram: one a new diagram draws only at its edge (↗ Slot allocator,
  // the block it talks to in the diagram above) is not new. Counted as new, scheduling-policy made
  // "4 new" of its 2 blocks and the 2 it is drawn beside.
  const before = new Set([...from.values()].flatMap((x) => x.elements.map((e) => e.id)));
  for (const d of c.diagrams) {
    for (const l of [...(d.change?.linksAdded ?? []), ...(d.change?.linksRemoved ?? []), ...(d.change?.linksReworded ?? [])]) { linked.add(l.from); linked.add(l.to); }
    // A new diagram is new throughout, unless its blocks were drawn elsewhere before (compareDesign).
    if (d.kind === 'new' && !d.change) for (const e of to.get(d.title)?.elements ?? []) if (!before.has(e.id) && e.kind !== 'external') added.add(e.id);
    for (const id of d.change?.added ?? []) added.add(id);
    for (const x of d.change?.changed ?? []) changed.set(x.id, x.what);
    for (const e of d.change?.removed ?? []) gone.set(e.id, e.name);
  }
  return { added, changed, gone, linked };
}
const movedInDesign = (m: DesignMoves, id: string) => m.added.has(id) || m.changed.has(id) || m.gone.has(id) || m.linked.has(id);

/**
 * The Code tab: what the code did between the two moments, block by block, beside what the design
 * did. Read from git when both versions kept their code's commit; the commits alone, from the
 * versions found in the code, when they did not (versions from before Doppelgeist kept it).
 */
function drawCodeTab(main: HTMLElement, c: ReturnType<typeof compareDesign>, ms: Moment[]): void {
  const box = elt('div', 'cmpCode');
  main.append(box);
  const from = codeAt(cmp.from), to = codeAt(cmp.to);
  const latest = reachesNow(ms);
  if (!from || !to) {
    box.append(codeNote(`${!from ? cmpLabel(ms, cmp.from) : cmpLabel(ms, cmp.to)} was recorded before Doppelgeist kept the commit its code was at, so its code cannot be compared. Versions from now on keep it.`));
    storedCommits(box);
    return;
  }
  if (from === to && !latest) {
    box.append(codeNote(isDraft(cmp.from) || isDraft(cmp.to)
      ? `A draft has no code of its own: nothing is built before its version is approved. Both sides stand for the same code (${from.slice(0, 7)}).`
      : `Both versions stand for the same code (${from.slice(0, 7)}): only the design changed between them.`));
    return;
  }
  box.append(elt('div', 'cmpMuted codeLoading', say('Reading the code from git…', SPOOKY.loading)));
  const round = cmp.round;
  void loadCodeRange(from, to, latest).then((range) => {
    if (round !== cmp.round || !box.isConnected) return;
    box.replaceChildren();
    if (!range.ok) { box.append(codeNote(`The code cannot be compared: ${range.reason ?? 'git did not answer'}.`)); storedCommits(box); return; }
    drawCodeView(box, codeView(range, cmpModels(cmp.to), cmpModels(cmp.from)), designMovesOf(c), ms, latest);
    if (cmp.focusCommit) {
      const h = cmp.focusCommit;
      cmp.focusCommit = null;
      if (!showCommitIn(box, h)) toast(`${h} is not on the main line between these versions (a commit inside a merged branch): git show ${h}`);
    }
  });
}

const codeNote = (text: string) => elt('div', 'cmpCard cmpRow cmpMuted', text);

/**
 * The Code tab's count, as the other tabs have theirs: the files changed between the two versions'
 * code. None (both versions stand for the same code, as when only a spec moved the design): "0",
 * and the tab faded. Read from git after the report is drawn; versions without a commit get none.
 */
function codeTabCount(tab: HTMLElement, ms: Moment[]): void {
  const from = codeAt(cmp.from), to = codeAt(cmp.to);
  if (!from || !to) { tab.title = 'One of these versions was recorded before Doppelgeist kept its code’s commit'; return; }
  const latest = reachesNow(ms);
  const show = (n: number) => {
    tab.querySelector('.cmpTabCount')?.remove();
    tab.append(elt('span', 'cmpTabCount', String(n)));
    tab.classList.toggle('empty', n === 0);
    tab.title = n ? `${n} file${n === 1 ? '' : 's'} changed in the code between these versions` : 'No code changed between these versions: only the design did';
  };
  if (from === to && !latest) { show(0); return; }
  const round = cmp.round;
  void loadCodeRange(from, to, latest).then((r) => {
    if (round !== cmp.round || !r.ok || !tab.isConnected) return;
    // As many as the Code view shows: a block's files, and code no block names.
    const v = codeView(r, cmpModels(cmp.to), cmpModels(cmp.from));
    const shown = [...v.blocks.values()].flatMap((b) => [...b.files, ...b.since]).concat(v.outside, v.outsideSince);
    show(new Set(shown.map((f) => f.path)).size);
  });
}

/** The commits kept with versions found in the code, per block: what the Code tab shows when git cannot be asked. */
function storedCommits(box: HTMLElement): void {
  const behind = cmpCommits();
  if (!behind.blocks.length && !behind.uncommitted?.length) return;
  const card = elt('div', 'cmpCard cmpCommits');
  card.append(elt('div', 'cmpLabel', 'Commits behind it, as kept with the versions'));
  for (const b of behind.blocks) {
    const n = b.commits.length + (b.more ?? 0);
    const group = elt('div', 'cmpCommitBlock');
    const title = elt('div', 'cmpCommitTitle');
    title.append(elt('b', '', b.id === NEW_CODE ? 'New code' : b.name), elt('span', 'cmpMuted', `${n} commit${n === 1 ? '' : 's'}`));
    group.append(title, commitList(b, 3));
    card.append(group);
  }
  if (behind.uncommitted?.length) card.append(elt('div', 'cmpMuted', `Not committed when it was drawn: ${behind.uncommitted.join(', ')}`));
  box.append(card);
}

function drawCodeView(box: HTMLElement, v: CodeView, moves: DesignMoves, ms: Moment[], latest: boolean, only?: ReadonlySet<string>): void {
  const r = v.range;
  // The files this view shows: a block's, and code no block names.
  const all = [...v.blocks.values()].flatMap((b) => b.files).concat(v.outside), since = [...v.blocks.values()].flatMap((b) => b.since).concat(v.outsideSince);
  const authors = [...new Set((r.commits ?? []).map((c) => c.author))];
  const toLabel = cmpLabel(ms, cmp.to);

  // The facts, one line.
  const facts = elt('div', 'codeFacts');
  facts.append(elt('code', 'codeRange', `${r.from!.slice(0, 7)} → ${r.to!.slice(0, 7)}`), elt('span', 'cmpChip same', `${all.length}${r.moreFiles ? `+${r.moreFiles}` : ''} file${all.length === 1 ? '' : 's'}`));
  const { add, del } = linesOf(all);
  if (add) facts.append(elt('span', 'cmpChip new', `+${add}`));
  if (del) facts.append(elt('span', 'cmpChip gone', `−${del}`));
  facts.append(elt('span', 'cmpChip same', `${r.commits?.length ?? 0} commit${r.commits?.length === 1 ? '' : 's'}${authors.length ? ` · ${authors.slice(0, 4).join(', ')}${authors.length > 4 ? ` and ${authors.length - 4} more` : ''}` : ''}`));
  // Since the newer version: committed after it, and not committed yet, said apart.
  const later = since.filter((f) => f.when === 'later'), working = since.filter((f) => f.when !== 'later');
  if (later.length) facts.append(elt('span', 'cmpChip changed', `${later.length} file${later.length === 1 ? '' : 's'} committed since ${toLabel}`));
  if (working.length) facts.append(elt('span', 'cmpChip changed', `${working.length} file${working.length === 1 ? '' : 's'} not committed`));
  box.append(facts);

  const rowOf = codeRowBuilder(v, moves, ms);
  const rows = codeRows(v, moves, only);
  // A block whose parts changed is neither a match nor a mismatch here: it is decided in its own diagram.
  const needs = rows.filter((x) => x.look), inside = rows.filter((x) => !x.look && x.inside), inStep = rows.filter((x) => !x.look && !x.inside);
  const count = (s: string) => rows.filter((x) => x.look === s).length;

  // The summary first: each kind of mismatch, then what matches.
  const table = elt('div', 'cmpCard codeTable');
  const sum = elt('div', 'codeSummary');
  const part = (n: number, kind: string, text: string) => elt('span', `codeSum ${kind}${n ? '' : ' muted'}`, text);
  sum.append(
    part(count(OUT_OF_DATE), 'ood', `⚠ ${count(OUT_OF_DATE)} design out of date`),
    part(count(NOT_BUILT), 'unbuilt', `✎ ${count(NOT_BUILT)} not built yet`),
    ...(count(NOT_IN_DESIGN) ? [part(count(NOT_IN_DESIGN), 'outside', `⚠ ${count(NOT_IN_DESIGN)} not in the design`)] : []),
    ...(inside.length ? [part(inside.length, 'match', `↘ ${inside.length} changed inside`)] : []),
    part(inStep.length, 'match', `✓ ${inStep.length} match${inStep.length === 1 ? '' : 'es'}`),
  );
  sum.title = 'Matches: the block’s design and its code changed together. Design out of date: its code changed, its design did not. Not built yet: its design changed, its code did not.';
  table.append(sum);
  const head = elt('div', 'codeRow codeHeadRow');
  head.append(elt('span', '', 'Block'), elt('span', '', 'Design'), elt('span', '', 'Code'), elt('span', '', 'Files'), elt('span', '', 'Lines'), elt('span', '', 'Commits'));
  table.append(head);
  const order = [OUT_OF_DATE, NOT_IN_DESIGN, NOT_BUILT];
  const group = (title: string, cls: string, list: typeof rows) => {
    if (!list.length) return;
    table.append(elt('div', `codeGroup ${cls}`, title));
    for (const x of [...list].sort((p, q) => order.indexOf(p.look ?? '') - order.indexOf(q.look ?? '') || p.b.name.localeCompare(q.b.name))) {
      table.append(rowOf(x));
    }
  };
  group(`⚠ Needs your decision · ${needs.length}: the design and the code do not match`, 'look', needs);
  group(`↘ Changed inside · ${inside.length}: open each one's diagram to see whether its design kept up`, 'step', inside);
  group(`✓ Matches · ${inStep.length}: the design and the code changed together`, 'step', inStep);
  if (!rows.length) table.append(elt('div', 'cmpRow cmpMuted', 'No code changed between these two versions.'));
  box.append(table);
}

/** A block's row in the Code view, its design and code said in words: for the table and the side panel alike. */
function codeRowBuilder(v: CodeView, moves: DesignMoves, ms: Moment[]): (x: CodeRowItem) => HTMLElement {
  const toLabel = cmpLabel(ms, cmp.to);
  const designWord = (id: string): string => (moves.added.has(id) ? 'new' : moves.gone.has(id) ? 'gone' : moves.changed.has(id) ? 'changed' : 'same');
  const codeWord = (b: CodeBlockView): string => {
    if (!b.files.length && !b.since.length) return 'same';
    if (!b.files.length) return b.since.some((f) => f.when === 'later') ? 'changed since' : 'not committed';
    return b.files.every((x) => x.status === 'A') ? 'added' : b.files.every((x) => x.status === 'D') ? 'deleted' : 'changed';
  };
  return (x) => codeBlockRow(x.b, v.range, moves.changed.get(x.b.id), toLabel, x.b.id ? designWord(x.b.id) : '—', codeWord(x.b), x.look, x.note, x.why, x.inside, x.byKiro);
}

/**
 * Design and code, block by block: did they move together? Every block either moved in step (its
 * design and its code both changed) or needs a look (only one of them did), with why. Side by side
 * passes `only`, one diagram's blocks, and gets no code outside any block (it is no diagram's).
 */
/**
 * A block's status: does its design still match its code? `look` names a mismatch (null: it
 * matches), `why` says what happened, in plain words.
 */
const NOT_BUILT = 'Not built yet', OUT_OF_DATE = 'Design out of date', NOT_IN_DESIGN = 'Not in the design';
/** `inside`: a block that opens into its own diagram, its parts' code changed: decided there, not here. */
type CodeRowItem = { b: CodeBlockView; look: string | null; why?: string; note?: string; inside?: boolean; byKiro?: boolean };
function codeRows(v: CodeView, moves: DesignMoves, only?: ReadonlySet<string>): CodeRowItem[] {
  const r = v.range;
  const mine = (id: string) => !only || only.has(id);
  const touched = [...v.blocks.values()].filter((b) => (b.files.length || b.since.length) && mine(b.id));
  const designIds = new Set([...moves.added, ...moves.changed.keys(), ...moves.gone.keys()].filter(mine));
  const allNames = new Map<string, string>();
  const diagramOf = new Map<string, string>();
  // An external block (a charger, a cloud service) is not ours to build: never "not built yet".
  const external = new Set<string>();
  // Nor is a block that opens into its own diagram: its parts there are built, each with its own code.
  for (const m of [cmpModels(cmp.to), cmpModels(cmp.from)]) for (const [title, d] of m) for (const e of d.elements) {
    if (!allNames.has(e.id)) allNames.set(e.id, e.name);
    if (!diagramOf.has(e.id)) diagramOf.set(e.id, title);
    if (e.kind === 'external' || e.detail || m.has(`${title}/${e.id}`)) external.add(e.id);
    // Drawn here only as the other end of a line, the overview's block (Project files, in Review
    // server): it is built up there, if anywhere. Compare said "not built yet: Generate builds it".
    const up = title.includes('/') ? m.get(title.slice(0, title.lastIndexOf('/'))) : undefined;
    if (!e.code?.length && up?.elements.some((x) => x.id === e.id)) external.add(e.id);
  }
  for (const id of external) designIds.delete(id);
  const nm = (id: string) => allNames.get(id) ?? moves.gone.get(id) ?? id;
  // Said in words and symbols, and grouped, never by colour alone: a reviewer who cannot tell amber
  // from green reads the same thing.
  const rows: CodeRowItem[] = [];
  // A version found in the code and then drawn (Doppelgeist saw the code change and Kiro brought the
  // diagrams up to date) was drawn from that code: a block it left as it was is one Kiro read and kept
  // (IMU driver, whose file only gained the line declaring a new sensor), and one whose wording it
  // changed with no code of its own changing describes code already there (Barometer driver, whose
  // filter the new rangefinder reuses). Neither is out of date, nor still to be built.
  const toMoment = moments(cmpHistory()).find((m) => m.at === cmp.to);
  const drawnFromCode = !!toMoment && originOf(versionsAt(toMoment)) === 'code';
  // Only the diagrams that version drew: Kiro asked about Setup alone, Compare said of Drift and trace
  // and the Review page too that Kiro had read their code and kept their design, and their drift vanished.
  const drawnHere = (diagram: string) => drawnFromCode && !!toMoment && toMoment.titles.includes(diagram);
  // Code written after the newer version was drawn: Kiro never read it, whatever that version says.
  // From a Ghost draft: it was drawn against the files as they were, edits not committed included, so
  // only what was written after it is ahead of it. v5 (a Ghost draft) → Now called API routes' edits,
  // made an hour before v5 was drawn, out of date.
  const fromGhost = moments(cmpHistory()).find((x) => x.at === cmp.from && versionsAt(x).some((y) => y.ghost));
  const seenByGhost = (b: CodeBlockView) => !!fromGhost && !b.commits.length
    && [...b.files, ...b.since].every((x) => x.when === 'working' && (codeMap?.mtimes?.[x.path] ?? Infinity) <= Date.parse(cmp.from) + 2000);
  // The version a block's diagram stood at, at the newer moment: approved, and maybe built since.
  const toVersion = (b: CodeBlockView) => (isNow(cmp.to) ? undefined : [...(cmpHistory()[b.diagram] ?? [])].reverse().find((x) => x.at <= cmp.to));
  // The version's own code goes until it was settled (built, or confirmed), not until it was approved:
  // a design approved first is built after, and every block Generate wrote for it was called changed
  // after this version was drawn (project 22, v2 → v3).
  const settledAt = (b: CodeBlockView) => {
    const v = toVersion(b);
    return Math.max(Date.parse(cmp.to), ...[v?.built?.at, v?.confirmed?.at].filter((x): x is string => !!x).map((x) => Date.parse(x)));
  };
  // Only when the newer side is the newest version, whose code reaches the files as they are: a file's
  // write time says when its content now was written, nothing about an older version's (21t, v3 → v4:
  // every block changed since was "changed after this version was drawn").
  const toIsNewest = !isNow(cmp.to) && moments(cmpHistory()).at(-1)?.at === cmp.to;
  const writtenAfterTo = (b: CodeBlockView) => toIsNewest && [...b.files, ...b.since].some((x) => (codeMap?.mtimes?.[x.path] ?? 0) > settledAt(b) + 2000);
  // Committed after the version was approved and by the time its build was settled: that is its build,
  // by whoever wrote it, as the review takes it (dev/api-plugin.mjs, adoptTracedBuilds).
  const builtForTo = (b: CodeBlockView) => {
    const v = toVersion(b);
    if (!v?.built?.at || !v.approved?.at || !b.commits.length || [...b.files, ...b.since].some((x) => x.when === 'working')) return false;
    const from = Date.parse(v.approved.at), to = Date.parse(v.built.at);
    return b.commits.every((c) => Date.parse(c.date) >= from - 2000 && Date.parse(c.date) <= to + 2000);
  };
  const toModels = cmpModels(cmp.to);
  /** Kiro's version of the block's diagram, for a request, between the two moments, with the block's code all written before it. */
  const keptByKiro = (b: CodeBlockView): Recorded | null => {
    const v = [...(cmpHistory()[b.diagram] ?? [])].reverse().find((x) => x.at > cmp.from && (isNow(cmp.to) || x.at <= cmp.to) && !!x.request);
    if (!v) return null;
    const at = Date.parse(v.at);
    if ([...b.files, ...b.since].some((x) => (codeMap?.mtimes?.[x.path] ?? Infinity) > at + 2000)) return null;
    return b.commits.every((c) => Date.parse(c.date) <= at + 2000) ? v : null;
  };
  /** The confirmation (Looks the same) of the block's diagram since the older moment, if no code of the block changed after it. */
  const confirmedAfter = (b: CodeBlockView): { at: string; by?: string; kiro?: boolean; reason?: string } | null => {
    const v = [...(cmpHistory()[b.diagram] ?? [])].reverse().find((x) => x.at <= cmp.to);
    const c = v?.confirmed;
    // After the newer moment too when that is the newest: nothing came after it for the Accept to be
    // about but the code as it is (Accepted at 15:22 with v6 proposed at 15:15, still "Design out of date").
    if (!c || c.at <= cmp.from || (!isNow(cmp.to) && !toIsNewest && c.at > cmp.to)) return null;
    const after = Date.parse(c.at);
    // Edits not committed were in the code it accepted, when written before it.
    if ([...b.files, ...b.since].some((x) => x.when === 'working' && (codeMap?.mtimes?.[x.path] ?? Infinity) > after + 2000) || b.since.some((x) => x.when === 'later')) return null;
    return b.commits.every((x) => Date.parse(x.date) <= after) ? c : null;
  };
  // A block that opens into its own diagram: its code is mostly its parts' (Checkout: service.py and
  // pricing.py are Checkout service's and Pricing's), so its row gathers theirs, as for one whose own
  // files did not change at all (below). It listed only the few files its own pattern kept.
  // Its parts are the blocks drawn in its diagram, not the ones drawn there only as the outside it
  // talks to (Checkout's diagram shows Orders, Notifications and Storage, the overview's blocks).
  const ownParts = (title: string, id: string): Set<string> | null => {
    const inner = toModels.get(`${title}/${id}`);
    if (!inner) return null;
    const around = new Set(toModels.get(title)?.elements.map((x) => x.id) ?? []);
    return new Set(inner.elements.filter((x) => !around.has(x.id) && x.kind !== 'external').map((x) => x.id));
  };
  const partsOf = (b: CodeBlockView) => {
    const parts = ownParts(b.diagram, b.id);
    if (!parts) return [];
    return [...v.blocks.values()].filter((p) => parts.has(p.id) && (p.files.length || p.since.length || p.hidden?.length));
  };
  const withParts = (b: CodeBlockView, parts: CodeBlockView[]): CodeBlockView => ({ ...b,
    files: [...b.files, ...parts.flatMap((p) => p.files)], since: [...b.since, ...parts.flatMap((p) => p.since)],
    commits: [...b.commits, ...parts.flatMap((p) => p.commits)].filter((c, i, all) => all.findIndex((x) => x.hash === c.hash) === i),
    hidden: [...(b.hidden ?? []), ...parts.flatMap((p) => p.hidden ?? [])] });
  for (const raw of touched) {
    const parts = partsOf(raw);
    const b = parts.length ? withParts(raw, parts) : raw;
    // Code a block had none of before is its first build (a design approved before any code, built
    // since), not code that moved past its design.
    const firstBuild = b.files.length > 0 && b.files.every((f) => f.status === 'A');
    if (writtenAfterTo(b)) rows.push({ b, look: OUT_OF_DATE, why: 'its code changed after this version was drawn' });
    else if (builtForTo(b) && !movedInDesign(moves, b.id) && !firstBuild) rows.push({ b, look: null, why: `built for ${cmpLabel(moments(cmpHistory()), cmp.to)}, after it was approved` });
    else if (seenByGhost(b)) rows.push({ b, look: null, why: 'its edits were already there when this Ghost draft was drawn' });
    else if (movedInDesign(moves, b.id) || firstBuild) rows.push({ b, look: null, ...(parts.length ? { why: `its parts changed too: ${parts.map((p) => p.name).join(', ')}` } : {}) });
    else if (drawnHere(b.diagram) && !writtenAfterTo(b)) rows.push({ b, look: null, why: 'Kiro read its code and kept its design' });
    // Looked at since the older moment and kept as it is (Looks the same, in the diagram's drift card), with
    // no code of it changed after: the review said nothing was out of date, Compare said Drift and trace was.
    // Its diagram drawn again by Kiro for a request in this range, the block left as it was, and none
    // of its code written after: Kiro read it and kept it. A run published twice, and only the
    // diagrams of the last publish counted (drawnHere); the rest read "Design out of date".
    else if (keptByKiro(b)) rows.push({ b, look: null, byKiro: true, why: 'its code changed, then Kiro read it and kept its design as it is' });
    // Taken from Kiro without the reviewer (acceptKiroAnswers): said as such, with Kiro's reason.
    else if (confirmedAfter(b)) {
      const c = confirmedAfter(b)!;
      if (c.kiro) rows.push({ b, look: null, byKiro: true, why: 'drift found, then Kiro read its code and found no update needed: accepted', ...(c.reason ? { note: `Kiro: “${c.reason}”` } : {}) });
      else rows.push({ b, look: null, why: `confirmed${c.by ? ` by ${c.by}` : ''}: its design still says what this code does` });
    }
    else { const k = kiroLineFor(b.name); rows.push({ b, look: OUT_OF_DATE, why: 'its code changed, its design did not', ...(k ? { note: `Kiro: “${k}”` } : {}) }); }
  }
  // A block that opens into its own diagram has its code in the blocks there: it was left out, and so
  // drawn faded as if nothing changed though most of the change was inside it (Sensors and estimation:
  // the rangefinder, the battery temperature, the gyro check). It gets a row of its own, its parts'
  // files gathered under it, and leads to its diagram.
  for (const [title, d] of toModels) for (const e of d.elements) {
    if (!mine(e.id) || touched.some((b) => b.id === e.id)) continue;
    const parts = ownParts(title, e.id);
    if (!parts) continue;
    const changed = [...v.blocks.values()].filter((b) => parts.has(b.id) && (b.files.length || b.since.length));
    if (!changed.length) continue;
    rows.push({
      b: { id: e.id, name: e.name, diagram: title, files: changed.flatMap((b) => b.files), since: changed.flatMap((b) => b.since), commits: changed.flatMap((b) => b.commits), hidden: changed.flatMap((b) => b.hidden ?? []) },
      look: null, inside: true, why: `its parts changed: ${changed.map((b) => b.name).join(', ')} (open it to see each)`,
    });
  }
  // Whether a block's Code, in any diagram of the newer version, names files the project has: then it
  // is built. The Layout engine's inner diagram, drawn from files that were all there, listed each of
  // its parts "not built yet: Generate builds it", and the Review page it borrows as context too.
  const project = Object.keys(codeMap?.files ?? {});
  const hasCode = (id: string) => [...toModels.values()].some((d) => d.elements.some((e) => e.id === id && e.code?.length && filesOf(e, project).length > 0));
  for (const id of [...designIds].filter((x) => !touched.some((b) => b.id === x))) {
    // Drawn from the code: a block reworded or added to describe code already there is built.
    if (drawnHere(diagramOf.get(id) ?? '') && !moves.gone.has(id)) continue;
    if (!moves.gone.has(id) && hasCode(id)) continue;
    const why = moves.added.has(id) ? 'new in the design, no code yet' : moves.gone.has(id) ? 'gone from the design, its code still there' : say('its design changed, its code did not', SPOOKY.phantom);
    rows.push({ b: { id, name: nm(id), diagram: diagramOf.get(id) ?? '', files: [], since: [], commits: [] }, look: NOT_BUILT, why });
  }
  if (!only && (v.outside.length || v.outsideSince.length)) {
    const commits = (r.commits ?? []).filter((c) => (c.files ?? []).some((f) => v.outside.some((o) => o.path === f)));
    rows.push({ b: { id: '', name: say('Code no block names', SPOOKY.wandering), diagram: '', files: v.outside, since: v.outsideSince, commits }, look: NOT_IN_DESIGN, why: 'add these files to a block’s Code' });
  }
  return rows;
}

/**
 * A block's row: what its design and its code did, in words; its files (each opens its diff below),
 * lines and commits (folded). One that needs a look carries ⚠, a bar down its edge and the reason.
 */
function codeBlockRow(b: CodeBlockView, r: CodeRange, designWhat: string[] | undefined, toLabel: string, design: string, code: string, look: string | null, note?: string, why?: string, inside?: boolean, byKiro?: boolean): HTMLElement {
  const label = b.name;
  // Each state marked by its symbol, its word and the shape of the bar down its edge (solid, dashed,
  // dotted, thin), its tint only on top: read the same by a reviewer who cannot tell the colours apart.
  const kind = look === OUT_OF_DATE ? 'ood' : look === NOT_BUILT ? 'unbuilt' : look === NOT_IN_DESIGN ? 'outside' : 'match';
  const wrap = elt('div', `codeBlockWrap ${kind}${look ? ' look' : ''}`);
  if (b.id) wrap.dataset['id'] = b.id;
  const row = elt('div', 'codeRow');
  const who = elt('div', 'codeWho');
  // Its name opens the block where it is drawn, in the review: a row said "Drift and trace" and gave no
  // way to the diagram it is in, where it waits for Accept or Ask again.
  const nameEl = elt('b', 'codeName', label);
  const home = b.diagram ? diagramFileOf(b.diagram) : undefined;
  if (home && b.id) {
    nameEl.classList.add('codeNameGo');
    nameEl.title = `Open ${b.diagram} at ${label}`;
    nameEl.addEventListener('click', () => { hideCmpPeek(); closeCompare(); openFile(home.name); selectElement(b.id); });
  }
  who.append(nameEl);
  const state = elt('span', `codeState ${kind}`, inside ? '↘ Changed inside' : `${look === NOT_BUILT ? '✎' : look ? '⚠' : '✓'} ${look ?? (byKiro ? 'Matches · Kiro checked' : 'Matches')}`);
  who.append(state);
  // A match Kiro settled (drift found, no update needed) says so; other matches need no words.
  if ((look || inside || byKiro) && why) who.append(elt('span', 'codeWhy', why));
  if (note) who.append(elt('span', 'codeNoteKiro', note));
  const wordKind = (w: string) => (/^(new|added)$/.test(w) ? 'plus' : /^(gone|deleted)$/.test(w) ? 'minus' : w === 'same' || w === '—' ? 'same' : 'moved');
  const word = (w: string, icon: string) => elt('span', `codeWord ${wordKind(w)}`, w === 'same' || w === '—' ? '— same' : `${icon} ${w}`);
  const files = elt('div', 'codeTabFiles');
  const diffs = elt('div', 'codeDiffs');
  const fileButton = (f: CodeFile, sinceTo: boolean) => {
    const btn = elt('button', `codeTabFile${sinceTo ? ' since' : ''}`);
    btn.type = 'button';
    btn.append(elt('span', 'codePath', f.path), elt('span', 'codeHow', sinceTo ? (f.when === 'later' ? `committed since ${toLabel}` : 'not committed') : f.status === 'A' ? 'added' : f.status === 'D' ? 'deleted' : f.status === 'R' ? `renamed from ${f.was}` : ''));
    btn.title = 'Show what changed in it';
    btn.addEventListener('click', () => toggleDiff(diffs, f, sinceTo ? r.to! : r.from!, sinceTo ? null : r.to!, b, label, designWhat));
    return btn;
  };
  for (const f of b.files) files.append(fileButton(f, false));
  for (const f of b.since) files.append(fileButton(f, true));
  if (!b.files.length && !b.since.length) files.append(elt('span', 'cmpMuted', look === NOT_BUILT ? 'no code yet: Generate builds it' : 'no code changed'));
  const lines = elt('div', '');
  if (b.files.length || b.since.length) {
    if (b.files.length) lines.append(linesText(b.files));
    if (b.since.length) { const s = linesText(b.since); s.classList.add('since'); lines.append(s); }
  } else lines.append(elt('span', 'cmpMuted', '—'));
  const commits = elt('div', 'codeCommits');
  if (b.commits.length) {
    const runs = commitRuns(b.commits);
    const first = runs[0]!;
    const say = first.length > 2 ? `${first.length}× ${first[0]!.subject.replace(/[\d.]+$/, '…')}` : `${first[0]!.hash.slice(0, 7)} ${first[0]!.subject}`;
    const more = b.commits.length - first.length;
    const d = elt('details', 'codeCommitFold');
    d.append(elt('summary', '', `${say} · ${first[0]!.author}${more ? ` · +${more}` : ''}`));
    d.append(commitList({ id: b.id, name: b.name, commits: b.commits }, 4));
    commits.append(d);
  } else commits.append(elt('span', 'cmpMuted', b.since.length ? (b.since.some((f) => f.when === 'later') ? 'since the version' : 'not committed') : '—'));
  row.append(who, word(design, '✎'), word(code, '</>'), files, lines, commits);
  wrap.append(row, diffs);
  return wrap;
}

/** One file's change, under its block's row: a unified diff, its first lines, and what to do with it. Clicked again, it closes. */
function toggleDiff(area: HTMLElement, f: CodeFile, from: string, to: string | null, b: CodeBlockView, label: string, designWhat: string[] | undefined, saidAbove = false): void {
  const open = [...area.querySelectorAll<HTMLElement>('.codeDiff')].find((x) => x.dataset['path'] === f.path && x.dataset['to'] === String(to));
  if (open) { open.remove(); return; }
  const box = elt('div', 'codeDiff');
  box.dataset['path'] = f.path;
  box.dataset['to'] = String(to);
  const head = elt('div', 'codeDiffHead');
  head.append(elt('code', '', f.path), elt('span', 'cmpMuted', `${from.slice(0, 7)} → ${to ? to.slice(0, 7) : 'now'}`));
  const body = elt('div', 'codeDiffBody', 'Reading…');
  const foot = elt('div', 'codeDiffFoot');
  const inEditor = elt('button', 'small codeAsk', 'Open in editor');
  inEditor.type = 'button';
  inEditor.title = 'The whole file at both versions, side by side, in the editor';
  inEditor.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/open-diff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, path: f.path, was: f.was }) });
      const r = await res.json() as { ok: boolean; hint?: string; command?: string };
      if (!r.ok) { if (r.command) void navigator.clipboard?.writeText(r.command).catch(() => undefined); toast(r.hint ?? 'could not open it'); }
    } catch { toast('no project server: the editor cannot be asked from here'); }
  });
  foot.append(inEditor);
  if (b.diagram && b.id) {
    const inDesign = elt('button', 'small', 'Show in design');
    inDesign.type = 'button';
    inDesign.title = 'The block in its diagram, both versions side by side, the code on the blocks';
    inDesign.addEventListener('click', () => { cmp.mode = 'side'; cmp.diagram = b.diagram; cmp.lit = `block:${b.id}`; cmp.tab = 'code'; drawCompare(); });
    foot.append(inDesign);
  }
  const k = kiroLineFor(label);
  const said = k ? `Design: “${k}”` : designWhat?.length ? `Design: ${designWhat.join(', ')} changed` : '';
  if (said && !saidAbove) foot.append(elt('span', 'codeDiffSaid', said));
  box.append(head, body, foot);
  area.append(box);
  void fetch('/api/code-diff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, path: f.path }) })
    .then((res) => res.json() as Promise<{ ok: boolean; lines?: string[]; more?: number; reason?: string }>)
    .then((r) => {
      body.replaceChildren();
      if (!r.ok) { body.append(elt('span', 'cmpMuted', r.reason ?? 'git could not show it')); return; }
      if (!r.lines?.length) { body.append(elt('span', 'cmpMuted', f.add === null ? 'A binary file: open it in the editor.' : 'No line changed (only its mode or name).')); return; }
      for (const line of r.lines) {
        const k = line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : line.startsWith('@@') ? 'hunk' : '';
        // "@@ -19,4 +19,5 @@ def price_basket(…)" read as where it is and in what: "line 19 · def price_basket(…)".
        const at = k === 'hunk' ? /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@\s*(.*)$/.exec(line) : null;
        body.append(elt('div', `codeLine ${k}`, at ? [`line ${at[1]}`, at[2]].filter(Boolean).join(' · ') : line || ' '));
      }
      if (r.more) body.append(elt('div', 'codeLine more', `${r.more} more line${r.more === 1 ? '' : 's'}: open it in the editor`));
    })
    .catch(() => { body.textContent = 'no project server to read git from'; });
}

/**
 * The Code tab's drawing, read as the Architecture tab is: the fill says what happened to a block's
 * code (amber: changed, green: all new, faded: no change), the same colours for the same meaning in
 * every tab; a badge in its corner says whether its design kept up (✓ changed with it, ⚠ code
 * changed and design did not, ✎ design changed and code did not), as the list beside it does; its
 * lines changed under it. Amber meant "design out of date" here and "changed" in Architecture, so a
 * changed block read as untouched white.
 */
function codeOnDiagram(svg: SVGSVGElement, v: CodeView, moves: DesignMoves): void {
  for (const old of svg.querySelectorAll('.codeBadge, .codeDelta')) old.remove();
  const nodes = [...svg.querySelectorAll<SVGGElement>('.node[data-id]')];
  const rows = codeRows(v, moves, new Set(nodes.map((g) => g.getAttribute('data-id')!)));
  const rowOf = new Map(rows.filter((x) => x.b.id).map((x) => [x.b.id, x] as const));
  const NS = 'http://www.w3.org/2000/svg';
  for (const g of nodes) {
    const id = g.getAttribute('data-id')!;
    const x = rowOf.get(id);
    const files = x ? [...x.b.files, ...x.b.since] : [];
    const allNew = x && x.b.files.length > 0 && x.b.files.every((f) => f.status === 'A');
    g.classList.toggle('codeNewCode', !!allNew);
    g.classList.toggle('codeChg', !!files.length && !allNew);
    g.classList.toggle('codeQuiet', !files.length && x?.look !== NOT_BUILT);
    if (!x) continue;
    const body = g.querySelector<SVGGraphicsElement>('.body');
    if (!body) continue;
    const bb = body.getBBox();
    // The badge: a round mark on the top-right corner, its symbol and its colour, its words on hover.
    const kind = x.look === OUT_OF_DATE ? 'ood' : x.look === NOT_BUILT ? 'unbuilt' : x.look === NOT_IN_DESIGN ? 'ood' : 'match';
    const badge = document.createElementNS(NS, 'g');
    badge.setAttribute('class', `codeBadge ${kind}`);
    badge.setAttribute('transform', `translate(${bb.x + bb.width},${bb.y})`);
    const title = document.createElementNS(NS, 'title');
    title.textContent = x.look ? `${x.look}${x.why ? `: ${x.why}` : ''}` : x.inside ? `Changed inside: ${x.why ?? 'open it'}` : x.byKiro ? `Matches: ${x.why}${x.note ? `. ${x.note}` : ''}` : 'Its design and its code changed together';
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('r', '10');
    const sym = document.createElementNS(NS, 'text');
    sym.setAttribute('text-anchor', 'middle');
    sym.setAttribute('dy', '4');
    sym.textContent = x.look === NOT_BUILT ? '✎' : x.look ? '!' : x.inside ? '↘' : '✓';
    badge.append(title, dot, sym);
    g.append(badge);
    // Its lines changed, in its corner.
    const { add, del } = linesOf(files);
    if (add || del) {
      const delta = document.createElementNS(NS, 'text');
      delta.setAttribute('class', 'codeDelta');
      // Inside its bottom-left corner: under it, lines arriving from below and the open pill ran over it.
      delta.setAttribute('x', String(bb.x + 8));
      delta.setAttribute('y', String(bb.y + bb.height - 4));
      delta.setAttribute('text-anchor', 'start');
      const part = (cls: string, text: string) => { const t = document.createElementNS(NS, 'tspan'); t.setAttribute('class', cls); t.textContent = text; return t; };
      if (add) delta.append(part('add', `+${add}`));
      if (add && del) delta.append(part('', ' '));
      if (del) delta.append(part('del', `−${del}`));
      g.append(delta);
    }
  }
}

/**
 * Beside the Code tab's drawing: this diagram's blocks whose code or design moved, those that need a
 * decision first; a block picked (here or on the drawing) shows its row, words, files, lines and
 * commits, its first file's diff open. Returns how to pick one from the drawing.
 */
function codePanel(panel: HTMLElement, v: CodeView, moves: DesignMoves, ms: Moment[], here: ReadonlySet<string>, svg: SVGSVGElement): (id: string) => void {
  const order = [OUT_OF_DATE, NOT_BUILT];
  const rank = (x: CodeRowItem) => (x.look ? order.indexOf(x.look) : 9);
  const rows = codeRows(v, moves, here).sort((p, q) => rank(p) - rank(q) || p.b.name.localeCompare(q.b.name));
  const nameOf = (id: string) => svg.querySelector(`.node[data-id="${CSS.escape(id)}"] text.label`)?.textContent ?? id;
  const light = (id: string | null) => { for (const g of svg.querySelectorAll('.node[data-id]')) g.classList.toggle('codePicked', g.getAttribute('data-id') === id); };
  const overview = () => {
    light(null);
    panel.replaceChildren();
    const head = elt('div', 'cmpCardHead');
    head.append(elt('b', '', 'Its code'), elt('span', 'cmpMuted', 'click a block, here or on the drawing'));
    panel.append(head);
    if (!rows.length) { panel.append(elt('div', 'cmpRow cmpMuted', 'No code changed in this diagram between these versions.')); return; }
    const list = elt('div', 'codePickList');
    for (const x of rows) {
      const kind = x.look === OUT_OF_DATE ? 'ood' : x.look === NOT_BUILT ? 'unbuilt' : 'match';
      const btn = elt('button', `codePick ${kind}`);
      btn.type = 'button';
      const n = x.b.files.length + x.b.since.length;
      const { add, del } = linesOf([...x.b.files, ...x.b.since]);
      const what = x.look ? x.look.toLowerCase() : [x.inside ? 'changed inside' : '', add ? `+${add}` : '', del ? `−${del}` : '', `${n} file${n === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
      btn.append(elt('span', `codeState ${kind}`, x.look === NOT_BUILT ? '✎' : x.look ? '⚠' : x.inside ? '↘' : '✓'), elt('b', '', x.b.name), elt('span', 'cmpMuted', what));
      btn.addEventListener('click', () => pick(x.b.id));
      list.append(btn);
    }
    panel.append(list);
  };
  const pick = (id: string) => {
    light(id);
    panel.replaceChildren();
    const back = elt('button', 'small codeBack', '← All blocks');
    back.type = 'button';
    back.addEventListener('click', overview);
    panel.append(back);
    const x = rows.find((r) => r.b.id === id);
    if (!x) { panel.append(elt('div', 'cmpRow cmpMuted', `${nameOf(id)}: its code and its design did not change between these versions.`)); return; }
    panel.append(codeBlockCard(x, v, moves, ms));
  };
  overview();
  return pick;
}

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|specs)\/|(^|\/)test_[^/]*$|_test\.[^/.]+$|\.(test|spec)\.[^/.]+$/i;
/** Files' changed functions, asked once per range while Compare is open (core/code-symbols.ts). */
const codeSymbols = new Map<string, Promise<Record<string, FileSymbols>>>();
function loadSymbols(from: string, to: string | null, paths: string[]): Promise<Record<string, FileSymbols>> {
  const key = `${from}..${to ?? 'now'}|${paths.join(',')}`;
  let p = codeSymbols.get(key);
  if (!p) {
    p = fetch('/api/code-symbols', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, paths }) })
      .then((r) => r.json() as Promise<{ ok: boolean; symbols?: Record<string, FileSymbols> }>)
      .then((r) => r.symbols ?? {})
      .catch(() => ({}));
    codeSymbols.set(key, p);
  }
  return p;
}

/**
 * A block's code between the two versions, in the Code tab's side panel, to be checked at a glance:
 * a verdict in words, one line of numbers, the design's reason once, then a row per file, the
 * biggest change first, each saying which functions it made new, changed or took out. Tests fold
 * into one row, build output is only counted, past five files the rest wait behind "+N more", and a
 * file's diff opens under its row when clicked. It listed every file with its raw diff open before,
 * __pycache__ first.
 */
function codeBlockCard(x: CodeRowItem, v: CodeView, moves: DesignMoves, ms: Moment[]): HTMLElement {
  const b = x.b, r = v.range;
  const kind = x.look === OUT_OF_DATE ? 'ood' : x.look === NOT_BUILT ? 'unbuilt' : x.look === NOT_IN_DESIGN ? 'outside' : 'match';
  const card = elt('div', `codeCard ${kind}`);
  if (b.id) card.dataset['id'] = b.id;
  const toLabel = cmpLabel(ms, cmp.to);

  // The verdict, in words.
  const head = elt('div', 'codeCardHead');
  const firstBuild = b.files.length > 0 && b.files.every((f) => f.status === 'A');
  const verdict = x.look ? `${x.look === NOT_BUILT ? '✎' : '⚠'} ${x.look}`
    : b.id && movedInDesign(moves, b.id) ? '✓ Design and code changed together' : firstBuild ? '✓ Built from its design' : '✓ Matches';
  head.append(elt('b', 'codeCardName', b.name), elt('span', `codeState ${kind}`, verdict));
  card.append(head);
  if (x.why) card.append(elt('div', 'codeCardWhy', x.why));

  // One line of numbers.
  const all = [...b.files.map((f) => ({ f, since: false })), ...b.since.map((f) => ({ f, since: true }))];
  const { add, del } = linesOf(all.map((y) => y.f));
  const facts = elt('div', 'codeCardFacts');
  const n = all.length;
  facts.append(elt('span', '', `${n} file${n === 1 ? '' : 's'}`));
  if (add) facts.append(elt('span', 'add', `+${add}`));
  if (del) facts.append(elt('span', 'del', `−${del}`));
  if (b.commits.length) facts.append(elt('span', '', `${b.commits.length} commit${b.commits.length === 1 ? '' : 's'}`));
  if (b.hidden?.length) facts.append(elt('span', 'quiet', `${b.hidden.length} build file${b.hidden.length === 1 ? '' : 's'} left out`));
  card.append(facts);

  // The design's reason, once.
  const k = kiroLineFor(b.name);
  const designWhat = b.id ? moves.changed.get(b.id) : undefined;
  // Kept to three lines; clicked, all of it.
  if (k) {
    const why = elt('div', 'codeCardReason');
    why.title = 'Click to read all of it';
    why.append(elt('b', '', 'Kiro '), `“${k}”`);
    why.addEventListener('click', () => why.classList.toggle('open'));
    card.append(why);
  }
  else if (designWhat?.length) card.append(elt('div', 'codeCardReason', `Design: ${designWhat.join(', ')} changed`));
  if (x.note && !k) card.append(elt('div', 'codeCardReason', x.note));

  // A row per file, the biggest change first; tests apart.
  const size = (f: CodeFile) => (f.add ?? 0) + (f.del ?? 0);
  const sorted = [...all].sort((p, q) => size(q.f) - size(p.f) || p.f.path.localeCompare(q.f.path));
  const sources = sorted.filter((y) => !TEST_PATH.test(y.f.path)), tests = sorted.filter((y) => TEST_PATH.test(y.f.path));
  const biggest = Math.max(1, ...all.map((y) => size(y.f)));
  const list = elt('div', 'codeCardFiles');
  const symbolSlots = new Map<string, HTMLElement>();
  const fileRow = (y: { f: CodeFile; since: boolean }) => {
    const f = y.f;
    const wrap = elt('div', `codeFileItem${y.since ? ' since' : ''}`);
    const btn = elt('button', 'codeFileRow');
    btn.type = 'button';
    btn.title = `${f.path}: show what changed in it`;
    const cut = f.path.lastIndexOf('/');
    const path = elt('span', 'codeFilePath');
    path.append(elt('span', 'dir', cut >= 0 ? f.path.slice(0, cut + 1) : ''), elt('span', 'base', f.path.slice(cut + 1)));
    const how = y.since ? (f.when === 'later' ? `committed since ${toLabel}` : 'not committed')
      : f.status === 'A' ? 'new file' : f.status === 'D' ? 'deleted' : f.status === 'R' ? `renamed from ${f.was}` : '';
    const syms = elt('span', 'codeSyms');
    if (how) syms.append(elt('span', `codeSym how${y.since ? ' since' : ''}`, how));
    symbolSlots.set(`${y.since ? 1 : 0}|${f.path}`, syms);
    const main = elt('span', 'codeFileMain');
    main.append(path, syms);
    const amount = elt('span', 'codeFileSize');
    const nums = elt('span', 'codeLines');
    if (f.add === null) nums.append(elt('span', 'cmpMuted', 'binary'));
    else { if (f.add) nums.append(elt('span', 'add', `+${f.add}`)); if (f.del) nums.append(elt('span', 'del', `−${f.del}`)); }
    // Five squares, as many lit as its share of the block's biggest change, green for added, red for removed.
    const bar = elt('span', 'codeSizeBar');
    const lit = f.add === null ? 0 : Math.max(1, Math.round((5 * size(f)) / biggest));
    const green = size(f) ? Math.round((lit * (f.add ?? 0)) / size(f)) : 0;
    for (let i = 0; i < 5; i++) bar.append(elt('i', i < green ? 'p' : i < lit ? 'm' : ''));
    amount.append(nums, bar);
    btn.append(main, amount);
    const diffs = elt('div', 'codeDiffs');
    btn.addEventListener('click', () => {
      btn.classList.toggle('open');
      toggleDiff(diffs, f, y.since ? r.to! : r.from!, y.since ? null : r.to!, b, b.name, designWhat, true);
    });
    wrap.append(btn, diffs);
    return wrap;
  };
  const SHOWN = 5;
  sources.slice(0, SHOWN).forEach((y) => list.append(fileRow(y)));
  const fold = (label: string, items: typeof all) => {
    const row = elt('div', 'codeFileGroup');
    const open = elt('button', 'small', 'Show');
    open.type = 'button';
    const under = elt('div', 'codeFileUnder');
    under.hidden = true;
    let drawn = false;
    open.addEventListener('click', () => {
      if (!drawn) { items.forEach((y) => under.append(fileRow(y))); drawn = true; void fillSymbols(); }
      under.hidden = !under.hidden;
      open.textContent = under.hidden ? 'Show' : 'Fold';
    });
    row.append(elt('span', '', label), open);
    list.append(row, under);
  };
  if (sources.length > SHOWN) {
    const rest = sources.slice(SHOWN);
    fold(`+${rest.length} more file${rest.length === 1 ? '' : 's'} · ${[linesOf(rest.map((y) => y.f)).add ? `+${linesOf(rest.map((y) => y.f)).add}` : '', linesOf(rest.map((y) => y.f)).del ? `−${linesOf(rest.map((y) => y.f)).del}` : ''].filter(Boolean).join(' ')}`, rest);
  }
  if (tests.length) {
    const t = linesOf(tests.map((y) => y.f));
    fold(`Tests · ${tests.length} file${tests.length === 1 ? '' : 's'}${t.add ? ` · +${t.add}` : ''}${t.del ? ` −${t.del}` : ''}`, tests);
  }
  if (b.hidden?.length) {
    const d = elt('details', 'codeFileHidden');
    d.append(elt('summary', '', `${b.hidden.length} build file${b.hidden.length === 1 ? '' : 's'} left out (build output or in .gitignore, committed all the same)`));
    for (const p of b.hidden.slice(0, 20)) d.append(elt('div', 'codeHiddenPath', p));
    list.append(d);
  }
  if (!all.length) list.append(elt('div', 'cmpMuted codeFileNone', x.look === NOT_BUILT ? 'No code yet: Generate builds it.' : 'No code changed.'));
  card.append(list);

  // The functions each file's change touched, filled in when git has answered.
  const fillSymbols = async () => {
    const asks: Array<[string, string | null, boolean]> = [[r.from!, r.to!, false], [r.to!, null, true]];
    for (const [from, to, since] of asks) {
      const paths = all.filter((y) => y.since === since && y.f.status !== 'D' && y.f.add !== null).map((y) => y.f.path)
        .filter((p) => symbolSlots.get(`${since ? 1 : 0}|${p}`)?.isConnected && !symbolSlots.get(`${since ? 1 : 0}|${p}`)!.dataset['filled']);
      if (!from || !paths.length) continue;
      const got = await loadSymbols(from, to, paths);
      for (const p of paths) {
        const slot = symbolSlots.get(`${since ? 1 : 0}|${p}`);
        const s = got[p];
        if (!slot || !s) continue;
        slot.dataset['filled'] = '1';
        for (const name of s.added) slot.append(elt('span', 'codeSym add', `+ ${name}`));
        for (const name of s.changed) slot.append(elt('span', 'codeSym chg', `~ ${name}`));
        for (const name of s.gone) slot.append(elt('span', 'codeSym gone', `− ${name}`));
      }
    }
  };
  requestAnimationFrame(() => void fillSymbols());

  // The commits, folded.
  if (b.commits.length) {
    const d = elt('details', 'codeCardCommits');
    d.append(elt('summary', '', `${b.commits.length} commit${b.commits.length === 1 ? '' : 's'} · ${[...new Set(b.commits.map((c) => c.author))].slice(0, 3).join(', ')}`));
    d.append(commitList({ id: b.id, name: b.name, commits: b.commits }, 4));
    card.append(d);
  }
  return card;
}

/** The commits behind the versions between the two moments compared, per block, newest first. */
function cmpCommits(): VersionCommits {
  const byBlock = new Map<string, BlockCommits>();
  const uncommitted = new Set<string>();
  for (const vs of Object.values(cmpHistory())) for (const v of vs) {
    if (v.at <= cmp.from || v.at > cmp.to || !v.commits) continue;
    for (const b of v.commits.blocks) {
      const have = byBlock.get(b.name) ?? { id: b.id, name: b.name, commits: [], more: 0 };
      for (const c of b.commits) if (!have.commits.some((x) => x.hash === c.hash)) have.commits.push(c);
      have.more = (have.more ?? 0) + (b.more ?? 0);
      byBlock.set(b.name, have);
    }
    for (const f of v.commits.uncommitted ?? []) uncommitted.add(f);
  }
  const blocks = [...byBlock.values()].map((b) => ({ ...b, commits: [...b.commits].sort((x, y) => y.date.localeCompare(x.date)) }));
  return { blocks, uncommitted: [...uncommitted] };
}

// ---------------------------------------------------------------- earlier versions

/**
 * Every version of a proposed diagram Kiro published (dev/history.mjs), so a reviewer can step
 * back to an earlier one, compare, and make it the proposal again if it was better. An earlier
 * version is shown read-only, laid over the same approved diagram the current one is, and laid
 * out by the same engines.
 */
interface Version { at: string; text: string; request?: string; why?: string; commits?: VersionCommits; head?: string; approved?: { by?: string; at: string; head?: string }; built?: { head: string; at: string }; confirmed?: { head: string; at: string; by?: string; kiro?: boolean; reason?: string }; outside?: boolean }
let projectHistory: Record<string, Version[]> = {};
/** The version in effect per diagram when Restore went back to an earlier one (dev/history.mjs). */
let historyCurrent: Record<string, string> = {};
/**
 * A version drawn read-only: an earlier one, or the one in effect while its changes are being
 * studied. `ghosts` are blocks the version removed, drawn faded where they were, with
 * `ghostLinks` (`from>to`) the links it removed; `change` is what it changed from the one before.
 */
let versionView: { name: string; index: number; at: string; file: OpenFile; ghosts: Set<string>; ghostLinks: Set<string>; change: VersionChange | null } | null = null;
/** "What this version changed" is open: it stays open while the reviewer steps through versions. */
let changesOpen = false;

/**
 * An earlier version's own arrangement, kept in this browser by version. Someone stepping back
 * to read an old design often wants a block moved to see it; that is theirs to do there, and
 * never moves anything in the latest diagram or its saved layout.
 */
const versionLayoutKey = (name: string, at: string) => `doppel.versionLayout.${name}@${at}`;
function saveVersionLayout(f: OpenFile, at: string): void {
  try { localStorage.setItem(versionLayoutKey(f.name, at), JSON.stringify({ ...f.layout, ...stubEntries(f.model, f.geometry) })); } catch { /* private window: for this visit only */ }
}
function savedVersionLayout(name: string, at: string): Layout | null {
  try { const t = localStorage.getItem(versionLayoutKey(name, at)); return t ? JSON.parse(t) as Layout : null; } catch { return null; }
}

/** The versions of a diagram: by its proposal's title while one is open, else by its own path,
 *  which is the title it was proposed under. An approved diagram still has its history. */
const historyKey = (f: OpenFile): string => f.proposedTitle ?? (f.platform ? 'platform' : targetOf(f));
const versionsOf = (f: OpenFile | undefined): Version[] => (f ? projectHistory[historyKey(f)] ?? [] : []);

/** The version the diagram on file is: the newest, unless Restore went back to an earlier one. */
function liveIndex(f: OpenFile): number {
  const versions = versionsOf(f);
  const at = historyCurrent[historyKey(f)];
  const i = at ? versions.findIndex((v) => v.at === at) : -1;
  return i >= 0 ? i : versions.length - 1;
}

const versionModel = (f: OpenFile, text: string): Model => (f.platform ? platformModel(parsePlatform(text)) : parse(text));

/** The code a block maps to. A subsystem block maps to none itself: its code is that of the
 *  blocks in the diagram it opens into, which is how a split is traced to where things went. */
function codeOfBlock(e: Model['elements'][number]): string[] {
  const real = (xs: string[] | undefined) => (xs ?? []).filter((p) => p.trim() && p.trim() !== '-');
  if (real(e.code).length || !e.detail) return real(e.code);
  const sub = state.files.find((x) => x.dialect === 'static' && archPath(x.name).rel.replace(/\.md$/i, '') === e.detail);
  return sub ? sub.model.elements.flatMap((x) => real(x.code)) : [];
}

/** What version `index` changed from the one before it; nothing for the first. */
/** A behaviour view's history title: its path, ending in .activity, .seq or .state. */
const isViewTitle = (t: string): boolean => /.(state|seq|activity)$/i.test(t);

function changeAt(f: OpenFile, index: number, now?: Model): VersionChange | null {
  if (!isDiagram(f)) return null; // a behaviour view's steps are no blocks
  const versions = versionsOf(f);
  if (index <= 0 || index >= versions.length) return null;
  return describeChange(versionModel(f, versions[index - 1]!.text), now ?? versionModel(f, versions[index]!.text), codeOfBlock);
}

/** Few enough blocks went that they can be drawn too without crowding the drawing, and not so
 *  many of the diagram that it was really reorganised (then "Moved" on the card says it better). */
const smallChange = (c: VersionChange, now: Model) =>
  c.removed.length <= Math.max(3, Math.round(now.elements.length * 0.3)) && c.removed.length * 2 <= now.elements.length - c.added.length + c.removed.length;

/**
 * Where a version's blocks go when it is shown, in the review or in Compare (drawnAsReviewed): the
 * arrangement it was given while shown before (Arrange, or blocks moved by hand) with its lettered
 * connectors; else, sharing most of its blocks with `anchor` (the drawing on screen before), those
 * places; else a fresh arrangement. Returns whether one was kept, which the engines then draw again.
 */
function arrangeVersion(view: OpenFile, name: string, at: string, anchor: Layout | null): boolean {
  const own = savedVersionLayout(name, at);
  const shared = !own && anchor ? view.model.elements.filter((e) => anchor[e.id]).length : 0;
  let kept = true;
  view.savedStubs = undefined;
  if (own) {
    const { layout, stubs } = splitStubs(own);
    view.layout = mergeLayout(view.model, layout); // a removed block shown for the first time gets a place
    view.savedStubs = stubs;
  } else if (anchor && shared >= Math.max(2, Math.ceil(view.model.elements.length * 0.6))) {
    view.layout = mergeLayout(view.model, anchor);
  } else {
    view.layout = arrangeFor(view.model, paneSize(), view.ports).layout;
    kept = false;
  }
  view.layoutDirty = kept;
  return kept;
}

/**
 * A version of a diagram as the review draws it: one answer for every view that shows one (the
 * review itself, Compare's sides, its drawing of a change in words only, the peek in its report), so
 * none can drift from the review. Each had laid out on its own, and each in turn showed the same
 * version with other places, other lines or without its connectors. The version the review shows is
 * its very drawing; another is arranged as the review arranges it when stepped back to
 * (arrangeVersion, from today's drawing) and drawn by the review's own layOut.
 */
const reviewDrawings = new Map<string, Promise<{ model: Model; layout: Layout; geometry?: Geometry }>>();
function drawnAsReviewed(f: OpenFile, moment: string, model: Model): Promise<{ model: Model; layout: Layout; geometry?: Geometry }> {
  const vs = versionsOf(f);
  const v = [...vs].reverse().find((x) => x.at <= moment);
  const live = !v || vs[liveIndex(f)]?.at === v.at;
  const shape = (m: Model) => `${m.elements.map((e) => e.id).sort().join(',')}|${m.links.map((l) => `${l.from}>${l.to}:${l.label ?? ''}`).sort().join(';')}`;
  const drawn = f.platform ? model : withSharedBlocks(model, f.ports, true);
  if (live && f.geometry && !f.pending && shape(model) === shape(f.model)) return Promise.resolve({ model: drawn, layout: f.layout, geometry: f.geometry });
  const key = `${f.name}|${v?.at ?? 'live'}|${layoutRound}|${shape(model)}|${JSON.stringify(f.layout)}|${v ? JSON.stringify(savedVersionLayout(f.name, v.at)) : ''}`;
  const hit = reviewDrawings.get(key);
  if (hit) return hit;
  const view: OpenFile = { ...f, model, editable: false, geometry: undefined, layoutDirty: false, pending: true, better: undefined };
  let kept: boolean;
  if (live || !v) {
    view.layout = mergeLayout(model, f.layout);
    view.savedStubs = f.savedStubs;
    view.layoutDirty = kept = Object.keys(f.layout).length > 0;
    // The review's own places, the blocks a proposal takes out left out: never laid out afresh. With
    // them gone the scorer found another arrangement "clearly better" and took it, and Compare drew the
    // parking gate's overview left to right where the review drew it top-down.
    view.byEngine = false;
    view.base = undefined;
  } else kept = arrangeVersion(view, f.name, v.at, f.layout);
  const p = layOut(view, layoutRound, !kept).then(() => ({ model: drawn, layout: view.layout, ...(view.geometry ? { geometry: view.geometry } : {}) }));
  reviewDrawings.set(key, p);
  return p;
}

function showVersion(f: OpenFile, index: number): void {
  const versions = versionsOf(f);
  if (index < 0 || index >= versions.length || (index === liveIndex(f) && !changesOpen)) { versionView = null; draw(); return; }
  const text = versions[index]!.text;
  // What was on screen, so that the blocks it shares with this version stay where the eye left them.
  const before = shown();
  const view: OpenFile = { ...f, editable: false, geometry: undefined, layoutDirty: false, pending: true, better: undefined };
  if (f.platform) {
    view.platform = parsePlatform(text);
    syncPlatform(view);
  } else if (!isDiagram(f)) {
    // A behaviour view is drawn from its text, as it was then.
    view.text = text;
  } else {
    // A version is the whole diagram as it was proposed (dev/history.mjs), so it is drawn by
    // itself: laid over today's approved diagram, it would show blocks of two designs at once.
    view.model = parse(text);
  }
  const change = changeAt(f, index, view.model);
  // While its changes are studied, a small change also draws what it removed, faded. After a
  // reorganisation that would double the drawing; the card says where those blocks went.
  const ghosts = new Set<string>(), ghostLinks = new Set<string>();
  if (changesOpen && change && !f.platform && smallChange(change, view.model)) {
    // Ones the version itself marks as taken out are drawn already, faded.
    const drawn = new Set(view.model.elements.map((e) => e.id));
    const extra = change.removed.filter((e) => !drawn.has(e.id));
    view.model = { ...view.model, elements: [...view.model.elements, ...extra], links: [...view.model.links] };
    for (const e of extra) ghosts.add(e.id);
    const there = new Set(view.model.elements.map((e) => e.id));
    for (const l of change.linksRemoved) {
      if (!there.has(l.from) || !there.has(l.to)) continue;
      view.model.links.push({ ...l, proposed: true });
      ghostLinks.add(`${l.from}>${l.to}`);
    }
  }
  const at = versions[index]!.at;
  const kept = arrangeVersion(view, f.name, at, before?.name === f.name && isDiagram(before) ? before.layout : null);
  versionView = { name: f.name, index, at, file: view, ghosts, ghostLinks, change };
  state.selected = null;
  draw();
  // Laid out by the engines, or kept as it was: arranged by hand, or the blocks it shares with
  // the drawing before left in place, which is how the eye follows what moved and what is new.
  void layOut(view, layoutRound, !kept).then(() => {
    if (versionView?.file !== view) return;
    draw();
    if (changesOpen) flashChanges();
  });
}

function drawVersionNav(f: OpenFile | undefined): void {
  const versions = versionsOf(f);
  const nav = $('#versionNav');
  if (versionView && versionView.name !== f?.name) { versionView = null; changesOpen = false; }
  nav.hidden = versions.length < 2;
  if (nav.hidden) { changesOpen = false; return; }
  const live = liveIndex(f!);
  const index = versionView ? versionView.index : live;
  const older = !!versionView && index !== live;
  const at = new Date(versions[index]!.at);
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  // Short where it sits, in the header: "2/3", the time for one that is not in effect, and
  // "current" when Restore went back (so 4/4 is not taken for the one in effect).
  const restored = live < versions.length - 1;
  $('#verLabel').textContent = `${index + 1}/${versions.length}${older ? ` · ${time}` : ''}${index === live && restored ? ' · current' : ''}`;
  $('#verLabel').title = `Version ${index + 1} of ${versions.length}, ${at.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
    + (index === live ? ', the one in effect' : ', not in effect: Restore makes it the architecture again');
  nav.classList.toggle('older', older);
  ($('#btnVerPrev') as HTMLButtonElement).disabled = index === 0;
  ($('#btnVerNext') as HTMLButtonElement).disabled = index === versions.length - 1;
  $('#btnVerChanges').classList.toggle('on', changesOpen);
  $('#btnVerUse').hidden = !older;
  // A behaviour view's versions are only stepped through: it has no blocks for Changes to list, and
  // Kiro draws it from the code, so Restore would only be undone by the next drawing.
  if (!isDiagram(f!)) { $('#btnVerChanges').hidden = true; $('#btnVerUse').hidden = true; }
  else $('#btnVerChanges').hidden = false;
}

$('#btnVerPrev').addEventListener('click', () => {
  const f = active();
  if (f) showVersion(f, (versionView ? versionView.index : liveIndex(f)) - 1);
});
$('#btnVerNext').addEventListener('click', () => {
  const f = active();
  if (f) showVersion(f, (versionView ? versionView.index : liveIndex(f)) + 1);
});

/**
 * Back to the version on screen: it becomes the approved diagram again. Nothing is added to the
 * history, which marks it as the one in effect; the later versions stay, to step forward to.
 */
$('#btnVerUse').addEventListener('click', async () => {
  const f = active();
  const versions = f ? versionsOf(f) : [];
  const v = f && versionView ? versions[versionView.index] : undefined;
  if (!f || !v) return;
  const n = versions.indexOf(v) + 1;
  const ok = await askConfirm({
    title: `Go back to version ${n} of ${f.label}?`,
    sections: [
      { head: 'This replaces', items: ['The diagram as it is now'] },
      { head: 'Kept', items: ['The later versions, to come back to'] },
    ],
    note: 'Code is not changed. Blocks whose design then differs from their code show in Generate.',
    confirm: `Use version ${n}`,
  });
  if (!ok) return;
  try {
    const res = await fetch('/api/history/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: historyKey(f), at: v.at }) });
    const r = await res.json() as { ok: boolean; error?: string };
    if (!r.ok) { toast(r.error ?? 'that version could not be restored'); return; }
    versionView = null;
    await reloadProject(false);
    toast(`version ${n} is the architecture again`);
  } catch { toast('no project server: versions cannot be restored here'); }
});

/** Blocks a version added (green) and changed (amber), flashed for a few seconds. */
function flashChanges(only?: string): void {
  const c = versionView?.change;
  if (!c) return;
  const flash = (id: string, kind: 'new' | 'changed' | 'gone') => {
    for (const g of svg.querySelectorAll<SVGGElement>(`.node[data-id="${CSS.escape(id)}"]`)) {
      g.classList.remove('flashNew', 'flashChanged', 'flashGone');
      void g.getBoundingClientRect(); // restart the animation
      g.classList.add(kind === 'new' ? 'flashNew' : kind === 'gone' ? 'flashGone' : 'flashChanged');
      setTimeout(() => g.classList.remove('flashNew', 'flashChanged', 'flashGone'), 3200);
    }
  };
  if (only) { flash(only, c.added.includes(only) ? 'new' : versionView!.ghosts.has(only) ? 'gone' : 'changed'); return; }
  c.added.forEach((id) => flash(id, 'new'));
  c.changed.forEach((x) => flash(x.id, 'changed'));
}

/** While the changes are studied, the blocks and links a version added, changed or removed
 *  stay marked; render sets each element's classes afresh, so this follows every paint. */
function markChanges(f: OpenFile): void {
  const v = versionView?.file === f && changesOpen ? versionView : null;
  const added = new Set(v?.change?.added ?? []), changed = new Set(v?.change?.changed.map((x) => x.id) ?? []);
  const newLinks = new Set(v?.change?.linksAdded.map((l) => `${l.from}>${l.to}`) ?? []);
  for (const g of svg.querySelectorAll<SVGGElement>('.node[data-id]')) {
    const id = g.getAttribute('data-id')!;
    g.classList.toggle('ghost', !!v?.ghosts.has(id));
    g.classList.toggle('isNew', added.has(id));
    g.classList.toggle('isChanged', changed.has(id));
  }
  for (const p of svg.querySelectorAll<SVGPathElement>('path.link[data-ends]')) {
    const ends = (p.getAttribute('data-ends') ?? '').split(' ').filter(Boolean);
    p.classList.toggle('ghost', !!v && ends.length > 0 && ends.every((k) => v.ghostLinks.has(k)));
    p.classList.toggle('isNew', ends.some((k) => newLinks.has(k)));
  }
}

/** The version on screen without the removed blocks drawn for comparison: what it counts as. */
function withoutGhosts(v: NonNullable<typeof versionView>): OpenFile {
  if (!v.ghosts.size) return v.file;
  const m = v.file.model;
  return { ...v.file, model: { ...m, elements: m.elements.filter((e) => !v.ghosts.has(e.id)), links: m.links.filter((l) => !v.ghostLinks.has(`${l.from}>${l.to}`)) } };
}

/**
 * "What this version changed", read as a reviewer asks it: what it was for (the request, and
 * Kiro's reason), the requirements it delivers, where blocks went, then what is new, changed
 * and gone. Every block named in it is a button that picks it out on the canvas.
 */
function drawChangeCard(f: OpenFile | undefined): void {
  const box = $('#changeBox');
  box.replaceChildren();
  const v = versionView && f && versionView.name === f.name ? versionView : null;
  const versions = versionsOf(f);
  box.hidden = !changesOpen || !v || versions.length < 2;
  if (box.hidden || !v || !f) return;
  const version = versions[v.index]!;
  const now = withoutGhosts(v).model;
  const before = v.index > 0 ? versionModel(f, versions[v.index - 1]!.text) : null;
  const nameOf = (id: string) => now.elements.find((e) => e.id === id)?.name ?? v.change?.removed.find((e) => e.id === id)?.name ?? id;
  const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const block = (id: string, drawn = true) => {
    const b = mk('button', 'chgBlock', nameOf(id));
    b.type = 'button';
    if (!drawn) { b.disabled = true; b.title = 'Not drawn: this version reorganised the diagram'; return b; }
    b.title = 'Show it on the diagram';
    b.addEventListener('click', () => { state.selected = id; draw(); flashChanges(id); });
    return b;
  };
  const list = (ids: string[], drawn = true) => {
    const out = mk('span', 'chgList');
    ids.forEach((id, i) => { if (i) out.append(', '); out.append(block(id, drawn)); });
    return out;
  };
  const section = (title: string, ...rows: HTMLElement[]) => {
    if (!rows.length) return;
    const s = mk('div', 'chgSection');
    s.append(mk('div', 'chgTitle', title), ...rows);
    box.append(s);
  };

  const head = mk('div', 'chgHead');
  const when = new Date(version.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  head.append(mk('b', '', v.index ? `What version ${v.index + 1} changed` : 'Version 1: where it started'),
    mk('span', 'chgWhen', v.index ? `from version ${v.index} · ${when}` : when));
  const close = mk('button', 'chgClose', '×');
  close.type = 'button';
  close.title = 'Close';
  close.addEventListener('click', () => $('#btnVerChanges').click());
  head.append(close);
  box.append(head);

  if (version.why) {
    const why = mk('div', 'chgWhy');
    why.append(mk('span', 'chgWho', version.outside ? 'Doppelgeist' : 'Kiro'), version.why);
    box.append(why);
  }
  if (version.request) {
    const ask = mk('div', 'chgAsk');
    ask.title = version.request;
    ask.append(mk('span', 'chgWho', 'Asked'), version.request);
    box.append(ask);
  }

  if (!before || !v.change) {
    const reqs = [...new Set(now.elements.flatMap((e) => e.req))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    box.append(mk('div', 'chgRow', `${now.elements.length} blocks${reqs.length ? `, serving ${reqs.join(', ')}` : ''}. Step ▶ to see what each later version changed.`));
    return;
  }
  const c = v.change;
  const drawnGone = v.ghosts.size > 0;

  section('Delivers', ...c.delivers.map((r) => {
    const row = mk('div', 'chgRow');
    const chip = mk('span', 'chgReq', r.id);
    if (r.text) chip.title = r.text;
    const words = mk('span', 'chgReqText', r.text || 'not stated');
    words.title = r.text;
    row.append(chip, words);
    if (r.blocks.length) { const serves = mk('span', 'chgServes'); serves.append(mk('span', 'chgArrow', '→ '), list(r.blocks)); row.append(serves); }
    return row;
  }), ...c.drops.map((r) => {
    const row = mk('div', 'chgRow chgDrop');
    row.append(mk('span', 'chgReq', r.id), mk('span', 'chgReqText', `no block serves it any more${r.text ? `: ${r.text}` : ''}`));
    return row;
  }));

  // Kept by id, worded differently: a period, a limit, a rule. The words that changed are the news.
  const wordingRow = (label: HTMLElement, w: { was: string; now: string }) => {
    const row = mk('div', 'chgRow chgWording');
    row.append(label, mk('span', 'chgWas', w.was), mk('span', 'chgArrow', '→'), mk('span', 'chgNow', w.now));
    return row;
  };
  section('Reworded', ...c.reworded.map((r) => wordingRow(mk('span', 'chgReq', r.id), r)));

  const removedByName = new Map(c.removed.map((e) => [e.name, e.id] as const));
  section('Moved', ...c.folds.map((fo) => {
    const row = mk('div', 'chgRow');
    row.append(list(fo.from.map((n) => removedByName.get(n) ?? n), drawnGone), mk('span', 'chgArrow', '→'), block(fo.into));
    if (fo.by !== 'code') row.append(mk('span', 'chgHint', fo.by === 'name' ? 'named in its responsibility' : 'by requirements'));
    row.title = fo.by === 'code' ? 'Their code is now part of it' : fo.by === 'name' ? 'Its responsibility names them' : 'It serves every requirement they did';
    return row;
  }));

  const folded = new Set(c.folds.flatMap((fo) => fo.from));
  const targets = new Set(c.folds.map((fo) => fo.into));
  const fresh = c.added.filter((id) => !targets.has(id));
  const gone = c.removed.filter((e) => !folded.has(e.name));
  const rows: HTMLElement[] = [];
  if (fresh.length) { const r = mk('div', 'chgRow'); r.append(mk('span', 'chgTag new', 'New'), list(fresh)); rows.push(r); }
  for (const x of c.changed) {
    const r = mk('div', 'chgRow');
    r.append(mk('span', 'chgTag changed', 'Changed'), block(x.id), mk('span', 'chgHint', x.what.join(', ')));
    rows.push(r);
    if (x.said) { const w = wordingRow(mk('span', 'chgIndent', ''), x.said); rows.push(w); }
  }
  if (gone.length) { const r = mk('div', 'chgRow'); r.append(mk('span', 'chgTag gone', 'Gone'), list(gone.map((e) => e.id), drawnGone)); rows.push(r); }
  if (c.linksAdded.length || c.linksRemoved.length) {
    const r = mk('div', 'chgRow chgLinks');
    const say = (l: { from: string; to: string; label: string }) => `${nameOf(l.from)} → ${nameOf(l.to)}${l.label ? `: ${l.label}` : ''}`;
    r.textContent = [c.linksAdded.length ? `${c.linksAdded.length} new link${c.linksAdded.length > 1 ? 's' : ''}` : '', c.linksRemoved.length ? `${c.linksRemoved.length} gone` : ''].filter(Boolean).join(', ');
    r.title = [...c.linksAdded.map((l) => `+ ${say(l)}`), ...c.linksRemoved.map((l) => `− ${say(l)}`)].join('\n');
    rows.push(r);
  }
  section('Blocks', ...rows);
  if (c.removed.length && !drawnGone) box.append(mk('div', 'chgNote', 'Removed blocks are not drawn: this version reorganised the diagram. "Moved" says where they went.'));
  if (!c.delivers.length && !c.drops.length && !c.reworded.length && !c.folds.length && !rows.length) box.append(mk('div', 'chgRow', 'No block changed: only the layout or wording of lines.'));
}

$('#btnVerChanges').addEventListener('click', () => {
  const f = active();
  if (!f) return;
  const index = versionView ? versionView.index : liveIndex(f);
  changesOpen = !changesOpen;
  // Drawn again either way: with what it removed, or back without.
  if (!changesOpen && index === liveIndex(f)) { versionView = null; draw(); return; }
  showVersion(f, index);
});

// ---------------------------------------------------------------- compare

/**
 * Compare: two moments of the design, full screen. The report says what changed across every
 * diagram: what was asked and Kiro's reason, the requirements word by word, who serves each before
 * and after, what each diagram changed. Side by side draws one diagram at both moments with its
 * requirements row by row. Both start from the baseline, the moment the team compares against
 * (dev/history.mjs), kept in the project.
 */
let historyBaseline: { at: string } | null = null;
type CmpPart = 'commits' | 'req' | 'design' | 'code';
type CmpDrawn = { model: Model; layout: Layout; geometry?: Geometry; ctx: Context | null; svg: SVGSVGElement; marks: () => void; fitted?: { x: number; y: number; w: number; h: number };
  /** A behaviour view, drawn as the review draws it (renderDynamic), not as a component diagram. */
  view?: { dialect: 'activity' | 'seq' | 'state'; text: string; pinned: Layout } };
const cmp = {
  mode: 'report' as 'report' | 'side', from: '', to: '', diagram: '', tab: 'both' as 'arch' | 'both' | 'req' | 'code',
  /** The parts of What changed folded away (blocks, links), kept while Compare is open. */
  whatFolded: new Set<string>(),
  onlyChanged: true, showSame: false, reqScope: 'diagram' as 'diagram' | 'all', lit: null as string | null, round: 0, drawn: [] as CmpDrawn[],
  /** The report's four parts, each a summary in the grid; the one opened full width under it, or none. */
  reportTab: null as CmpPart | null,
  /** The part just opened: it and what it opened pulse once, so the eye goes from one to the other. */
  pulse: null as CmpPart | null,
  /** A commit a link in Kiro's reason asked for, opened once the Code tab has drawn it. */
  focusCommit: null as string | null,
  /** One zoom and one offset for both sides, in diagram units: both are drawn on the same layout, so
   *  the same offset shows the same part of the design on each. */
  view: { zoom: 1, panX: 0, panY: 0 },
};

/**
 * How a version came about, from what was recorded with it: mapped from the code as it was, designed
 * first and then built, or found in the code and then drawn (Doppelgeist saw the code change and asked Kiro
 * to update the diagrams). Doppelgeist's own requests say which; failing one, Kiro's reason does.
 */
type Origin = 'mapped' | 'designed' | 'code' | 'outside' | 'approved';
const ORIGIN: Record<Origin, { words: string; icon: string }> = {
  mapped: { words: 'mapped from the code', icon: '<path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3z"/><path d="M9 4v13M15 7v13"/>' },
  designed: { words: 'designed first, then built', icon: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>' },
  code: { words: 'found in the code, then drawn', icon: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>' },
  approved: { words: 'approved', icon: '<path d="M5 12.5l4.5 4.5L19 7.5"/>' },
  outside: { words: 'changed outside Doppelgeist', icon: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>' },
};
const isUpdateRequest = (r: string) => /^The code has changed since/i.test(r);
const isMapRequest = (r: string) => /^Map the architecture of this project/i.test(r);
function originOf(vs: readonly Recorded[]): Origin {
  if (vs.some((v) => v.outside)) return 'outside';
  const req = vs.map((v) => v.request).find(Boolean) ?? '', why = vs.map((v) => v.why).find(Boolean) ?? '';
  if (isUpdateRequest(req) || /\bup to date with\b[^.]*\bcode\b/i.test(why)) return 'code';
  if (isMapRequest(req) || /^Maps?\b/.test(why)) return 'mapped';
  // Designed first: asked for in words, or built since. With nothing recorded about it (the bakery's
  // diagrams drawn inside its blocks), it was called "designed first, then built", which it was not.
  if (req || why || vs.some((v) => v.built)) return 'designed';
  return 'approved';
}
function originIcon(o: Origin, cls = 'cmpOriginIcon'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ORIGIN[o].icon;
  return svg;
}
/** The versions recorded at a moment, one per diagram it changed. */
const versionsAt = (m: Moment): Recorded[] => {
  const vs = cmpHistory();
  return m.titles.map((t) => [...(vs[t] ?? [])].reverse().find((v) => v.at <= m.at)).filter((v): v is Recorded => !!v);
};

/** Who approved a moment's versions: the names recorded with them, each once. */
const approverOf = (vs: readonly Recorded[]): string => [...new Set(vs.map((v) => v.approved?.by).filter((b): b is string => !!b))].join(', ');

/** A version in a few words: Kiro's reason up to its first colon or bracket ("Adds the GCS command link"). */
function shortReason(reason: string): string {
  // A reason with a line per block starts with one on the whole change: that one.
  const why = reason.split(/\r?\n/).find((l) => l.trim()) ?? reason;
  const cut = why.search(/[:(;]|\. /);
  const s = (cut > 12 ? why.slice(0, cut) : why).trim().replace(/[,.]$/, '');
  return s.length > 56 ? `${s.slice(0, 54).replace(/\s+\S*$/, '')}…` : s;
}

/** The recorded versions of the component diagrams (the platform has no requirements to compare). */
const cmpHistory = (): Record<string, Recorded[]> => {
  const all = Object.entries(historyForCompare()).filter(([t, vs]) => t !== 'platform' && vs.length > 0 && !isPlatformText(vs[0]!.text));
  // Approvals are kept in this project: a diagram none of them has yet is new, its records drafts.
  const kept = all.some(([, vs]) => vs.some((v) => v.approved));
  return oneProposed(Object.fromEntries(all.map(([t, vs]) => [t, approvedVersions(vs, waitingFor(t), kept)] as const).filter(([, vs]) => vs.length > 0)));
};

/**
 * Whether Kiro's proposal for this diagram still waits for review, in proposals.md. Not anything
 * pending: an approved diagram edited outside Doppelgeist has changes to review too, and with them the
 * rejected update stood on as "proposed" (project 22, step 10).
 */
const waitingFor = (title: string): boolean =>
  state.files.some((f) => isDiagram(f) && !f.platform && !f.draft && targetOf(f).replace(/.md$/i, '') === title && !!f.proposedBy && pendingCount(f.model) > 0);

/**
 * Everything Kiro published since the last approval is one next version (docs/version-rules.html),
 * whichever diagrams each publish changed: its moment is the newest publish, and each diagram is
 * there as its newest draft. Taken diagram by diagram, the bakery's overview, last changed at
 * 10:07 PM, stood as a proposed v3 and its parts, changed again the next day, as a proposed v4, the
 * same evening's drafts listed under both and the From and To marks shown twice.
 */
function oneProposed(h: Record<string, Recorded[]>): Record<string, Recorded[]> {
  const proposed = Object.values(h).flatMap((vs) => vs.filter((v) => v.proposed));
  if (proposed.length < 2) return h;
  // Only approvals keep drafts apart: an unapproved Ghost draft took the place of one, and split Kiro's.
  const at = proposed.map((v) => v.at).sort().pop()!;
  // Only when every draft is after every approval: one approved since a draft leaves them apart.
  const lastApproved = Object.values(h).flatMap((vs) => vs.filter((v) => v.approved).map((v) => v.at)).sort().pop() ?? '';
  if (proposed.some((v) => v.at < lastApproved)) return h;
  return Object.fromEntries(Object.entries(h).map(([t, vs]) => [t, vs.map((v) => (v.proposed && v.at !== at ? { ...v, at } : v))]));
}

/** Every recording of the component diagrams, drafts included: the design at a draft is read from here. */
const cmpAll = (): Record<string, Recorded[]> =>
  Object.fromEntries(Object.entries(historyForCompare()).filter(([t, vs]) => t !== 'platform' && vs.length > 0 && !isPlatformText(vs[0]!.text)));

/**
 * The drafts of each version (docs/version-rules.html): while a design is brainstormed, each
 * proposal Kiro publishes is a draft of the next version, numbered in order; the one approved is
 * that version (the last draft). Keyed by the moment of the version they lead to, the proposal
 * shown included. A history from before approvals were kept has none.
 */
interface Draft { at: string; titles: string[]; n: number; of: string; why?: string }
let cmpDrafts = new Map<string, Draft[]>();
const draftLabels = new Map<string, string>();
const draftOf = (at: string): Draft | undefined => [...cmpDrafts.values()].flat().find((d) => d.at === at);
const isDraft = (at: string) => !!draftOf(at);
/** Recorded this close together, diagrams are one proposal (one publish), before each was stamped at once. */
const ONE_PUBLISH_MS = 5_000;
function indexDrafts(ms: Moment[]): void {
  const pendingOf = new Map<string, { at: string; title: string; why?: string }[]>();
  const shown = cmpHistory();
  for (const [title, vs] of Object.entries(cmpAll())) {
    if (!vs.some((v) => v.approved)) continue;
    let pending: Recorded[] = [];
    for (const v of vs) {
      if (v.ghost) continue;
      if (!(shown[title] ?? []).some((x) => x.at === v.at)) { pending.push(v); continue; }
      const m = ms.find((x) => x.titles.includes(title) && versionsAt(x).some((y) => y.at === v.at));
      if (m && pending.length) pendingOf.set(m.at, [...(pendingOf.get(m.at) ?? []), ...pending.map((d) => ({ at: d.at, title, ...(d.why ? { why: d.why } : {}) }))]);
      pending = [];
    }
    // A diagram whose newest draft stands in the next version at that version's moment (oneProposed):
    // its drafts, that one included, are drafts of that version.
    const next = ms.find((x) => versionsAt(x).some((y) => y.proposed));
    // Only drafts before it lead to it: Kiro's update, rejected, came after the edit made outside
    // Doppelgeist that now stands as the next version, and was listed as its "draft 1".
    const before = next ? pending.filter((d) => d.at <= next.at) : [];
    if (next && before.length) pendingOf.set(next.at, [...(pendingOf.get(next.at) ?? []), ...before.map((d) => ({ at: d.at, title, ...(d.why ? { why: d.why } : {}) }))]);
  }
  // One proposal is one draft of the whole design, however many of its diagrams it changed: the
  // others are carried as they were (designAt), so every diagram moves up with each prompt.
  const out = new Map<string, Draft[]>();
  draftLabels.clear();
  // One publish is one draft, of the first version after it: Kiro's update of the overview and Rides,
  // rejected, was listed under v2 for the one and under v3, when Rides was first approved, for the
  // other, twice "v3 · draft 1" at the same time, and only the first could be picked.
  const taken = new Set<string>();
  for (const [at] of [...pendingOf].sort(([a], [b]) => a.localeCompare(b))) {
    const list = pendingOf.get(at)!.filter((d) => ![...taken].some((t) => Math.abs(Date.parse(t) - Date.parse(d.at)) < ONE_PUBLISH_MS));
    for (const d of pendingOf.get(at)!) taken.add(d.at);
    pendingOf.set(at, list);
  }
  for (const [at, list] of pendingOf) {
    if (!list.length) continue;
    list.sort((a, b) => a.at.localeCompare(b.at));
    const drafts: Draft[] = [];
    for (const p of list) {
      const last = drafts[drafts.length - 1];
      if (last && Date.parse(p.at) - Date.parse(last.at) < ONE_PUBLISH_MS) {
        last.at = p.at; // the draft's moment is its last diagram's, so designAt finds them all
        if (!last.titles.includes(p.title)) last.titles.push(p.title);
        last.why ??= p.why;
        continue;
      }
      drafts.push({ at: p.at, titles: [p.title], n: drafts.length + 1, of: at, ...(p.why ? { why: p.why } : {}) });
    }
    const v = versionNo(ms, ms.findIndex((m) => m.at === at));
    for (const d of drafts) draftLabels.set(d.at, `v${v} · draft ${d.n}`);
    out.set(at, drafts);
  }
  cmpDrafts = out;
}

/**
 * A version is an approved design (docs/version-rules.html): Kiro's drafts before approval are not
 * versions. The approved ones, then the newest draft after the last approval, once, marked
 * proposed. A history from before approvals were kept (none marked) is shown as it is.
 */
function approvedVersions(vs: readonly Recorded[], waiting = true, kept = false): Recorded[] {
  // A history from before approvals were kept: every record is a version. Only when the project kept
  // none: a diagram Kiro proposes new (Rides, split out of the bike share) has no approval yet, and was
  // listed as an approved v2, with Compare reading its code as a version's.
  if (!vs.some((v) => v.approved) && !kept) return [...vs];
  const approved = vs.filter((v) => v.approved);
  const last = approved[approved.length - 1]?.at ?? '';
  // A Ghost draft is not Kiro's proposal: it comes after it, its own moment, and leaves the proposal shown.
  // Kiro's draft is the proposal only while one still waits: rejected (proposals.md emptied), the review
  // said nothing was pending and Compare still listed it as "v2 · proposed" (project 22, step 10). An
  // edit made outside Doppelgeist is shown whether or not anything waits.
  const pending = [...vs].reverse().find((v) => !v.approved && !v.ghost && v.at > last && (waiting || v.outsideEdit));
  const ghost = vs.find((v) => v.ghost);
  return [...approved, ...(pending ? [{ ...pending, proposed: true }] : []), ...(ghost ? [ghost] : [])];
}
const cmpWhen = (at: string) => (isNow(at) ? `code at ${(cmpNow?.head ?? '').slice(0, 7)}${cmpNow?.edits ? ' + edits not committed' : ''}`
  : new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));

/**
 * Now: the code as it is (the commit checked out, and edits not committed), after every version, when
 * it has moved past the newest version's code. Not a version (docs/version-rules.html): nobody proposed
 * a design, the design is the newest version's, and "Looks the same" or an approval records that code
 * inside a version, so it goes. Without it the code changed since the newest version was seen only in
 * the drift card; v2 → latest said "0 files". Its moment sorts after every date, so a version's design
 * at Now is the newest one.
 */
const NOW_AT = '9999-12-31T23:59:59.999Z';
const isNow = (at: string) => at === NOW_AT;
let cmpNow: { head: string; files: number; commits: number; of: string; edits: boolean; drawn: number } | null = null;
/** Behaviour views drawn since `at` (their own history): what Now shows besides the code ahead. */
const drawnSince = (at: string): number => Object.entries(projectHistory).filter(([t, vs]) => isViewTitle(t) && vs.some((v) => v.at > at)).length;
/** Whether the code compared reaches the files as they are now: the newest version, or Now. */
const reachesNow = (ms: Moment[]) => cmp.to === ms[ms.length - 1]?.at || isNow(cmp.to);

/** Compare opened from a drift card: Now is opened when there is one, whatever waits for approval. */
let cmpWantNow = false;

/**
 * Compare on one diagram's code, from the drift card: side by side, the Code tab, from the newest
 * version to Now (the code ahead of it), where every changed block has its files, functions, diffs
 * and commits. The card says what changed in a line; this is where it is checked.
 */
function openCompareCode(target: string): void {
  cmpWantNow = true;
  openCompare();
  if ($('#cmpView').hidden) { cmpWantNow = false; return; }
  cmp.mode = 'side';
  cmp.diagram = target;
  cmp.tab = 'code';
  drawCompare();
}

/** Reads whether the code moved past the newest version's; if so, Now is offered, and opened when nothing waits for approval. */
async function findNow(ms: Moment[]): Promise<void> {
  cmpNow = null;
  // The code ahead is measured from the newest version, not from a Ghost draft drawn on top of it.
  const last = [...ms].reverse().find((m) => !versionsAt(m).every((v) => v.ghost)) ?? ms[ms.length - 1];
  const from = last ? codeAt(last.at) : undefined, head = codeMap?.head;
  if (!last || !from || !head) return;
  const r = await loadCodeRange(from, head, true);
  const wanted = cmpWantNow;
  cmpWantNow = false;
  if (!r.ok || $('#cmpView').hidden) return;
  const v = codeView(r, cmpModels(last.at));
  const shown = [...v.blocks.values()].flatMap((b) => [...b.files, ...b.since]).concat(v.outside, v.outsideSince);
  const files = new Set(shown.map((f) => f.path)).size;
  // Drawn inside since the newest version, with no code changed: Now, so what was drawn can be compared.
  const drawn = drawnSince(last.at);
  if (!files && !drawn) return;
  const commits = (r.commits ?? []).filter((c) => (c.files ?? []).some((f) => CODE_FILE.test(f) || shown.some((x) => x.path === f))).length;
  cmpNow = { head, files, commits, of: last.at, edits: shown.some((f) => f.when === 'working'), drawn };
  // Nothing proposed waiting: the code ahead is the newest thing to look at, against the newest version.
  if (wanted || (cmp.to === last.at && !versionsAt(last).every((x) => x.proposed))) { cmp.to = NOW_AT; cmp.from = last.at; }
  drawCompare();
}
// At a draft, the design is that draft (and every other diagram as it was then); at a version, the versions.
const cmpModels = (at: string): Map<string, Model> => new Map([...designAt(isDraft(at) ? cmpAll() : cmpHistory(), at)].map(([t, v]) => [t, parse(v.text)] as const));
/**
 * A moment's version number. A Ghost draft is no version (docs/version-rules.html): it is a draft of the
 * next one, as Kiro's drafts are, and takes no number of its own. After Kiro's proposal waiting, it is a
 * later draft of that same version; else of the version after the last approved one. Numbered as a
 * version, a Ghost draft drawn on top of v4 was "v5", and the version approved next "v6".
 */
const isGhostMoment = (m: Moment): boolean => versionsAt(m).some((v) => v.ghost);
function versionNo(ms: Moment[], i: number): number {
  let n = 0;
  for (let k = 0; k <= i; k++) if (!isGhostMoment(ms[k]!)) n++;
  if (!isGhostMoment(ms[i]!)) return n;
  const prev = ms.slice(0, i).reverse().find((x) => !isGhostMoment(x));
  return prev && versionsAt(prev).every((v) => v.proposed) ? n : n + 1;
}
/** "v5", or for a Ghost draft "v5 · draft 3 · Ghost": the drafts of v5 before it, Kiro's proposal among them, then it. */
function momentName(ms: Moment[], i: number): string {
  const no = versionNo(ms, i);
  if (!isGhostMoment(ms[i]!)) return `v${no}`;
  const prev = ms.slice(0, i).reverse().find((x) => !isGhostMoment(x));
  const kiro = prev && versionsAt(prev).every((v) => v.proposed) ? (cmpDrafts.get(prev.at)?.filter((d) => d.at !== prev.at).length ?? 0) + 1 : 0;
  const ghostsBefore = ms.slice(0, i).filter((x, k) => isGhostMoment(x) && versionNo(ms, k) === no).length;
  return `v${no} · draft ${kiro + ghostsBefore + 1} · Ghost`;
}
const cmpLabel = (ms: Moment[], at: string) => { if (isNow(at)) return 'Now'; const i = ms.findIndex((m) => m.at === at); return i >= 0 ? momentName(ms, i) : draftLabels.get(at) ?? 'v?'; };

function openCompare(): void {
  const ms = moments(cmpHistory());
  if (!ms.length) { toast('nothing to compare yet: versions are kept from the first proposal or approval'); return; }
  // The code is read again each time Compare opens: commits and edits since it last did count.
  codeRanges.clear();
  cmpCodeCounts = null;
  cmp.to = ms[ms.length - 1]!.at;
  const base = historyBaseline?.at ? ms.find((m) => m.at === historyBaseline!.at) : undefined;
  cmp.from = base && base.at !== cmp.to ? base.at : (ms[ms.length - 2] ?? ms[0]!).at;
  cmp.mode = 'report';
  cmp.lit = null;
  resetCmpTrail();
  cmpNow = null;
  void findNow(ms);
  const f = active();
  cmp.diagram = f && cmpHistory()[historyKey(f)] ? historyKey(f) : '';
  $('#cmpView').hidden = false;
  drawCompare();
}

/**
 * A diagram's name in the report, hovered: the diagram at the version compared to, as it is
 * arranged, its new blocks green and changed ones amber, so a reviewer sees where a change sits
 * without leaving the report. After a short rest of the pointer, so running down the list does not
 * flash a picture per row.
 */
let peekTimer = 0;
function peekSoon(d: DiagramChange, file: OpenFile, e: MouseEvent): void {
  clearTimeout(peekTimer);
  const at = { x: e.clientX, y: e.clientY };
  peekTimer = window.setTimeout(() => showCmpPeek(d, file, at), 280);
}
function hideCmpPeek(): void {
  clearTimeout(peekTimer);
  document.getElementById('cmpPeek')?.remove();
}
function showCmpPeek(d: DiagramChange, file: OpenFile, at: { x: number; y: number }): void {
  hideCmpPeek();
  const model = cmpModels(cmp.to).get(d.title);
  if (!model) return;
  const box = elt('div', 'cmpPeek');
  box.id = 'cmpPeek';
  box.append(elt('div', 'cmpPeekHead', `${d.title} · ${cmpLabel(moments(cmpHistory()), cmp.to)}`));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'cmpSvg cmpPeekSvg');
  box.append(svg, elt('div', 'cmpPeekFoot', 'green new · amber changed · click the name to open it'));
  document.body.append(box);
  const w = 560, h = 360; // before the diagram is measured
  box.style.left = `${Math.max(8, Math.min(at.x + 16, window.innerWidth - w - 8))}px`;
  box.style.top = `${Math.max(8, Math.min(at.y + 16, window.innerHeight - h - 8))}px`;
  // The diagram as the review draws that version (drawnAsReviewed), not laid out here on its own.
  void drawnAsReviewed(file, cmp.to, model).then((seen) => {
    if (!box.isConnected) return;
    const draw = () => render(svg, seen.model, seen.layout, null, inertHandlers, state.routeStyle, state.showBuses, undefined, null, contextOf(file), seen.geometry);
    draw();
    fitPeek(box, svg, at, w, draw);
    markPeek(svg, d);
  });
}

/**
 * A view drawn inside a block, peeked at as Compare's To has it: the drawing its history kept by then,
 * or the file as it is for Now. As the diagrams are, on hover: opening each to see it was the only way.
 */
function viewPeekSoon(v: Drawn, e: MouseEvent): void {
  clearTimeout(peekTimer);
  const at = { x: e.clientX, y: e.clientY };
  peekTimer = window.setTimeout(() => showViewPeek(v, at), 280);
}
function showViewPeek(v: Drawn, at: { x: number; y: number }): void {
  hideCmpPeek();
  const kind = (v.title.split('.').pop() ?? '').toLowerCase();
  const dialect = (kind === 'state' ? 'state' : kind === 'seq' ? 'seq' : kind === 'activity' ? 'activity' : null) as Dialect | null;
  if (!dialect) return;
  const kept = isNow(cmp.to) ? undefined : [...(projectHistory[v.title] ?? [])].reverse().find((x) => x.at <= cmp.to);
  const text = kept?.text ?? state.files.find((f) => f.name === v.file)?.text;
  if (!text) return;
  const box = elt('div', 'cmpPeek');
  box.id = 'cmpPeek';
  box.append(elt('div', 'cmpPeekHead', `${v.label} · ${cmpLabel(moments(cmpHistory()), cmp.to)}`));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'cmpSvg cmpPeekSvg');
  box.append(svg, elt('div', 'cmpPeekFoot', v.state === 'checked' ? `checked by Kiro, kept as drawn: “${v.reason ?? ''}” · click to open it` : `${v.state === 'new' ? 'drawn' : 'drawn again'} between these two moments · click to open it`));
  document.body.append(box);
  const w = 560, h = 360;
  box.style.left = `${Math.max(8, Math.min(at.x + 16, window.innerWidth - w - 8))}px`;
  box.style.top = `${Math.max(8, Math.min(at.y + 16, window.innerHeight - h - 8))}px`;
  // Laid out as the review lays it out: the reviewer's arrangement pinned, and a state machine's ELK
  // layout, which arrives a moment later, drawn when it does (as the side by side and the tab do).
  // Laid out here on its own, the peek showed a view arranged otherwise than the one opened.
  const pinned = state.files.find((f) => f.name === v.file)?.layout ?? {};
  let laidOut = false;
  const draw = (): void => {
    renderDynamic(svg, dialect, text, { pinned, onLayout: () => {
      if (!box.isConnected || laidOut) return;
      laidOut = true;
      draw();
      fitPeek(box, svg, at, w, draw);
    } });
  };
  draw();
  fitPeek(box, svg, at, w, draw);
}

/** The peek as high and as wide as the diagram's own shape asks, drawn again into it. */
function fitPeek(box: HTMLElement, svg: SVGSVGElement, at: { x: number; y: number }, w: number, draw: () => void): void {
  // As high as the diagram's own shape asks, and drawn again into it: a long row of blocks (the
  // drone's sensing) in a 560 by 360 box was a thin strip in the middle of it.
  try {
    const b = svg.getBBox();
    if (b.width > 0 && b.height > 0) {
      // A wide one gets a wider window: the screen's width, up to 960 pixels.
      const wide = b.width / b.height > 2.2 ? Math.min(960, window.innerWidth - 32) : w;
      box.style.width = `${wide}px`;
      box.style.left = `${Math.max(8, Math.min(at.x + 16, window.innerWidth - wide - 8))}px`;
      const svgH = Math.max(120, Math.min(420, Math.round((wide - 24) * (b.height / b.width)) + 40));
      box.style.height = `${svgH + 64}px`;
      box.style.top = `${Math.max(8, Math.min(at.y + 16, window.innerHeight - svgH - 72))}px`;
      draw();
    }
  } catch { /* not laid out yet */ }
}

/** The peek's blocks marked: new ones green, changed ones amber. */
function markPeek(svg: SVGSVGElement, d: DiagramChange): void {
  const added = new Set(d.change?.added ?? []), changed = new Set(d.change?.changed.map((x) => x.id) ?? []);
  for (const g of svg.querySelectorAll<SVGGElement>('.node[data-id]')) {
    const id = g.getAttribute('data-id')!;
    g.classList.toggle('isNew', added.has(id));
    g.classList.toggle('isChanged', changed.has(id));
  }
}

/**
 * The diagrams checked side by side, in the order they were opened, for Back and Forward beside
 * Files: from a block's inner diagram back to the overview it was opened from, and on again. Kept
 * while Compare is open.
 */
const cmpTrail = { back: [] as string[], fwd: [] as string[], at: '', moving: false };
const resetCmpTrail = () => { cmpTrail.back = []; cmpTrail.fwd = []; cmpTrail.at = ''; cmpTrail.moving = false; };
function cmpStep(dir: 'back' | 'fwd'): void {
  const from = dir === 'back' ? cmpTrail.back : cmpTrail.fwd, to = dir === 'back' ? cmpTrail.fwd : cmpTrail.back;
  const next = from.pop();
  if (next === undefined) return;
  to.push(cmpTrail.at);
  cmpTrail.moving = true;
  cmp.diagram = next;
  cmp.lit = null;
  drawCompare();
}
/** A diagram's name as short as it reads on its own: a view's block and kind, a diagram's last part. */
const cmpShortName = (t: string) => (isViewTitle(t) ? viewLabel(t) : t.split('/').pop() ?? t);
// Alt+← and Alt+→, as a browser goes back and forward.
window.addEventListener('keydown', (ev) => {
  if ($('#cmpView').hidden || cmp.mode !== 'side' || !ev.altKey || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return;
  ev.preventDefault();
  cmpStep(ev.key === 'ArrowLeft' ? 'back' : 'fwd');
});

function closeCompare(): void {
  closeCmpCard();
  resetCmpTrail();
  hideCmpPeek();
  $('#cmpView').hidden = true;
  cmp.round++;
  cmp.drawn = [];
}

/** The tab chosen before the platform was compared (it has only Architecture), back with a component diagram. */
let platformTabWas: typeof cmp.tab | null = null;

function drawCompare(): void {
  closeCmpCard();
  const ms = moments(cmpHistory());
  indexDrafts(ms);
  for (const [sel, at] of [['#cmpFrom', cmp.from], ['#cmpTo', cmp.to]] as const) {
    const s = $(sel) as HTMLSelectElement;
    s.replaceChildren(...ms.flatMap((m, i) => {
      // A version's drafts come before it, indented: compare any two, or a draft with a version.
      // The draft that is the version itself is the version's option: two options of one value, the first won.
      const drafts = (cmpDrafts.get(m.at) ?? []).filter((d) => d.at !== m.at).map((d) => {
        const o = elt('option', '', `   ${draftLabels.get(d.at)} · ${cmpWhen(d.at)}`);
        o.value = d.at;
        o.selected = d.at === at;
        return o;
      });
      const proposed = versionsAt(m).every((v) => v.proposed);
      const ghostly = versionsAt(m).some((v) => v.ghost);
      // An approved diagram edited outside Doppelgeist: nobody proposed it, and it is not Kiro's to approve.
      const outside = versionsAt(m).every((v) => v.outsideEdit);
      const o = elt('option', '', `${momentName(ms, i)}${ghostly ? '' : outside ? ' · changed outside' : proposed ? ' · proposed' : ''} · ${cmpWhen(m.at)}${m.at === historyBaseline?.at ? ' · baseline' : ''}${i === ms.length - 1 ? ' · latest' : ''}`);
      o.value = m.at;
      o.selected = m.at === at;
      return [...drafts, o];
    }));
    if (cmpNow && sel === '#cmpTo') {
      const o = elt('option', '', cmpNow.files ? `Now · code ahead of ${cmpLabel(ms, cmpNow.of)} · ${cmpNow.files} file${cmpNow.files === 1 ? '' : 's'}${cmpNow.drawn ? ` · ${cmpNow.drawn} drawn inside` : ''}`
        : `Now · drawn inside since ${cmpLabel(ms, cmpNow.of)} · ${cmpNow.drawn} view${cmpNow.drawn === 1 ? '' : 's'}`);
      o.value = NOW_AT;
      o.selected = isNow(at);
      s.append(o);
    }
  }
  $('#cmpWhere').textContent = `project ${state.source}${cmp.mode === 'side' && cmp.diagram ? ` / ${cmp.diagram}` : ' · whole design'}`;
  $('#cmpWhere').title = $('#cmpWhere').textContent ?? '';
  $('#cmpTabs').hidden = cmp.mode !== 'side';
  // The platform has no requirements and no code of its own: only its architecture is compared, the
  // other tabs greyed out, and the tab chosen before comes back with a component diagram.
  const platform = cmp.mode === 'side' && (cmp.diagram === 'platform' || isViewTitle(cmp.diagram));
  if (platform && cmp.tab !== 'arch') { platformTabWas = cmp.tab; cmp.tab = 'arch'; }
  else if (!platform && platformTabWas) { cmp.tab = platformTabWas; platformTabWas = null; }
  for (const b of document.querySelectorAll<HTMLButtonElement>('#cmpTabs button')) {
    b.classList.toggle('on', b.dataset['tab'] === cmp.tab);
    b.disabled = platform && b.dataset['tab'] !== 'arch';
    b.title = b.disabled ? `${isViewTitle(cmp.diagram) ? 'A behaviour view' : 'The platform'} has no requirements or code of its own: only its drawing is compared` : '';
  }
  $('#cmpMode').textContent = cmp.mode === 'side' ? '← Report' : 'Side by side';
  $('#cmpCopy').hidden = cmp.mode !== 'report';
  cmp.round++;
  cmp.drawn = [];
  if (cmp.mode === 'report') drawCompareReport(ms);
  else drawCompareSide(ms);
  const edit = outsideOf(cmp.to);
  if (edit) $('#cmpBody').prepend(outsideBar(edit, ms));
}

/** A statement with the words that changed marked: struck out (`del`), put in (`ins`), or both. */
function wording(was: string | undefined, now: string | undefined, show: 'del' | 'ins' | 'both'): HTMLElement {
  const out = elt('span', 'cmpText');
  if (was === undefined || now === undefined) { out.textContent = now ?? was ?? ''; return out; }
  for (const p of wordDiff(was, now)) {
    if (p.kind === 'same') out.append(p.text);
    else if (p.kind === 'del' && show !== 'ins') out.append(elt('del', '', p.text));
    else if (p.kind === 'ins' && show !== 'del') out.append(elt('ins', '', p.text));
  }
  return out;
}

const cmpReqChip = (id: string) => elt('span', 'cmpReq', id);
const cmpKindTag: Record<RequirementRow['kind'], [string, string]> = { reworded: ['changed', 'Reworded'], new: ['new', 'New'], dropped: ['gone', 'Dropped'], same: ['same', 'Same'] };

/** Why the design moved between the two moments: what was asked and Kiro's reasons, from the versions in between. */
/** Kiro's reason in the sticky strip: two lines, all of it on a click and short again on another. */
function stripWhy(): HTMLElement {
  const k = elt('span', 'cmpStripWhy');
  k.title = 'Click to read all of it';
  k.addEventListener('click', (ev) => { if ((ev.target as HTMLElement).closest('a, button')) return; k.classList.toggle('open'); k.title = k.classList.contains('open') ? 'Click to make it short again' : 'Click to read all of it'; });
  return k;
}

function cmpReasons(): Array<{ who: string; text: string }> {
  const out: Array<{ who: string; text: string }> = [];
  const seen = new Set<string>();
  for (const vs of Object.values(isDraft(cmp.from) || isDraft(cmp.to) ? cmpAll() : cmpHistory())) for (const v of vs) {
    if (v.at <= cmp.from || v.at > cmp.to) continue;
    const asked = v.request && !isUpdateRequest(v.request) && !isMapRequest(v.request) ? v.request : undefined;
    // A version changed outside Doppelgeist carries Doppelgeist's note of it, not a reason Kiro gave.
    for (const [who, text] of [['Asked', asked], [v.outside ? 'Doppelgeist' : 'Kiro', v.why]] as const) {
      if (text && !seen.has(text)) { seen.add(text); out.push({ who, text }); }
    }
  }
  return out.slice(0, 4);
}

/**
 * The report: the versions down the left, then what changed in four parts read in order (the commits,
 * the requirements, the design, the code), each a figure that keeps its size at nine blocks or ninety.
 * A part opens full width under the four, with every row, word and diff.
 */
function drawCompareReport(ms: Moment[]): void {
  const body = $('#cmpBody');
  body.replaceChildren();
  const from = cmpModels(cmp.from), to = cmpModels(cmp.to);
  const c = compareDesign(from, to, codeOfBlock);
  const name = (id: string) => c.names.get(id) ?? id;
  const moves = designMovesOf(c, to);
  // Every block of either version, by id: the squares of the design and the code.
  const blocks = new Map<string, string>();
  for (const m of [to, from]) for (const d of m.values()) for (const e of d.elements) if (!blocks.has(e.id)) blocks.set(e.id, e.name);

  const main = elt('div', 'cmpMain');
  body.append(cmpRail(ms), main);
  main.append(cmpLead(ms, main));

  const grid = elt('div', 'cmpGrid');
  // Each part side by side, on its own tab: the diagram that changed, else the one shown last, else the first.
  const sideDiagram = c.diagrams.find((d) => d.kind === 'changed')?.title ?? (cmp.diagram && to.has(cmp.diagram) ? cmp.diagram : [...to.keys()][0]);
  const sideBy = (tab: typeof cmp.tab) => sideDiagram ? () => { cmp.mode = 'side'; cmp.tab = tab; cmp.diagram = sideDiagram; cmp.lit = null; drawCompare(); } : undefined;
  const com = cmpCell('commits', 1, 'Commits', 'the commits');
  const req = cmpCell('req', 2, 'Requirements', 'the wording', sideBy('req'));
  const des = cmpCell('design', 3, 'Design', 'what changed', sideBy('arch'));
  const code = cmpCell('code', 4, 'Code', 'the files and diffs', sideBy('code'));
  grid.append(com.box, req.box, des.box, code.box);
  main.append(grid);

  // 2 · requirements: a square each, its id on it.
  const reqCls: Record<RequirementRow['kind'], string> = { reworded: 'chg', new: 'new', dropped: 'gone', same: '' };
  const reqWord: Record<RequirementRow['kind'], string> = { reworded: 'reworded', new: 'new', dropped: 'dropped', same: 'unchanged' };
  const rch = c.requirements.filter((r) => r.kind !== 'same');
  cmpBig(req.big, rch.length, `of ${c.requirements.length} changed`);
  if (c.requirements.length) {
    req.fig.append(cmpSquares(c.requirements.map((r) => ({ cls: reqCls[r.kind], text: r.id, title: `${r.id} ${reqWord[r.kind]}${r.now ?? r.was ? `: ${r.now ?? r.was}` : ''}` })), true));
    if (rch.length) req.fig.append(cmpNames(rch.map((r) => ({ text: `${r.id} ${reqWord[r.kind]}`, cls: reqCls[r.kind] }))));
    req.fig.append(cmpLegend([['chg', 'reworded'], ['new', 'new'], ...(c.requirements.some((r) => r.kind === 'dropped') ? [['gone', 'dropped'] as [string, string]] : []), ['', 'unchanged']]));
  } else req.fig.append(elt('span', 'cmpMuted', 'These diagrams state no requirements.'));

  // 3 · design: a square per block, then how many of each kind of change, then the first names.
  const status = (id: string) => (moves.added.has(id) ? 'new' : moves.gone.has(id) ? 'gone' : moves.changed.has(id) ? 'chg' : '');
  const rank: Record<string, number> = { new: 0, chg: 1, gone: 2, '': 3 };
  const ids = [...blocks.keys()].sort((a, b) => rank[status(a)]! - rank[status(b)]!);
  const moved = ids.filter(status);
  cmpBig(des.big, moved.length, `of ${ids.length} block${ids.length === 1 ? '' : 's'} changed`);
  if (ids.length) {
    des.fig.append(cmpSquares(ids.map((id) => ({ cls: status(id), title: `${blocks.get(id)}${moves.added.has(id) ? ' · new' : moves.gone.has(id) ? ' · gone' : moves.changed.has(id) ? ` · ${moves.changed.get(id)!.join(', ')}` : ''}` }))));
    const kinds = new Map<string, number>();
    const tally = (k: string, n = 1) => { if (n) kinds.set(k, (kinds.get(k) ?? 0) + n); };
    tally('new', moves.added.size);
    for (const what of moves.changed.values()) for (const k of new Set(what.map(changeKind))) tally(k);
    tally('gone', moves.gone.size);
    tally('link', c.diagrams.reduce((n, d) => n + (d.change ? d.change.linksAdded.length + d.change.linksRemoved.length + d.change.linksReworded.length : 0), 0));
    if (kinds.size) {
      const k = elt('div', 'cmpKinds');
      for (const [word, n] of kinds) { const s = elt('span'); s.append(elt('b', '', String(n)), ` ${word === 'link' && n > 1 ? 'links' : word}`); k.append(s); }
      des.fig.append(k);
    }
    // The names are in the detail below: here the counts and the squares say how much.
    const legend = cmpLegend([['new', 'new'], ['chg', 'changed'], ...(moves.gone.size ? [['gone', 'gone'] as [string, string]] : []), ['', 'unchanged']]);
    des.fig.append(legend);
  } else des.fig.append(elt('span', 'cmpMuted', 'No blocks in these versions.'));
  // What was drawn inside blocks between the two moments: not a change to the blocks, counted apart.
  // One tag; what was drawn is in the detail below, where each sits (cmpDesignTree).
  const drawn = drawnInside(c);
  if (drawn.length) {
    const nDrawn = drawn.filter((x) => x.state !== 'checked').length, nChecked = drawn.length - nDrawn;
    const words = [nDrawn ? `${nDrawn} drawn inside` : '', nChecked ? `${nChecked} view${nChecked === 1 ? '' : 's'} checked` : ''].filter(Boolean);
    const tag = elt('button', 'cmpDrawnTag', `${words.join(' · ')} ▸`);
    tag.type = 'button';
    tag.title = drawn.map((x) => `${x.label} · ${x.state === 'checked' ? 'checked by Kiro, still matches' : x.state}`).join('\n');
    tag.addEventListener('click', () => {
      cmp.reportTab = 'design';
      cmp.pulse = 'design';
      drawCompare();
      requestAnimationFrame(() => document.querySelector('#cmpBody .cmpDesignTree')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    });
    des.fig.append(tag);
  }

  // 1 · commits and 4 · code: from git, both from the one reading of it.
  const fromHead = codeAt(cmp.from), toHead = codeAt(cmp.to);
  const latest = reachesNow(ms);
  const note = (cell: ReturnType<typeof cmpCell>, text: string) => cell.fig.replaceChildren(elt('span', 'cmpMuted', text));
  if (!fromHead || !toHead) {
    const kept = [...new Map(cmpCommits().blocks.flatMap((b) => b.commits).map((x) => [x.hash, x] as const)).values()];
    cmpBig(com.big, kept.length, 'kept with the versions');
    note(com, kept.length ? `${[...new Set(kept.map((x) => x.author))].join(', ')}` : 'No commits were kept with these versions.');
    const why = `${!fromHead ? cmpLabel(ms, cmp.from) : cmpLabel(ms, cmp.to)} was recorded before Doppelgeist kept its code’s commit.`;
    note(code, why);
  } else if (fromHead === toHead && !latest) {
    cmpBig(com.big, 0, 'commits');
    cmpBig(code.big, 0, 'files');
    note(com, 'Both versions stand for the same code.');
    note(code, 'Only the design changed between them.');
  } else {
    note(com, 'Reading git…');
    note(code, 'Reading git…');
    const round = cmp.round;
    void loadCodeRange(fromHead, toHead, latest).then((range) => {
      if (round !== cmp.round || !com.box.isConnected) return;
      if (!range.ok) { note(com, `git did not answer: ${range.reason ?? 'unknown'}`); note(code, 'The code cannot be compared.'); return; }
      const v = codeView(range, to, from);
      fillCommitsCell(com, range, v, moves, ms);
      fillCodeCell(code, range, v, moves, blocks);
    });
  }

  // The part opened, full width under the four, headed as its card is and marked the same.
  if (!cmp.reportTab) return;
  const part = cmp.reportTab;
  const detail = elt('div', `cmpDetail${cmp.pulse === part ? ' pulse' : ''}`);
  const [n, title, what] = CMP_PARTS[part];
  const dh = elt('div', 'cmpDetailHead');
  const hide = elt('button', 'small ghost', 'Hide');
  hide.type = 'button';
  hide.addEventListener('click', () => { cmp.reportTab = null; drawCompare(); });
  dh.append(elt('span', 'cmpNum', String(n)), elt('b', '', title), elt('span', 'cmpMuted', what), hide);
  detail.append(dh);
  main.append(detail);
  cmp.pulse = null;
  if (cmp.reportTab === 'commits') drawCommitsDetail(detail, ms);
  else if (cmp.reportTab === 'req') drawReqDetail(detail, c, name);
  else if (cmp.reportTab === 'design') drawDesignDetail(detail, c, name);
  else drawCodeTab(detail, c, ms);
}

/** One of the four parts: its number and name, one number large, a figure, and the link that opens it. */
const CMP_PARTS: Record<CmpPart, [number, string, string]> = { commits: [1, 'Commits', 'the commits'], req: [2, 'Requirements', 'the wording'], design: [3, 'Design', 'what changed'], code: [4, 'Code', 'the files and diffs'] };
function cmpCell(part: CmpPart, n: number, title: string, what: string, side?: () => void): { box: HTMLElement; big: HTMLElement; fig: HTMLElement } {
  const open = cmp.reportTab === part;
  const box = elt('section', `cmpCell${open ? ' on' : ''}${open && cmp.pulse === part ? ' pulse' : ''}`);
  const head = elt('div', 'cmpCellHead');
  const big = elt('span', 'cmpBig');
  head.append(elt('span', 'cmpNum', String(n)), elt('h3', '', title), big);
  const fig = elt('div', 'cmpCellFig');
  const more = elt('button', 'cmpCellMore', open ? `Hide ${what}` : `Show ${what}`);
  more.type = 'button';
  more.setAttribute('aria-expanded', String(open));
  more.addEventListener('click', () => {
    cmp.reportTab = open ? null : part;
    cmp.pulse = open ? null : part;
    drawCompare();
    if (!open) requestAnimationFrame(() => document.querySelector('#cmpBody .cmpDetail')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  });
  // Beside "Show …": the same part side by side, on its own tab (Architecture, Requirements, Code).
  if (side) {
    const foot = elt('div', 'cmpCellFoot');
    const go = elt('button', 'cmpCellSide', 'Side by side →');
    go.type = 'button';
    go.title = `${title} of both versions side by side`;
    go.addEventListener('click', side);
    foot.append(more, go);
    box.append(head, fig, foot);
  } else box.append(head, fig, more);
  return { box, big, fig };
}
const cmpBig = (el: HTMLElement, n: number | string, rest: string) => el.replaceChildren(String(n), elt('small', '', rest));

/** A square per item, coloured by what happened to it, its name on hover: the same size at 8 items or 80. */
function cmpSquares(items: Array<{ cls: string; title: string; text?: string }>, withText = false): HTMLElement {
  const box = elt('div', `cmpSq${withText ? ' ids' : ''}`);
  box.setAttribute('role', 'list');
  for (const x of items) {
    const i = elt('i', x.cls, withText ? x.text ?? '' : '');
    i.title = x.title;
    i.setAttribute('role', 'listitem');
    i.setAttribute('aria-label', x.title);
    box.append(i);
  }
  return box;
}
/**
 * What was drawn inside blocks between Compare's two moments: inner diagrams new or changed, and
 * behaviour views drawn or drawn again. A block that opens into one is not changed by it (changes.ts,
 * opened), so this is where it shows: comparing v3 → Now lists everything Kiro drew inside since v3.
 */
interface Drawn { title: string; label: string; state: 'new' | 'redrawn' | 'changed' | 'checked'; file: string; reason?: string }
function drawnInside(c: ReturnType<typeof compareDesign>): Drawn[] {
  const out: Drawn[] = [];
  const nameOf = (seg: string) => c.names.get(seg) ?? [...c.names.values()].find((n) => slug(n) === seg) ?? seg.replace(/-/g, ' ');
  // Inner diagrams drawn for the first time between the two. One that changed is a design change of
  // the version, counted with its blocks and shown in the tree: Kiro's update of six diagrams read
  // "6 drawn inside" beside "14 blocks changed", the same change twice under two names.
  for (const d of c.diagrams) {
    if (!d.title.includes('/') || d.kind !== 'new') continue;
    out.push({ title: d.title, label: `${nameOf(d.title.split('/').pop()!)} inner diagram`, state: d.kind === 'new' ? 'new' : 'changed', file: `architecture/${d.title}.md` });
  }
  // Behaviour views: their own history (dev/history.mjs, recordView), each drawing at its time.
  const from = cmp.from, to = isNow(cmp.to) ? '9999' : cmp.to;
  const word: Record<string, string> = { state: 'states', activity: 'flow', seq: 'sequence' };
  for (const [title, vs] of Object.entries(projectHistory)) {
    if (!isViewTitle(title)) continue;
    const inRange = vs.filter((v) => v.at > from && v.at <= to);
    if (!inRange.length) continue;
    const kind = title.split('.').pop()!.toLowerCase();
    const seg = title.split('/').pop()!.replace(/.(state|seq|activity)$/i, '');
    out.push({ title, label: `${nameOf(seg)} ${word[kind] ?? kind}`, state: vs.some((v) => v.at <= from) || inRange.length > 1 ? 'redrawn' : 'new', file: `architecture/${title}.md` });
  }
  // Views Kiro read against their code and kept (confirm_unchanged): asked to redraw seven, it said all
  // seven still matched, and Compare showed nothing of it, as if the views had been passed over. After
  // the newer moment too when that is the newest: Kiro answers the views just after its proposal.
  const latest = isNow(cmp.to) || moments(cmpHistory()).at(-1)?.at === cmp.to;
  for (const [title, said] of Object.entries(codeMap?.unchanged ?? {})) {
    if (!isViewTitle(title) || out.some((x) => x.title === title)) continue;
    if (said.at <= from || (!latest && said.at > to)) continue;
    const kind = title.split('.').pop()!.toLowerCase();
    const seg = title.split('/').pop()!.replace(/.(state|seq|activity)$/i, '');
    out.push({ title, label: `${nameOf(seg)} ${word[kind] ?? kind}`, state: 'checked', file: `architecture/${title}.md`, reason: said.reason });
  }
  return out;
}

/** The first few names, then how many more. */
function cmpNames(items: Array<{ text: string; cls: string }>, max = 4): HTMLElement {
  const box = elt('div', 'cmpNames');
  for (const x of items.slice(0, max)) box.append(elt('span', x.cls, x.text));
  if (items.length > max) box.append(elt('span', 'more', `+${items.length - max} more`));
  return box;
}
function cmpLegend(items: Array<[string, string]>): HTMLElement {
  const box = elt('div', 'cmpLegend');
  for (const [cls, text] of items) { const s = elt('span'); s.append(elt('i', cls), text); box.append(s); }
  return box;
}
/** A block's change (describeChange's words) by kind, for counting: "responsibility", "+R8", "renamed from…". */
function changeKind(w: string): string {
  if (w === 'responsibility') return 'responsibility';
  if (w.startsWith('renamed')) return 'renamed';
  if (/^[+−]/.test(w)) return 'requirements';
  if (w.startsWith('now a')) return 'kind';
  if (w === 'code') return 'code mapping';
  return 'sub-diagram';
}

/** 1 · commits: a tick each, oldest first, green when it touched a block whose design moved too; then who. */
function fillCommitsCell(cell: ReturnType<typeof cmpCell>, range: CodeRange, v: CodeView, moves: DesignMoves, ms: Moment[]): void {
  const owner = new Map<string, string>();
  for (const b of v.blocks.values()) for (const f of b.files) owner.set(f.path, b.id);
  // Only commits that touched code: "Map the architecture (v1)", which committed the design and its
  // notes, counted as a commit "without a design change".
  const commits = (range.commits ?? []).filter((x) => (x.files ?? []).some((f) => CODE_FILE.test(f) || owner.has(f))).sort((a, b) => a.date.localeCompare(b.date));
  const withDesign = (x: CommitRef) => (x.files ?? []).some((f) => { const id = owner.get(f); return !!id && movedInDesign(moves, id); });
  const since = [...v.blocks.values()].flatMap((b) => b.since).concat(v.outsideSince);
  cmpBig(cell.big, commits.length, `commit${commits.length === 1 ? '' : 's'} since ${cmpLabel(ms, cmp.from)}`);
  cell.fig.replaceChildren();
  if (!commits.length && !since.length) { cell.fig.append(elt('span', 'cmpMuted', 'No commits between these versions.')); return; }
  const line = elt('div', 'cmpTicks');
  line.setAttribute('role', 'img');
  const track = elt('div', 'cmpTrack');
  let together = 0;
  for (const x of commits) {
    const w = withDesign(x);
    if (w) together++;
    const t = elt('i', w ? 'new' : 'chg');
    t.title = `${x.hash.slice(0, 7)} ${x.subject} · ${x.author}`;
    track.append(t);
  }
  line.append(elt('span', 'cmpVerPin from', cmpLabel(ms, cmp.from)), track, elt('span', 'cmpVerPin to', cmpLabel(ms, cmp.to)));
  if (since.length) {
    const now = elt('span', 'cmpVerPin now', 'now');
    now.title = `${since.length} file${since.length === 1 ? '' : 's'} changed since ${cmpLabel(ms, cmp.to)}, not committed: ${since.map((f) => f.path).join(', ')}`;
    line.append(elt('span', 'cmpNowLine'), now);
  }
  line.setAttribute('aria-label', `${commits.length} commits: ${together} with a design change, ${commits.length - together} without one${since.length ? `; ${since.length} file(s) since ${cmpLabel(ms, cmp.to)}` : ''}`);
  cell.fig.append(line, cmpLegend([['new', `${together} with a design change`], ['chg', `${commits.length - together} without one`], ...(since.length ? [['now', `${since.length} file${since.length === 1 ? '' : 's'} since ${cmpLabel(ms, cmp.to)}`] as [string, string]] : [])]));
  // Who: the three with the most commits, a bar each.
  const by = new Map<string, number>();
  for (const x of commits) by.set(x.author, (by.get(x.author) ?? 0) + 1);
  const who = [...by].sort((a, b) => b[1] - a[1]);
  if (who.length) {
    const box = elt('div', 'cmpWho2');
    const top = who[0]![1];
    for (const [a, n] of who.slice(0, 3)) {
      const bar = elt('i');
      bar.style.width = `${Math.max(4, Math.round((n / top) * 100))}%`;
      box.append(elt('span', '', a), bar, elt('b', '', String(n)));
    }
    cell.fig.append(box);
    if (who.length > 3) cell.fig.append(elt('span', 'cmpMuted', `and ${who.length - 3} more`));
  }
}

/** 4 · code: a square per block, by whether its code moved with its design; the ones that need a look named. */
function fillCodeCell(cell: ReturnType<typeof cmpCell>, range: CodeRange, v: CodeView, moves: DesignMoves, blocks: Map<string, string>): void {
  // The files the Code view shows (a block's, and code no block names), so the two say one number.
  const files = [...v.blocks.values()].flatMap((b) => b.files).concat(v.outside);
  const { add, del } = linesOf(files);
  cmpBig(cell.big, `${files.length}${range.moreFiles ? '+' : ''}`, `file${files.length === 1 ? '' : 's'}${add ? ` · +${add}` : ''}${del ? ` −${del}` : ''}`);
  cell.fig.replaceChildren();
  const rows = codeRows(v, moves);
  const look = rows.filter((x) => x.look), step = rows.filter((x) => !x.look);
  const said = new Map(rows.filter((x) => x.b.id).map((x) => [x.b.id, x] as const));
  const cls = (id: string) => { const x = said.get(id); return !x ? '' : x.look ? 'look' : 'step'; };
  const rank: Record<string, number> = { look: 0, step: 1, '': 2 };
  const ids = [...blocks.keys()].sort((a, b) => rank[cls(a)]! - rank[cls(b)]!);
  cell.fig.append(cmpSquares(ids.map((id) => {
    const x = said.get(id);
    return { cls: cls(id), title: `${blocks.get(id)}${!x ? ' · no change' : x.look ? ` · ${x.look}` : ' · matches'}` };
  })));
  const k = elt('div', 'cmpKinds');
  const kind = (n: number, text: string) => { const s = elt('span', n ? 'look' : ''); s.append(elt('b', '', String(n)), ` ${text}`); return s; };
  const n = (s: string) => rows.filter((x) => x.look === s).length;
  const s2 = elt('span'); s2.append(elt('b', '', String(step.length)), ` match${step.length === 1 ? 'es' : ''}`);
  k.append(kind(n(OUT_OF_DATE), 'design out of date'), kind(n(NOT_BUILT), 'not built yet'), ...(n(NOT_IN_DESIGN) ? [kind(n(NOT_IN_DESIGN), 'not in the design')] : []), s2);
  cell.fig.append(k);
  if (look.length) cell.fig.append(cmpNames(look.map((x) => ({ text: x.b.name, cls: 'chg' })), 6));
  cell.fig.append(cmpLegend([['look', 'needs your decision'], ['step', 'matches'], ['', 'no change']]));
}

/** The top of the report: the two moments, how the versions between came about, what was asked, and Kiro's reason in a line. */
function cmpLead(ms: Moment[], scope: HTMLElement): HTMLElement {
  const head = elt('div', 'cmpCard cmpHeader');
  const top = elt('div', 'cmpLeadTop');
  top.append(elt('h2', '', `From ${cmpLabel(ms, cmp.from)} to ${cmpLabel(ms, cmp.to)}`), elt('span', 'cmpMuted', `${cmpWhen(cmp.from)} → ${cmpWhen(cmp.to)}`));
  head.append(top);
  // How each version compared came about, a line each: designed first, or found in the code.
  for (const m of ms.filter((x) => x.at > cmp.from && x.at <= cmp.to).slice(-4)) {
    const vs = versionsAt(m), origin = originOf(vs);
    const line = elt('div', `cmpOrigin ${origin}`);
    const words = ORIGIN[origin].words;
    // Nothing recorded says how it came about: who approved it, and nothing more.
    line.append(originIcon(origin), elt('b', '', origin === 'approved' ? `${cmpLabel(ms, m.at)}:` : `${cmpLabel(ms, m.at)}: ${words[0]!.toUpperCase()}${words.slice(1)}.`));
    const req = vs.map((x) => x.request).find(Boolean);
    if (origin === 'code') line.append(elt('span', 'cmpMuted', req && isUpdateRequest(req)
      ? `Doppelgeist found the code changed and asked Kiro to bring ${m.titles.length} diagram${m.titles.length === 1 ? '' : 's'} up to date.`
      : `The code changed first; these ${m.titles.length} diagram${m.titles.length === 1 ? '' : 's'} were then drawn from it.`));
    const by = approverOf(vs);
    if (by) line.append(elt('span', 'cmpMuted', `Approved by ${by}.`));
    head.append(line);
  }
  if (isNow(cmp.to) && cmpNow) {
    const line = elt('div', 'cmpOrigin code');
    line.append(originIcon('code'), elt('b', '', `Now: the code ahead of ${cmpLabel(ms, cmpNow.of)}.`),
      elt('span', 'cmpMuted', `${cmpNow.commits} commit${cmpNow.commits === 1 ? '' : 's'} and ${cmpNow.files} file${cmpNow.files === 1 ? '' : 's'} since it${cmpNow.edits ? ', some not committed yet' : ''}; the design is still ${cmpLabel(ms, cmpNow.of)}'s. Ask Kiro to update the diagram, or Looks the same, in the drift card.`));
    head.append(line);
  }
  // Kiro's reason in its first line; its line per block folded under it.
  const known = cmpCommits().blocks.flatMap((b) => b.commits.map((x) => x.hash));
  for (const r of cmpReasons()) {
    const p = elt('div', `cmpReason ${r.who === 'Kiro' ? 'kiro' : 'asked'}`);
    const lines = r.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    p.append(elt('span', 'cmpWho', r.who), ...(r.who === 'Kiro' || r.who === 'Doppelgeist' ? withCommitLinks(lines[0] ?? '', scope, known) : [lines[0] ?? '']));
    if (lines.length > 1) {
      const more = elt('details', 'cmpKiroMore');
      more.append(elt('summary', '', `${r.who === 'Kiro' ? 'Kiro’s notes' : 'The rest'} · ${lines.length - 1}`));
      for (const l of lines.slice(1)) { const d = elt('div', 'cmpKiroLine'); d.append(...(r.who === 'Kiro' ? withCommitLinks(l, scope, known) : [l])); more.append(d); }
      p.append(more);
    }
    head.append(p);
  }
  return head;
}

/**
 * The versions, oldest first, down a line: a dot each (how it came about), the stretch compared drawn
 * on the line, a few squares for what each version did to the blocks. Click one to compare to it, or,
 * before the one compared, from it.
 */
const versionMoves = new Map<string, DesignMoves>();
function cmpRail(ms: Moment[]): HTMLElement {
  const rail = elt('div', 'cmpRail');
  const list = elt('div', 'cmpCard cmpVersions cmpTimeline');
  list.append(elt('div', 'cmpLabel', say('Versions', SPOOKY.versionsHead)));
  const vs = cmpHistory();
  ms.forEach((m, i) => {
    const inRange = m.at > cmp.from && m.at <= cmp.to;
    const b = elt('button', `cmpVersion${m.at === cmp.from ? ' from' : ''}${m.at === cmp.to ? ' to' : ''}${inRange ? ' inRange' : ''}`);
    b.type = 'button';
    // Its own reason: the version each of its diagrams got at that moment, not an older one.
    const why = m.titles.map((t) => [...(vs[t] ?? [])].reverse().find((v) => v.at <= m.at)?.why).find(Boolean);
    const head = elt('span', 'cmpVerHead');
    head.append(elt('b', '', isGhostMoment(m) ? momentName(ms, i).replace(' · Ghost', '') : `v${versionNo(ms, i)}`));
    if (m.at === cmp.from) head.append(elt('span', 'cmpMark from', 'From'));
    if (m.at === cmp.to) head.append(elt('span', 'cmpMark to', 'To'));
    if (m.at === historyBaseline?.at) head.append(elt('span', 'cmpMark base', 'Baseline'));
    const origin = originOf(versionsAt(m));
    const dot = elt('i', 'cmpDot origin');
    dot.append(originIcon(origin, 'cmpDotIcon'));
    const title = elt('span', 'cmpVerTitle', why ? shortReason(why) : 'Version');
    // No reason recorded: titled by what it did, once that is worked out below.
    const said = (mv: DesignMoves) => {
      if (why) return;
      const kinds = [...mv.changed.values()].flat().map(changeKind);
      const n = mv.changed.size;
      title.textContent = n && kinds.every((k) => k === 'sub-diagram') && !mv.added.size && !mv.gone.size
        ? `${n} block${n === 1 ? '' : 's'} open${n === 1 ? 's' : ''} into ${n === 1 ? 'a diagram' : 'diagrams'} of ${n === 1 ? 'its' : 'their'} own`
        : [mv.added.size ? `${mv.added.size} new` : '', n ? `${n} changed` : '', mv.gone.size ? `${mv.gone.size} gone` : ''].filter(Boolean).join(', ') || 'Version';
    };
    const by = approverOf(versionsAt(m));
    // A draft after the last approval: shown once, to compare before approving; not a version yet.
    const proposed = versionsAt(m).every((v) => v.proposed);
    const ghostly = versionsAt(m).some((v) => v.ghost);
    const outsideOnly = versionsAt(m).every((v) => v.outsideEdit);
    if (proposed || ghostly) { head.append(elt('span', 'cmpMark proposed', ghostly ? 'Ghost draft' : outsideOnly ? 'Changed outside' : 'Proposed')); b.classList.add('proposed'); }
    const meta = elt('span', 'cmpVerMeta', `${cmpWhen(m.at)}${ghostly ? ' · not published yet' : proposed ? ' · not approved yet' : by ? ` · ${by}` : ''}`);
    b.append(dot, head, title, meta);
    // What this version did to the blocks, against the one before it.
    const prev = ms[i - 1];
    if (prev) {
      const key = `${prev.at}>${m.at}`;
      let mv = versionMoves.get(key);
      if (!mv) { const now = cmpModels(m.at), was = cmpModels(prev.at); mv = designMovesOf(compareDesign(was, now, codeOfBlock), now, was); versionMoves.set(key, mv); }
      said(mv);
      const marks = [...[...mv.added].map(() => 'new'), ...[...mv.changed.keys()].map(() => 'chg'), ...[...mv.gone.keys()].map(() => 'gone')];
      const fig = elt('span', 'cmpVerFig');
      for (const k of marks.slice(0, 12)) fig.append(elt('i', k));
      if (marks.length > 12) fig.append(elt('small', '', `+${marks.length - 12}`));
      if (!marks.length) fig.append(elt('small', '', 'no block changed'));
      fig.title = `${mv.added.size} new · ${mv.changed.size} changed · ${mv.gone.size} gone, against v${i}`;
      b.append(fig);
    } else {
      const fig = elt('span', 'cmpVerFig');
      fig.append(elt('small', '', 'first version'));
      b.append(fig);
    }
    b.title = `${why ? `${why}\n\n` : ''}${ORIGIN[origin].words} · ${m.titles.length} diagram${m.titles.length === 1 ? '' : 's'}\nClick: compare to this version, or from it when it is earlier than the one compared`;
    b.addEventListener('click', () => {
      if (m.at > cmp.from) cmp.to = m.at; else cmp.from = m.at;
      drawCompare();
    });
    list.append(b);
    // Its drafts, folded: what was brainstormed before it was approved (or before the proposal now).
    const drafts = cmpDrafts.get(m.at) ?? [];
    if (drafts.length) {
      const fold = elt('details', 'cmpDrafts');
      if (drafts.some((d) => d.at === cmp.from || d.at === cmp.to)) fold.open = true;
      const proposedNow = versionsAt(m).every((v) => v.proposed);
      fold.append(elt('summary', '', `${drafts.length + 1} draft${drafts.length ? 's' : ''} of v${versionNo(ms, i)}${proposedNow ? ' so far' : ''}: the last one is v${versionNo(ms, i)}`));
      for (const d of drafts) {
        const db = elt('button', `cmpDraft${d.at === cmp.from ? ' from' : ''}${d.at === cmp.to ? ' to' : ''}`);
        db.type = 'button';
        db.append(elt('b', '', `draft ${d.n}`), elt('span', 'cmpMuted', ` · ${cmpWhen(d.at)}${d.why ? ` · ${shortReason(d.why)}` : ''}`));
        if (d.at === cmp.from) db.append(elt('span', 'cmpMark from', 'From'));
        if (d.at === cmp.to) db.append(elt('span', 'cmpMark to', 'To'));
        db.title = `${d.why ? `${d.why}

` : ''}Click: compare to this draft, or from it when it is earlier than the one compared`;
        db.addEventListener('click', () => { if (d.at > cmp.from) cmp.to = d.at; else cmp.from = d.at; drawCompare(); });
        fold.append(db);
      }
      list.append(fold);
    }
  });
  if (cmpNow) {
    const b = elt('button', `cmpVersion now${isNow(cmp.to) ? ' to' : ''}`);
    b.type = 'button';
    const head = elt('span', 'cmpVerHead');
    head.append(elt('b', '', 'Now'));
    if (isNow(cmp.to)) head.append(elt('span', 'cmpMark to', 'To'));
    head.append(elt('span', 'cmpMark code', cmpNow.files ? 'Code ahead' : 'Drawn inside'));
    const dot = elt('i', 'cmpDot origin');
    dot.append(originIcon('code', 'cmpDotIcon'));
    b.append(dot, head, elt('span', 'cmpVerTitle', `The code since ${cmpLabel(ms, cmpNow.of)}; design as ${cmpLabel(ms, ms[ms.length - 1]!.at)}`),
      elt('span', 'cmpVerMeta', `${cmpNow.commits} commit${cmpNow.commits === 1 ? '' : 's'} · ${cmpNow.files} file${cmpNow.files === 1 ? '' : 's'}${cmpNow.edits ? ' · edits not committed' : ''}${cmpNow.drawn ? ` · ${cmpNow.drawn} drawn inside` : ''}`));
    b.title = 'Not a version: the code as it is now, against the newest design. Ask Kiro to update the diagram or Looks the same, and it is recorded in a version.';
    b.addEventListener('click', () => { cmp.to = NOW_AT; drawCompare(); });
    list.append(b);
  }
  // The baseline, one line under them.
  const base = elt('div', 'cmpBaseRow');
  base.append(elt('span', 'cmpMuted', historyBaseline ? `Baseline: ${cmpLabel(ms, historyBaseline.at)}` : 'No baseline yet'));
  base.title = 'The version you released or signed off: every comparison then starts from it.';
  const setBase = elt('button', 'small', `Set ${cmpLabel(ms, cmp.to)}`);
  setBase.type = 'button';
  setBase.title = `Make ${cmpLabel(ms, cmp.to)} the baseline`;
  setBase.disabled = historyBaseline?.at === cmp.to || isNow(cmp.to);
  setBase.addEventListener('click', async () => {
    try {
      const r = await (await fetch('/api/history/baseline', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ at: cmp.to }) })).json() as { ok: boolean };
      if (!r.ok) { toast('could not set the baseline'); return; }
      historyBaseline = { at: cmp.to };
      toast(`${cmpLabel(ms, cmp.to)} is the baseline`);
      drawCompare();
    } catch { toast('no project server: the baseline cannot be kept here'); }
  });
  base.append(setBase);
  list.append(base);
  rail.append(list);
  return rail;
}

/** 1 · commits, opened: every commit between the two versions' code, newest first, alike ones one line. */
function drawCommitsDetail(main: HTMLElement, ms: Moment[]): void {
  const from = codeAt(cmp.from), to = codeAt(cmp.to);
  if (!from || !to) { storedCommits(main); if (!main.childElementCount) main.append(codeNote('No commits were kept with these versions.')); return; }
  const card = elt('div', 'cmpCard cmpCommitsAll');
  const head = elt('div', 'cmpCardHead');
  head.append(elt('b', '', 'Commits'), elt('span', 'cmpMuted', `${from.slice(0, 7)} → ${to.slice(0, 7)} · newest first; alike ones are one line`));
  const list = elt('div', 'cmpRow cmpMuted', 'Reading git…');
  card.append(head, list);
  main.append(card);
  const latest = reachesNow(ms);
  const round = cmp.round;
  void loadCodeRange(from, to, latest).then((r) => {
    if (round !== cmp.round || !card.isConnected) return;
    if (!r.ok) { list.textContent = `git did not answer: ${r.reason ?? 'unknown'}`; return; }
    const commits = (r.commits ?? []).filter((x) => (x.files ?? []).some((f) => CODE_FILE.test(f))).sort((a, b) => b.date.localeCompare(a.date));
    if (!commits.length) { list.textContent = 'No commits to the code between these versions.'; return; }
    list.replaceWith(commitList({ id: '', name: '', commits }, 12));
  });
}

/** 2 · requirements, opened: one text, the words that changed marked in it; then who serves each. */
function drawReqDetail(main: HTMLElement, c: ReturnType<typeof compareDesign>, name: (id: string) => string): void {
  const changed = c.requirements.filter((r) => r.kind !== 'same');
  const same = c.requirements.filter((r) => r.kind === 'same');
  const reqs = elt('div', 'cmpCard cmpReqCard');
  const rh = elt('div', 'cmpCardHead');
  rh.append(elt('b', '', 'Requirements'), elt('span', 'cmpMuted', 'one text, the words that changed marked in it'));
  reqs.append(rh);
  for (const r of cmp.showSame ? c.requirements : changed) {
    const row = elt('div', 'cmpReqRow');
    const [cls, word] = cmpKindTag[r.kind];
    row.append(cmpReqChip(r.id), wording(r.was, r.now, 'both'), elt('span', `cmpTag ${cls}`, word));
    reqs.append(row);
  }
  if (same.length) {
    const more = elt('button', 'cmpMore', cmp.showSame ? '▾ Hide the unchanged' : `▸ ${same.length} unchanged: ${same.map((r) => r.id).join(', ')}`);
    more.type = 'button';
    more.addEventListener('click', () => { cmp.showSame = !cmp.showSame; drawCompare(); });
    reqs.append(more);
  }
  if (!c.requirements.length) reqs.append(elt('div', 'cmpRow cmpMuted', 'These diagrams state no requirements.'));
  main.append(reqs);

  // Who serves each changed requirement, before and after.
  if (!changed.length) return;
  const cols = [...new Set(changed.flatMap((r) => [...r.servedWas, ...r.servedNow]))];
  const grid = elt('div', 'cmpCard');
  const gh = elt('div', 'cmpCardHead');
  gh.append(elt('b', '', 'Who serves what'), elt('span', 'cmpMuted', '● in both · + serves it now · − no longer · ~ the block changed'));
  grid.append(gh);
  if (cols.length) {
    const wrap = elt('div', 'cmpScroll');
    const table = elt('table', 'cmpMatrix');
    const tr = elt('tr');
    tr.append(elt('th', '', ''), ...cols.map((id) => elt('th', '', name(id))));
    table.append(tr);
    for (const r of changed) {
      const row = elt('tr');
      const idCell = elt('th');
      idCell.append(cmpReqChip(r.id));
      row.append(idCell);
      for (const id of cols) {
        const was = r.servedWas.includes(id), now = r.servedNow.includes(id);
        const mark = was && now ? `●${c.changedBlocks.has(id) ? ' ~' : ''}` : now ? '+' : was ? '−' : '·';
        row.append(elt('td', was && now ? (c.changedBlocks.has(id) ? 'changed' : 'both') : now ? 'new' : was ? 'gone' : 'none', mark));
      }
      table.append(row);
    }
    wrap.append(table);
    grid.append(wrap);
  } else {
    grid.append(elt('div', 'cmpRow cmpMuted', 'No block serves these requirements in either version.'));
  }
  main.append(grid);
}

/** 3 · design, opened: what each diagram changed, each opening side by side. */
/**
 * What changed in one diagram, at a glance: a line per kind (blocks, links, requirements), a chip per
 * thing, green new, amber changed, red and struck gone, the detail on hover. Kinds with nothing are left out.
 */
function cmpChangeGrid(rows: Array<[string, Array<{ kind: string; text: string; tip: string; mono?: boolean }>]>): HTMLElement {
  const grid = elt('div', 'cmpChangeGrid');
  for (const [label, chips] of rows) {
    if (!chips.length) continue;
    const line = elt('div', 'cmpChangeLine');
    line.append(elt('span', 'cmpChangeLabel', label));
    const set = elt('span', 'cmpChangeChips');
    for (const c of chips) {
      const chip = elt('span', `cmpChangeChip ${c.kind}${c.mono ? ' mono' : ''}`, c.text);
      chip.title = c.tip;
      set.append(chip);
    }
    line.append(set);
    grid.append(line);
  }
  return grid;
}

/**
 * The changed diagrams and the views drawn inside blocks as a tree by where each sits in the design
 * (bakery-orders › offering › slot-rules › scheduling-policy), each level folding open and shut. A
 * level that did not change is named only, to say where the ones below it are.
 */
interface CmpDiaParts { name: HTMLElement; tag: HTMLElement; said: string[]; detail: HTMLElement | null; open: HTMLElement }
interface CmpTreeNode { path: string; seg: string; parts?: CmpDiaParts; views: Drawn[]; kids: Map<string, CmpTreeNode> }
/**
 * One line per diagram: its name (hover to peek), Changed or New, how much changed, Side by side.
 * The caret opens what is inside it (the views drawn inside, the diagrams below); the counts open the
 * blocks, links and requirements themselves. The top level is open, the rest shut: every chip of every
 * diagram shown at once was too much to look at.
 */
function cmpDesignTree(parts: Map<string, CmpDiaParts>, views: Drawn[]): HTMLElement {
  const root: CmpTreeNode = { path: '', seg: '', views: [], kids: new Map() };
  const at = (path: string): CmpTreeNode => {
    let n = root;
    for (const seg of path.split('/').filter(Boolean)) {
      const p = n.path ? `${n.path}/${seg}` : seg;
      if (!n.kids.has(seg)) n.kids.set(seg, { path: p, seg, views: [], kids: new Map() });
      n = n.kids.get(seg)!;
    }
    return n;
  };
  for (const [title, p] of parts) at(title).parts = p;
  for (const v of views) at(v.title.split('/').slice(0, -1).join('/')).views.push(v);
  // How many diagrams changed below a node, for its line.
  const below = (n: CmpTreeNode): number => [...n.kids.values()].reduce((sum, k) => sum + (k.parts ? 1 : 0) + below(k), 0);
  const box = elt('div', 'cmpDesignTree');
  const draw = (n: CmpTreeNode, into: HTMLElement, depth: number) => {
    const node = elt('div', 'cmpDTNode');
    const head = elt('div', 'cmpDTHead');
    const inside = n.views.length + n.kids.size;
    const toggle = elt('button', 'cmpDTToggle', inside ? '▸' : '');
    toggle.type = 'button';
    toggle.disabled = !inside;
    head.append(toggle);
    const p = n.parts;
    if (p) head.append(p.name, p.tag);
    else head.append(elt('span', 'cmpDTFolder', n.seg));
    // How much: the counts (open the chips), the views drawn inside, the diagrams below.
    const said = [...(p?.said ?? [])];
    if (n.views.length) said.push(`${n.views.length} view${n.views.length === 1 ? '' : 's'}`);
    const deeper = below(n);
    if (deeper) said.push(`${deeper} inside`);
    let detailBox: HTMLElement | null = null;
    if (said.length) {
      if (p?.detail) {
        const sum = elt('button', 'cmpDTSum', `${said.join(' · ')} ▸`);
        sum.type = 'button';
        sum.title = 'Show the blocks, links and requirements that changed';
        const box2 = elt('div', 'cmpDTDetail');
        box2.hidden = true;
        box2.append(p.detail);
        detailBox = box2;
        sum.addEventListener('click', () => {
          box2.hidden = !box2.hidden;
          sum.textContent = `${said.join(' · ')} ${box2.hidden ? '▸' : '▾'}`;
        });
        head.append(sum);
      } else head.append(elt('span', 'cmpDTSaid', said.join(' · ')));
    }
    if (p) { p.open.classList.add('cmpDTOpen'); head.append(p.open); }
    node.append(head);
    if (detailBox) node.append(detailBox);
    if (inside) {
      const kids = elt('div', 'cmpDTKids');
      for (const v of n.views) {
        const b = elt('button', `cmpDTView ${v.state}`, `◇ ${v.label}`);
        b.type = 'button';
        b.append(elt('span', `cmpTag ${v.state === 'new' ? 'new' : v.state === 'checked' ? 'same' : 'changed'}`, v.state === 'new' ? 'New' : v.state === 'redrawn' ? 'Redrawn' : v.state === 'checked' ? 'Checked' : 'Changed'));
        b.title = v.state === 'checked' ? `Kiro read its code and kept it as drawn: “${v.reason ?? ''}” · ${v.file}: opens it` : `${v.file}: opens it`;
        b.addEventListener('mouseenter', (e) => viewPeekSoon(v, e));
        b.addEventListener('mouseleave', () => hideCmpPeek());
        b.addEventListener('click', () => {
          if (!state.files.some((f) => f.name === v.file)) { toast(`${v.file} is not in the project any more`); return; }
          hideCmpPeek(); closeCompare(); openFile(v.file);
        });
        kids.append(b);
      }
      for (const k of n.kids.values()) draw(k, kids, depth + 1);
      node.append(kids);
      // The top level open, and a level that is only a folder; the diagrams below it shut.
      const shut = depth > 0 && !!p;
      node.classList.toggle('shut', shut);
      toggle.textContent = shut ? '▸' : '▾';
      toggle.title = shut ? 'Open what is inside' : 'Fold';
      toggle.addEventListener('click', () => {
        const now = node.classList.toggle('shut');
        toggle.textContent = now ? '▸' : '▾';
        toggle.title = now ? 'Open what is inside' : 'Fold';
      });
    }
    into.append(node);
  };
  for (const k of root.kids.values()) draw(k, box, 0);
  return box;
}

function drawDesignDetail(main: HTMLElement, c: ReturnType<typeof compareDesign>, name: (id: string) => string): void {
  const dia = elt('div', 'cmpCard');
  const dh = elt('div', 'cmpCardHead');
  dh.append(elt('b', '', 'Diagrams'), elt('span', 'cmpMuted', 'where each sits in the design: a diagram opens side by side, a view drawn inside opens in its tab'));
  dia.append(dh);
  // Each changed diagram's row, placed in the tree below by its path.
  const toModels = cmpModels(cmp.to);
  const parts = new Map<string, CmpDiaParts>();
  for (const d of c.diagrams.filter((x) => x.kind !== 'same')) {
    const title = elt('button', 'cmpDiaName', d.title.split('/').pop()!);
    title.type = 'button';
    const file = state.files.find((x) => isDiagram(x) && historyKey(x) === d.title);
    title.disabled = !file;
    title.title = `${d.title} · ${file ? 'open this diagram' : 'not in the design any more'}`;
    if (file) {
      title.addEventListener('click', () => { hideCmpPeek(); closeCompare(); openFile(file.name); });
      title.addEventListener('mouseenter', (e) => peekSoon(d, file, e));
      title.addEventListener('mouseleave', () => hideCmpPeek());
    }
    const tag = elt('span', `cmpTag ${d.kind === 'changed' ? 'changed' : d.kind === 'new' ? 'new' : 'gone'}`, d.kind === 'changed' ? 'Changed' : d.kind === 'new' ? 'New' : 'Removed');
    const ch = d.change;
    const said: string[] = [];
    let detail: HTMLElement | null = null;
    if (ch) {
      // A chip per block and per link, coloured by what happened to it (what changed on hover), and the
      // requirements it now serves or no longer does; shown when the counts are opened.
      const reqs = new Map<string, '+' | '−'>();
      for (const x of ch.changed) for (const w of x.what) if (/^[+−]/.test(w)) for (const r of w.split(' ')) reqs.set(r.slice(1), r[0] as '+' | '−');
      const nb = ch.added.length + ch.changed.length + ch.removed.length;
      const nl = ch.linksAdded.length + ch.linksReworded.length + ch.linksRemoved.length;
      if (nb) said.push(`${nb} block${nb === 1 ? '' : 's'}`);
      if (nl) said.push(`${nl} link${nl === 1 ? '' : 's'}`);
      if (reqs.size) said.push([...reqs].map(([r, sign]) => `${sign}${r}`).join(' '));
      detail = cmpChangeGrid([
        ['Blocks', [
          ...ch.added.map((id) => ({ kind: 'new', text: name(id), tip: 'new' })),
          ...ch.changed.map((x) => ({ kind: 'chg', text: name(x.id), tip: x.what.join(', ') })),
          ...ch.removed.map((e) => ({ kind: 'gone', text: e.name, tip: 'gone' })),
        ]],
        ['Links', [
          ...ch.linksAdded.map((l) => ({ kind: 'new', text: `${name(l.from)} → ${name(l.to)}`, tip: `new${l.label ? `: ${l.label}` : ''}` })),
          ...ch.linksReworded.map((l) => ({ kind: 'chg', text: `${name(l.from)} → ${name(l.to)}`, tip: `was: ${l.was}\nnow: ${l.now}` })),
          ...ch.linksRemoved.map((l) => ({ kind: 'gone', text: `${name(l.from)} → ${name(l.to)}`, tip: 'gone' })),
        ]],
        ['Requirements', [...reqs].map(([r, sign]) => ({ kind: sign === '+' ? 'new' : 'gone', text: `${sign}${r}`, tip: sign === '+' ? 'now served here' : 'no longer served here', mono: true }))],
      ]);
    } else if (d.kind === 'new') {
      const n = toModels.get(d.title)?.elements.length ?? 0;
      if (n) said.push(`${n} block${n === 1 ? '' : 's'}`);
    }
    const open = elt('button', 'small', 'Side by side');
    open.type = 'button';
    open.disabled = d.kind !== 'changed';
    open.addEventListener('click', () => { cmp.mode = 'side'; cmp.diagram = d.title; cmp.lit = null; drawCompare(); });
    parts.set(d.title, { name: title, tag, said, detail, open });
  }
  // With the views drawn inside blocks (drawnInside), as one tree, so a run that drew a level down and
  // its views reads where each piece is: a flat list of diagrams beside a line of chips did not.
  const views = drawnInside(c).filter((x) => !c.diagrams.some((d) => d.title === x.title));
  if (parts.size || views.length) dia.append(cmpDesignTree(parts, views));
  // The platform too: what changed in where the blocks run, opening side by side like a diagram.
  const was = cmpPlatformAt(cmp.from), now = cmpPlatformAt(cmp.to);
  const pc = was || now ? comparePlatforms(was ?? NO_PLATFORM, now ?? NO_PLATFORM) : null;
  const boxNames = new Map([...(was?.boxes ?? []), ...(now?.boxes ?? [])].map((b) => [b.id, b.name] as const));
  const platformLines = pc ? platformChangeLines(pc, (id) => boxNames.get(id) ?? id) : [];
  if (platformLines.length) {
    const row = elt('div', 'cmpDiaRow');
    const left = elt('div', 'cmpDiaWhat');
    const title = elt('button', 'cmpDiaName', 'platform');
    title.type = 'button';
    const file = state.files.find((x) => !!x.platform);
    title.disabled = !file;
    title.title = file ? 'Open the platform' : 'Not in the design any more';
    if (file) title.addEventListener('click', () => { hideCmpPeek(); closeCompare(); openFile(file.name); });
    left.append(title, elt('span', `cmpTag ${was ? 'changed' : 'new'}`, was ? 'Changed' : 'New'));
    const named = (id: string) => boxNames.get(id) ?? id;
    left.append(cmpChangeGrid([
      ['Boxes', [
        ...pc!.added.map((b) => ({ kind: 'new', text: b.name, tip: `new: ${boxSaid(b)}` })),
        ...pc!.changed.map((x) => ({ kind: 'chg', text: x.box.name, tip: x.fields.map((f) => (f.field === 'holds' ? `${f.field}: ${[...(f.plus ?? []).map((p) => `+${p}`), ...(f.minus ?? []).map((m) => `−${m}`)].join(' ')}` : `${f.field}: ${f.was} → ${f.now}`)).join('\n') })),
        ...pc!.removed.map((b) => ({ kind: 'gone', text: b.name, tip: 'gone' })),
      ]],
      ['Links', [
        ...pc!.linksAdded.map((l) => ({ kind: 'new', text: `${named(l.from)} → ${named(l.to)}`, tip: `new${l.label ? `: ${l.label}` : ''}` })),
        ...pc!.linksRemoved.map((l) => ({ kind: 'gone', text: `${named(l.from)} → ${named(l.to)}`, tip: 'gone' })),
      ]],
    ]));
    const open = elt('button', 'small', 'Side by side');
    open.type = 'button';
    open.addEventListener('click', () => { cmp.mode = 'side'; cmp.diagram = 'platform'; cmp.lit = null; drawCompare(); });
    row.append(left, open);
    dia.append(row);
  }
  if (!c.diagrams.some((x) => x.kind !== 'same') && !platformLines.length) dia.append(elt('div', 'cmpRow cmpMuted', 'No diagram changed.'));
  main.append(dia);
}

/** The platform at a moment: at a draft, as drafted then; at a version, as approved (or proposed, the latest). */
function cmpPlatformAt(at: string): Platform | null {
  const vs = historyForCompare()['platform'];
  if (!vs?.length || !at) return null;
  const v = designAt({ platform: isDraft(at) ? vs : approvedVersions(vs) }, at).get('platform');
  return v ? parsePlatform(v.text) : null;
}

/** Which diagram the side by side shows: the component diagrams, then the platform. */
/** How much one diagram changed between the two moments: new, gone, a count of its changes, or none. */
function cmpDiagramChange(title: string, fromAll: Map<string, Model>, toAll: Map<string, Model>): { state: 'new' | 'gone' | 'changed' | 'same'; n: number } {
  if (isViewTitle(title)) {
    const was = viewTextAt(title, cmp.from), now = viewTextAt(title, cmp.to);
    if (!was) return { state: now ? 'new' : 'same', n: 0 };
    if (!now) return { state: 'gone', n: 0 };
    const d = viewStepChange(title, was, now);
    const n = d.added.size + d.gone.size + d.changed.size + d.linesNew.size + d.linesGone.size + d.linesChanged.size;
    return { state: was === now ? 'same' : 'changed', n: n || (was === now ? 0 : 1) };
  }
  if (title === 'platform') {
    const was = cmpPlatformAt(cmp.from), now = cmpPlatformAt(cmp.to);
    if (!was) return { state: now ? 'new' : 'same', n: 0 };
    if (!now) return { state: 'gone', n: 0 };
    const c = comparePlatforms(was, now);
    const n = c.added.length + c.removed.length + c.changed.length + c.linksAdded.length + c.linksRemoved.length;
    return { state: n ? 'changed' : 'same', n };
  }
  const a = fromAll.get(title), b = toAll.get(title);
  if (!a) return { state: b ? 'new' : 'same', n: 0 };
  if (!b) return { state: 'gone', n: 0 };
  const c = compareDesign(new Map([[title, acceptAll(a)]]), new Map([[title, acceptAll(b)]]), codeOfBlock);
  const ch = c.diagrams[0]?.change;
  const n = (ch ? ch.added.length + ch.removed.length + ch.changed.length + ch.linksAdded.length + ch.linksRemoved.length + ch.linksReworded.length : 0)
    + c.requirements.filter((r) => r.kind !== 'same').length;
  return { state: n ? 'changed' : 'same', n };
}

/**
 * Which diagram the side by side shows, as one row of tabs: the ones that changed first, each saying
 * how much, so none is missed. A dropdown hid which of a project's diagrams had changed, and a
 * reviewer opening them one by one could miss one; tabs on two rows took the drawing's height. The
 * row scrolls, and Files beside it opens every diagram and view as the review's tree nests them,
 * each with what changed, the unchanged ones too.
 */
function cmpPicker(titles: readonly string[]): HTMLElement {
  const fromAll = cmpModels(cmp.from), toAll = cmpModels(cmp.to);
  const row = elt('div', 'cmpDiaTabs');
  row.setAttribute('role', 'tablist');
  row.setAttribute('aria-label', 'Diagram');
  const go = (t: string) => { cmp.diagram = t; cmp.lit = null; drawCompare(); };
  const said = { new: 'new', gone: 'gone', changed: '', same: 'no change' } as const;
  // On the Code tab: each diagram by its code too, once the code between the two moments is read.
  const pairKey = `${cmp.from}..${cmp.to}`;
  const codeN = cmp.tab === 'code' && cmpCodeCounts?.key === pairKey ? cmpCodeCounts.counts : null;
  if (cmp.tab === 'code' && !codeN) {
    const codeFrom = codeAt(cmp.from), codeTo = codeAt(cmp.to);
    if (codeFrom && codeTo) {
      void loadCodeRange(codeFrom, codeTo, reachesNow(moments(cmpHistory()))).then((r) => {
        const counts = new Map<string, number>();
        if (r.ok) for (const b of codeView(r, toAll, fromAll).blocks.values()) if (b.files.length || b.since.length) counts.set(b.diagram, (counts.get(b.diagram) ?? 0) + 1);
        cmpCodeCounts = { key: pairKey, counts };
        if (cmp.tab === 'code' && `${cmp.from}..${cmp.to}` === pairKey && counts.size) drawCompare();
      });
    }
  }
  const changes = titles.map((t) => ({ t, ...cmpDiagramChange(t, fromAll, toAll), ...(codeN ? { code: codeN.get(t) ?? 0 } : {}) }));
  const countOf = (x: CmpDiaChange) => {
    const design = x.state === 'changed' ? `${x.n} change${x.n === 1 ? '' : 's'}` : x.state === 'same' ? '' : said[x.state];
    const code = x.code ? `code in ${x.code} block${x.code === 1 ? '' : 's'}` : '';
    // A view the same as drawn while its block's code moved on: not "no change", which read as all is well.
    const stale = x.state === 'same' && isViewTitle(x.t) && reachesNow(moments(cmpHistory())) && state.files.some((f) => targetOf(f) === x.t && viewStale(f));
    if (stale) return elt('span', 'count changed', 'not redrawn');
    return elt('span', `count ${x.state === 'same' && code ? 'changed' : x.state}`, [design, code].filter(Boolean).join(' · ') || said.same);
  };
  const files = elt('button', 'filesBtn cmpFilesBtn', '☰ Files');
  files.type = 'button';
  files.title = 'Every diagram and view, as the review’s tree, with what changed in each';
  files.setAttribute('aria-expanded', 'false');
  files.addEventListener('click', () => { if (cmpTreeClose) cmpTreeClose(); else row.append(cmpTree(changes, countOf, go, files)); });
  // Back names where it goes, so the way back to the overview is seen without trying it.
  const nav = elt('span', 'cmpNav');
  const back = elt('button', 'small cmpNavBtn back');
  back.type = 'button';
  const prev = cmpTrail.back[cmpTrail.back.length - 1], next = cmpTrail.fwd[cmpTrail.fwd.length - 1];
  back.append(elt('span', 'arrow', '←'), elt('span', 'to', prev ? cmpShortName(prev) : 'Back'));
  back.disabled = !prev;
  back.title = prev ? `Back to ${prev} (Alt+←)` : 'Back: no diagram checked before this one yet';
  back.addEventListener('click', () => cmpStep('back'));
  const fwd = elt('button', 'small cmpNavBtn fwd', '→');
  fwd.type = 'button';
  fwd.disabled = !next;
  fwd.title = next ? `Forward to ${next} (Alt+→)` : 'Forward';
  fwd.addEventListener('click', () => cmpStep('fwd'));
  nav.append(back, fwd);
  row.append(nav, files);
  // The tabs in one segmented control, as Compare's Architecture · Both · Requirements · Code.
  const seg = elt('div', 'cmpDiaSeg');
  row.append(seg);
  const quiet = (x: CmpDiaChange) => x.state === 'same' && !x.code;
  const shown = changes.filter((x) => !quiet(x) || x.t === cmp.diagram).sort((a, b) => Number(quiet(a)) - Number(quiet(b)));
  for (const x of shown) {
    const tab = elt('button', `cmpDiaTab ${x.state}${x.t === cmp.diagram ? ' on' : ''}`) as HTMLButtonElement;
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(x.t === cmp.diagram));
    tab.append(elt('span', 'name', isViewTitle(x.t) ? viewLabel(x.t) : x.t), countOf(x));
    tab.addEventListener('click', () => go(x.t));
    seg.append(tab);
  }
  // The open diagram's tab in sight, wherever it sits in the row.
  requestAnimationFrame(() => seg.querySelector<HTMLElement>('.cmpDiaTab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  const unchanged = changes.filter((x) => quiet(x) && x.t !== cmp.diagram).length;
  if (unchanged) {
    const more = elt('span', 'cmpDiaQuiet', `+ ${unchanged} unchanged`);
    more.title = 'Listed in Files, with the rest';
    row.append(more);
  }
  return row;
}

/** `code`: on the Code tab, how many of its blocks' code changed between the two moments. */
type CmpDiaChange = { t: string; state: 'new' | 'gone' | 'changed' | 'same'; n: number; code?: number };
/**
 * Per diagram, how many blocks' code changed between Compare's two moments, read once per pair. On the
 * Code tab the diagrams said "no change" (their design did not change) beside blocks marked "design
 * out of date", and a diagram whose code alone changed hid under "+ 9 unchanged".
 */
let cmpCodeCounts: { key: string; counts: Map<string, number> } | null = null;
/** Closes Compare's Files tree while it is open. */
let cmpTreeClose: (() => void) | null = null;
/** Diagrams folded in Compare's Files tree, kept while Compare redraws. */
const cmpTreeFolded = new Set<string>();
/** Compare's Files tree shows only what changed, each at its level under the diagrams it sits in. */
let cmpTreeChangedOnly = false;

/**
 * Compare's Files: the diagrams and views nested as the review's tree has them (treeParents: a
 * diagram under the block that opens into it, a view beside its block), each with what changed
 * between the two moments. One with no file today (only in the older moment) is listed at the end.
 */
function cmpTree(changes: readonly CmpDiaChange[], countOf: (x: CmpDiaChange) => HTMLElement, go: (t: string) => void, anchor: HTMLElement): HTMLElement {
  const pop = elt('div', 'cmpTree');
  pop.setAttribute('role', 'tree');
  const byTitle = new Map(changes.map((x) => [x.t, x] as const));
  const here = state.files.filter((x) => byTitle.has(targetOf(x)));
  const fileOf = new Map(here.map((x) => [targetOf(x), x] as const));
  const parent = treeParents(here);
  const kids = new Map<string, string[]>();
  const roots: string[] = [];
  for (const x of here) {
    const p = parent.get(x);
    if (!p) { roots.push(targetOf(x)); continue; }
    if (!kids.has(targetOf(p))) kids.set(targetOf(p), []);
    kids.get(targetOf(p))!.push(targetOf(x));
  }
  const rank = (t: string) => (t === 'platform' ? 0 : isViewTitle(t) ? 2 : 1);
  const order = (xs: string[]) => xs.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const all = (t: string): number => (kids.get(t) ?? []).filter((c) => !cmpTreeChangedOnly || keepsAll(c)).reduce((n, c) => n + 1 + all(c), 0);
  const keepsAll = (t: string): boolean => { const x = byTitle.get(t); return (!!x && (x.state !== 'same' || !!x.code)) || (kids.get(t) ?? []).some(keepsAll); };
  const head = elt('div', 'cmpTreeHead');
  const changedNo = changes.filter((x) => x.state !== 'same' || x.code).length;
  // Only the changed: the unchanged ones go, but a diagram with a change under it stays, dimmed, so
  // each change is still at its own level (19 rows to find 7 in).
  const only = elt('button', `switch cmpTreeOnly${cmpTreeChangedOnly ? ' on' : ''}`);
  only.type = 'button';
  only.setAttribute('role', 'switch');
  only.setAttribute('aria-checked', String(cmpTreeChangedOnly));
  only.title = 'Show only the diagrams and views that changed, under the diagrams they sit in';
  only.append(elt('span', 'track'), document.createTextNode('Changed only'));
  only.addEventListener('click', () => {
    cmpTreeChangedOnly = !cmpTreeChangedOnly;
    only.classList.toggle('on', cmpTreeChangedOnly);
    only.setAttribute('aria-checked', String(cmpTreeChangedOnly));
    draw();
  });
  head.append(elt('b', '', 'Diagrams and views'), elt('span', '', `${changedNo} of ${changes.length} changed`), only);
  const list = elt('div', 'cmpTreeBody');
  pop.append(head, list);
  const close = () => {
    pop.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', esc, true);
    cmpTreeClose = null;
  };
  const outside = (ev: Event) => { if (!pop.contains(ev.target as Node) && !anchor.contains(ev.target as Node)) close(); };
  // Escape shuts the tree, not Compare behind it.
  const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
  const draw = () => {
    list.replaceChildren();
    // The diagram open now is never folded out of sight.
    const open = fileOf.get(cmp.diagram);
    for (let p = open ? parent.get(open) : undefined; p; p = parent.get(p)) cmpTreeFolded.delete(targetOf(p));
    const changed = (t: string) => { const x = byTitle.get(t); return !!x && (x.state !== 'same' || !!x.code); };
    const keeps = (t: string): boolean => changed(t) || t === cmp.diagram || (kids.get(t) ?? []).some(keeps);
    const walk = (t: string, depth: number) => {
      if (cmpTreeChangedOnly && !keeps(t)) return;
      const x = byTitle.get(t)!;
      const under = order((kids.get(t) ?? []).filter((c) => !cmpTreeChangedOnly || keeps(c)));
      const folded = under.length > 0 && cmpTreeFolded.has(t);
      const view = isViewTitle(t);
      const b = elt('button', `treeItem cmpTreeItem ${x.state}${t === cmp.diagram ? ' on' : ''}${view ? ' view' : ''}${depth ? ' nested' : ''}${cmpTreeChangedOnly && !changed(t) ? ' path' : ''}`);
      b.type = 'button';
      b.title = `architecture/${t}.md`;
      b.style.setProperty('--depth', String(depth));
      const twist = elt('span', `twist${under.length ? '' : ' none'}${folded ? ' closed' : ''}`, under.length ? '▾' : '');
      if (under.length) {
        twist.title = folded ? `Show the ${all(t)} under it` : 'Fold';
        twist.addEventListener('click', (ev) => { ev.stopPropagation(); if (folded) cmpTreeFolded.delete(t); else cmpTreeFolded.add(t); draw(); });
      }
      const dialect = fileOf.get(t)?.dialect ?? (t === 'platform' ? 'platform' : 'static');
      const kind = elt('span', `kindTag${view ? ` ${dialect}` : ''}`, VIEW_KIND[dialect] ?? (dialect === 'static' ? 'diagram' : dialect));
      b.append(twist, elt('i', `ic ${x.state}`), elt('span', 'nm', fileOf.get(t)?.label ?? (view ? viewLabel(t) : t)), kind, countOf(x));
      if (folded) b.append(elt('span', 'ct', `+${all(t)}`));
      b.addEventListener('click', () => { close(); if (t !== cmp.diagram) go(t); });
      list.append(b);
      if (!folded) for (const c of under) walk(c, depth + 1);
    };
    for (const r of order(roots)) walk(r, 0);
    for (const x of changes.filter((y) => !fileOf.has(y.t)).sort((a, b) => a.t.localeCompare(b.t))) walk(x.t, 0);
  };
  draw();
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', esc, true);
  cmpTreeClose = close;
  requestAnimationFrame(() => pop.querySelector<HTMLElement>('.cmpTreeItem.on')?.scrollIntoView({ block: 'nearest' }));
  return pop;
}

const NO_PLATFORM: Platform = { title: 'platform', boxes: [], links: [], rules: [] };

/** A box in a few words: what it is, what it is built with, what it runs. */
const boxSaid = (b: PlatformBox) => [b.kind, b.tech, b.holds.length ? `${b.kind === 'store' || b.kind === 'queue' ? 'keeps' : 'runs'} ${b.holds.join(', ')}` : ''].filter(Boolean).join(' · ');

/** What changed in the platform, line by line: the report's list, and the side by side's card. */
function platformChangeLines(c: PlatformChange, named: (id: string) => string): Array<{ text: string; was?: string; now?: string }> {
  return [
    ...c.added.map((b) => ({ text: `new: ${b.name} (${boxSaid(b)})` })),
    ...c.changed.flatMap(({ box, fields }) => fields.map((f) => (f.field === 'holds'
      ? { text: `${box.name}: holds ${[...(f.plus ?? []).map((x) => `+${x}`), ...(f.minus ?? []).map((x) => `−${x}`)].join(' ')}` }
      : { text: `${box.name}: ${f.field}`, was: f.was, now: f.now }))),
    ...c.removed.map((b) => ({ text: `gone: ${b.name}` })),
    ...c.linksAdded.map((l) => ({ text: `new link: ${named(l.from)} → ${named(l.to)}${l.label ? ` (${l.label})` : ''}` })),
    ...c.linksRemoved.map((l) => ({ text: `link gone: ${named(l.from)} → ${named(l.to)}` })),
  ];
}

/**
 * The platform at both moments, side by side: where the blocks run and on what, drawn as the review
 * draws it (drawnAsReviewed), its new boxes green and changed ones amber, and what changed in each
 * box, field by field. It has no requirements and no code of its own, which those tabs say.
 */
function drawPlatformSide(ms: Moment[], titles: readonly string[]): void {
  const body = $('#cmpBody');
  const was = cmpPlatformAt(cmp.from) ?? NO_PLATFORM, now = cmpPlatformAt(cmp.to) ?? NO_PLATFORM;
  const c = comparePlatforms(was, now);
  const names = new Map([...was.boxes, ...now.boxes].map((b) => [b.id, b.name] as const));
  const named = (id: string) => names.get(id) ?? id;
  const strip = elt('div', 'cmpStrip');
  strip.append(cmpPicker(titles));
  const whyV = (historyForCompare()['platform'] ?? []).filter((v) => v.at > cmp.from && v.at <= cmp.to && v.why).pop();
  if (whyV?.why) { const k = stripWhy(); k.append(elt('span', 'cmpWho', whyV.outside ? 'Doppelgeist' : 'Kiro'), whyV.why); strip.append(k); }
  body.append(strip);

  if (cmp.tab === 'req' || cmp.tab === 'code') {
    body.append(elt('div', 'cmpCard cmpRow cmpMuted', cmp.tab === 'req'
      ? 'The platform states no requirements: the blocks it runs serve them, and they are compared in the component diagrams.'
      : 'The platform has no code of its own: the code of the blocks it runs is compared in the component diagrams.'));
  } else {
    const panes = elt('div', `cmpPanes${cmp.tab === 'arch' ? ' tall' : ''}`);
    const pane = (label: string, cls: string, legend: string) => {
      const p = elt('div', `cmpPane ${cls}`);
      const h = elt('div', 'cmpPaneHead');
      h.append(elt('b', '', label), elt('span', 'cmpMuted', legend));
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'cmpSvg');
      p.append(h, svg);
      panes.append(p);
      return svg;
    };
    const svgFrom = pane(`${cmpLabel(ms, cmp.from)} · ${cmpWhen(cmp.from)}`, 'from', `faded: gone in the other · ${ZOOM_KEY}+scroll to zoom, drag to move: both follow`);
    const svgTo = pane(`${cmpLabel(ms, cmp.to)} · ${cmpWhen(cmp.to)}`, 'to', 'amber: changed · green: new');
    body.append(panes);
    const added = new Set(c.added.map((b) => b.id)), gone = new Set(c.removed.map((b) => b.id)), changed = new Set(c.changed.map((x) => x.box.id));
    const mark = (svg: SVGSVGElement, side: 'from' | 'to') => {
      for (const g of svg.querySelectorAll<SVGGElement>('.node[data-id]')) {
        const id = g.getAttribute('data-id')!;
        g.classList.toggle('isGone', side === 'from' && gone.has(id));
        g.classList.toggle('isNew', side === 'to' && added.has(id));
        g.classList.toggle('isChanged', changed.has(id));
      }
    };
    // Each version as it reads, not as it was then being reviewed (no dashed proposed boxes).
    void drawCmpPair(svgFrom, platformDrawing(approvePlatform(was)), () => mark(svgFrom, 'from'), svgTo, platformDrawing(approvePlatform(now)), () => mark(svgTo, 'to'));
  }

  // What changed, a row per change: the box, what about it, and how it read at each version. A list
  // of "Backend: why: <struck><new>" left a reviewer asking what it meant.
  const card = elt('div', 'cmpCard');
  const head = elt('div', 'cmpCardHead');
  head.append(elt('b', '', 'What changed in the platform'), elt('span', 'cmpMuted', 'where the blocks run, and on what'));
  card.append(head);
  const rows: Array<[string, string, string | Node, string | Node]> = [];
  for (const b of c.added) rows.push([b.name, 'new box', '—', boxSaid(b)]);
  for (const { box, fields } of c.changed) {
    for (const f of fields) {
      if (f.field === 'holds') {
        const now = elt('span', 'cmpText');
        for (const [i, x] of box.holds.entries()) { if (i) now.append(', '); now.append((f.plus ?? []).includes(x) ? elt('ins', '', x) : x); }
        const was = elt('span', 'cmpText');
        const before = f.was.split(', ').filter(Boolean);
        for (const [i, x] of before.entries()) { if (i) was.append(', '); was.append((f.minus ?? []).includes(x) ? elt('del', '', x) : x); }
        rows.push([box.name, box.kind === 'store' || box.kind === 'queue' ? 'what it keeps' : 'what it runs', before.length ? was : '—', now]);
      } else {
        const what = f.field === 'why' ? 'why it was chosen' : f.field;
        rows.push([box.name, what, f.was ? wording(f.was, f.now, 'del') : '—', f.now ? wording(f.was, f.now, 'ins') : '—']);
      }
    }
  }
  for (const b of c.removed) rows.push([b.name, 'box gone', boxSaid(b), '—']);
  for (const l of c.linksAdded) rows.push([`${named(l.from)} → ${named(l.to)}`, 'new link', '—', l.label || 'a link']);
  for (const l of c.linksRemoved) rows.push([`${named(l.from)} → ${named(l.to)}`, 'link gone', l.label || 'a link', '—']);
  if (!rows.length) card.append(elt('div', 'cmpRow cmpMuted', 'No box or link changed.'));
  else {
    const wrap = elt('div', 'cmpScroll');
    const table = elt('table', 'cmpSideTable cmpPlatformTable');
    const hr = elt('tr');
    hr.append(elt('th', '', 'Box'), elt('th', '', 'What changed'), elt('th', 'from', cmpLabel(ms, cmp.from)), elt('th', 'to', cmpLabel(ms, cmp.to)));
    table.append(hr);
    for (const [boxName, what, was, now] of rows) {
      const tr = elt('tr', 'diff');
      const cell = (cls: string, v: string | Node) => { const td = elt('td', cls); td.append(v); return td; };
      tr.append(cell('box', boxName), cell('what', what), cell('was', was), cell('now', now));
      table.append(tr);
    }
    wrap.append(table);
    card.append(wrap);
  }
  body.append(card);
}

// ---------------------------------------------------------------- behaviour views in Compare

/** The behaviour views that have versions (dev/history.mjs, recordView). */
const viewTitles = (): string[] => Object.keys(projectHistory).filter(isViewTitle).sort();

/**
 * A view as it was at a moment: its last version by then. The first one stands for every moment
 * before it, being the view as committed when its versions began (often after the design version
 * it belongs to was approved).
 */
function viewTextAt(title: string, at: string): string | null {
  const vs = projectHistory[title];
  if (!vs?.length) return null;
  // A view is redrawn with the design version it belongs to, a little before or after it is
  // published: dated by when its file was written, a view Kiro redrew right after publishing came
  // after that version, so Compare took the old view for it and listed no change (the bakery's
  // checkout flow and order state machine). Each counts for the newest moment up to VIEW_WITH after it.
  // Only a version published within VIEW_WITH of the view, either side: unbounded backwards, the
  // ticket-holds state machine redrawn on Dec 2, with no design version near it, counted for the
  // version of the day before, and both sides of Compare showed the new view with nothing marked.
  const ms = moments(cmpHistory()).map((m) => m.at);
  const momentOf = (v: Recorded) => {
    const t = Date.parse(v.at);
    return ms.filter((m) => Math.abs(Date.parse(m) - t) <= VIEW_WITH).pop() ?? v.at;
  };
  let pick = vs[0]!;
  for (const v of vs) if (momentOf(v) <= at) pick = v;
  // Line endings are not a change: a view recorded with CRLF read as different from the same one in LF.
  return pick.text.replace(/\r\n/g, '\n');
}
/** How long after a view is written the design version it came with may be published. */
const VIEW_WITH = 15 * 60_000;

/** "attitude-estimator · flow", as its tab in the review says it. */
const viewLabel = (t: string): string => { const m = /^(?:.*\/)?([^/]+)\.(activity|seq|state)$/i.exec(t); return m ? `${m[1]} · ${VIEW_WORD[m[2]!.toLowerCase() as Dialect] ?? m[2]}` : t; };
const viewDialect = (t: string): 'activity' | 'seq' | 'state' => (/\.seq$/i.test(t) ? 'seq' : /\.state$/i.test(t) ? 'state' : 'activity');

/** A flow's steps new, gone or reworded between two of its texts (activity views; others: none). */
/**
 * What changed in a behaviour view, part by part, for every kind: its steps, states or participants
 * (new, gone, renamed) and its lines (a flow's or a state machine's transitions, keyed by their ends,
 * new, gone or relabelled; a sequence's messages, keyed by who sends what to whom, new or gone).
 * Only a flow's steps were compared before: a state machine that gained "cancelled" and "collected"
 * was drawn with nothing marked.
 */
type ViewChange = { added: Set<string>; gone: Set<string>; changed: Set<string>; linesNew: Set<string>; linesGone: Set<string>; linesChanged: Set<string>;
  nodeName: (id: string, side: 'was' | 'now') => string; lineSaid: (key: string, side: 'was' | 'now') => string; lineEnds: (key: string) => string; lineLabel: (key: string, side: 'was' | 'now') => string };
function viewStepChange(title: string, was: string, now: string): ViewChange {
  const out: ViewChange = { added: new Set(), gone: new Set(), changed: new Set(), linesNew: new Set(), linesGone: new Set(), linesChanged: new Set(), nodeName: (id) => id, lineSaid: (k) => k, lineEnds: (k) => k, lineLabel: () => '' };
  type Read = { nodes: Map<string, string>; lines: Map<string, string> };
  const read = (text: string): Read => {
    const dialect = viewDialect(title);
    if (dialect === 'seq') {
      const d = parseSequenceView(text);
      return { nodes: new Map(d.participants.map((p) => [p.id, p.name] as const)), lines: new Map(d.messages.map((m) => [`${m.from}>${m.to}:${m.label}`, m.label] as const)) };
    }
    if (dialect === 'state') {
      const d = parseStateView(text);
      return { nodes: new Map(d.states.map((s) => [s.id, s.name] as const)), lines: new Map(d.transitions.map((t) => [`${t.from}>${t.to}`, t.label] as const)) };
    }
    const d = parseActivityView(text);
    return { nodes: new Map(d.nodes.map((n) => [n.id, n.name] as const)), lines: new Map(d.edges.map((e) => [`${e.from}>${e.to}`, e.label] as const)) };
  };
  try {
    const a = read(was), b = read(now);
    for (const [id, name] of b.nodes) { if (!a.nodes.has(id)) out.added.add(id); else if (a.nodes.get(id) !== name) out.changed.add(id); }
    for (const id of a.nodes.keys()) if (!b.nodes.has(id)) out.gone.add(id);
    for (const [k, label] of b.lines) { if (!a.lines.has(k)) out.linesNew.add(k); else if (a.lines.get(k) !== label) out.linesChanged.add(k); }
    for (const k of a.lines.keys()) if (!b.lines.has(k)) out.linesGone.add(k);
    out.nodeName = (id, side) => (side === 'was' ? a : b).nodes.get(id) ?? id;
    out.lineEnds = (k) => {
      const [from, to] = (k.split(':')[0] ?? '').split('>');
      const nm = (x: string) => (x === 'start' || x === 'end' ? x : b.nodes.get(x) ?? a.nodes.get(x) ?? x);
      return `${nm(from ?? '')} → ${nm(to ?? '')}`;
    };
    out.lineLabel = (k, side) => (side === 'was' ? a : b).lines.get(k) ?? '';
    out.lineSaid = (k, side) => { const label = out.lineLabel(k, side); return `${out.lineEnds(k)}${label ? ` (${label})` : ''}`; };
  } catch { /* a view that does not parse is only shown */ }
  return out;
}

/** A behaviour view at both moments, side by side: its steps new, gone or reworded marked. */
function drawViewSide(ms: Moment[], titles: readonly string[]): void {
  const body = $('#cmpBody');
  const t = cmp.diagram;
  const was = viewTextAt(t, cmp.from) ?? '', now = viewTextAt(t, cmp.to) ?? '';
  const strip = elt('div', 'cmpStrip');
  strip.append(cmpPicker(titles));
  strip.append(elt('span', 'cmpStripWhy cmpMuted', 'A behaviour view is drawn by Kiro from the code: each side is the view as it was then.'));
  body.append(strip);
  const panes = elt('div', 'cmpPanes tall');
  const pane = (label: string, cls: string, legend: string) => {
    const p = elt('div', `cmpPane ${cls}`);
    const h = elt('div', 'cmpPaneHead');
    h.append(elt('b', '', label), elt('span', 'cmpMuted', legend));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'cmpSvg cmpViewSvg');
    p.append(h, svg);
    panes.append(p);
    return svg;
  };
  const svgFrom = pane(`${cmpLabel(ms, cmp.from)} · ${cmpWhen(cmp.from)}`, 'from', 'faded: gone in the other');
  const svgTo = pane(`${cmpLabel(ms, cmp.to)} · ${cmpWhen(cmp.to)}`, 'to', 'amber: renamed or relabelled · green: new');
  body.append(panes);
  const d = viewStepChange(t, was, now);
  // Where the reviewer arranged it in the review, so both sides read the same way round.
  const pinned = state.files.find((f) => !isDiagram(f) && targetOf(f) === t)?.layout ?? {};
  // Drawn as the review draws the view (renderDynamic, the reviewer's arrangement pinned), the two
  // sides zoomed and moved together with the zoom bar, Ctrl+scroll and a drag, as diagrams are.
  cmp.view = { zoom: 1, panX: 0, panY: 0 };
  const draw = (svg: SVGSVGElement, text: string, side: 'from' | 'to') => {
    if (!text) { svg.replaceChildren(); return; }
    const marks = () => {
      for (const g of svg.querySelectorAll<SVGGElement>('[data-id]')) {
        const id = g.getAttribute('data-id')!;
        g.classList.toggle('isGone', side === 'from' && d.gone.has(id));
        g.classList.toggle('isNew', side === 'to' && d.added.has(id));
        g.classList.toggle('isChanged', d.changed.has(id));
      }
      for (const x of svg.querySelectorAll<SVGElement>('[data-edge], [data-msg]')) {
        const k = x.getAttribute('data-edge') ?? x.getAttribute('data-msg')!;
        x.classList.toggle('isGone', side === 'from' && d.linesGone.has(k));
        x.classList.toggle('isNew', side === 'to' && d.linesNew.has(k));
        x.classList.toggle('isChanged', d.linesChanged.has(k));
      }
    };
    const drawn: CmpDrawn = { model: emptyModel(), layout: {}, ctx: null, svg, marks, view: { dialect: viewDialect(t), text, pinned } };
    try { cmp.drawn.push(drawn); paintCmp(drawn); cmpPanZoom(svg); } catch { svg.replaceChildren(); }
  };
  draw(svgFrom, was, 'from');
  draw(svgTo, now, 'to');
  // The changed parts pulse a few times as the view opens, and again on Show changes: amber, green
  // and the faded ones blink where they are, so a step or line among thirty is found at once.
  const flash = () => {
    for (const svg of [svgFrom, svgTo]) { svg.classList.remove('flashing'); void svg.getBoundingClientRect(); svg.classList.add('flashing'); }
  };
  const count = d.added.size + d.gone.size + d.changed.size + d.linesNew.size + d.linesGone.size + d.linesChanged.size;
  if (count) {
    const again = elt('button', 'small cmpFlashBtn', `✦ Show ${count} change${count === 1 ? '' : 's'}`);
    again.type = 'button';
    again.title = 'Make the changed parts blink again';
    again.addEventListener('click', flash);
    strip.append(again);
    // After the drawings are laid out (the layout engine may answer a moment later).
    setTimeout(flash, 350);
  }
  const list: string[] = [];
  for (const id of d.added) list.push(`new: ${d.nodeName(id, 'now')}`);
  for (const id of d.changed) list.push(`renamed: ${d.nodeName(id, 'was')} → ${d.nodeName(id, 'now')}`);
  for (const id of d.gone) list.push(`gone: ${d.nodeName(id, 'was')}`);
  for (const k of d.linesNew) list.push(`new: ${d.lineSaid(k, 'now')}`);
  for (const k of d.linesChanged) list.push(`relabelled: ${d.lineEnds(k)}, “${d.lineLabel(k, 'was') || 'no label'}” → “${d.lineLabel(k, 'now') || 'no label'}”`);
  for (const k of d.linesGone) list.push(`gone: ${d.lineSaid(k, 'was')}`);
  if (list.length) {
    const card = elt('div', 'cmpCard cmpWhat');
    const head = elt('div', 'cmpCardHead');
    head.append(elt('b', '', 'What changed'), elt('span', 'cmpMuted', 'its steps'));
    card.append(head, ...list.map((x) => elt('div', 'cmpRow', x)));
    body.append(card);
  }
}

function drawCompareSide(ms: Moment[]): void {
  const body = $('#cmpBody');
  body.replaceChildren();
  const fromAll = cmpModels(cmp.from), toAll = cmpModels(cmp.to);
  const titles = [...new Set([...fromAll.keys(), ...toAll.keys()])].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  // The platform too, when it has versions: where the blocks run, and on what, compared box by box.
  if (cmpPlatformAt(cmp.from) || cmpPlatformAt(cmp.to)) titles.push('platform');
  // A block's behaviour views whose flow changed between the two moments, after the diagrams.
  for (const t of viewTitles()) if (viewTextAt(t, cmp.from) !== viewTextAt(t, cmp.to)) titles.push(t);
  // Up to now: a view whose block's code changed since it was drawn, not redrawn, is listed too, said so,
  // not left out as if its behaviour were the same.
  if (reachesNow(ms)) for (const f of state.files) { const t = targetOf(f); if (!titles.includes(t) && viewStale(f)) titles.push(t); }
  if (!titles.includes(cmp.diagram)) cmp.diagram = titles[0] ?? '';
  // Another diagram opened (a tab, Files, a block's open ▸, Show in design): the one before goes on the trail.
  if (cmpTrail.at && cmpTrail.at !== cmp.diagram && !cmpTrail.moving) { cmpTrail.back.push(cmpTrail.at); cmpTrail.fwd = []; }
  cmpTrail.at = cmp.diagram;
  cmpTrail.moving = false;
  if (cmp.diagram === 'platform') { drawPlatformSide(ms, titles); return; }
  if (isViewTitle(cmp.diagram)) { drawViewSide(ms, titles); return; }
  // Each version as it reads, not as it was then being reviewed: a version recorded while proposed
  // drew dashed and purple, which looked like a difference and was none.
  const a = acceptAll(fromAll.get(cmp.diagram) ?? emptyModel()), b = acceptAll(toAll.get(cmp.diagram) ?? emptyModel());
  const c = compareDesign(new Map([[cmp.diagram, a]]), new Map([[cmp.diagram, b]]), codeOfBlock);
  const ch = c.diagrams[0]?.change ?? null;
  const name = (id: string) => c.names.get(id) ?? id;

  // The requirements this diagram serves (its blocks' ids, or its own table), worded as the design
  // states them: a subsystem's diagram usually has no requirements table of its own. Or all of them.
  const whole = compareDesign(fromAll, toAll, codeOfBlock);
  const here = new Set([...a.elements, ...b.elements].map((e) => e.id));
  const mine = new Set([...a.elements, ...b.elements].flatMap((e) => e.req).concat([...a.requirements, ...b.requirements].map((r) => r.id)));
  const scoped = cmp.reqScope === 'all' ? whole.requirements
    : whole.requirements.filter((r) => mine.has(r.id)).map((r) => ({ ...r, servedWas: r.servedWas.filter((id) => here.has(id)), servedNow: r.servedNow.filter((id) => here.has(id)) }));
  const reqName = (id: string) => whole.names.get(id) ?? id;

  // Which diagram, and what changed in it.
  const strip = elt('div', 'cmpStrip');
  strip.append(cmpPicker(titles));
  const whyV = cmpHistory()[cmp.diagram]?.filter((v) => v.at > cmp.from && v.at <= cmp.to && v.why).pop();
  const why = whyV?.why;
  if (why) { const k = stripWhy(); k.append(elt('span', 'cmpWho', whyV?.outside ? 'Doppelgeist' : 'Kiro'), why); strip.append(k); }
  body.append(strip);
  // The Code tab: each changed block's lines and commits on it, from the report's reading of git,
  // and this diagram's blocks' code under the drawings, each file opening its diff.
  const codeFrom = codeAt(cmp.from), codeTo = codeAt(cmp.to);
  const latest = reachesNow(ms);
  const codeLater = cmp.tab === 'code' && codeFrom && codeTo
    ? loadCodeRange(codeFrom, codeTo, latest).then((r) => ({ r, v: r.ok ? codeView(r, toAll, fromAll) : null }))
    : null;
  const codeMoves = designMovesOf(whole);

  // The diagram at both moments, the blocks where they are in the newer one on both sides.
  const panes = elt('div', `cmpPanes${cmp.tab === 'req' ? ' hidden' : ''}${cmp.tab === 'arch' ? ' tall' : ''}${cmp.tab === 'code' ? ' code' : ''}`);
  const pane = (label: string, cls: string, legend: string) => {
    const p = elt('div', `cmpPane ${cls}`);
    const h = elt('div', 'cmpPaneHead');
    h.append(elt('b', '', label), elt('span', 'cmpMuted', legend));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'cmpSvg');
    p.append(h, svg);
    panes.append(p);
    return svg;
  };
  // The same blocks and links at both moments (only words changed): two drawings would be the same
  // picture twice, so the newer one is drawn alone, the words that changed listed under it.
  const sameShape = !!ch && !ch.added.length && !ch.removed.length && !ch.linksAdded.length && !ch.linksRemoved.length;
  // The Code tab asks whether the code matches the newer design: that one alone, large, its code beside it.
  const svgFrom = pane(`${cmpLabel(ms, cmp.from)} · ${cmpWhen(cmp.from)}`, `from${sameShape || cmp.tab === 'code' ? ' hidden' : ''}`, `faded: gone in the other · ${ZOOM_KEY}+scroll to zoom, drag to move: both follow`);
  const svgTo = sameShape && cmp.tab !== 'code'
    ? pane(`${cmpLabel(ms, cmp.from)} → ${cmpLabel(ms, cmp.to)} · same blocks and links`, 'to', `only words changed: amber background, listed below · ${ZOOM_KEY}+scroll to zoom, drag to move`)
    : pane(`${cmpLabel(ms, cmp.to)} · ${cmpWhen(cmp.to)}`, 'to', cmp.tab === 'code'
      ? `its code since ${cmpLabel(ms, cmp.from)} · amber: code changed · green: all new · faded: no change · ✓ design kept up · ! design out of date · ✎ not built yet · ↘ changed inside · click a block`
      : 'amber: changed · green: new');
  const codePanelBox = cmp.tab === 'code' ? elt('div', 'cmpCard codePanel') : null;
  if (codePanelBox) { codePanelBox.append(elt('div', 'cmpMuted codeLoading', say('Reading the code from git…', SPOOKY.loading))); panes.append(codePanelBox); }
  body.append(panes);
  if (cmp.tab !== 'req') {
    const gone = new Set(ch?.removed.map((e) => e.id) ?? []);
    const added = new Set(ch?.added ?? []), changedIds = new Set(ch?.changed.map((x) => x.id) ?? []);
    const newLinks = new Set(ch?.linksAdded.map((l) => `${l.from}>${l.to}`) ?? []);
    void drawCmpPair(svgFrom, a, () => {
      for (const g of svgFrom.querySelectorAll<SVGGElement>('.node[data-id]')) {
        const id = g.getAttribute('data-id')!;
        g.classList.toggle('isGone', gone.has(id));
        g.classList.toggle('isChanged', changedIds.has(id));
      }
    }, svgTo, b, () => {
      // The Code tab marks what the code did instead: the design's own marks would be a second code of colours.
      if (cmp.tab === 'code') {
        if (codeLater) void codeLater.then(({ v }) => { if (v && svgTo.isConnected) codeOnDiagram(svgTo, v, codeMoves); });
        return;
      }
      for (const g of svgTo.querySelectorAll<SVGGElement>('.node[data-id]')) {
        const id = g.getAttribute('data-id')!;
        g.classList.toggle('isNew', added.has(id));
        g.classList.toggle('isChanged', changedIds.has(id));
      }
      for (const p of svgTo.querySelectorAll<SVGPathElement>('path.link[data-ends]')) {
        p.classList.toggle('isNew', (p.getAttribute('data-ends') ?? '').split(' ').some((k) => newLinks.has(k)));
      }
      if (codeLater) void codeLater.then(({ v }) => { if (v && svgTo.isConnected) codeOnDiagram(svgTo, v, codeMoves); });
    });

    // The Code tab: under the drawings, this diagram's blocks' code, as the report's Code tab has it.
    if (cmp.tab === 'code') {
      const box = elt('div', 'cmpCode cmpSideCode');
      body.append(box);
      if (!codeFrom || !codeTo) {
        box.append(codeNote(`${!codeFrom ? cmpLabel(ms, cmp.from) : cmpLabel(ms, cmp.to)} was recorded before Doppelgeist kept the commit its code was at, so its code cannot be compared. Versions from now on keep it.`));
        codePanelBox?.replaceChildren(codeNote('No code to compare for these versions.'));
      } else {
        box.append(elt('div', 'cmpMuted codeLoading', say('Reading the code from git…', SPOOKY.loading)));
        const round = cmp.round;
        void codeLater!.then(({ r, v }) => {
          if (round !== cmp.round || !box.isConnected) return;
          box.replaceChildren();
          if (!v) { box.append(codeNote(`The code cannot be compared: ${r.reason ?? 'git did not answer'}.`)); codePanelBox?.replaceChildren(codeNote('The code cannot be compared.')); return; }
          drawCodeView(box, v, codeMoves, ms, latest, here);
          // A block clicked in the drawing (not at the end of a drag): its code in the panel beside it.
          const pick = codePanelBox ? codePanel(codePanelBox, v, codeMoves, ms, here, svgTo) : null;
          svgTo.addEventListener('click', (e) => {
            if (cmpDragged || !pick) return;
            // The block under the pointer, not the event's target: the drag to pan captures the pointer
            // on the drawing (cmpPanZoom), and a click then lands on the drawing itself, never a block.
            const under = document.elementFromPoint(e.clientX, e.clientY) ?? (e.target as Element);
            const id = under.closest('.node[data-id]')?.getAttribute('data-id');
            if (id) pick(id);
          });
        });
      }
    }

    // What changed, in words: a responsibility rewritten does not show on a drawing that cuts it short.
    // Only on Architecture: on Both the drawings and the requirements say it, and on Code the code does.
    const what = elt('div', `cmpCard cmpWhat${cmp.tab === 'arch' ? '' : ' hidden'}`);
    const wh = elt('div', 'cmpCardHead');
    wh.append(elt('b', '', 'What changed'), elt('span', 'cmpMuted', 'click one to light the block on both sides'));
    what.append(wh);
    // Two tables, one per kind of change, each column one kind of fact: a list mixing a block's
    // description, its requirements and its links in one line left a reviewer to sort them out.
    const table = (cls: string, heads: string[]) => {
      const tb = elt('table', `cmpSideTable cmpWhatTable ${cls}`);
      const hr = elt('tr');
      for (const h of heads) hr.append(elt('th', '', h));
      tb.append(hr);
      return tb;
    };
    const cell = (v: string | Node | null, cls = '') => { const td = elt('td', cls); if (v !== null) td.append(v); return td; };
    const muted = (s: string) => elt('span', 'cmpMuted', s);
    const reqChips = (plus: string[], minus: string[]) => {
      const s = elt('span', 'cmpReqDelta');
      for (const r of plus) s.append(elt('ins', '', `+${r}`));
      for (const r of minus) s.append(elt('del', '', `−${r}`));
      return plus.length || minus.length ? s : muted('—');
    };
    const blocks = table('blocks', ['Block', 'Change', 'What it does', 'Requirements served']);
    const blockRow = (tag: [string, string], label: string, does: string | Node, reqs: Node, id: string) => {
      const tr = elt('tr', `${cmp.lit === `block:${id}` ? 'lit' : ''}`);
      tr.append(cell(elt('b', '', label), 'name'), cell(elt('span', `cmpTag ${tag[0]}`, tag[1]), 'kind'), cell(does), cell(reqs, 'reqs'));
      tr.title = 'Light it on both sides';
      tr.dataset['block'] = id;
      tr.addEventListener('click', () => {
        cmp.lit = cmp.lit === `block:${id}` ? null : `block:${id}`;
        relightCompare();
        for (const x of what.querySelectorAll('tr.lit')) x.classList.remove('lit');
        if (cmp.lit) tr.classList.add('lit');
      });
      blocks.append(tr);
    };
    for (const id of ch?.added ?? []) {
      const e = b.elements.find((x) => x.id === id);
      blockRow(['new', 'New'], name(id), e?.desc ? elt('span', 'cmpText', e.desc) : muted('—'), reqChips(e?.req ?? [], []), id);
    }
    for (const x of ch?.changed ?? []) {
      const was = a.elements.find((e) => e.id === x.id), now = b.elements.find((e) => e.id === x.id);
      const does = elt('span', 'cmpWhatDetail');
      if (was && now && was.desc !== now.desc) does.append(wording(was.desc, now.desc, 'both'));
      else does.append(muted('unchanged'));
      // Anything else about the block (renamed, now a store, opens into a diagram, its code), said after it.
      const rest = x.what.filter((w) => w !== 'responsibility' && !/^[+−]/.test(w));
      if (rest.length) does.append(muted(` · ${rest.join(', ')}`));
      // describeChange says them as "+R8 +R9" and "−R2".
      const ids = (sign: string) => x.what.filter((w) => w.startsWith(sign)).flatMap((w) => w.split(' ')).map((s) => s.replace(/^[+−]/, '')).filter(Boolean);
      const plus = ids('+'), minus = ids('−');
      blockRow(['changed', 'Changed'], name(x.id), does, reqChips(plus, minus), x.id);
    }
    for (const e of ch?.removed ?? []) blockRow(['gone', 'Gone'], e.name, e.desc ? elt('del', '', e.desc) : muted('—'), reqChips([], e.req), e.id);
    const links = table('links', ['Link', 'Change', 'What it carries']);
    const linkRow = (tag: [string, string], label: string, carries: string | Node, ends: { from: string; to: string }) => {
      const tr = elt('tr');
      tr.dataset['ends'] = `${ends.from}>${ends.to}`;
      tr.append(cell(elt('b', '', label), 'name'), cell(elt('span', `cmpTag ${tag[0]}`, tag[1]), 'kind'), cell(carries));
      links.append(tr);
    };
    for (const l of ch?.linksAdded ?? []) linkRow(['new', 'New'], `${name(l.from)} → ${name(l.to)}`, l.label ? elt('span', 'cmpText', l.label) : muted('—'), l);
    for (const l of ch?.linksReworded ?? []) linkRow(['changed', 'Reworded'], `${name(l.from)} → ${name(l.to)}`, wording(l.was, l.now, 'both'), l);
    for (const l of ch?.linksRemoved ?? []) linkRow(['gone', 'Gone'], `${name(l.from)} → ${name(l.to)}`, l.label ? elt('del', '', l.label) : muted('—'), l);
    // Each kind in a zone of its own, its colour down the edge and on its head (blocks blue, links
    // violet) so a long table is not read as one, and each folds away.
    const zone = (kind: 'blocks' | 'links', title: string, tb: HTMLElement) => {
      const n = tb.querySelectorAll('tr').length - 1;
      if (!n) return;
      const folded = cmp.whatFolded.has(kind);
      const z = elt('section', `cmpZone ${kind}${folded ? ' folded' : ''}`);
      const head = elt('button', 'cmpZoneHead') as HTMLButtonElement;
      head.type = 'button';
      head.setAttribute('aria-expanded', String(!folded));
      const caret = elt('span', 'caret', folded ? '▸' : '▾');
      head.append(caret, elt('b', '', title), elt('span', 'cmpZoneCount', String(n)));
      head.addEventListener('click', () => {
        const now = !cmp.whatFolded.has(kind);
        if (now) cmp.whatFolded.add(kind); else cmp.whatFolded.delete(kind);
        z.classList.toggle('folded', now);
        caret.textContent = now ? '▸' : '▾';
        head.setAttribute('aria-expanded', String(!now));
      });
      const wrap = elt('div', 'cmpScroll cmpZoneBody');
      wrap.append(tb);
      z.append(head, wrap);
      what.append(z);
    };
    zone('blocks', 'Blocks', blocks);
    zone('links', 'Links', links);
    if (!what.querySelector('table')) what.append(elt('div', 'cmpRow cmpMuted', 'Nothing changed in this diagram between these two versions.'));
    body.append(what);
  }

  // The requirements, row by row: the same requirement on the same row.
  const reqs = elt('div', `cmpCard cmpSideReqs${cmp.tab === 'arch' || cmp.tab === 'code' ? ' hidden' : ''}`);
  const rh = elt('div', 'cmpCardHead');
  const scope = elt('span', 'seg cmpScope');
  for (const [key, text] of [['diagram', 'This diagram'], ['all', 'All']] as const) {
    const s = elt('button', cmp.reqScope === key ? 'on' : '', text);
    s.type = 'button';
    s.title = key === 'diagram' ? 'The requirements this diagram\'s blocks serve' : 'Every requirement of the design';
    s.addEventListener('click', () => { cmp.reqScope = key; drawCompare(); });
    scope.append(s);
  }
  const only = elt('input') as HTMLInputElement;
  only.type = 'checkbox';
  only.id = 'cmpOnlyChanged';
  only.checked = cmp.onlyChanged;
  only.addEventListener('change', () => { cmp.onlyChanged = only.checked; drawCompare(); });
  const lab = elt('label', 'cmpOnly');
  lab.htmlFor = 'cmpOnlyChanged';
  lab.append(only, ' Only what changed');
  rh.append(elt('b', '', 'Requirements'), scope, elt('span', 'cmpMuted', 'click one to light the blocks that serve it'), lab);
  reqs.append(rh);
  const rows = scoped.filter((r) => !cmp.onlyChanged || r.kind !== 'same' || r.servedWas.join() !== r.servedNow.join());
  const wrap = elt('div', 'cmpScroll');
  const table = elt('table', 'cmpSideTable');
  const th = elt('tr');
  th.append(elt('th', '', 'ID'), elt('th', 'from', `${cmpLabel(ms, cmp.from)}`), elt('th', 'to', `${cmpLabel(ms, cmp.to)}`), elt('th', '', cmp.reqScope === 'all' ? 'Served by' : 'Served here by'));
  table.append(th);
  for (const r of rows) {
    const tr = elt('tr', `${r.kind !== 'same' ? 'diff' : ''}${cmp.lit === r.id ? ' lit' : ''}`);
    const idc = elt('td');
    idc.append(cmpReqChip(r.id));
    const was = elt('td'), now = elt('td', 'now');
    was.append(r.was === undefined ? elt('span', 'cmpMuted', '—') : wording(r.was, r.now, 'del'));
    now.append(r.now === undefined ? elt('span', 'cmpMuted', '—') : wording(r.was, r.now, 'ins'));
    const by = elt('td', 'cmpBy');
    const ids = [...new Set([...r.servedWas, ...r.servedNow])];
    ids.forEach((id, i) => {
      if (i) by.append(', ');
      const inWas = r.servedWas.includes(id), inNow = r.servedNow.includes(id);
      by.append(elt('span', inWas && inNow ? '' : inNow ? 'plus' : 'minus', `${inWas && inNow ? '' : inNow ? '+ ' : '− '}${reqName(id)}`));
    });
    tr.append(idc, was, now, by);
    tr.title = 'Light the blocks that serve it in both diagrams';
    tr.addEventListener('click', () => { cmp.lit = cmp.lit === r.id ? null : r.id; relightCompare(); for (const x of table.querySelectorAll('tr')) x.classList.remove('lit'); if (cmp.lit) tr.classList.add('lit'); });
    table.append(tr);
  }
  wrap.append(table);
  if (rows.length) reqs.append(wrap);
  const hidden = scoped.length - rows.length;
  if (hidden) reqs.append(elt('div', 'cmpRow cmpMuted', `${hidden} unchanged requirement${hidden === 1 ? '' : 's'} hidden (${scoped.filter((r) => !rows.includes(r)).map((r) => r.id).join(', ')}).`));
  if (!scoped.length) reqs.append(elt('div', 'cmpRow cmpMuted', cmp.reqScope === 'all' ? 'The design states no requirements.' : 'No block of this diagram serves a requirement.'));
  body.append(reqs);
}

/**
 * The diagram at both moments, each side as the review draws that version (drawnAsReviewed): the
 * same places, lines and connectors as there, and so the same places on both sides wherever the
 * review keeps them. A diagram no longer open in the review is laid out once, for the newer
 * version, the older one placed on those positions.
 */
async function drawCmpPair(svgFrom: SVGSVGElement, from: Model, marksFrom: () => void, svgTo: SVGSVGElement, to: Model, marksTo: () => void): Promise<void> {
  const round = cmp.round;
  const f = state.files.find((x) => (cmp.diagram === 'platform' ? !!x.platform : isDiagram(x) && historyKey(x) === cmp.diagram));
  const ctx = f ? contextOf(f) : null;
  let sides: Array<{ model: Model; layout: Layout; geometry?: Geometry }>;
  if (f) {
    sides = await Promise.all([drawnAsReviewed(f, cmp.from, from), drawnAsReviewed(f, cmp.to, to)]);
  } else {
    const r = svgTo.getBoundingClientRect();
    let layout = arrangeAll(to);
    try {
      const [best] = await candidates(to, { ports: new Set(), style: state.routeStyle, merge: state.showBuses },
        { w: r.width > 200 ? r.width : 700, h: r.height > 200 ? r.height : 420 }, state.engine, state.direction);
      if (best) layout = best.layout;
    } catch { /* Doppelgeist's own arrangement */ }
    sides = [{ model: from, layout: mergeLayout(from, layout) }, { model: to, layout }];
  }
  if (round !== cmp.round) return;
  cmp.view = { zoom: 1, panX: 0, panY: 0 };
  for (const svg of [svgFrom, svgTo]) cmpPanZoom(svg);
  const [a, b] = sides as [typeof sides[0], typeof sides[0]];
  for (const d of [
    { model: a.model, layout: a.layout, ctx, svg: svgFrom, marks: marksFrom, ...(a.geometry ? { geometry: a.geometry } : {}) },
    { model: b.model, layout: b.layout, ctx, svg: svgTo, marks: marksTo, ...(b.geometry ? { geometry: b.geometry } : {}) },
  ]) {
    cmp.drawn.push(d);
    paintCmp(d);
  }
}

/**
 * A block's "open ▸" in Compare: its own diagram, compared at the same two moments, as the review
 * opens it. Pressed there it did nothing, and the reviewer had to find the diagram among the tabs.
 */
function cmpOpenDetail(model: Model, id: string, path: string): void {
  const detail = path || model.elements.find((e) => e.id === id)?.detail;
  if (!detail || detail === cmp.diagram) return;
  cmp.diagram = detail;
  cmp.lit = null;
  drawCompare();
}

function paintCmp(d: CmpDrawn): void {
  if (d.view) {
    // The review's own drawing of the view, then Compare's zoom and pan over the box it fitted.
    // As the review asks for it (drawDynamicView): ELK's layout, drawn again when it is ready. Without
    // onLayout the renderer stops at its first, quick layout, and Compare showed the flow differently.
    const round = cmp.round;
    renderDynamic(d.svg, d.view.dialect, d.view.text, { pinned: d.view.pinned, onLayout: () => { if (cmp.round === round && cmp.drawn.includes(d)) paintCmp(d); } });
    const vb = d.svg.viewBox.baseVal;
    d.fitted = vb && vb.width ? { x: vb.x, y: vb.y, w: vb.width, h: vb.height } : undefined;
    applyCmpView();
    d.marks();
    return;
  }
  const block = cmp.lit?.startsWith('block:') ? cmp.lit.slice(6) : null;
  const lit = block ? new Set([block]) : cmp.lit ? new Set(d.model.elements.filter((e) => e.req.includes(cmp.lit!)).map((e) => e.id)) : null;
  d.fitted = render(d.svg, d.model, d.layout, null, { ...inertHandlers, onDragStart: cmpPressBlock, onOpenDetail: (id: string, path: string) => cmpOpenDetail(d.model, id, path) }, state.routeStyle, state.showBuses, { ...cmp.view }, lit, d.ctx, d.geometry) ?? undefined;
  d.marks();
}

/**
 * A block clicked in either of Compare's drawings: lit on both sides, as its row below lights it, and
 * what changed about it said in a card beside it, from that row and the rows of its links. Read only
 * in the table below the drawings, its change took a scroll down and back up for every block.
 */
function cmpPressBlock(id: string, down: PointerEvent): void {
  window.addEventListener('pointerup', (up) => {
    if (Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) > 5) return; // a drag moved the view
    cmp.lit = `block:${id}`;
    relightCompare();
    for (const x of document.querySelectorAll('#cmpView .lit')) x.classList.remove('lit');
    const row = document.querySelector<HTMLElement>(`#cmpView tr[data-block="${CSS.escape(id)}"]`);
    row?.classList.add('lit');
    showCmpCard(id, row, up.clientX, up.clientY);
    cmpCardOpened = performance.now();
  }, { once: true });
}

/** When a block's card opened: the click that ends that press is not a click elsewhere. */
let cmpCardOpened = 0;
function closeCmpCard(): void { document.querySelector('.cmpBlockCard')?.remove(); }

function showCmpCard(id: string, row: HTMLElement | null, x: number, y: number): void {
  closeCmpCard();
  const card = elt('div', 'cmpBlockCard');
  const links = [...document.querySelectorAll<HTMLElement>('#cmpView tr[data-ends]')]
    .filter((tr) => (tr.dataset['ends'] ?? '').split('>').includes(id));
  const nameOf = (tr: HTMLElement) => tr.querySelector('td.name')?.textContent ?? '';
  const head = elt('div', 'cmpCardHead');
  const label = row ? nameOf(row) : (cmp.drawn.flatMap((d) => d.model.elements).find((e) => e.id === id)?.name ?? id);
  head.append(elt('b', '', label));
  const tag = row?.querySelector('.cmpTag');
  if (tag) head.append(tag.cloneNode(true));
  const close = elt('button', 'cmpCardClose', '×');
  close.type = 'button';
  close.title = 'Close';
  close.addEventListener('click', closeCmpCard);
  head.append(close);
  card.append(head);
  if (row) {
    const cells = row.querySelectorAll('td');
    const what = elt('div', 'cmpCardLine');
    what.append(elt('span', 'cmpCardKey', 'What it does'), cells[2]!.cloneNode(true));
    const reqs = elt('div', 'cmpCardLine');
    reqs.append(elt('span', 'cmpCardKey', 'Requirements'), cells[3]!.cloneNode(true));
    card.append(what, reqs);
  }
  if (links.length) {
    const ls = elt('div', 'cmpCardLine');
    ls.append(elt('span', 'cmpCardKey', `Links (${links.length})`));
    const list = elt('ul', 'cmpCardLinks');
    for (const tr of links.slice(0, 6)) {
      const li = elt('li');
      const t = tr.querySelector('.cmpTag');
      if (t) li.append(t.cloneNode(true));
      li.append(elt('span', '', ` ${nameOf(tr)} `), tr.querySelectorAll('td')[2]!.cloneNode(true));
      list.append(li);
    }
    if (links.length > 6) list.append(elt('li', 'cmpMuted', `and ${links.length - 6} more, in the table below`));
    ls.append(list);
    card.append(ls);
  }
  if (!row && !links.length) card.append(elt('div', 'cmpMuted', 'No change to this block between these two versions.'));
  document.body.append(card);
  // Beside the pointer, kept on screen.
  const r = card.getBoundingClientRect();
  card.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - r.width - 8))}px`;
  card.style.top = `${Math.max(8, Math.min(y + 14, innerHeight - r.height - 8))}px`;
}

/** The pointer moved the view since it went down: the click that ends that drag is not a click outside. */
let cmpDragged = false;

/** Both sides shown at the shared zoom and offset, without drawing them again. */
function applyCmpView(): void {
  const { zoom, panX, panY } = cmp.view;
  for (const d of cmp.drawn) {
    const f = d.fitted;
    if (!f) continue;
    const vw = f.w / zoom, vh = f.h / zoom;
    d.svg.setAttribute('viewBox', `${f.x + f.w / 2 + panX - vw / 2} ${f.y + f.h / 2 + panY - vh / 2} ${vw} ${vh}`);
  }
  for (const n of document.querySelectorAll('#cmpBody .cmpZoomBar .pct')) n.textContent = `${Math.round(zoom * 100)}%`;
}

/** Both sides fitted again to their panes as they are now, at 100%: measured afresh, not the fit of when they were drawn. */
function refitCompare(): void {
  cmp.view = { zoom: 1, panX: 0, panY: 0 };
  for (const d of cmp.drawn) paintCmp(d);
  applyCmpView();
}

/**
 * Buttons to zoom a drawing in Compare, both sides together: what Ctrl and the wheel do, for a
 * reviewer who does not know that (or has no wheel). About the drawing's middle, as far as it goes.
 */
function cmpZoomBar(svg: SVGSVGElement): void {
  const pane = svg.parentElement;
  if (!pane || pane.querySelector(':scope > .cmpZoomBar')) return;
  const bar = elt('div', 'cmpZoomBar');
  const step = (by: number) => {
    const z = Math.max(1, Math.min(8, cmp.view.zoom * by));
    // About the middle of what is shown: the pan, in diagram units, is kept as it is.
    cmp.view.zoom = z;
    if (z === 1) { cmp.view.panX = 0; cmp.view.panY = 0; }
    applyCmpView();
  };
  const button = (text: string, title: string, run: () => void) => {
    const b = elt('button', 'small', text) as HTMLButtonElement;
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', (e) => { e.stopPropagation(); run(); });
    return b;
  };
  bar.append(
    button('−', 'Zoom out (both sides)', () => step(1 / 1.25)),
    elt('span', 'pct', `${Math.round(cmp.view.zoom * 100)}%`),
    button('+', `Zoom in (both sides) · or hold ${ZOOM_KEY} and scroll`, () => step(1.25)),
    button('Fit', 'Show the whole drawing again (both sides)', refitCompare),
  );
  // A drag that starts on the bar moves nothing.
  bar.addEventListener('pointerdown', (e) => e.stopPropagation());
  pane.append(bar);
}

/**
 * Zoom and move on either side, and the other follows: Ctrl+scroll zooms about the pointer, a drag
 * moves, a double-click fits both again. Two small drawings side by side could not be read; zoomed
 * on one, the same blocks are at the same place on the other.
 */
/** Said over a drawing scrolled past without Ctrl, briefly: how to zoom it instead. */
const ZOOM_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
function cmpZoomHint(svg: SVGSVGElement): void {
  const pane = svg.parentElement;
  if (!pane) return;
  let hint = pane.querySelector<HTMLElement>(':scope > .cmpZoomHint');
  if (!hint) { hint = elt('div', 'cmpZoomHint', `Hold ${ZOOM_KEY} and scroll to zoom`); pane.append(hint); }
  hint.classList.add('on');
  clearTimeout(Number(hint.dataset['t'] ?? 0));
  hint.dataset['t'] = String(window.setTimeout(() => hint!.classList.remove('on'), 1200));
}

function cmpPanZoom(svg: SVGSVGElement): void {
  if (svg.dataset['panzoom']) return;
  svg.dataset['panzoom'] = '1';
  cmpZoomBar(svg);
  const fittedOf = () => cmp.drawn.find((d) => d.svg === svg)?.fitted;
  svg.addEventListener('wheel', (e) => {
    const f = fittedOf();
    if (!f) return;
    // The wheel scrolls the page; Ctrl (⌘ on a Mac) with it zooms, as on a map. Zooming on every
    // wheel turned a reader scrolling down to the requirements into one zooming a drawing in. A
    // trackpad's pinch arrives as a wheel with Ctrl, so it still zooms.
    if (!e.ctrlKey && !e.metaKey) { cmpZoomHint(svg); return; }
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    const z0 = cmp.view.zoom, z1 = Math.max(1, Math.min(8, z0 * Math.exp(-e.deltaY * 0.0015)));
    const cx = f.x + f.w / 2 + cmp.view.panX, cy = f.y + f.h / 2 + cmp.view.panY;
    // The point under the pointer stays under it.
    const px = cx + ((e.clientX - r.left) / r.width - 0.5) * (f.w / z0), py = cy + ((e.clientY - r.top) / r.height - 0.5) * (f.h / z0);
    cmp.view.zoom = z1;
    cmp.view.panX = px - (px - cx) * (z0 / z1) - (f.x + f.w / 2);
    cmp.view.panY = py - (py - cy) * (z0 / z1) - (f.y + f.h / 2);
    applyCmpView();
  }, { passive: false });
  let drag: { x: number; y: number; panX: number; panY: number; id: number } | null = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !fittedOf()) return;
    // A drag moves the view; it never selects the diagram's text (and so never opens the browser's text menu).
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    drag = { x: e.clientX, y: e.clientY, panX: cmp.view.panX, panY: cmp.view.panY, id: e.pointerId };
    cmpDragged = false;
    svg.setPointerCapture(e.pointerId);
    svg.classList.add('panning');
  });
  svg.addEventListener('pointermove', (e) => {
    const f = fittedOf();
    if (!drag || !f || e.pointerId !== drag.id) return;
    const r = svg.getBoundingClientRect();
    if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3) cmpDragged = true;
    cmp.view.panX = drag.panX - ((e.clientX - drag.x) / r.width) * (f.w / cmp.view.zoom);
    cmp.view.panY = drag.panY - ((e.clientY - drag.y) / r.height) * (f.h / cmp.view.zoom);
    applyCmpView();
  });
  const stop = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    svg.classList.remove('panning');
    if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
  };
  svg.addEventListener('pointerup', stop);
  svg.addEventListener('pointercancel', stop);
  svg.addEventListener('dblclick', refitCompare);
  // Drawn into the pane as it measured then, which can be before the page around it settles (the
  // code panel beside it, the strip above): fitted again whenever the pane changes size, so the
  // drawing never opens small with Fit needed to make it fill its pane.
  let was = '';
  new ResizeObserver(() => {
    const r = svg.getBoundingClientRect();
    const now = `${Math.round(r.width)}x${Math.round(r.height)}`;
    if (!r.width || !r.height || now === was) return;
    const first = !was;
    was = now;
    const d = cmp.drawn.find((x) => x.svg === svg);
    if (d && !first) paintCmp(d);
  }).observe(svg);
}
const relightCompare = () => { for (const d of cmp.drawn) paintCmp(d); };

/** The report as Markdown, for a review record or a pull request. */
function compareMarkdown(): string {
  const ms = moments(cmpHistory());
  const c = compareDesign(cmpModels(cmp.from), cmpModels(cmp.to), codeOfBlock);
  const name = (id: string) => c.names.get(id) ?? id;
  const md = (was?: string, now?: string) => (was === undefined || now === undefined ? (now ?? was ?? '')
    : wordDiff(was, now).map((p) => (p.kind === 'same' ? p.text : p.kind === 'del' ? `~~${p.text.trim()}~~ ` : `**${p.text.trim()}** `)).join(''));
  const out = [`# ${state.source}: ${cmpLabel(ms, cmp.from)} → ${cmpLabel(ms, cmp.to)}`, '', `${cmpWhen(cmp.from)} → ${cmpWhen(cmp.to)}`, ''];
  for (const r of cmpReasons()) out.push(`> **${r.who}:** ${r.text}`, '');
  out.push('## Requirements', '');
  const changed = c.requirements.filter((r) => r.kind !== 'same');
  for (const r of changed) out.push(`- **${r.id}** (${cmpKindTag[r.kind][1].toLowerCase()}): ${md(r.was, r.now)}${r.servedNow.length ? ` *Served by ${r.servedNow.map(name).join(', ')}.*` : ''}`);
  if (!changed.length) out.push('No requirement changed.');
  out.push('', '## Diagrams', '');
  for (const d of c.diagrams.filter((x) => x.kind !== 'same')) {
    out.push(`- **${d.title}** (${d.kind})`);
    for (const x of d.change?.changed ?? []) out.push(`  - ${name(x.id)}: ${x.what.join(', ')}`);
    if (d.change?.added.length) out.push(`  - new: ${d.change.added.map(name).join(', ')}`);
    if (d.change?.removed.length) out.push(`  - gone: ${d.change.removed.map((e) => e.name).join(', ')}`);
    for (const l of d.change?.linksAdded ?? []) out.push(`  - new link: ${name(l.from)} → ${name(l.to)}${l.label ? ` (${l.label})` : ''}`);
  }
  return `${out.join('\n')}\n`;
}

$('#btnCompare').addEventListener('click', openCompare);
$('#cmpClose').addEventListener('click', closeCompare);
$('#cmpMode').addEventListener('click', () => { cmp.mode = cmp.mode === 'side' ? 'report' : 'side'; cmp.lit = null; drawCompare(); });
$('#cmpSwap').addEventListener('click', () => { [cmp.from, cmp.to] = [cmp.to, cmp.from]; drawCompare(); });
$('#cmpFrom').addEventListener('change', () => { cmp.from = ($('#cmpFrom') as HTMLSelectElement).value; drawCompare(); });
$('#cmpTo').addEventListener('change', () => { cmp.to = ($('#cmpTo') as HTMLSelectElement).value; drawCompare(); });
for (const b of document.querySelectorAll<HTMLButtonElement>('#cmpTabs button')) {
  b.addEventListener('click', () => { cmp.tab = (b.dataset['tab'] as typeof cmp.tab) ?? 'both'; drawCompare(); });
}
$('#cmpCopy').addEventListener('click', async () => {
  const text = compareMarkdown();
  try { await navigator.clipboard.writeText(text); toast('copied as Markdown'); } catch { toast('the browser refused the clipboard'); }
});
window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('#cmpView').hidden) closeCompare(); });
// A block or requirement lit from its row goes dark again on a click anywhere else in Compare
// (not on a row that lights one, and not at the end of a drag that moved the view).
// Every press starts afresh: a drag sets it again as it moves.
$('#cmpView').addEventListener('pointerdown', () => { cmpDragged = false; }, true);
$('#cmpView').addEventListener('click', (e) => {
  if (cmpDragged) { cmpDragged = false; return; }
  // The press on a block that opened its card: the drawing holds the pointer to pan, so the click
  // that follows lands on the drawing, not the block, and closed the card the moment it opened.
  if (performance.now() - cmpCardOpened < 500 || (e.target as Element).closest('#cmpView svg [data-id], .cmpBlockCard')) return;
  closeCmpCard();
  if (!cmp.lit || (e.target as Element).closest('.cmpWhatRow, #cmpView tr')) return;
  cmp.lit = null;
  relightCompare();
  for (const x of document.querySelectorAll('#cmpView .lit')) x.classList.remove('lit');
});

// ---------------------------------------------------------------- what is left to do

/**
 * Two things wait on the reviewer: changes to approve, and approved blocks whose code is missing
 * or out of date. Each block says which on the canvas, the header counts both across the
 * project, and each button opens a preview of exactly what it will write or send.
 */
interface GenItem { id: string; name: string; req: string[]; file: OpenFile; state: 'generate' | 'regenerate' }

/** Approved blocks whose code is missing or out of date, once each. An external system is
 *  someone else's code, so never; a context pill is drawn where its block really lives. */
function toGenerate(): GenItem[] {
  const out = new Map<string, GenItem>();
  for (const f of state.files) {
    if (f.dialect !== 'static') continue;
    for (const e of f.model.elements) {
      // A subsystem block has no code of its own: its parts do, in the diagram it opens into.
      if (e.status !== 'approved' || e.kind === 'external' || e.detail || f.ports.has(e.id) || out.has(e.id)) continue;
      const d = state.drift[e.id];
      if (d === 'no-code' || d === 'stale') out.set(e.id, { id: e.id, name: e.name, req: e.req, file: f, state: d === 'stale' ? 'regenerate' : 'generate' });
    }
  }
  return [...out.values()];
}

/** The block's id and name, then those of each subsystem around it, innermost first. */
function refsOf(it: GenItem): string[] {
  const refs = [it.id, it.name];
  const seen = new Set<OpenFile>();
  for (let f: OpenFile | undefined = it.file; f && !seen.has(f);) {
    seen.add(f);
    const rel: string = archPath(f.name).rel.replace(/\.md$/i, '');
    const outer: OpenFile | undefined = state.files.find((g) => g.dialect === 'static' && g.model.elements.some((e) => e.detail === rel));
    const e = outer?.model.elements.find((x) => x.detail === rel);
    if (e) refs.push(e.id, e.name);
    f = outer;
  }
  return refs;
}

/** What a block's code will be written in: its platform box, or TypeScript when there is none. */
function builtWith(it: GenItem): string {
  const b = boxOf(it);
  return `${b.box} · ${b.tech}${b.kept ? ` · kept in ${b.kept}` : ''}`;
}

/** The platform box a block is built in, its technology, and the store it is kept in. */
function boxOf(it: GenItem): { box: string; tech: string; kept?: string } {
  const p = state.files.find((f) => f.platform)?.platform;
  if (!p) return { box: 'TypeScript', tech: `src/${it.id}.ts` };
  const kind = state.files.filter((f) => f.dialect === 'static').flatMap((f) => f.model.elements).find((e) => e.id === it.id)?.kind ?? 'component';
  const at = placeOf(p, refsOf(it), kind);
  if (!at.runs) return { box: 'No box', tech: 'Kiro picks one from the platform' };
  return { box: at.runs.name, tech: at.runs.tech, ...(at.uses ? { kept: at.uses.tech } : {}) };
}

/** How many approved blocks the agent would have work to do for. */
const needsCode = (): number => toGenerate().length;

/** Diagrams with changes waiting for approval. */
const toApprove = (): OpenFile[] => state.files.filter((f) => f.editable && (f.dialect === 'static' || f.dialect === 'platform') && pendingOf(f) > 0);

/** Changes waiting in a file: blocks in a diagram, boxes in the platform. */
function pendingOf(f: OpenFile): number {
  return f.platform ? pendingBoxes(f.platform).length : pendingCount(f.model);
}

/** True while a platform waits for approval: code is built on it, so Generate waits too. */
const platformWaiting = (): boolean => state.files.some((f) => f.dialect === 'platform' && pendingOf(f) > 0);

/** Diagrams ticked in the Approve preview; the open one starts ticked, the rest are a choice. */
let approveTicks = new Set<string>();
/** Diagrams ticked in the Generate preview (all, when it opens), and those opened up to show each block. */
let generateTicks: Set<string> | null = null;
const generateOpen = new Set<string>();
let sheetKind: 'approve' | 'generate' | null = null;

function openWorkSheet(kind: 'approve' | 'generate'): void {
  sheetKind = kind;
  if (kind === 'generate') { generateTicks = null; generateOpen.clear(); }
  if (platformBox) { platformBox = null; draw(); } // one panel at a time
  if (kind === 'approve') {
    const open = active();
    const files = toApprove();
    approveTicks = new Set(files.filter((f) => f.name === open?.name).map((f) => f.name));
    if (!approveTicks.size && files.length === 1) approveTicks.add(files[0]!.name);
  }
  void drawWorkSheet();
}

function closeWorkSheet(): void {
  sheetKind = null;
  $('#workSheet').hidden = true;
}

const elt = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const reqChips = (req: string[]) => { const s = elt('span', 'reqs'); for (const r of req) s.append(elt('span', 'wreq', r)); return s; };
const designOf = (f: OpenFile) => archPath(f.name).rel.replace(/\.md$/i, '');

async function drawWorkSheet(): Promise<void> {
  const sheet = $('#workSheet');
  if (!sheetKind) { sheet.hidden = true; return; }
  const kind = sheetKind;
  sheet.replaceChildren();
  sheet.hidden = false;
  sheet.className = kind;
  const head = elt('div', 'wsHead');
  const close = elt('button', 'ghost icon', '×');
  close.addEventListener('click', closeWorkSheet);

  if (kind === 'approve') {
    const files = toApprove();
    head.append(elt('span', 'wsTag approve', 'Approve'), elt('b', '', files.length ? `${files.length} diagram(s) with changes` : 'Nothing to approve'), elt('span', 'sp'), close);
    sheet.append(head);
    const sec = elt('div', 'wsSec');
    sec.append(elt('div', 'wsLbl', 'Tick the diagrams to approve. Each is written where it lives.'));
    let newCode = 0, mapped = 0;
    // A block whose Code already names files of the project (Kiro mapped it from that code) has its
    // code: approving it gives Generate nothing to do.
    const codeFiles = codeMap ? Object.keys(codeMap.files) : [];
    const hasCode = (e: ArchElement) => !!e.code?.length && filesOf(e, codeFiles).length > 0;
    for (const f of files) {
      const row = elt('label', 'wsFile');
      const cb = elt('input');
      cb.type = 'checkbox';
      cb.checked = approveTicks.has(f.name);
      cb.addEventListener('change', () => { if (cb.checked) approveTicks.add(f.name); else approveTicks.delete(f.name); void drawWorkSheet(); });
      const what = elt('div');
      const title = elt('div');
      title.append(elt('b', '', f.label), elt('span', 'wsPath', ` → architecture/${archPath(f.name).rel}${f.isNew ? ' · new diagram' : ''}`));
      what.append(title);
      for (const b of f.platform ? pendingBoxes(f.platform) : []) {
        const li = elt('div', 'wsItem');
        li.append(elt('span', 'wsMark modified', b.status === 'changed' ? '~' : '+'), elt('span', '', b.tech && b.tech.toLowerCase() !== b.name.toLowerCase() ? `${b.name}: ${b.tech}` : b.name),
          elt('span', 'wsState modified', b.status === 'changed' ? `was ${b.was ?? '?'}` : b.source));
        what.append(li);
      }
      for (const e of f.model.elements.filter((x) => x.status !== 'approved' && !f.ports.has(x.id))) {
        const li = elt('div', 'wsItem');
        const mark = e.status === 'proposed' ? '+' : e.status === 'removed' ? '−' : '~';
        li.append(elt('span', `wsMark ${e.status}`, mark), elt('span', '', e.name), elt('span', `wsState ${e.status}`, e.status === 'proposed' ? 'new' : e.status === 'removed' ? 'taken out' : 'changed'), reqChips(e.req));
        what.append(li);
        if (cb.checked && e.kind !== 'external' && !e.detail && e.status !== 'removed') { if (hasCode(e)) mapped++; else newCode++; }
      }
      row.append(cb, what);
      sec.append(row);
    }
    sheet.append(sec);
    const ticked = files.filter((f) => approveTicks.has(f.name));
    const platformTicked = ticked.some((x) => x.platform);
    const afterwards = needsCode() + newCode;
    sheet.append(elt('div', 'wsNote', !ticked.length ? 'Tick at least one diagram.'
      : platformTicked && newCode === 0 ? `Approving the platform lets Generate start: ${needsCode()} block(s) are built on it.`
      : afterwards === 0 ? `${mapped ? `Its ${mapped} block(s) already have their code, mapped from it` : 'No block needs code'}: nothing to generate afterwards.`
      : `Afterwards ${newCode} more block(s) need code${mapped ? ` (${mapped} already have theirs)` : ''}, so Generate goes from ${needsCode()} to ${afterwards}.`));
    const foot = elt('div', 'wsFoot');
    const cancel = elt('button', 'ghost', 'Cancel');
    cancel.addEventListener('click', closeWorkSheet);
    const only = elt('button', '', 'Approve');
    const both = elt('button', 'workBtn approve', 'Approve, then Generate');
    only.disabled = both.disabled = !ticked.length;
    only.addEventListener('click', () => void busyWhile([only, both, $('#btnApprove')], () => approveTicked(false)));
    both.addEventListener('click', () => void busyWhile([both, only, $('#btnApprove')], () => approveTicked(true)));
    // Nothing would need code afterwards (a map of code that is there): Approve alone, as the main action.
    if (afterwards === 0 && !platformTicked && ticked.length) { only.className = 'workBtn approve'; foot.append(cancel, only); }
    else foot.append(cancel, only, both);
    sheet.append(foot);
    return;
  }

  const all = toGenerate();
  /**
   * Grouped by the diagram each block is drawn in, one line per diagram, its blocks named on
   * a second line and shown one by one only when opened. The technology is said once, at the
   * top, with how many blocks it builds. Twenty-four blocks each repeating "Application · Java
   * 21 · Spring Boot, REST/JSON API" was a list nobody could review. A diagram can be left
   * out, to generate a part at a time.
   */
  const groups = new Map<string, GenItem[]>();
  for (const it of all) groups.set(it.file.name, [...(groups.get(it.file.name) ?? []), it]);
  if (!generateTicks) generateTicks = new Set(groups.keys());
  const items = all.filter((it) => generateTicks!.has(it.file.name));
  head.append(elt('span', 'wsTag generate', 'Generate'),
    elt('b', '', all.length ? `${items.length} of ${all.length} block(s) · ${[...groups.keys()].filter((n) => generateTicks!.has(n)).length} of ${groups.size} diagram(s)` : 'Nothing to generate'),
    elt('span', 'sp'), close);
  sheet.append(head);

  if (all.length) {
    const tech = new Map<string, number>();
    for (const it of items) { const b = boxOf(it); const k = `${b.box} · ${b.tech}`; tech.set(k, (tech.get(k) ?? 0) + 1); }
    const sum = elt('div', 'wsSec');
    sum.append(elt('div', 'wsLbl', 'Built with'));
    const chips = elt('div', 'wsTech');
    for (const [k, n] of tech) chips.append(elt('span', 'wsTechChip', `${k} · ${n} block${n === 1 ? '' : 's'}`));
    sum.append(chips);
    sheet.append(sum);
  }

  const sec = elt('div', 'wsSec');
  sec.append(elt('div', 'wsLbl', 'By diagram: untick one to leave it for later'));
  for (const [name, group] of groups) {
    const f = group[0]!.file;
    const row = elt('div', 'wsDiag wsGenDiag');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = generateTicks.has(name);
    cb.addEventListener('change', () => { if (cb.checked) generateTicks!.add(name); else generateTicks!.delete(name); void drawWorkSheet(); });
    const what = elt('div', 'wsGenWhat');
    const title = elt('div');
    const boxes = new Map<string, number>();
    for (const it of group) { const b = boxOf(it).box; boxes.set(b, (boxes.get(b) ?? 0) + 1); }
    const stale = group.filter((it) => it.state === 'regenerate').length;
    title.append(elt('b', '', f.label),
      elt('span', 'wsPath', ` · ${group.length} block${group.length === 1 ? '' : 's'}${stale ? ` (${stale} out of date)` : ''} · ${[...boxes].map(([b, n]) => (boxes.size > 1 ? `${b} ×${n}` : b)).join(', ')}`));
    const open = generateOpen.has(name);
    const toggle = elt('button', `wsGenToggle${open ? ' open' : ''}`, '›');
    toggle.title = open ? 'Hide the blocks' : 'Show each block';
    toggle.addEventListener('click', () => { if (generateOpen.has(name)) generateOpen.delete(name); else generateOpen.add(name); void drawWorkSheet(); });
    what.append(title);
    if (!open) what.append(elt('div', 'wsGenNames', group.map((it) => `${it.name}${it.state === 'regenerate' ? ' ↻' : ''}`).join(', ')));
    row.append(cb, toggle, what, reqChips([...new Set(group.flatMap((it) => it.req))].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }))));
    row.classList.toggle('off', !cb.checked);
    sec.append(row);
    if (open) {
      for (const it of group) {
        const one = elt('div', 'wsGen wsGenOne');
        const left = elt('div');
        const b = boxOf(it);
        left.append(elt('b', '', it.name), elt('span', 'wsPath', ` · ${it.state === 'regenerate' ? 'out of date' : 'no code yet'} · ${b.box}${b.kept ? `, kept in ${b.kept}` : ''}`));
        one.append(left, reqChips(it.req));
        sec.append(one);
      }
    }
  }
  const waiting = toApprove().flatMap((f) => f.model.elements.filter((e) => e.status !== 'approved' && e.status !== 'removed' && e.kind !== 'external' && !e.detail && !f.ports.has(e.id)));
  if (waiting.length) sec.append(elt('div', 'wsNote', `Not included: ${waiting.slice(0, 4).map((e) => e.name).join(', ')}${waiting.length > 4 ? ` and ${waiting.length - 4} more` : ''} wait for approval first.`));
  sheet.append(sec);
  if (!items.length) return;

  // The exact request and command, from the server, so the preview is what will be sent.
  const cmdSec = elt('div', 'wsSec');
  const cmdLbl = elt('div', 'wsLbl', 'Sent to the Kiro CLI');
  const cmd = elt('pre', 'wsCmd', 'preparing the request…');
  cmdSec.append(destinationRow(), cmdLbl, cmd);
  sheet.append(cmdSec);
  const first = items[0]!;
  const markSec = elt('div', 'wsSec');
  markSec.append(elt('div', 'wsLbl', "Each block's code is marked so it traces back here"),
    elt('pre', 'wsCode', `// @doppel:begin block=${first.id} req=${first.req.join(',') || 'R1'} design=${designOf(first.file)}\n…\n  // @doppel:req ${first.req[0] ?? 'R1'} -- what this part does\n…\n// @doppel:end block=${first.id}`));
  sheet.append(markSec);
  const foot = elt('div', 'wsFoot');
  const copy = elt('button', 'ghost', 'Copy command');
  const send = elt('button', 'workBtn generate', `▶ Send ${items.length} block${items.length === 1 ? '' : 's'} to Kiro`);
  foot.append(copy, send);
  sheet.append(foot);

  if (kiroReady && !kiroReady.installed) sheet.insertBefore(elt('div', 'wsWarn', 'The Kiro CLI is not installed: install it, then press ⟳.'), cmdSec);
  else if (kiroReady && !kiroReady.loggedIn) sheet.insertBefore(elt('div', 'wsWarn', 'The Kiro CLI is not signed in: run kiro-cli login in a terminal, then press ⟳.'), cmdSec);

  let plan: { command?: string; viaTerminal?: boolean } = {};
  try {
    const res = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: items.map((x) => x.id), send: false }) });
    if (res.headers.get('content-type')?.includes('application/json')) plan = await res.json() as typeof plan;
  } catch { /* no server: nothing to send with */ }
  if (sheetKind !== 'generate') return;
  cmd.textContent = plan.command ?? 'No project server here, so there is no request to send.';
  cmdLbl.textContent = plan.viaTerminal ? 'The request' : 'Run this in a terminal in the project';
  copy.addEventListener('click', () => { void navigator.clipboard?.writeText(plan.command ?? '').then(() => toast('command copied')); });
  send.hidden = !plan.viaTerminal;
  if (!plan.viaTerminal) copy.className = 'workBtn generate';
  send.dataset.kiro = 'generate';
  send.addEventListener('click', () => void busyWhile([send, $('#btnGenerate')], () => sendGeneration(items.map((x) => x.id))));
}

// ---------------------------------------------------------------- platform

/** The box selected on the Platform tab, whose decision the panel shows. */
let platformBox: string | null = null;

/** Every block and subsystem of the component diagrams, by id and by name. */
function elementsById(): Map<string, { name: string; detail?: string; kind: string; status: string }> {
  const out = new Map<string, { name: string; detail?: string; kind: string; status: string }>();
  for (const f of state.files) {
    if (f.dialect !== 'static') continue;
    for (const e of f.model.elements) if (!out.has(e.id) && !f.ports.has(e.id)) out.set(e.id, e);
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
function findElement(ref: string) {
  const all = elementsById();
  return all.get(ref) ?? [...all.values()].find((e) => norm(e.name) === norm(ref));
}

/** What a chip on a platform box says: the subsystem or block it names. */
function labelOfHeld(ref: string): string {
  return findElement(ref)?.name ?? ref;
}

/**
 * How many blocks a box's choice decides. A subsystem counts the blocks inside it that this
 * box runs: its services, not the stores a database box holds or the gateway a box of its own
 * runs. Without that, Services claimed all 23 blocks of three subsystems; it runs 15.
 */
function blocksIn(b: PlatformBox): number {
  if (b.kind === 'host' || b.kind === 'external') return 0;
  const p = active()?.platform;
  const elsewhere = new Set((p?.boxes ?? []).filter((x) => x.id !== b.id && x.kind !== 'host').flatMap((x) => x.holds.map(norm)));
  const fits = (kind: string) => (b.kind === 'store' ? kind === 'store' : b.kind === 'queue' ? kind === 'queue' : b.kind === 'client' ? kind === 'ui' : kind !== 'store' && kind !== 'queue');
  let n = 0;
  for (const ref of b.holds) {
    const e = findElement(ref);
    if (!e) continue;
    if (e.detail) {
      const inner = state.files.find((f) => f.dialect === 'static' && archPath(f.name).rel.replace(/\.md$/i, '') === e.detail);
      n += inner ? inner.model.elements.filter((x) => !inner.ports.has(x.id) && x.kind !== 'external' && !x.detail
        && fits(x.kind) && !elsewhere.has(norm(x.id)) && !elsewhere.has(norm(x.name))).length : 0;
    } else n += 1;
  }
  return n;
}

function drawPlatformPanel(): void {
  const panel = $('#platformPanel');
  const f = active();
  const b = f?.platform?.boxes.find((x) => x.id === platformBox);
  if (!f?.platform || !b) { panel.hidden = true; return; }
  panel.hidden = false;
  panel.replaceChildren();
  const head = elt('div', 'ppHead');
  const close = elt('button', 'ghost icon', '×');
  close.addEventListener('click', () => { platformBox = null; draw(); });
  const tag = b.status === 'changed' ? 'changed' : b.source === 'assumed' && b.status !== 'approved' ? 'assumed by Kiro' : b.source === 'repo' ? 'in use' : b.status;
  const t = elt('div');
  t.append(elt('span', `ppTag ${b.status} src-${b.source}`, tag), elt('b', '', b.name), elt('div', 'ppSub', `${b.kind}${b.holds.length ? ` · holds ${b.holds.map(labelOfHeld).join(', ')}` : ''}`));
  head.append(t, close);
  panel.append(head);

  const n = blocksIn(b);
  const sec = (label: string) => { const d = elt('div', 'ppSec'); d.append(elt('div', 'ppLbl', label)); panel.append(d); return d; };

  const built = sec('Built with');
  if (b.kind === 'external' || b.source === 'repo') {
    built.append(elt('div', 'ppNote', b.source === 'repo'
      ? `${b.tech} · read from the repository. To change it, change the code, or ask Kiro below.`
      : `${b.tech || '—'} · someone else's system: Doppelgeist does not build it.`));
  } else {
    let pick = b.tech;
    const options = [...new Set([b.tech, ...suggestionsFor(b.kind)].filter(Boolean))];
    const custom = elt('input', 'ppInput');
    custom.placeholder = 'Or type your own…';
    const why = elt('input', 'ppInput');
    why.placeholder = 'Why (shown to the reviewer and to Kiro)';
    const keep = elt('input');
    keep.type = 'checkbox';
    keep.checked = true;
    const rows: HTMLElement[] = [];
    for (const o of options) {
      const row = elt('button', `ppOpt${o === pick ? ' on' : ''}`);
      row.type = 'button';
      row.append(elt('span', '', o), elt('span', 'ppHint', o === b.tech ? 'current' : ''));
      row.addEventListener('click', () => { pick = o; custom.value = ''; for (const r of rows) r.classList.toggle('on', r === row); });
      rows.push(row);
      built.append(row);
    }
    custom.addEventListener('input', () => { pick = custom.value.trim() || b.tech; for (const r of rows) r.classList.remove('on'); });
    const keepRow = elt('label', 'ppKeep');
    keepRow.append(keep, elt('span', '', ' Keep this: Kiro may not change it'));
    const save = elt('button', 'workBtn approve', 'Use this');
    save.addEventListener('click', () => {
      if (!pick || pick === b.tech) { toast('pick a different technology first'); return; }
      f.platform = changeBox(f.platform!, b.id, pick, why.value, keep.checked);
      syncPlatform(f);
      f.text = printPlatform(f.platform);
      f.edited = true;
      toast(`${b.name}: ${pick}, waiting for approval`);
      draw();
    });
    built.append(custom, why, keepRow, save);
    if (n) built.append(elt('div', 'ppImpact', `Changing it means ${n} block${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} code in the new technology: approve, then Generate.`));
  }

  if (b.why) sec('Why').append(elt('div', 'ppNote', b.why));

  const ask = sec('Ask Kiro, in your own words');
  const text = elt('textarea', 'ppInput ppText');
  text.placeholder = `e.g. "our team only knows Python" or "must run on our Azure subscription"`;
  const send = elt('button', '', 'Send to Kiro');
  send.addEventListener('click', async () => {
    const request = text.value.trim();
    if (!request) { toast('write what you want changed first'); return; }
    try {
      const res = await fetch('/api/ask-kiro', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request, box: b.name, cli: chosenCli ?? undefined }) });
      const data = await res.json() as { ok?: boolean; where?: string; hint?: string; command?: string; request?: string };
      if (!data.ok) { toast(data.hint ?? 'could not send it'); if (data.command) await navigator.clipboard?.writeText(data.command).catch(() => undefined); return; }
      text.value = '';
      awaitReceipt(data.request ?? '', data.where ?? 'Kiro', 'Its answer comes back here as a change to the platform, to approve.');
    } catch { toast('could not reach the project server'); }
  });
  ask.append(text, destinationRow(), send);
}

// ---------------------------------------------------------------- which Kiro CLI gets it

/**
 * Where "Send to Kiro" will type, said before it is pressed: the Kiro CLI running in this
 * project, as the person would recognise its window ("Kiro CLI in Command Prompt, started
 * 16:15"), with a choice when there are several and a button that brings that window forward
 * without typing anything. Then, once sent, the CLI's own prompt hook confirms it took the
 * request (cli-hook.mjs), so "sent" is never a guess.
 */
interface KiroCli { pid: number; label: string; startedBy: string; trusted?: boolean }

/**
 * Whether Kiro works without asking in a Kiro CLI Doppelgeist starts (bin/cli-bridge.mjs, TRUST_TOOLS:
 * every tool, --trust-all-tools). On unless turned off; the
 * project server keeps it. Shown in every Kiro CLI row, so it is seen wherever a request goes to Kiro.
 */
let cliTrustOn: boolean | null = null;
let cliTrustLoad: Promise<void> | null = null;
const loadCliTrust = () => (cliTrustLoad ??= fetch('/api/cli-trust').then((r) => r.json()).then((r: { on?: boolean }) => { cliTrustOn = r.on !== false; }).catch(() => { cliTrustOn = null; }));
function trustToggle(onChange: () => void): HTMLElement {
  const box = elt('label', 'wsTrust');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = cliTrustOn !== false;
  box.title = 'Kiro uses its tools without asking you first: reads and writes files, runs commands (tests, the trace script) and uses Doppelgeist’s tools (kiro-cli --trust-all-tools). '
    + 'Set when Doppelgeist starts a Kiro CLI; a CLI you started yourself keeps how it was started. Turn it off to approve each step in the Kiro CLI window.';
  cb.addEventListener('change', async () => {
    cliTrustOn = cb.checked;
    // One setting: every Kiro CLI row on the page says the same.
    for (const other of document.querySelectorAll<HTMLInputElement>('.wsTrust input')) other.checked = cb.checked;
    try { await fetch('/api/cli-trust', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: cb.checked }) }); } catch { /* kept in this page until the server answers */ }
    toast(cb.checked ? 'Auto approve on: Kiro works without asking in a Kiro CLI started from here' : 'Auto approve off: Kiro asks before each step in a Kiro CLI started from here');
    onChange();
  });
  box.append(cb, document.createTextNode('Auto approve'));
  return box;
}
let chosenCli: number | null = null;

/**
 * The CLIs of this project, looked up once for a while: the platform panel is rebuilt on every
 * redraw, and asking the server each time had it running PowerShell over and over.
 */
let clisSeen: { at: number; answer: Promise<{ list: KiroCli[]; bridge: boolean; canStart?: boolean; startCommand?: string }> } | null = null;
function projectClis(): Promise<{ list: KiroCli[]; bridge: boolean; canStart?: boolean; startCommand?: string }> {
  if (clisSeen && Date.now() - clisSeen.at < 15_000) return clisSeen.answer;
  const answer = fetch('/api/kiro-clis')
    .then((res) => res.json() as Promise<{ bridge: boolean; clis: KiroCli[]; canStart?: boolean; startCommand?: string }>)
    .then((r) => ({ list: r.clis ?? [], bridge: !!r.bridge, canStart: !!r.canStart, startCommand: r.startCommand }))
    .catch(() => ({ list: [] as KiroCli[], bridge: false }));
  clisSeen = { at: Date.now(), answer };
  return answer;
}

function destinationRow(opts: { compact?: boolean } = {}): HTMLElement {
  const row = elt('div', opts.compact ? 'wsDest compact' : 'wsDest');
  /** In a narrow panel the CLI is named in a few words; the full name is on hover. */
  const short = (label: string) => (opts.compact ? label.replace(/^Kiro CLI in an? /i, '').replace(/\s*\(process (\d+)\)/i, ' · pid $1').replace(/^./, (c) => c.toUpperCase()) : label);
  // Filled again by Look again: a Kiro CLI started after the page looked is found without a reload.
  const fill = async (): Promise<void> => {
    await loadCliTrust();
    const label = elt('span', 'wsDestLbl', 'Goes to');
    const where = elt('span', 'wsDestWhere', opts.compact ? 'looking for Kiro CLI…' : 'looking for your Kiro CLI…');
    const dot = elt('i', 'wsDestDot');
    row.replaceChildren(...(opts.compact ? [dot, where] : [label, where]));
    const { list, bridge, canStart, startCommand } = await projectClis();
    if (!list.length) {
      chosenCli = null;
      if (!bridge) {
        where.textContent = 'Kiro in the IDE: a Kiro CLI in its terminals, else its chat';
        // The extension opens a Kiro CLI when none runs, with this setting too (extension.js, openCliWindow).
        if (cliTrustOn !== null) row.append(trustToggle(() => void fill()));
        return;
      }
      // Nothing found to send to: start one from here, or by hand with the command shown, and look
      // again. There is always a button, so it is never a guess which CLI gets the request.
      where.textContent = opts.compact ? 'No Kiro CLI running' : 'no Kiro CLI is running in this project yet.';
      where.title = 'Requests from Doppelgeist are typed into a Kiro CLI running in this project folder.';
      const cmd = elt('code', 'wsDestCmd', startCommand ?? 'kiro-cli chat');
      cmd.title = 'The command, to start it yourself in a terminal in the project folder';
      const again = elt('button', 'ghost wsDestShow', 'Look again');
      again.title = 'Look again for a Kiro CLI running in this project';
      again.addEventListener('click', () => { clisSeen = null; void fill(); });
      if (canStart) {
        const start = elt('button', 'wsDestShow wsDestStart', opts.compact ? 'Start' : 'Start Kiro CLI');
        start.title = 'Open a Kiro CLI for this project in a new window. Requests then go there.';
        start.addEventListener('click', async () => {
          start.setAttribute('disabled', '');
          start.textContent = 'Starting…';
          try {
            const r = await (await fetch('/api/kiro-clis/start', { method: 'POST' })).json() as { ok: boolean; hint?: string };
            if (!r.ok) { toast(r.hint ?? 'the Kiro CLI could not be started'); void fill(); return; }
          } catch { toast('no project server'); void fill(); return; }
          toast('a Kiro CLI is starting in a new window');
          // It takes a few seconds to come up: look for it until it is there, then show where requests go.
          const look = async (tries: number): Promise<void> => {
            clisSeen = null;
            const { list: now } = await projectClis();
            if (now.length || tries <= 0) { void fill(); return; }
            setTimeout(() => void look(tries - 1), 2500);
          };
          setTimeout(() => void look(8), 2500);
        });
        if (opts.compact) { start.title += ` (${cmd.textContent})`; again.textContent = '↻'; row.append(start, again); }
        else row.append(start, again, cmd);
      } else if (opts.compact) { again.textContent = '↻'; again.title += `: start one with ${cmd.textContent}`; row.append(again); }
      else row.append(cmd, again);
      if (cliTrustOn !== null) row.append(trustToggle(() => { clisSeen = null; void fill(); }));
      return;
    }
    if (!list.some((c) => c.pid === chosenCli)) chosenCli = list[0]!.pid;
    row.classList.add('found');
    if (list.length === 1) { where.textContent = short(list[0]!.label); where.title = list[0]!.label; }
    else {
      const pick = document.createElement('select');
      pick.className = 'wsDestPick';
      for (const c of list) { const o = document.createElement('option'); o.value = String(c.pid); o.textContent = short(c.label); o.title = c.label; pick.append(o); }
      pick.value = String(chosenCli);
      pick.addEventListener('change', () => { chosenCli = Number(pick.value); });
      where.replaceChildren(pick);
    }
    // Ghost mode waits for the reviewer to say which CLI: the row flashes, with the choice and its button.
    if (cliWaiting && opts.compact) {
      row.classList.add('confirm');
      const use = elt('button', 'wsDestShow wsDestStart', '✓ Use this one');
      use.title = 'Send the request to this Kiro CLI, and the next ones too';
      use.addEventListener('click', () => { cliConfirmed = chosenCli; cliWaiting?.(true); });
      const not = elt('button', 'ghost wsDestShow', 'Not now');
      not.addEventListener('click', () => cliWaiting?.(false));
      row.append(use, not);
      if (cliTrustOn !== null) row.append(trustToggle(() => void fill()));
      return;
    }
    const show = elt('button', 'ghost wsDestShow', opts.compact ? 'Show' : 'Show it');
    show.title = 'Bring that window to the front, typing nothing';
    show.addEventListener('click', async () => {
      const r = await (await fetch('/api/kiro-clis/show', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pid: chosenCli }) })).json() as { ok: boolean };
      if (!r.ok) toast('that Kiro CLI could not be found any more');
    });
    row.append(show);
    if (cliTrustOn !== null) {
      row.append(trustToggle(() => void fill()));
      // A CLI started without it asks before each step whatever the box says: said, not hidden.
      const chosen = list.find((c) => c.pid === chosenCli);
      if (cliTrustOn && chosen && chosen.trusted === false) {
        const asks = elt('span', 'wsTrustNote', 'still asks');
        asks.title = 'It was started without letting Kiro work without asking. Close it and start one from here, or approve each step in its window.';
        row.append(asks);
      }
    }
  };
  void fill();
  return row;
}

/**
 * Before Ghost mode asks Kiro (Generate inner diagram, and the other asks): a Kiro CLI to type
 * into. None running: one is started in a window of its own and the ask waits for it to come
 * up. Some running: the reviewer confirms which, once a session, in the Kiro section on the left,
 * which flashes until they do. Without the bridge (Kiro in the IDE) the server finds the target.
 */
let cliConfirmed: number | null = null;
let cliWaiting: ((ok: boolean) => void) | null = null;
async function ensureCli(): Promise<boolean> {
  clisSeen = null;
  const { list, bridge, canStart } = await projectClis();
  if (!bridge) return true;
  if (!list.length) {
    if (!canStart) { toast('No Kiro CLI is running in this project: start one, then ask again.'); return false; }
    try {
      const r = await (await fetch('/api/kiro-clis/start', { method: 'POST' })).json() as { ok: boolean; hint?: string };
      if (!r.ok) { toast(r.hint ?? 'the Kiro CLI could not be started'); return false; }
    } catch { toast('no project server'); return false; }
    toast('Starting a Kiro CLI for this project: the request goes to it once it is up.');
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      clisSeen = null;
      const { list: now } = await projectClis();
      if (now.length) { chosenCli = now[0]!.pid; cliConfirmed = chosenCli; ghost.cliChanged(); return true; }
    }
    ghost.cliChanged();
    toast('The Kiro CLI did not come up: check its window, then ask again.');
    return false;
  }
  if (cliConfirmed !== null && list.some((c) => c.pid === cliConfirmed)) { chosenCli = cliConfirmed; return true; }
  cliWaiting?.(false);
  toast('Choose the Kiro CLI for this request under Kiro, on the left.');
  let mine: ((ok: boolean) => void) | null = null;
  const ok = await new Promise<boolean>((resolve) => {
    mine = resolve;
    cliWaiting = resolve;
    if (ghostOn) ghost.cliChanged(); else showCliChooser();
  });
  // A newer ask took over while this one waited: its question stays up.
  if (cliWaiting === mine) {
    cliWaiting = null;
    if (ghostOn) ghost.cliChanged(); else hideCliChooser();
  }
  return ok;
}

/**
 * With Ghost mode off there is no Kiro section, so the left panel shows up for the one question,
 * which Kiro CLI, and goes again once it is answered (or the ask is dropped).
 */
let cliChooser: HTMLElement | null = null;
function showCliChooser(): void {
  hideCliChooser();
  const left = $('#ghostLeft');
  const card = elt('div', 'cliPick');
  card.append(elt('div', 'gTitle', 'Kiro'), elt('div', 'gNote', 'Which Kiro CLI should take this request?'), destinationRow({ compact: true }));
  left.append(card);
  left.classList.add('choosing');
  cliChooser = card;
  if (!state.panels) document.body.classList.add('treeOpen');
  ghost.draw(false); // lays the panel out through showFiles
}
function hideCliChooser(): void {
  if (!cliChooser) return;
  cliChooser.remove();
  cliChooser = null;
  $('#ghostLeft').classList.remove('choosing');
  if (!state.panels) document.body.classList.remove('treeOpen');
  ghost.draw(ghostOn);
}

let receipt: { request: string; where: string; then: string; since: number; timer: number } | null = null;

function awaitReceipt(request: string, where: string, then: string, pressed = true): void {
  if (receipt) clearTimeout(receipt.timer);
  askedKiro = true;
  if (pressed) kiroWorkStarted();
  // Only a Kiro CLI with Doppelgeist's agent says it took a request (bin/cli-hook.mjs). Kiro's chat
  // never does, so waiting for it would end in a warning about a CLI nobody used.
  if (/chat/i.test(where) && !/cli/i.test(where)) {
    receipt = null;
    showRun(`Sent to ${where}. ${then}`, false);
    return;
  }
  showRun(`Typed into ${where}. Waiting for it to take the request…`, false);
  const timer = window.setTimeout(() => {
    if (receipt?.timer !== timer) return;
    showRun(`Typed into ${where}, but it has not said it took the request. A Kiro CLI started without --agent doppel cannot say so: check its window. ${then}`, false);
    receipt = null;
    kiroWorkEnded(); // it cannot say when it is done either: the window says the rest
  }, 30_000);
  receipt = { request, where, then, since: Date.now(), timer };
  // A quick CLI takes the request while it is still being typed, so its receipt can arrive before
  // the server has answered the page and this wait has begun. It was kept: count it now.
  const early = earlyReceipt;
  earlyReceipt = null;
  if (early && Date.now() - early.seen < 60_000) gotReceipt(early.prompt, early.at, early.seen);
}

/** A request went to Kiro and its banner ("Sent to Kiro's chat…") is up until Kiro's proposal arrives. */
let askedKiro = false;

/** Kiro's answer is here: the banner saying it would come back has done its job. */
function answeredByKiro(): void {
  if (!askedKiro) return;
  askedKiro = false;
  // Its answer is here; a CLI that says when its turn ends goes on turning until then.
  if (!kiroWork?.confirmed) kiroWorkEnded();
  if (receipt) { clearTimeout(receipt.timer); receipt = null; }
  $('#runBanner').hidden = true;
}

/** The last receipt that came with nothing waiting for it, and when the page heard it. */
let earlyReceipt: { prompt: string; at: string; seen: number } | null = null;

function gotReceipt(prompt: string, at: string, seen = Date.now()): void {
  if (!receipt) { earlyReceipt = { prompt, at, seen }; return; }
  if (kiroWork) kiroWork.confirmed = true;
  const when = new Date(at);
  // Typing into a CLI's window takes a few seconds, all before the wait begins.
  if (!Number.isNaN(when.getTime()) && when.getTime() < receipt.since - 60_000) return;
  if (seen < receipt.since - 60_000) return;
  // The CLI says what it took; an older Kiro CLI may not, and then any prompt just now counts.
  const head = (x: string) => x.replace(/\s+/g, ' ').trim().slice(0, 40);
  if (prompt && head(prompt) !== head(receipt.request)) return;
  clearTimeout(receipt.timer);
  const time = (Number.isNaN(when.getTime()) ? new Date() : when).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  showRun(`✓ ${receipt.where} took the request at ${time}. ${receipt.then}`, false);
  $('#runBanner').classList.add('done');
  receipt = null;
}

async function approveTicked(thenGenerate: boolean): Promise<void> {
  const files = toApprove().filter((f) => approveTicks.has(f.name));
  if (!files.length) return;
  const written: string[] = [];
  for (const f of files) {
    if (await approveFile(f)) { written.push(archPath(f.name).rel); continue; }
    // No project server: only the open diagram can be saved, through the browser.
    closeWorkSheet();
    if (f.name === active()?.name) await approveWithoutServer(f);
    else toast(`could not write ${f.label}: no project server`);
    return;
  }
  // The rest of the same answer: the diagrams Kiro said still match are accepted with it.
  const stillMatch = Object.keys(codeMap?.unchanged ?? {}).map((t) => state.files.find((x) => isDiagram(x) && !x.platform && archPath(x.name).rel.replace(/\.md$/i, '') === t)).filter((x): x is OpenFile => !!x);
  const accepted: string[] = [];
  for (const x of stillMatch) if (await acceptStillMatches(x)) accepted.push(x.label);
  toast(`${say('wrote', `${SPOOKY.sealed}: wrote`)} ${written.map((w) => `architecture/${w}`).join(', ')}${accepted.length ? `; Kiro said ${accepted.join(', ')} still match${accepted.length === 1 ? 'es' : ''}: accepted` : ''}`);
  await reloadProject(false);
  if (state.compareOn) await refreshCompare();
  if (thenGenerate && needsCode()) openWorkSheet('generate');
  else closeWorkSheet();
}

async function sendGeneration(ids: string[]): Promise<void> {
  try {
    const res = await fetch('/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, send: true, cli: chosenCli ?? undefined }) });
    const data = await res.json() as { ok?: boolean; where?: string; hint?: string; request?: string };
    if (!data.ok) { toast(data.hint ?? 'could not send the request'); return; }
    closeWorkSheet();
    $('#runOutput').textContent = '';
    awaitReceipt(data.request ?? '', data.where ?? 'the Kiro CLI', say('Watch it there and approve each step; press ⟳ here when it is done.', `${SPOOKY.conjuring} watch Kiro there and approve each step; press ⟳ here when it is done.`));
  } catch {
    toast('could not reach the project server');
  }
}

$('#btnApprove').addEventListener('click', () => (sheetKind === 'approve' ? closeWorkSheet() : openWorkSheet('approve')));
$('#btnGenerate').dataset.kiro = 'generate';
$('#btnGenerate').addEventListener('click', () => (sheetKind === 'generate' ? closeWorkSheet() : openWorkSheet('generate')));
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && sheetKind) closeWorkSheet(); });

/** Whether the Kiro CLI can actually be asked to do anything, checked up front so the
 *  answer is visible before a run is spent rather than a minute into one. */
let kiroReady: { installed: boolean; loggedIn: boolean; who?: string } | null = null;

async function refreshKiroStatus() {
  try {
    const res = await fetch('/api/kiro-status');
    if (!res.headers.get('content-type')?.includes('application/json')) return;
    kiroReady = await res.json() as { installed: boolean; loggedIn: boolean; who?: string };
  } catch {
    kiroReady = null; // no server: the preview will say so
  }
  draw();
}

function showRun(text: string, running: boolean) {
  const banner = $('#runBanner');
  banner.hidden = false;
  banner.classList.toggle('done', false);
  banner.classList.toggle('failed', false);
  $('#runText').textContent = text;
  $('#btnRunDetails').hidden = running || !$('#runOutput').textContent;
  $('#btnDismissRun').hidden = running;
}

$('#btnRunDetails').addEventListener('click', () => {
  const out = $('#runOutput');
  out.hidden = !out.hidden;
  $('#btnRunDetails').textContent = out.hidden ? 'Details' : 'Hide';
});
$('#btnDismissRun').addEventListener('click', () => {
  $('#runBanner').hidden = true;
  kiroWorkEnded(); // closed: the reviewer no longer waits on it
  $('#runOutput').hidden = true;
});

// ---------------------------------------------------------------- a project with code, no architecture

/**
 * The first view of a project that has code but no architecture yet: Kiro maps it as it is, the
 * platform and the top level with each block's code, and the review opens on that. Its blocks
 * then open into inner diagrams mapped from their own code (right-click, Generate inner diagram).
 */
let mapStart: { files: number; folders: string[] } | null = null;

async function projectCodeFiles(): Promise<string[]> {
  try { return Object.keys(((await (await fetch('/api/codemap')).json()) as { files?: Record<string, string> }).files ?? {}); } catch { return []; }
}

/** The folders the code is in, most files first: `src/`, `lib/`, and `.` for files at the top. */
function topFolders(files: string[]): string[] {
  const n = new Map<string, number>();
  for (const f of files) { const top = f.includes('/') ? `${f.split('/')[0]}/` : '.'; n.set(top, (n.get(top) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

/**
 * Offers the map when the project has code and nothing drawn or proposed. True when it does. Asked on
 * opening and after every reload, so emptying a project in the page brings the offer back as it
 * would after a reopen.
 */
async function offerMapStart(): Promise<boolean> {
  if (mapStart) return true;
  if (state.files.length || proposals.length || state.source === 'no project server') return false;
  const code = await projectCodeFiles();
  // Something was drawn or proposed while the code was being listed: the offer is not needed any more.
  if (!code.length || state.files.length || proposals.length) return false;
  mapStart = { files: code.length, folders: topFolders(code) };
  draw();
  return true;
}

function drawMapStart(): void {
  const old = document.getElementById('mapStart');
  if (!mapStart || state.files.length || proposals.length) { old?.remove(); if (old) mapStart = null; return; }
  if (old) return;
  const { files, folders } = mapStart;
  const card = elt('div', 'mapStart');
  card.id = 'mapStart';
  const where = folders.slice(0, 4).join(', ') + (folders.length > 4 ? ` and ${folders.length - 4} more` : '');
  card.append(
    elt('h2', '', say('This project has code, but no architecture yet', SPOOKY.emptyProject)),
    elt('div', 'mapStartFacts', `${files} code file${files === 1 ? '' : 's'} in ${where}`),
    elt('p', '', 'Kiro reads the code and proposes what is there today: the platform, what runs where and what it is built with, '
      + 'and the top level of the architecture, each block with its responsibility, the requirements it finds in the README or docs, and its code files. '
      + 'No code is changed.'),
    elt('p', 'mapStartNext', 'You review and approve it, and it becomes your baseline. Then right-click a block to map what is inside it from its code, or pick several at once.'),
    destinationRow(),
  );
  const acts = elt('div', 'mapStartActs');
  const map = elt('button', 'primary', '✦ Map it with Kiro');
  map.addEventListener('click', async () => {
    map.setAttribute('disabled', '');
    try {
      const res = await fetch('/api/map-project', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cli: chosenCli ?? undefined }) });
      const data = await res.json() as { ok?: boolean; where?: string; hint?: string; request?: string };
      if (!data.ok) { toast(data.hint ?? 'could not ask Kiro'); map.removeAttribute('disabled'); return; }
      awaitReceipt(data.request ?? '', data.where ?? 'Kiro', 'Its map comes back here as a proposal to review.');
      acts.replaceChildren(elt('span', 'mapStartBusy', say('Kiro is reading the code. The review opens here when its map is published.', `${SPOOKY.kiroWorking} The review opens here when its map is published.`)));
    } catch { toast('could not reach the project server'); map.removeAttribute('disabled'); }
  });
  const draft = elt('button', 'ghost', 'Draw it myself in Ghost mode');
  draft.addEventListener('click', () => { mapStart = null; drawMapStart(); void newDraft(); });
  acts.append(map, draft);
  card.append(acts);
  $('#paneProposal').append(card);
}

async function init() {
  chooseAppearance(); // this browser's own look, until the project's arrives with its state
  draw(); // paint the shell immediately so the page is never blank while the fetch resolves
  await reloadProject(false);
  // Opened by Show in architecture in the editor: the file it was asked about.
  void fetch('/api/reveal').then((r) => r.json()).then((r: { reveal?: { path: string } | null }) => { if (r.reveal) revealFile(r.reveal.path); }).catch(() => undefined);
  const pack = ghost.load(); // the project's pack: what the palette and the hints call each kind
  void refreshKiroStatus(); // free, and decides what the Generate button is allowed to claim
  listenForProposals();
  // A project with nothing in it yet opens on a new diagram in Ghost mode, not an empty page: draw
  // it, or give Kiro a brief and let a Kiro CLI sketch it. Its draft is saved, so the next opening
  // finds it and opens it, rather than starting another.
  if (!state.files.length && !proposals.length && state.source !== 'no project server') {
    // A project that has code is mapped as it is first; only one with nothing in it is drawn new.
    if (await offerMapStart()) return;
    await pack;
    await newDraft();
    return;
  }
  // A new, empty diagram opens in Ghost mode, as it will the next time while it is still empty.
  const first = active();
  if (first) ghostFollows(first);
}

// Boo, Kiroween Night's little ghost (src/ui/boo.ts): out only in that theme with its switch on and
// motion not reduced; still while another view is open, so it never wanders over Compare.
startBoo($('#canvasWrap'), {
  enabled: () => theme === 'kiroween' && booOn && !matchMedia('(prefers-reduced-motion: reduce)').matches,
  paused: () => document.hidden || $('#cmpView').hidden !== true || $('#paneProposal').hidden === true,
  canvas: () => ($('#paneProposal').hidden === true ? null : $('#canvas') as unknown as SVGSVGElement),
  // What needs a look, most pressing first: code drift, a waiting proposal, a block not built yet;
  // with no map at all, the button that maps it.
  targets: () => {
    const out: BooTarget[] = [];
    const svg = $('#canvas');
    const block = (kind: BooTarget['kind'], id: string) => { const el = svg.querySelector(`g.node[data-id="${CSS.escape(id)}"]`); if (el) out.push({ kind, el, id }); };
    const map = document.querySelector('#mapStart button.primary');
    if (map) out.push({ kind: 'map', el: map });
    // Ghost mode: the brief waiting to be written, or Kiro's sketch waiting to be kept or dropped.
    // The visible one: a hidden copy of the brief has no size to circle.
    const brief = [...document.querySelectorAll<HTMLElement>('.gStartGo')].find((e) => e.offsetWidth > 0);
    if (brief) out.push({ kind: 'brief', el: brief });
    for (const g of [...svg.querySelectorAll('g.node.ghosted')].slice(0, 3)) out.push({ kind: 'sketch', el: g, id: g.getAttribute('data-id') ?? undefined });
    const f = active();
    if (!f || f.dialect !== 'static') return out;
    for (const id of driftIds.keys()) block('drift', id);
    const lone = document.getElementById('driftNew');
    if (lone) out.push({ kind: 'stranger', el: lone });
    if (f.editable) for (const e of f.model.elements) if (e.status === 'proposed' || e.status === 'modified') block('proposal', e.id);
    for (const it of toGenerate()) if (it.file === f) block('unbuilt', it.id);
    return out;
  },
  focus: (t) => { if (t.id) selectElement(t.id); else (t.el as HTMLElement).focus?.(); },
  say: toast,
});

void init();
