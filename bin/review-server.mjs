#!/usr/bin/env node
/**
 * The review server on its own, for a hook to start when nothing else is running Doppelgeist.
 *
 * Someone who works only in the Kiro CLI may have no IDE open, so there is no extension to
 * notice a proposal. `bin/doppel.mjs` can serve the page but needs Vite, which the extension
 * does not ship; this uses `serve.mjs`, which needs nothing beyond Node and the built page, so
 * a hook running from the installed extension can still bring the review up.
 *
 * Usage: node bin/review-server.mjs [project-root]     (port from DOPPEL_PORT, default 5173)
 */
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDoppel } from './serve.mjs';

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(process.argv[2] ?? process.cwd());
const port = Number(process.env.DOPPEL_PORT || 5173);

const server = await startDoppel({ root, packageDir: PACKAGE_DIR, port, autoOpen: true });
console.log(`Doppelgeist is running: ${server.url} (for ${root})`);

const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
const args = process.platform === 'win32' ? ['/c', 'start', '', server.url] : [server.url];
try { spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).unref(); } catch { /* headless: fine */ }
