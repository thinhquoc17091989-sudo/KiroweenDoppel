/**
 * A call to the review server on this machine, straight to it with node:http.
 *
 * Never through a proxy, whatever the machine sets: fetch follows HTTP_PROXY when NODE_USE_ENV_PROXY is
 * on, and sends 127.0.0.1 there too unless NO_PROXY names it, and the proxy cannot reach this machine's
 * own server. Used by the IDE extension (showing a file in the architecture, the block in the status bar,
 * cleaning the architecture) and by open-review.mjs. Only loopback addresses: this is for Doppelgeist's
 * own server, nothing else.
 *
 * Answers `{ status, type, text, json }`; `json` is null when the answer is not JSON. Rejects when nothing
 * answers, or nothing has for `timeout` ms.
 */
import http from 'node:http';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

export function localCall(url, { method = 'GET', body, timeout = 10_000 } = {}) {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!LOOPBACK.has(host)) return Promise.reject(new Error(`not this machine: ${u.hostname}`));
  const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((done, fail) => {
    const req = http.request({
      host, port: Number(u.port) || 80, path: `${u.pathname}${u.search}`, method, timeout,
      agent: false, // no shared agent, and none a host may have set up to go through a proxy
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        done({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), text, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`no answer from ${u.host} in ${timeout} ms`)));
    req.on('error', fail);
    if (data) req.write(data);
    req.end();
  });
}
