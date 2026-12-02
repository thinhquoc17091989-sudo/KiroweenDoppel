import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Integration test for the MCP server: config shape, then a real JSON-RPC handshake over
 * stdio. Worth the ~1s because the failure modes are silent — invalid JSON in a .kiro
 * config file already broke a hook here once without anything complaining, and a broken
 * import inside the server would make Kiro's connection die with no test noticing.
 */
const ROOT = process.cwd();
const CONFIG = join(ROOT, '.kiro', 'settings', 'mcp.json');

/**
 * The server answers about whatever project it is pointed at, and this repository is the
 * tool rather than a project with architecture in it. So the test builds a throwaway
 * project and points the server at it with DOPPEL_ROOT, which also makes these assertions
 * exact instead of "whatever happens to be checked in today".
 */
let project: string;

beforeAll(() => {
  project = mkdtempSync(join(tmpdir(), 'doppel-mcp-'));
  mkdirSync(join(project, 'architecture'), { recursive: true });
  writeFileSync(join(project, 'architecture', 'demo.md'), [
    '# demo', '',
    '```mermaid', 'flowchart TD', '  Widget[Widget]', '```', '',
    '| Element | Responsibility | Requirements | Status |',
    '|---|---|---|---|',
    '| Widget | Does the thing | R99 | approved |', '',
  ].join('\n'), 'utf8');
  writeFileSync(join(project, 'trace.json'), JSON.stringify({
    widget: { id: 'widget', req: ['R99'], codePath: 'src/widget.ts', testPath: 'test/widget.test.ts', hash: 'deadbeef' },
  }, null, 2), 'utf8');
});

afterAll(() => { rmSync(project, { recursive: true, force: true }); });

interface RpcMessage { id?: number; result?: { tools?: { name: string }[]; content?: { type: string; text: string }[]; serverInfo?: { name: string } } }

/** Minimal MCP client: initialize, then whatever calls the test asks for. */
async function withServer<T>(fn: (rpc: (method: string, params: unknown) => Promise<RpcMessage>) => Promise<T>): Promise<T> {
  const child = spawn(process.execPath, ['mcp/server.mjs'],
    { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, DOPPEL_ROOT: project, DOPPEL_NO_OPEN: '1' } });
  const pending = new Map<number, (m: RpcMessage) => void>();
  let buf = '';
  let nonProtocolStdout = '';

  child.stdout.on('data', (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as RpcMessage;
        if (msg.id !== undefined) pending.get(msg.id)?.(msg);
      } catch {
        nonProtocolStdout += line + '\n'; // anything non-JSON on stdout corrupts MCP
      }
    }
  });

  let nextId = 1;
  const rpc = (method: string, params: unknown) =>
    new Promise<RpcMessage>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      setTimeout(() => reject(new Error(`timeout on ${method}`)), 15000);
    });

  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
    const out = await fn(rpc);
    expect(nonProtocolStdout, 'server wrote non-protocol text to stdout, which corrupts MCP').toBe('');
    return out;
  } finally {
    child.kill();
  }
}

describe('.kiro/settings/mcp.json', () => {
  it('exists and is valid JSON', () => {
    expect(existsSync(CONFIG)).toBe(true);
    expect(() => JSON.parse(readFileSync(CONFIG, 'utf8'))).not.toThrow();
  });

  it('registers doppel-drift pointing at a server file that exists', () => {
    const cfg = JSON.parse(readFileSync(CONFIG, 'utf8'));
    const entry = cfg.mcpServers?.['doppel-drift'];
    expect(entry).toBeDefined();
    expect(entry.command).toBe('node');
    expect(entry.disabled).toBe(false);
    const serverPath = join(ROOT, entry.args[0]);
    expect(existsSync(serverPath), `${entry.args[0]} does not exist`).toBe(true);
  });

  it('auto-approves only tools the server actually exposes', async () => {
    const cfg = JSON.parse(readFileSync(CONFIG, 'utf8'));
    const approved: string[] = cfg.mcpServers['doppel-drift'].autoApprove ?? [];
    const names = await withServer(async (rpc) => {
      const res = await rpc('tools/list', {});
      return (res.result?.tools ?? []).map((t) => t.name);
    });
    for (const a of approved) expect(names, `autoApprove lists "${a}" but the server does not expose it`).toContain(a);
  });
});

describe('MCP server over stdio', () => {
  it('completes a handshake and exposes check_drift and list_trace', async () => {
    const names = await withServer(async (rpc) => {
      const res = await rpc('tools/list', {});
      return (res.result?.tools ?? []).map((t) => t.name);
    });
    expect(names).toContain('check_drift');
    expect(names).toContain('list_trace');
  });

  it('check_drift reports the drift in the project it was pointed at', async () => {
    const out = await withServer(async (rpc) => {
      const res = await rpc('tools/call', { name: 'check_drift', arguments: {} });
      return res.result?.content?.[0]?.text ?? '';
    });
    // The fixture's trace hash is deliberately wrong for the element, so this is stale.
    expect(out).toMatch(/drift|element/i);
    expect(out).toContain('widget');
  });

  it('list_trace filters by requirement', async () => {
    const out = await withServer(async (rpc) => {
      const res = await rpc('tools/call', { name: 'list_trace', arguments: { requirement: 'R99' } });
      return res.result?.content?.[0]?.text ?? '';
    });
    expect(out).toContain('R99');
  });
});

describe('check_diagrams', () => {
  const proposals = () => join(project, 'proposals.md');
  const check = () => withServer(async (rpc) => {
    const res = await rpc('tools/call', { name: 'check_diagrams', arguments: {} });
    return res.result?.content?.[0]?.text ?? '';
  });
  const part = (title: string, n: number, detail?: string) => [
    `# ${title}`, '', '```mermaid', 'flowchart TD',
    ...Array.from({ length: n }, (_, i) => `${detail && i === 0 ? `  %% detail: ${detail}\n` : ''}  N${i}[Block ${i}]`),
    ...Array.from({ length: n - 1 }, (_, i) => `  N${i} --> N${i + 1}`),
    '```', '',
    '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
    ...Array.from({ length: n }, (_, i) => `| N${i} | does ${i} | R1 | proposed |`), '',
  ].join('\n');

  it('flags a proposal that is too big, so the agent can split it before handing it over', async () => {
    writeFileSync(proposals(), readFileSync('samples/kiro-trials/learning.md', 'utf8'), 'utf8');
    const out = await check();
    rmSync(proposals());
    expect(out).toContain('SPLIT');
    expect(out).toContain('22 blocks');
    expect(out).toMatch(/must be split/);
  });

  it('accepts a design that has already been split into levels', async () => {
    writeFileSync(proposals(), [
      part('shop', 3, 'shop/orders'), part('shop/orders', 6), part('shop/billing', 5),
    ].join('\n'), 'utf8');
    const out = await check();
    rmSync(proposals());
    expect(out).toContain('shop (level 1, proposed)');
    expect(out).toContain('shop/orders (level 2, proposed)');
    expect(out).toContain('Every diagram is small enough to review.');
    // the overview points at shop/orders, which exists, so no dangling link is reported
    expect(out).not.toContain('there is no diagram there');
  });

  it('notices an overview whose block opens into a diagram nobody wrote', async () => {
    writeFileSync(proposals(), part('shop', 3, 'shop/billing'), 'utf8');
    const out = await check();
    rmSync(proposals());
    expect(out).toContain('there is no diagram there');
  });

  it('does not count the approved diagram twice when a proposal replaces it', async () => {
    writeFileSync(proposals(), part('demo', 2), 'utf8');
    const out = await check();
    rmSync(proposals());
    expect(out.match(/\bdemo \(level/g)).toHaveLength(1);
    expect(out).toContain('demo (level 1, proposed)');
  });
});

describe('publish_proposal: Kiro drafts, then hands over the finished proposal once', () => {
  const draft = () => join(project, '.doppel', 'draft.md');
  const proposals = () => join(project, 'proposals.md');
  const call = (name: string) => withServer(async (rpc) => (await rpc('tools/call', { name, arguments: {} })).result?.content?.[0]?.text ?? '');
  const small = ['# shop', '', '```mermaid', 'flowchart TD', '  Cart[Cart]', '  Pay[Pay]', '  Cart -->|order| Pay', '```', '',
    '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| Cart | holds items | R1 | proposed |', '| Pay | takes money | R2 | proposed |', ''].join('\n');

  it('checks the draft, not the proposals file, while there is one', async () => {
    mkdirSync(join(project, '.doppel'), { recursive: true });
    writeFileSync(draft(), readFileSync('samples/kiro-trials/learning.md', 'utf8'));
    const out = await call('check_diagrams');
    expect(out).toContain('Checking the draft');
    expect(out).toContain('SPLIT');
  });

  it('refuses a draft with a diagram to split, and leaves the proposals file alone', async () => {
    writeFileSync(proposals(), '# before\n');
    writeFileSync(draft(), readFileSync('samples/kiro-trials/learning.md', 'utf8'));
    const out = await call('publish_proposal');
    expect(out).toMatch(/Not published: 1 diagram\(s\) must be split/);
    expect(readFileSync(proposals(), 'utf8')).toBe('# before\n');
    expect(existsSync(draft())).toBe(true);
  });

  it('publishes a finished draft in one step and clears it', async () => {
    writeFileSync(draft(), small);
    const out = await call('publish_proposal');
    expect(out).toMatch(/Published to proposals\.md/);
    expect(readFileSync(proposals(), 'utf8')).toBe(small);
    expect(existsSync(draft())).toBe(false);
    expect(existsSync(`${proposals()}.publishing`)).toBe(false);
    rmSync(proposals());
  });

  it('says so when there is nothing to publish', async () => {
    expect(await call('publish_proposal')).toMatch(/There is no draft/);
  });
});

describe('confirm_unchanged: Kiro says a diagram it was asked about still matches', () => {
  // The ticket-holds overview: Kiro read the code and judged it still matched, but said so only in
  // its chat; the review kept warning. Its answer now reaches the review through this tool.
  const call = (args: Record<string, string>) => withServer(async (rpc) => (await rpc('tools/call', { name: 'confirm_unchanged', arguments: args })).result?.content?.[0]?.text ?? '');

  it('is offered to Kiro', async () => {
    const names = await withServer(async (rpc) => (await rpc('tools/list', {})).result?.tools?.map((t) => t.name) ?? []);
    expect(names).toContain('confirm_unchanged');
  });

  it('records the reason for an approved diagram, under its path', async () => {
    const out = await call({ diagram: 'architecture/demo.md', reason: 'The changes are inside Widget, which opens into its own diagram.' });
    expect(out).toContain('Recorded: architecture/demo.md still matches the code');
    const kept = JSON.parse(readFileSync(join(project, '.doppel', 'unchanged.json'), 'utf8'));
    expect(kept.demo.reason).toBe('The changes are inside Widget, which opens into its own diagram.');
  });

  it('refuses a diagram that is not there, and an answer with no reason', async () => {
    expect(await call({ diagram: 'nowhere', reason: 'x' })).toMatch(/There is no architecture\/nowhere\.md/);
    expect(await call({ diagram: 'demo', reason: '  ' })).toMatch(/Give a reason/);
  });
});

describe('publish_proposal: a section titled with a diagram\'s heading, not its path', () => {
  // Kiro copied ticket-holds/holds.md into its draft heading and all ("# Holds"), and the section was
  // taken for a new diagram, waiting beside the update of the diagram it was.
  it('is retitled with the path, and says so', async () => {
    mkdirSync(join(project, 'architecture', 'demo'), { recursive: true });
    writeFileSync(join(project, 'architecture', 'demo', 'gadget.md'), ['# Gadget', '', '```mermaid', 'flowchart TD', '  Part[Part]', '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| Part | a part | R1 | approved |', ''].join('\n'));
    mkdirSync(join(project, '.doppel'), { recursive: true });
    writeFileSync(join(project, '.doppel', 'draft.md'), ['# Gadget', '', '```mermaid', 'flowchart TD', '  Part[Part]', '  Spring[Spring]', '  Part --> Spring', '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| Part | a part | R1 | approved |', '| Spring | springs | R1 | proposed |', ''].join('\n'));
    const out = await withServer(async (rpc) => (await rpc('tools/call', { name: 'publish_proposal', arguments: {} })).result?.content?.[0]?.text ?? '');
    expect(out).toContain('Titled "demo/gadget", the diagram "Gadget" is');
    expect(readFileSync(join(project, 'proposals.md'), 'utf8')).toMatch(/^# demo\/gadget$/m);
    rmSync(join(project, 'proposals.md'));
    rmSync(join(project, 'architecture', 'demo'), { recursive: true, force: true });
  });
});
