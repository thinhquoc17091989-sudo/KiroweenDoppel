import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { runInit } from '../bin/init.mjs';

/**
 * `doppel init` writes into somebody else's project. These tests exist because the ways it
 * can go wrong are all silent and all destructive: clobbering an existing .kiro setup,
 * dropping other MCP servers while registering ours, or wiping a config it could not parse.
 */
const PACKAGE_DIR = process.cwd();
let project: string;

beforeEach(() => { project = mkdtempSync(join(tmpdir(), 'doppel-init-')); });
afterEach(() => { rmSync(project, { recursive: true, force: true }); });

const readJson = (rel: string) => JSON.parse(readFileSync(join(project, rel), 'utf8'));
/**
 * Whether a generated command resolves. Doppelgeist sits outside every project it sets up, so
 * commands go through the launcher setup put in the project (.kiro/doppel/run.mjs), naming the
 * script by its path in Doppelgeist: the launcher must be in the project, the script in Doppelgeist.
 */
const resolves = (dir: string, command: string) => {
  const m = /\.kiro\/doppel\/run\.mjs\s+(\S+)/.exec(command);
  return !!m && existsSync(join(dir, '.kiro/doppel/run.mjs')) && existsSync(join(PACKAGE_DIR, m[1]!));
};
const MCP = '.kiro/settings/mcp.json';

describe('doppel init, fresh project', () => {
  it('creates the files Kiro needs and a place for approvals to land', () => {
    runInit(project, PACKAGE_DIR);
    for (const f of ['architecture', 'proposals.md', '.kiro/steering/architecture.md',
      '.kiro/hooks/on-architecture-change.json', '.kiro/hooks/drift-on-prompt.json', MCP]) {
      expect(existsSync(join(project, f)), `${f} should exist`).toBe(true);
    }
  });

  it('points generated config at paths that actually exist', () => {
    runInit(project, PACKAGE_DIR);
    const args: string[] = readJson(MCP).mcpServers['doppel-drift'].args;
    expect(resolves(project, args.join(' ')), `mcp.json runs ${args.join(' ')}, which does not resolve`).toBe(true);
  });

  it('runs Doppelgeist\'s scripts through the launcher it puts in the project', async () => {
    runInit(project, PACKAGE_DIR);
    const { spawnSync } = await import('node:child_process');
    const ok = spawnSync(process.execPath, ['.kiro/doppel/run.mjs', 'mcp/check-drift.mjs', '--brief'], { cwd: project, encoding: 'utf8' });
    expect(ok.status, ok.stderr).toBe(0);
    // Only Doppelgeist's own scripts, by their path in it.
    const no = spawnSync(process.execPath, ['.kiro/doppel/run.mjs', '../../etc/passwd'], { cwd: project, encoding: 'utf8' });
    expect(no.status).toBe(2);
  });

  it('names no install folder, so no one\'s home folder or login, in anything it writes', () => {
    // Kiro copied the update-trace command from a hook into the spec tasks it wrote, home folder and all.
    runInit(project, PACKAGE_DIR);
    const all = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(join(d, e.name)) : [join(d, e.name)]));
    const installed = PACKAGE_DIR.split('\\').join('/');
    for (const file of all(join(project, '.kiro')).filter((x) => !x.endsWith('where.json'))) {
      expect(readFileSync(file, 'utf8').split('\\').join('/'), file).not.toContain(installed);
    }
  });
});

describe('doppel init, project that already uses Kiro', () => {
  beforeEach(() => {
    mkdirSync(join(project, '.kiro/settings'), { recursive: true });
    mkdirSync(join(project, '.kiro/steering'), { recursive: true });
    writeFileSync(join(project, MCP), JSON.stringify({
      mcpServers: {
        context7: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] },
        postgres: { command: 'node', args: ['tools/pg.mjs'], autoApprove: ['query'] },
      },
    }, null, 2));
    writeFileSync(join(project, '.kiro/steering/architecture.md'), 'MY OWN STEERING');
  });

  it('merges into mcp.json instead of replacing it, keeping every other server', () => {
    runInit(project, PACKAGE_DIR);
    const servers = readJson(MCP).mcpServers;
    expect(Object.keys(servers).sort()).toEqual(['context7', 'doppel-drift', 'postgres']);
    expect(servers.context7.args).toEqual(['-y', '@upstash/context7-mcp']);
    expect(servers.postgres.autoApprove).toEqual(['query']);
  });

  it('never overwrites existing steering', () => {
    runInit(project, PACKAGE_DIR);
    expect(readFileSync(join(project, '.kiro/steering/architecture.md'), 'utf8')).toBe('MY OWN STEERING');
  });

  it('is idempotent: a second run changes nothing', () => {
    runInit(project, PACKAGE_DIR);
    const after1 = readFileSync(join(project, MCP), 'utf8');
    const res = runInit(project, PACKAGE_DIR);
    expect(readFileSync(join(project, MCP), 'utf8')).toBe(after1);
    expect(res.merged).toEqual([]); // nothing re-merged the second time
  });
});

describe('doppel init, unparseable mcp.json', () => {
  it('leaves the file byte-for-byte alone and reports what to add by hand', () => {
    mkdirSync(join(project, '.kiro/settings'), { recursive: true });
    const broken = '{\n  "mcpServers": {\n    "context7": { "command": "npx" },\n  }\n}\n'; // trailing comma
    writeFileSync(join(project, MCP), broken);

    const res = runInit(project, PACKAGE_DIR);

    expect(readFileSync(join(project, MCP), 'utf8')).toBe(broken);
    expect(res.failed.length).toBe(1);
    expect(res.failed[0]).toContain('doppel-drift');
  });
});

describe('the steering it installs is valid for Kiro', () => {
  it('includes the architecture folder, never a file glob', () => {
    // Kiro's #[[file:...]] include takes one path and does NOT expand globs: a project
    // scaffolded with "#[[file:architecture/*.md]]" shows "1 problem" against its
    // steering and the agent is fed no architecture at all. Only #[[folder:...]] recurses.
    // This repo's own steering was fixed once; the template that ships to every user was
    // not, so the bug reappeared in each project doppel init touched.
    const dir = mkdtempSync(join(tmpdir(), 'doppel-steering-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const steering = readFileSync(join(dir, '.kiro', 'steering', 'architecture.md'), 'utf8');
      expect(steering).toContain('#[[folder:architecture]]');
      expect(steering, 'a file include with a glob silently matches nothing').not.toMatch(/#\[\[file:[^\]]*\*/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the hooks it installs can actually fire', () => {
  it('writes BOTH hook formats, because the IDE and the CLI read different ones', () => {
    // Kiro reads *.kiro.hook in the IDE and the .json form from the CLI, and neither reads
    // the other. A project given only the .json gets a hook that is listed in the IDE and
    // never fires, so approving produces no code and nothing reports an error.
    const dir = mkdtempSync(join(tmpdir(), 'doppel-hooks-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const hooks = join(dir, '.kiro', 'hooks');
      const cli = JSON.parse(readFileSync(join(hooks, 'on-architecture-change.json'), 'utf8'));
      const ide = JSON.parse(readFileSync(join(hooks, 'on-architecture-change.kiro.hook'), 'utf8'));

      expect(cli.hooks[0].trigger).toBe('PostFileSave');
      expect(ide.when.type).toBe('fileEdited');
      expect(ide.then.type).toBe('askAgent');
      // Same instruction in both, or the two formats drift into disagreeing.
      expect(ide.then.prompt).toBe(cli.hooks[0].action.prompt);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes the .json hooks in Kiro\'s schema: a trigger Kiro knows, timeout beside it', () => {
    // Kiro drops a .json hook whose trigger is not one of its names, with only a log line to
    // say so. `PromptSubmit` is not one: the drift check before every prompt never ran.
    // Kiro reads `timeout` at the hook's level; inside the action it is not read.
    const known = new Set(['UserPromptSubmit', 'PostFileSave', 'PostFileCreate', 'PostFileDelete', 'PreToolUse', 'PostToolUse', 'Stop']);
    const dir = mkdtempSync(join(tmpdir(), 'doppel-hookschema-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const hooks = join(dir, '.kiro', 'hooks');
      for (const f of readdirSync(hooks).filter((n) => n.endsWith('.json'))) {
        const doc = JSON.parse(readFileSync(join(hooks, f), 'utf8'));
        expect(doc.version, f).toBe('v1');
        for (const h of doc.hooks) {
          expect(known.has(h.trigger), `${f}: trigger ${h.trigger}`).toBe(true);
          expect(h.action, `${f}: timeout belongs beside the trigger`).not.toHaveProperty('timeout');
        }
      }
      const drift = JSON.parse(readFileSync(join(hooks, 'drift-on-prompt.json'), 'utf8')).hooks[0];
      expect(drift.trigger).toBe('UserPromptSubmit');
      expect(drift.timeout).toBe(20);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('puts right a hook file an older Doppelgeist wrote, keeping what a person changed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doppel-hookfix-'));
    try {
      mkdirSync(join(dir, '.kiro', 'hooks'), { recursive: true });
      const file = join(dir, '.kiro', 'hooks', 'drift-on-prompt.json');
      writeFileSync(file, JSON.stringify({ version: 'v1', hooks: [{
        name: 'Drift check on every prompt', enabled: false, trigger: 'PromptSubmit',
        action: { type: 'command', command: 'node my/own/check.mjs', timeout: 45 },
      }] }));
      const res = runInit(dir, PACKAGE_DIR, {});
      const h = JSON.parse(readFileSync(file, 'utf8')).hooks[0];
      expect(h.trigger).toBe('UserPromptSubmit');
      expect(h.timeout).toBe(45);
      expect(h.action).toEqual({ type: 'command', command: 'node my/own/check.mjs' });
      expect(h.enabled, 'a person turned it off').toBe(false);
      expect(res.updated.some((u: string) => u.startsWith('.kiro/hooks/drift-on-prompt.json'))).toBe(true);

      const again = runInit(dir, PACKAGE_DIR, {});
      expect(again.updated.some((u: string) => u.includes('hooks/'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('watches feature folders, not just the top level, with globs not regexes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doppel-hookglob-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const ide = JSON.parse(readFileSync(join(dir, '.kiro', 'hooks', 'on-architecture-change.kiro.hook'), 'utf8'));
      expect(ide.when.patterns).toContain('architecture/**/*.md');
      // A regex here matches nothing: the IDE expects globs.
      for (const p of ide.when.patterns) expect(p).not.toContain('.*');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the steering tells Kiro to propose before coding', () => {
  it('ships the propose-first rule, not only the read-the-architecture rule', () => {
    // Without this, describing a feature in chat gets code straight away and there is
    // nothing to review — which is half of what Doppelgeist is for. The rule lived only in
    // Doppelgeist's own repository, so every project it set up behaved differently from the
    // one the demo was recorded in.
    const dir = mkdtempSync(join(tmpdir(), 'doppel-propose-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const steering = readFileSync(join(dir, '.kiro', 'steering', 'architecture.md'), 'utf8');
      expect(steering).toMatch(/propose the\s+architecture before writing any code/i);
      expect(steering, 'proposals must not land in architecture/').toContain("never straight into");
      expect(steering, 'the agent must stop for the reviewer').toMatch(/stop and let the reviewer/i);
      expect(steering, 'still applies on every turn').toContain('inclusion: always');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the proposal opens the review page by itself', () => {
  it('writes the open-on-proposal hook in both schemas, with a resolvable command', () => {
    // Without this the agent proposes an architecture and nothing happens: the reviewer has
    // to notice a file changed and start Doppelgeist by hand, which is the friction that makes
    // people skip the review entirely.
    const dir = mkdtempSync(join(tmpdir(), 'doppel-open-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const hooks = join(dir, '.kiro', 'hooks');
      const ide = JSON.parse(readFileSync(join(hooks, 'open-review-on-proposal.kiro.hook'), 'utf8'));
      const cli = JSON.parse(readFileSync(join(hooks, 'open-review-on-proposal.json'), 'utf8'));

      expect(ide.when.patterns).toContain('proposals.md');
      expect(ide.then.type).toBe('runCommand');
      expect(cli.hooks[0].trigger).toBe('PostFileSave');

      // A repo-relative command works only inside Doppelgeist's own checkout. Every project
      // Doppelgeist sets up lives somewhere else, so the path has to resolve from there.
      for (const command of [ide.then.command, cli.hooks[0].action.command]) {
        expect(resolves(dir, command), `hook command does not resolve: ${command}`).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('joining the spec workflow', () => {
  it('reviews a spec design once, when Kiro\'s turn ends, not on every save', () => {
    // Kiro writes a design in many small saves. A hook on each save ran the import, and in the
    // IDE a Kiro session, sixteen times for one design. The stop hook imports it once.
    const dir = mkdtempSync(join(tmpdir(), 'doppel-spec-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const hooks = join(dir, '.kiro', 'hooks');
      const stop = JSON.parse(readFileSync(join(hooks, 'draft-on-stop.kiro.hook'), 'utf8'));
      expect(stop.when.type).toBe('agentStop');
      expect(stop.then.command).toMatch(/cli-hook\.mjs"? stop$/);
      expect(resolves(dir, stop.then.command)).toBe(true);
      expect(existsSync(join(hooks, 'import-design-on-spec.kiro.hook'))).toBe(false);
      expect(existsSync(join(hooks, 'import-design-on-spec.json'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes the per-save spec hooks an earlier Doppelgeist wrote, and only Doppelgeist\'s', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doppel-spec-old-'));
    try {
      const hooks = join(dir, '.kiro', 'hooks');
      mkdirSync(hooks, { recursive: true });
      writeFileSync(join(hooks, 'import-design-on-spec.kiro.hook'), JSON.stringify({ name: 'Review the spec design', then: { type: 'runCommand', command: 'node x/bin/import-design.mjs' } }));
      writeFileSync(join(hooks, 'import-design-on-spec.json'), JSON.stringify({ version: 'v1', hooks: [{ name: 'My own design hook', trigger: 'PostFileSave', action: { type: 'command', command: 'make docs' } }] }));
      const res = runInit(dir, PACKAGE_DIR, {});
      expect(existsSync(join(hooks, 'import-design-on-spec.kiro.hook'))).toBe(false);
      expect(existsSync(join(hooks, 'import-design-on-spec.json')), 'not Doppelgeist\'s: kept').toBe(true);
      expect(res.updated.some((u: string) => u.startsWith('.kiro/hooks/import-design-on-spec.kiro.hook'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tells Kiro how to draw an architecture Doppelgeist can actually read', () => {
    // Asking for shapes the importer cannot parse would be the same mismatch as a hook
    // written in a schema the IDE does not read.
    const dir = mkdtempSync(join(tmpdir(), 'doppel-design-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const steering = readFileSync(join(dir, '.kiro', 'steering', 'architecture.md'), 'utf8');
      expect(steering).toMatch(/mermaid flowchart/i);
      for (const shape of ['[(', '[/', '[[', '>']) expect(steering).toContain(shape);
      expect(steering, 'the responsibility is shown on the block').toMatch(/responsibilit/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * What init writes has to be readable by the tool that reads it.
 *
 * This is here because it was not, and nothing noticed: the starter proposals file survived
 * the move to mermaid as PlantUML, so a fresh `doppel init` produced a file the viewer could
 * not parse and the reviewer saw an empty diagram. Asserting that the templates round-trip
 * through the real parser is the only check that would have caught it.
 */
describe('the files init writes are readable by Doppelgeist itself', () => {
  it('writes a proposals file that parses and proposes nothing', async () => {
    const { parse } = await import('../src/core/mermaid');
    runInit(project, PACKAGE_DIR);
    const m = parse(readFileSync(join(project, 'proposals.md'), 'utf8'));
    // A fresh project has no design, and the starter must say so rather than inventing one.
    // Example elements here were not harmless: they are PENDING, so the page looked like a
    // review in progress, and the live update held Kiro's real proposal behind a banner
    // instead of loading it. An empty scratchpad is the honest state and the working one.
    expect(m.elements, 'a fresh project has nothing proposed').toHaveLength(0);
    expect(m.links).toHaveLength(0);
  });

  it('does not leave a heading that would approve into architecture/proposals.md', () => {
    runInit(project, PACKAGE_DIR);
    const text = readFileSync(join(project, 'proposals.md'), 'utf8');
    // The agent keeps whatever heading it finds. `# proposals` therefore named the diagram,
    // and a link shortener was proposed into `architecture/proposals.md`.
    expect(text.startsWith('# proposals'), 'the heading must not name the diagram proposals').toBe(false);
    expect(text, 'the file explains that the heading names the target').toContain('heading');
  });

  it('leaves no PlantUML behind in anything it writes', () => {
    runInit(project, PACKAGE_DIR);
    for (const rel of ['proposals.md', '.kiro/steering/architecture.md']) {
      const text = readFileSync(join(project, rel), 'utf8');
      for (const dead of ['@startuml', '@enduml', "' id:", "' status:", '.puml']) {
        expect(text, `${rel} still mentions ${dead}`).not.toContain(dead);
      }
    }
  });

  it('tells Kiro to group subsystems, since nothing else can work that out', () => {
    runInit(project, PACKAGE_DIR);
    const steering = readFileSync(join(project, '.kiro/steering/architecture.md'), 'utf8');
    expect(steering).toContain('subgraph');
  });
});

/**
 * The scratchpad has exactly one wording.
 *
 * It is written twice — once by init into a new project, once by the approve path when
 * everything in it has been approved — and the two copies disagreed about the heading.
 * Fixing the starter alone fixed only a project's FIRST feature: every approval after that
 * rewrote `# proposals` back, so the next proposal landed in `architecture/proposals.md`
 * again. One copy, asserted here, is what stops that coming back.
 */
describe('the proposals scratchpad', () => {
  it('is the same text wherever it is written', async () => {
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { PROPOSALS_SCRATCHPAD } = await import('../bin/proposals-template.mjs') as { PROPOSALS_SCRATCHPAD: string };
    const api = readFileSync(join(PACKAGE_DIR, 'dev/api-plugin.mjs'), 'utf8');
    const init = readFileSync(join(PACKAGE_DIR, 'bin/init.mjs'), 'utf8');
    // Neither may keep a copy of its own; both must use the shared one.
    expect(api).toContain('PROPOSALS_SCRATCHPAD');
    expect(api).not.toContain('PROPOSALS_CLEARED = `');
    expect(init).toContain('PROPOSALS_SCRATCHPAD');
    expect(init).not.toContain('PROPOSALS_STARTER = `');
    expect(PROPOSALS_SCRATCHPAD.startsWith('# proposals')).toBe(false);
  });

  it('parses as a diagram with nothing in it', async () => {
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { PROPOSALS_SCRATCHPAD } = await import('../bin/proposals-template.mjs') as { PROPOSALS_SCRATCHPAD: string };
    const { parse } = await import('../src/core/mermaid');
    const m = parse(PROPOSALS_SCRATCHPAD);
    // Pending elements here make a fresh page look like a review in progress, which holds
    // Kiro's real proposal behind a banner instead of loading it.
    expect(m.elements).toHaveLength(0);
  });

  it('tells the agent both things that silently corrupted a file', async () => {
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { PROPOSALS_SCRATCHPAD } = await import('../bin/proposals-template.mjs') as { PROPOSALS_SCRATCHPAD: string };
    expect(PROPOSALS_SCRATCHPAD, 'the heading decides the target diagram').toContain('heading');
    expect(PROPOSALS_SCRATCHPAD, 'the table is keyed by the mermaid key').toContain('mermaid key');
  });
});

/**
 * Setting up a project that was set up before.
 *
 * Setup skips files that are already there, and steering is there in every project set up by an
 * earlier version — so an upgrade could never reach it, and the only remedy was asking someone to
 * delete a file by hand. These pin the other way: running setup again brings Doppelgeist's own files
 * up to date, and nothing else is touched. The "before" file is a real one, from a project set up
 * before steering carried a version.
 */
describe('doppel init on a project that was set up before', () => {
  const OLD = readFileSync('test/fixtures/steering-before-versions.md', 'utf8');
  const STEER = '.kiro/steering/architecture.md';

  it('updates steering that predates versions, and keeps the old one beside it', async () => {
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { STEERING_VERSION } = await import('../bin/init.mjs') as { STEERING_VERSION: number };
    mkdirSync(join(project, '.kiro/steering'), { recursive: true });
    writeFileSync(join(project, STEER), OLD);
    expect(OLD).not.toContain('doppel-steering');

    const r = runInit(project, PACKAGE_DIR);
    expect(r.updated.join(' ')).toContain('rules updated');
    expect(readFileSync(join(project, STEER), 'utf8')).toContain(`doppel-steering: ${STEERING_VERSION}`);
    expect(readFileSync(join(project, STEER), 'utf8')).toContain('When one diagram is not enough');
    // the old rules are recoverable, and outside what Kiro loads as steering
    expect(readFileSync(join(project, `${STEER}.bak`), 'utf8')).toBe(OLD);
  });

  it('is a no-op the second time', () => {
    mkdirSync(join(project, '.kiro/steering'), { recursive: true });
    writeFileSync(join(project, STEER), OLD);
    runInit(project, PACKAGE_DIR);
    const once = readFileSync(join(project, STEER), 'utf8');
    const r = runInit(project, PACKAGE_DIR);
    expect(r.updated).toEqual([]);
    expect(readFileSync(join(project, STEER), 'utf8')).toBe(once);
  });

  it('does not replace steering somebody wrote themselves', () => {
    mkdirSync(join(project, '.kiro/steering'), { recursive: true });
    const mine = '---\ninclusion: always\n---\n# Our house rules\n\nTabs, never spaces.\n';
    writeFileSync(join(project, STEER), mine);
    const r = runInit(project, PACKAGE_DIR);
    expect(readFileSync(join(project, STEER), 'utf8')).toBe(mine);
    expect(r.updated).toEqual([]);
    expect(r.skipped.join(' ')).toContain('your own rules');
  });

  it('never leaves a second copy of the rules where Kiro would load it', () => {
    mkdirSync(join(project, '.kiro/steering'), { recursive: true });
    writeFileSync(join(project, STEER), OLD);
    runInit(project, PACKAGE_DIR);
    const loadable = readdirSync(join(project, '.kiro/steering')).filter((f) => f.endsWith('.md'));
    expect(loadable).toEqual(['architecture.md']);
  });

  it('keeps what a person set on the MCP entry, while updating what is Doppelgeist\'s', () => {
    mkdirSync(join(project, '.kiro/settings'), { recursive: true });
    writeFileSync(join(project, MCP), JSON.stringify({ mcpServers: {
      'doppel-drift': { command: 'node', args: ['C:/old/place/server.mjs'], disabled: true, autoApprove: ['check_drift', 'my_own_tool'] },
      other: { command: 'x' },
    } }));
    runInit(project, PACKAGE_DIR);
    const entry = readJson(MCP).mcpServers['doppel-drift'];
    expect(entry.autoApprove).toEqual(expect.arrayContaining(['check_drift', 'list_trace', 'check_diagrams', 'my_own_tool']));
    expect(entry.disabled).toBe(true);
    expect(entry.args[0]).not.toContain('old/place');
    expect(readJson(MCP).mcpServers.other).toEqual({ command: 'x' });
  });

  it('says what is out of date, and is quiet once it is current', async () => {
    // @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
    const { setupStatus } = await import('../bin/init.mjs') as { setupStatus: (r: string) => { outdated: string[]; upToDate: boolean } };
    mkdirSync(join(project, '.kiro/steering'), { recursive: true });
    mkdirSync(join(project, '.kiro/settings'), { recursive: true });
    writeFileSync(join(project, STEER), OLD);
    writeFileSync(join(project, MCP), JSON.stringify({ mcpServers: { 'doppel-drift': { command: 'node', args: ['x'], autoApprove: ['check_drift'] } } }));
    expect(setupStatus(project).outdated).toEqual(['steering rules', 'the Kiro CLI agent', 'the proposal publishing tool']);
    runInit(project, PACKAGE_DIR);
    expect(setupStatus(project).upToDate).toBe(true);
  });
});
