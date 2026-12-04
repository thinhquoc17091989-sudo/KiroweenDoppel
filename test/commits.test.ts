/**
 * The commits behind a diagram's changed code (dev/commits.mjs): read from git since the diagram
 * was approved, per block, a merged pull request as one entry, what is not committed yet said
 * apart; told to Kiro in a few lines, and kept with the version Kiro sends back (dev/history.mjs)
 * for that diagram only. A project set up before keeps its .gitignore and gains the new line.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { buildOutput, codeRange, commitsByBlock, commitsForKiro, commitsSince, dirtyFiles, fileAt, fileChange, fileDiff, gitHead, noteCommits, runsOf, titleOf } from '../dev/commits.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { markApproved, markConfirmed, noteBuild, outsideEdits, readHistory, recordApproved, recordVersions, settleBuilds } from '../dev/history.mjs';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { GITIGNORE_MARK, runInit } from '../bin/init.mjs';

let project: string;
beforeEach(() => { project = mkdtempSync(join(tmpdir(), 'doppel-commits-')); });
afterEach(() => { rmSync(project, { recursive: true, force: true }); });

const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const write = (rel: string, text: string) => { mkdirSync(join(project, rel, '..'), { recursive: true }); writeFileSync(join(project, rel), text); };
const commit = (who: string, message: string, files: Record<string, string>) => {
  for (const [f, t] of Object.entries(files)) write(f, t);
  git('add', '-A');
  git('-c', `user.name=${who}`, '-c', 'user.email=t@example.com', 'commit', '-q', '-m', message);
};
const startRepo = () => {
  git('init', '-q', '-b', 'main');
  commit('Setup', 'Initial code', { 'src/brake.c': 'v1', 'src/cells.c': 'v1', 'src/log.c': 'v1' });
};

describe('commits since a diagram was approved', () => {
  it('leaves out the build of a block built: its drift starts after the commit its code was taken at', () => {
    startRepo();
    const snapshot: { head: string; at: string; built?: Record<string, string> } = { head: gitHead(project), at: new Date().toISOString() };
    commit('Thinh Lam', 'Build obstacle avoidance', { 'src/brake.c': 'built', 'src/cells.c': 'built' });
    snapshot.built = { brake: gitHead(project) };
    commit('Mai', 'Braking distance from speed', { 'src/brake.c': 'v3', 'src/cells.c': 'v3' });
    const found = commitsByBlock(project, snapshot, [
      { id: 'brake', name: 'Braking', files: ['src/brake.c'] },
      { id: 'cells', name: 'Cells', files: ['src/cells.c'] },
    ]);
    const subjects = (id: string) => found.blocks.find((b: { id: string }) => b.id === id).commits.map((c: { subject: string }) => c.subject);
    expect(subjects('brake')).toEqual(['Braking distance from speed']);
    // A block not built keeps every commit since approval.
    expect(subjects('cells')).toEqual(['Braking distance from speed', 'Build obstacle avoidance']);
  });

  it('finds the commits behind each changed block, newest first, from the commit it was approved at', () => {
    startRepo();
    const snapshot = { head: gitHead(project), at: new Date().toISOString() };
    commit('Anna', 'Stop when an obstacle is near\n\nBraking distance from speed.', { 'src/brake.c': 'v2' });
    commit('Ben', 'Balance cells while charging', { 'src/cells.c': 'v2' });
    commit('Anna', 'Tune braking distance', { 'src/brake.c': 'v3' });
    commit('Cleo', 'Reword log lines', { 'src/log.c': 'v2' });
    const found = commitsByBlock(project, snapshot, [
      { id: 'brake', name: 'Braking', files: ['src/brake.c'] },
      { id: 'cells', name: 'Cells', files: ['src/cells.c'] },
    ]);
    expect(found.git).toBe(true);
    const brake = found.blocks.find((b: { id: string }) => b.id === 'brake');
    expect(brake.commits.map((c: { subject: string }) => c.subject)).toEqual(['Tune braking distance', 'Stop when an obstacle is near']);
    expect(brake.commits[1].body).toContain('Braking distance from speed');
    expect(brake.commits[1].author).toBe('Anna');
    expect(brake.commits[1].files).toEqual(['src/brake.c']);
    // A block's commits are its own: the log change is no one's here, the cells change only Cells'.
    expect(found.blocks.find((b: { id: string }) => b.id === 'cells').commits).toHaveLength(1);
    expect(JSON.stringify(found)).not.toContain('Reword log lines');
  });

  it('reads a merged pull request as one entry, its merge, not every commit on its branch', () => {
    startRepo();
    const snapshot = { head: gitHead(project), at: new Date().toISOString() };
    git('checkout', '-q', '-b', 'feature');
    commit('Anna', 'wip', { 'src/brake.c': 'a' });
    commit('Anna', 'fix typo', { 'src/brake.c': 'b' });
    git('checkout', '-q', 'main');
    git('-c', 'user.name=Anna', '-c', 'user.email=t@example.com', 'merge', '-q', '--no-ff', 'feature', '-m', 'Merge pull request #12 from anna/stop\n\nStop when an obstacle is near');
    const found = commitsByBlock(project, snapshot, [{ id: 'brake', name: 'Braking', files: ['src/brake.c'] }]);
    // Said by its title, which GitHub puts on the message's first line, not by the branch it came from.
    expect(found.blocks[0].commits.map((c: { subject: string }) => c.subject)).toEqual(['PR #12: Stop when an obstacle is near']);
  });

  it('says a merge by its title, and leaves any other commit as it is', () => {
    expect(titleOf('Merge pull request #7 from ben/oversize', 'Oversize bag induction\n\nmore')).toBe('PR #7: Oversize bag induction');
    expect(titleOf("Merge branch 'oversize' into 'main'", 'Oversize bag induction')).toBe('Merged: Oversize bag induction');
    expect(titleOf('Merge pull request #7 from ben/oversize', '')).toBe('Merge pull request #7 from ben/oversize');
    expect(titleOf('Tune braking distance', 'Because the old one stopped late')).toBe('Tune braking distance');
  });

  it('falls back to the time it was approved when that commit is gone, and says what is not committed', async () => {
    startRepo();
    // Git keeps commit times to the second: approval a clear second after the first commit, and before the next.
    await new Promise((r) => setTimeout(r, 1100));
    const at = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 1100));
    commit('Anna', 'Stop when an obstacle is near', { 'src/brake.c': 'v2' });
    write('src/cells.c', 'edited, not committed');
    write('src/new.c', 'new, not committed');
    const found = commitsByBlock(project, { head: '0000000000000000000000000000000000000000', at }, [
      { id: 'brake', name: 'Braking', files: ['src/brake.c'] },
      { id: 'cells', name: 'Cells', files: ['src/cells.c', 'src/new.c'] },
    ]);
    expect(found.blocks[0].commits).toHaveLength(1);
    expect(found.uncommitted.sort()).toEqual(['src/cells.c', 'src/new.c']);
  });

  it('outside git: nothing, and no error', () => {
    write('src/brake.c', 'v1');
    expect(commitsByBlock(project, { at: new Date().toISOString() }, [{ id: 'brake', name: 'Braking', files: ['src/brake.c'] }])).toEqual({ git: false, blocks: [], uncommitted: [] });
  });

  it('tells Kiro a few per block, without quotes or dollars, in a bounded length', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ hash: `${i}`.padStart(40, 'a'), author: 'Anna', date: '', subject: `Change "${i}" costs $5` }));
    const text = commitsForKiro({ blocks: [{ id: 'brake', name: 'Braking', commits: many, more: 4 }], uncommitted: ['src/x.c'] });
    expect(text).toMatch(/^Commits since it was approved/);
    expect(text).toContain('and 26 earlier');
    expect(text).toContain('Not committed yet: src/x.c');
    expect(text).not.toMatch(/["$`]/);
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(commitsForKiro({ blocks: [], uncommitted: [] })).toBe('');
  });

  it('tells a run of alike commits by one person as one, so it does not crowd out the others', () => {
    const c = (hash: string, author: string, subject: string) => ({ hash: hash.padEnd(40, '0'), author, date: '', subject });
    const commits = [
      ...Array.from({ length: 12 }, (_, i) => c(`b${i}`, 'Gus', `Signal DB: DBC 2.${24 - i}`)),
      c('a1', 'Dana', 'Precharge timeout 4.5 s'),
      c('a2', 'Gus', 'Signal DB: DBC 2.12'),
    ];
    expect(runsOf(commits).map((r: unknown[]) => r.length)).toEqual([12, 1, 1]);
    const text = commitsForKiro({ blocks: [{ id: 'com', name: 'Comms', commits }], uncommitted: [] });
    expect(text).toContain('12 commits by Gus from b11');
    expect(text).toContain('Signal DB: DBC 2.13 to Signal DB: DBC 2.24');
    expect(text).toContain('by Dana: Precharge timeout 4.5 s');
    expect(text).not.toContain('..');
  });
});

describe('the code between two versions (Compare\'s Code tab)', () => {
  it('lists every file changed, with its lines and how, and the commits between', () => {
    startRepo();
    const from = gitHead(project);
    commit('Anna', 'Stop when an obstacle is near', { 'src/brake.c': 'v1\nstop\nhold\n' });
    git('mv', 'src/cells.c', 'src/cell_balance.c');
    git('rm', '-q', 'src/log.c');
    commit('Ben', 'Rename cells, drop the log', { 'src/new.c': 'one\ntwo\n' });
    const to = gitHead(project);
    write('src/brake.c', 'v1\nstop\nhold\nwip\n');
    const r = codeRange(project, from, to, { working: true });
    expect(r.ok).toBe(true);
    const by = Object.fromEntries(r.files.map((f: { path: string }) => [f.path, f]));
    expect(by['src/brake.c']).toMatchObject({ status: 'M', add: 3, del: 1 });
    expect(by['src/cell_balance.c']).toMatchObject({ status: 'R', was: 'src/cells.c' });
    expect(by['src/log.c']).toMatchObject({ status: 'D', del: 1 });
    expect(by['src/new.c']).toMatchObject({ status: 'A', add: 2 });
    expect(r.commits.map((c: { subject: string }) => c.subject)).toEqual(['Rename cells, drop the log', 'Stop when an obstacle is near']);
    expect(r.uncommitted.map((f: { path: string }) => f.path)).toEqual(['src/brake.c']);
  });

  it('leaves build output out of the list and counts it: a committed __pycache__ is not code anyone reviews', () => {
    startRepo();
    write('.gitignore', 'generated/\n');
    commit('Setup', 'Ignore generated', {});
    const from = gitHead(project);
    commit('Anna', 'Pricing, with its build output committed by mistake', {
      'src/pricing.py': 'def total():\n    return 1\n',
      'src/__pycache__/pricing.cpython-312.pyc': 'bytes',
      'lib/app.class': 'bytes',
    });
    // Committed with force though .gitignore names it.
    write('generated/table.c', 'int t;');
    git('add', '-f', 'generated/table.c');
    git('-c', 'user.name=Anna', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'Generated table');
    const r = codeRange(project, from, gitHead(project));
    expect(r.files.map((f: { path: string }) => f.path)).toEqual(['src/pricing.py']);
    expect([...r.hidden].sort()).toEqual(['generated/table.c', 'lib/app.class', 'src/__pycache__/pricing.cpython-312.pyc']);
    expect(buildOutput('node_modules/x/index.js')).toBe(true);
    expect(buildOutput('src/build_order.py')).toBe(false);
  });

  it('gives a file\'s change with no context and its newer text, for the functions it touched', () => {
    startRepo();
    const from = gitHead(project);
    commit('Anna', 'Stop', { 'src/brake.c': 'v1\nstop\n' });
    const c = fileChange(project, from, gitHead(project), 'src/brake.c');
    expect(c.diff).toMatch(/^@@ -1 \+1,2 @@/m);
    expect(c.text).toBe('v1\nstop\n');
    write('src/brake.c', 'v1\nstop\nwip\n');
    expect(fileChange(project, gitHead(project), null, 'src/brake.c').text).toContain('wip');
    expect(fileChange(project, from, gitHead(project), '../secret')).toBeNull();
  });

  it('shows one file\'s change from its first hunk, and its text at a commit', () => {
    startRepo();
    const from = gitHead(project);
    commit('Anna', 'Stop', { 'src/brake.c': 'v1\nstop\n' });
    const to = gitHead(project);
    const d = fileDiff(project, from, to, 'src/brake.c');
    expect(d.ok).toBe(true);
    expect(d.lines[0]).toMatch(/^@@ /);
    expect(d.lines).toContain('+stop');
    write('src/brake.c', 'v1\nstop\nwip\n');
    expect(fileDiff(project, to, null, 'src/brake.c').lines).toContain('+wip');
    expect(fileAt(project, from, 'src/brake.c')).toBe('v1');
    expect(fileAt(project, from, 'src/new.c')).toBe('');
  });

  it('refuses what is not two commits and a project file, and says when a commit is gone', () => {
    startRepo();
    const h = gitHead(project);
    expect(codeRange(project, 'HEAD~1', h).ok).toBe(false);
    expect(codeRange(project, '--output=x', h).ok).toBe(false);
    expect(codeRange(project, 'deadbee', h).reason).toMatch(/not in this repository/);
    expect(fileDiff(project, h, h, '../secret').ok).toBe(false);
    expect(fileDiff(project, h, h, '-p').ok).toBe(false);
    expect(fileAt(project, h, '/etc/passwd')).toBeNull();
  });

  it('keeps the commit the code was at with each version, and with its approval', () => {
    startRepo();
    const h = gitHead(project);
    const text = ['# Shop', '', '```mermaid', 'flowchart TD', '  A[Orders]', '```', '', '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', '| A | Orders | R1 | proposed |', ''].join('\n');
    recordVersions(project, text);
    markApproved(project, 'shop.md', 'Anna');
    const v = readHistory(project).Shop[0];
    expect(v.head).toBe(h);
    expect(v.approved).toMatchObject({ by: 'Anna', head: h });
  });
});

describe('kept with the version Kiro sends back', () => {
  const diagram = (title: string, label: string) => [`# ${title}`, '', '```mermaid', 'flowchart TD', `  A[${label}]`, '```', '',
    '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', `| A | ${label} | R1 | proposed |`, ''].join('\n');
  const found = { blocks: [{ id: 'brake', name: 'Braking', commits: [{ hash: 'a3f9c1e000', author: 'Anna', date: '2026-11-28T10:00:00Z', subject: 'Stop when an obstacle is near' }] }], uncommitted: [] };

  it('for the diagram the update was asked for, and not another', async () => {
    noteCommits(project, 'safety', found);
    await new Promise((r) => setTimeout(r, 5));
    recordVersions(project, `${diagram('Safety', 'Braking')}\n${diagram('Sensing', 'Range')}`);
    const h = readHistory(project);
    expect(h.Safety[0].commits.blocks[0].commits[0].subject).toBe('Stop when an obstacle is near');
    expect(h.Sensing[0].commits).toBeUndefined();
  });

  it('each diagram its own, when updates were asked for one after another and come back after', async () => {
    const other = { blocks: [{ id: 'range', name: 'Range', commits: [{ hash: 'b7e20b4d00', author: 'Ben', date: '2026-11-28T11:00:00Z', subject: 'Median of three' }] }], uncommitted: [] };
    noteCommits(project, 'safety', found);
    noteCommits(project, 'sensing', other);
    await new Promise((r) => setTimeout(r, 5));
    recordVersions(project, `${diagram('Safety', 'Braking')}\n${diagram('Sensing', 'Range')}`);
    const h = readHistory(project);
    expect(h.Safety[0].commits.blocks[0].commits[0].subject).toBe('Stop when an obstacle is near');
    expect(h.Sensing[0].commits.blocks[0].commits[0].subject).toBe('Median of three');
  });

  it('finds the diagram by its heading when Kiro titles the proposal by it, not by its path', async () => {
    mkdirSync(join(project, 'architecture', 'baggage'), { recursive: true });
    writeFileSync(join(project, 'architecture', 'baggage', 'screening.md'), diagram('Screening', 'Timeouts'));
    noteCommits(project, 'baggage/screening', found);
    await new Promise((r) => setTimeout(r, 5));
    recordVersions(project, diagram('Screening', 'Timeouts of 240 s'));
    expect(readHistory(project).Screening[0].commits.blocks[0].commits[0].subject).toBe('Stop when an obstacle is near');
  });

  it('only once: the next version does not carry the same commits again', async () => {
    noteCommits(project, 'safety', found);
    await new Promise((r) => setTimeout(r, 5));
    recordVersions(project, diagram('Safety', 'Braking'));
    await new Promise((r) => setTimeout(r, 5));
    recordVersions(project, diagram('Safety', 'Braking and holding'));
    const h = readHistory(project);
    expect(h.Safety[0].commits).toBeDefined();
    expect(h.Safety[1].commits).toBeUndefined();
  });
});

describe('a project set up before', () => {
  it('gains the new ignore line next to the others, and nothing else changes', () => {
    writeFileSync(join(project, '.gitignore'), `node_modules/\n\n${GITIGNORE_MARK} (old)\n.doppel/hashes.json\n.doppel/refs.json\ndrafts/\n\nmine/\n`);
    runInit(project, process.cwd());
    const text = readFileSync(join(project, '.gitignore'), 'utf8');
    expect(text).toContain('.doppel/change-commits.json');
    expect(text.startsWith('node_modules/\n')).toBe(true);
    expect(text.trimEnd().endsWith('mine/')).toBe(true);
    expect(text.split(GITIGNORE_MARK)).toHaveLength(2);
    runInit(project, process.cwd());
    expect(readFileSync(join(project, '.gitignore'), 'utf8')).toBe(text);
  });
});

describe('the design is not code', () => {
  it('leaves the design and Doppelgeist\'s own files out of a code comparison', () => {
    startRepo();
    const from = gitHead(project);
    commit('Anna', 'Approve the design', { 'architecture/shop.md': '# Shop', '.doppel/history/x.json': '{}', '.kiro/steering/a.md': 'x', 'proposals.md': '#', 'src/brake.c': 'v2' });
    const r = codeRange(project, from, gitHead(project));
    expect(r.files.map((f: { path: string }) => f.path)).toEqual(['src/brake.c']);
  });
});

describe('the code a version stands for (docs/version-rules.html)', () => {
  const diagram = (title: string, label: string) => [`# ${title}`, '', '```mermaid', 'flowchart TD', `  A[${label}]`, '```', '',
    '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|', `| A | ${label} | R1 | proposed | src/brake.c |`, ''].join('\n');

  it('keeps one version when the same text is recorded twice within minutes, the approved one', () => {
    recordVersions(project, diagram('Safety', 'Braking'));
    // A second recorder writes the same version a moment later under another name.
    const dir = join(project, '.doppel', 'history', 'Safety');
    const first = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8'));
    const at = new Date(Date.parse(first.at) + 40).toISOString();
    writeFileSync(join(dir, `${at.replace(/[:.]/g, '-')}.json`), JSON.stringify({ ...first, at, approved: { by: 'Anna', at } }));
    const h = readHistory(project).Safety;
    expect(h).toHaveLength(1);
    expect(h[0].approved.by).toBe('Anna');
    recordVersions(project, diagram('Safety', 'Braking'));
    expect(readdirSync(dir)).toHaveLength(2);
  });

  it('moves the version\'s code to the build once Generate\'s code is committed, and on Looks the same', async () => {
    startRepo();
    recordVersions(project, diagram('Safety', 'Braking'));
    markApproved(project, 'safety.md', 'Anna');
    const approvedAt = gitHead(project);
    noteBuild(project, ['A']);
    await new Promise((r) => setTimeout(r, 1100));
    const deps = {
      diagramsOf: () => ({ 'safety.md': { ids: ['A'], patterns: ['src/brake.c'] } }),
      commitsSince: (s: string) => commitsSince(project, s), dirty: () => dirtyFiles(project),
      matches: (f: string, ps: string[]) => ps.includes(f),
    };
    write('src/brake.c', 'generated, not committed');
    expect(settleBuilds(project, deps)).toEqual([]);
    commit('Kiro', 'Generate the braking block', {});
    expect(settleBuilds(project, deps)).toEqual(['safety.md']);
    const v = readHistory(project).Safety[0];
    expect(v.approved.head).toBe(approvedAt);
    expect(v.built.head).toBe(gitHead(project));
    expect(existsSync(join(project, '.doppel', 'pending-build.json'))).toBe(false);
    commit('Ben', 'Tidy', { 'src/log.c': 'v2' });
    markConfirmed(project, 'safety.md', 'Ben');
    expect(readHistory(project).Safety[0].confirmed).toMatchObject({ head: gitHead(project), by: 'Ben' });
    // Kiro's "no update needed", taken without the reviewer: Kiro's, with its reason, for Compare to say.
    markConfirmed(project, 'safety.md', 'Kiro', { reason: 'The tidy only renamed a log line.' });
    expect(readHistory(project).Safety[0].confirmed).toMatchObject({ by: 'Kiro', kiro: true, reason: 'The tidy only renamed a log line.' });
  });

  it('says what came after the newer version apart: committed later, and not committed', () => {
    startRepo();
    const from = gitHead(project);
    commit('Anna', 'Stop', { 'src/brake.c': 'v2' });
    const to = gitHead(project);
    commit('Ben', 'Balance', { 'src/cells.c': 'v2' });
    write('src/log.c', 'wip');
    const r = codeRange(project, from, to, { working: true });
    expect(r.files.map((f: { path: string }) => f.path)).toEqual(['src/brake.c']);
    expect(r.later.files.map((f: { path: string }) => f.path)).toEqual(['src/cells.c']);
    expect(r.later.commits.map((c: { subject: string }) => c.subject)).toEqual(['Balance']);
    expect(r.uncommitted.map((f: { path: string }) => f.path)).toEqual(['src/log.c']);
  });
});

describe('a design changed outside Doppelgeist, from git', () => {
  it('names the commit that changed the approved file, not the one that committed the approval', () => {
    startRepo();
    const doc = (limit: string) => ['# brake', '', '```mermaid', 'flowchart TD', '  Brake[Brake]', '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|', `| Brake | stops within ${limit} | R1 | approved |`, ''].join('\n');
    recordVersions(project, doc('300 ms'));
    commit('Thinh Lam', 'Design the brake (v1)', { 'architecture/brake.md': doc('300 ms') });
    recordApproved(project, 'brake.md', doc('300 ms'), 'Thinh Lam');
    commit('Thinh Lam', 'Doppelgeist: v1 approved', { 'src/brake.c': 'v1 approved' });
    commit('Mai', 'Brake timeout 500 ms', { 'architecture/brake.md': doc('500 ms'), 'src/brake.c': 'v2' });
    const [e] = outsideEdits(project);
    expect(e.commits.map((c: { author: string; subject: string }) => `${c.author}: ${c.subject}`)).toEqual(['Mai: Brake timeout 500 ms']);
    expect(e.uncommitted).toBe(false);
  });
});
