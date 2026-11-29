/**
 * Several people on one repo: what Doppelgeist keeps in a project merges without conflicts and says
 * who approved what. The history and the code baselines are a file per version and per diagram
 * (dev/history.mjs, mcp/codemap.mjs), the old single files are still read and moved over, and
 * setup keeps each person's own files out of git (bin/init.mjs).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { markApproved, readHistory, recordVersions } from '../dev/history.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { readBaselines, recordBaseline } from '../mcp/codemap.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { GITIGNORE_MARK, runInit } from '../bin/init.mjs';

let project: string;
beforeEach(() => { project = mkdtempSync(join(tmpdir(), 'doppel-team-')); });
afterEach(() => { rmSync(project, { recursive: true, force: true }); });

const diagram = (label: string) => ['# shop', '', '```mermaid', 'flowchart TD', `  A[${label}]`, '```', '',
  '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', `| A | ${label} | R1 | proposed |`, ''].join('\n');

describe('history, a file per version', () => {
  it('records each version in its own file, and reads them back oldest first', async () => {
    recordVersions(project, diagram('Orders'));
    await new Promise((r) => setTimeout(r, 5));
    recordVersions(project, diagram('Orders and refunds'));
    const files = readdirSync(join(project, '.doppel', 'history', 'shop'));
    expect(files).toHaveLength(2);
    const h = readHistory(project);
    expect(h.shop!.map((v: { text: string }) => v.text.includes('refunds'))).toEqual([false, true]);
  });

  it('reads a history kept the old way, and moves it over when next written', () => {
    mkdirSync(join(project, '.doppel', 'history'), { recursive: true });
    writeFileSync(join(project, '.doppel', 'history', 'shop.json'), JSON.stringify([{ at: '2026-01-01T00:00:00.000Z', text: diagram('Old') }]));
    expect(readHistory(project).shop).toHaveLength(1);
    recordVersions(project, diagram('New'));
    expect(existsSync(join(project, '.doppel', 'history', 'shop.json'))).toBe(false);
    expect(readHistory(project).shop).toHaveLength(2);
  });

  it('says who approved the version in effect', () => {
    recordVersions(project, diagram('Orders'));
    markApproved(project, 'shop.md', 'Ana');
    const [v] = readHistory(project).shop as Array<{ approved?: { by?: string } }>;
    expect(v!.approved?.by).toBe('Ana');
  });
});

describe('code baselines, a file per diagram', () => {
  it('writes only the diagram approved, and moves the old single file over', () => {
    mkdirSync(join(project, '.doppel'), { recursive: true });
    writeFileSync(join(project, '.doppel', 'baseline.json'), JSON.stringify({ diagrams: { old: { at: 'x', files: {}, project: [] } } }));
    writeFileSync(join(project, 'a.ts'), 'export const a = 1;\n');
    recordBaseline(project, 'shop', ['a.ts']);
    expect(existsSync(join(project, '.doppel', 'baseline.json'))).toBe(false);
    expect(readdirSync(join(project, '.doppel', 'baseline')).sort()).toEqual(['old.json', 'shop.json']);
    expect(Object.keys(readBaselines(project)).sort()).toEqual(['old', 'shop']);
    expect(readBaselines(project).shop.files['a.ts']).toBeTruthy();
  });
});

describe('setup and git', () => {
  it('keeps each person\'s own files out of git, once, beside what the project ignores already', () => {
    writeFileSync(join(project, '.gitignore'), 'node_modules/\n');
    runInit(project, process.cwd());
    runInit(project, process.cwd());
    const text = readFileSync(join(project, '.gitignore'), 'utf8');
    expect(text.startsWith('node_modules/\n')).toBe(true);
    expect(text.split(GITIGNORE_MARK)).toHaveLength(2);
    for (const line of ['.doppel/hashes.json', '.doppel/refs.json', '.doppel/last-request.json', 'drafts/']) expect(text).toContain(line);
    expect(text).not.toMatch(/^\.doppel\/$|^\.doppel\/history|^\.doppel\/baseline/m);
  });
});
