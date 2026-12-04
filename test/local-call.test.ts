import { describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
// @ts-expect-error a plain .mjs module, no types
import { localCall } from '../bin/local-call.mjs';

const helper = pathToFileURL(join(__dirname, '..', 'bin', 'local-call.mjs')).href;

/** A stand-in for the review server: answers JSON, echoing what it was sent. */
function server(): Promise<{ s: Server; url: string }> {
  return new Promise((done) => {
    const s = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ok: true, method: req.method, path: req.url, body: body ? JSON.parse(body) : null }));
      });
    });
    s.listen(0, '127.0.0.1', () => done({ s, url: `http://127.0.0.1:${(s.address() as { port: number }).port}/` }));
  });
}

/** Node run with this environment, its output when it ends. Run apart, so the server above can answer meanwhile. */
function nodeWith(env: NodeJS.ProcessEnv, script: string): Promise<string> {
  return new Promise((done, fail) => {
    execFile(process.execPath, ['--input-type=module', '-e', script], { env, timeout: 20_000 }, (err, stdout, stderr) => {
      if (err) fail(new Error(`${err.message}\n${stderr}`)); else done(stdout.trim());
    });
  });
}

describe('calls to the review server on this machine', () => {
  it('reach it, GET and POST, with the JSON it answers', async () => {
    const { s, url } = await server();
    try {
      const got = await localCall(`${url}api/owner?path=src%2Fa.ts`);
      expect(got.status).toBe(200);
      expect(got.json).toMatchObject({ ok: true, method: 'GET', path: '/api/owner?path=src%2Fa.ts' });
      const sent = await localCall(`${url}api/clean`, { method: 'POST', body: { confirm: true } });
      expect(sent.json).toMatchObject({ ok: true, method: 'POST', body: { confirm: true } });
    } finally { s.close(); }
  });

  it('go straight to it with a proxy set that cannot reach it, and no exception for this machine', async () => {
    const { s, url } = await server();
    try {
      // A proxy on a port nothing listens on: fetch, made to follow it, cannot reach the server.
      const env: NodeJS.ProcessEnv = { ...process.env, NODE_USE_ENV_PROXY: '1', http_proxy: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9' };
      for (const k of ['no_proxy', 'NO_PROXY']) delete env[k];
      const out = await nodeWith(env, `
        const { localCall } = await import(${JSON.stringify(helper)});
        const r = await localCall(${JSON.stringify(`${url}api/state`)});
        console.log(JSON.stringify(r.json));`);
      expect(JSON.parse(out)).toMatchObject({ ok: true, path: '/api/state' });
    } finally { s.close(); }
  });

  it('are for this machine only', async () => {
    await expect(localCall('http://example.com/api/state')).rejects.toThrow(/not this machine/);
  });

  it('say so when nothing is there', async () => {
    const { s, url } = await server();
    await new Promise((done) => s.close(done));
    await expect(localCall(`${url}api/state`, { timeout: 2000 })).rejects.toThrow();
  });
});
