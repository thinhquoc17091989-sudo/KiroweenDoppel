/**
 * Sizing the review window.
 *
 * The behaviour itself cannot be unit tested: it is Windows and Edge, and it was verified by
 * launching the real page into a real profile from each starting state. What CAN be pinned is
 * why it is shaped the way it is, because each part exists to stop a specific failure:
 *
 *   - F11 TOGGLES, and Edge reopens a window in the state it was closed in. Pressing it
 *     blindly takes an already-fullscreen window out of fullscreen.
 *   - F11 goes to whichever window is in front, and the IDE has an F11 of its own.
 *   - A person's other Edge windows must never be touched.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain CommonJS module, loaded by the extension host, no types
import { buildRaiseScript, buildScript, fitWindow, MODES, savedPlace, TITLE, WINDOW_SIZE } from '../extension/window.js';

describe('the resize helper', () => {
  const full: string = buildScript('fullscreen');
  const big: string = buildScript('maximized');

  it('only ever acts on a window titled exactly Doppelgeist, owned by Edge', () => {
    // An ordinary browser window always carries a " - Microsoft Edge" suffix, so an exact
    // match cannot reach the person's other windows.
    expect(TITLE).toBe('Doppelgeist');
    expect(full).toContain("$title = 'Doppelgeist'");
    expect(full).toContain('sb.ToString() != title');
    expect(full).toContain('Get-Process msedge');
  });

  it('presses F11 only when the window is not already full screen', () => {
    expect(full).toMatch(/-not \[Doppelgeist\]::CoversScreen\(\$h\)/);
  });

  it('presses F11 only when that window really is the one in front', () => {
    expect(full).toContain('GetForegroundWindow() -eq $h');
    // and the keystroke is inside that check, not before it
    expect(full.indexOf('GetForegroundWindow() -eq $h')).toBeLessThan(full.indexOf("SendWait('{F11}')"));
  });

  it('rations F11 so a keystroke that does not take cannot flip-flop the window', () => {
    expect(full).toContain('$f11 -lt 3');
  });

  it('keeps checking rather than firing once, because Edge restores its own size late', () => {
    expect(big).toContain('$stable');
    expect(big).toContain('while ((Get-Date) -lt $deadline');
  });

  it('judges "maximized" by the work area, not by IsZoomed', () => {
    // Edge can open at exactly the work-area size while Windows says it is not zoomed, and
    // trusting IsZoomed made the helper keep "maximizing" a window that was already there.
    expect(big).toContain('FillsWorkArea');
    expect(big).not.toMatch(/-not \[Doppelgeist\]::IsZoomed/);
  });

  it('never sends F11 in maximized mode', () => {
    // Everything the keystroke does lives in the fullscreen branch.
    expect(big).toContain("$mode = 'maximized'");
  });
});

describe('fitWindow', () => {
  it('does nothing for a mode that asks for nothing', () => {
    expect(fitWindow('normal')).toBe(false);
  });

  it('refuses a mode it does not know instead of guessing', () => {
    expect(fitWindow('sideways')).toBe(false);
    expect(MODES).toEqual(['window', 'fullscreen', 'maximized', 'normal']);
  });

  it('opens a window of exactly 1920 by 1080, centred the first time, in real screen pixels, for recording', () => {
    expect(WINDOW_SIZE).toEqual({ w: 1920, h: 1080 });
    const win: string = buildScript('window');
    expect(win).toContain('$rw = 1920; $rh = 1080');
    // As seen on the screen, the invisible border added back only to move it.
    expect(win).toContain('[Doppelgeist]::MoveTo($h, $rx, $ry, $rw, $rh)');
    expect(win).toContain('[Doppelgeist]::PixelsAsTheyAre()');
    expect(win).toContain('$wa = [Doppelgeist]::WorkArea()');
    expect(win).toContain('$hasAt = $false');
    expect(win).toContain("$saveTo = ''");
  });

  it('opens where it was last left, kept inside the screen it was on, and remembers each move', () => {
    const win: string = buildScript('window', { at: { x: 2400.4, y: -12 }, saveTo: "C:\\O'Brien\\window-place.json" });
    expect(win).toContain('$hasAt = $true; $atX = 2400; $atY = -12');
    // The nearest screen's work area, so a monitor since unplugged cannot hide the window.
    expect(win).toContain('[Doppelgeist]::WorkAreaAt(');
    expect(win).toContain('MonitorFromPoint(p, 2)');
    expect(win).toContain("$saveTo = 'C:\\O''Brien\\window-place.json'"); // quoted for PowerShell
    // Watched until it closes; a maximized or minimized window says nothing about where it belongs.
    expect(win).toContain('[Doppelgeist]::IsWindow($h)');
    expect(win).toMatch(/IsZoomed\(\$h\) -or \[Doppelgeist\]::IsIconic\(\$h\)\) \{ continue \}/);
  });

  it('remembers nothing outside window mode', () => {
    expect(buildScript('fullscreen', { saveTo: 'C:\\x.json' })).toContain("$saveTo = ''");
  });

  it('reads a remembered place, and nothing from a missing or broken file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doppel-window-'));
    const file = path.join(dir, 'window-place.json');
    expect(savedPlace(file)).toBeNull();
    fs.writeFileSync(file, '{"x":-1910,"y":40}\r\n');
    expect(savedPlace(file)).toEqual({ x: -1910, y: 40 });
    fs.writeFileSync(file, '{"x":"left"}');
    expect(savedPlace(file)).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('bringing an open review to the front', () => {
  const raise: string = buildRaiseScript();

  it('only ever acts on the window titled exactly Doppelgeist', () => {
    expect(raise).toContain("$title = 'Doppelgeist'");
    expect(raise).toContain('t == title');
    expect(raise).toContain("$suffix = ''");
  });

  it('restores a minimized window, and leaves a maximized one maximized', () => {
    // SW_RESTORE on a maximized window would shrink it, so it is only sent when minimized.
    expect(raise).toMatch(/IsIconic\(\$h\)\) \{ \[void\]\[DoppelRaise\]::ShowWindow\(\$h, 9\)/);
  });

  it('raises it for a moment only, so it does not stay over everything', () => {
    const top = raise.indexOf('[IntPtr](-1)');
    const notTop = raise.indexOf('[IntPtr](-2)');
    expect(top).toBeGreaterThan(0);
    expect(notTop).toBeGreaterThan(top);
  });
});

describe('bringing the IDE to the front after a request is sent to Kiro', () => {
  const raise: string = buildRaiseScript({ suffix: ' - Kiro', contains: "O'Brien shop", processes: ['Kiro'] });

  it('looks for the IDE window of this workspace, not a window titled Doppelgeist', () => {
    expect(raise).toContain("$title = ''");
    expect(raise).toContain("$suffix = ' - Kiro'");
    expect(raise).toContain("$contains = 'O''Brien shop'"); // quoted for PowerShell
    expect(raise).toContain("Get-Process 'Kiro'");
    expect(raise).toContain('t.EndsWith(suffix) && t.Contains(contains)');
  });
});
