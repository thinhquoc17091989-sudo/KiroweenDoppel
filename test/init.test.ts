import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// @ts-expect-error - plain .mjs module, no types, deliberately kept dependency-free
import { runInit, cleanDemoContent } from '../bin/init.mjs';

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
    const serverPath = readJson(MCP).mcpServers['doppel-drift'].args[0];
    expect(existsSync(serverPath), `mcp.json points at ${serverPath}, which does not exist`).toBe(true);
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

describe('cleanDemoContent', () => {
  it('removes only listed demo files and leaves everything else', () => {
    mkdirSync(join(project, 'src'), { recursive: true });
    mkdirSync(join(project, 'architecture'), { recursive: true });
    writeFileSync(join(project, 'src/moisture-sensor.ts'), 'demo');
    writeFileSync(join(project, 'src/my-own-code.ts'), 'mine');
    writeFileSync(join(project, 'architecture/plant-watering.md'), 'demo');
    writeFileSync(join(project, 'architecture/my-system.md'), 'mine');

    const removed = cleanDemoContent(project);

    expect(existsSync(join(project, 'src/moisture-sensor.ts'))).toBe(false);
    expect(existsSync(join(project, 'architecture/plant-watering.md'))).toBe(false);
    expect(existsSync(join(project, 'src/my-own-code.ts')), 'must not touch the user\'s own code').toBe(true);
    expect(existsSync(join(project, 'architecture/my-system.md')), 'must not touch their architecture').toBe(true);
    expect(removed).toContain('src/moisture-sensor.ts');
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
    // nothing to review — which is half of what Doppel is for. The rule lived only in
    // Doppel's own repository, so every project it set up behaved differently from the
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
    // to notice a file changed and start Doppel by hand, which is the friction that makes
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

      // A repo-relative command works only inside Doppel's own checkout. Every project
      // Doppel sets up lives somewhere else, so the path has to resolve from there.
      for (const command of [ide.then.command, cli.hooks[0].action.command]) {
        const script = command.replace(/^node\s+/, '').replace(/^"|"$/g, '');
        expect(existsSync(script), `hook command does not resolve: ${command}`).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('joining the spec workflow', () => {
  it('hooks the design step in both schemas, with a command that resolves', () => {
    // Kiro writes design.md itself, and hooks fire for saves Kiro makes. That is the one
    // reliable place for Doppel to join the spec flow: the design lands, becomes an
    // architecture file, and a person sees it before tasks or code exist.
    const dir = mkdtempSync(join(tmpdir(), 'doppel-spec-'));
    try {
      runInit(dir, PACKAGE_DIR, {});
      const hooks = join(dir, '.kiro', 'hooks');
      const ide = JSON.parse(readFileSync(join(hooks, 'import-design-on-spec.kiro.hook'), 'utf8'));
      const cli = JSON.parse(readFileSync(join(hooks, 'import-design-on-spec.json'), 'utf8'));

      expect(ide.when.patterns.some((p: string) => p.includes('specs') && p.endsWith('design.md'))).toBe(true);
      expect(cli.hooks[0].matcher).toMatch(/design/);
      for (const command of [ide.then.command, cli.hooks[0].action.command]) {
        expect(existsSync(command.replace(/^node\s+/, '')), `does not resolve: ${command}`).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tells Kiro how to draw an architecture Doppel can actually read', () => {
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
describe('the files init writes are readable by Doppel itself', () => {
  it('writes a proposals file the architecture parser understands', async () => {
    const { parse } = await import('../src/core/mermaid');
    runInit(project, PACKAGE_DIR);
    const m = parse(readFileSync(join(project, 'proposals.md'), 'utf8'));
    expect(m.elements.length, 'the starter has elements').toBeGreaterThan(0);
    expect(m.links.length, 'the starter has a link between them').toBeGreaterThan(0);
    expect(m.elements.every((e) => e.status === 'proposed'), 'nothing starts approved').toBe(true);
    expect(m.elements.every((e) => e.desc), 'every starter element says what it is for').toBe(true);
    // The starter is also the worked example of a subsystem, so it must declare one.
    expect(m.groups.length).toBeGreaterThan(0);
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
