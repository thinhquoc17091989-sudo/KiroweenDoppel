/**
 * Vite plugin: the dev console's server-side half, mounted onto Vite's own dev server via
 * configureServer, so one `vite` process serves the real app (index.html), the dev console
 * (dev/console.html) AND these API routes, all on one port. No separate server to run or
 * keep in sync with a second port.
 *
 * GET  /api/state        -> architecture files, the proposals file, trace,
 *                            drift — everything the console's diagrams and tables need.
 * POST /api/run {task, model} -> runs Kiro CLI on the task (fs_read/fs_write trust only,
 *                            no shell — the same scoping every manual Kiro call in this
 *                            project uses; a broader grant was denied by this environment's
 *                            own sandbox once already), then auto-syncs trace.json for
 *                            whichever src/<id>.ts files actually changed, detected by
 *                            comparing file CONTENT before and after (an earlier mtime-based
 *                            version of this check missed a real edit during testing — see
 *                            design.md's "Dev console" section for what went wrong and why
 *                            content comparison replaced it).
 */
import { execFile, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { findBlockFiles, recordGeneration } from '../mcp/update-trace.mjs';
import { DRAFT_REL, publishDraft } from '../mcp/publish.mjs';
import { cliTrust, findClisAsync, notReadyHint, sendToRunningCli, setCliTrust, showCli, TRUST_TOOLS } from '../bin/cli-bridge.mjs';
import { approvedAt, approverName, buildingIds, versionBuilt, markApproved, markConfirmed, noteBuild, noteRequest, outsideEdits, recordApproved, settleBuilds, readBaselineMark, readCurrent, readHistory, recordVersions, recordView, recordViews, redrawViewsAsk, setBaselineMark, setCurrent, viewsOfBlocks, noteAsked, readAsked, readUnchanged, clearUnchanged, unchangedAsk, insideNewAsk, settleCommitted } from './history.mjs';
import { adoptBuild, applyMoves, blockHashes, hashCode, listFiles, readBaselines, recordBaseline, refsOf, withMappedCode } from '../mcp/codemap.mjs';
import { askWithCommits, codeRange, commitsByBlock, commitsForKiro, commitsSince, dirtyFiles, uncommittedAll, writtenTimes, fileAt, fileChange, fileDiff, gitHead, isCommit, isProjectPath, noteCommits } from './commits.mjs';
import { symbolsOfChange } from '../dist-node/core/code-symbols.js';
import { listArchitectureFiles, readArchitectureFiles } from '../mcp/arch-files.mjs';
import { designPending, offerProposal } from '../bin/import-design.mjs';
import { ghostRequest } from '../bin/ghost-request.mjs';
import { cleanArchitecture } from '../bin/clean-architecture.mjs';
import { PROPOSALS_SCRATCHPAD } from '../bin/proposals-template.mjs';
import { splitProposals, withoutProposal } from '../dist-node/core/proposals.js';
import { detectPack, isPackId } from '../dist-node/core/packs.js';
import { archPath, defaultTarget, layoutPathFor, normaliseTarget } from '../dist-node/core/paths.js';
import { parse as parseSequence } from '../dist-node/core/sequence.js';
import { parse as parseState } from '../dist-node/core/state.js';
import { parse as parseActivity } from '../dist-node/core/activity.js';
import { parse as parseArch, print } from '../dist-node/core/mermaid.js';
import { acceptAll, approvedOnly, setDetail } from '../dist-node/core/review.js';
import { approvePlatform, isPlatformText, parsePlatform, printPlatform } from '../dist-node/core/platform.js';
import { codeElements, computeStatus, emptyTrace, hashElement, orphanRows, parseTrace } from '../dist-node/core/trace.js';
import { CODE_FILE, filesOf, findAnchor, findDefinition, findPhrase, matches, patternTest } from '../dist-node/core/codemap.js';
import { declaresOnly, modulesOf } from '../dist-node/core/inner.js';
import { normaliseAppearance } from '../dist-node/core/appearance.js';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = ['claude-haiku-5.5', 'claude-sonnet-5.5', 'claude-opus-5.5', 'auto'];
const KIRO_EXE = join(process.env.LOCALAPPDATA ?? '', 'kiro-cli', 'kiro-cli.exe');
/**
 * Where a proposals file might live, in priority order. Hardcoding only the samples/ path
 * (as an earlier version did) meant a real project had to mimic Doppelgeist's demo folder layout
 * before anything showed up — found by actually running the CLI against another project.
 *
 * Deliberately NOT `architecture/proposals.md`, even though that reads as the natural
 * spot: `architecture/` means APPROVED, and `.kiro/steering/architecture.md` feeds
 * `architecture/*.md` to Kiro as the approved truth. A proposals file living there would
 * hand Kiro unapproved proposals as settled design and double-count every element that
 * appears in both — which is exactly what happened when it was tried.
 */
const PROPOSALS_CANDIDATES = [
  'proposals.md',
  'doppel/proposals.md',
];

/**
 * The review page's address. The extension's server listens on 127.0.0.1 and says so; `localhost`
 * could resolve to another server on the same port's IPv6 address and show a different project.
 * Vite (npm run dev, the CLI) listens on localhost itself, and keeps it.
 */
const reviewUrl = (server) => `http://${server.config.server.host === '127.0.0.1' ? '127.0.0.1' : 'localhost'}:${server.config.server.port ?? 5173}/`;

/** Never counted as approved architecture, wherever someone puts it. */
const PROPOSALS_BASENAME = 'proposals.md';

/**
 * The changed blocks the page sends, with their files: each a path inside the project, never one
 * that climbs out or starts like an option, since they go to git.
 */
/**
 * A diagram's blocks with their code: the Code column, or for a diagram designed first (it names
 * none) the files Kiro recorded in trace.json.
 */
const withTracedCode = (elements, traced = {}) => elements.map((e) => (e.code?.length || !traced[e.id] ? e : { ...e, code: traced[e.id] }));

/** The approved diagrams holding these blocks: `{ target: { ids, patterns } }`, for settling a build. */
function buildTargetsOf(root, traced) {
  return (ids) => {
    const want = new Set(ids);
    const out = {};
    for (const f of readArchitectureFiles(join(root, 'architecture'))) {
      if (/.(state|seq|activity).md$/i.test(f.name) || isPlatformText(f.text)) continue;
      const own = withTracedCode(parseArch(f.text).elements, traced).filter((e) => want.has(e.id) && e.code?.length);
      if (own.length) out[f.name] = { ids: own.map((e) => e.id), patterns: own.flatMap((e) => e.code) };
    }
    return out;
  };
}

/** A settled build adopted into its diagram's drift snapshot (mcp/codemap.mjs adoptBuild). */
/**
 * Each block's files as Generate recorded them in trace.json: a diagram designed first (in Ghost mode,
 * or a spec) names no Code, and this is where its blocks' code is.
 */
/**
 * The behaviour views of the changed blocks inside a drift request's parts (their own diagrams, one
 * level down or more), to be redrawn with them. Only the asked diagram's blocks were named: asked about
 * the review, Kiro reworded API routes and Version history in Review server's diagram, and their flows
 * and sequences went on showing what the code did the day before. Parts name blocks; views are by id.
 */
/** The words that ask Kiro to give files in no block a home, alone (Ask Kiro to place them) or in an update request. */
function placeAsk(files, retry = false) {
  return (retry ? 'After your last update, these files are still in no block: ' : 'These code files are in no block of the architecture: ')
    + `${files.join(', ')}. `
    + 'For each, read it and add it to the Code of the block it belongs to, in the diagram that block is drawn in (a test file to the block it tests), following .kiro/steering/architecture.md; start your draft from the change already proposed for that diagram in proposals.md if there is one, otherwise from the approved diagram, change nothing else, and publish only the diagrams you changed with publish_proposal. '
    + 'A file that is part of no block (a helper shared by the tests, a script, generated code) goes on a line of its own in .doppelignore at the project root instead, so the code map leaves it out; say which you left out and why.';
}

/** DOPPEL_TIMING=1: a stopwatch for the steps of one request, each step's time to stderr. Otherwise nothing. */
function lapper(what) {
  if (!process.env.DOPPEL_TIMING) return () => {};
  let t = performance.now();
  return (step) => { const now = performance.now(); console.error(`[doppel timing]   ${what} · ${step} ${Math.round(now - t)} ms`); t = now; };
}

function partViews(root, parts) {
  const out = [];
  for (const part of Array.isArray(parts) ? parts.slice(0, 8) : []) {
    const diagram = String(part?.diagram ?? '').replace(/[^\w./-]/g, '');
    if (!diagram) continue;
    let m;
    try { m = parseArch(readFileSync(join(root, 'architecture', ...`${diagram}.md`.split('/')), 'utf8')); } catch { continue; }
    const names = new Set((Array.isArray(part?.blocks) ? part.blocks : []).map((x) => String(x?.name ?? '')));
    out.push(...viewsOfBlocks(root, diagram, m.elements.filter((e) => names.has(e.name)).map((e) => e.id)));
  }
  return out;
}

function tracedCode(root) {
  try {
    const t = JSON.parse(readFileSync(join(root, 'trace.json'), 'utf8'));
    return Object.fromEntries(Object.entries(t).filter(([, v]) => Array.isArray(v?.files) && v.files.length).map(([id, v]) => [id, v.files.map(String)]));
  } catch { return {}; }
}

/**
 * A diagram designed first has no snapshot of its code: it was approved before there was any. Once
 * Generate has built its blocks, the code as first built is taken as that snapshot, so later changes
 * to it show as drift as they do for a mapped diagram. Only where there is none yet. Once committed,
 * that build is also the code of the version it was built for (settleBuilds), as Generate's is.
 */
function seedBuiltSnapshots(root, traced) {
  if (!Object.keys(traced).length) return;
  const baselines = readBaselines(root);
  const dir = join(root, 'architecture');
  if (!existsSync(dir)) return;
  for (const { name, text } of readArchitectureFiles(dir)) {
    const diagram = name.replace(/\.md$/, '');
    if (baselines[diagram] || isPlatformText(text) || /.(state|seq|activity).md$/i.test(name)) continue;
    const built = parseArch(text).elements.filter((e) => !e.code?.length && traced[e.id]).map((e) => ({ ...e, code: traced[e.id] }));
    if (!built.length) continue;
    recordBaseline(root, diagram, built.flatMap((e) => e.code), undefined, blockHashes(built), { codeOf: Object.fromEntries(built.map((e) => [e.id, e.code])) });
    noteBuild(root, built.map((e) => e.id), approvedAt(root, name));
  }
}

/**
 * Code written for a block still to be built (approved before it had code, or its design changed since
 * its code was taken) is its build, by whoever wrote it: Doppelgeist's Generate, or Kiro running a
 * spec's tasks in the IDE. When Kiro records the block with update-trace for the design as approved
 * (trace.json's hash is that block's fingerprint), its code becomes the version's code, as Generate's
 * does once committed; changes after that are drift.
 *
 * A build takes several tasks: a later one adds files to a block whose first ones were taken (the
 * queue's backend, four files, then seven). Until the build is committed, each time Kiro records the
 * block again its code as it is then is taken; after, a change is drift. `now` is the code's hashes.
 */
function adoptTracedBuilds(root, traced, now = hashCode(root)) {
  let trace = {};
  try { trace = JSON.parse(readFileSync(join(root, 'trace.json'), 'utf8')); } catch { return; }
  const baselines = readBaselines(root);
  const dir = join(root, 'architecture');
  if (!existsSync(dir)) return;
  // A block designed first (no Code of its own) that Kiro recorded for the design approved, in a
  // version not built yet, is being built, whatever took its first snapshot (an older Doppelgeist did
  // without saying so): its build ends with the commit that settles it.
  for (const { name, text } of readArchitectureFiles(dir)) {
    if (isPlatformText(text) || /.(state|seq|activity).md$/i.test(name) || versionBuilt(root, name)) continue;
    const ids = parseArch(text).elements.filter((e) => !e.code?.length && traced[e.id] && trace[e.id]?.hash === hashElement({ ...e, code: traced[e.id] })).map((e) => e.id);
    if (ids.length) noteBuild(root, ids, approvedAt(root, name));
  }
  const building = buildingIds(root);
  for (const { name, text } of readArchitectureFiles(dir)) {
    const diagram = name.replace(/\.md$/, '');
    const snap = baselines[diagram];
    if (!snap || isPlatformText(text)) continue;
    const snapFiles = Object.keys(snap.files ?? {});
    const moved = (e) => Object.keys(now).some((f) => matches(f, e.code) && snap.files?.[f] !== now[f]) || snapFiles.some((f) => matches(f, e.code) && !(f in now));
    const built = withTracedCode(parseArch(text).elements, traced)
      .filter((e) => e.code?.length && trace[e.id]?.hash === hashElement(e))
      .filter((e) => (snap.blocks?.[e.id] !== undefined && snap.blocks[e.id] !== hashElement(e)) || !snapFiles.some((f) => matches(f, e.code))
        || (building.has(e.id) && moved(e)));
    if (!built.length) continue;
    adoptBuild(root, diagram, built);
    noteBuild(root, built.map((e) => e.id), approvedAt(root, name));
  }
}

function adoptBuildOf(root, traced) {
  return (target, ids) => {
    const text = readFileSync(join(root, 'architecture', ...target.split('/')), 'utf8');
    const want = new Set(ids);
    adoptBuild(root, target.replace(/\.md$/, ''), withTracedCode(parseArch(text).elements, traced).filter((e) => want.has(e.id) && e.code?.length));
  };
}

function changedBlocks(blocks) {
  const ok = (x) => typeof x === 'string' && x.length > 0 && x.length < 400 && !x.includes('..') && !/^[\\/-]|^[a-z]:/i.test(x);
  return (Array.isArray(blocks) ? blocks : []).slice(0, 40).map((b) => ({
    id: String(b?.id ?? '').slice(0, 120), name: String(b?.name ?? '').slice(0, 120),
    files: (Array.isArray(b?.files) ? b.files : []).filter(ok).slice(0, 200),
  })).filter((b) => b.id && b.files.length);
}

/**
 * `onNeedsPage(url, file)` lets whoever started the server decide how a page is opened when a
 * proposal arrives with nobody looking. The command line has only one answer — hand the URL
 * to the operating system — but the IDE extension has another: its own sized window, in the
 * mode the person chose. Without the hook it would have to choose between opening nothing and
 * opening a plain browser tab it did not size.
 *
 * `onProposal(url, file, pages)` is the other case: a page IS open, but it may be behind the
 * editor or a terminal, where a banner inside it is never seen. The host can bring it forward.
 */
export function doppelDevApi(root, { autoOpen = true, onNeedsPage = null, onProposal = null, onGenerate = null, onOpenFile = null, onOpenDiff = null,
  toRunningCli = process.platform === 'win32' ? sendToRunningCli : null,
  clis = process.platform === 'win32' ? { find: findClisAsync, show: showCli } : null } = {}) {
  // Looking takes PowerShell a few seconds; a page asking again within a few seconds gets the
  // same answer, from one look.
  let clisSeen = { at: 0, list: Promise.resolve([]) };
  const projectClis = () => {
    if (Date.now() - clisSeen.at > 5000) clisSeen = { at: Date.now(), list: Promise.resolve(clis ? clis.find(root) : []) };
    return clisSeen.list;
  };
  /** The command that starts a Kiro CLI for this project: with Doppelgeist's agent when it is set up. */
  const startCommand = () => `kiro-cli chat${existsSync(join(root, '.kiro', 'agents', 'doppel.json')) ? ' --agent doppel' : ''}${cliTrust(root) ? ` ${TRUST_TOOLS}` : ''}`;
  /**
   * Hands a request to Kiro: through the IDE when there is one (it knows the terminals and the
   * chat), else straight into the Kiro CLI running in this project, in whatever window that is.
   */
  async function deliver(plan) {
    // A request for a design change is kept with the version it leads to (dev/history.mjs);
    // one to generate code (it names blocks) leads to none.
    if (!plan.ids?.length) noteRequest(root, plan.request);
    if (onGenerate) return { where: (await onGenerate({ ...plan, root })) ?? 'Kiro' };
    // A quiet request (Ghost mode's) is typed in without bringing the CLI's window to the front.
    const cli = toRunningCli ? await toRunningCli(root, plan.request, plan.cliPid, !plan.quiet) : null;
    // A CLI still starting, or asking whether to trust the folder, takes nothing typed into it: its
    // window was brought forward, and the request was held for the person to answer there.
    if (cli?.notReady) return { hint: notReadyHint(cli.label, cli.notReady) };
    if (cli) return { where: cli.label ?? 'your Kiro CLI for this project', cli: cli.pid };
    return { hint: 'No Kiro CLI is running in this project. Start one here with kiro-cli chat --agent doppel, or copy the command and run it.' };
  }

  const archDir = join(root, 'architecture');
  /** A file the editor asked the review to show, kept briefly for a page that is still opening. */
  let pendingReveal = null;
  // Ghost mode's new diagrams, one Mermaid file each, saved as they are drawn (src/ui/ghost.ts).
  // Outside architecture/, which means approved: Approve writes architecture/<name>.md from one.
  const draftsDir = join(root, 'drafts');
  // At the path the diagram has under architecture/, so a subsystem's draft is drafts/<feature>/<name>.md.
  const DRAFT_FILE = /^drafts\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.md$/;
  // What the page itself last wrote to each draft, so its own saves do not come back as news.
  const draftWrites = new Map();
  function loadDrafts() {
    const out = [];
    const walk = (dir, rel) => {
      let names = [];
      try { names = readdirSync(dir).sort(); } catch { return; }
      for (const name of names) {
        const path = `${rel}/${name}`;
        const abs = join(dir, name);
        let st;
        try { st = statSync(abs); } catch { continue; }
        if (st.isDirectory()) walk(abs, path);
        else if (DRAFT_FILE.test(path)) out.push({ name: path, text: readFileSync(abs, 'utf8'), mtime: Math.round(st.mtimeMs) });
      }
    };
    walk(draftsDir, 'drafts');
    return out;
  }
  function writeDraft(rel, text) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    draftWrites.set(rel, text);
    writeFileSync(join(root, rel), text, 'utf8');
  }
  const tracePath = join(root, 'trace.json');
  // Hand-placed positions live here, committed with the repo so the whole team opens a
  // diagram arranged the same way. Never under architecture/, which steering feeds to Kiro.
  const layoutDir = join(root, '.doppel', 'layout');
  // The arrangements an engine made on its own (a diagram opened, never arranged): each person's,
  // not committed. Kept so Kiro's next small change is drawn on them; written to .doppel/layout,
  // opening a project changed seven files in git with nobody having arranged anything.
  const layoutAutoDir = join(root, '.doppel', 'layout-auto');
  // The project's shared look, when someone saved one "for this project".
  const appearancePath = join(root, '.doppel', 'appearance.json');

  function loadAppearance() {
    if (!existsSync(appearancePath)) return null;
    try { return normaliseAppearance(JSON.parse(readFileSync(appearancePath, 'utf8'))); } catch { return null; }
  }

  function loadArchitecture() {
    const files = readArchitectureFiles(archDir);
    // Proposed elements are in these files too now; they are not architecture yet.
    // Each block that gets code, once: not subsystems, not external systems, not context copies.
    const elements = codeElements(files.map((f) => ({ name: f.name, elements: parseArch(f.text).elements })));
    // The platform is shown with the diagrams but is not one: it holds no blocks and no code.
    const platform = join(archDir, 'platform.md');
    if (existsSync(platform)) files.push({ name: 'platform.md', text: readFileSync(platform, 'utf8') });
    return { files, elements };
  }

  function loadProposals() {
    for (const rel of PROPOSALS_CANDIDATES) {
      const abs = join(root, rel);
      if (existsSync(abs)) return { name: rel, text: readFileSync(abs, 'utf8') };
    }
    return null;
  }

  function loadTrace() {
    if (!existsSync(tracePath)) return emptyTrace();
    try { return parseTrace(readFileSync(tracePath, 'utf8')); } catch { return emptyTrace(); }
  }

  /** Every stored layout, keyed by the diagram path it belongs to. */
  function loadLayouts(dir = layoutDir, prefix = '') {
    if (!existsSync(dir)) return {};
    const out = {};
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) Object.assign(out, loadLayouts(join(dir, entry.name), rel));
      else if (entry.name.endsWith('.json')) {
        try { out[rel.replace(/\.json$/, '.md')] = JSON.parse(readFileSync(join(dir, entry.name), 'utf8')); }
        catch { /* a corrupt layout reads as "never arranged", not a crash */ }
      }
    }
    return out;
  }

  /**
   * Kiro's unpublished draft (mcp/publish.mjs). `waiting` once Kiro's turn ended after the draft's
   * last change: the stop hooks touch `.doppel/agent-stopped`, so Kiro finished without publishing.
   */
  function draftStatus() {
    const draft = join(root, DRAFT_REL);
    if (!existsSync(draft)) return { exists: false, waiting: false };
    const stopped = join(root, '.doppel', 'agent-stopped');
    let waiting = false;
    try { waiting = existsSync(stopped) && statSync(stopped).mtimeMs >= statSync(draft).mtimeMs; } catch { /* drafting, then */ }
    return { exists: true, waiting };
  }

  function currentState() {
    const { files, elements } = loadArchitecture();
    const trace = loadTrace();
    // A block mapped to existing code (its Code column) has code, though nothing generated it.
    const entries = elements.some((e) => e.code?.length) ? withMappedCode(computeStatus(elements, trace), elements, root) : computeStatus(elements, trace);
    const orphans = orphanRows(elements, trace);
    // The project's own folder name. The page shows it to say WHOSE architecture this is,
    // which is the one thing a reviewer must never be wrong about.
    const project = basename(root);
    return { project, draft: draftStatus(), history: readHistory(root), historyCurrent: readCurrent(root), historyBaseline: readBaselineMark(root), architectureFiles: files, drafts: loadDrafts(), proposalsFile: loadProposals(), entries, orphans, elementCount: elements.length, layouts: { ...loadLayouts(layoutAutoDir), ...loadLayouts() }, autoLayouts: Object.keys(loadLayouts(layoutAutoDir)).filter((k) => !(k in loadLayouts())), appearance: loadAppearance() };
  }

  function codeFileContents(elements) {
    const content = new Map();
    for (const e of elements) {
      // The block's marked files, in whatever language; the old src/<id>.ts when none are marked.
      const { code, tests } = findBlockFiles(root, e.id);
      const files = code.length || tests.length ? [...code, ...tests] : [join('src', `${e.id}.ts`)];
      const text = files.filter((f) => existsSync(join(root, f))).map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
      if (text) content.set(e.id, text);
    }
    return content;
  }

  /**
   * Whether the Kiro CLI is there and signed in, asked before anything is spent.
   *
   * `whoami` is free and instant, while a generation run costs quota and takes a minute to
   * fail. Signing in to the IDE does not sign in the CLI — they keep separate credentials —
   * so "the IDE works, therefore this will work" is exactly the wrong assumption to let a
   * reviewer make.
   */
  /**
   * The dynamic views, checked after the agent has written them.
   *
   * These are derived from the code, not drawn by a reviewer, so the only thing worth
   * asserting is that each one actually parses as the dialect its filename claims. A file
   * named .state.md that the state parser cannot read is worse than no file at all: it
   * looks like documentation and says nothing.
   */
  function validateDynamic() {
    const parsers = { state: parseState, seq: parseSequence, activity: parseActivity };
    const out = [];
    for (const rel of listArchitectureFiles(archDir)) {
      const { dialect } = archPath(rel);
      if (dialect === 'static') continue;
      const parse = parsers[dialect];
      try {
        const text = readFileSync(join(archDir, rel), 'utf8');
        const d = parse(text);
        // Each dialect names its own collection: states, participants, nodes.
        const size = (d.states ?? d.participants ?? d.nodes ?? []).length;
        out.push({ path: `architecture/${rel}`, dialect, ok: size > 0, error: size > 0 ? undefined : 'parsed but empty' });
      } catch (err) {
        out.push({ path: `architecture/${rel}`, dialect, ok: false, error: String(err?.message ?? err) });
      }
    }
    return out;
  }

  function kiroStatus() {
    return new Promise((resolve) => {
      if (!existsSync(KIRO_EXE)) {
        resolve({ installed: false, loggedIn: false, reason: `Kiro CLI not found at ${KIRO_EXE}` });
        return;
      }
      execFile(KIRO_EXE, ['whoami'], { timeout: 20 * 1000 }, (err, stdout, stderr) => {
        const out = `${stdout || ''}${stderr || ''}`.trim();
        const loggedOut = /not logged in|kiro-cli login|KIRO_API_KEY/i.test(out) || !!err;
        resolve({
          installed: true,
          loggedIn: !loggedOut,
          who: loggedOut ? undefined : out.split('\n').map((l) => l.trim()).filter(Boolean)[0],
          reason: loggedOut ? (out || String(err?.message ?? 'not logged in')) : undefined,
        });
      });
    });
  }

  function runKiro(task, model) {
    return new Promise((resolve) => {
      if (!existsSync(KIRO_EXE)) {
        resolve({ ok: false, output: `Kiro CLI not found at ${KIRO_EXE}` });
        return;
      }
      // The default agent, not the project's `doppel` one. Under a custom agent the CLI's default
      // engine refused every write in a non-interactive run, --trust-tools or not (Kiro CLI
      // 3.5.0), so generation wrote nothing. The task already names what to generate.
      const args = ['chat', '--no-interactive', '--trust-workspace', '--trust-tools=fs_read,fs_write', '--model', model, task];
      execFile(KIRO_EXE, args, { cwd: root, timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
        resolve({ ok: !err, output: (stdout || '') + (stderr ? `\n${stderr}` : ''), error: err ? String(err.message) : undefined });
      });
    });
  }

  /**
   * One short line a reviewer can act on, instead of the raw failure.
   *
   * execFile's error message is the entire command line, which here includes the whole
   * generation prompt — so the one sentence that matters ends up buried past a paragraph
   * of our own instructions. The agent's own output says what went wrong far better.
   */
  function failureHint(kiro) {
    if (kiro.ok) return undefined;
    const out = kiro.output ?? '';
    if (/not logged in|kiro-cli login|KIRO_API_KEY/i.test(out)) {
      return 'The Kiro CLI is not signed in. Run `kiro-cli login` in a terminal, then try again. Signing in to the IDE does not sign in the CLI.';
    }
    if (/not found|ENOENT/i.test(out)) {
      return 'The Kiro CLI could not be found. Install it, or generate by asking Kiro in its chat instead.';
    }
    if (/timed out|ETIMEDOUT/i.test(kiro.error ?? '')) {
      return 'The agent ran for too long and was stopped. Try generating fewer elements at a time.';
    }
    // Last non-empty line of the agent's own output beats echoing our prompt back.
    const lastLine = out.trim().split(/\s*\n\s*/).filter(Boolean).pop();
    return lastLine && lastLine.length < 300 ? lastLine : undefined;
  }

  async function runTask(task, model) {
    const before = loadArchitecture();
    const beforeContent = codeFileContents(before.elements);

    const kiro = await runKiro(task, MODELS.includes(model) ? model : 'claude-sonnet-5.5');

    const after = loadArchitecture();
    const afterContent = codeFileContents(after.elements);
    const synced = [];
    for (const e of after.elements) {
      if (!afterContent.has(e.id)) continue;
      if (afterContent.get(e.id) !== beforeContent.get(e.id)) {
        const result = recordGeneration(e.id, { root });
        if (result.ok) synced.push(e.id);
      }
    }
    return { kiro, synced, state: currentState() };
  }

  /**
   * The request that asks Kiro to generate code for some blocks, and the command that starts a
   * Kiro CLI with it. One line, no quotes or shell characters, so it can be typed into any
   * shell, or into a running CLI as its next message. Where the code goes follows the approved
   * platform, when there is one. The rules (file names, the @doppel
   * markers, recording the trace) live in the steering, not here, so they are the same
   * whether Doppelgeist asks or a person does.
   */
  function generationPlan(ids) {
    const request = `Generate code for these approved Doppelgeist blocks: ${ids.join(', ')}. `
      + 'Read .kiro/steering/architecture.md first and follow it: '
      + (existsSync(join(root, 'architecture', 'platform.md'))
        ? 'each block built with the technology of its box in architecture/platform.md, in the usual folders and test framework of that language, '
        : 'each block in src/<id> with its test in test/, ')
      + 'its code wrapped in @doppel:begin and @doppel:end markers naming the block and its requirements, '
      + 'and each block recorded with the update-trace script when its files are written.';
    const agent = existsSync(join(root, '.kiro', 'agents', 'doppel.json')) ? ' --agent doppel' : '';
    return { ids, request, command: `kiro-cli chat${agent} "${request}"` };
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let data = '';
      req.on('data', (c) => { data += c; if (data.length > 1_000_000) req.destroy(); });
      req.on('end', () => resolve(data));
      req.on('error', reject);
    });
  }

  function sendJson(res, status, body) {
    const text = JSON.stringify(body);
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(text);
  }

  return {
    name: 'doppel-dev-api',
    configureServer(server) {
      /**
       * Watch the proposals file so a reviewer never has to ask "has Kiro finished yet".
       * Kiro writes a proposal, this notices, and the open page shows it immediately. If no
       * page is open, a window is opened — that is the "it pops up" behaviour, done from
       * the server because a browser tab cannot open itself.
       *
       * Deliberately watched by its CONTENT, not just the fs event: editors and agents
       * commonly write a file two or three times in a row (truncate, write, rename), which
       * fires several events for one logical change and would otherwise open three windows.
       */
      const clients = new Set();
      let lastSeen = loadProposals()?.text ?? null;
      // The proposal as it stands when Doppelgeist starts is its first version, if nothing is recorded yet.
      try { if (lastSeen) recordVersions(root, lastSeen); } catch { /* history is a convenience */ }
      let settle = null;
      // A spec design Kiro wrote and did not send for review: offered to the reviewer, who asks Kiro
      // (/api/spec-offer/ask), never sent on Doppelgeist's own. Gone when a proposal arrives.
      let specOffer = null;
      const sayOffer = () => {
        const payload = `data: ${JSON.stringify({ type: 'spec-offer', offer: specOffer })}\n\n`;
        for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
      };

      const notify = () => {
        const current = loadProposals();
        if (!current || current.text === lastSeen) return; // nothing actually changed
        lastSeen = current.text;
        try { recordVersions(root, current.text); } catch { /* history is a convenience */ }

        const payload = `data: ${JSON.stringify({ type: 'proposals-changed', file: current.name })}\n\n`;
        for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
        if (specOffer) { specOffer = null; sayOffer(); }

        if (clients.size === 0 && !autoOpen) {
          // Started with --no-open: respect that later too, rather than springing a window
          // on someone who explicitly asked for none.
          console.log(`  Doppelgeist: Kiro proposed a change in ${current.name} (no page open; not opening one)`);
        } else if (clients.size === 0) {
          // Nobody is watching: open the review page so the proposal is seen at all.
          const url = reviewUrl(server);
          if (onNeedsPage) {
            try { onNeedsPage(url, current.name); } catch { /* a host that cannot open one is not our failure */ }
            return;
          }
          const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
          const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
          try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch { /* headless: fine */ }
          console.log(`\n  Doppelgeist: Kiro proposed a change in ${current.name} — opening ${url}\n`);
        } else {
          console.log(`  Doppelgeist: Kiro proposed a change in ${current.name} — pushed to ${clients.size} open page(s)`);
          const url = reviewUrl(server);
          if (onProposal) {
            try { onProposal(url, current.name, clients.size); } catch { /* the page still has its banner */ }
          }
        }
      };

      // Watch the whole project root shallowly; fs.watch on a single file misses rewrites
      // that replace the inode, which is exactly how many editors and agents save.
      let watcher = null;
      try {
        watcher = watch(root, { recursive: false }, (_event, filename) => {
          if (!filename || !String(filename).endsWith('.md')) return;
          clearTimeout(settle);
          settle = setTimeout(notify, 250); // coalesce a burst of writes into one notification
        });
        watcher.unref?.(); // never hold the process open on our account
        // A watcher reports failure asynchronously, as an 'error' event. Unhandled, that
        // event takes the whole process down -- which is how pointing Doppelgeist at a mapped
        // network drive killed the server outright instead of just losing live updates.
        // Watching is a convenience: without it the page still works, it just has to be
        // reloaded by hand when Kiro proposes something.
        watcher.on('error', (err) => {
          console.warn(`  Doppelgeist: stopped watching for proposals (${err.code ?? err.message}).`);
          console.warn('  The review page still works; reload it to pick up a new proposal.');
          try { watcher.close(); } catch { /* already gone */ }
          watcher = null;
        });
      } catch (err) {
        console.warn('  Doppelgeist: could not watch for proposals —', err.message);
      }

      // Kiro's draft, in .doppel/: said to the page as it changes ("Kiro is drafting"), without
      // reloading anything, since nothing in it is for the reviewer until it is published.
      let draftWatcher = null;
      let draftSettle = null;
      let lastDraft = JSON.stringify(draftStatus());
      // A request a hook left for Kiro (bin/import-design.mjs: the proposal for a spec design that changed).
      // Sent once, the way the page's own requests are; one left from a session long gone is dropped.
      const askPath = join(root, '.doppel', 'ask-kiro.json');
      let asking = false;
      const sendAsk = async () => {
        if (asking || !existsSync(askPath)) return;
        asking = true;
        try {
          let ask = null;
          try { ask = JSON.parse(readFileSync(askPath, 'utf8')); } catch { /* half written: next event */ }
          if (!ask) return;
          try { unlinkSync(askPath); } catch { /* already taken */ }
          if (!ask.request || Date.now() - Date.parse(ask.at) > 120_000) return;
          const r = await deliver({ ids: [], request: String(ask.request) });
          const payload = `data: ${JSON.stringify({ type: 'asked', where: r.where ?? null, hint: r.hint ?? null, request: ask.request })}\n\n`;
          for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
        } catch { /* unsent: the person can still ask Kiro for the proposal in the chat */ } finally { asking = false; }
      };
      try { if (existsSync(askPath) && Date.now() - statSync(askPath).mtimeMs > 120_000) unlinkSync(askPath); } catch { /* fine */ }

      // A spec design Kiro wrote and did not publish. The steering asks Kiro to publish its
      // architecture in the same turn; when that has not happened once the spec, the draft and
      // the proposals file have all been quiet a while, the reviewer is offered to ask Kiro for it,
      // once per change of the design (specOffer): the reviewer asks, Doppelgeist does not. Watched
      // here rather than by a Kiro hook: the IDE runs a hook in a session of its own per save, and
      // does not run end-of-turn hooks at all.
      const SPEC_QUIET_MS = 90_000;
      let specTimer = null;
      const checkSpec = () => {
        specTimer = null;
        try {
          const design = designPending(root);
          if (!design) return;
          const draft = join(root, '.doppel', 'draft.md');
          const latest = Math.max(statSync(design).mtimeMs, existsSync(draft) ? statSync(draft).mtimeMs : 0);
          const quiet = Date.now() - latest;
          if (quiet < SPEC_QUIET_MS) { specTimer = setTimeout(checkSpec, SPEC_QUIET_MS - quiet + 1000); return; }
          specOffer = { ...offerProposal(root, design), at: new Date().toISOString() };
          sayOffer();
        } catch { /* the person can still ask Kiro in the chat */ }
      };
      let specWatcher = null;
      try {
        if (existsSync(join(root, '.kiro'))) {
          specWatcher = watch(join(root, '.kiro'), { recursive: true }, (_event, filename) => {
            if (!filename || !/(^|[\\/])specs[\\/].+[\\/]design\.md$/i.test(filename)) return;
            clearTimeout(specTimer);
            specTimer = setTimeout(checkSpec, SPEC_QUIET_MS);
          });
          specWatcher.unref?.();
          specWatcher.on('error', () => { try { specWatcher.close(); } catch { /* gone */ } specWatcher = null; });
        }
      } catch { /* no safety net; the steering still asks Kiro to publish */ }
      try {
        mkdirSync(join(root, '.doppel'), { recursive: true });
        draftWatcher = watch(join(root, '.doppel'), { recursive: false }, (_event, filename) => {
          if (filename === 'ask-kiro.json') { setTimeout(() => void sendAsk(), 200); return; }
          if (filename === 'unchanged.json') {
            // Kiro said a diagram still matches (confirm_unchanged): the page reads the code map again.
            const payload = `data: ${JSON.stringify({ type: 'unchanged' })}\n\n`;
            for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
            return;
          }
          if (filename === 'cli-ack.json') {
            // A Kiro CLI here took a prompt (cli-hook.mjs): the page checks it against what it sent.
            setTimeout(() => {
              let ack = null;
              try { ack = JSON.parse(readFileSync(join(root, '.doppel', 'cli-ack.json'), 'utf8')); } catch { return; }
              const payload = `data: ${JSON.stringify({ type: 'cli-received', at: ack.at, prompt: ack.prompt ?? '' })}\n\n`;
              for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
            }, 150);
            return;
          }
          if (filename === 'cli-stopped.json') {
            // A Kiro CLI here finished a turn (cli-hook.mjs stop): the page waiting on one may stop waiting.
            setTimeout(() => {
              let done = null;
              try { done = JSON.parse(readFileSync(join(root, '.doppel', 'cli-stopped.json'), 'utf8')); } catch { return; }
              const payload = `data: ${JSON.stringify({ type: 'cli-stopped', at: done.at, reply: done.reply ?? '' })}

`;
              for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
            }, 150);
            return;
          }
          if (filename !== 'draft.md' && filename !== 'agent-stopped') return;
          clearTimeout(draftSettle);
          draftSettle = setTimeout(() => {
            const now = draftStatus();
            if (JSON.stringify(now) === lastDraft && !now.exists) return;
            lastDraft = JSON.stringify(now);
            const payload = `data: ${JSON.stringify({ type: 'draft', ...now })}\n\n`;
            for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
          }, 300);
        });
        draftWatcher.unref?.();
        draftWatcher.on('error', () => { try { draftWatcher.close(); } catch { /* gone */ } draftWatcher = null; });
      } catch { /* no live drafting note; publishing still shows the proposal */ }

      // Ghost mode's drafts: the page saves one as it is drawn, and Kiro edits it when asked. Only a
      // change the page did not make itself is news, and that is Kiro's answer: the page reloads it.
      let draftsWatcher = null;
      let draftsSettle = null;
      const watchDrafts = () => {
        if (draftsWatcher || !existsSync(draftsDir)) return;
        try {
          draftsWatcher = watch(draftsDir, { recursive: true }, (_event, filename) => {
            if (!filename || !String(filename).endsWith('.md')) return;
            clearTimeout(draftsSettle);
            draftsSettle = setTimeout(() => {
              const rel = `drafts/${String(filename).replace(/\\/g, '/')}`;
              let text = null;
              try { text = readFileSync(join(root, rel), 'utf8'); } catch { return; }
              if (draftWrites.get(rel) === text) return;
              draftWrites.set(rel, text);
              const payload = `data: ${JSON.stringify({ type: 'proposals-changed', file: rel })}\n\n`;
              for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
            }, 300);
          });
          draftsWatcher.unref?.();
          draftsWatcher.on('error', () => { try { draftsWatcher.close(); } catch { /* gone */ } draftsWatcher = null; });
        } catch { /* without it, Kiro's answer shows on the next reload */ }
      };
      watchDrafts();

      // A block's behaviour views, which Kiro writes straight into architecture/ (bin/ghost-request.mjs):
      // the page reloads to show them, and Ghost mode sees its answer arrive. Only those: a diagram
      // written there is Approve's, and the page reloads after it anyway.
      let viewsWatcher = null;
      let viewsSettle = null;
      const viewsWritten = new Set();
      // A view Kiro changed while no review server was running is recorded now.
      try { recordViews(root); } catch { /* history is a convenience */ }
      try {
        if (existsSync(archDir)) {
          viewsWatcher = watch(archDir, { recursive: true }, (_event, filename) => {
            if (!filename || !/\.(state|seq|activity)\.md$/i.test(String(filename))) return;
            // Every view written in the settle, not the last: Kiro redrew four in one second and three
            // kept "may be out of date", their record cancelled by the next file's.
            viewsWritten.add(`architecture/${String(filename).replace(/\\/g, '/')}`);
            clearTimeout(viewsSettle);
            viewsSettle = setTimeout(() => {
              const files = [...viewsWritten];
              viewsWritten.clear();
              for (const file of files) {
                // Kept as a version, so the view can be stepped back through like a diagram (dev/history.mjs).
                try { recordView(root, file.slice('architecture/'.length).replace(/\.md$/i, ''), readFileSync(join(root, file), 'utf8')); } catch { /* history is a convenience */ }
              }
              const payload = `data: ${JSON.stringify({ type: 'proposals-changed', file: files[files.length - 1] })}\n\n`;
              for (const res of clients) { try { res.write(payload); } catch { clients.delete(res); } }
            }, 400);
          });
          viewsWatcher.unref?.();
          viewsWatcher.on('error', () => { try { viewsWatcher.close(); } catch { /* gone */ } viewsWatcher = null; });
        }
      } catch { /* without it, the views show on the next reload */ }

      // Release the watcher, the debounce timer and any held-open SSE responses when the
      // server stops. Without this the handles keep the process alive -- which showed up as
      // vitest reporting "something prevents 2 Vite servers from exiting".
      const cleanup = () => {
        clearTimeout(settle);
        clearTimeout(draftSettle);
        clearTimeout(draftsSettle);
        try { draftsWatcher?.close(); } catch { /* already closed */ }
        try { watcher?.close(); } catch { /* already closed */ }
        try { draftWatcher?.close(); } catch { /* already closed */ }
        for (const res of clients) { try { res.end(); } catch { /* already gone */ } }
        clients.clear();
      };
      server.httpServer?.once('close', cleanup);
      process.once('exit', cleanup);

      server.middlewares.use('/api/events', (req, res) => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write('retry: 2000\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
      });

      // DOPPEL_TIMING=1: how long each API request took, to stderr. Opening the review and Approve felt slow
      // at times, and nothing said where the time went.
      if (process.env.DOPPEL_TIMING) {
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith('/api/') || req.url.startsWith('/api/events')) return next();
          const t = performance.now();
          res.once('finish', () => console.error(`[doppel timing] ${req.method} ${req.url.split('?')[0]} ${Math.round(performance.now() - t)} ms`));
          next();
        });
      }

      server.middlewares.use(async (req, res, next) => {
        try {
          if (req.url === '/api/state' && req.method === 'GET') {
            sendJson(res, 200, { ok: true, models: MODELS, ...currentState() });
            return;
          }
          if (req.url === '/api/approve' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            // Validated with the same rule the browser uses, not trusted from it: this
            // writes to disk, so a target that climbs out of architecture/ is refused here
            // whatever the page asked for.
            const target = normaliseTarget(String(body.target ?? ''));
            const text = String(body.text ?? '');
            if (!target) { sendJson(res, 400, { ok: false, error: 'target must be a .md path inside architecture/' }); return; }
            if (!text.trim()) { sendJson(res, 400, { ok: false, error: 'nothing to write' }); return; }
            const abs = join(archDir, ...target.split('/'));
            mkdirSync(dirname(abs), { recursive: true });
            writeFileSync(abs, text, 'utf8');
            // Who approved it, kept with the version it approved: Compare shows who signed off each.
            // What is written from the review is the version itself, hand edits included (a parent
            // tidied when its detail diagram is deleted too): the same design again only signs it off.
            try { recordApproved(root, target, text, approverName(root)); } catch { /* history is a convenience */ }
            sendJson(res, 200, { ok: true, path: `architecture/${target}` });
            return;
          }
          if (req.url === '/api/proposals/clear' && req.method === 'POST') {
            // Called once the diagram a proposal changed has been approved and written: what
            // was proposed is now settled, and a rejected part must not come back on reload.
            // Only the proposals file this server itself found can be emptied, and never the
            // bundled sample, which stays a demo anyone can replay.
            const body = JSON.parse((await readBody(req)) || '{}');
            const current = loadProposals();
            if (!current || String(body.name ?? '') !== current.name) { sendJson(res, 400, { ok: false, error: 'not the proposals file' }); return; }
            if (current.name.startsWith('samples/')) { sendJson(res, 200, { ok: true, kept: current.name }); return; }
            // A design split into levels is several diagrams in one file, approved one at a
            // time. Emptying the whole file on the first approval would throw away the others
            // before anyone had looked at them, so only the approved section is removed and the
            // rest keep waiting. With no title, or when it was the last, the scratchpad returns.
            const left = body.title ? withoutProposal(current.text, String(body.title)) : null;
            writeFileSync(join(root, current.name), left ?? PROPOSALS_SCRATCHPAD, 'utf8');
            // Our own write, not Kiro's: the watcher was announcing it as a new proposal after every
            // Approve, the page read everything again, and the IDE brought the review to the front.
            try { lastSeen = loadProposals()?.text ?? lastSeen; } catch { /* the watcher reads it then */ }
            sendJson(res, 200, { ok: true, path: current.name, remaining: left ? splitProposals(left).length : 0 });
            return;
          }
          if (req.url === '/api/layout' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const rel = layoutPathFor(String(body.path ?? ''));
            if (!rel) { sendJson(res, 400, { ok: false, error: 'path must be a .md diagram inside the project' }); return; }
            const abs = join(body.auto === true ? layoutAutoDir : layoutDir, ...rel.split('/'));
            // Emptied (the arrangement no longer fits, laid out afresh): no file, rather than `{}`. Kept
            // as `{}`, it read as an arrangement someone saved, so the next automatic one went into the
            // shared folder, and opening the review changed eight files in git.
            if (!body.layout || typeof body.layout !== 'object' || !Object.keys(body.layout).length) {
              try { unlinkSync(abs); } catch { /* there was none */ }
              sendJson(res, 200, { ok: true, path: null });
              return;
            }
            mkdirSync(dirname(abs), { recursive: true });
            // Sorted keys keep the diff small when two people arrange different boxes.
            const layout = body.layout && typeof body.layout === 'object' ? body.layout : {};
            const sorted = Object.fromEntries(Object.keys(layout).sort().map((k) => [k, layout[k]]));
            writeFileSync(abs, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
            sendJson(res, 200, { ok: true, path: `.doppel/${body.auto === true ? 'layout-auto' : 'layout'}/${rel}` });
            return;
          }
          if (req.url === '/api/appearance' && req.method === 'POST') {
            // A view setting only, validated field by field: whatever arrives, what is written
            // is a well-formed appearance, so a bad file can only ever fall back to defaults.
            const body = JSON.parse((await readBody(req)) || '{}');
            const look = normaliseAppearance({ ...body, savedFor: 'project' });
            mkdirSync(dirname(appearancePath), { recursive: true });
            writeFileSync(appearancePath, `${JSON.stringify(look, null, 2)}\n`, 'utf8');
            sendJson(res, 200, { ok: true, path: '.doppel/appearance.json' });
            return;
          }
          // The reviewer shows a draft Kiro left unpublished. Checked the same way Kiro's own
          // publish is; `force` shows one that still has a diagram to split, at their word.
          // An earlier version of one proposed diagram made the proposal again (dev/history.mjs).
          // The rest of the proposals file is left as it is; the watcher shows the change.
          // Back to an earlier version: it becomes the approved diagram again, as it was. Nothing is
          // added to the history, which only moves its "current" mark back; the later versions stay,
          // to step forward to. A proposal still waiting for that diagram is set aside, the reviewer
          // having chosen. Code is not touched: blocks whose design changed show up in Generate, and
          // the code map compares with the code as it is now.
          // The moment the team compares against (dev/history.mjs): set from the Compare view.
          if (req.url === '/api/history/baseline' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const at = String(body.at ?? '');
            if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at)) return sendJson(res, 400, { ok: false, error: 'not a moment of the history' });
            setBaselineMark(root, at);
            return sendJson(res, 200, { ok: true, at });
          }
          // An approved diagram changed outside Doppelgeist, approved as it is on file: the next version.
          if (req.url === '/api/outside/approve' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const edit = outsideEdits(root).find((x) => x.title === String(body.title ?? ''));
            if (!edit) return sendJson(res, 200, { ok: false, error: 'That diagram says its approved design: nothing to approve.' });
            const who = edit.commits.map((c) => `${c.hash.slice(0, 7)} ${c.author}`).join(', ');
            recordApproved(root, edit.target, edit.now, approverName(root), { outside: true, why: `Changed outside Doppelgeist${who ? ` (${who})` : ''}, then approved.` });
            return sendJson(res, 200, { ok: true, path: `architecture/${edit.target}` });
          }
          if (req.url === '/api/history/restore' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const title = String(body.title ?? '');
            const version = (readHistory(root)[title] ?? []).find((v) => v.at === body.at);
            if (!version) return sendJson(res, 200, { ok: false, error: 'That version is not recorded.' });
            const platform = isPlatformText(version.text);
            const target = platform ? 'platform.md' : normaliseTarget(defaultTarget(title));
            if (!target) return sendJson(res, 400, { ok: false, error: 'not a diagram inside architecture/' });
            const text = platform ? printPlatform(approvePlatform(parsePlatform(version.text))) : print(approvedOnly(acceptAll(parseArch(version.text))));
            // The version already in effect put back over an edit made outside Doppelgeist: its code snapshot
            // is that version's and stays, so code changed since still shows as drift.
            const inEffect = (readCurrent(root)[title] ?? [...(readHistory(root)[title] ?? [])].reverse().find((v) => v.approved)?.at) === version.at;
            const abs = join(archDir, ...target.split('/'));
            mkdirSync(dirname(abs), { recursive: true });
            writeFileSync(abs, text, 'utf8');
            const waiting = loadProposals();
            if (waiting && !waiting.name.startsWith('samples/') && splitProposals(waiting.text).some((d) => d.title === title)) {
              writeFileSync(join(root, waiting.name), withoutProposal(waiting.text, title) ?? PROPOSALS_SCRATCHPAD, 'utf8');
            }
            setCurrent(root, title, version.at);
            try { markApproved(root, target, approverName(root)); } catch { /* history is a convenience */ }
            if (!platform && !inEffect) {
              const own = parseArch(text).elements.filter((e) => e.code?.length);
              if (own.length) recordBaseline(root, target.replace(/\.md$/, ''), own.flatMap((e) => e.code), undefined, blockHashes(own),
                { keepChanged: true, codeOf: Object.fromEntries(own.map((e) => [e.id, e.code])) });
            }
            return sendJson(res, 200, { ok: true, path: `architecture/${target}` });
          }
          if (req.url === '/api/publish-draft' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            return sendJson(res, 200, publishDraft(root, { force: body.force === true }));
          }
          // The Kiro CLIs running in this project, as a person would recognise them, so the
          // Generate preview can say where the request will be typed, and let them pick.
          // The project's code as it is now, and each diagram's snapshot of it from when it was
          // approved: the page works out coverage and what changed (src/core/codemap.ts).
          if (req.url === '/api/codemap' && req.method === 'GET') {
            const lap = lapper('codemap');
            const files = hashCode(root);
            lap('hashCode');
            // Blocks designed first: their code as Generate or a spec's tasks recorded it, and its first snapshot.
            const traced = tracedCode(root);
            lap('tracedCode');
            try { seedBuiltSnapshots(root, traced); } catch { /* the code map answers either way */ }
            lap('seedBuiltSnapshots');
            try { adoptTracedBuilds(root, traced, files); } catch { /* the code map answers either way */ }
            lap('adoptTracedBuilds');
            // A build (Generate's, or a spec's tasks), committed since: its version's code moves to that commit (docs/version-rules.html).
            try { settleBuilds(root, { onBuilt: adoptBuildOf(root, traced), diagramsOf: buildTargetsOf(root, traced), commitsSince: (s) => commitsSince(root, s), dirty: () => dirtyFiles(root), matches }); } catch { /* the code map answers either way */ }
            lap('settleBuilds');
            // Approved with edits not committed yet, committed since as approved: that commit is the version's code.
            // What is not committed, asked of git once for the steps below that need it.
            let notCommitted = null;
            const uncommittedNow = () => (notCommitted ??= uncommittedAll(root));
            try { settleCommitted(root, readBaselines(root), files, uncommittedNow()); } catch { /* the code map answers either way */ }
            lap('settleCommitted');
            // Approved diagrams changed outside Doppelgeist, said beside their code map (docs/version-rules.html).
            let outside = [];
            try { outside = outsideEdits(root); } catch { /* the code map answers either way */ }
            lap('outsideEdits');
            // When each file was last written: a proposal answers only the code written before it (main.ts).
            const listed = listFiles(root);
            lap('listFiles');
            const mtimes = writtenTimes(root, listed, uncommittedNow()); lap('writtenTimes');
            const refs = refsOf(root, files); lap('refsOf');
            const history = readHistory(root); lap('readHistory');
            return sendJson(res, 200, { ok: true, files, all: listed.map((f) => f.path), mtimes, baselines: readBaselines(root), refs, outside, traced, building: [...buildingIds(root)], unchanged: readUnchanged(root), asked: readAsked(root), head: gitHead(root),
              // The history as settling just left it: the page read it before, and Compare showed the
              // version's code from before its build was settled (project 22, step 15).
              history });
          }
          // Files that moved: blocks' Code and the snapshots follow them, with no one asked to redraw anything.
          if (req.url === '/api/codemap/move' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const ok = (x) => typeof x === 'string' && x && !x.includes('..') && !/^[\\/]|^[a-z]:/i.test(x);
            const moves = (Array.isArray(body.moves) ? body.moves : []).filter((m) => m && ok(m.from) && ok(m.to)).map((m) => ({ block: String(m.block ?? ''), from: m.from, to: m.to }));
            if (!moves.length) return sendJson(res, 400, { ok: false, error: 'no moves' });
            return sendJson(res, 200, { ok: true, diagrams: applyMoves(root, moves) });
          }
          // A diagram approved, or looked at again and still right: its code as it is now is the new snapshot.
          if (req.url === '/api/codemap/baseline' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const patterns = (Array.isArray(body.patterns) ? body.patterns : []).map(String);
            if (!body.diagram) return sendJson(res, 400, { ok: false, error: 'which diagram?' });
            const blocks = body.blocks && typeof body.blocks === 'object' ? Object.fromEntries(Object.entries(body.blocks).map(([k, v]) => [String(k), String(v)])) : {};
            const codeOf = body.codeOf && typeof body.codeOf === 'object' ? Object.fromEntries(Object.entries(body.codeOf).map(([k, v]) => [String(k), (Array.isArray(v) ? v : []).map(String)])) : {};
            const b = recordBaseline(root, String(body.diagram), patterns, undefined, blocks, { keepChanged: body.keepChanged === true, codeOf });
            // "Looks the same": the design still describes the code as it is now, kept in the version in effect.
            // Kiro's "no update needed", taken by itself (body.kiro): recorded as Kiro's, with its reason.
            if (body.confirm === true) {
              const kiro = body.kiro && typeof body.kiro === 'object' ? { reason: String(body.kiro.reason ?? '') } : null;
              try { markConfirmed(root, `${String(body.diagram)}.md`, kiro ? 'Kiro' : undefined, kiro); } catch { /* history is a convenience */ }
            }
            return sendJson(res, 200, { ok: true, at: b.at, files: Object.keys(b.files).length });
          }
          // The commits behind each changed block since the diagram was approved (dev/commits.mjs),
          // for the "Code changed since approved" card: who changed it, and what they said it was for.
          if (req.url === '/api/commits' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const diagram = String(body.diagram ?? '').slice(0, 200);
            return sendJson(res, 200, { ok: true, ...commitsByBlock(root, readBaselines(root)[diagram], changedBlocks(body.blocks)) });
          }
          // Compare's Code tab: the code between two versions' commits (dev/commits.mjs), which the
          // page maps onto blocks; `working` adds what is not committed yet, for the latest version.
          if (req.url === '/api/code-compare' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            return sendJson(res, 200, codeRange(root, String(body.from ?? ''), String(body.to ?? ''), { working: body.working === true }));
          }
          // One file's change in that range, a unified diff, its first lines (`to` null: up to the files as they are now).
          if (req.url === '/api/code-diff' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            return sendJson(res, 200, fileDiff(root, String(body.from ?? ''), body.to ? String(body.to) : null, String(body.path ?? '')));
          }
          // The functions and classes each file's change made new, changed or took out, for its row
          // in the Code tab (core/code-symbols.ts): a block's files said without opening a diff.
          if (req.url === '/api/code-symbols' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const from = String(body.from ?? ''), to = body.to ? String(body.to) : null;
            const out = {};
            for (const path of (Array.isArray(body.paths) ? body.paths : []).slice(0, 40).map(String)) {
              const c = fileChange(root, from, to, path);
              if (c) out[path] = symbolsOfChange(path, c.diff, c.text);
            }
            return sendJson(res, 200, { ok: true, symbols: out });
          }
          // The same file at both commits in the editor's side-by-side diff: the two sides written to
          // a temporary folder (git keeps the old one only as an object), the right one the file
          // itself when it is compared as it is now.
          if (req.url === '/api/open-diff' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const from = String(body.from ?? ''), to = body.to ? String(body.to) : null, path = String(body.path ?? '');
            const was = body.was && isProjectPath(String(body.was)) ? String(body.was) : path;
            if (!isCommit(from) || (to !== null && !isCommit(to)) || !isProjectPath(path)) return sendJson(res, 400, { ok: false, error: 'not a commit and a project file' });
            const command = `git diff ${from.slice(0, 7)} ${to ? to.slice(0, 7) : ''} -- ${path}`.replace(/\s+/g, ' ');
            if (!onOpenDiff) return sendJson(res, 200, { ok: false, hint: `Run in a terminal: ${command}`, command });
            const dir = join(tmpdir(), 'doppel-diff', `${from.slice(0, 7)}-${(to ?? 'now').slice(0, 7)}`);
            const side = (commit, p) => {
              const abs = join(dir, commit.slice(0, 7), ...p.split('/'));
              mkdirSync(dirname(abs), { recursive: true });
              writeFileSync(abs, fileAt(root, commit, p) ?? '');
              return abs;
            };
            try {
              const left = side(from, was);
              const right = to ? side(to, path) : join(root, ...path.split('/'));
              await onOpenDiff(left, right, `${basename(path)} (${from.slice(0, 7)} ↔ ${to ? to.slice(0, 7) : 'now'})`);
              return sendJson(res, 200, { ok: true });
            } catch (err) {
              return sendJson(res, 200, { ok: false, hint: `Could not open it (${String(err?.message ?? err)}). Run: ${command}`, command });
            }
          }
          // The code moved on since the diagram was approved: Kiro is asked to bring the diagram up
          // to date from what changed, as a proposal to review like any other.
          // The reviewer settled Kiro's "still matches" for a diagram (accepted it, or asked again).
          if (req.url === '/api/unchanged/clear' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            try { clearUnchanged(root, String(body.diagram ?? '')); } catch { /* nothing to clear */ }
            return sendJson(res, 200, { ok: true });
          }
          // Code no block names, left out on purpose (a shared test helper, a script): written to
          // .doppelignore, which the code map never reads again (mcp/codemap.mjs listFiles).
          if (req.url === '/api/codemap/ignore' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const paths = (Array.isArray(body.paths) ? body.paths : []).map(String).filter((p) => isProjectPath(p) && !/[\r\n]/.test(p)).slice(0, 50);
            if (!paths.length) return sendJson(res, 400, { ok: false, error: 'no project file' });
            const file = join(root, '.doppelignore');
            let have = '';
            try { have = readFileSync(file, 'utf8'); } catch { have = '# Files the code map leaves out: not part of the architecture (helpers, scripts, generated code).\n'; writeFileSync(file, have); }
            const lines = new Set(have.split(/\r?\n/).map((l) => l.trim()));
            const add = paths.filter((p) => !lines.has(p));
            if (add.length) appendFileSync(file, `${have.endsWith('\n') || !have ? '' : '\n'}${add.join('\n')}\n`);
            return sendJson(res, 200, { ok: true, added: add });
          }
          // Code no block names, placed by Kiro: each file added to the Code of the block it belongs
          // to, as a proposal to review, or left out in .doppelignore when it belongs to none. Asked
          // again for the files still outside after its update (the code map card's Retry).
          if (req.url === '/api/ask-place' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const clean = (s) => String(s ?? '').replace(/["`$\r\n]+/g, ' ').trim();
            const files = (Array.isArray(body.files) ? body.files : []).map(clean).filter((p) => p && isProjectPath(p)).slice(0, 30);
            if (!files.length) return sendJson(res, 400, { ok: false, error: 'no file to place' });
            const request = placeAsk(files, !!body.retry);
            try { noteAsked(root, '(coverage)'); } catch { /* the request goes either way */ }
            const agent = existsSync(join(root, '.kiro', 'agents', 'doppel.json')) ? ' --agent doppel' : '';
            const plan = { ids: [], request, command: `kiro-cli chat${agent} "${request}"`, cliPid: Number(body.cli) || undefined, cli: true };
            try {
              const r = await deliver(plan);
              return sendJson(res, 200, { ok: !!r.where, ...plan, ...r });
            } catch (err) {
              return sendJson(res, 200, { ok: false, ...plan, hint: `Could not reach Kiro: ${String(err?.message ?? err)}` });
            }
          }
          if (req.url === '/api/ask-update' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const clean = (s) => String(s ?? '').replace(/["`$\r\n]+/g, ' ').trim();
            const diagram = clean(body.diagram).slice(0, 120);
            // The commits behind the change go with it, and Kiro says per block what changed and
            // why, naming them; they are kept for the version Kiro sends back (dev/history.mjs).
            const found = commitsByBlock(root, readBaselines(root)[String(body.diagram ?? '')], changedBlocks(body.blocks));
            const commits = commitsForKiro(found);
            noteCommits(root, String(body.diagram ?? '').slice(0, 200), found);
            const blocks = (Array.isArray(body.blocks) ? body.blocks : []).filter((b) => b?.id !== '(new)').slice(0, 12)
              .map((b) => `${clean(b.name)} (${clean(b.summary)})`).join('; ');
            const outside = (Array.isArray(body.outside) ? body.outside : []).slice(0, 12).map(clean).join(', ');
            const uses = (Array.isArray(body.uses) ? body.uses : []).slice(0, 12).map(clean).join('; ');
            // The diagrams inside its blocks whose code still differs (a retry after Kiro's update): named
            // with their blocks and files, so they are brought up to date in the same request.
            const parts = (Array.isArray(body.parts) ? body.parts : []).slice(0, 8)
              .map((p) => ({ diagram: clean(p?.diagram).slice(0, 120), blocks: (Array.isArray(p?.blocks) ? p.blocks : []).slice(0, 12)
                .map((b) => `${clean(b?.name)}: ${(Array.isArray(b?.files) ? b.files : []).slice(0, 6).map(clean).join(', ')}`) }))
              .filter((p) => p.diagram && p.blocks.length);
            const partsSaid = parts.map((p) => `architecture/${p.diagram}.md (${p.blocks.join('; ')})`).join('; ');
            const place = (Array.isArray(body.place) ? body.place : []).map(clean).filter((x) => x && isProjectPath(x)).slice(0, 30);
            if (place.length) { try { noteAsked(root, '(coverage)'); } catch { /* the request goes either way */ } }
            const request = (body.retry ? 'After your last update, the code still differs from the architecture where named below: read those files again. ' : '')
              + `The code has changed since the architecture diagram architecture/${diagram}.md was approved. `
              + (blocks ? `Changed blocks: ${blocks}. ` : '') + (outside ? `New code no block covers: ${outside}. ` : '')
              + (uses ? `New uses between blocks that no diagram draws: ${uses}. ` : '')
              + (partsSaid ? `Inside its blocks, their own diagrams still differ from the code: ${partsSaid}. Bring those diagrams up to date too. ` : '')
              + 'Read those files and bring the diagram up to date with what the code does now, following .kiro/steering/architecture.md: '
              + 'start your draft from the change already proposed for it in proposals.md if there is one, otherwise from the approved diagram, change only what the code changed (new blocks, responsibilities, links, Code patterns, and a requirement the changed code no longer does as worded, reworded to what it does now with the commit as its reason), and publish only the diagrams you changed with publish_proposal, starting any other diagram you have to touch from its pending proposal too.'
              // The behaviour views drawn from the changed blocks' code, redrawn too: named, they went stale unsaid.
              + redrawViewsAsk([...viewsOfBlocks(root, String(body.diagram ?? ''), (Array.isArray(body.blocks) ? body.blocks : []).map((b) => String(b?.id ?? '')).filter((id) => id && id !== '(new)')), ...partViews(root, body.parts)])
              // New code in a block that opens into its own diagram, which no block in there covers: sent down there.
              + insideNewAsk(root, String(body.diagram ?? ''), Array.isArray(body.blocks) ? body.blocks : [])
              // Files in no block, asked about in the same request (the page's one button for every finding).
              + (place.length ? ` ${placeAsk(place)}` : '')
              + unchangedAsk(String(body.diagram ?? '')) + parts.map((p) => unchangedAsk(p.diagram)).join('')
              + askWithCommits(commits);
            try { for (const d of [String(body.diagram ?? ''), ...parts.map((p) => p.diagram)]) noteAsked(root, d); } catch { /* the request goes either way */ }
            const agent = existsSync(join(root, '.kiro', 'agents', 'doppel.json')) ? ' --agent doppel' : '';
            // Through a Kiro CLI, never Kiro's chat, as a map is (`cli`, extension/extension.js): the reviewer watches it work.
            const plan = { ids: [], request, command: `kiro-cli chat${agent} "${request}"`, cliPid: Number(body.cli) || undefined, cli: true };
            try {
              const r = await deliver(plan);
              return sendJson(res, 200, { ok: !!r.where, ...plan, ...r });
            } catch (err) {
              return sendJson(res, 200, { ok: false, ...plan, hint: `Could not reach Kiro: ${String(err?.message ?? err)}` });
            }
          }
          // A Ghost mode draft, saved as it is drawn.
          if (req.url === '/api/draft/save' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const path = String(body.path ?? '');
            const text = String(body.text ?? '');
            if (!DRAFT_FILE.test(path)) return sendJson(res, 400, { ok: false, error: 'a draft is drafts/<name>.md' });
            if (!/```mermaid/.test(text)) return sendJson(res, 400, { ok: false, error: 'nothing to save' });
            writeDraft(path, text);
            watchDrafts();
            return sendJson(res, 200, { ok: true, path });
          }
          // Renaming a draft renames its file. Refused when the name is taken, by another draft or by
          // an approved diagram, since approving would then overwrite that one.
          if (req.url === '/api/draft/rename' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const from = String(body.from ?? ''), to = String(body.to ?? ''), text = String(body.text ?? '');
            if (!DRAFT_FILE.test(from) || !DRAFT_FILE.test(to)) return sendJson(res, 400, { ok: false, error: 'a draft is drafts/<name>.md' });
            if (!/```mermaid/.test(text)) return sendJson(res, 400, { ok: false, error: 'nothing to save' });
            if (from !== to && existsSync(join(root, to))) return sendJson(res, 200, { ok: false, error: `${to} already exists` });
            const target = to.replace(/^drafts\//, '');
            if (existsSync(join(archDir, target))) return sendJson(res, 200, { ok: false, error: `architecture/${target} already exists` });
            writeDraft(to, text);
            if (from !== to) { try { unlinkSync(join(root, from)); } catch { /* already gone */ } draftWrites.delete(from); }
            watchDrafts();
            return sendJson(res, 200, { ok: true, path: to });
          }
          // Approved: the diagram now lives in architecture/, and the draft would only be a stale copy.
          if (req.url === '/api/draft/delete' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const path = String(body.path ?? '');
            if (!DRAFT_FILE.test(path)) return sendJson(res, 400, { ok: false, error: 'a draft is drafts/<name>.md' });
            try { unlinkSync(join(root, path)); } catch { /* already gone */ }
            draftWrites.delete(path);
            return sendJson(res, 200, { ok: true });
          }
          // Whether the code of a block only declares modules (core/inner.ts, declaresOnly): then there
          // is nothing to draw inside it and Kiro is not asked. Read from the files, never trusted from the page.
          if (req.url === '/api/declares-only' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const code = (Array.isArray(body.code) ? body.code : []).map((c) => String(c)).slice(0, 50);
            const paths = filesOf({ code }, listFiles(root).map((f) => f.path)).slice(0, 200);
            const files = [];
            for (const p of paths) {
              try {
                const abs = join(root, ...p.split('/'));
                if (statSync(abs).size > 200_000) continue;
                files.push({ path: p, text: readFileSync(abs, 'utf8') });
              } catch { /* unreadable: not counted as declaring */ }
            }
            return sendJson(res, 200, { ok: true, only: files.length > 0 && files.length === paths.filter((p) => modulesOf([p]).length).length && declaresOnly(files) });
          }
          // The architecture started over (bin/clean-architecture.mjs, from the command palette): an open page
          // is told first, so it drops its unsaved edits rather than saving them back into drafts/.
          if (req.url === '/api/clean' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            if (body.confirm !== true) return sendJson(res, 400, { ok: false, error: 'cleaning needs confirm: true' });
            const done = cleanArchitecture(root);
            draftWrites.clear();
            const payload = `data: ${JSON.stringify({ type: 'cleaned' })}\n\n`;
            for (const c of clients) { try { c.write(payload); } catch { clients.delete(c); } }
            return sendJson(res, 200, { ok: true, ...done });
          }
          // An approved diagram removed from the project: its file under architecture/, its working
          // copy under drafts/ and its saved arrangement. The page then takes the link out of the
          // block that opened into it. Only a diagram, never the proposals file or anything else.
          if (req.url === '/api/diagram/delete' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const target = normaliseTarget(String(body.path ?? ''));
            if (!target) return sendJson(res, 400, { ok: false, error: 'a diagram is architecture/<name>.md' });
            const abs = join(archDir, ...target.split('/'));
            const draftAbs = join(root, 'drafts', ...target.split('/'));
            const had = { file: existsSync(abs), draft: existsSync(draftAbs) };
            // A look only, for the page to say what deleting would remove.
            if (body.dry) return sendJson(res, 200, { ok: true, ...had });
            // A diagram not approved yet is a draft, or only a proposal in proposals.md (`allowMissing`,
            // which the page clears itself): neither is "does not exist" to the person who sees it listed.
            if (!had.file && !had.draft && !body.allowMissing) return sendJson(res, 200, { ok: false, error: `there is no file or draft of architecture/${target} to delete` });
            if (had.file) unlinkSync(abs);
            if (had.draft) unlinkSync(draftAbs);
            const layoutAbs = join(layoutDir, ...(layoutPathFor(`architecture/${target}`) ?? '').split('/'));
            try { if (layoutAbs !== layoutDir) unlinkSync(layoutAbs); } catch { /* none kept */ }
            try { const autoAbs = join(layoutAutoDir, ...(layoutPathFor(`architecture/${target}`) ?? '').split('/')); if (autoAbs !== layoutAutoDir) unlinkSync(autoAbs); } catch { /* none kept */ }
            draftWrites.delete(`drafts/${target}`);
            return sendJson(res, 200, { ok: true, path: `architecture/${target}`, removed: had });
          }
          // The project's pack (core/packs.ts): what the palette and the hints call each kind. Saved
          // once chosen; until then, guessed from the files in the repository.
          if (req.url === '/api/pack' && req.method === 'GET') {
            try {
              const saved = JSON.parse(readFileSync(join(root, '.doppel', 'pack.json'), 'utf8'));
              if (isPackId(saved?.pack)) return sendJson(res, 200, { ok: true, pack: saved.pack, saved: true });
            } catch { /* nothing chosen yet */ }
            const guess = detectPack(listFiles(root).map((f) => f.path));
            return sendJson(res, 200, { ok: true, ...guess, saved: false });
          }
          if (req.url === '/api/pack' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            if (!isPackId(body.pack)) return sendJson(res, 400, { ok: false, error: 'not a pack' });
            mkdirSync(join(root, '.doppel'), { recursive: true });
            writeFileSync(join(root, '.doppel', 'pack.json'), `${JSON.stringify({ pack: body.pack }, null, 2)}\n`, 'utf8');
            return sendJson(res, 200, { ok: true, path: '.doppel/pack.json' });
          }
          // Ghost mode asks Kiro (src/ui/ghost.ts) about a new diagram being drawn. The draft on screen
          // is saved first and Kiro edits that file itself, so it starts from what is on screen and its
          // answer comes back through the drafts watcher. The request names only what the ask is about
          // and caps what Kiro may add: a small answer is a cheap one.
          if (req.url === '/api/ghost-ask' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const path = String(body.path ?? '');
            if (!DRAFT_FILE.test(path)) return sendJson(res, 400, { ok: false, hint: 'Ghost mode asks Kiro about a draft in drafts/.' });
            const ask = body.ask ?? {};
            // A block's behaviour views are written under architecture/, beside where its inner
            // diagram would be: there is no draft to send for them.
            const draft = String(body.draft ?? '');
            if (!ask.views && !/```mermaid/.test(draft)) return sendJson(res, 400, { ok: false, hint: 'There is no diagram to send.' });
            const { request, scope, hint } = ghostRequest({ path, ask, pack: body.pack });
            if (!request) return sendJson(res, 400, { ok: false, hint });
            if (!ask.views) {
              writeDraft(path, draft);
              watchDrafts();
            }
            const agent = existsSync(join(root, '.kiro', 'agents', 'doppel.json')) ? ' --agent doppel' : '';
            // Quiet: Kiro's answer comes back as ghosts on the canvas, so its window stays where it is.
            const plan = { ids: [], request, command: `kiro-cli chat${agent} "${request}"`, cliPid: Number(body.cli) || undefined, quiet: true };
            try {
              const r = await deliver(plan);
              return sendJson(res, 200, { ok: !!r.where, saved: true, scope, ...plan, ...r });
            } catch (err) {
              return sendJson(res, 200, { ok: false, saved: true, scope, ...plan, hint: `Could not reach Kiro: ${String(err?.message ?? err)}` });
            }
          }
          if (req.url === '/api/kiro-clis' && req.method === 'GET') {
            const found = await projectClis();
            return sendJson(res, 200, { ok: true, bridge: !!clis, canStart: !!clis, startCommand: startCommand(),
              clis: found.map((c) => ({ pid: c.pid, label: c.label, startedBy: c.startedBy })) });
          }
          // Starts a Kiro CLI for this project, in a window of its own the person can see and type in:
          // the same CLI they would start by hand, in the project folder so the bridge finds it. Only
          // ever this one command, never one from the page. Windows only, like the bridge itself.
          // A block of an approved diagram now opens into what Kiro drew inside it: written into that diagram
          // as it is, no draft and nothing to approve again. The link is how to get in, not a change to the
          // block (core/changes.ts, opened); what was drawn inside is reviewed as itself.
          if (req.url === '/api/detail-link' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const target = normaliseTarget(String(body.target ?? ''));
            const id = String(body.id ?? ''), detail = String(body.detail ?? '');
            if (!target || !id || !detail || detail.split('/').includes('..')) return sendJson(res, 400, { ok: false, error: 'target, id and detail' });
            const abs = join(root, 'architecture', ...target.split('/'));
            if (!existsSync(abs)) return sendJson(res, 200, { ok: false, error: 'not approved yet' });
            const m = parseArch(readFileSync(abs, 'utf8'));
            if (!m.elements.some((e) => e.id === id)) return sendJson(res, 200, { ok: false, error: 'no such block' });
            writeFileSync(abs, print(setDetail(m, id, detail)), 'utf8');
            return sendJson(res, 200, { ok: true });
          }
          // Whether a Kiro CLI Doppelgeist starts lets Kiro read, write and run commands without asking.
          if (req.url === '/api/cli-trust' && req.method === 'GET') return sendJson(res, 200, { ok: true, on: cliTrust(root), tools: TRUST_TOOLS });
          if (req.url === '/api/cli-trust' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            setCliTrust(root, body.on !== false);
            return sendJson(res, 200, { ok: true, on: cliTrust(root) });
          }
          if (req.url === '/api/kiro-clis/start' && req.method === 'POST') {
            if (!clis) return sendJson(res, 200, { ok: false, hint: `Start it in a terminal in the project folder: ${startCommand()}` });
            const status = await kiroStatus();
            if (!status.installed) return sendJson(res, 200, { ok: false, hint: `The Kiro CLI is not installed (${status.reason}).` });
            if (!status.loggedIn) return sendJson(res, 200, { ok: false, hint: 'The Kiro CLI is not signed in: run kiro-cli login in a terminal first.' });
            // Kiro works without asking (the page's "Kiro works without asking", on unless turned off).
            const args = ['chat', ...(existsSync(join(root, '.kiro', 'agents', 'doppel.json')) ? ['--agent', 'doppel'] : []), ...(cliTrust(root) ? [TRUST_TOOLS] : [])];
            try {
              // `start` opens a new console window; its first quoted argument is the window title.
              spawn('cmd.exe', ['/c', 'start', `Kiro CLI - ${basename(root)}`, '/D', root, KIRO_EXE, ...args],
                { cwd: root, detached: true, stdio: 'ignore', windowsHide: false }).unref();
            } catch (err) {
              return sendJson(res, 200, { ok: false, hint: `Could not start the Kiro CLI: ${String(err?.message ?? err)}` });
            }
            clisSeen = { at: 0, list: Promise.resolve([]) }; // look afresh next time: the new one should be there
            return sendJson(res, 200, { ok: true, command: startCommand() });
          }
          // "Which window is that?": brings that CLI's window to the front, typing nothing.
          if (req.url === '/api/kiro-clis/show' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            return sendJson(res, 200, { ok: !!clis && clis.show(Number(body.pid)) });
          }
          if (req.url === '/api/kiro-status' && req.method === 'GET') {
            sendJson(res, 200, { ok: true, ...(await kiroStatus()) });
            return;
          }
          if (req.url === '/api/generate' && req.method === 'POST') {
            // Generation runs where the person can watch it: the request goes to a Kiro CLI in a
            // terminal they can see, and they approve each write there. Run hidden in the
            // background, a minute of nothing ended in a summary nobody could check.
            // { ids, send: false } answers with the request and the command, for the preview;
            // { ids, send: true } hands it to the host (the IDE extension) to type into its terminal.
            const body = JSON.parse((await readBody(req)) || '{}');
            const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map((x) => String(x)).filter((x) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x)))];
            if (!ids.length) { sendJson(res, 200, { ok: false, hint: 'Nothing to generate: every approved block already has code that matches it.' }); return; }
            const plan = { ...generationPlan(ids), cliPid: Number(body.cli) || undefined };
            const canSend = !!onGenerate || !!toRunningCli;
            if (!body.send) { sendJson(res, 200, { ok: true, ...plan, viaTerminal: canSend }); return; }
            try {
              const r = await deliver(plan);
              // Kept until the code it writes is committed: then that commit is its version's code.
              if (r.where) noteBuild(root, ids);
              sendJson(res, 200, { ok: !!r.where, ...plan, viaTerminal: canSend, ...r });
            } catch (err) {
              sendJson(res, 200, { ok: false, ...plan, viaTerminal: canSend, hint: `Could not reach Kiro: ${String(err?.message ?? err)}` });
            }
            return;
          }
          // A project file opened in the editor, brought to the front (the extension's hook), from the
          // review's Code section. A path is the project's own, never anything outside it.
          if (req.url === '/api/open-file' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const rel = String(body.path ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
            const abs = resolve(root, rel);
            if (!rel || rel.split('/').includes('..') || !abs.startsWith(resolve(root)) || !existsSync(abs)) {
              return sendJson(res, 200, { ok: false, hint: `${rel || 'that file'} is not in this project` });
            }
            const line = Number.isInteger(body.line) && body.line > 0 ? body.line : undefined;
            if (!onOpenFile) return sendJson(res, 200, { ok: false, hint: `Open it in your editor: ${rel}${line ? `:${line}` : ''}`, path: rel });
            try {
              await onOpenFile(abs, { folder: statSync(abs).isDirectory(), ...(line ? { line } : {}) });
              return sendJson(res, 200, { ok: true, path: rel, ...(line ? { line } : {}) });
            } catch (err) {
              return sendJson(res, 200, { ok: false, hint: `Could not open ${rel}: ${String(err?.message ?? err)}`, path: rel });
            }
          }
          // A diagram's message or step, opened where its code is: `symbol` defined in the block's
          // own files (`patterns`) first, then anywhere in the project (core/codemap.ts, findDefinition).
          if (req.url === '/api/open-symbol' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const symbol = String(body.symbol ?? '');
            const patterns = (Array.isArray(body.patterns) ? body.patterns : []).map(String).slice(0, 40);
            const files = listFiles(root).map((f) => f.path).filter((f) => CODE_FILE.test(f))
              .map((path) => { try { return { path, text: readFileSync(join(root, path), 'utf8') }; } catch { return null; } })
              .filter(Boolean);
            // A step in words ("IMU calibrated?") is found by its words; a name, where it is defined.
            // A state the code names the other way round (DefaultSession, UDS_SESSION_DEFAULT) is
            // found by its words when its name is not.
            // A line the view itself names (`%% at:`) is found by its text first; the guesses are for views without one.
            const hit = (body.at ? findAnchor(String(body.at), files, patterns) : null)
              ?? (body.phrase ? findPhrase(String(body.phrase), files, patterns)
              : findDefinition(symbol, files, patterns, !!body.part) ?? (body.part ? findPhrase(symbol, files, patterns) : null));
            if (!hit) return sendJson(res, 200, { ok: false, hint: `${body.phrase ? 'That step' : symbol || 'That'} is not found in the code` });
            if (!onOpenFile) return sendJson(res, 200, { ok: false, hint: `It is at ${hit.path}:${hit.line}`, ...hit });
            try {
              await onOpenFile(join(root, hit.path), { folder: false, line: hit.line });
              return sendJson(res, 200, { ok: true, ...hit });
            } catch (err) {
              return sendJson(res, 200, { ok: false, hint: `Could not open ${hit.path}: ${String(err?.message ?? err)}`, ...hit });
            }
          }
          // The editor asks the review to show where a file sits in the design ("Show in
          // architecture"): said to an open page at once, and kept a minute for one about to open.
          if (req.url === '/api/reveal' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const rel = String(body.path ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
            if (!rel || rel.split('/').includes('..')) return sendJson(res, 400, { ok: false, error: 'which file?' });
            pendingReveal = { path: rel, at: Date.now() };
            const payload = `data: ${JSON.stringify({ type: 'reveal', path: rel })}\n\n`;
            for (const c of clients) { try { c.write(payload); } catch { clients.delete(c); } }
            return sendJson(res, 200, { ok: true, pages: clients.size });
          }
          if (req.url === '/api/reveal' && req.method === 'GET') {
            const p = pendingReveal && Date.now() - pendingReveal.at < 60_000 ? pendingReveal : null;
            pendingReveal = null;
            return sendJson(res, 200, { ok: true, reveal: p });
          }
          // Which block a file belongs to, for the editor's status bar: the narrowest pattern of any
          // diagram, approved, drafted or proposed, and of two as narrow, the deeper diagram's.
          if (req.url?.startsWith('/api/owner') && req.method === 'GET') {
            const rel = decodeURIComponent(new URL(req.url, 'http://x').searchParams.get('path') ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
            if (!rel) return sendJson(res, 400, { ok: false, error: 'which file?' });
            const diagrams = [
              ...readArchitectureFiles(archDir).filter((d) => !/\.(seq|state|activity)\.md$/i.test(d.name) && d.name !== 'platform.md').map((d) => ({ name: d.name.replace(/\.md$/i, ''), text: d.text })),
              ...loadDrafts().map((d) => ({ name: d.name.replace(/^drafts\//, '').replace(/\.md$/i, ''), text: d.text })),
              ...(() => { const p = loadProposals(); return p ? splitProposals(p.text).filter((x) => !isPlatformText(x.text)).map((x) => ({ name: normaliseTarget(defaultTarget(x.title)).replace(/\.md$/i, ''), text: x.text })) : []; })(),
            ];
            let best = null;
            for (const d of diagrams) {
              let m;
              try { m = parseArch(d.text); } catch { continue; }
              const depth = d.name.split('/').length;
              for (const e of m.elements) for (const p of e.code ?? []) {
                if (!patternTest(p).test(rel)) continue;
                if (!best || p.length > best.len || (p.length === best.len && depth > best.depth)) best = { len: p.length, depth, id: e.id, name: e.name, diagram: d.name };
              }
            }
            return sendJson(res, 200, { ok: true, owner: best && { id: best.id, name: best.name, diagram: best.diagram } });
          }
          // A project with code and no architecture yet: Kiro maps it as it is, platform and the top
          // level, each block with its code (the steering's "map it as it is"), for review.
          if (req.url === '/api/map-project' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const request = 'Map the architecture of this project as it is today, so the team can review it in Doppelgeist. '
              + 'Follow .kiro/steering/architecture.md, "A project that already has code": propose the platform and the top level of the architecture, '
              + 'the platform with what the system runs on, what it stores and the outside systems and devices it talks to (through its clients, drivers or hardware traits), not only what it is built with: '
              + 'a device only simulated in the repository drawn inside the host that runs the simulator and marked "simulated by", each link labelled short with what flows and its protocol; '
              + 'each block with its responsibility, the requirements found in the README or docs, and its Code files, so that every code file is in a block. '
              + 'Use as few blocks as tell how the system works: 8 or fewer is best, 10 at most. Prefer fewer, larger blocks, one per part of the system by what it is for, '
              + 'with all its modules in its Code column, over one block per module: the reviewer opens a block to see inside it. '
              + 'Draw only the component diagrams: write no behaviour view (state, flow or sequence) now; the reviewer asks for those block by block. '
              + 'A link goes from the caller to what it calls; where the caller uses what comes back, add a link the other way labelled with what is returned. '
              + 'Do not change any code. Write the draft in small steps, then publish it with publish_proposal.';
            const agent = existsSync(join(root, '.kiro', 'agents', 'doppel.json')) ? ' --agent doppel' : '';
            const plan = { ids: [], request, command: `kiro-cli chat${agent} "${request}"`, cliPid: Number(body.cli) || undefined, cli: true };
            try {
              const r = await deliver(plan);
              return sendJson(res, 200, { ok: !!r.where, ...plan, ...r });
            } catch (err) {
              return sendJson(res, 200, { ok: false, ...plan, hint: `Could not reach Kiro: ${String(err?.message ?? err)}` });
            }
          }
          // The spec design Kiro did not send for review: whether there is one, and the reviewer's
          // answer to it, asking Kiro for its architecture or letting it be.
          if (req.url === '/api/spec-offer' && req.method === 'GET') return sendJson(res, 200, { ok: true, offer: specOffer });
          if ((req.url === '/api/spec-offer/ask' || req.url === '/api/spec-offer/dismiss') && req.method === 'POST') {
            const offer = specOffer;
            specOffer = null;
            sayOffer();
            if (!offer || req.url.endsWith('/dismiss')) return sendJson(res, 200, { ok: true });
            try { return sendJson(res, 200, { ok: true, ...(await deliver({ ids: [], request: offer.request })) }); }
            catch (err) { return sendJson(res, 500, { ok: false, error: String(err && err.message ? err.message : err) }); }
          }
          if (req.url === '/api/ask-kiro' && req.method === 'POST') {
            // The reviewer's own words about the platform, handed to Kiro in the visible
            // terminal like a generation request. Kiro answers by changing the platform in
            // proposals.md, which comes back to the Platform tab as a change to approve.
            const body = JSON.parse((await readBody(req)) || '{}');
            const words = String(body.request ?? '').replace(/["`$\r\n]+/g, ' ').trim().slice(0, 600);
            if (!words) { sendJson(res, 200, { ok: false, hint: 'Write what you want changed first.' }); return; }
            const about = body.box ? ` (about ${String(body.box).replace(/["`$\r\n]+/g, ' ').slice(0, 80)})` : '';
            const request = `Update the platform${about}: ${words}. Follow .kiro/steering/architecture.md: start your draft from proposals.md, `
              + 'change only the platform boxes this affects, give a reason for each, keep every choice whose Source is yours, then publish it with publish_proposal.';
            const agent = existsSync(join(root, '.kiro', 'agents', 'doppel.json')) ? ' --agent doppel' : '';
            const plan = { ids: [], request, command: `kiro-cli chat${agent} "${request}"`, cliPid: Number(body.cli) || undefined };
            try {
              const r = await deliver(plan);
              sendJson(res, 200, { ok: !!r.where, ...plan, ...r });
            } catch (err) {
              sendJson(res, 200, { ok: false, ...plan, hint: `Could not reach Kiro: ${String(err?.message ?? err)}` });
            }
            return;
          }
          if (req.url === '/api/run' && req.method === 'POST') {
            const body = JSON.parse((await readBody(req)) || '{}');
            const task = String(body.task ?? '').trim();
            if (!task) { sendJson(res, 400, { ok: false, error: 'task is required' }); return; }
            const result = await runTask(task, String(body.model ?? ''));
            sendJson(res, 200, { ok: true, ...result });
            return;
          }
        } catch (err) {
          sendJson(res, 500, { ok: false, error: String(err?.message ?? err) });
          return;
        }
        next();
      });
    },
  };
}
