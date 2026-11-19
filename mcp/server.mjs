#!/usr/bin/env node
/**
 * Doppel's own MCP server: lets Kiro ask, mid-conversation, whether the code still matches
 * the architecture — instead of a human running a script afterwards and pasting the result
 * in. Task 10b; mcp/check-drift.mjs (task 10a) remains the CLI form of the same logic, and
 * both import src/core/trace.ts, so there is one implementation, not two.
 *
 * Tools:
 *   check_drift  — elements with no code, elements gone stale, orphaned trace rows
 *   list_trace   — requirement → element → code → test, so Kiro can answer "what
 *                  implements R8" by looking it up rather than guessing
 *
 * Transport is stdio: Kiro spawns this process and speaks JSON-RPC over stdin/stdout.
 * Nothing may ever be written to stdout except protocol messages — a stray console.log
 * corrupts the stream and the connection dies. Diagnostics go to stderr.
 *
 * Register in .kiro/settings/mcp.json; see that file for the exact block.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { parse as parseArch } from '../dist-node/core/mermaid.js';
import { approvedElements, computeStatus, emptyTrace, orphanRows, parseTrace } from '../dist-node/core/trace.js';
import { readArchitectureFiles } from './arch-files.mjs';
import { LIMITS, needsSplit, reviewability } from '../dist-node/core/limits.js';
import { defaultTarget, levelOfTarget } from '../dist-node/core/paths.js';
import { splitProposals } from '../dist-node/core/proposals.js';
import { contextIds, withoutPorts } from '../dist-node/core/ports.js';

// The project root. Kiro launches the server with cwd set to the workspace; DOPPEL_ROOT
// overrides that for anyone running it from somewhere else.
const ROOT = process.env.DOPPEL_ROOT || process.cwd();

/**
 * How the agent should invoke update-trace.mjs from the project it is working in. Doppel
 * often does not live inside that project (installed as a dependency, or run from a clone
 * elsewhere), so a bare "mcp/update-trace.mjs" is only right inside Doppel's own repo —
 * telling an agent to run a path that does not resolve is worse than saying nothing.
 */
const UPDATE_TRACE_CMD = (() => {
  const abs = join(dirname(fileURLToPath(import.meta.url)), 'update-trace.mjs');
  const rel = relative(ROOT, abs).split('\\').join('/');
  return `node ${rel.startsWith('..') ? abs.split('\\').join('/') : rel}`;
})();

function loadArchitecture() {
  return approvedElements(readArchitectureFiles(join(ROOT, 'architecture')).flatMap((f) => parseArch(f.text).elements));
}

function loadTrace() {
  const p = join(ROOT, 'trace.json');
  if (!existsSync(p)) return emptyTrace();
  try { return parseTrace(readFileSync(p, 'utf8')); } catch { return emptyTrace(); }
}

/** One text block back to the agent. MCP content is a list; a single text entry is enough
 *  here, and plain prose reads better in Kiro's context than JSON it has to re-parse. */
const text = (s) => ({ content: [{ type: 'text', text: s }] });

const server = new McpServer({ name: 'doppel-drift', version: '0.1.0' });

server.registerTool(
  'check_drift',
  {
    title: 'Check architecture drift',
    description:
      'Compare the approved architecture (architecture/*.md) against trace.json and report ' +
      'elements with no generated code, elements whose code is stale because the element changed ' +
      'after generation, and orphaned trace rows whose element no longer exists. Call this before ' +
      'claiming the code matches the design, and after generating or changing any element.',
    inputSchema: {},
  },
  async () => {
    const elements = loadArchitecture();
    if (!elements.length) return text('No architecture/*.md files found — nothing to check yet.');

    const trace = loadTrace();
    const entries = computeStatus(elements, trace);
    const noCode = entries.filter((e) => e.state === 'no-code');
    const stale = entries.filter((e) => e.state === 'stale');
    const orphans = orphanRows(elements, trace);

    if (!noCode.length && !stale.length && !orphans.length) {
      return text(`No drift. All ${entries.length} element(s) are in sync with their generated code.`);
    }

    const lines = [`Drift found across ${entries.length} element(s):`];
    if (noCode.length) {
      lines.push('', `${noCode.length} with no generated code:`);
      for (const e of noCode) lines.push(`  - ${e.id} (${e.name}) — expected src/${e.id}.ts`);
    }
    if (stale.length) {
      lines.push('', `${stale.length} stale (element changed after its code was generated):`);
      for (const e of stale) lines.push(`  - ${e.id} (${e.name}) — ${e.codePath}`);
    }
    if (orphans.length) {
      lines.push('', `${orphans.length} orphaned trace row(s) (element no longer in the architecture):`);
      for (const r of orphans) lines.push(`  - ${r.id} — ${r.codePath}`);
    }
    lines.push('', `To fix: regenerate or update the named files, then run \`${UPDATE_TRACE_CMD} <element-id>\` for each. Never hand-write a trace.json hash.`);
    return text(lines.join('\n'));
  },
);

server.registerTool(
  'list_trace',
  {
    title: 'List architecture trace',
    description:
      'List every architecture element with the requirements it satisfies, its generated code and ' +
      'test file, and whether it is in sync. Use this to answer questions like "what implements R8" ' +
      'or "which file covers this element" without searching the repository.',
    inputSchema: {
      requirement: z
        .string()
        .optional()
        .describe('Optional requirement id (for example "R8") to list only elements satisfying it.'),
    },
  },
  async ({ requirement }) => {
    const elements = loadArchitecture();
    if (!elements.length) return text('No architecture/*.md files found — nothing to list yet.');

    const trace = loadTrace();
    let entries = computeStatus(elements, trace);
    if (requirement) {
      const want = requirement.trim().toUpperCase();
      entries = entries.filter((e) => e.req.some((r) => r.toUpperCase() === want));
      if (!entries.length) return text(`No element satisfies ${requirement}.`);
    }

    const lines = [requirement ? `Elements satisfying ${requirement}:` : 'Architecture trace:'];
    for (const e of entries) {
      const req = e.req.length ? e.req.join(' ') : 'no requirement tagged';
      lines.push(`  - ${e.id} (${e.name}) [${req}] — ${e.state}; code ${e.codePath ?? 'none'}, test ${e.testPath ?? 'none'}`);
    }
    return text(lines.join('\n'));
  },
);

server.registerTool(
  'check_diagrams',
  {
    title: 'Check that each diagram is small enough to review',
    description:
      'Check every diagram you have proposed (proposals.md) and every approved one (architecture/) ' +
      'against the size limits, and say which must be split. Call this after writing or changing ' +
      'a proposal and BEFORE you tell the user it is ready: a diagram that is too big to follow ' +
      'cannot be reviewed, so it has to be split into levels first.',
    inputSchema: {},
  },
  async () => {
    const proposed = existsSync(join(ROOT, 'proposals.md'))
      ? splitProposals(readFileSync(join(ROOT, 'proposals.md'), 'utf8')).map((d) => ({
          where: 'proposed', target: defaultTarget(d.title).replace(/\.md$/, ''), model: parseArch(d.text),
        }))
      : [];
    const approved = readArchitectureFiles(join(ROOT, 'architecture'))
      .filter((f) => !/\.(state|seq|activity)\.md$/i.test(f.name))
      .map((f) => ({ where: 'approved', target: f.name.replace(/\.md$/, ''), model: parseArch(f.text) }));

    // a proposal for a diagram that already exists replaces it in this listing, not duplicates it
    const proposedTargets = new Set(proposed.map((d) => d.target));
    const diagrams = [...proposed, ...approved.filter((d) => !proposedTargets.has(d.target))];
    if (!diagrams.length) return text('No diagrams yet: nothing to check.');

    const known = new Set(diagrams.map((d) => d.target));
    const byTarget = new Map(diagrams.map((d) => [d.target, d]));
    const lines = [];
    let mustSplit = 0;
    for (const d of diagrams.sort((a, b) => a.target.localeCompare(b.target))) {
      // Blocks repeated from the level above are the subsystem's inputs and outputs, drawn as
      // pills on its frame; they are not its parts, and the steering asks for them, so they do
      // not count toward its size — the same count Doppel's canvas makes.
      const up = d.target.includes('/') ? byTarget.get(d.target.slice(0, d.target.lastIndexOf('/'))) : undefined;
      const own = up ? withoutPorts(d.model, contextIds(d.model, up.model)) : d.model;
      const r = reviewability(own, levelOfTarget(d.target), known);
      const bad = needsSplit(r);
      if (bad) mustSplit++;
      lines.push(
        `${bad ? 'SPLIT' : '  ok '}  ${d.target} (level ${r.level}, ${d.where}): ${r.blocks} blocks, ` +
        `${r.links} links, ${r.subsystems} subsystems, ${r.crossings} crossings`,
      );
      for (const i of r.issues) lines.push(`        ${i.verdict === 'split' ? 'must fix' : 'note'}: ${i.message}`);
    }
    lines.push('');
    lines.push(
      `Limits: ${LIMITS.blocks} blocks per diagram (${LIMITS.overviewBlocks} on an overview whose blocks open into ` +
      `other diagrams), ${LIMITS.subsystems} framed subsystems, ${LIMITS.crossings} crossings, ${LIMITS.levels} levels at most.`,
    );
    lines.push(mustSplit
      ? `${mustSplit} diagram(s) must be split before this is ready for review.`
      : 'Every diagram is small enough to review.');
    return text(lines.join('\n'));
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`doppel-drift MCP server ready (root: ${ROOT})`); // stderr: safe, stdout is the protocol
