/**
 * Making the review window big.
 *
 * Edge cannot be told to open an app window full size when it is already running. A launch
 * is handed to the running instance, which opens an ordinary-sized window and ignores
 * `--start-maximized` and `--start-fullscreen` — both were tried against a real profile, and
 * only a brand-new profile (its own process) honoured them. A new profile is the obvious way
 * round that, and it is the wrong one: Edge signs every new profile in to the Windows work
 * account by itself and answers with a "we are now syncing your browsing data" dialog, and
 * turning off every sign-in feature it names did not stop that.
 *
 * So the window is opened in the person's own profile, and then asked to resize through
 * Windows. A window is found by its title — the page's title is exactly "Doppelgeist", while an
 * ordinary browser window always carries a " - Microsoft Edge" suffix — which keeps this from
 * ever touching the person's other windows.
 *
 * Windows only. Elsewhere the launch flags are all there is, and they do what they can.
 *
 * Kept free of anything from the IDE so it can be run and tested on its own.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/** The page's own title; app-mode windows show exactly this and nothing more. */
const TITLE = 'Doppelgeist';

/**
 * 'window' (the default): a window of exactly WINDOW_SIZE, for recording: where it was last left,
 * or centred the first time.
 * 'fullscreen' is guarded, because F11 is a toggle. 'maximized' and 'normal' are kept for scripts.
 */
const MODES = ['window', 'fullscreen', 'maximized', 'normal'];
/** The review window's size, in screen pixels as seen (no invisible border): a recording's 1080p. */
const WINDOW_SIZE = { w: 1920, h: 1080 };

/**
 * The PowerShell that finds the window and resizes it.
 *
 * Fullscreen is the awkward one. F11 TOGGLES, and Edge restores whatever state a window was
 * closed in, so pressing it on a window that already opened fullscreen would take it out.
 * It is also delivered to whichever window has focus, which could be the IDE. So it is only
 * sent when the window is not already covering the screen, and only once that window really
 * is the one in front.
 *
 * In window mode, `at` is where the window was last left ({x, y}, its visible top left in screen
 * pixels), and `saveTo` the file to keep that in: once placed, the window is watched until it
 * closes, and wherever it is moved to is written there. Only the position: the size stays fixed.
 */
function buildScript(mode, opts = {}) {
  const at = opts.at && Number.isFinite(opts.at.x) && Number.isFinite(opts.at.y)
    ? { x: Math.round(opts.at.x), y: Math.round(opts.at.y) } : null;
  const saveTo = mode === 'window' && opts.saveTo ? String(opts.saveTo).replace(/'/g, "''") : '';
  return `
$mode = '${mode}'
$title = '${TITLE}'
$rw = ${WINDOW_SIZE.w}; $rh = ${WINDOW_SIZE.h}
$hasAt = $${at ? 'true' : 'false'}; $atX = ${at ? at.x : 0}; $atY = ${at ? at.y : 0}
$saveTo = '${saveTo}'
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class Doppelgeist {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint param, out RECT r, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool repaint);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  // Screen pixels as they are, the units the page reported its window in (CSS pixels times its
  // pixel ratio): unaware of the display's scaling, Windows would scale every number again.
  public static void PixelsAsTheyAre() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { }
    try { SetProcessDPIAware(); } catch { }
  }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
  // The window as seen, without the invisible resize border Windows counts round it: what the page
  // measures, and so what was saved. Moved by GetWindowRect's numbers instead, it came back that
  // border smaller and further in each time.
  public static RECT Visible(IntPtr h) {
    RECT r;
    if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(h, out r);
    return r;
  }
  public static RECT WorkArea() { RECT w; SystemParametersInfo(0x30, 0, out w, 0); return w; }
  // The work area of the screen at x, y, or of the nearest one when that screen is gone (a laptop
  // taken off its second monitor), so a remembered place can never put the window out of sight.
  public static RECT WorkAreaAt(int x, int y) {
    POINT p; p.X = x; p.Y = y;
    MONITORINFO i = new MONITORINFO(); i.Size = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromPoint(p, 2), ref i)) return WorkArea();
    return i.Work;
  }
  public static bool AtRect(IntPtr h, int x, int y, int w, int ht) {
    RECT r = Visible(h);
    return Math.Abs(r.L - x) <= 2 && Math.Abs(r.T - y) <= 2 && Math.Abs((r.R - r.L) - w) <= 2 && Math.Abs((r.B - r.T) - ht) <= 2;
  }
  // Seen at x, y, w by ht: the invisible border added back for MoveWindow.
  public static void MoveTo(IntPtr h, int x, int y, int w, int ht) {
    RECT o; GetWindowRect(h, out o);
    RECT v = Visible(h);
    int dl = v.L - o.L, dt = v.T - o.T, dr = o.R - v.R, db = o.B - v.B;
    MoveWindow(h, x - dl, y - dt, w + dl + dr, ht + dt + db, true);
  }
  public static List<IntPtr> Find(string title, uint[] pids) {
    var found = new List<IntPtr>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      if (sb.ToString() != title) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) >= 0) found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // Whether the window fills the screen apart from the taskbar. IsZoomed is not asked: Edge
  // can open a window at exactly this size while Windows still says it is not maximized,
  // and trusting IsZoomed made the loop keep "maximizing" a window that was already there.
  public static bool FillsWorkArea(IntPtr h) {
    RECT w; SystemParametersInfo(0x30, 0, out w, 0);
    RECT r; GetWindowRect(h, out r);
    return (r.R - r.L) >= (w.R - w.L) && (r.B - r.T) >= (w.B - w.T);
  }
  public static bool CoversScreen(IntPtr h) {
    RECT r; GetWindowRect(h, out r);
    return (r.R - r.L) >= GetSystemMetrics(0) && (r.B - r.T) >= GetSystemMetrics(1);
  }
}
"@
$rx = 0; $ry = 0
if ($mode -eq 'window') {
  # Real screen pixels, so 1920 by 1080 is that many on the screen whatever its scaling. Where it
  # was last left, kept inside that screen less the taskbar; the first time, centred in it. Either
  # way from the top left corner when the screen is smaller.
  [Doppelgeist]::PixelsAsTheyAre()
  if ($hasAt) {
    $wa = [Doppelgeist]::WorkAreaAt($atX + 40, $atY + 40)
    $rx = [Math]::Max($wa.L, [Math]::Min($atX, $wa.R - $rw))
    $ry = [Math]::Max($wa.T, [Math]::Min($atY, $wa.B - $rh))
  } else {
    $wa = [Doppelgeist]::WorkArea()
    $rx = $wa.L + [Math]::Max(0, [int](($wa.R - $wa.L - $rw) / 2))
    $ry = $wa.T + [Math]::Max(0, [int](($wa.B - $wa.T - $rh) / 2))
  }
}
# Sized within a few seconds, then let go: past that, a resize is the person's own.
$deadline = (Get-Date).AddSeconds($(if ($mode -eq 'window') { 8 } else { 20 }))
$stable = 0
$f11 = 0
while ((Get-Date) -lt $deadline -and $stable -lt 3) {
  $pids = [uint32[]]@(Get-Process msedge -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  $wins = [Doppelgeist]::Find($title, $pids)
  if (-not $wins.Count) { $stable = 0; Start-Sleep -Milliseconds 300; continue }

  # Edge applies the window state it saved last time a moment AFTER the window appears, and
  # that overrides a resize sent too early. One message is therefore not enough: keep
  # checking until the window really is in the state asked for, and stop once it has stayed
  # there. Asking for maximized again is harmless; asking for fullscreen again is not, so
  # that one is rationed.
  $settled = $true
  foreach ($h in $wins) {
    if ($mode -eq 'window' -and -not [Doppelgeist]::AtRect($h, $rx, $ry, $rw, $rh)) {
      # Out of maximized first (SW_RESTORE), or the move would only change its restored size.
      if ([Doppelgeist]::IsZoomed($h)) { [void][Doppelgeist]::ShowWindow($h, 9) }
      [Doppelgeist]::MoveTo($h, $rx, $ry, $rw, $rh)
      $settled = $false
    }
    elseif ($mode -eq 'maximized' -and -not [Doppelgeist]::FillsWorkArea($h)) {
      # WM_SYSCOMMAND / SC_MAXIMIZE
      [void][Doppelgeist]::PostMessage($h, 0x112, [IntPtr]0xF030, [IntPtr]::Zero)
      $settled = $false
    }
    elseif ($mode -eq 'fullscreen' -and -not [Doppelgeist]::CoversScreen($h)) {
      $settled = $false
      if ($f11 -lt 3) {
        [void][Doppelgeist]::SetForegroundWindow($h)
        for ($i = 0; $i -lt 10 -and [Doppelgeist]::GetForegroundWindow() -ne $h; $i++) { Start-Sleep -Milliseconds 150 }
        # Only press F11 if this really is the window in front; otherwise it would go to
        # whatever is, and the IDE has an F11 of its own.
        if ([Doppelgeist]::GetForegroundWindow() -eq $h) {
          Add-Type -AssemblyName System.Windows.Forms
          [System.Windows.Forms.SendKeys]::SendWait('{F11}')
          $f11++
          Start-Sleep -Milliseconds 900
        }
      }
    }
  }
  if ($settled) { $stable++ } else { $stable = 0 }
  Start-Sleep -Milliseconds 500
}
# Then, in window mode, remember where it is left: checked every second until the window closes,
# written only when it moved, and never while maximized or minimized, which say nothing about
# where the 1920 by 1080 window belongs.
if ($saveTo -and $wins -and $wins.Count) {
  $h = $wins[0]
  $lastX = $rx; $lastY = $ry
  $until = (Get-Date).AddHours(24)
  while ([Doppelgeist]::IsWindow($h) -and (Get-Date) -lt $until) {
    Start-Sleep -Milliseconds 1000
    if (-not [Doppelgeist]::IsWindow($h)) { break }
    if ([Doppelgeist]::IsZoomed($h) -or [Doppelgeist]::IsIconic($h)) { continue }
    $v = [Doppelgeist]::Visible($h)
    if ($v.L -eq $lastX -and $v.T -eq $lastY) { continue }
    $lastX = $v.L; $lastY = $v.T
    try { Set-Content -LiteralPath $saveTo -Value ('{"x":' + $v.L + ',"y":' + $v.T + '}') -Encoding ascii } catch { }
  }
}
`;
}

/** Where the window was last left, from the file `fitWindow` keeps it in; null when there is none. */
function savedPlace(file) {
  try {
    const at = JSON.parse(fs.readFileSync(file, 'utf8'));
    return at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : null;
  } catch {
    return null;
  }
}

/**
 * Resizes the review window once it appears. Fire and forget: it is a nicety, never a blocker.
 * With `remember`, a file, window mode opens where the window was last left and keeps it there.
 */
function fitWindow(mode, log, remember) {
  if (process.platform !== 'win32' || !MODES.includes(mode) || mode === 'normal') return false;
  try {
    let opts = {};
    if (mode === 'window' && remember) {
      try { fs.mkdirSync(path.dirname(remember), { recursive: true }); } catch { /* written next time, then */ }
      opts = { at: savedPlace(remember), saveTo: remember };
    }
    const encoded = Buffer.from(buildScript(mode, opts), 'utf16le').toString('base64');
    // NOT detached. A detached process on Windows gets no console at all, and PowerShell
    // then fails without a word — the window just never resized, which looked like Edge
    // ignoring the request. Attached but hidden works, and unref() still lets the IDE exit.
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      stdio: 'ignore', windowsHide: true,
    }).unref();
    return true;
  } catch (err) {
    if (log) log(`window: could not resize (${err && err.message ? err.message : err})`);
    return false;
  }
}

/**
 * The PowerShell that brings an open review window in front of everything else.
 *
 * Windows does not let a background process take the foreground: SetForegroundWindow from
 * here would only flash the taskbar button. Two things get round that without stealing more
 * than the one window. A press of Alt counts as input, which Windows accepts as permission to
 * hand over the foreground; and making the window topmost for an instant raises it above the
 * other windows even if Windows still refuses focus. It is unmade topmost straight away, so
 * the review does not then sit over everything for good. A minimized window is restored first.
 *
 * Same exact-title rule as the resize: a person's other browser windows are never touched.
 *
 * With a `target`, the IDE's own window instead, after Doppelgeist hands Kiro a request: one whose
 * title ends with `suffix` (" - Kiro") and names the workspace, owned by one of `processes`.
 */
function buildRaiseScript(target) {
  const q = (s) => String(s).replace(/'/g, "''");
  const title = target ? '' : TITLE;
  const suffix = target ? target.suffix || '' : '';
  const contains = target ? target.contains || '' : '';
  const processes = target && target.processes && target.processes.length ? target.processes : ['msedge', 'chrome'];
  return `
$title = '${q(title)}'
$suffix = '${q(suffix)}'
$contains = '${q(contains)}'
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class DoppelRaise {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static List<IntPtr> Find(string title, string suffix, string contains, uint[] pids) {
    var found = new List<IntPtr>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      var t = sb.ToString();
      bool match = title.Length > 0 ? t == title : t.EndsWith(suffix) && t.Contains(contains);
      if (!match) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) >= 0) found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$pids = [uint32[]]@(Get-Process ${processes.map((p) => `'${q(p)}'`).join(', ')} -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
foreach ($h in [DoppelRaise]::Find($title, $suffix, $contains, $pids)) {
  # SW_RESTORE, only when minimized: restoring a maximized window would un-maximize it.
  if ([DoppelRaise]::IsIconic($h)) { [void][DoppelRaise]::ShowWindow($h, 9) }
  # HWND_TOPMOST then HWND_NOTOPMOST, with SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW.
  [void][DoppelRaise]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x43)
  [void][DoppelRaise]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x43)
  # Alt down and up: input from this process, which lets it hand over the foreground.
  [DoppelRaise]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  [DoppelRaise]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  [void][DoppelRaise]::SetForegroundWindow($h)
}
`;
}

/** Brings an open review window (or, with a `target`, the IDE's) to the front. Fire and forget, like the resize. */
function raiseWindow(log, target) {
  if (process.platform !== 'win32') return false;
  try {
    const encoded = Buffer.from(buildRaiseScript(target), 'utf16le').toString('base64');
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      stdio: 'ignore', windowsHide: true,
    }).unref();
    return true;
  } catch (err) {
    if (log) log(`window: could not bring the review to the front (${err && err.message ? err.message : err})`);
    return false;
  }
}

module.exports = { fitWindow, buildScript, savedPlace, raiseWindow, buildRaiseScript, MODES, TITLE, WINDOW_SIZE };
