#!/usr/bin/env node
/**
 * What the Kiro CLI runs for Doppelgeist, from the hooks in a CLI agent file.
 *
 *   cli-hook.mjs prompt       before each prompt: the drift report, which the CLI hands to Kiro
 *   cli-hook.mjs after-tool   after each tool: a proposal or a spec design was written, so the
 *                             review is brought up, exactly as the IDE's file hooks do it
 *   cli-hook.mjs stop         Kiro's turn ended: if it left a draft unpublished, Doppelgeist says so
 *
 * Why an agent file and not `.kiro/hooks/`: Kiro's docs say the CLI reads `.kiro/hooks/*.json`,
 * but Kiro CLI 3.5.0 did not, on either engine, trusted or not — a probe hook never ran and the
 * agent started with an empty hook list. Hooks declared in an agent file fired every time, on
 * both engines. Two more things measured there decide the shape of this script:
 *
 *   - What a prompt hook prints reaches Kiro, so the drift report goes there.
 *   - What an after-tool hook prints does NOT reach Kiro. That hook can act, but cannot tell
 *     Kiro anything, so it only ever starts the review.
 *
 * The CLI hands a hook a JSON description of the event on stdin. The written file is in
 * `tool_input.path`: relative on one engine, absolute on the other, so both are handled.
 *
 * A hook must never fail a turn or hold it up: everything here exits 0, and the review is
 * started detached.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The project a session belongs to. The CLI may be started in a subfolder, and the drift check
 * and the review both need the folder that holds `.kiro` and `architecture/`.
 */
export function projectRootFrom(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.kiro', 'steering', 'architecture.md'))
      || (existsSync(join(dir, '.kiro')) && existsSync(join(dir, 'architecture')))) return dir;
    const up = dirname(dir);
    if (up === dir) return resolve(start);
    dir = up;
  }
}

/** Every file path a tool call names, whatever the tool calls the field. */
export function writtenPaths(event) {
  const out = [];
  const input = event && typeof event === 'object' ? event.tool_input : null;
  if (!input || typeof input !== 'object') return out;
  for (const key of ['path', 'file_path', 'filePath', 'target']) {
    if (typeof input[key] === 'string') out.push(input[key]);
  }
  if (Array.isArray(input.paths)) out.push(...input.paths.filter((p) => typeof p === 'string'));
  return out;
}

/** What a written file means to Doppelgeist, by its path relative to the project. */
export function classify(rel) {
  const p = rel.split('\\').join('/').replace(/^\.\//, '');
  if (/^(doppel\/)?proposals\.md$/i.test(p)) return 'proposal';
  if (/^\.kiro\/specs\/.+\/design\.md$/i.test(p)) return 'design';
  return null;
}

/** What `after-tool` should do for one event: `[{ kind, file }]`, files absolute. */
export function actionsFor(event, fallbackCwd = process.cwd()) {
  const cwd = typeof event?.cwd === 'string' ? event.cwd : fallbackCwd;
  const root = projectRootFrom(cwd);
  const seen = new Set();
  const actions = [];
  for (const p of writtenPaths(event)) {
    const abs = isAbsolute(p) ? resolve(p) : resolve(cwd, p);
    const kind = classify(relative(root, abs));
    if (!kind || seen.has(`${kind}:${abs}`)) continue;
    seen.add(`${kind}:${abs}`);
    actions.push({ kind, file: abs });
  }
  return { root, actions };
}

function runDetached(script, args, cwd) {
  try {
    spawn(process.execPath, [join(PACKAGE_DIR, script), ...args], {
      cwd, detached: true, stdio: 'ignore', windowsHide: true,
    }).unref();
  } catch { /* the review not opening is never worth failing Kiro's turn over */ }
}

/** stdin, or nothing if the CLI never closes it. */
function readStdin(ms = 1500) {
  return new Promise((done) => {
    let text = '';
    const finish = () => done(text);
    const timer = setTimeout(finish, ms);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { text += d; });
    process.stdin.on('end', () => { clearTimeout(timer); finish(); });
    process.stdin.on('error', () => { clearTimeout(timer); finish(); });
  });
}

async function main() {
  const mode = process.argv[2];
  let event = {};
  try { event = JSON.parse(await readStdin()); } catch { /* no event: act on the working folder */ }
  process.stdin.destroy();

  if (mode === 'prompt') {
    const root = projectRootFrom(typeof event.cwd === 'string' ? event.cwd : process.cwd());
    // Said back to Doppelgeist: a CLI here took a prompt, and which. After "Send to Kiro" this is how
    // the reviewer learns the request reached the CLI and not just some console.
    try {
      let said = [event.prompt, event.user_prompt, event.input?.prompt, event.message].find((x) => typeof x === 'string') ?? '';
      // A long request is typed as a line pointing at .doppel/request.md (extension/extension.js,
      // typedFor): the request is that file's text, for the page's receipt and the version's record.
      if (/\.doppel[\\/]request\.md\b/.test(said)) {
        try { said = readFileSync(join(root, '.doppel', 'request.md'), 'utf8').replace(/^# Doppelgeist's request\s*/, '').trim(); } catch { /* the line itself, then */ }
      }
      mkdirSync(join(root, '.doppel'), { recursive: true });
      writeFileSync(join(root, '.doppel', 'cli-ack.json'), `${JSON.stringify({ at: new Date().toISOString(), prompt: said.slice(0, 300) })}\n`);
      // And kept, so the next version of a diagram can say what it was asked for (dev/history.mjs).
      if (said.trim()) writeFileSync(join(root, '.doppel', 'last-request.json'), `${JSON.stringify({ at: new Date().toISOString(), text: said.trim().slice(0, 2000) })}\n`);
    } catch { /* never hold up the prompt */ }
    const r = spawnSync(process.execPath, [join(PACKAGE_DIR, 'mcp', 'check-drift.mjs'), '--brief', '--root', root], {
      encoding: 'utf8', timeout: 15_000, windowsHide: true,
    });
    if (r.stdout) process.stdout.write(r.stdout);
    return;
  }

  if (mode === 'stop') {
    // A file, not a request: the review server may be on any port, or not running yet, and it
    // watches .doppel/ anyway. Its time against the draft's says the turn ended after the last edit.
    const root = projectRootFrom(typeof event.cwd === 'string' ? event.cwd : process.cwd());
    // Said back to Doppelgeist whatever the turn did: the page waiting for Kiro's answer then knows Kiro
    // is done, rather than waiting out a timer. What Kiro said last goes along when the CLI gives it.
    try {
      const said = [event.assistant_response, event.response, event.last_assistant_message, event.message].find((x) => typeof x === 'string') ?? '';
      mkdirSync(join(root, '.doppel'), { recursive: true });
      writeFileSync(join(root, '.doppel', 'cli-stopped.json'), `${JSON.stringify({ at: new Date().toISOString(), reply: said.trim().slice(0, 400) })}
`);
    } catch { /* never hold up the end of the turn */ }
    if (existsSync(join(root, '.doppel', 'draft.md'))) {
      mkdirSync(join(root, '.doppel'), { recursive: true });
      writeFileSync(join(root, '.doppel', 'agent-stopped'), `${new Date().toISOString()}\n`);
    }
    // A spec design Kiro wrote this turn, now finished: Kiro is asked for its architecture
    // proposal, once per change of the design, and the review opens when it is published.
    try {
      const { askForProposal, designPending } = await import('./import-design.mjs');
      const design = designPending(root);
      if (design) askForProposal(root, design);
    } catch { /* never hold up the end of the turn */ }
    return;
  }

  if (mode === 'after-tool') {
    const { root, actions } = actionsFor(event);
    for (const a of actions) {
      if (a.kind === 'proposal') runDetached('bin/open-review.mjs', [], root);
      // A design is imported once, when the turn ends (stop above), not after every write of it.
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => { /* never fail the turn */ }).finally(() => setTimeout(() => process.exit(0), 50));
}
