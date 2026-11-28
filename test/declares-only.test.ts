/**
 * A block that is only a file of declarations has no behaviour to draw (core/inner.ts, onlyDeclares).
 * Found on the drone flight controller, where Kiro answered "I wrote no files" for two module roots.
 */
import { describe, expect, it } from 'vitest';
import { declaresOnly, onlyDeclares } from '../src/core/inner.ts';

const NAV = '//! Navigation: mission waypoints and return-to-home planning.\n\npub mod waypoints;\n';
const SENSORS = '//! Sensor drivers: they turn raw HAL samples into validated measurements.\n\npub mod baro;\npub mod battery;\npub mod gps;\npub mod imu;\n';

describe('a file that only declares modules', () => {
  it('is the drone project\'s two module roots', () => {
    expect(onlyDeclares('src/navigation/mod.rs', NAV)).toBe(true);
    expect(onlyDeclares('src/sensors/mod.rs', SENSORS)).toBe(true);
  });
  it('allows re-exports, attributes and a multi-line use in Rust', () => {
    expect(onlyDeclares('src/lib.rs', '#![no_std]\npub mod a;\n#[cfg(test)]\nmod tests;\npub use a::Thing;\npub use b::{\n    One,\n    Two,\n};\n')).toBe(true);
  });
  it('allows imports in a Python package marker and re-exports in a JS index', () => {
    expect(onlyDeclares('pkg/__init__.py', '"""The package."""\nfrom .a import A\nfrom .b import (\n    B,\n    C,\n)\n__all__ = ["A", "B", "C"]\n')).toBe(true);
    expect(onlyDeclares('src/index.ts', "export * from './a';\nexport { B } from './b';\nexport {\n  C,\n} from './c';\n")).toBe(true);
  });
  it('is not a file with a body, a call or a statement', () => {
    expect(onlyDeclares('src/a/mod.rs', 'pub mod x;\n\npub fn init() {}\n')).toBe(false);
    expect(onlyDeclares('src/a/mod.rs', 'mod x { pub fn f() {} }\n')).toBe(false);
    expect(onlyDeclares('pkg/__init__.py', 'from .a import A\nregister(A)\n')).toBe(false);
    expect(onlyDeclares('src/index.ts', "export * from './a';\nsetup();\n")).toBe(false);
  });
  it('is not a language it does not read', () => {
    expect(onlyDeclares('src/a.c', '')).toBe(false);
    expect(onlyDeclares('src/helpers.py', 'import os\n')).toBe(false);
  });
  it('makes a block with nothing to draw only when every module of it declares', () => {
    expect(declaresOnly([{ path: 'src/sensors/mod.rs', text: SENSORS }])).toBe(true);
    expect(declaresOnly([{ path: 'src/sensors/mod.rs', text: SENSORS }, { path: 'src/sensors/imu.rs', text: 'pub fn read() {}\n' }])).toBe(false);
    expect(declaresOnly([])).toBe(false);
  });
});

describe('the project server', () => {
  it('says whether a block\'s code only declares modules, from the files themselves', async () => {
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { startDoppel } = await import('../bin/serve.mjs');
    const root = mkdtempSync(join(tmpdir(), 'doppel-decl-'));
    mkdirSync(join(root, 'src', 'nav'), { recursive: true });
    mkdirSync(join(root, 'architecture'));
    writeFileSync(join(root, 'src', 'nav', 'mod.rs'), NAV);
    writeFileSync(join(root, 'src', 'nav', 'waypoints.rs'), 'pub fn next() -> u8 { 1 }\n');
    const server = await startDoppel({ root, packageDir: process.cwd(), port: 5614, autoOpen: false });
    try {
      const ask = async (code: string[]) => (await (await fetch(`${server.url}api/declares-only`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
      })).json() as { only: boolean }).only;
      expect(await ask(['src/nav/mod.rs'])).toBe(true);
      expect(await ask(['src/nav/waypoints.rs'])).toBe(false);
      expect(await ask(['src/nav/'])).toBe(false);
      expect(await ask(['src/missing.rs'])).toBe(false);
    } finally { await server.close(); rmSync(root, { recursive: true, force: true }); }
  }, 30_000);
});
