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
import { execFile, spawnSync } from 'node:child_process';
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
  // The CLI's window in front without typing anything: "which one is it?" before sending.
  public static string Show(int pid) {
    FreeConsole();
    if (!AttachConsole(pid)) return "attach failed " + Marshal.GetLastWin32Error();
    try { Raise(GetConsoleWindow()); return "ok"; } finally { FreeConsole(); }
  }
  // raise: whether the console then comes to the front. Generate wants the person to watch Kiro
  // work; a request from Ghost mode is answered on the canvas, and must not take the screen.
  public static string Type(int pid, string text, bool raise) {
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
      if (ok && raise) Raise(GetConsoleWindow());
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

const SHELLS = { 'cmd.exe': 'Command Prompt', 'powershell.exe': 'PowerShell', 'pwsh.exe': 'PowerShell', 'bash.exe': 'Git Bash', 'wsl.exe': 'WSL' };
const HOSTS = { 'Kiro.exe': "a terminal in Kiro", 'Code.exe': 'a terminal in VS Code', 'WindowsTerminal.exe': 'Windows Terminal', 'OpenConsole.exe': 'Windows Terminal' };

/**
 * How a person recognises one CLI among their windows: "Kiro CLI in Command Prompt, started
 * 16:15", "… in a terminal in Kiro, started 16:00 by Doppel". The process id goes last, for
 * when two look alike.
 */
export function labelOf({ pid, started, startedBy, shell, host }) {
  const where = HOSTS[host] ? `${SHELLS[shell] ?? shell.replace(/\.exe$/i, '')} in ${HOSTS[host]}` : (SHELLS[shell] ?? (shell ? shell.replace(/\.exe$/i, '') : 'a console'));
  const at = new Date(started);
  const time = Number.isNaN(at.getTime()) ? '' : `, started ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return `Kiro CLI in ${where}${time}${startedBy === 'doppel' ? ' by Doppel' : ''} (process ${pid})`;
}

/**
 * Kiro CLI chats running in `root` or a folder inside it, newest first: `{ pid, cwd, started }`.
 * Only the CLI a person started counts, not the helpers it starts itself (`bun.exe`, and a
 * second `kiro-cli` under it).
 */
export function findClis(root) {
  if (process.platform !== 'win32') return [];
  const r = powershell(FIND_SCRIPT);
  return r.status === 0 && r.stdout ? clisIn(r.stdout, root) : [];
}

/**
 * The same, without holding up the caller: the review server answers other requests while
 * PowerShell takes its few seconds. (Asked once per redraw, the blocking form stalled it.)
 */
export function findClisAsync(root) {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const encoded = Buffer.from(FIND_SCRIPT, 'utf16le').toString('base64');
  return new Promise((done) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { encoding: 'utf8', windowsHide: true, timeout: 15_000 }, (err, stdout) => done(err || !stdout ? [] : clisIn(stdout, root)));
  });
}

const FIND_SCRIPT = `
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
  # Where it runs: the shell it was typed into, and the first window host above that.
  $shell = if ($parent) { $parent.Name } else { '' }
  $host_ = ''; $up = $parent
  for ($i = 0; $i -lt 6 -and $up; $i++) {
    if ($up.Name -match '^(Kiro|Code|WindowsTerminal|OpenConsole)\\.exe$') { $host_ = $up.Name; break }
    $up = $byId[[int]$up.ParentProcessId]
  }
  '{0}|{1}|{2}|{3}|{4}|{5}' -f $p.ProcessId, $p.CreationDate.ToString('o'), $by, $shell, $host_, $cwd
}`;

/** The CLIs of the script's output that run in `root`, the person's own first, then the newest. */
function clisIn(stdout, root) {
  const want = norm(root);
  return stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [pid, started, by, shell, host, ...rest] = l.split('|');
    const c = { pid: Number(pid), started, startedBy: by, shell, host, cwd: rest.join('|') };
    return { ...c, label: labelOf(c) };
  }).filter((c) => c.pid && c.cwd && (norm(c.cwd) === want || norm(c.cwd).startsWith(`${want}\\`)))
    // One the person started beats one Doppel started with a request; then the newest.
    .sort((a, b) => Number(a.startedBy === 'doppel') - Number(b.startedBy === 'doppel') || b.started.localeCompare(a.started));
}

/** Types `text` and Enter into the console of process `pid`, and brings it to the front unless
 *  `raise` is false. True when the console took it. */
export function typeInto(pid, text, raise = true) {
  if (process.platform !== 'win32') return false;
  const b64 = Buffer.from(String(text).replace(/[\r\n]+/g, ' '), 'utf8').toString('base64');
  const r = powershell(`
Add-Type -TypeDefinition @'
${CSHARP}
'@
$text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
[KiroBridge]::Type(${Number(pid)}, $text, $${raise ? 'true' : 'false'})`);
  return r.status === 0 && /^ok\b/m.test(r.stdout ?? '');
}

/**
 * The request typed into the Kiro CLI running in this project: the one the person picked
 * (`pid`), else their own first. Returns the CLI that took it, or null when none would.
 */
export function sendToRunningCli(root, text, pid, raise = true) {
  const clis = findClis(root);
  const picked = clis.filter((c) => c.pid === Number(pid));
  for (const cli of picked.length ? picked : clis) if (typeInto(cli.pid, text, raise)) return cli;
  return null;
}

/** Brings the console of CLI `pid` to the front, typing nothing. True when it was found. */
export function showCli(pid) {
  if (process.platform !== 'win32') return false;
  const r = powershell(`
Add-Type -TypeDefinition @'
${CSHARP}
'@
[KiroBridge]::Show(${Number(pid)})`);
  return r.status === 0 && /^ok\b/m.test(r.stdout ?? '');
}
