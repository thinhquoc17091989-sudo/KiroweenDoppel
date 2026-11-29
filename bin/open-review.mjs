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
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.DOPPEL_PORT || 5173);
const URL_ROOT = `http://localhost:${PORT}/`;

/** Is a Doppelgeist server already answering on this port? Checks /api/state specifically, so an
 *  unrelated app squatting the port is not mistaken for ours. */
async function doppelIsRunning() {
  try {
    const res = await fetch(`${URL_ROOT}api/state`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) return false;
    const data = await res.json();
    return data?.ok === true;
  } catch {
    return false; // nothing listening, or not ours
  }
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
