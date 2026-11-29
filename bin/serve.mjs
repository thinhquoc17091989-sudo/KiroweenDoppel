/**
 * Doppelgeist without Vite.
 *
 * The review page has always been served by the Vite dev server, which transpiles
 * `src/main.ts` on every request. That is the right tool while writing Doppelgeist and the wrong
 * one for shipping it: it makes Vite a RUNTIME dependency, so handing the tool to someone
 * means handing them `node_modules` too. This serves the already-built page out of `dist/`
 * over plain `node:http` instead, which needs no npm packages at all — the step every way
 * of packaging Doppelgeist (an IDE extension, an npx command, a single binary) depends on.
 *
 * The API is not reimplemented. `dev/api-plugin.mjs` touches exactly three things on the
 * Vite server — the port, the http server, and `middlewares.use` — so a small shim with
 * those three presents a plain server to it and the one implementation serves both. The
 * alternative, a second copy of the API for production, is how two servers quietly start
 * disagreeing about what approve does.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { doppelDevApi } from '../dev/api-plugin.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/**
 * Runs the plugin's `configureServer` against a plain http server.
 *
 * Connect-style middleware is just `(req, res, next)`, which is why this is twenty lines
 * rather than a framework: collect what the plugin registers, then run the chain in order.
 */
function middlewareShim(httpServer, port) {
  const stack = [];
  const shim = {
    // The address it listens on, said in full: `localhost` can reach a different server on the same
    // port's IPv6 address (any Vite app, another Doppelgeist), and the review then shows another project.
    config: { server: { port, host: '127.0.0.1' } },
    httpServer,
    middlewares: {
      use(pathOrHandler, maybeHandler) {
        if (typeof pathOrHandler === 'string') stack.push({ prefix: pathOrHandler, handler: maybeHandler });
        else stack.push({ prefix: null, handler: pathOrHandler });
      },
    },
  };
  const run = (req, res, done) => {
    let i = 0;
    const next = () => {
      const layer = stack[i++];
      if (!layer) return done();
      // A prefix-mounted handler only sees requests under that prefix, as Connect does.
      const url = (req.url ?? '').split('?')[0];
      if (layer.prefix && url !== layer.prefix && !url.startsWith(`${layer.prefix}/`)) return next();
      try {
        const out = layer.handler(req, res, next);
        if (out && typeof out.catch === 'function') out.catch(() => next());
      } catch {
        next();
      }
    };
    next();
  };
  return { shim, run };
}

/** The built page. Anything not on disk falls back to index.html, as a single-page app wants. */
function serveStatic(distDir, req, res) {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  // normalize collapses `..`, and the prefix check refuses anything that still escapes.
  const wanted = normalize(join(distDir, url === '/' ? 'index.html' : url));
  const inside = wanted.startsWith(distDir);
  let file = inside && existsSync(wanted) && statSync(wanted).isFile() ? wanted : null;
  if (!file) file = join(distDir, 'index.html');

  if (!existsSync(file)) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Doppelgeist was not built. Run `npm run build` in the Doppelgeist package, then start it again.');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
}

/**
 * Starts the review server.
 *
 * `port` is a preference, not a promise: it steps forward when the port is taken, the same
 * as the dev server, so a second project does not fail to open with a stack trace.
 */
export async function startDoppel({ root, packageDir, port = 5173, autoOpen = true, onNeedsPage = null, onProposal = null, onGenerate = null, onOpenFile = null, onOpenDiff = null, toRunningCli, clis, tries = 12 } = {}) {
  const distDir = resolve(packageDir, 'dist');
  const plugin = doppelDevApi(resolve(root), { autoOpen, onNeedsPage, onProposal, onGenerate, onOpenFile, onOpenDiff, ...(toRunningCli !== undefined ? { toRunningCli } : {}), ...(clis !== undefined ? { clis } : {}) });

  for (let attempt = 0; attempt < tries; attempt++) {
    const tryPort = port + attempt;
    const httpServer = createServer();
    const { shim, run } = middlewareShim(httpServer, tryPort);
    plugin.configureServer(shim);
    httpServer.on('request', (req, res) => run(req, res, () => serveStatic(distDir, req, res)));

    const ok = await new Promise((done) => {
      httpServer.once('error', (err) => done(err.code === 'EADDRINUSE' ? false : Promise.reject(err)));
      httpServer.listen(tryPort, '127.0.0.1', () => done(true));
    });
    if (ok) {
      return {
        url: `http://127.0.0.1:${tryPort}/`,
        port: tryPort,
        // An open review holds an event stream for as long as it is open; stopping must not wait for it.
        close: () => new Promise((d) => { httpServer.close(() => d()); httpServer.closeAllConnections?.(); }),
      };
    }
    httpServer.close();
  }
  throw new Error(`No free port between ${port} and ${port + tries - 1}.`);
}
