/**
 * A proposal arriving should bring the review to the person.
 *
 * Kiro writes proposals.md; something has to notice, and open the review if nobody is already
 * looking at one. In the IDE that something is the extension's server, and it has to be the
 * EXTENSION that decides how the review opens — in the window and at the size the person
 * chose — instead of the server handing a bare URL to the operating system.
 *
 * Runs the real server against real files, because the failure it guards against is a
 * notification that silently never arrives.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { get as httpGet, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';

const PROPOSAL = (n: number) => [
  '# habit-tracker', '', '```mermaid', 'flowchart TD',
  ...Array.from({ length: n }, (_, i) => `  Part${i}[Part ${i}]`),
  '```', '',
  '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
  ...Array.from({ length: n }, (_, i) => `| Part${i} | does thing ${i} | R1 | proposed |`), '',
].join('\n');

let root: string;
let server: { url: string; close: () => Promise<void> } | null = null;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'doppel-prop-'));
  mkdirSync(join(root, 'architecture'));
  writeFileSync(join(root, 'proposals.md'), '# Nothing proposed\n');
});
afterEach(async () => {
  await server?.close();
  server = null;
  rmSync(root, { recursive: true, force: true });
});

const waitFor = async (cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 80));
  return cond();
};

describe('a proposal arriving', () => {
  it('asks the host to open the review when nobody is looking', async () => {
    const opened: Array<{ url: string; file: string }> = [];
    server = await startDoppel({
      root, packageDir: process.cwd(), port: 5410, autoOpen: true,
      onNeedsPage: (url: string, file: string) => opened.push({ url, file }),
    });
    writeFileSync(join(root, 'proposals.md'), PROPOSAL(3));

    expect(await waitFor(() => opened.length > 0), 'the host was told').toBe(true);
    expect(opened[0]!.file).toBe('proposals.md');
    expect(opened[0]!.url).toBe(server!.url);
  });

  it('opens it once for one proposal, however many times the file is written', async () => {
    // Editors and agents write a file two or three times in a row; that is one proposal.
    const opened: string[] = [];
    server = await startDoppel({
      root, packageDir: process.cwd(), port: 5420, autoOpen: true,
      onNeedsPage: (url: string) => opened.push(url),
    });
    for (let i = 0; i < 3; i++) writeFileSync(join(root, 'proposals.md'), PROPOSAL(3));
    await waitFor(() => opened.length > 0);
    await new Promise((r) => setTimeout(r, 800));
    expect(opened).toHaveLength(1);
  });

  it('does not open a second page when one is already open', async () => {
    const opened: string[] = [];
    server = await startDoppel({
      root, packageDir: process.cwd(), port: 5430, autoOpen: true,
      onNeedsPage: (url: string) => opened.push(url),
    });
    // A page open is a connected event stream; hold one open the way the browser does.
    let stream: IncomingMessage | null = null;
    await new Promise<void>((resolve) => httpGet(`${server!.url}api/events`, (res) => { stream = res; resolve(); }));

    writeFileSync(join(root, 'proposals.md'), PROPOSAL(4));
    await new Promise((r) => setTimeout(r, 1200));
    expect(opened, 'a page was already showing it').toHaveLength(0);
    (stream as IncomingMessage | null)?.destroy();
  });

  it('asks the host to bring an open review forward, once per proposal', async () => {
    // A page open behind the editor or a terminal shows its banner to nobody.
    const opened: string[] = [];
    const raised: Array<{ file: string; pages: number }> = [];
    server = await startDoppel({
      root, packageDir: process.cwd(), port: 5435, autoOpen: true,
      onNeedsPage: (url: string) => opened.push(url),
      onProposal: (_url: string, file: string, pages: number) => raised.push({ file, pages }),
    });
    let stream: IncomingMessage | null = null;
    await new Promise<void>((resolve) => httpGet(`${server!.url}api/events`, (res) => { stream = res; resolve(); }));

    for (let i = 0; i < 3; i++) writeFileSync(join(root, 'proposals.md'), PROPOSAL(5));
    expect(await waitFor(() => raised.length > 0), 'the host was told').toBe(true);
    await new Promise((r) => setTimeout(r, 800));
    expect(raised).toEqual([{ file: 'proposals.md', pages: 1 }]);
    expect(opened, 'no second page').toHaveLength(0);
    (stream as IncomingMessage | null)?.destroy();
  });

  it('respects a host that asked for no automatic opening', async () => {
    const opened: string[] = [];
    server = await startDoppel({
      root, packageDir: process.cwd(), port: 5440, autoOpen: false,
      onNeedsPage: (url: string) => opened.push(url),
    });
    writeFileSync(join(root, 'proposals.md'), PROPOSAL(3));
    await new Promise((r) => setTimeout(r, 1200));
    expect(opened).toHaveLength(0);
  });
});

/**
 * A design split into levels is several diagrams in one proposals file, and they are approved one
 * at a time. The failure this guards against is the obvious one: approving the first diagram
 * empties the whole file, so the other two are gone before anyone has reviewed them.
 */
describe('approving a design that was split into levels', () => {
  const diagram = (title: string) => `# ${title}\n\n\`\`\`mermaid\nflowchart TD\n  A[A] --> B[B]\n\`\`\`\n\n| Element | Responsibility | Requirements | Status |\n|---|---|---|---|\n| A | does a | R1 | proposed |\n| B | does b | R1 | proposed |\n`;
  const three = () => [diagram('shop'), diagram('shop/orders'), diagram('shop/orders/refunds')].join('\n');
  const post = async (url: string, path: string, body: unknown) =>
    (await fetch(`${url}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;

  it('writes a nested diagram into the folder its level implies', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5450, autoOpen: false });
    const r = await post(server!.url, 'api/approve', { target: 'shop/orders/refunds.md', text: '# refunds\n' });
    expect(r['ok']).toBe(true);
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(join(root, 'architecture', 'shop', 'orders', 'refunds.md'), 'utf8')).toContain('# refunds');
  });

  it('removes only the approved diagram, and the others keep waiting', async () => {
    const { readFileSync } = await import('node:fs');
    writeFileSync(join(root, 'proposals.md'), three());
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5460, autoOpen: false });
    const r = await post(server!.url, 'api/proposals/clear', { name: 'proposals.md', title: 'shop' });
    expect(r['ok']).toBe(true);
    expect(r['remaining']).toBe(2);
    const left = readFileSync(join(root, 'proposals.md'), 'utf8');
    expect(left).not.toMatch(/^# shop$/m);
    expect(left).toMatch(/^# shop\/orders$/m);
    expect(left).toMatch(/^# shop\/orders\/refunds$/m);
  });

  it('puts the empty scratchpad back once the last diagram is approved', async () => {
    const { readFileSync } = await import('node:fs');
    writeFileSync(join(root, 'proposals.md'), diagram('only'));
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5470, autoOpen: false });
    const r = await post(server!.url, 'api/proposals/clear', { name: 'proposals.md', title: 'only' });
    expect(r['remaining']).toBe(0);
    expect(readFileSync(join(root, 'proposals.md'), 'utf8')).toMatch(/^# Nothing proposed/);
  });

  it('empties the whole file when no title is given, as it always did', async () => {
    const { readFileSync } = await import('node:fs');
    writeFileSync(join(root, 'proposals.md'), three());
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5480, autoOpen: false });
    await post(server!.url, 'api/proposals/clear', { name: 'proposals.md' });
    expect(readFileSync(join(root, 'proposals.md'), 'utf8')).toMatch(/^# Nothing proposed/);
  });
});
