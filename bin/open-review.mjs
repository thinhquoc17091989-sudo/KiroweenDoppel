#!/usr/bin/env node
/**
 * "Make sure the reviewer can see this." Run by a Kiro hook the moment a proposal is
 * written, so nobody has to remember to start Doppelgeist first.
 *
 * It is deliberately almost always a no-op:
 *   - Doppelgeist already running  -> do nothing. The running server is already watching the
 *                                proposals file; it pushes to any open page, and opens one
 *                                itself if none is open. Starting a second server here
 *                                would just fight the first for the port.
 *   - Doppelgeist not running      -> start it detached and return immediately. It opens the
 *                                review page on startup, which shows the new proposal.
 *
 * Returning immediately matters: this runs from a hook, and a hook that blocks on a
 * long-running server would hang the agent's turn.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import http from 'node:http';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.DOPPEL_PORT || 5173);
const URL_ROOT = `http://localhost:${PORT}/`;

/** One server's /api/state, asked with node:http straight to the address (fetch goes through a proxy
 *  when NODE_USE_ENV_PROXY is set). Nothing listening is known at once; a server that is there is given
 *  10 seconds to answer: the review in Kiro, busy with the files Kiro had just written, answered 10
 *  seconds after a publish, the 1.5 seconds asked had run out, a second server started, and Edge opened
 *  it. Only a server that is there is waited for, and only that long. */
function stateAt(host, port) {
  return new Promise((done) => {
    const req = http.get({ host, port, path: '/api/state', timeout: 10_000, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200 || !String(res.headers['content-type'] ?? '').includes('application/json')) return done(null);
        try { done(JSON.parse(body)); } catch { done(null); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done(null));
  });
}

/** Is a Doppelgeist server already answering for this project? On the port or the ones after it the
 *  extension steps to when it is taken (bin/serve.mjs), IPv4 or IPv6. Checks /api/state specifically,
 *  so an unrelated app squatting the port is not mistaken for ours, nor another project's review. */
async function doppelIsRunning() {
  const project = basename(process.cwd());
  for (let port = PORT; port < PORT + 12; port += 1) {
    for (const host of ['127.0.0.1', '::1']) {
      const data = await stateAt(host, port);
      if (data?.ok === true && (!data.project || data.project === project)) return true;
    }
  }
  return false; // nothing listening, or not ours
}

if (await doppelIsRunning()) {
  console.log(`Doppelgeist already running at ${URL_ROOT} — it will surface the proposal itself.`);
} else if (!existsSync(resolve(PACKAGE_DIR, 'bin/doppel.mjs'))) {
  // The installed extension has no Vite, so bin/doppel.mjs is not there. Its built page is,
  // and that is all the plain server needs: someone working only in the Kiro CLI, with no
  // IDE open to notice the proposal, still gets the review.
  if (existsSync(resolve(PACKAGE_DIR, 'dist/index.html'))) {
    const child = spawn(process.execPath, [resolve(PACKAGE_DIR, 'bin/review-server.mjs'), process.cwd()], {
      cwd: process.cwd(),
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, DOPPEL_PORT: String(PORT) },
    });
    child.unref();
    console.log(`Started Doppelgeist at ${URL_ROOT} to review the proposal.`);
  } else {
    console.log('Doppelgeist is not running here. Open it from the IDE: Doppelgeist: Open architecture review.');
  }
} else {
  const child = spawn(process.execPath, [resolve(PACKAGE_DIR, 'bin/doppel.mjs'), '--port', String(PORT)], {
    cwd: process.cwd(),       // the project the hook fired in, not Doppelgeist's own folder
    detached: true,           // outlives this script, which must exit now
    stdio: 'ignore',
  });
  child.unref();
  console.log(`Started Doppelgeist at ${URL_ROOT} to review the proposal.`);
}
