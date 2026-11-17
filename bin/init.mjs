/**
 * `doppel init` — scaffolds a HOST project so Kiro actually knows about Doppel there.
 *
 * Serving the review page is the easy half; without this, a project gets the UI and no Kiro
 * integration at all: no steering telling Kiro what the approved architecture is, no hook
 * regenerating code when it changes, no MCP server to check drift. This writes those.
 *
 * Every generated path points at wherever Doppel actually lives relative to the host
 * project, because `node mcp/server.mjs` is only correct inside Doppel's own repo — in a
 * project that installed it, the scripts sit under node_modules.
 *
 * Never overwrites. Existing files are reported and left alone, so re-running is safe and a
 * project that has customised its steering does not silently lose it.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/**
 * Doppel's own demo content, by exact path. Only ever removed by an explicit `--clean`,
 * and only these paths — never a glob, never a directory sweep, because this deletes files
 * in someone's project. Everything here is demo material shipped with Doppel; none of it is
 * Doppel's implementation (src/core, src/ui, src/main.ts, mcp/, dev/, bin/ all stay).
 *
 * This matters for the "rename Doppel's folder and build in it" route: without clearing
 * these, plant-watering becomes YOUR approved architecture, trace.json claims five elements
 * you never wrote, and the drift checker cheerfully reports no drift about all of it.
 */
const DEMO_CONTENT = [
  'architecture/plant-watering.md',
  'architecture/layout.json',
  'trace.json',
  'src/moisture-sensor.ts',
  'src/moisture-reading.ts',
  'src/pump-driver.ts',
  'src/scheduler.ts',
  'src/watering-controller.ts',
  'test/moisture-sensor.test.ts',
  'test/pump-driver.test.ts',
  'test/scheduler.test.ts',
  'test/watering-controller.test.ts',
  'test/samples.test.ts',
  'samples/plant-watering/proposals.md',
  'samples/plant-watering/watering-controller.state.md',
  'samples/plant-watering/skip-watering-decision.activity.md',
  'samples/plant-watering/skip-watering-on-rain.seq.md',
];

export function cleanDemoContent(projectRoot) {
  const removed = [];
  for (const rel of DEMO_CONTENT) {
    const abs = join(projectRoot, rel);
    if (!existsSync(abs)) continue;
    rmSync(abs, { force: true });
    removed.push(rel);
  }
  return removed;
}

/** Path to a Doppel script as the HOST project should refer to it. */
function scriptPath(projectRoot, packageDir, rel) {
  const abs = join(packageDir, rel);
  const relPath = relative(projectRoot, abs).split('\\').join('/');
  // If Doppel sits outside the project entirely (running from a clone elsewhere), a
  // relative path would escape upward and break once anything moves; use absolute.
  return relPath.startsWith('..') ? abs.split('\\').join('/') : relPath;
}

const STEERING = `---
inclusion: always
---
# Approved architecture

The approved architecture for this project is in \`architecture/*.md\`. Read it before you
write or change any code.

#[[folder:architecture]]

## Rules

- Element ids are the stable identity. An element carries a \`%% id:\` comment whenever its
  id is not simply its mermaid key, lower-cased and hyphenated.
  Refer to an element by its id in code, tests, comments and trace.json — never by its
  display name or alias, because a reviewer may rename those and the id will not change.
- Code for an element goes in \`src/<element-id>.ts\`; its test in \`test/<element-id>.test.ts\`.
- After writing or changing an element's files, record it by running the update-trace script
  (see .kiro/hooks/on-architecture-change.json for the exact command). Never hand-write a
  hash into trace.json — it must come from the script, or drift reporting becomes wrong.
- Do not write code for anything that is not in \`architecture/*.md\`. A proposals file is
  not approved and is not part of this architecture until a reviewer approves it.

## Architecture first, without being asked

When someone describes a new requirement, feature or change to this system, **propose the
architecture before writing any code**, even if they never mention architecture. They should
not have to ask for it: asking for a feature IS asking for the design of that feature.

1. Work out which elements the change needs: new ones, and existing ones that must change.
2. Write them into the proposals file (\`proposals.md\` at the project root, or whichever
   proposals file this project already uses) as PROPOSED, never straight into
   \`architecture/\`. Status lives in the Status column of the attributes table: a new element
   is \`proposed\`, and an approved element you are changing becomes \`modified\`. Keep each
   element's id stable.
3. Say in one or two lines what you proposed and why, then **stop and let the reviewer
   decide**. Do not generate code for a proposed element.

The reviewer approves in Doppel, which writes \`architecture/*.md\`, and the code is
generated from there. That is the point: a person agrees to the design before any code
exists, and nothing is built from a design nobody looked at.

Only skip this and go straight to code when the change touches no element at all — a typo,
a comment, a test tweak, a config value.


## Writing the Architecture section of a spec design

When you write \`design.md\` for a spec, the Architecture section is read by a person who has
to approve it, and by Doppel, which turns it into a reviewable diagram. Both need the same
thing: say what each part IS, not only what it is called.

- Draw the architecture as a **mermaid flowchart**, one node per part, with an arrow for
  every real dependency. A part nobody draws an arrow to or from is usually missing one.
- **Mark the kind of each node by its shape**, because a reader cannot tell a screen from a
  database from a third-party API by its name:
  - \`Name[Thing]\` a process, service or module that runs
  - \`Name[(Thing)]\` a datastore: database, cache, file, log
  - \`Name[/Thing/]\` a screen or anything a person interacts with
  - \`Name[[Thing]]\` a system outside this project that you do not control
  - \`Name>Thing]\` a queue, topic or stream that buffers between two parts
- **Put each subsystem in its own \`subgraph\`**, once there is more than a handful of parts.
  A reader understands "five subsystems, and this is how they talk" long before they can
  understand twenty-four boxes, and the grouping is something only the design knows — it
  cannot be worked out from the arrows afterwards. Give the subgraph a key and a name:

  \`\`\`
  subgraph ordering[Order handling]
    OrderApi[Order API]
    OrderStore[(Order store)]
  end
  \`\`\`

  Group by what the parts are FOR, not by what they are made of: "Ordering" is a subsystem,
  "Services" and "Databases" are not. Put a part in at most one subgraph, and leave it out
  of all of them rather than forcing it somewhere it does not belong. Doppel draws a frame
  per subgraph and gives each one its own band of the diagram, so a grouping that reflects
  the real system reads as rows of subsystems crossed by the flow through them.
- Give every node a **Components table row** with a one-line responsibility written as a
  verb phrase, and the requirement numbers it serves. The responsibility is shown on the
  block in the review, so "Validates and stores deck edits" is useful and "Deck logic" is not.
- Name the node in the diagram and the module in the table so they clearly match. If the
  diagram says \`DeckSvc[Deck service]\`, the table row should be \`deck-service.js\` and not
  something unrelated.

Doppel imports that section the moment the design is saved and opens it for review. Nothing
is generated from it until a person approves it, so it is worth being explicit: an element
whose kind or responsibility is vague gets approved as a vague element.
`;

const PROPOSALS_STARTER = `# proposals

Proposals awaiting review. Dashed links (\`-.->\`) are proposed. Each element carries a
stable id, so renaming its display name never changes what the code and trace refer to.
Approve these in Doppel and they become \`architecture/*.md\`.

\`\`\`mermaid
flowchart TD
  subgraph example[Example subsystem]
    ExampleService[Example service]
    ExampleStore[(Example store)]
  end

  ExampleService -.-> ExampleStore
\`\`\`

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| ExampleService | Replace this with what the service actually does | R1 | proposed |
| ExampleStore | Replace this with what the store actually holds | R1 | proposed |
`;

export function runInit(projectRoot, packageDir, { clean = false } = {}) {
  const created = [];
  const skipped = [];
  const merged = [];
  const failed = [];
  // Clear first, so the starter proposals.md and architecture/ below are written into a
  // project with no leftover demo content rather than alongside it.
  const removed = clean ? cleanDemoContent(projectRoot) : [];

  const write = (relPath, contents) => {
    const abs = join(projectRoot, relPath);
    if (existsSync(abs)) { skipped.push(relPath); return; }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, contents);
    created.push(relPath);
  };

  const serverJs = scriptPath(projectRoot, packageDir, 'mcp/server.mjs');
  const updateJs = scriptPath(projectRoot, packageDir, 'mcp/update-trace.mjs');
  const driftJs = scriptPath(projectRoot, packageDir, 'mcp/check-drift.mjs');
  const openReviewJs = scriptPath(projectRoot, packageDir, 'bin/open-review.mjs');
  const importDesignJs = scriptPath(projectRoot, packageDir, 'bin/import-design.mjs');

  // architecture/ must exist, or there is nowhere for an approval to land.
  const archDir = join(projectRoot, 'architecture');
  if (!existsSync(archDir)) { mkdirSync(archDir, { recursive: true }); created.push('architecture/'); }
  else skipped.push('architecture/');

  write('proposals.md', PROPOSALS_STARTER);
  write('.kiro/steering/architecture.md', STEERING);

  // One prompt, written into both hook files below, so the two can never say different
  // things about how to generate code.
  const hookPrompt =
    'An approved architecture file under architecture/ changed. Read .kiro/steering/architecture.md and the changed file. ' +
    'For each approved element that is new or whose block changed, generate or update src/<element-id>.ts and ' +
    'test/<element-id>.test.ts. Do not touch unchanged elements. After writing each element\'s files, run ' +
    `\`node ${updateJs} <element-id>\` to record it — never hand-write a trace.json row, its hash must come from that script. ` +
    'Then call the check_drift MCP tool and fix anything it reports.';

  const hookDescription =
    'When an approved architecture file is saved, generate or update code and tests for the changed elements, then record and check them.';

  write('.kiro/hooks/on-architecture-change.json', JSON.stringify({
    version: 'v1',
    hooks: [{
      name: 'On architecture change',
      description: hookDescription,
      enabled: true,
      trigger: 'PostFileSave',
      matcher: 'architecture/.*\\.md$',
      action: { type: 'agent', prompt: hookPrompt },
    }],
  }, null, 2) + '\n');

  /**
   * The same hook again in the IDE's own schema, and it is not optional.
   *
   * Kiro reads `*.kiro.hook` in the IDE and the `.json` form from the CLI; neither reads
   * the other. A project given only the .json gets a hook that appears in the IDE's hook
   * list and never fires — which is exactly how an approval produced no code at all, twice,
   * because this template shipped only one of the two formats. Patterns are globs here, not
   * regexes, and a glob does not cross a slash, so the nested form has to be listed too or
   * diagrams inside feature folders are silently ignored.
   */
  write('.kiro/hooks/on-architecture-change.kiro.hook', JSON.stringify({
    enabled: true,
    name: 'On architecture change',
    description: hookDescription,
    version: '1',
    when: { type: 'fileEdited', patterns: ['architecture/*.md', 'architecture/**/*.md'] },
    then: { type: 'askAgent', prompt: hookPrompt },
  }, null, 2) + '\n');

  /**
   * Open the review page the moment a proposal is written.
   *
   * Without this, the agent proposes an architecture and then nothing happens: the reviewer
   * has to notice a file changed and start Doppel by hand, which is exactly the friction
   * that makes people skip the review. The script behind it is almost always a no-op — a
   * running Doppel already surfaces the proposal itself — and it returns immediately rather
   * than blocking the agent's turn on a server.
   *
   * Written in both schemas for the same reason as the architecture hook: the IDE reads
   * *.kiro.hook and the CLI reads the .json form, and neither reads the other.
   */
  const proposalPatterns = ['proposals.md', 'doppel/proposals.md'];
  const openDescription = 'When the agent writes a proposal, open Doppel so the reviewer sees it without being told.';

  write('.kiro/hooks/open-review-on-proposal.kiro.hook', JSON.stringify({
    enabled: true,
    name: 'Open review on proposal',
    description: openDescription,
    version: '1',
    when: { type: 'fileEdited', patterns: proposalPatterns },
    then: { type: 'runCommand', command: `node ${openReviewJs}` },
  }, null, 2) + '\n');

  write('.kiro/hooks/open-review-on-proposal.json', JSON.stringify({
    version: 'v1',
    hooks: [{
      name: 'Open review on proposal',
      description: openDescription,
      enabled: true,
      trigger: 'PostFileSave',
      matcher: '(^|/)(doppel/)?proposals\\.md$',
      action: { type: 'command', command: `node ${openReviewJs}`, timeout: 20 },
    }],
  }, null, 2) + '\n');

  /**
   * The spec workflow's design step, handed to a reviewer.
   *
   * Kiro writes design.md itself, and file hooks fire reliably for saves Kiro makes — which
   * is the one thing about hooks this project has confirmed the hard way. So this is where
   * Doppel can join the spec flow without depending on anything subtler: the design lands,
   * it becomes an architecture file, and the review page opens before tasks or code exist.
   */
  const designDescription = 'When a spec design is written, import it as architecture and open it for review before any code is generated.';

  write('.kiro/hooks/import-design-on-spec.kiro.hook', JSON.stringify({
    enabled: true,
    name: 'Review the spec design',
    description: designDescription,
    version: '1',
    when: { type: 'fileEdited', patterns: ['.kiro/specs/*/design.md', '.kiro/specs/**/design.md'] },
    then: { type: 'runCommand', command: `node ${importDesignJs}` },
  }, null, 2) + '\n');

  write('.kiro/hooks/import-design-on-spec.json', JSON.stringify({
    version: 'v1',
    hooks: [{
      name: 'Review the spec design',
      description: designDescription,
      enabled: true,
      trigger: 'PostFileSave',
      matcher: '\\.kiro/specs/[^/]+/design\\.md$',
      action: { type: 'command', command: `node ${importDesignJs}`, timeout: 60 },
    }],
  }, null, 2) + '\n');

  write('.kiro/hooks/drift-on-prompt.json', JSON.stringify({
    version: 'v1',
    hooks: [{
      name: 'Drift check on every prompt',
      description: 'File hooks only see agent-made saves, so approvals made in the Doppel UI are picked up here instead: report drift before each prompt.',
      enabled: true,
      trigger: 'PromptSubmit',
      action: { type: 'command', command: `node ${driftJs} --brief`, timeout: 20 },
    }],
  }, null, 2) + '\n');

  // mcp.json is MERGED, not skipped. A project already using Kiro almost certainly has
  // other servers registered here; skipping it (as every other file here is skipped) would
  // silently leave doppel-drift unregistered, and the user would get no MCP tool with
  // nothing but a "left untouched" line to explain why. Merging touches only our own key.
  const mcpRel = '.kiro/settings/mcp.json';
  const mcpAbs = join(projectRoot, mcpRel);
  const ourServer = {
    command: 'node',
    args: [serverJs],
    disabled: false,
    autoApprove: ['check_drift', 'list_trace'],
  };

  if (!existsSync(mcpAbs)) {
    mkdirSync(dirname(mcpAbs), { recursive: true });
    writeFileSync(mcpAbs, JSON.stringify({ mcpServers: { 'doppel-drift': ourServer } }, null, 2) + '\n');
    created.push(mcpRel);
  } else {
    let existing;
    try {
      existing = JSON.parse(readFileSync(mcpAbs, 'utf8'));
    } catch {
      // Malformed JSON: leave it completely alone. Overwriting someone's whole MCP config
      // because it had a trailing comma would be far worse than not registering ourselves.
      failed.push(`${mcpRel} — could not be parsed as JSON, so it was left untouched. Add this to "mcpServers" by hand:\n      "doppel-drift": ${JSON.stringify(ourServer)}`);
      return { created, skipped, removed, merged, failed, projectRoot };
    }
    const servers = existing.mcpServers ?? (existing.mcpServers = {});
    const had = Object.prototype.hasOwnProperty.call(servers, 'doppel-drift');
    const unchanged = had && JSON.stringify(servers['doppel-drift']) === JSON.stringify(ourServer);
    if (unchanged) {
      skipped.push(`${mcpRel} (doppel-drift already registered)`);
    } else {
      servers['doppel-drift'] = ourServer;
      writeFileSync(mcpAbs, JSON.stringify(existing, null, 2) + '\n');
      const others = Object.keys(servers).filter((k) => k !== 'doppel-drift');
      merged.push(
        `${mcpRel} — ${had ? 'updated' : 'added'} "doppel-drift"` +
        (others.length ? `, left ${others.length} other server(s) untouched: ${others.join(', ')}` : ''),
      );
    }
  }

  return { created, skipped, removed, merged, failed, projectRoot };
}

export function reportInit({ created, skipped, removed = [], merged = [], failed = [], projectRoot }) {
  console.log(`Doppel init — ${projectRoot}\n`);
  // Deletions are reported first and in full: a command that removes files from someone's
  // project must never be quiet about which ones.
  if (removed.length) {
    console.log("  removed Doppel's demo content:");
    for (const f of removed) console.log(`    - ${f}`);
    console.log('');
  }
  if (created.length) {
    console.log('  created:');
    for (const f of created) console.log(`    + ${f}`);
  }
  if (merged.length) {
    console.log('  merged into existing config:');
    for (const f of merged) console.log(`    ~ ${f}`);
  }
  if (skipped.length) {
    console.log('  already there, left untouched:');
    for (const f of skipped) console.log(`    · ${f}`);
  }
  if (failed.length) {
    console.log('\n  NEEDS YOUR ATTENTION:');
    for (const f of failed) console.log(`    ! ${f}`);
  }
  console.log('\n  Next:');
  console.log('    1. Edit proposals.md, or ask Kiro to propose an architecture for this project.');
  console.log('    2. Run the tool and approve what you want: elements become architecture/*.md.');
  console.log('    3. Kiro then has steering, a hook, and the check_drift MCP tool for this project.\n');
}

export { scriptPath as _scriptPath };
