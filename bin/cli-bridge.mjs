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
import { join, resolve } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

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
  [StructLayout(LayoutKind.Sequential)] struct COORD { public short X; public short Y; }
  [StructLayout(LayoutKind.Sequential)] struct CSBI { public COORD Size; public COORD Cursor; public ushort Attr; public short Left; public short Top; public short Right; public short Bottom; public COORD Max; }
  [DllImport("kernel32.dll")] static extern bool GetConsoleScreenBufferInfo(IntPtr h, out CSBI info);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool ReadConsoleOutputCharacter(IntPtr h, char[] buf, uint len, COORD at, out uint read);
  // What the console shows right now, one line per row of its window: how to tell a CLI that
  // waits for a person (a trust question) from one that waits for a request.
  public static string Screen(int pid) {
    FreeConsole();
    if (!AttachConsole(pid)) return null;
    try {
      IntPtr h = CreateFile("CONOUT$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
      if (h == (IntPtr)(-1)) return null;
      try {
        CSBI info;
        if (!GetConsoleScreenBufferInfo(h, out info)) return null;
        int width = info.Right - info.Left + 1;
        var sb = new System.Text.StringBuilder();
        for (short y = info.Top; y <= info.Bottom; y++) {
          var row = new char[width]; uint n;
          if (!ReadConsoleOutputCharacter(h, row, (uint)width, new COORD { X = info.Left, Y = y }, out n)) break;
          sb.Append(new string(row, 0, (int)n).TrimEnd()).Append('\n');
        }
        return sb.ToString();
      } finally { CloseHandle(h); }
    } finally { FreeConsole(); }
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
      // In pieces of 200 characters, a moment apart, Enter only after the last: one write of a
      // long request (the drift update, 2,000 characters and more) was refused by the console a
      // Kiro CLI runs in under Windows Terminal, while the map request, a few hundred, went in.
      int total = 0;
      var all = recs.ToArray();
      for (int at = 0; at < all.Length; at += 400) {
        int n = Math.Min(400, all.Length - at);
        var part = new KEY[n];
        Array.Copy(all, at, part, 0, n);
        int written;
        if (!WriteConsoleInput(h, part, n, out written)) { int e = Marshal.GetLastWin32Error(); CloseHandle(h); return "write failed " + e + " after " + total + " of " + all.Length; }
        total += written;
        System.Threading.Thread.Sleep(30);
      }
      CloseHandle(h);
      if (raise) Raise(GetConsoleWindow());
      return "ok " + total;
    } finally { FreeConsole(); }
  }
}`;

function powershell(script, timeout = 15_000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
    { encoding: 'utf8', windowsHide: true, timeout });
}

/** The same without holding up the caller: `{ status, stdout }`, status 0 on success. */
function powershellAsync(script, timeout = 15_000) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((done) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { encoding: 'utf8', windowsHide: true, timeout }, (err, stdout) => done({ status: err ? 1 : 0, stdout: stdout ?? '' }));
  });
}

const withBridge = (body) => `
Add-Type -TypeDefinition @'
${CSHARP}
'@
${body}`;

const norm = (p) => resolve(p).replace(/[\\/]+$/, '').toLowerCase();

const SHELLS = { 'cmd.exe': 'Command Prompt', 'powershell.exe': 'PowerShell', 'pwsh.exe': 'PowerShell', 'bash.exe': 'Git Bash', 'wsl.exe': 'WSL' };
const HOSTS = { 'Kiro.exe': "a terminal in Kiro", 'Code.exe': 'a terminal in VS Code', 'WindowsTerminal.exe': 'Windows Terminal', 'OpenConsole.exe': 'Windows Terminal' };

/**
 * How a person recognises one CLI among their windows: "Kiro CLI in Command Prompt, started
 * 16:15", "… in a terminal in Kiro, started 16:00 by Doppelgeist". The process id goes last, for
 * when two look alike.
 */
export function labelOf({ pid, started, startedBy, shell, host }) {
  const where = HOSTS[host] ? `${SHELLS[shell] ?? shell.replace(/\.exe$/i, '')} in ${HOSTS[host]}` : (SHELLS[shell] ?? (shell ? shell.replace(/\.exe$/i, '') : 'a console'));
  const at = new Date(started);
  const time = Number.isNaN(at.getTime()) ? '' : `, started ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return `Kiro CLI in ${where}${time}${startedBy === 'doppel' ? ' by Doppelgeist' : ''} (process ${pid})`;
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
  $by = if ($p.CommandLine -match 'Doppel(geist)? blocks|Update the platform') { 'doppel' } else { 'person' }
  # Where it runs: the shell it was typed into, and the first window host above that.
  $shell = if ($parent) { $parent.Name } else { '' }
  $host_ = ''; $up = $parent
  for ($i = 0; $i -lt 6 -and $up; $i++) {
    if ($up.Name -match '^(Kiro|Code|WindowsTerminal|OpenConsole)\\.exe$') { $host_ = $up.Name; break }
    $up = $byId[[int]$up.ParentProcessId]
  }
  $trust = if ($p.CommandLine -match '--trust-all-tools|\s-a(\s|$)') { '1' } else { '0' }
  '{0}|{1}|{2}|{3}|{4}|{5}|{6}' -f $p.ProcessId, $p.CreationDate.ToString('o'), $by, $shell, $host_, $trust, $cwd
}`;

/** The CLIs of the script's output that run in `root`, the person's own first, then the newest. */
function clisIn(stdout, root) {
  const want = norm(root);
  return stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [pid, started, by, shell, host, trust, ...rest] = l.split('|');
    const c = { pid: Number(pid), started, startedBy: by, shell, host, trusted: trust === '1', cwd: rest.join('|') };
    return { ...c, label: labelOf(c) };
  }).filter((c) => c.pid && c.cwd && (norm(c.cwd) === want || norm(c.cwd).startsWith(`${want}\\`)))
    // One the person started beats one Doppelgeist started with a request; then the newest.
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
[KiroBridge]::Type(${Number(pid)}, $text, $${raise ? 'true' : 'false'})`, 45_000);
  const ok = r.status === 0 && /^ok\b/m.test(r.stdout ?? '');
  lastTypeError = ok ? '' : r.status === null ? 'timed out' : String(r.stdout || r.stderr || `exit ${r.status}`).trim().slice(0, 200);
  return ok;
}
/** Why the last typing failed, for the log: the bridge's own words ("write failed 8 after 400 of 4200", "timed out"). */
export let lastTypeError = '';

/** The text on the console of process `pid` right now, or null when it could not be read. */
export async function screenOf(pid) {
  if (process.platform !== 'win32') return null;
  const r = await powershellAsync(withBridge("$s = [KiroBridge]::Screen(" + Number(pid) + ")\nif ($s -ne $null) { 'SCREEN'; $s }"));
  return r.status === 0 && /^SCREEN/.test(r.stdout) ? r.stdout.replace(/^SCREEN\r?\n/, '') : null;
}

// A trust question the CLI asks before it takes a first message in a folder: a sentence that asks
// it, or the two answers listed. Typed into, it would swallow the request (or answer for the person).
const TRUST_ASKED = /\b(?:do you|would you like to|want to|please)\s+trust\b|\btrust (?:this|the|these)\b[^\n]*\b(?:folder|workspace|directory|project|files?|repo(?:sitory)?)\b|\bi trust\b[^\n]*\b(?:folder|workspace|authors?)\b|trust[^\n]*[\[(]y\/n[\])]/i;
const TRUST_OPTION = /^[\s>❯›*•\-\d.)\]]*(?:yes,?\s*)?(?:i\s+)?trust\b/im;
const TRUST_REFUSAL = /^[\s>❯›*•\-\d.)\]]*(?:(?:no,?\s*)?(?:don'?t|do not|not)\s+trust\b|(?:no|exit|cancel|quit)\b)/im;

/**
 * Whether the CLI whose console shows `screen` can take a request now: `{ waiting: false }`, or
 * `{ waiting: 'trust' | 'starting' }` when it waits for the person to answer a trust question, or
 * has not drawn anything yet. A console that could not be read (`screen` null) counts as ready, as
 * does a blank one on a CLI older than `startupMs`: a guess that blocks every request is worse
 * than one that sometimes types too early.
 */
export function cliState(screen, ageMs = Infinity, startupMs = 30_000) {
  if (screen == null) return { waiting: false };
  if (TRUST_ASKED.test(screen) || (TRUST_OPTION.test(screen) && TRUST_REFUSAL.test(screen))) return { waiting: 'trust' };
  if (!screen.trim() && ageMs < startupMs) return { waiting: 'starting' };
  // Only the bottom of the window says what the CLI is doing now: higher up is the conversation so far.
  const bottom = screen.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-12).join('\n');
  if (APPROVAL_ASKED.test(bottom)) return { waiting: 'approval' };
  if (WORKING.test(bottom) && !IDLE.test(bottom)) return { waiting: 'busy' };
  // A CLI just started draws its banner and loads its tools before it reads a key: typed into then,
  // the request was lost (the drift update sent five seconds after the window opened, the CLI left
  // empty). While young it is ready only at its prompt; an older one keeps the lenient guess.
  if (ageMs < startupMs && !IDLE.test(bottom)) return { waiting: 'starting' };
  return { waiting: false };
}

// A step Kiro waits to have approved (a command to run, a file to write). Typed into, the request
// answers that question and is gone: found on the drone controller, where a map request after a
// clean-up approved a 22-minute-old shell command instead, and the old task wrote into the clean folder.
const APPROVAL_ASKED = /\[y\/n(?:\/t)?\]|\b(?:allow|approve|run|trust) this (?:action|command|tool|step)\b|\brequires? (?:your )?(?:approval|permission)\b|\bdo you want to (?:run|allow|proceed|continue)\b|\bwaiting for (?:your )?(?:approval|permission)\b/i;
// Kiro at work on a turn: typed text then steers that turn instead of starting the next one.
const WORKING = /\bKiro is working\b|\bType to steer\b|\(esc to cancel\)/i;
// The prompt of a CLI waiting for the next request.
const IDLE = /\bask a question or describe a task\b/i;

/** Why a CLI took nothing, in words for the reviewer. */
export function notReadyText(why) {
  return why === 'trust' ? 'is asking whether to trust this folder'
    : why === 'approval' ? 'is waiting for you to approve a step of an earlier request (a command or a file write)'
      : why === 'busy' ? 'is still working on an earlier request'
        : 'is still starting';
}

/** The whole sentence: which CLI, why it took nothing, and what to do. Nothing was typed into it. */
export function notReadyHint(label, why) {
  const next = why === 'busy' ? 'Let it finish, or stop it with Esc in its window, then ask again.'
    : why === 'approval' ? 'Answer it in its window (or stop it with Esc), then ask again.'
      : 'Answer it in its window, then ask again.';
  return `${label ?? 'The Kiro CLI'} ${notReadyText(why)}, so nothing was typed into it. ${next}`;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * The request typed into the Kiro CLI running in this project: the one the person picked
 * (`pid`), else their own first. Returns the CLI that took it, or null when none would.
 *
 * A CLI only started, or showing its trust question for a folder, is not typed into: the request
 * would be lost there. It is held, the CLI's window brought forward so the person sees the
 * question, and typed once the CLI is at its prompt. After `waitMs` it is not typed at all and
 * the result is that CLI with `notReady` set to why (`'trust'` or `'starting'`).
 *
 * `io` is for tests: `find`, `read` (a console's text), `type`, `show`, and the clock.
 */
export async function sendToRunningCli(root, text, pid, raise = true, { waitMs = 180_000, everyMs = 2000, io = {} } = {}) {
  const { find = findClisAsync, read = screenOf, type = typeInto, show = showCliAsync, now = Date.now } = io;
  const clis = await find(root);
  const picked = clis.filter((c) => c.pid === Number(pid));
  const order = picked.length ? picked : clis;
  const began = now();
  let shown = false;
  for (;;) {
    let blocked = null;
    let refused = null;
    for (const cli of order) {
      const age = now() - new Date(cli.started).getTime();
      const state = cliState(await read(cli.pid), Number.isFinite(age) ? age : Infinity);
      if (!state.waiting) {
        if (type(cli.pid, text, raise)) return cli;
        refused ??= cli;
        // A window just opened may not take keys yet: tried again, not given up on (given up on, the
        // drift update went to a second CLI started inside the IDE, the window left empty).
        if (Number.isFinite(age) && age < 60_000) blocked ??= { cli, why: 'starting' };
      } else blocked ??= { cli, why: state.waiting };
    }
    // A CLI there and ready that would not take the keys: said so (`failed`), so the caller does not
    // open another window as if none were running (the second CLI after Start, the request in neither).
    if (!blocked) return refused ? { ...refused, failed: lastTypeError || 'the console took no keys' } : null;
    if (now() - began >= waitMs) return { ...blocked.cli, notReady: blocked.why };
    if (!shown) { shown = true; await show(blocked.cli.pid); }
    await sleep(everyMs);
  }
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

/** The same without holding up the caller. */
export async function showCliAsync(pid) {
  if (process.platform !== 'win32') return false;
  const r = await powershellAsync(withBridge(`[KiroBridge]::Show(${Number(pid)})`));
  return r.status === 0 && /^ok/m.test(r.stdout);
}

/**
 * Auto approve: a Kiro CLI Doppelgeist starts uses its tools without asking. Set when the CLI starts;
 * a CLI started by hand keeps what it was started with. All its tools: a list of them
 * (--trust-tools=fs_read,fs_write,execute_bash,shell,@doppel-drift, as the DoppelEval runs pass it)
 * is read by the Kiro CLI only with --no-interactive; in a window, v3 (3.8) asked before "Run Command"
 * all the same, during Generate….
 */
export const TRUST_TOOLS = '--trust-all-tools';
const trustPath = (root) => join(root, '.doppel', 'cli-trust.json');
/** Whether Kiro works without asking in a CLI Doppelgeist starts: on unless the person turned it off. */
export function cliTrust(root) {
  try { return JSON.parse(readFileSync(trustPath(root), 'utf8')).on !== false; } catch { return true; }
}
export function setCliTrust(root, on) {
  mkdirSync(join(root, '.doppel'), { recursive: true });
  writeFileSync(trustPath(root), `${JSON.stringify({ on: !!on })}
`);
}
