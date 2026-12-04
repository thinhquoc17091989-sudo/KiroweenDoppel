#!/usr/bin/env node
/**
 * Doppelgeist's own MCP server: lets Kiro ask, mid-conversation, whether the code still matches
 * the architecture — instead of a human running a script afterwards and pasting the result
 * in. Task 10b; mcp/check-drift.mjs (task 10a) remains the CLI form of the same logic, and
 * both import src/core/trace.ts, so there is one implementation, not two.
 *
 * Tools:
 *   check_drift  — elements with no code, elements gone stale, orphaned trace rows
 *   list_trace   — requirement → element → code → test, so Kiro can answer "what
 *                  implements R8" by looking it up rather than guessing
 *   check_diagrams — whether each diagram of the draft proposal is small enough to review
 *   publish_proposal — the finished draft, checked, handed to the reviewer in one step
 *
 * Transport is stdio: Kiro spawns this process and speaks JSON-RPC over stdin/stdout.
 * Nothing may ever be written to stdout except protocol messages — a stray console.log
 * corrupts the stream and the connection dies. Diagnostics go to stderr.
 *
 * Register in .kiro/settings/mcp.json; see that file for the exact block.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { parse as parseArch } from '../dist-node/core/mermaid.js';
import { codeElements, computeStatus, emptyTrace, orphanRows, parseTrace } from '../dist-node/core/trace.js';
import { readArchitectureFiles } from './arch-files.mjs';
import { DRAFT_REL, checkDiagrams, publishDraft, readDraft } from './publish.mjs';
import { withMappedCode } from './codemap.mjs';

// The project root. Kiro launches the server with cwd set to the workspace; DOPPEL_ROOT
// overrides that for anyone running it from somewhere else.
const ROOT = process.env.DOPPEL_ROOT || process.cwd();

/**
 * How the agent should invoke update-trace.mjs from the project it is working in. Doppelgeist
 * often does not live inside that project (installed as a dependency, or run from a clone
 * elsewhere), so a bare "mcp/update-trace.mjs" is only right inside Doppelgeist's own repo —
 * telling an agent to run a path that does not resolve is worse than saying nothing.
 */
const UPDATE_TRACE_CMD = (() => {
  const abs = join(dirname(fileURLToPath(import.meta.url)), 'update-trace.mjs');
  const rel = relative(ROOT, abs).split('\\').join('/');
  return `node ${rel.startsWith('..') ? abs.split('\\').join('/') : rel}`;
})();

function loadArchitecture() {
  return codeElements(readArchitectureFiles(join(ROOT, 'architecture')).map((f) => ({ name: f.name, elements: parseArch(f.text).elements })));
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
      'after generation, and orphaned trace rows whose element no longer exists. Call it once, when a ' +
      'run of changes is done and before claiming the code matches the design: not after each element ' +
      'or task, and not when there is no architecture/*.md yet.',
    inputSchema: {},
  },
  async () => {
    const elements = loadArchitecture();
    if (!elements.length) return text('No architecture/*.md files found — nothing to check yet.');

    const trace = loadTrace();
    const entries = elements.some((e) => e.code?.length) ? withMappedCode(computeStatus(elements, trace), elements, ROOT) : computeStatus(elements, trace);
    const noCode = entries.filter((e) => e.state === 'no-code');
    const stale = entries.filter((e) => e.state === 'stale');
    const orphans = orphanRows(elements, trace);

    if (!noCode.length && !stale.length && !orphans.length) {
      return text(`No drift. All ${entries.length} element(s) are in sync with their generated code.`);
    }

    const lines = [`Drift found across ${entries.length} element(s):`];
    if (noCode.length) {
      lines.push('', `${noCode.length} with no generated code:`);
      for (const e of noCode) lines.push(`  - ${e.id} (${e.name}) — no code recorded for it yet`);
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
    let entries = elements.some((e) => e.code?.length) ? withMappedCode(computeStatus(elements, trace), elements, ROOT) : computeStatus(elements, trace);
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
      `Check every diagram of your draft proposal (${DRAFT_REL}, or the proposals file when there is no draft) ` +
      'and every approved one (architecture/) against the size limits, and say which must be split. ' +
      'Call this while you work on a draft: a diagram that is too big to follow cannot be reviewed, ' +
      'so it has to be split into levels before you publish it.',
    inputSchema: {},
  },
  async () => {
    const draft = readDraft(ROOT);
    const { lines } = checkDiagrams(ROOT, draft ?? undefined);
    return text([draft !== null ? `Checking the draft, ${DRAFT_REL}:` : 'Checking the proposals file (no draft):', '', ...lines].join('\n'));
  },
);

server.registerTool(
  'publish_proposal',
  {
    title: 'Hand the finished proposal to the reviewer',
    description:
      `Publish your draft (${DRAFT_REL}) to the reviewer, once it is complete. It is checked like ` +
      'check_diagrams; a draft with a diagram that must be split is refused, with the reasons. ' +
      'Otherwise it replaces the proposals file in one step and Doppelgeist shows it. Call this once, at ' +
      'the end, never part-way: the reviewer sees exactly what you publish. Give `why`: it is kept with ' +
      'this version of the diagram, so a reviewer stepping through the history later knows what it was for.',
    inputSchema: {
      why: z.string().optional().describe('One or two sentences in the user\'s terms: what this change does to the design and why, '
        + 'e.g. "Adds subscriptions (R7-R9): a registry and monthly invoicing; Garage now lets subscriber plates in." '
        + 'Say when blocks were merged, split or moved into a subsystem, and into which. '
        + 'When the request lists commits, start with one sentence on the whole change, then one line per changed block naming the commits it rests on by hash, '
        + 'e.g. "Safety: stops when an obstacle is nearer than the braking distance (a3f9c1e, 7e20b4d)."'),
      asked: z.string().optional().describe('The person\'s request this change answers, in their own words: its first sentence or two, '
        + 'e.g. "Add a ground control station command link to the flight controller." Leave it out when Doppelgeist asked you '
        + '(an update because the code changed, a sketch in Ghost mode): Doppelgeist keeps its own requests.'),
    },
  },
  async ({ why, asked }) => {
    const r = publishDraft(ROOT, { why, asked });
    if (!r.ok) return text([r.error, ...(r.report ? ['', ...r.report] : [])].join('\n'));
    // Doppelgeist not running yet: start it, as the hooks do when a proposal is written by hand.
    // DOPPEL_NO_OPEN=1 (tests) leaves that to whoever is driving.
    if (process.env.DOPPEL_NO_OPEN !== '1') try {
      spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'open-review.mjs')], {
        cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env },
      }).unref();
    } catch { /* the proposal is published either way; the reviewer can open Doppelgeist */ }
    return text([`Published to ${r.file}. Doppelgeist shows it to the reviewer now.`, '', ...r.report,
      '', 'Tell the user the proposal is waiting for their review in Doppelgeist, then stop.'].join('\n'));
  },
);

server.registerTool(
  'confirm_unchanged',
  {
    title: 'Tell the reviewer a diagram still matches the code',
    description:
      'When Doppelgeist asks you to bring a diagram up to date because its code changed, and having read ' +
      'the code the diagram still says what it does, call this instead of publishing it unchanged. ' +
      'The reviewer sees your reason in Doppelgeist and accepts it with the rest of your update. ' +
      'Without it your answer is only in the chat, and the review keeps warning that the code changed. ' +
      'The same for a behaviour view you were asked to redraw (a .activity, .seq or .state file) that still shows what the code does.',
    inputSchema: {
      diagram: z.string().describe('The diagram\'s path under architecture/, without .md, e.g. "ticket-holds" or "ticket-holds/holds"; a view\'s the same way, e.g. "ticket-holds/holds/hold-seat.activity".'),
      reason: z.string().describe('One line on why it still matches, e.g. "The changes are inside Checkout, Holds and Seating, '
        + 'which open into their own diagrams and are updated there; the overview\'s blocks and links are the same."'),
    },
  },
  async ({ diagram, reason }) => {
    const { diagramKey, recordUnchanged } = await import('../dev/history.mjs');
    const key = diagramKey(diagram);
    if (!existsSync(join(ROOT, 'architecture', `${key}.md`))) return text(`There is no architecture/${key}.md. Give the path of an approved diagram, without .md.`);
    if (!String(reason ?? '').trim()) return text('Give a reason: one line on why the diagram still says what the code does.');
    recordUnchanged(ROOT, key, reason);
    return text(`Recorded: architecture/${key}.md still matches the code. Doppelgeist shows your reason to the reviewer, who accepts it with your update.`);
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`doppel-drift MCP server ready (root: ${ROOT})`); // stderr: safe, stdout is the protocol
