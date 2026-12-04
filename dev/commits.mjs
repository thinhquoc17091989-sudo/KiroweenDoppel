/**
 * Why the code moved, from git: the commits since a diagram was approved that touched each block's
 * changed files. A chat with Kiro stays on the machine it happened on; a commit message reaches the
 * whole team, whatever tool wrote the code. So when Doppelgeist finds a diagram's code changed, the
 * commits behind it go with the request to Kiro, which says per block what changed and why, citing
 * them, and they are kept with the version that comes back (dev/history.mjs), for Compare to show.
 *
 * Read at the level a team summarises at: the main line's own commits (`--first-parent`), so a
 * merged pull request is one entry, its title, not every commit on its branch. No git, or a project
 * outside one: nothing, and Doppelgeist works as before.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Commits kept per block, newest first; the rest are counted. */
export const PER_BLOCK = 20;
/** What goes to Kiro: this many per block, in this many characters in all. */
const TO_KIRO_PER_BLOCK = 8, TO_KIRO_CHARS = 1500;

function git(root, args) {
  try {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15_000, maxBuffer: 32 * 1024 * 1024 });
    return r.status === 0 ? r.stdout : null;
  } catch { return null; }
}

/** Whether commit `a` comes before commit `b` in its history (or is it). False outside git or when unknown. */
export function isAncestor(root, a, b) {
  try { return spawnSync('git', ['merge-base', '--is-ancestor', a, b], { cwd: root, windowsHide: true, timeout: 15_000 }).status === 0; } catch { return false; }
}

/** The commit checked out now, or nothing outside git. */
export const gitHead = (root) => headFromFiles(root) ?? (git(root, ['rev-parse', 'HEAD'])?.trim() || undefined);

/**
 * HEAD's commit read from .git itself (HEAD, the branch's ref, or packed-refs): no git process, which on
 * Windows cost about 50 ms each, and the code map asked for HEAD a dozen times. Anything unusual (a
 * worktree's .git file, a ref it cannot find) is left to git.
 */
function headFromFiles(root) {
  try {
    const dir = join(root, '.git');
    if (!statSync(dir).isDirectory()) return undefined;
    const head = readFileSync(join(dir, 'HEAD'), 'utf8').trim();
    if (/^[0-9a-f]{40}$/.test(head)) return head;
    const ref = /^ref: (refs\/[^\s]+)$/.exec(head)?.[1];
    if (!ref || ref.includes('..')) return undefined;
    try {
      const loose = readFileSync(join(dir, ...ref.split('/')), 'utf8').trim();
      if (/^[0-9a-f]{40}$/.test(loose)) return loose;
    } catch { /* packed */ }
    const packed = readFileSync(join(dir, 'packed-refs'), 'utf8').split(/\r?\n/).find((l) => l.endsWith(` ${ref}`));
    const sha = packed?.split(' ')[0];
    return sha && /^[0-9a-f]{40}$/.test(sha) ? sha : undefined;
  } catch { return undefined; }
}
/** Whether the project is in git at all: a new repository has no commit, and no HEAD, yet. */
export const inGit = (root) => git(root, ['rev-parse', '--git-dir']) !== null;

const RS = '\x1e', US = '\x1f';

/**
 * The main line's commits since `head` (the commit when the diagram was approved), else since
 * `since` (its time), that touched any of `files`: `{ hash, author, date, subject, body, files }`,
 * newest first, `files` only those asked about. A merged pull request is one commit here, compared
 * with the main line before it.
 */
export function commitsTouching(root, { head, since, files, to = 'HEAD' }) {
  if (!files?.length) return [];
  // A commit since rewritten (amended, rebased: the bakery's "Draw the behaviour views" kept as
  // dca6468, now 786af77) is no ancestor: counted from the commit both share, not from nothing.
  const base = head && git(root, ['merge-base', '--is-ancestor', head, to]) === null ? git(root, ['merge-base', head, to])?.trim() : undefined;
  const range = head && git(root, ['merge-base', '--is-ancestor', head, to]) !== null ? [`${head}..${to}`]
    : since ? [`--since=${since}`, to] : base ? [`${base}..${to}`] : [];
  if (!range.length) return [];
  const out = git(root, ['log', '--first-parent', '-m', '--relative', '--name-only', `--format=${RS}%H${US}%an${US}%aI${US}%s${US}%b${US}`,
    ...range, '--', ...files.slice(0, 400)]);
  if (!out) return [];
  const asked = new Set(files);
  const commits = [];
  for (const chunk of out.split(RS)) {
    if (!chunk.trim()) continue;
    const [hash, author, date, subject, body, rest] = chunk.split(US);
    if (!hash) continue;
    const touched = [...new Set((rest ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => asked.has(l)))];
    if (!touched.length) continue;
    // `-m` lists a merge once per parent; with --first-parent that is once, but a commit is kept once whatever.
    if (commits.some((c) => c.hash === hash)) continue;
    commits.push({ hash, author: author ?? '', date: date ?? '', subject: titleOf(subject ?? '', body ?? ''), body: (body ?? '').trim().slice(0, 600), files: touched });
  }
  return commits;
}

/**
 * A commit's title as a person would say it. A merged pull request's own line says only where it
 * came from ("Merge pull request #7 from ben/oversize"; GitLab: "Merge branch 'x' into 'main'"),
 * and its title is the message's first line: "PR #7: Oversize bag induction and routing".
 */
export function titleOf(subject, body) {
  const s = String(subject).trim();
  const first = String(body).trim().split(/\r?\n/)[0]?.trim() ?? '';
  if (!first) return s;
  const pr = /^Merge pull request (#\d+)/i.exec(s);
  if (pr) return `PR ${pr[1]}: ${first}`;
  if (/^Merge (branch|remote-tracking branch) /i.test(s)) return `Merged: ${first}`;
  return s;
}

/** A commit as the page or Kiro may name it: 7 to 40 hex digits, nothing an option or a range could hide in. */
export const isCommit = (x) => typeof x === 'string' && /^[0-9a-f]{7,40}$/i.test(x);
/** A path inside the project, as git prints it: never one that climbs out or starts like an option. */
export const isProjectPath = (x) => typeof x === 'string' && x.length > 0 && x.length < 400 && !x.includes('..') && !/^[\\/-]|^[a-z]:/i.test(x);

/**
 * The design and Doppelgeist's own files, which a team commits with an approval: not code, so a code
 * comparison leaves them out. Committing an approved design read as "code no block names".
 */
export const notCode = (path) => /^(\.doppel|\.kiro|architecture|drafts)\//.test(path) || /(^|\/)proposals\.md$/.test(path);

/**
 * Build output and caches committed by mistake (bakery/checkout/__pycache__/pricing.cpython-312.pyc):
 * not code anyone reviews, so a code comparison counts them apart instead of listing them first,
 * as the code map never reads them (mcp/codemap.mjs). Files the project's .gitignore names, though
 * committed, count as the same.
 */
const BUILD_DIR = /(^|\/)(node_modules|dist|build|out|target|\.venv|venv|__pycache__|\.pytest_cache|\.mypy_cache|\.gradle|coverage|\.tox|site-packages|cmake-build-[^/]*)\//;
// bin/ and obj/: a .NET or Java build's output, or a Node or Python project's own scripts, which the
// code map reads as code (mcp/codemap.mjs). Taken as build output here too, Compare never listed
// Kiro CLI bridge or Doppel CLI and setup (bin/*.mjs) while the review called both out of date.
const MAYBE_BUILD_DIR = /(^|\/)(bin|obj)\//;
const SCRIPT = /\.(m?js|cjs|m?ts|cts|py|sh|bash|ps1|psm1|rb|pl|php|bat|cmd|lua)$/i;
const BUILD_FILE = /\.(pyc|pyo|class|o|obj|so|dll|dylib|exe|a|lib|jar|war|whl|egg|map)$/i;
export const buildOutput = (path) => BUILD_DIR.test(path) || BUILD_FILE.test(path) || (MAYBE_BUILD_DIR.test(path) && !SCRIPT.test(path));
const ignoredTracked = (root) => new Set((git(root, ['ls-files', '-ci', '--exclude-standard', '-z']) ?? '').split('\0').filter(Boolean));

/** Most files and commits a code comparison lists; past these it says how many more. */
const RANGE_FILES = 1000, RANGE_COMMITS = 300;

/**
 * The code between two versions of the design (Compare's Code tab): every file that changed from
 * commit `from` to commit `to`, with its lines added and removed and how (added, modified, deleted,
 * renamed from), and the main line's commits between them with the files each touched. The page
 * maps both onto blocks by their Code patterns. With `working`, the edits not committed yet are
 * said too, for a `to` that is the code as it is now. Nothing outside git, or a commit git no
 * longer has (a rewritten history): `{ ok: false, reason }`.
 */
export function codeRange(root, from, to, { working = false } = {}) {
  if (!isCommit(from) || !isCommit(to)) return { ok: false, reason: 'not two commits' };
  if (gitHead(root) === undefined) return { ok: false, reason: 'no git' };
  for (const c of [from, to]) if (git(root, ['cat-file', '-e', `${c}^{commit}`]) === null) return { ok: false, reason: `commit ${c.slice(0, 7)} is not in this repository (history rewritten, or not pulled yet)` };
  const numstat = git(root, ['diff', '-M', '--relative', '--numstat', '-z', from, to]) ?? '';
  const status = git(root, ['diff', '-M', '--relative', '--name-status', '-z', from, to]) ?? '';
  // -z: NUL-separated, so paths with spaces or odd characters survive; a rename is "R100\0old\0new".
  const how = new Map();
  const st = status.split('\0');
  for (let i = 0; i < st.length - 1;) {
    const code = st[i++];
    if (!code) continue;
    if (code[0] === 'R' || code[0] === 'C') { const was = st[i++], now = st[i++]; how.set(now, { status: code[0], was }); }
    else how.set(st[i++], { status: code[0] });
  }
  const files = [];
  const hidden = [];
  const ignoredNow = ignoredTracked(root);
  const ns = numstat.split('\0');
  for (let i = 0; i < ns.length - 1;) {
    const head = ns[i++];
    if (!head) continue;
    const [add, del, path] = head.split('\t');
    // A rename prints "add\tdel\t" then the old and new paths as their own fields.
    const now = path || (i++, ns[i++]);
    if (notCode(now)) continue;
    if (buildOutput(now) || ignoredNow.has(now)) { hidden.push(now); continue; }
    files.push({ path: now, add: add === '-' ? null : Number(add), del: del === '-' ? null : Number(del), ...(how.get(now) ?? { status: 'M' }) });
  }
  const shown = files.slice(0, RANGE_FILES);
  const commits = commitsTouching(root, { head: from, to, files: shown.map((f) => f.path) }).slice(0, RANGE_COMMITS);
  return {
    ok: true, from, to, files: shown, moreFiles: Math.max(0, files.length - shown.length), commits, hidden: hidden.slice(0, 200),
    // The newer version's code is `to`: what came after it is "since", committed (with its commits)
    // apart from what is not committed yet. Both were called "not committed" before.
    ...(working ? { later: laterThan(root, to), uncommitted: workingStat(root, 'HEAD') } : {}),
  };
}

/** What was committed after `to`, up to the commit checked out: its files with their lines, and its commits. */
function laterThan(root, to) {
  const head = gitHead(root);
  if (!head || head.startsWith(to) || git(root, ['merge-base', '--is-ancestor', to, head]) === null) return { files: [], commits: [] };
  const files = [];
  for (const line of (git(root, ['diff', '-M', '--relative', '--numstat', '-z', to, head]) ?? '').split('\0')) {
    const [add, del, path] = line.split('\t');
    if (path && !notCode(path) && !buildOutput(path)) files.push({ path, add: add === '-' ? null : Number(add), del: del === '-' ? null : Number(del), status: 'M' });
  }
  return { files, commits: commitsTouching(root, { head: to, to: head, files: files.map((f) => f.path) }) };
}

/** The main line's commits since a time, newest first, with every file each touched (settling a build). */
export function commitsSince(root, since) {
  const out = git(root, ['log', '--first-parent', '-m', '--relative', '--name-only', `--format=${RS}%H`, `--since=${since}`]) ?? '';
  return out.split(RS).filter((c) => c.trim()).map((c) => {
    const [hash, ...rest] = c.split(/\r?\n/);
    return { hash: hash.trim(), files: rest.map((l) => l.trim()).filter(Boolean) };
  });
}

/** Every file with changes not committed: edited, or new and not ignored. */
export function dirtyFiles(root) {
  return uncommittedAll(root).filter((l) => !notCode(l));
}
/** Every file with changes not committed yet, edited or new and not ignored: two git calls for the whole project. */
export function uncommittedAll(root) {
  // One git status where the project is the repository's top (its paths are the project's): half the
  // time of the two calls below, which a project inside a bigger repository still needs (--relative).
  let top = false;
  try { top = statSync(join(root, '.git')).isDirectory(); } catch { /* not the top */ }
  if (top) {
    const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
    if (status !== null) return [...new Set(status.split('\0').filter((e) => e.length > 3).map((e) => e.slice(3)))];
  }
  const edited = git(root, ['diff', '--name-only', '--relative', 'HEAD']) ?? '';
  const added = git(root, ['ls-files', '--others', '--exclude-standard']) ?? '';
  return [...new Set(`${edited}\n${added}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))];
}

/**
 * When each file's content was last written, in ms. A file's modified time alone is not that: git
 * sets it on every checkout, clone or stash, so after one every file looked written just now, and
 * the code Kiro's waiting update had answered showed as changed after it (21t, checked out again).
 * A file with no edits since the commit checked out was written by its last commit at the latest, so
 * it gets the earlier of the two; a file with edits keeps its modified time. Outside git, the
 * modified times as they are.
 */
// Each file's last commit time, read from the log once per HEAD: the same answer until a commit moves
// it, and the log of 3000 commits was read again on every code map.
const committedTimes = new Map();
// `uncommittedNow`: what is not committed, when the caller asked git already (the code map does, once).
export function writtenTimes(root, listed, uncommittedNow = null) {
  const out = Object.fromEntries(listed.map((f) => [f.path, f.mtime]));
  const head = gitHead(root);
  const key = `${root}\0${head}`;
  let committed = head ? committedTimes.get(key) : undefined;
  if (!committed) {
    const log = git(root, ['log', '-n', '3000', '--format=%x00%ct', '--name-only', '--no-renames']);
    if (log === null) return out;
    committed = new Map();
    for (const chunk of log.split('\0').slice(1)) {
      const [when, ...paths] = chunk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const ms = Number(when) * 1000;
      for (const p of paths) if (!committed.has(p)) committed.set(p, ms);
    }
    if (head) { committedTimes.clear(); committedTimes.set(key, committed); }
  }
  const dirty = new Set(uncommittedNow ?? uncommittedAll(root));
  for (const f of listed) {
    const at = committed.get(f.path);
    if (at !== undefined && !dirty.has(f.path)) out[f.path] = Math.min(f.mtime, at);
  }
  return out;
}

/** Edits not committed since `to`, file by file with their lines: the code as it is now, past the last commit. */
function workingStat(root, to) {
  const out = [];
  const ns = (git(root, ['diff', '--relative', '--numstat', '-z', to]) ?? '').split('\0');
  for (const line of ns) { const [add, del, path] = line.split('\t'); if (path && !notCode(path) && !buildOutput(path)) out.push({ path, add: add === '-' ? null : Number(add), del: del === '-' ? null : Number(del), status: 'M' }); }
  for (const path of (git(root, ['ls-files', '--others', '--exclude-standard', '-z']) ?? '').split('\0')) {
    if (path && !notCode(path) && !buildOutput(path) && !out.some((f) => f.path === path)) out.push({ path, add: null, del: null, status: 'A' });
  }
  return out.slice(0, RANGE_FILES);
}

/**
 * One file's change from `from` to `to` (or to the files as they are now, `to` = null), as a
 * unified diff, its first `maxLines` lines: `{ ok, lines, more }`. Followed across a rename.
 */
export function fileDiff(root, from, to, path, maxLines = 300) {
  if (!isCommit(from) || (to !== null && !isCommit(to)) || !isProjectPath(path)) return { ok: false, reason: 'not a commit and a project file' };
  const out = git(root, ['diff', '-M', '--relative', '--no-color', from, ...(to ? [to] : []), '--', path]);
  if (out === null) return { ok: false, reason: 'git could not show it' };
  const lines = out.split(/\r?\n/);
  // The "diff --git", "index" and "---/+++" lines say what the header already does.
  const body = lines.slice(Math.max(0, lines.findIndex((l) => l.startsWith('@@'))));
  if (body.length && body[body.length - 1] === '') body.pop();
  return { ok: true, lines: body.slice(0, maxLines), more: Math.max(0, body.length - maxLines) };
}

/**
 * One file's change with no context lines, and its newer text: what core/code-symbols.ts reads the
 * changed functions from. `to` null: up to the file as it is now. Null when git cannot say.
 */
export function fileChange(root, from, to, path) {
  if (!isCommit(from) || (to !== null && !isCommit(to)) || !isProjectPath(path)) return null;
  const diff = git(root, ['diff', '-U0', '-M', '--relative', '--no-color', from, ...(to ? [to] : []), '--', path]);
  if (diff === null) return null;
  let text = '';
  if (to) text = git(root, ['show', `${to}:./${path}`]) ?? '';
  else { try { text = readFileSync(join(root, ...path.split('/')), 'utf8'); } catch { /* gone */ } }
  return { diff, text };
}

/** A file's text at a commit, for the editor's side-by-side diff: '' where it did not exist. */
export function fileAt(root, commit, path) {
  if (!isCommit(commit) || !isProjectPath(path)) return null;
  return git(root, ['show', `${commit}:./${path}`]) ?? '';
}

/** Which of `files` have changes not committed yet: edited, or new and not ignored. */
export function uncommitted(root, files) {
  if (!files?.length) return [];
  const list = files.slice(0, 400);
  const edited = git(root, ['diff', '--name-only', '--relative', 'HEAD', '--', ...list]) ?? '';
  const added = git(root, ['ls-files', '--others', '--exclude-standard', '--', ...list]) ?? '';
  const asked = new Set(files);
  return [...new Set(`${edited}\n${added}`.split(/\r?\n/).map((l) => l.trim()).filter((l) => asked.has(l)))];
}

/**
 * The commits behind each changed block of a diagram, since it was approved (its snapshot's commit,
 * else its time): `{ git, blocks: [{ id, name, commits, more }], uncommitted }`. `blocks` come from
 * the page with the files that changed in each.
 */
export function commitsByBlock(root, snapshot, blocks) {
  if (gitHead(root) === undefined) return { git: false, blocks: [], uncommitted: [] };
  const wanted = (blocks ?? []).map((b) => ({ id: String(b.id ?? ''), name: String(b.name ?? b.id ?? ''), files: (Array.isArray(b.files) ? b.files : []).map(String) }))
    .filter((b) => b.id && b.files.length);
  const files = [...new Set(wanted.flatMap((b) => b.files))];
  const all = commitsTouching(root, { head: snapshot?.head, since: snapshot?.at, files });
  // A block built for the version (adoptBuild): the build and what came before it are the version's code.
  const before = new Map();
  const builtBefore = (id) => {
    const h = snapshot?.built?.[id];
    if (!h || !isCommit(h)) return null;
    if (!before.has(h)) before.set(h, new Set((git(root, ['rev-list', '--first-parent', ...(snapshot?.head ? [`${snapshot.head}..${h}`] : [h])]) ?? '').split(/\r?\n/).filter(Boolean)));
    return before.get(h);
  };
  const out = wanted.map((b) => {
    const mine = new Set(b.files);
    const skip = builtBefore(b.id);
    const commits = all.filter((c) => c.files.some((f) => mine.has(f)) && !skip?.has(c.hash)).map((c) => ({ ...c, files: c.files.filter((f) => mine.has(f)) }));
    return { id: b.id, name: b.name, commits: commits.slice(0, PER_BLOCK), more: Math.max(0, commits.length - PER_BLOCK) };
  });
  return { git: true, blocks: out, uncommitted: uncommitted(root, files) };
}

/** A commit as Kiro is told it, on one line: no quotes, backticks or dollars, which the CLI would read. */
const flat = (s) => String(s ?? '').replace(/["`$\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
export const shortHash = (h) => String(h ?? '').slice(0, 7);

/**
 * Commits one after another by the same person whose titles say the same thing ("Signal DB: DBC 2.23",
 * "Signal DB: DBC 2.24"), each run newest first: told as one, so twenty of them do not crowd out the
 * one commit that matters. Titles are alike when they share most of their start.
 */
export function runsOf(commits) {
  const alike = (a, b) => {
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n >= 8 && n >= 0.6 * Math.min(a.length, b.length);
  };
  const runs = [];
  for (const c of commits) {
    const last = runs[runs.length - 1];
    if (last && last[0].author === c.author && alike(last[last.length - 1].subject, c.subject)) last.push(c);
    else runs.push([c]);
  }
  return runs;
}

/**
 * The commits, said to Kiro in at most TO_KIRO_CHARS: per block, the newest few by hash, author and
 * title, then how many earlier ones there are. Empty when there are none.
 */
export function commitsForKiro(found) {
  const parts = [];
  for (const b of found?.blocks ?? []) {
    if (!b.commits.length) continue;
    const runs = runsOf(b.commits);
    const said = (c) => flat(c.subject).slice(0, 90).replace(/[.\s]+$/, '');
    const shown = runs.slice(0, TO_KIRO_PER_BLOCK).map((r) => (r.length === 1
      ? `${shortHash(r[0].hash)} by ${flat(r[0].author)}: ${said(r[0])}`
      : `${r.length} commits by ${flat(r[0].author)} from ${shortHash(r[r.length - 1].hash)} to ${shortHash(r[0].hash)}: ${said(r[r.length - 1])} to ${said(r[0])}`));
    const rest = runs.slice(TO_KIRO_PER_BLOCK).reduce((n, r) => n + r.length, 0) + (b.more ?? 0);
    parts.push(`${flat(b.name)}: ${shown.join('; ')}${rest > 0 ? `; and ${rest} earlier` : ''}`);
  }
  let text = parts.length ? `Commits since it was approved, newest first. ${parts.join('. ')}.` : '';
  if (found?.uncommitted?.length) text += ` Not committed yet: ${found.uncommitted.slice(0, 6).map(flat).join(', ')}${found.uncommitted.length > 6 ? ` and ${found.uncommitted.length - 6} more` : ''}.`;
  return text.length > TO_KIRO_CHARS ? `${text.slice(0, TO_KIRO_CHARS - 1).replace(/\s+\S*$/, '')}…` : text.trim();
}

/**
 * What "Ask Kiro to update the diagram" adds when there are commits: them, and how to say the
 * change per block, citing them. Empty without commits, so the request is as it was.
 */
export const askWithCommits = (commits) => (commits
  ? ` ${commits} Read those commits (git show) for why the code changed. In publish_proposal's why, give one sentence on the whole change, then one line per changed block: what changed and why, naming the commits it rests on by hash, for example: Safety: stops when an obstacle is nearer than the braking distance (a3f9c1e, 7e20b4d).`
  : '');

/**
 * Kept until the version Kiro sends back is recorded (dev/history.mjs reads it then): per diagram
 * an update was asked for, the commits behind it. One per diagram, not one in all: updates asked
 * for one after another (one per changed diagram) come back after the last was asked, and each
 * version must get its own diagram's commits. Each person's own, like the last request.
 */
export const COMMITS_REL = '.doppel/change-commits.json';
export function noteCommits(root, diagram, found) {
  try {
    mkdirSync(join(root, '.doppel'), { recursive: true });
    const blocks = (found?.blocks ?? []).filter((b) => b.commits.length);
    const all = readCommitsNotes(root);
    all[diagram] = { at: new Date().toISOString(), blocks, uncommitted: found?.uncommitted ?? [] };
    writeFileSync(join(root, COMMITS_REL), `${JSON.stringify({ diagrams: all })}\n`);
  } catch { /* a convenience */ }
}
/** Every diagram's note: `{ [diagram]: { at, blocks, uncommitted } }`. */
export function readCommitsNotes(root) {
  try {
    const j = JSON.parse(readFileSync(join(root, COMMITS_REL), 'utf8'));
    if (j?.diagrams) return j.diagrams;
    // Written the first way, one note for one diagram.
    if (j?.diagram) return { [j.diagram]: { at: j.at, blocks: j.blocks ?? [], uncommitted: j.uncommitted ?? [] } };
  } catch { /* none yet */ }
  return {};
}
