/**
 * Doppelgeist as an IDE extension.
 *
 * The point of this is the install: Kiro is VS Code underneath and ships a Node runtime, so
 * everyone who can run Kiro can already run Doppelgeist — no Node install, no npm, no terminal.
 * That matters more than it sounds, because the person who most needs to look at an
 * architecture before any code exists is often not the person comfortable starting a server.
 *
 * The review server runs IN the extension host rather than as a spawned process. There is no
 * `node` to find on PATH, nothing to leave orphaned when the window closes, and the server is
 * the same `bin/serve.mjs` the CLI uses, so the extension cannot drift from the command line.
 *
 * CommonJS on purpose: that is what an extension host loads. Doppelgeist itself is ESM, reached
 * through dynamic `import()`, which works fine from CommonJS on any Node that runs VS Code.
 */
const vscode = require('vscode');
const path = require('path');
const { spawn } = require('child_process');
const { fitWindow, raiseWindow } = require('./window.js');
const { isKiroChat, chooseTarget } = require('./send.js');
const { isSetUp, refreshPaths, refreshUserAgents } = require('./setup.js');

/** One server per window. Starting it twice would fight over the port and confuse the page. */
let server = null;
/** Output > Doppelgeist. Where the extension says what it decided, because "it opened in the wrong
 *  place" is otherwise undiagnosable from outside the IDE. */
let log = null;
const say = (msg) => { if (log) log.appendLine(`${new Date().toLocaleTimeString()}  ${msg}`); };
let panel = null;
let status = null;

/**
 * The review in a window of its own.
 *
 * Any Chromium browser can open a URL as an "app": no tabs, no address bar, no bookmarks —
 * a plain window showing one page, so the review does not arrive as the fourteenth tab of a
 * browser already full of other work. It runs in the person's own profile rather than a
 * separate one, because a new profile triggers Edge's work-account sign-in dialog.
 *
 * This is the default because it is the only option with no caveat: a webview panel depends
 * on the IDE allowing a framed localhost page, and an ordinary browser tab puts a tool you
 * are working in among the tabs you are working on. Both remain available as settings.
 */
const BROWSERS = {
  win32: [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ],
  darwin: [
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ],
  linux: ['/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium'],
};

function findBrowser() {
  const fs = require('fs');
  for (const candidate of BROWSERS[process.platform] ?? []) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * The size the review window opens at: 'window' (the default), a window of exactly 1920 by 1080,
 * the size a screen recording wants, where it was last left; or 'fullscreen'. A setting from an
 * earlier version (maximized, normal, remember) is a window too. Putting back the size it was
 * last left at as well was tried, and on a real machine never came back exactly.
 */
const windowModeNow = (mode) => (mode === 'fullscreen' ? 'fullscreen' : 'window');

/** Where the review window was last left, kept in the extension's own storage. Set on activation. */
let windowPlaceFile = null;

/** True when a window was opened; false means fall back to whatever the OS does with a URL. */
function openAppWindow(url, mode) {
  const exe = findBrowser();
  if (!exe) { say('app window: no Edge or Chrome found at the usual install paths'); return false; }
  say(`app window: launching ${exe} (${mode})`);
  try {
    // No --user-data-dir. A new profile makes Edge sign it in to the Windows work account
    // and show a "now syncing your browsing data" dialog, and nothing short of a policy
    // stops that. The person's own profile is already past it.
    // No size flags either. Edge ignores them when it is already running, and passing one
    // alongside the resize below made the two fight: the window ended up minimized.
    spawn(exe, [`--app=${url}`], { detached: true, stdio: 'ignore' }).unref();
  } catch (err) {
    // A browser that will not start is not worth an error dialog, but it IS worth a line.
    say(`app window: failed to start (${err && err.message ? err.message : err})`);
    return false;
  }
  // Ask Windows for the size once the window appears.
  if (fitWindow(mode, say, windowPlaceFile)) say(`app window: will ${mode === 'fullscreen' ? 'go full screen' : 'open as a 1920×1080 window'} once it appears`);
  return true;
}

/** Where the project is. Doppelgeist reads and writes architecture/ relative to this. */
function workspaceRoot() {
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length ? folders[0].uri.fsPath : null;
}

async function ensureServer(context) {
  if (server) return server;

  const root = workspaceRoot();
  if (!root) {
    vscode.window.showWarningMessage('Doppelgeist needs an open folder: it reads and writes the architecture of a project.');
    return null;
  }

  const { startDoppel } = await import(
    require('url').pathToFileURL(path.join(context.extensionPath, 'doppel', 'bin', 'serve.mjs')).href
  );
  server = await startDoppel({
    root,
    packageDir: path.join(context.extensionPath, 'doppel'),
    port: vscode.workspace.getConfiguration('doppel').get('port', 5173),
    // When Kiro proposes something and nobody is looking, the review should come to the
    // person — and in the window they chose, at the size they chose, not as a plain browser
    // tab the server opened behind the extension's back.
    autoOpen: true,
    onNeedsPage: (url, file) => {
      say(`proposal: ${file} changed with no page open, opening the review`);
      openReviewAt(url);
    },
    // Open already, but likely behind the editor or the terminal Kiro is working in, where the
    // banner inside it goes unseen. Bring it forward.
    onProposal: (_url, file) => {
      if (!vscode.workspace.getConfiguration('doppel').get('bringToFront', true)) return;
      say(`proposal: ${file} changed with the review open, bringing it to the front`);
      bringReviewToFront();
    },
    onGenerate: (plan) => sendToKiro(plan, root),
    // Open ▸ in the review's Code section: the file in the editor, or a folder in the Explorer,
    // with Kiro brought in front of the review.
    onOpenFile: (abs, { folder, line }) => openInEditor(abs, folder, line),
    // Compare's Code tab: one file at two versions, in the editor's own side-by-side diff.
    onOpenDiff: (left, right, title) => openDiff(left, right, title),
  });
  say(`server: listening at ${server.url} for ${root}`);
  showStatus();
  showBlockOf(vscode.window.activeTextEditor);
  return server;
}

/**
 * The review, in an editor tab.
 *
 * A webview cannot load http:// as its own document, so the page is framed. That is the one
 * place this differs from the browser, and the panel says so with a way out: if an IDE build
 * blocks the frame, "Open in browser" is right there rather than being a dead end.
 */
function showPanel(url) {
  if (panel) {
    panel.reveal(vscode.ViewColumn.One);
    return;
  }
  panel = vscode.window.createWebviewPanel('doppel.review', 'Architecture review', vscode.ViewColumn.One, {
    enableScripts: true,
    retainContextWhenHidden: true,
  });
  panel.onDidDispose(() => { panel = null; });
  panel.webview.onDidReceiveMessage((msg) => {
    if (msg && msg.type === 'openExternal') vscode.env.openExternal(vscode.Uri.parse(url));
  });

  const origin = new URL(url).origin;
  panel.webview.html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; frame-src ${origin}; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>
  html, body { height: 100%; margin: 0; background: var(--vscode-editor-background); }
  iframe { width: 100%; height: 100%; border: 0; display: block; }
  .bail { position: fixed; right: 12px; bottom: 12px; font: 12px var(--vscode-font-family);
          background: var(--vscode-button-background); color: var(--vscode-button-foreground);
          border: 0; border-radius: 4px; padding: 6px 10px; cursor: pointer; opacity: .85; }
  .bail:hover { opacity: 1; }
</style>
</head>
<body>
  <iframe src="${url}" title="Doppelgeist architecture review"></iframe>
  <button class="bail" onclick="acquireVsCodeApi().postMessage({type:'openExternal'})">Open in browser</button>
</body>
</html>`;
}

/** Opens the review where the person asked for it. Shared by the command and by a proposal
 *  arriving, so the two can never disagree about where a review appears. */
function openReviewAt(url) {
  const cfg = vscode.workspace.getConfiguration('doppel');
  const where = cfg.get('openIn', 'app');
  say(`open: doppel.openIn = "${where}", server ${url}`);
  if (where === 'editor') {
    showPanel(url);
    return;
  }
  if (where === 'app') {
    if (openAppWindow(url, windowModeNow(cfg.get('windowMode', 'window')))) return;
    // No Edge or Chrome on this machine: a normal browser is better than nothing.
    say('open: app window did not start, falling back to the default browser');
  }
  vscode.env.openExternal(vscode.Uri.parse(url));
}

/**
 * Code generation, where the person can watch it.
 *
 * Run in the background, generation was a minute of nothing and then a summary nobody could
 * check. Instead the request goes to a Kiro CLI in a terminal of the IDE: the person sees each
 * step, approves each file write, and can steer it. One terminal is kept for this; if a CLI is
 * already running in it, the request is typed in as its next message, otherwise a CLI is
 * started with the request as its first one.
 */
const CLI_TERMINAL = 'Kiro CLI · Doppelgeist';
/** Doppelgeist's own files inside the extension, set when it activates. */
let packageDir = null;

/**
 * Calls to the review server go straight to it (bin/local-call.mjs), never through a proxy: fetch here
 * follows the machine's proxy settings, and a proxy with no exception for 127.0.0.1 cannot reach it.
 */
let localCallFn = null;
async function localCall() {
  if (!localCallFn) localCallFn = (await import(require('url').pathToFileURL(path.join(packageDir, 'bin', 'local-call.mjs')).href)).localCall;
  return localCallFn;
}
let cliTerminal = null;
let cliRunning = false;

function kiroCliCommand() {
  const fs = require('fs');
  // The installer puts it here on Windows; a path without spaces needs no quoting in any shell.
  const exe = path.join(process.env.LOCALAPPDATA || '', 'Kiro-Cli', 'kiro-cli.exe');
  return process.platform === 'win32' && fs.existsSync(exe) && !/\s/.test(exe) ? exe : 'kiro-cli';
}

/**
 * Terminals with a Kiro CLI chat running in them right now, the person's own as well as Doppelgeist's,
 * most recently started last. Known from the shell's own report of each command it runs, so a
 * terminal where `kiro-cli chat` has ended (back at a prompt) is not one.
 */
const cliTerminals = new Set();

/** The Kiro CLI the person already has open, if any: theirs or the one Doppelgeist started. */
function runningCli() {
  const open = [...cliTerminals].filter((t) => vscode.window.terminals.includes(t));
  if (open.length) return open[open.length - 1];
  return cliTerminal && cliRunning && vscode.window.terminals.includes(cliTerminal) ? cliTerminal : null;
}

/**
 * Where a request for Kiro goes: to the Kiro the person is already talking to, never a new one
 * on the side. A Kiro CLI running in one of Kiro's terminals gets it as its next message; else
 * Kiro's chat gets it in the current session; only when neither is there is a CLI started. The
 * `doppel.sendTo` setting can pin it to the chat or the CLI. Kiro's window is then brought in
 * front, since Doppelgeist's review window is usually covering it.
 *
 * Kiro's chat is reached through `kiroAgent.focusChatInput` with a prompt and `submit`, which is
 * how Kiro's own editor actions put text in the chat. It is not a published API, so it is looked
 * for first, and a Kiro without it gets the CLI instead.
 */
/**
 * What is typed into a Kiro CLI for a request. A long one (the drift update: blocks, commits, views,
 * parts, 2,000 characters and more) is written to .doppel/request.md and a line pointing at it is
 * typed instead: typed whole from here it timed out, while the map request, a few hundred
 * characters, always went in. Kiro reads the file (its agent may read the project) and does it.
 */
const TYPED_MAX = 500;
function typedFor(plan, root) {
  const text = String(plan.request);
  if (text.length <= TYPED_MAX) return text;
  try {
    const fs = require('fs');
    fs.mkdirSync(path.join(root, '.doppel'), { recursive: true });
    fs.writeFileSync(path.join(root, '.doppel', 'request.md'), `# Doppelgeist's request\n\n${text}\n`);
    return 'Doppelgeist\'s request is in .doppel/request.md: read that file and do what it asks.';
  } catch (err) {
    say(`send: could not write .doppel/request.md (${err && err.message ? err.message : err}); typing the request whole`);
    return text;
  }
}

async function sendToKiro(plan, root) {
  const sendTo = vscode.workspace.getConfiguration('doppel').get('sendTo', 'auto');
  // A request that belongs in a Kiro CLI (the drift update, the map: plan.cli) goes to one, started
  // if none is running, unless the person pinned requests to the chat.
  const prefer = sendTo === 'auto' && plan.cli ? 'cli' : sendTo;
  const what = plan.ids && plan.ids.length ? plan.ids.join(', ') : 'platform';
  // First the Kiro CLI the person is using in this project, in whatever window: a Command
  // Prompt of their own as much as a terminal here (bin/cli-bridge.mjs, Windows).
  if (prefer !== 'chat' && packageDir) {
    let took = null;
    let notReadyHint = null;
    try {
      const bridge = await import(require('url').pathToFileURL(path.join(packageDir, 'bin', 'cli-bridge.mjs')).href);
      notReadyHint = bridge.notReadyHint;
      // A quiet request (Ghost mode's) leaves the CLI's window where it is; Generate brings it forward.
      // One still starting, asking whether to trust the folder, at work on an earlier request or
      // waiting for a step of it to be approved is waited for, not typed into.
      took = await bridge.sendToRunningCli(root, typedFor(plan, root), plan.cliPid, !plan.quiet);
    } catch (err) {
      say(`send: could not reach a running Kiro CLI (${err && err.message ? err.message : err})`);
    }
    if (took && took.notReady) {
      // Not sent anywhere else either: another Kiro would be a second one on the side.
      const hint = notReadyHint(took.label, took.notReady);
      say(`send: ${hint}`);
      throw new Error(hint);
    }
    if (took && took.failed) {
      // A CLI was there and ready but took no keys: no second CLI opened beside it. The request on
      // the clipboard, to paste into the one the person is watching.
      try { await vscode.env.clipboard.writeText(String(plan.request)); } catch { /* said either way */ }
      say(`send: typing into ${took.label} failed (${took.failed})`);
      const hint = `${took.label} did not take the request (${took.failed}). It is copied: paste it there (Ctrl+V) and press Enter.`;
      throw new Error(hint);
    }
    if (took) {
      say(`send: typed the request into ${took.label} (${what})`);
      return took.label;
    }
    // None running, and the request belongs in one (the drift update, the map): the same window
    // the review's Start Kiro CLI opens, outside the IDE, then the request typed in once it is at its
    // prompt (the bridge waits through its start and its trust question). Before, a map went to the
    // window the reviewer had started and the drift update to a terminal inside Kiro.
    if (plan.cli && process.platform === 'win32') {
      const opened = await openCliWindow(root);
      if (opened) {
        const t = await opened.send(typedFor(plan, root), !plan.quiet);
        if (t && t.notReady) {
          const hint = opened.hint(t.label, t.notReady);
          say(`send: ${hint}`);
          throw new Error(hint);
        }
        if (t && !t.failed) {
          say(`send: started a Kiro CLI window and typed the request into it (${what})`);
          return t.label;
        }
        // The window opened but took nothing: a second CLI inside the IDE would leave two, the
        // request in the wrong one. The request is put on the clipboard to be pasted there instead.
        try { await vscode.env.clipboard.writeText(String(plan.request)); } catch { /* said either way */ }
        say(`send: the window's CLI ${t && t.failed ? `took no keys (${t.failed})` : 'was not found among the project\'s CLIs'}`);
        const hint = 'The Kiro CLI window opened, but Doppelgeist could not type into it. The request is copied: paste it there (Ctrl+V) and press Enter.';
        say(`send: ${hint}`);
        throw new Error(hint);
      }
    }
  }
  const cli = runningCli();
  const chatAvailable = (await vscode.commands.getCommands(true)).includes('kiroAgent.focusChatInput');
  const target = chooseTarget({ prefer, runningCli: !!cli, chatAvailable });
  if (target === 'cli') {
    if (!plan.quiet) cli.show(false);
    cli.sendText(String(plan.request).replace(/["`$\r\n]/g, ' '), true);
    if (!plan.quiet) raiseIde();
    say(`send: typed the request into the running Kiro CLI in "${cli.name}" (${what})`);
    return `the Kiro CLI already running in the "${cli.name}" terminal`;
  }
  if (target === 'chat') {
    try {
      await vscode.commands.executeCommand('kiroAgent.focusChatInput', { prompt: String(plan.request), submit: true, ensureSession: true });
      if (!plan.quiet) raiseIde();
      say(`send: sent the request to Kiro's chat (${what})`);
      return "Kiro's chat";
    } catch (err) {
      say(`send: Kiro's chat did not take it (${err && err.message ? err.message : err}); starting a Kiro CLI instead`);
    }
  }
  return startKiroCli(plan, root, what);
}

/**
 * A Kiro CLI in a console window of its own for the project, as the review's Start Kiro CLI opens
 * one (dev/api-plugin.mjs, /api/kiro-clis/start), with Doppelgeist's agent when the project has it.
 * Returns how to type into it once it shows up among the project's CLIs, or null when it was not started.
 */
async function openCliWindow(root) {
  try {
    const bridge = await import(require('url').pathToFileURL(path.join(packageDir, 'bin', 'cli-bridge.mjs')).href);
    const agent = require('fs').existsSync(path.join(root, '.kiro', 'agents', 'doppel.json')) ? ['--agent', 'doppel'] : [];
    // Kiro works without asking unless the person turned it off on the review page (bin/cli-bridge.mjs).
    const trust = bridge.cliTrust(root) ? [bridge.TRUST_TOOLS] : [];
    // `start` opens a new console window; its first quoted argument is the window title.
    spawn('cmd.exe', ['/c', 'start', `Kiro CLI - ${path.basename(root)}`, '/D', root, kiroCliCommand(), 'chat', ...agent, ...trust],
      { cwd: root, detached: true, stdio: 'ignore', windowsHide: false }).unref();
    say('send: opened a Kiro CLI window for the project');
    return {
      hint: bridge.notReadyHint,
      async send(text, raise) {
        // Found among the project's CLIs within half a minute, then held until it is at its prompt.
        for (let i = 0; i < 30 && !(await bridge.findClisAsync(root)).length; i++) await new Promise((r) => setTimeout(r, 1000));
        return bridge.sendToRunningCli(root, text, undefined, raise);
      },
    };
  } catch (err) {
    say(`send: could not open a Kiro CLI window (${err && err.message ? err.message : err})`);
    return null;
  }
}

/** A Kiro CLI in Doppelgeist's own terminal, started with the request as its first message. */
function startKiroCli(plan, root, what) {
  const alive = cliTerminal && vscode.window.terminals.includes(cliTerminal);
  if (!alive) cliTerminal = vscode.window.createTerminal({ name: CLI_TERMINAL, cwd: root });
  const command = String(plan.command).replace(/^kiro-cli\b/, kiroCliCommand());
  cliTerminal.show(!!plan.quiet); // quiet: shown without taking the focus
  cliTerminal.sendText(command, true);
  cliRunning = true;
  if (!plan.quiet) raiseIde();
  say(`send: started a Kiro CLI with the request (${what})`);
  return `a new Kiro CLI in the "${CLI_TERMINAL}" terminal in Kiro`;
}

/** A project file in the editor, or a folder shown in the Explorer, from the review. */
/**
 * A line Doppelgeist opened (a message's function or a state's case, from a right-click in the review),
 * marked in Doppelgeist's orange so it stands out from the editor's own selection and search
 * highlights. Put on whichever editor shows the file, again if that editor comes back into view,
 * and kept until the reviewer clicks or types in it, or for 15 seconds; the next one replaces it.
 */
let doppelLine = null;
let doppelMark = null; // { uri, range, until }
let doppelLineTimer = null;
const ORANGE = 'rgba(242, 107, 42, ';
function paintDoppelLine() {
  for (const e of vscode.window.visibleTextEditors) {
    const here = doppelMark && Date.now() < doppelMark.until && e.document.uri.toString() === doppelMark.uri;
    e.setDecorations(doppelLine, here ? [doppelMark.range] : []);
  }
}
function markFromDoppel(uri, range) {
  doppelLine ??= vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: `${ORANGE}0.22)`,
    borderColor: `${ORANGE}0.95)`,
    borderStyle: 'solid',
    borderWidth: '0 0 0 4px',
    overviewRulerColor: `${ORANGE}0.95)`,
    overviewRulerLane: vscode.OverviewRulerLane.Full,
    after: { contentText: '  \u25c2 from Doppelgeist', color: `${ORANGE}0.95)`, fontStyle: 'italic' },
  });
  doppelMark = { uri: uri.toString(), range, until: Date.now() + 15000 };
  paintDoppelLine();
  // The editor may still be settling (opening, or raised from behind the review): painted again.
  setTimeout(paintDoppelLine, 150);
  setTimeout(paintDoppelLine, 600);
  clearTimeout(doppelLineTimer);
  doppelLineTimer = setTimeout(() => { doppelMark = null; paintDoppelLine(); }, 15000);
}
/** The mark follows its editor in and out of view, and goes once the reviewer works in it. */
function watchDoppelLine(context) {
  context.subscriptions.push(
    vscode.window.onDidChangeVisibleTextEditors(() => { if (doppelMark) paintDoppelLine(); }),
    vscode.window.onDidChangeTextEditorSelection((ev) => {
      if (!doppelMark || ev.textEditor.document.uri.toString() !== doppelMark.uri) return;
      if (ev.kind === vscode.TextEditorSelectionChangeKind.Mouse || ev.kind === vscode.TextEditorSelectionChangeKind.Keyboard) { doppelMark = null; paintDoppelLine(); }
    }),
  );
}

async function openInEditor(abs, folder, line) {
  const uri = vscode.Uri.file(abs);
  if (folder) await vscode.commands.executeCommand('revealInExplorer', uri);
  else {
    // A line from a diagram (a message's function): the editor opens there, the line in view.
    const at = line ? new vscode.Range(line - 1, 0, line - 1, 0) : undefined;
    const editor = await vscode.window.showTextDocument(uri, { preview: false, ...(at ? { selection: at } : {}) });
    if (at && editor) {
      editor.revealRange(at, vscode.TextEditorRevealType.InCenter);
      markFromDoppel(uri, at);
    }
  }
  raiseIde();
  say(`open: ${path.relative(workspaceRoot() || '', abs)}${line ? `:${line}` : ''} ${folder ? 'in the Explorer' : 'in the editor'}`);
}

/** Two files side by side in the editor's diff view (Compare's Code tab), with Kiro brought in front of the review. */
async function openDiff(left, right, title) {
  await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(left), vscode.Uri.file(right), title, { preview: false });
  raiseIde();
  say(`diff: ${title}`);
}

/**
 * The other way: the review shows where a file sits in the design. Asked of an open page at once;
 * a review that is not open is opened, and picks the request up as it loads.
 */
async function showInArchitecture(context, uri) {
  const root = workspaceRoot();
  const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri;
  if (!root || !target) return;
  const rel = path.relative(root, target.fsPath).split(path.sep).join('/');
  if (!rel || rel.startsWith('..')) { vscode.window.showInformationMessage('Doppelgeist: that file is not in this project.'); return; }
  const s = await ensureServer(context);
  if (!s) return;
  let pages = 0;
  try {
    const res = await (await localCall())(new URL('api/reveal', s.url).href, { method: 'POST', body: { path: rel } });
    pages = (res.json && res.json.pages) || 0;
  } catch (err) { say(`reveal: ${err && err.message ? err.message : err}`); }
  if (pages) bringReviewToFront(); else openReviewAt(s.url);
  say(`reveal: ${rel} in the review`);
}

/**
 * The block the open file belongs to, in the status bar: a trace from code to design that is
 * always there, and a click away from showing it. Asked of a running server only.
 */
let blockStatus = null;
let blockTimer = null;
function showBlockOf(editor) {
  clearTimeout(blockTimer);
  blockTimer = setTimeout(async () => {
    const root = workspaceRoot();
    const doc = editor && editor.document;
    if (!blockStatus || !server || !root || !doc || doc.uri.scheme !== 'file') { if (blockStatus) blockStatus.hide(); return; }
    const rel = path.relative(root, doc.uri.fsPath).split(path.sep).join('/');
    if (!rel || rel.startsWith('..')) { blockStatus.hide(); return; }
    try {
      const res = await (await localCall())(new URL(`api/owner?path=${encodeURIComponent(rel)}`, server.url).href);
      const owner = res.json && res.json.owner;
      if (!owner) { blockStatus.hide(); return; }
      blockStatus.text = `$(symbol-class) Doppelgeist: ${owner.name}`;
      blockStatus.tooltip = `${rel} is in block ${owner.name} (${owner.diagram}). Click to show it in the architecture review.`;
      blockStatus.show();
    } catch { blockStatus.hide(); }
  }, 250);
}

/** Kiro's window in front of the review, so the person sees Kiro take the request. */
function raiseIde() {
  if (!vscode.workspace.getConfiguration('doppel').get('bringToFront', true)) return;
  raiseWindow(say, { suffix: ` - ${vscode.env.appName}`, contains: vscode.workspace.name || '', processes: ['Kiro', 'Code'] });
}

/** An open review, in front: wherever it was opened. A browser tab cannot be raised from here. */
function bringReviewToFront() {
  const where = vscode.workspace.getConfiguration('doppel').get('openIn', 'app');
  if (where === 'editor') {
    if (panel) panel.reveal(vscode.ViewColumn.One, false);
  } else if (where === 'app') {
    raiseWindow(say);
  } else {
    say('proposal: the review is a browser tab, which cannot be brought forward; its banner shows the proposal');
  }
}

/**
 * Doppelgeist's hooks in a Kiro CLI agent the person already uses.
 *
 * People who live in the CLI have agents of their own, with their own tools, permissions and
 * context, and would not swap one for the `doppel` agent. This adds Doppelgeist's two hooks to the
 * agent they pick and changes nothing else in it; picked again, it offers to take them out.
 */
async function addCliHooks(context) {
  const fs = require('fs');
  const os = require('os');
  const pkg = path.join(context.extensionPath, 'doppel');
  const { mergeDoppelHooks, hasDoppelHooks } = await import(require('url').pathToFileURL(path.join(pkg, 'bin', 'cli-agent.mjs')).href);

  const root = workspaceRoot();
  const folders = [
    ...(root ? [{ dir: path.join(root, '.kiro', 'agents'), where: 'this project' }] : []),
    { dir: path.join(os.homedir(), '.kiro', 'agents'), where: 'all your projects' },
  ];
  const items = [];
  for (const { dir, where } of folders) {
    let names = [];
    try { names = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.json')); } catch { /* none here */ }
    for (const name of names) {
      const file = path.join(dir, name);
      if (name.toLowerCase() === 'doppel.json' && dir.startsWith(root || '\0')) continue; // has them already
      items.push({
        label: name.replace(/\.json$/i, ''),
        description: `${where}${hasDoppelHooks(file) ? ' · has Doppelgeist’s hooks' : ''}`,
        detail: file,
        file,
      });
    }
  }
  items.push({ label: '$(folder-opened) Choose an agent file…', description: 'anywhere else', file: null });

  const pick = await vscode.window.showQuickPick(items, {
    title: 'Add Doppelgeist’s hooks to a Kiro CLI agent',
    placeHolder: 'The agent you start the Kiro CLI with. Only Doppelgeist’s two hooks are added; nothing else in it changes.',
  });
  if (!pick) return;
  let file = pick.file;
  if (!file) {
    const chosen = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Kiro agent': ['json'] }, openLabel: 'Add Doppelgeist’s hooks' });
    if (!chosen || !chosen.length) return;
    file = chosen[0].fsPath;
  }

  let remove = false;
  if (hasDoppelHooks(file)) {
    const what = await vscode.window.showInformationMessage(
      `${path.basename(file)} already has Doppelgeist’s hooks.`, 'Update them', 'Remove them');
    if (!what) return;
    remove = what === 'Remove them';
  }
  const result = mergeDoppelHooks(file, pkg, { remove });
  if (!result.ok) {
    say(`cli hooks: ${result.why}`);
    vscode.window.showWarningMessage(`Doppelgeist: ${result.why}.`);
    return;
  }
  say(`cli hooks: ${remove ? 'removed from' : 'added to'} ${file}${result.backup ? ` (original kept as ${path.basename(result.backup)})` : ''}`);
  vscode.window.showInformationMessage(remove
    ? `Doppelgeist: removed its hooks from ${path.basename(file)}.`
    : `Doppelgeist: added its hooks to ${path.basename(file)}. Start a new Kiro CLI session with that agent to use them.`);
}

/** The status bar says what clicking it will do: set up the project, or open the review. */
function showStatus() {
  if (!status) return;
  const root = workspaceRoot();
  const ready = !!root && isSetUp(root).ready;
  const stale = ready ? outdatedParts(root) : [];
  if (!ready) {
    status.text = '$(circuit-board) Doppelgeist: set up';
    status.tooltip = 'Not set up in this project yet: Kiro will not propose architecture before writing code. Click to set up.';
    status.command = 'doppel.init';
  } else if (stale.length) {
    status.text = '$(circuit-board) Doppelgeist: update';
    status.tooltip = `This project's Doppelgeist setup is older than the extension (${stale.join(', ')}). Click to update it.`;
    status.command = 'doppel.init';
  } else {
    status.text = '$(circuit-board) Doppelgeist';
    status.tooltip = 'Doppelgeist: open the architecture review';
    status.command = 'doppel.open';
  }
  status.show();
}

/** What an update would change here, or nothing. Read through the packed setup, so the extension
 *  and the files it writes can never disagree about what "current" means. */
let setupStatusFn = null;
let setupVersion = 0;
function outdatedParts(root) {
  try { return setupStatusFn ? setupStatusFn(root).outdated : []; } catch { return []; }
}

/**
 * Writes Kiro's steering, hooks and MCP server into the project.
 *
 * Installing an extension must not edit anyone's repository, so this only ever runs because
 * someone said yes. It never overwrites a file that exists, and says what it did in the
 * Doppelgeist output — `reportInit` prints to a console that an IDE has no window for.
 */
async function setUpProject(context) {
  const root = workspaceRoot();
  if (!root) {
    vscode.window.showWarningMessage('Doppelgeist needs an open folder to set up.');
    return;
  }
  const pkg = path.join(context.extensionPath, 'doppel');
  const { runInit } = await import(require('url').pathToFileURL(path.join(pkg, 'bin', 'init.mjs')).href);
  const result = runInit(root, pkg);
  for (const f of result.created) say(`setup: created ${f}`);
  for (const f of result.updated || []) say(`setup: updated ${f}`);
  for (const f of result.skipped) say(`setup: left alone ${f} (already there)`);
  for (const f of result.merged || []) say(`setup: merged into ${f}`);
  for (const f of result.failed || []) say(`setup: FAILED ${f}`);
  showStatus();
  ensureServer(context).catch((err) => say(`server failed to start: ${err && err.message ? err.message : err}`));
  const updated = (result.updated || []).length;
  const changedMcp = (result.merged || []).length;
  vscode.window.showInformationMessage(
    result.created.length
      ? `Doppelgeist: set up this project (${result.created.length} file(s)). Kiro will now propose architecture before it writes code.`
      : updated || changedMcp
        ? `Doppelgeist: brought this project up to date${updated ? '. The previous steering is kept as architecture.md.bak' : ''}. Start a new Kiro session to pick it up.`
        : 'Doppelgeist: this project was already set up and current. Nothing was changed.',
  );
}

/**
 * Doppelgeist: Clean the architecture (start over). Everything Doppelgeist keeps about this project's design
 * goes (bin/clean-architecture.mjs); the code, the setup in .kiro and the review's settings stay.
 * What goes is listed in the confirmation, and nothing happens without it. With the review server
 * running, the server cleans, so an open review drops what it holds instead of saving it back.
 */
async function cleanArchitectureCommand() {
  const root = workspaceRoot();
  if (!root) { vscode.window.showWarningMessage('Doppelgeist: open a project folder first.'); return; }
  const mod = await import(require('url').pathToFileURL(path.join(packageDir, 'bin', 'clean-architecture.mjs')).href);
  const what = mod.whatCleanRemoves(root);
  if (what.empty) { vscode.window.showInformationMessage('Doppelgeist: there is no architecture in this project to clean.'); return; }
  const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const lines = [
    what.diagrams ? `• ${n(what.diagrams, 'diagram', 'diagrams')} in architecture/` : '',
    what.views ? `• ${n(what.views, 'behaviour view', 'behaviour views')} (state, flow, sequence)` : '',
    what.drafts ? `• ${n(what.drafts, 'draft', 'drafts')} in drafts/` : '',
    what.proposals.length ? `• what ${what.proposals.join(' and ')} proposes (the file is kept, empty)` : '',
    what.layouts ? `• ${n(what.layouts, 'saved arrangement', 'saved arrangements')}` : '',
    what.versions ? '• the versions Doppelgeist kept of each diagram' : '',
    what.records.length ? '• the code baselines and trace taken when diagrams were approved' : '',
  ].filter(Boolean);
  // A Kiro CLI still at an earlier request writes its answer after the clean, into the clean folders
  // (found on the drone controller: a behaviour view written a minute after starting over).
  const midTask = [];
  try {
    const bridge = await import(require('url').pathToFileURL(path.join(packageDir, 'bin', 'cli-bridge.mjs')).href);
    const clis = await bridge.findClisAsync(root);
    for (const c of clis) {
      const st = bridge.cliState(await bridge.screenOf(c.pid));
      if (st.waiting === 'busy' || st.waiting === 'approval') midTask.push(`${c.label} ${bridge.notReadyText(st.waiting)}`);
    }
  } catch (err) { say(`clean: could not look at the Kiro CLIs (${err && err.message ? err.message : err})`); }
  const careful = midTask.length
    ? `\n\nCareful: ${midTask.join('; ')}. What it writes after the clean lands in the cleaned folders. Stop it first with Esc in its window.`
    : '';
  const pick = await vscode.window.showWarningMessage('Clean the architecture of this project and start over?', {
    modal: true,
    detail: `This removes:\n${lines.join('\n')}\n\nKept: your code, Doppelgeist's setup in .kiro, and how the review looks. Files you committed to git can be restored from it; files you did not cannot.${careful}`,
  }, 'Clean the architecture');
  if (pick !== 'Clean the architecture') return;
  let done = null;
  if (server) {
    try {
      const res = await (await localCall())(new URL('api/clean', server.url).href, { method: 'POST', body: { confirm: true } });
      const r = res.json;
      if (r && r.ok) done = r;
    } catch (err) { say(`clean: the review server did not answer (${err && err.message ? err.message : err}); cleaning directly`); }
  }
  done ??= mod.cleanArchitecture(root);
  say(`clean: removed ${done.removed.length} item(s)${done.reset.length ? `, emptied ${done.reset.join(', ')}` : ''}`);
  vscode.window.showInformationMessage('Doppelgeist: the architecture was cleaned. Open the review to map it again from the code, or draw a new diagram.', 'Open the review')
    .then((p) => { if (p) vscode.commands.executeCommand('doppel.open'); });
}

/** A project set up by an older version: say so once per version, and only ever act on a yes. */
async function offerUpdate(context) {
  const root = workspaceRoot();
  if (!root || !isSetUp(root).ready) return;
  const stale = outdatedParts(root);
  if (!stale.length) return;
  const mark = `doppel.declinedUpdate.${setupVersion}`;
  if (context.workspaceState.get(mark)) return;
  const pick = await vscode.window.showInformationMessage(
    `Doppelgeist's setup in this project is older than the extension (${stale.join(', ')}). Update it so Kiro follows the current rules? Your old steering is kept as a backup.`,
    'Update', 'Not now', "Don't ask again",
  );
  if (pick === 'Update') await setUpProject(context);
  else if (pick === "Don't ask again") await context.workspaceState.update(mark, true);
}

/** Once per project: ask, and remember the answer. Never writes without a yes. */
async function offerSetup(context) {
  const root = workspaceRoot();
  if (!root || isSetUp(root).ready) return;
  if (context.workspaceState.get('doppel.declinedSetup')) return;

  const pick = await vscode.window.showInformationMessage(
    "Doppelgeist isn't set up in this project. Without it Kiro won't propose an architecture before it writes code, and nothing watches for drift.",
    'Set up', 'Not now', "Don't ask again",
  );
  if (pick === 'Set up') await setUpProject(context);
  else if (pick === "Don't ask again") await context.workspaceState.update('doppel.declinedSetup', true);
}

function activate(context) {
  packageDir = path.join(context.extensionPath, 'doppel');
  windowPlaceFile = path.join(context.globalStorageUri.fsPath, 'window-place.json');
  log = vscode.window.createOutputChannel('Doppelgeist');
  context.subscriptions.push(log);
  watchDoppelLine(context);
  say(`activated, version ${context.extension.packageJSON.version}`);
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = 'doppel.open';
  context.subscriptions.push(status);
  blockStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  blockStatus.command = 'doppel.showInArchitecture';
  context.subscriptions.push(blockStatus);

  context.subscriptions.push(
    vscode.commands.registerCommand('doppel.open', async () => {
      const s = await ensureServer(context);
      if (s) openReviewAt(s.url);
    }),

    vscode.commands.registerCommand('doppel.openInBrowser', async () => {
      const s = await ensureServer(context);
      if (s) vscode.env.openExternal(vscode.Uri.parse(s.url));
    }),

    vscode.commands.registerCommand('doppel.init', () => setUpProject(context)),

    vscode.commands.registerCommand('doppel.cleanArchitecture', () => cleanArchitectureCommand().catch((err) => {
      say(`clean failed: ${err && err.message ? err.message : err}`);
      vscode.window.showErrorMessage('Doppelgeist: could not clean the architecture. See Output > Doppelgeist.');
    })),

    vscode.commands.registerCommand('doppel.showInArchitecture', (uri) => showInArchitecture(context, uri).catch((err) => {
      say(`reveal failed: ${err && err.message ? err.message : err}`);
    })),
    vscode.window.onDidChangeActiveTextEditor((ed) => showBlockOf(ed)),

    // Whether the generation terminal still has a CLI in it: the shell reports when the command
    // it ran ends, so the next request starts a new CLI rather than landing at a shell prompt.
    vscode.window.onDidCloseTerminal((t) => { cliTerminals.delete(t); if (t === cliTerminal) { cliTerminal = null; cliRunning = false; } }),
    // Which terminals have a Kiro CLI chat running, the person's own included: the shell says
    // when each command starts and ends (shell integration; a shell without it is not seen).
    ...(vscode.window.onDidStartTerminalShellExecution
      ? [vscode.window.onDidStartTerminalShellExecution((e) => {
          if (!isKiroChat(e.execution.commandLine.value)) return;
          cliTerminals.delete(e.terminal);
          cliTerminals.add(e.terminal);
        })]
      : []),
    ...(vscode.window.onDidEndTerminalShellExecution
      ? [vscode.window.onDidEndTerminalShellExecution((e) => {
          if (e.terminal === cliTerminal) cliRunning = false;
          if (isKiroChat(e.execution.commandLine.value)) cliTerminals.delete(e.terminal);
        })]
      : []),

    vscode.commands.registerCommand('doppel.addCliHooks', () => addCliHooks(context).catch((err) => {
      say(`cli hooks failed: ${err && err.message ? err.message : err}`);
      vscode.window.showWarningMessage('Doppelgeist: could not add its hooks to that agent. See Output > Doppelgeist.');
    })),

    vscode.commands.registerCommand('doppel.stop', async () => {
      if (!server) return;
      await server.close();
      server = null;
      if (panel) { panel.dispose(); panel = null; }
      showStatus();
      vscode.window.showInformationMessage('Doppelgeist: review server stopped.');
    }),
  );

  // A setup written by an older version points into that version's folder, which an upgrade
  // deletes. Repoint it, quietly: hooks that cannot launch fail without a word.
  const root = workspaceRoot();
  if (root) {
    const fixed = refreshPaths(root, path.join(context.extensionPath, 'doppel'));
    for (const f of fixed) say(`setup: repointed ${f} at this version of Doppelgeist`);
  }
  // The person's own CLI agents, wherever Doppelgeist's hooks were added to one.
  try {
    for (const f of refreshUserAgents(path.join(context.extensionPath, 'doppel'))) say(`setup: repointed ${f} at this version of Doppelgeist`);
  } catch (err) { say(`setup: could not check your CLI agents (${err && err.message ? err.message : err})`); }

  // The packed setup knows what "current" means; load it first so the first status is right.
  import(require('url').pathToFileURL(path.join(context.extensionPath, 'doppel', 'bin', 'init.mjs')).href)
    .then((mod) => { setupStatusFn = mod.setupStatus; setupVersion = mod.STEERING_VERSION; showStatus(); return offerUpdate(context); })
    .catch((err) => say(`could not read the setup version: ${err && err.message ? err.message : err}`));

  showStatus();
  // Started now rather than on first click: the server is also what notices Kiro writing a
  // proposal, and one that has not been started cannot bring the review up when it matters.
  if (root && isSetUp(root).ready) {
    ensureServer(context).catch((err) => say(`server failed to start: ${err && err.message ? err.message : err}`));
  }
  offerSetup(context).catch((err) => say(`setup offer failed: ${err && err.message ? err.message : err}`));
}

async function deactivate() {
  if (server) await server.close();
  server = null;
}

module.exports = { activate, deactivate };
