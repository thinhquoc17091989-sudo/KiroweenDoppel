import bundledSampleText from '../samples/plant-watering/proposals.puml?raw';
import { emptyModel, type Model } from './core/model.ts';
import { parse, print } from './core/puml.ts';
import { arrangeAll, mergeLayout, type Layout } from './core/layout.ts';
import { acceptAll, approvedOnly, refreshLinkStatus, rename, setDescription } from './core/review.ts';
import { isApprovedArchitectureFile } from './core/trace.ts';
import { archPath, defaultTarget, normaliseTarget, slug, type Dialect } from './core/paths.ts';
import { render } from './ui/render.ts';
import { renderDynamic } from './ui/render-dynamic.ts';
import type { RouteStyle } from './core/route.ts';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const svg = $('#canvas') as unknown as SVGSVGElement;
const svgApproved = $('#canvasApproved') as unknown as SVGSVGElement;
/** For the compare pane only: it is a reference picture of the previous approved
 *  architecture, so nothing in it responds — selecting there would point the inspector at
 *  an element from a file the reviewer is not working on. */
const inertHandlers = { onSelect() {}, onRename() {}, onDragStart() {} };

/**
 * One file the reviewer can open. The proposals file is the only editable one — accept,
 * rename and reject all act on it. Approved architecture files are read-only here, because
 * editing them directly would bypass the review step this tool exists to provide.
 */
interface OpenFile {
  name: string;   // path as the project sees it, e.g. "architecture/plant-watering.puml"
  label: string;  // what the tab and tree show
  model: Model;
  layout: Layout;
  /** True once the reviewer drags something. Positions are otherwise derived from the
   *  .puml itself, so nothing needs storing — see persistLayout for why that matters. */
  layoutDirty: boolean;
  editable: boolean;
  kind: 'proposals' | 'approved';
  /** Folder under architecture/; empty for a file sitting directly in it. */
  feature: string;
  /** static, or the dynamic view this file holds, read off the filename suffix. */
  dialect: Dialect;
  /** The file exactly as it is on disk. A dynamic view is not a component diagram, so
   *  reprinting it from `model` would show an empty diagram rather than its contents. */
  text: string;
}

interface State {
  files: OpenFile[];
  openTabs: string[];
  activeName: string | null;
  selected: string | null;
  compareOn: boolean;
  source: string;
  routeStyle: RouteStyle;
  /** Which of the two right-panel tabs is showing. Selecting an element always switches
   *  here to 'inspector', since that is the whole point of selecting something. */
  rightTab: 'inspector' | 'puml';
  filterText: string;
  filterStatus: StatusFilter;
  /** Group the tree by feature folder, or by literal path. Same files either way. */
  groupMode: 'feature' | 'folder';
  collapsed: Set<string>;
  /** Where Approve writes, relative to architecture/. Null until a proposals file loads. */
  target: string | null;
  /** Per-element drift from the server's trace, used to mark a file stale in the tree. */
  drift: Record<string, 'in-sync' | 'stale' | 'no-code'>;
}

type StatusFilter = 'all' | 'proposed' | 'modified' | 'approved';

const state: State = { files: [], openTabs: [], activeName: null, selected: null, compareOn: false, source: 'loading…', routeStyle: 'free', rightTab: 'inspector', filterText: '', filterStatus: 'all',
  groupMode: 'feature', collapsed: new Set(), target: null, drift: {} };

const active = (): OpenFile | undefined => state.files.find((f) => f.name === state.activeName);

/** Everything in a proposals file is a pending decision, whatever the file itself says. */
function asProposals(m: Model): Model {
  return refreshLinkStatus({ ...m, elements: m.elements.map((e) => ({ ...e, status: 'proposed' as const })) });
}

/**
 * Layout is DERIVED from the .puml wherever it can be. `arrangeAll` lays a diagram out from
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

function savedLayout(fileName: string): Layout {
  const fromProject = projectLayouts[fileName];
  if (fromProject && Object.keys(fromProject).length) return fromProject;
  try { return JSON.parse(localStorage.getItem(lsKey(fileName)) ?? '{}') as Layout; } catch { return {}; }
}

/** Writes trail the dragging rather than racing it: one save after the moving stops. */
const layoutSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

const postLayout = (fileName: string, layout: Layout) =>
  fetch('/api/layout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: fileName, layout }),
  }).catch(() => undefined); // no server: the browser copy is all there is

function rememberLayout(fileName: string, layout: Layout) {
  projectLayouts[fileName] = layout;
  try { localStorage.setItem(lsKey(fileName), JSON.stringify(layout)); } catch { /* private window: fine */ }
}

function saveLayoutFor(fileName: string, layout: Layout) {
  rememberLayout(fileName, layout);
  clearTimeout(layoutSaveTimers.get(fileName));
  layoutSaveTimers.set(fileName, setTimeout(() => {
    layoutSaveTimers.delete(fileName);
    void postLayout(fileName, layout);
  }, 400));
}

/** Saves now and waits for it to land. Anything about to re-read the project has to use
 *  this: a debounced write still in flight would be overwritten by the stale reload. */
async function flushLayout(fileName: string, layout: Layout) {
  clearTimeout(layoutSaveTimers.get(fileName));
  layoutSaveTimers.delete(fileName);
  rememberLayout(fileName, layout);
  await postLayout(fileName, layout);
}

function persistLayout(f: OpenFile) {
  if (!f.layoutDirty) return; // untouched: derivable from the .puml, nothing to store
  saveLayoutFor(f.name, f.layout);
}

/** A hand-picked write target, remembered per proposals file so it survives a reload. */
const targetKey = (fileName: string) => `doppel.target.${fileName}`;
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
 * The middle step is what stops a revision of `irrigation/irrigation.puml` from landing as
 * a second, top-level `irrigation.puml` — approving a revised diagram should replace the
 * one it revises, not fork it.
 */
function pickTarget(files: OpenFile[], proposals: OpenFile): string {
  const saved = savedTarget(proposals.name);
  const cleaned = saved ? normaliseTarget(saved) : null;
  if (cleaned) return cleaned;

  const stem = slug(proposals.model.title);
  const existing = files.find((f) => f.kind === 'approved' && f.dialect === 'static' && f.label === stem);
  return existing ? archPath(existing.name).rel : defaultTarget(proposals.model.title);
}

function toFile(name: string, text: string, kind: OpenFile['kind']): OpenFile {
  const parsed = parse(text);
  const model = kind === 'proposals' ? asProposals(parsed) : parsed;
  const saved = savedLayout(name);
  const hadSaved = Object.keys(saved).length > 0;
  // A proposals file is not part of the architecture hierarchy, so it is not classified
  // by it: it has no feature folder and is always the static view under review.
  const info = archPath(name);
  const dialect = kind === 'proposals' ? 'static' : info.dialect;
  // A dynamic view's saved positions are keyed by ITS node ids, which the static parser
  // above knows nothing about — `model` is empty for these files. Merging against it would
  // therefore throw away every saved position as an id that no longer exists, so the
  // sidecar is taken as it stands and layoutFlow decides what to do with each entry.
  const layout = dialect !== 'static'
    ? saved
    : hadSaved ? mergeLayout(model, saved) : arrangeAll(model);
  return {
    name,
    label: kind === 'proposals' ? (name.split('/').pop() ?? name).replace(/\.puml$/i, '') : info.label,
    text,
    feature: kind === 'proposals' ? '' : info.feature,
    dialect,
    model,
    layout,
    layoutDirty: hadSaved,
    // Reviewable because something in it is still undecided, not because of where it
    // sits: the spec import writes a whole design into architecture/ as proposed, and that
    // file is exactly what a reviewer is meant to work through.
    editable: kind === 'proposals' || model.elements.some((e) => e.status !== 'approved'),
    kind,
  };
}

/**
 * Two ways this page gets its data, and it must work both ways:
 *  - **served by the local tool** (`npx doppel`): /api/state returns the HOST project's own
 *    files, so Doppel dropped into someone else's repo shows THEIR architecture.
 *  - **static hosting** (GitHub Pages, no server): that fetch fails and the bundled sample
 *    is used, so a public demo link still works.
 * The page says which one it is: silently showing a sample while a reviewer believes they
 * are looking at their own project would be the worst failure available here.
 */
async function loadProject(): Promise<{ files: OpenFile[]; source: string; drift: State['drift'] }> {
  try {
    const res = await fetch('/api/state');
    // A static host does not 404 this: it serves index.html with a 200 (SPA fallback), so
    // content type is what distinguishes "no server" from "real API", not the status code.
    const isJson = res.headers.get('content-type')?.includes('application/json');
    if (res.ok && isJson) {
      const data = await res.json() as {
        ok?: boolean;
        proposalsFile?: { name: string; text: string } | null;
        architectureFiles?: { name: string; text: string }[];
        entries?: { id: string; state: 'in-sync' | 'stale' | 'no-code' }[];
        layouts?: Record<string, Layout>;
      };
      if (data.ok) {
        // Must land before toFile runs: that is where a file picks up its arrangement.
        projectLayouts = data.layouts ?? {};
        const files: OpenFile[] = [];
        if (data.proposalsFile) files.push(toFile(data.proposalsFile.name, data.proposalsFile.text, 'proposals'));
        for (const a of data.architectureFiles ?? []) {
          if (!isApprovedArchitectureFile(a.name)) continue;
          files.push(toFile(`architecture/${a.name}`, a.text, 'approved'));
        }
        const source = data.proposalsFile?.name ?? (files.length ? 'approved architecture only' : 'nothing in this project yet');
        const drift: State['drift'] = {};
        for (const e of data.entries ?? []) drift[e.id] = e.state;
        return { files, source, drift };
      }
    }
  } catch {
    // no local server: static hosting, fall through to the bundled sample
  }
  projectLayouts = {};
  return {
    files: [toFile('samples/plant-watering/proposals.puml', bundledSampleText, 'proposals')],
    source: 'bundled sample (no project server)',
    drift: {},
  };
}

function toast(msg: string) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  setTimeout(() => t.classList.remove('on'), 1800);
}

/** Replaces the active file's model after an edit, keeping positions already chosen. */
function setModel(m: Model) {
  const f = active();
  if (!f) return;
  f.model = m;
  f.layout = mergeLayout(m, f.layout);
  persistLayout(f);
  draw();
}

// ---------------------------------------------------------------- tree and tabs

function openFile(name: string) {
  if (!state.files.some((f) => f.name === name)) return;
  if (!state.openTabs.includes(name)) state.openTabs.push(name);
  state.activeName = name;
  state.selected = null;
  // A filter carried over from another file would open this one looking half-empty.
  state.filterText = '';
  state.filterStatus = 'all';
  ($('#filterText') as HTMLInputElement).value = '';
  draw();
}

function closeTab(name: string) {
  state.openTabs = state.openTabs.filter((n) => n !== name);
  if (state.activeName === name) state.activeName = state.openTabs[state.openTabs.length - 1] ?? null;
  draw();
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
  if (f.kind === 'proposals') return 'prop';
  if (isStale(f)) return 'stale';
  return f.dialect === 'static' ? 'app' : 'gen';
}

function treeRow(f: OpenFile): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = `treeItem${f.name === state.activeName ? ' on' : ''}`;
  b.title = f.name; // the extension and the full path live here, not in the label

  const ic = document.createElement('i');
  ic.className = `ic ${statusClass(f)}`;
  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = f.label;
  b.append(ic, nm);

  const tag = document.createElement('span');
  if (f.kind === 'proposals') {
    const pending = f.model.elements.filter((e) => e.status !== 'approved').length;
    tag.className = 'tag pending';
    tag.textContent = pending ? `${pending} pending` : 'reviewed';
  } else {
    tag.className = 'kindTag';
    tag.textContent = f.dialect;
  }
  b.append(tag);

  b.addEventListener('click', () => openFile(f.name));
  return b;
}

/** The row for a destination that has no file yet, so where Approve lands is visible
 *  before it exists rather than appearing out of nowhere after the first write. */
function ghostRow(target: string): HTMLDivElement {
  const g = document.createElement('div');
  g.className = 'ghostRow';
  g.title = `architecture/${target}`;
  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = archPath(target).label;
  const tag = document.createElement('span');
  tag.className = 'tag writing';
  tag.textContent = 'writing here';
  g.append(nm, tag);
  return g;
}

/**
 * Everything the tree draws from, as one short string. draw() runs on every selection,
 * drag and filter keystroke, and the tree is identical across almost all of them — so it
 * is rebuilt only when one of these actually changes.
 */
function treeSignature(): string {
  const files = state.files.map((f) => {
    const pending = f.kind === 'proposals' ? f.model.elements.filter((e) => e.status !== 'approved').length : 0;
    return `${f.name}|${f.kind}|${f.label}|${f.feature}|${f.dialect}|${pending}|${isStale(f) ? 1 : 0}`;
  });
  return [state.activeName, state.groupMode, state.target, [...state.collapsed].sort().join(','), ...files].join('\n');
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

  const approved = state.files.filter((f) => f.kind === 'approved');
  const proposals = state.files.filter((f) => f.kind === 'proposals');

  // Feature mode groups by the folder under architecture/; folder mode shows the literal
  // containing directory. The same files, read two ways.
  const keyOf = (f: OpenFile) => state.groupMode === 'feature'
    ? featureTitle(f.feature)
    : (f.name.split('/').slice(0, -1).join('/') || 'architecture');

  const groups = new Map<string, OpenFile[]>();
  for (const f of approved) {
    const k = keyOf(f);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(f);
  }

  const target = state.target;
  const targetExists = target !== null && approved.some((f) => f.name === `architecture/${target}`);
  const targetGroup = target === null ? null : state.groupMode === 'feature'
    ? featureTitle(archPath(target).feature)
    : (`architecture/${target}`.split('/').slice(0, -1).join('/') || 'architecture');
  if (targetGroup !== null && !targetExists && !groups.has(targetGroup)) groups.set(targetGroup, []);

  const section = (title: string, files: OpenFile[], extra?: HTMLElement) => {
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
    ct.textContent = String(files.length + (extra ? 1 : 0));
    head.append(ct);
    head.addEventListener('click', () => {
      if (collapsed) state.collapsed.delete(title); else state.collapsed.add(title);
      drawTree();
    });
    body.append(head);
    if (collapsed) return;
    for (const f of files) body.append(treeRow(f));
    if (extra) body.append(extra);
  };

  for (const [title, files] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    section(title, files, title === targetGroup && !targetExists ? ghostRow(target!) : undefined);
  }
  if (!groups.size) {
    const e = document.createElement('div');
    e.className = 'treeEmpty';
    e.textContent = 'nothing approved yet';
    body.append(e);
  }

  section('Under review', proposals);
  if (!proposals.length) {
    const e = document.createElement('div');
    e.className = 'treeEmpty';
    e.textContent = 'no proposals file';
    body.append(e);
  }

  drawCrumb();
}

/** The destination, spelled out as a path and clickable to change. */
/** Where approving the file now open would write. An architecture file is approved in
 *  place; only a proposals file is copied to a chosen destination. */
function approveTarget(): string | null {
  const f = active();
  if (f?.kind === 'approved') return archPath(f.name).rel;
  return state.target;
}

function drawCrumb() {
  const bar = $('#crumbBar');
  const btn = $('#crumbPath');
  const target = approveTarget();
  const f = active();
  bar.hidden = !f?.editable || target === null;
  if (!f?.editable || target === null) return;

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

/** Changing the destination by hand. Anything that would climb out of architecture/,
 *  overwrite a proposals file, or not be a diagram is refused, not quietly corrected. */
function editTarget() {
  const f = state.files.find((x) => x.kind === 'proposals');
  // An architecture file is approved where it already is, so there is no destination to pick.
  if (active()?.kind === 'approved') { toast('this file is approved in place'); return; }
  if (!f || state.target === null) return;
  const input = window.prompt(
    'Where should Approve write, relative to architecture/?\n\nUse a folder to group a feature, e.g. irrigation/irrigation.puml',
    state.target);
  if (input === null) return;
  const next = normaliseTarget(input);
  if (!next) { toast('needs to be a .puml path inside architecture/'); return; }
  state.target = next;
  persistTarget(f.name, next);
  draw();
  toast(`approve will write architecture/${next}`);
}

let lastDetailSig: string | null = null;
let lastTabsSig: string | null = null;

function drawTabs() {
  const sig = [state.activeName, ...state.openTabs.map((n) => {
    const f = state.files.find((x) => x.name === n);
    return `${n}|${f?.kind ?? ''}|${f?.label ?? ''}`;
  })].join('\n');
  if (sig === lastTabsSig) return;
  lastTabsSig = sig;

  const bar = $('#tabbar');
  bar.replaceChildren();
  for (const name of state.openTabs) {
    const f = state.files.find((x) => x.name === name);
    if (!f) continue;
    const tab = document.createElement('button');
    tab.className = `tab${name === state.activeName ? ' on' : ''}`;
    tab.innerHTML = `<i class="ic ${f.kind === 'proposals' ? 'editing' : 'approved'}"></i><span></span><span class="x">×</span>`;
    (tab.querySelector('span') as HTMLElement).textContent = f.label;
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

// ---------------------------------------------------------------- element list

const STATUS_GROUPS = [
  { key: 'proposed', label: 'Proposed' },
  { key: 'modified', label: 'Modified' },
  { key: 'approved', label: 'Approved' },
] as const;

/** Selecting an element — from the canvas, the list, or a connection in the inspector —
 *  always means "show me its detail", so it always lands on the Inspector tab. */
function selectElement(id: string | null) {
  state.selected = id;
  state.rightTab = 'inspector';
  draw();
}

const DIALECT_NAMES: Record<Dialect, string> = {
  static: 'component', state: 'state machine', seq: 'sequence', activity: 'activity',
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
function drawList() {
  const m = activeModel();
  const host = $('#elementList');
  host.replaceChildren();

  const counts: Record<StatusFilter, number> = { all: m.elements.length, proposed: 0, modified: 0, approved: 0 };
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

  const descLabel = document.createElement('label');
  descLabel.className = 'fieldLabel';
  descLabel.textContent = 'Description';
  root.append(descLabel);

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

  const links = m.links.filter((l) => l.from === e.id || l.to === e.id);
  if (links.length) {
    const linkLabel = document.createElement('label');
    linkLabel.className = 'fieldLabel';
    linkLabel.textContent = 'Connections';
    root.append(linkLabel);
    const group = document.createElement('div');
    group.className = 'linkGroup';
    for (const l of links) {
      const outgoing = l.from === e.id;
      const otherId = outgoing ? l.to : l.from;
      const other = m.elements.find((x) => x.id === otherId);
      const row = document.createElement('div');
      row.className = 'linkRow';
      const arrow = document.createElement('span');
      arrow.className = 'arrow';
      arrow.textContent = outgoing ? '→' : '←';
      const target = document.createElement('span');
      target.className = 'target';
      target.textContent = other?.name ?? otherId;
      target.addEventListener('click', () => selectElement(otherId));
      row.append(arrow, target);
      if (l.label) {
        const lbl = document.createElement('span');
        lbl.className = 'label';
        lbl.textContent = l.label;
        row.append(lbl);
      }
      group.append(row);
    }
    root.append(group);
  }

  return root;
}

// ---------------------------------------------------------------- drawing

function draw() {
  drawTree();
  drawTabs();

  const f = active();
  const m = f?.model ?? emptyModel();
  const empty = $('#canvasEmpty');

  if (!f) {
    svg.replaceChildren();
    empty.textContent = state.files.length ? 'Pick a file on the left.' : 'Nothing to show for this project yet.';
    empty.hidden = false;
  } else if (f.dialect !== 'static') {
    // A state, sequence or activity view is not a component diagram and gets its own
    // renderer. Its CONTENT is derived from the code, so there is nothing here to rename,
    // add or delete — but its ARRANGEMENT is the reviewer's, exactly as it is for a static
    // diagram, and is kept in the same layout sidecar. So: no 'readonly' class, which is
    // what greys the canvas out, and a drag handler on every node.
    svg.classList.remove('readonly');
    try {
      drawnPositions = renderDynamic(svg, f.dialect, f.text, { pinned: f.layout, handlers: { onDragStart: onDynamicDragStart } }) ?? {};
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
    svg.classList.toggle('readonly', !f.editable);
    render(svg, m, f.layout, state.selected,
      f.editable
        ? { onSelect, onRename: doRename, onDragStart, onNoteDragStart }
        : { onSelect, onRename() {}, onDragStart() {} },
      state.routeStyle);
  }

  $('#readonlyNote').hidden = !f || f.editable || f.dialect !== 'static';
  // The hint has to describe the file actually open, or it offers gestures that do nothing.
  $('#canvasHint').textContent = !f ? ''
    : f.editable ? 'drag to place · double-click to rename'
    : f.dialect === 'seq' ? 'drag a lifeline sideways to reorder · content is generated'
    : f.dialect !== 'static' ? 'drag to place · content is generated'
    : 'click a block to inspect · read-only';

  $('#tabInspector').classList.toggle('on', state.rightTab === 'inspector');
  $('#tabPuml').classList.toggle('on', state.rightTab === 'puml');
  $('#inspectorBody').hidden = state.rightTab !== 'inspector';
  $('#pumlBody').hidden = state.rightTab !== 'puml';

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
  // PlantUML tab redraws, so it is always filled by the time it becomes visible.
  if (state.rightTab === 'puml') $('#puml').textContent = !f ? '' : f.dialect === 'static' ? print(m) : f.text;
  $('#source').textContent = state.source;

  const pending = m.elements.filter((e) => e.status !== 'approved').length;
  $('#statElements').textContent = f && f.dialect !== 'static'
    ? `${DIALECT_NAMES[f.dialect]} view, ${f.text.trim().split(/\s*\n\s*/).filter(Boolean).length} line(s)`
    : `${m.elements.length} element(s), ${m.links.length} link(s)`;
  $('#statPending').textContent = pending ? `${pending} awaiting a decision` : 'nothing pending';
  $('#statFile').textContent = f ? `${f.name}${f.editable ? '' : ' (read-only)'}` : 'no file open';

  const approve = $('#btnApprove') as HTMLButtonElement;
  approve.disabled = !f?.editable;
  approve.title = state.target
    ? `Approves everything still pending and writes it to architecture/${state.target}. Click the path in the sidebar to write somewhere else.`
    : 'Open the proposals file to approve.';

  // Saying how much there is to generate stops an agent run being spent on nothing.
  const pendingGen = needsCode();
  $('#btnGenerate').textContent = pendingGen ? `Generate code (${pendingGen})` : 'Generate code';
  if (kiroReady && !kiroReady.installed) {
    $('#btnGenerate').textContent = 'Generate code — CLI missing';
  } else if (kiroReady && !kiroReady.loggedIn) {
    $('#btnGenerate').textContent = 'Generate code — sign in first';
  }
  $('#btnGenerate').title = kiroReady && kiroReady.installed && !kiroReady.loggedIn
    ? 'The Kiro CLI is not signed in. Run `kiro-cli login` in a terminal. Signing in to the IDE does not sign in the CLI.'
    : kiroReady?.who
    ? `Kiro CLI ready (${kiroReady.who}). ${pendingGen} element(s) need code.`
    : pendingGen
    ? `${pendingGen} approved element(s) have no code yet or have changed since it was written. Kiro's own file hooks cannot see files this tool writes, so this is how generation is triggered.`
    : 'Every approved element already has matching code.';

  // Layout is still per-browser, so say so rather than implying the team shares it.
  $('#layoutFoot').textContent = 'Layout saved in this browser only';
}

function onSelect(id: string) { selectElement(id); }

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
 */
const DRAG_SLOP = 3;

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
  if (!f || f.dialect === 'static') return;
  const start = f.layout[id] ?? drawnPositions[id];
  if (!start) return;
  if (ev.button !== 0) return;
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
      x: Math.round((origin.x + pt.x - pt0.x) / 8) * 8,
      y: horizontalOnly ? origin.y : Math.round((origin.y + pt.y - pt0.y) / 8) * 8,
    };
    redrawDynamic(f);
  };

  const move = (e: PointerEvent) => {
    if (!dragging) {
      if (Math.abs(e.clientX - from.x) < DRAG_SLOP && Math.abs(e.clientY - from.y) < DRAG_SLOP) return;
      dragging = true;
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
  if (f.dialect === 'static') return;
  try {
    drawnPositions = renderDynamic(svg, f.dialect, f.text, { pinned: f.layout, handlers: { onDragStart: onDynamicDragStart } }) ?? {};
  } catch { /* the error state is already on screen from the last full draw */ }
}

function onDragStart(id: string, ev: PointerEvent) {
  const f = active();
  if (!f?.editable) return;
  const start = f.layout[id];
  if (!start) return;
  ev.preventDefault();

  const g = ev.currentTarget as SVGGElement;
  const pt0 = clientToSvg(ev.clientX, ev.clientY);
  const origin = { ...start };
  const from = { x: ev.clientX, y: ev.clientY };
  let dragging = false;

  const move = (e: PointerEvent) => {
    if (!dragging) {
      if (Math.abs(e.clientX - from.x) < DRAG_SLOP && Math.abs(e.clientY - from.y) < DRAG_SLOP) return;
      dragging = true;
      g.classList.add('dragging');
    }
    const pt = clientToSvg(e.clientX, e.clientY);
    f.layout[id] = {
      x: Math.round((origin.x + pt.x - pt0.x) / 8) * 8,
      y: Math.round((origin.y + pt.y - pt0.y) / 8) * 8,
    };
    render(svg, f.model, f.layout, state.selected,
      { onSelect, onRename: doRename, onDragStart, onNoteDragStart }, state.routeStyle);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (!dragging) return; // a click: it selected the block, and that is all it did
    g.classList.remove('dragging');
    f.layoutDirty = true; // only now is there a position worth remembering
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
  const f = active();
  if (!f?.editable) return;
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
    }
    const pt = clientToSvg(e.clientX, e.clientY);
    f.layout[key] = {
      x: Math.round((startX + pt.x - pt0.x) / 8) * 8,
      y: Math.round((startY + pt.y - pt0.y) / 8) * 8,
    };
    render(svg, f.model, f.layout, state.selected,
      { onSelect, onRename: doRename, onDragStart, onNoteDragStart }, state.routeStyle);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (!dragging) return; // pressing a note without moving it changes nothing
    f.layoutDirty = true;
    persistLayout(f);
    draw();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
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
  const merged: Model = { title: 'architecture', elements: [], links: [], notes: [] };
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
  render(svgApproved, approved, arrangeAll(approved), null, inertHandlers, state.routeStyle);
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

async function reloadProject(announce = true) {
  const { files, source, drift } = await loadProject();
  state.files = files;
  state.source = source;
  state.drift = drift;
  // The write target follows the proposals file being reviewed.
  const proposals = files.find((f) => f.kind === 'proposals');
  state.target = proposals ? pickTarget(files, proposals) : null;
  state.openTabs = state.openTabs.filter((n) => files.some((f) => f.name === n));
  if (!state.activeName || !files.some((f) => f.name === state.activeName)) {
    const first = files.find((f) => f.kind === 'proposals') ?? files[0];
    state.activeName = first?.name ?? null;
    if (first && !state.openTabs.includes(first.name)) state.openTabs.push(first.name);
  }
  state.selected = null;
  $('#proposalBanner').hidden = true;
  draw();
  if (announce) toast(`loaded from ${source}`);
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

  es.onmessage = (ev) => {
    let data: { type?: string; file?: string };
    try { data = JSON.parse(ev.data); } catch { return; }
    if (data.type !== 'proposals-changed') return;

    const m = activeModel();
    if (pendingCount(m) === 0 || m.elements.length === 0) { void reloadProject(); return; }

    $('#proposalText').innerHTML =
      `Kiro proposed a change in <b>${data.file ?? 'the proposals file'}</b>. You have ${pendingCount(m)} element(s) still under review.`;
    $('#proposalBanner').hidden = false;
  };
  es.onerror = () => { /* EventSource retries on its own; not worth bothering the reviewer */ };
}

// ---------------------------------------------------------------- wiring

$('#btnLoadProposal').addEventListener('click', () => void reloadProject());
$('#btnDismissBanner').addEventListener('click', () => { $('#proposalBanner').hidden = true; });
$('#btnReset').addEventListener('click', () => void reloadProject());

$('#tabInspector').addEventListener('click', () => { state.rightTab = 'inspector'; draw(); });
$('#tabPuml').addEventListener('click', () => { state.rightTab = 'puml'; draw(); });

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

$('#btnRoute').addEventListener('click', () => {
  state.routeStyle = state.routeStyle === 'free' ? 'elbow' : 'free';
  $('#btnRoute').textContent = `Links: ${state.routeStyle}`;
  $('#btnRoute').classList.toggle('on', state.routeStyle === 'elbow');
  draw();
  if (state.compareOn) void refreshCompare();
});

$('#btnArrange').addEventListener('click', () => {
  const dyn = active();
  if (dyn && dyn.dialect !== 'static') {
    // Arrange on a generated view means "forget what I placed by hand": with nothing
    // pinned, layoutFlow lays the whole thing out again from the file alone.
    dyn.layout = {};
    dyn.layoutDirty = true;
    persistLayout(dyn);
    draw();
    return;
  }
  const f = active();
  if (!f) return;
  // Arrange re-derives everything from the .puml, including dropping any note a reviewer
  // dragged -- leaving notes pinned beside boxes that have just moved looks broken.
  f.layout = arrangeAll(f.model);
  f.layoutDirty = true; // an explicit arrange is a choice worth keeping
  persistLayout(f);
  draw();
});

$('#btnCompare').addEventListener('click', async () => {
  state.compareOn = !state.compareOn;
  $('#btnCompare').classList.toggle('on', state.compareOn);
  $('#paneApproved').hidden = !state.compareOn;
  if (state.compareOn) await refreshCompare();
});

/** Asks the project server to write the file. False means there is no server (the page is
 *  statically hosted) or it refused, and the caller should fall back to the browser's own
 *  file access. The server validates the path again before writing. */
async function writeViaServer(target: string, text: string): Promise<boolean> {
  try {
    const res = await fetch('/api/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, text }),
    });
    if (!res.headers.get('content-type')?.includes('application/json')) return false;
    const data = await res.json() as { ok?: boolean; error?: string };
    if (!data.ok && data.error) console.warn(`approve: ${data.error}`);
    return data.ok === true;
  } catch {
    return false;
  }
}

/** Walks to a folder under the project, creating each level that is missing. The caller
 *  has already run the path through normaliseTarget, so no segment can be `..`. */
async function dirFor(root: FileSystemDirectoryHandle, segments: string[]): Promise<FileSystemDirectoryHandle> {
  let dir = root;
  for (const s of segments) dir = await dir.getDirectoryHandle(s, { create: true });
  return dir;
}

$('#btnApprove').addEventListener('click', async () => {
  const f = active();
  if (!f?.editable) { toast('open the proposals file to approve'); return; }
  if (!f.model.elements.length) { toast('nothing to approve — the diagram is empty'); return; }

  // One button: edit the diagram into the shape you want, then this accepts everything
  // still pending and writes it. setModel mutates the SAME OpenFile object `f` points at,
  // so f.model already reflects acceptAll by the time approvedOnly reads it below.
  setModel(acceptAll(f.model));
  const approved = approvedOnly(f.model);

  const text = print(approved);
  // A file already under architecture/ is approved in place. Writing somewhere else would
  // leave the reviewed copy behind as a second, stale version of the same design.
  const target = f.kind === 'approved' ? archPath(f.name).rel : (state.target ?? defaultTarget(f.model.title));
  const segments = target.split('/');
  const fileName = segments[segments.length - 1]!;

  // The arrangement travels with the approval. Without this the approved file opens under
  // a layout key of its own, finds nothing, and re-arranges itself from scratch -- so the
  // diagram a reviewer carefully laid out comes back looking like a different drawing.
  // Only a hand-arranged proposal has anything worth carrying; an untouched one is
  // re-derivable by arrangeAll and is left to do exactly that.
  if (f.layoutDirty) await flushLayout(`architecture/${target}`, f.layout);

  // The project server already holds the project root, so when it is there it writes
  // straight into the hierarchy -- no folder picker, no permission prompt, any browser.
  if (await writeViaServer(target, text)) {
    toast(`wrote architecture/${target}`);
    await reloadProject(false); // the new file joins the tree where it was written
    if (state.compareOn) await refreshCompare();
    return;
  }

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
});


// ---------------------------------------------------------------- generate

/**
 * Asking Kiro to write the code for the approved architecture.
 *
 * Kiro's file hooks only fire for saves Kiro itself made, so the approval this tool writes
 * to disk never reaches them — which looked exactly like a broken hook. Rather than pretend
 * otherwise, generation is a button: the reviewer decides when to spend an agent run, and
 * sees what it did.
 */
/** Whether the Kiro CLI can actually be asked to do anything, checked up front so the
 *  answer is visible before a run is spent rather than a minute into one. */
let kiroReady: { installed: boolean; loggedIn: boolean; who?: string } | null = null;

async function refreshKiroStatus() {
  try {
    const res = await fetch('/api/kiro-status');
    if (!res.headers.get('content-type')?.includes('application/json')) return;
    kiroReady = await res.json() as { installed: boolean; loggedIn: boolean; who?: string };
  } catch {
    kiroReady = null; // no server: the button will say so when pressed
  }
  draw();
}

function showRun(text: string, running: boolean) {
  const banner = $('#runBanner');
  banner.hidden = false;
  banner.classList.toggle('done', false);
  banner.classList.toggle('failed', false);
  $('#runText').textContent = text;
  $('#btnRunDetails').hidden = running;
  $('#btnDismissRun').hidden = running;
}

/** How many approved elements the agent would actually have work to do for: never
 *  generated, or changed since they were. Counted across every approved file, by id. */
function needsCode(): number {
  const ids = new Set<string>();
  for (const f of state.files) {
    if (f.kind !== 'approved') continue;
    for (const e of f.model.elements) {
      const d = state.drift[e.id];
      if (d === 'no-code' || d === 'stale') ids.add(e.id);
    }
  }
  return ids.size;
}

$('#btnRunDetails').addEventListener('click', () => {
  const out = $('#runOutput');
  out.hidden = !out.hidden;
  $('#btnRunDetails').textContent = out.hidden ? 'Details' : 'Hide';
});
$('#btnDismissRun').addEventListener('click', () => {
  $('#runBanner').hidden = true;
  $('#runOutput').hidden = true;
});

$('#btnGenerate').addEventListener('click', async () => {
  const btn = $('#btnGenerate') as HTMLButtonElement;
  if (btn.disabled) return;
  btn.disabled = true;
  $('#runOutput').hidden = true;
  $('#runOutput').textContent = '';
  showRun('Asking Kiro to generate code… this takes a while, and the page stays usable.', true);

  try {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (!res.headers.get('content-type')?.includes('application/json')) {
      showRun('No project server, so there is nothing here to run Kiro with.', false);
      return;
    }
    const data = await res.json() as {
      ok?: boolean; output?: string; error?: string; hint?: string; synced?: string[];
      diagrams?: { path: string; dialect: string; ok: boolean; error?: string }[];
    };
    $('#runOutput').textContent = data.output || data.error || '(the agent returned nothing)';

    const banner = $('#runBanner');
    const synced = data.synced ?? [];
    if (data.ok) {
      // Dynamic views are derived from the code, so one that does not parse is worth saying
      // out loud: it looks like documentation and reads as nothing.
      const diagrams = data.diagrams ?? [];
      const broken = diagrams.filter((d) => !d.ok);
      const parts = [
        synced.length ? `code for ${synced.length} element(s): ${synced.join(', ')}` : 'no code changes',
        diagrams.length - broken.length ? `${diagrams.length - broken.length} dynamic view(s)` : 'no dynamic views',
      ];
      if (broken.length) parts.push(`${broken.length} unreadable (${broken.map((d) => d.path).join(', ')})`);
      showRun(`Kiro finished — ${parts.join(', ')}.`, false);
      banner.classList.add(broken.length ? 'failed' : 'done');
    } else {
      banner.classList.add('failed');
      // The hint is one actionable sentence; data.error is the whole command line, which
      // includes our own generation prompt and buries whatever actually went wrong.
      showRun(data.hint ?? 'Kiro could not finish. Open the details to see what it said.', false);
      banner.classList.add('failed');
      $('#runOutput').hidden = false;
      $('#btnRunDetails').textContent = 'Hide';
    }
    await reloadProject(false); // new files on disk change what is stale
  } catch {
    showRun('Could not reach the project server to run Kiro.', false);
  } finally {
    btn.disabled = false;
  }
});

async function init() {
  draw(); // paint the shell immediately so the page is never blank while the fetch resolves
  await reloadProject(false);
  void refreshKiroStatus(); // free, and decides what the Generate button is allowed to claim
  listenForProposals();
}

void init();
