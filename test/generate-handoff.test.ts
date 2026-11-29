/**
 * Generation runs where the person can watch it. Doppelgeist no longer runs the Kiro CLI in the
 * background: it builds one request, shows it in a preview, and hands it to the IDE extension,
 * which types it into a visible terminal. And the code Kiro writes is marked with the block and
 * requirements it belongs to, which the trace recorder checks.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { startDoppel } from '../bin/serve.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { recordGeneration } from '../mcp/update-trace.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { runInit } from '../bin/init.mjs';

let root: string;
let server: { url: string; close: () => Promise<void> } | null = null;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'doppel-gen-')); mkdirSync(join(root, 'architecture')); });
afterEach(async () => { await server?.close(); server = null; rmSync(root, { recursive: true, force: true }); });

const post = async (body: unknown) => (await fetch(`${server!.url}api/generate`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})).json() as Promise<Record<string, unknown>>;

describe('asking for code', () => {
  it('previews one request and the command that starts a Kiro CLI with it', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5480, autoOpen: false, onGenerate: async () => 'x' });
    const r = await post({ ids: ['slot-store', 'lab-result-inbox'], send: false });
    expect(r['ok']).toBe(true);
    expect(r['viaTerminal']).toBe(true);
    expect(r['request']).toMatch(/slot-store, lab-result-inbox/);
    expect(r['request']).toMatch(/@doppel:begin/);
    // One line with no characters a shell would act on, so it can be typed into any terminal.
    expect(String(r['request'])).not.toMatch(/["`$\n]/);
    expect(r['command']).toBe(`kiro-cli chat "${r['request']}"`);
  });

  it('uses the doppel agent when the project has one', async () => {
    mkdirSync(join(root, '.kiro', 'agents'), { recursive: true });
    writeFileSync(join(root, '.kiro', 'agents', 'doppel.json'), '{"name":"doppel"}');
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5481, autoOpen: false });
    expect((await post({ ids: ['a'], send: false }))['command']).toMatch(/^kiro-cli chat --agent doppel "/);
  });

  it('hands the request to the IDE to type into its terminal, and runs nothing itself', async () => {
    const handed: Array<{ ids: string[]; request: string }> = [];
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5482, autoOpen: false,
      onGenerate: async (plan: { ids: string[]; request: string }) => { handed.push(plan); return 'the "Kiro CLI · Doppelgeist" terminal'; } });
    const r = await post({ ids: ['slot-store'], send: true });
    expect(r).toMatchObject({ ok: true, where: 'the "Kiro CLI · Doppelgeist" terminal' });
    expect(handed).toHaveLength(1);
    expect(handed[0]!.ids).toEqual(['slot-store']);
  });

  it('with no IDE and no Kiro CLI running here, says so and gives the command to run by hand', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5483, autoOpen: false, toRunningCli: () => null });
    const r = await post({ ids: ['slot-store'], send: true });
    expect(r['ok']).toBe(false);
    expect(r['hint']).toMatch(/No Kiro CLI is running in this project/);
    expect(r['command']).toMatch(/^kiro-cli chat /);
  });

  it('with no IDE, types it into the Kiro CLI running in this project', async () => {
    const typed: Array<[string, string]> = [];
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5485, autoOpen: false,
      toRunningCli: (where: string, text: string) => { typed.push([where, text]); return { pid: 42 }; } });
    const r = await post({ ids: ['slot-store'], send: true });
    expect(r).toMatchObject({ ok: true, where: 'your Kiro CLI for this project' });
    expect(typed[0]![1]).toMatch(/Generate code for these approved Doppelgeist blocks: slot-store/);
  });

  it('asks for the platform technology once a platform is approved, TypeScript before', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5486, autoOpen: false, onGenerate: async () => 'x' });
    expect((await post({ ids: ['slot-store'], send: false }))['request']).toMatch(/src\/<id> with its test in test\//);
    writeFileSync(join(root, 'architecture', 'platform.md'), '# platform\n\n| Box | Kind | Built with | Holds | Why | Source | Status |\n|---|---|---|---|---|---|---|\n| api | runtime | Python 3.12 · FastAPI | | | assumed | approved |\n');
    const r = await post({ ids: ['slot-store'], send: false });
    expect(r['request']).toMatch(/technology of its box in architecture\/platform\.md/);
    expect(String(r['request'])).not.toMatch(/["`$\n]/);
  });

  it('refuses ids that are not element ids, and an empty list', async () => {
    server = await startDoppel({ root, packageDir: process.cwd(), port: 5484, autoOpen: false });
    expect((await post({ ids: ['ok-id', 'x"; rm -rf /', '$(evil)'], send: false }))['ids']).toEqual(['ok-id']);
    expect((await post({ ids: [], send: false }))['ok']).toBe(false);
  });
});

describe('recording a block checks its markers', () => {
  const arch = '# shop\n\n```mermaid\nflowchart TD\n  SlotStore[(Slot store)]\n```\n\n| Element | Responsibility | Requirements | Status |\n|---|---|---|---|\n| SlotStore | Holds slots | R2 | approved |\n';
  beforeEach(() => {
    writeFileSync(join(root, 'architecture', 'shop.md'), arch);
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'test'));
  });

  it('is quiet when the code and test are marked', () => {
    writeFileSync(join(root, 'src', 'slot-store.ts'), '// @doppel:begin block=slot-store req=R2 design=shop\nexport const x = 1;\n// @doppel:end block=slot-store\n');
    writeFileSync(join(root, 'test', 'slot-store.test.ts'), '// @doppel:begin block=slot-store req=R2\n// @doppel:req R2 -- keeps a slot\n// @doppel:end block=slot-store\n');
    const r = recordGeneration('slot-store', { root });
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([]);
  });

  it('says which file has no region for the block, and what is malformed', () => {
    writeFileSync(join(root, 'src', 'slot-store.ts'), 'export const x = 1;\n');
    writeFileSync(join(root, 'test', 'slot-store.test.ts'), '// @doppel:begin block=slot-store req=R2\n');
    const r = recordGeneration('slot-store', { root });
    expect(r.ok).toBe(true); // the trace is still recorded
    expect(r.warnings.join('\n')).toMatch(/src\/slot-store\.ts: no @doppel:begin block=slot-store/);
    expect(r.warnings.join('\n')).toMatch(/never closed/);
    expect(JSON.parse(readFileSync(join(root, 'trace.json'), 'utf8'))['slot-store']).toBeTruthy();
  });

  it('finds a block in whatever language and folders the platform chose', () => {
    mkdirSync(join(root, 'app', 'stores'), { recursive: true });
    mkdirSync(join(root, 'tests'));
    mkdirSync(join(root, '.venv', 'lib'), { recursive: true });
    writeFileSync(join(root, 'app', 'stores', 'slots.py'), '# @doppel:begin block=slot-store req=R2 design=shop\nclass SlotStore: ...\n# @doppel:end block=slot-store\n');
    writeFileSync(join(root, 'tests', 'test_slots.py'), '# @doppel:begin block=slot-store req=R2\ndef test_keeps(): ...\n# @doppel:end block=slot-store\n');
    // Installed packages are never the project's code, whatever they contain.
    writeFileSync(join(root, '.venv', 'lib', 'copy.py'), '# @doppel:begin block=slot-store\n# @doppel:end block=slot-store\n');
    const r = recordGeneration('slot-store', { root });
    expect(r.warnings).toEqual([]);
    expect(r.row).toMatchObject({ codePath: 'app/stores/slots.py', testPath: 'tests/test_slots.py', files: ['app/stores/slots.py', 'tests/test_slots.py'] });
  });

  it('tells a Java test from its class', () => {
    mkdirSync(join(root, 'src', 'main', 'java'), { recursive: true });
    mkdirSync(join(root, 'src', 'test', 'java'), { recursive: true });
    writeFileSync(join(root, 'src', 'main', 'java', 'SlotStore.java'), '// @doppel:begin block=slot-store req=R2\nclass SlotStore {}\n// @doppel:end block=slot-store\n');
    writeFileSync(join(root, 'src', 'test', 'java', 'SlotStoreTest.java'), '// @doppel:begin block=slot-store req=R2\nclass SlotStoreTest {}\n// @doppel:end block=slot-store\n');
    const r = recordGeneration('slot-store', { root });
    expect(r.row).toMatchObject({ codePath: 'src/main/java/SlotStore.java', testPath: 'src/test/java/SlotStoreTest.java' });
  });

  it('falls back to the TypeScript paths when nothing is marked, and says so', () => {
    const r = recordGeneration('slot-store', { root });
    expect(r.row).toMatchObject({ codePath: 'src/slot-store.ts', testPath: 'test/slot-store.test.ts' });
    expect(r.row.files).toBeUndefined();
    expect(r.warnings.join('\n')).toMatch(/no file has a @doppel:begin block=slot-store region/);
  });
});

describe('the steering tells Kiro how to mark code', () => {
  it('shows the markers, and keeps code out of external systems', () => {
    runInit(root, process.cwd());
    const steering = readFileSync(join(root, '.kiro', 'steering', 'architecture.md'), 'utf8');
    expect(steering).toMatch(/## Marking generated code/);
    expect(steering).toMatch(/@doppel:begin block=\S+ req=\S+ design=\S+/);
    expect(steering).toMatch(/@doppel:end block=/);
    expect(steering).toMatch(/An external system .* never a file for the external system itself/s);
  });
});
