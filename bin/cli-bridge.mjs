/**
 * Reaching the Kiro CLI a person already has open, wherever it runs.
 *
 * The IDE knows only its own terminals, so "send to Kiro" used to land in a CLI inside the IDE
 * while the person was talking to one in a Command Prompt window of their own. Windows itself
 * knows every console: which `kiro-cli` processes are running, which folder each was started
 * in, and how to put keystrokes into a console's input as if they were typed there. So the
 * request is typed into the CLI that runs in this project, in whatever window that is.
 *
 * Windows only (PowerShell with a little C#); elsewhere `findClis` finds nothing and the caller
 * falls back to the IDE. Nothing here is ever shell-quoted: the request travels base64-encoded.
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

/**
 * The C# both scripts share: a process's current directory, read from its PEB (Windows keeps it
 * nowhere else another process can see), and typing into a console it attaches to.
 */
const CSHARP = String.raw`
using System;
using System.Runtime.InteropServices;
public static class KiroBridge {
  [StructLayout(LayoutKind.Sequential)] struct PBI { public IntPtr r1; public IntPtr Peb; public IntPtr r2a; public IntPtr r2b; public IntPtr Pid; public IntPtr r3; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, ref PBI pbi, int len, out int ret);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, int size, out IntPtr read);
  public static string Cwd(int pid) {
    IntPtr h = OpenProcess(0x0410, false, pid); // QUERY_INFORMATION | VM_READ
    if (h == IntPtr.Zero) return null;
    try {
      var pbi = new PBI(); int ret;
      if (NtQueryInformationProcess(h, 0, ref pbi, Marshal.SizeOf(pbi), out ret) != 0) return null;
      var b8 = new byte[8]; IntPtr n;
      if (!ReadProcessMemory(h, pbi.Peb + 0x20, b8, 8, out n)) return null;
      var pp = (IntPtr)BitConverter.ToInt64(b8, 0);            // RTL_USER_PROCESS_PARAMETERS
      var us = new byte[16];
      if (!ReadProcessMemory(h, pp + 0x38, us, 16, out n)) return null; // CurrentDirectory.DosPath
      int len = BitConverter.ToUInt16(us, 0);
      var buf = (IntPtr)BitConverter.ToInt64(us, 8);
      var s = new byte[len];
      if (!ReadProcessMemory(h, buf, s, len, out n)) return null;
      return System.Text.Encoding.Unicode.GetString(s);
    } finally { CloseHandle(h); }
  }

  [StructLayout(LayoutKind.Explicit, CharSet = CharSet.Unicode)] struct KEY {
    [FieldOffset(0)] public ushort Type; [FieldOffset(4)] public int Down; [FieldOffset(8)] public ushort Repeat;
    [FieldOffset(10)] public ushort Vk; [FieldOffset(12)] public ushort Scan; [FieldOffset(14)] public char Ch; [FieldOffset(16)] public uint State;
  }
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll")] static extern bool AttachConsole(int pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr sec, uint disp, uint flags, IntPtr tmpl);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool WriteConsoleInput(IntPtr h, KEY[] recs, int n, out int written);
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  // The console's window in front, the way extension/window.js raises the review: restored if
  // minimized, topmost for an instant, and Alt pressed so Windows hands over the foreground.
  static void Raise(IntPtr w) {
    if (w == IntPtr.Zero) return;
    if (IsIconic(w)) ShowWindow(w, 9);
    SetWindowPos(w, (IntPtr)(-1), 0, 0, 0, 0, 0x43);
    SetWindowPos(w, (IntPtr)(-2), 0, 0, 0, 0, 0x43);
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(w);
  }
  public static string Type(int pid, string text) {
    FreeConsole();
    if (!AttachConsole(pid)) return "attach failed " + Marshal.GetLastWin32Error();
    try {
      IntPtr h = CreateFile("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
      if (h == (IntPtr)(-1)) return "no console input";
      var recs = new System.Collections.Generic.List<KEY>();
      foreach (char c in text + "\r") {
        ushort vk = (ushort)(c == '\r' ? 0x0D : 0);
        recs.Add(new KEY { Type = 1, Down = 1, Repeat = 1, Vk = vk, Ch = c });
        recs.Add(new KEY { Type = 1, Down = 0, Repeat = 1, Vk = vk, Ch = c });
      }
      int written;
      bool ok = WriteConsoleInput(h, recs.ToArray(), recs.Count, out written);
      CloseHandle(h);
      if (ok) Raise(GetConsoleWindow());
      return ok ? "ok " + written : "write failed " + Marshal.GetLastWin32Error();
    } finally { FreeConsole(); }
  }
}`;

function powershell(script, timeout = 15_000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
    { encoding: 'utf8', windowsHide: true, timeout });
}

const norm = (p) => resolve(p).replace(/[\\/]+$/, '').toLowerCase();

/**
 * Kiro CLI chats running in `root` or a folder inside it, newest first: `{ pid, cwd, started }`.
 * Only the CLI a person started counts, not the helpers it starts itself (`bun.exe`, and a
 * second `kiro-cli` under it).
 */
export function findClis(root) {
  if (process.platform !== 'win32') return [];
  const r = powershell(`
Add-Type -TypeDefinition @'
${CSHARP}
'@
$all = @(Get-CimInstance Win32_Process)
$byId = @{}; foreach ($p in $all) { $byId[[int]$p.ProcessId] = $p }
foreach ($p in $all) {
  if ($p.Name -ne 'kiro-cli.exe' -or $p.CommandLine -notmatch '\\bchat\\b' -or $p.CommandLine -match 'windows-kas-process') { continue }
  $parent = $byId[[int]$p.ParentProcessId]
  if ($parent -and ($parent.Name -eq 'bun.exe' -or $parent.Name -eq 'kiro-cli.exe')) { continue }
  $cwd = [KiroBridge]::Cwd([int]$p.ProcessId)
  $by = if ($p.CommandLine -match 'Doppel blocks|Update the platform') { 'doppel' } else { 'person' }
  '{0}|{1}|{2}|{3}' -f $p.ProcessId, $p.CreationDate.ToString('o'), $by, $cwd
}`);
  if (r.status !== 0 || !r.stdout) return [];
  const want = norm(root);
  return r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [pid, started, by, ...rest] = l.split('|');
    return { pid: Number(pid), started, startedBy: by, cwd: rest.join('|') };
  }).filter((c) => c.pid && c.cwd && (norm(c.cwd) === want || norm(c.cwd).startsWith(`${want}\\`)))
    // One the person started beats one Doppel started with a request; then the newest.
    .sort((a, b) => Number(a.startedBy === 'doppel') - Number(b.startedBy === 'doppel') || b.started.localeCompare(a.started));
}

/** Types `text` and Enter into the console of process `pid`. True when the console took it. */
export function typeInto(pid, text) {
  if (process.platform !== 'win32') return false;
  const b64 = Buffer.from(String(text).replace(/[\r\n]+/g, ' '), 'utf8').toString('base64');
  const r = powershell(`
Add-Type -TypeDefinition @'
${CSHARP}
'@
$text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
[KiroBridge]::Type(${Number(pid)}, $text)`);
  return r.status === 0 && /^ok\b/m.test(r.stdout ?? '');
}

/**
 * The request typed into the Kiro CLI running in this project, the person's own first.
 * Returns the CLI that took it, or null when there is none (or none would take it).
 */
export function sendToRunningCli(root, text) {
  for (const cli of findClis(root)) if (typeInto(cli.pid, text)) return cli;
  return null;
}
