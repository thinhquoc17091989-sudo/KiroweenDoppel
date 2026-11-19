/**
 * Doppel as an IDE extension.
 *
 * The point of this is the install: Kiro is VS Code underneath and ships a Node runtime, so
 * everyone who can run Kiro can already run Doppel — no Node install, no npm, no terminal.
 * That matters more than it sounds, because the person who most needs to look at an
 * architecture before any code exists is often not the person comfortable starting a server.
 *
 * The review server runs IN the extension host rather than as a spawned process. There is no
 * `node` to find on PATH, nothing to leave orphaned when the window closes, and the server is
 * the same `bin/serve.mjs` the CLI uses, so the extension cannot drift from the command line.
 *
 * CommonJS on purpose: that is what an extension host loads. Doppel itself is ESM, reached
 * through dynamic `import()`, which works fine from CommonJS on any Node that runs VS Code.
 */
const vscode = require('vscode');
const path = require('path');
const { spawn } = require('child_process');
const { fitWindow, raiseWindow } = require('./window.js');
const { isSetUp, refreshPaths, refreshUserAgents } = require('./setup.js');

/** One server per window. Starting it twice would fight over the port and confuse the page. */
let server = null;
/** Output > Doppel. Where the extension says what it decided, because "it opened in the wrong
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
  if (fitWindow(mode, say)) say(`app window: will ${mode === 'fullscreen' ? 'go full screen' : 'maximize'} once it appears`);
  return true;
}

/** Where the project is. Doppel reads and writes architecture/ relative to this. */
function workspaceRoot() {
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length ? folders[0].uri.fsPath : null;
}

async function ensureServer(context) {
  if (server) return server;

  const root = workspaceRoot();
  if (!root) {
    vscode.window.showWarningMessage('Doppel needs an open folder: it reads and writes the architecture of a project.');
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
  });
  say(`server: listening at ${server.url} for ${root}`);
  showStatus();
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
  <iframe src="${url}" title="Doppel architecture review"></iframe>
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
    if (openAppWindow(url, cfg.get('windowMode', 'maximized'))) return;
    // No Edge or Chrome on this machine: a normal browser is better than nothing.
    say('open: app window did not start, falling back to the default browser');
  }
  vscode.env.openExternal(vscode.Uri.parse(url));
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
 * Doppel's hooks in a Kiro CLI agent the person already uses.
 *
 * People who live in the CLI have agents of their own, with their own tools, permissions and
 * context, and would not swap one for the `doppel` agent. This adds Doppel's two hooks to the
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
        description: `${where}${hasDoppelHooks(file) ? ' · has Doppel’s hooks' : ''}`,
        detail: file,
        file,
      });
    }
  }
  items.push({ label: '$(folder-opened) Choose an agent file…', description: 'anywhere else', file: null });

  const pick = await vscode.window.showQuickPick(items, {
    title: 'Add Doppel’s hooks to a Kiro CLI agent',
    placeHolder: 'The agent you start the Kiro CLI with. Only Doppel’s two hooks are added; nothing else in it changes.',
  });
  if (!pick) return;
  let file = pick.file;
  if (!file) {
    const chosen = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Kiro agent': ['json'] }, openLabel: 'Add Doppel’s hooks' });
    if (!chosen || !chosen.length) return;
    file = chosen[0].fsPath;
  }

  let remove = false;
  if (hasDoppelHooks(file)) {
    const what = await vscode.window.showInformationMessage(
      `${path.basename(file)} already has Doppel’s hooks.`, 'Update them', 'Remove them');
    if (!what) return;
    remove = what === 'Remove them';
  }
  const result = mergeDoppelHooks(file, pkg, { remove });
  if (!result.ok) {
    say(`cli hooks: ${result.why}`);
    vscode.window.showWarningMessage(`Doppel: ${result.why}.`);
    return;
  }
  say(`cli hooks: ${remove ? 'removed from' : 'added to'} ${file}${result.backup ? ` (original kept as ${path.basename(result.backup)})` : ''}`);
  vscode.window.showInformationMessage(remove
    ? `Doppel: removed its hooks from ${path.basename(file)}.`
    : `Doppel: added its hooks to ${path.basename(file)}. Start a new Kiro CLI session with that agent to use them.`);
}

/** The status bar says what clicking it will do: set up the project, or open the review. */
function showStatus() {
  if (!status) return;
  const root = workspaceRoot();
  const ready = !!root && isSetUp(root).ready;
  const stale = ready ? outdatedParts(root) : [];
  if (!ready) {
    status.text = '$(circuit-board) Doppel: set up';
    status.tooltip = 'Not set up in this project yet: Kiro will not propose architecture before writing code. Click to set up.';
    status.command = 'doppel.init';
  } else if (stale.length) {
    status.text = '$(circuit-board) Doppel: update';
    status.tooltip = `This project's Doppel setup is older than the extension (${stale.join(', ')}). Click to update it.`;
    status.command = 'doppel.init';
  } else {
    status.text = '$(circuit-board) Doppel';
    status.tooltip = 'Open the architecture review';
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
 * Doppel output — `reportInit` prints to a console that an IDE has no window for.
 */
async function setUpProject(context) {
  const root = workspaceRoot();
  if (!root) {
    vscode.window.showWarningMessage('Doppel needs an open folder to set up.');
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
      ? `Doppel: set up this project (${result.created.length} file(s)). Kiro will now propose architecture before it writes code.`
      : updated || changedMcp
        ? `Doppel: brought this project up to date${updated ? '. The previous steering is kept as architecture.md.bak' : ''}. Start a new Kiro session to pick it up.`
        : 'Doppel: this project was already set up and current. Nothing was changed.',
  );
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
    `Doppel's setup in this project is older than the extension (${stale.join(', ')}). Update it so Kiro follows the current rules? Your old steering is kept as a backup.`,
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
    "Doppel isn't set up in this project. Without it Kiro won't propose an architecture before it writes code, and nothing watches for drift.",
    'Set up', 'Not now', "Don't ask again",
  );
  if (pick === 'Set up') await setUpProject(context);
  else if (pick === "Don't ask again") await context.workspaceState.update('doppel.declinedSetup', true);
}

function activate(context) {
  log = vscode.window.createOutputChannel('Doppel');
  context.subscriptions.push(log);
  say(`activated, version ${context.extension.packageJSON.version}`);
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = 'doppel.open';
  context.subscriptions.push(status);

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

    vscode.commands.registerCommand('doppel.addCliHooks', () => addCliHooks(context).catch((err) => {
      say(`cli hooks failed: ${err && err.message ? err.message : err}`);
      vscode.window.showWarningMessage('Doppel: could not add its hooks to that agent. See Output > Doppel.');
    })),

    vscode.commands.registerCommand('doppel.stop', async () => {
      if (!server) return;
      await server.close();
      server = null;
      if (panel) { panel.dispose(); panel = null; }
      showStatus();
      vscode.window.showInformationMessage('Doppel: review server stopped.');
    }),
  );

  // A setup written by an older version points into that version's folder, which an upgrade
  // deletes. Repoint it, quietly: hooks that cannot launch fail without a word.
  const root = workspaceRoot();
  if (root) {
    const fixed = refreshPaths(root, path.join(context.extensionPath, 'doppel'));
    for (const f of fixed) say(`setup: repointed ${f} at this version of Doppel`);
  }
  // The person's own CLI agents, wherever Doppel's hooks were added to one.
  try {
    for (const f of refreshUserAgents(path.join(context.extensionPath, 'doppel'))) say(`setup: repointed ${f} at this version of Doppel`);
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
