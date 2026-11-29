/**
 * Reaching the Kiro CLI a person already has open, in whatever window (bin/cli-bridge.mjs).
 * Windows only: that is where the console API it uses exists, and where Doppelgeist is used.
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { findClis, typeInto } from '../bin/cli-bridge.mjs';

const onWindows = process.platform === 'win32';

describe.skipIf(!onWindows)('the bridge to a running Kiro CLI', () => {
  it('types a request into another console, as if it were typed there', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'doppel-bridge-'));
    const got = join(dir, 'got.txt');
    writeFileSync(join(dir, 'reader.mjs'), [
      "import { createInterface } from 'node:readline';",
      "import { writeFileSync } from 'node:fs';",
      `createInterface({ input: process.stdin }).on('line', (l) => { writeFileSync(${JSON.stringify(got)}, l); process.exit(0); });`,
      'setTimeout(() => process.exit(1), 20000);',
    ].join('\n'));
    // A console of its own, hidden: what a Command Prompt running the CLI is to Doppelgeist.
    const started = spawnSync('powershell.exe', ['-NoProfile', '-Command',
      `(Start-Process -FilePath '${process.execPath}' -ArgumentList '"${join(dir, 'reader.mjs')}"' -WindowStyle Hidden -PassThru).Id`], { encoding: 'utf8' });
    const pid = Number(started.stdout.trim());
    try {
      await new Promise((r) => setTimeout(r, 1500));
      expect(typeInto(pid, 'Update the platform: our team knows Python, café')).toBe(true);
      for (let i = 0; i < 40 && !existsSync(got); i++) await new Promise((r) => setTimeout(r, 100));
      expect(readFileSync(got, 'utf8')).toBe('Update the platform: our team knows Python, café');
    } finally {
      try { process.kill(pid); } catch { /* already done */ }
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('finds no Kiro CLI in a folder nobody runs one in', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doppel-bridge-'));
    try { expect(findClis(dir)).toEqual([]); } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 30_000);
});
