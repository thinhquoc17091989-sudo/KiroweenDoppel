/**
 * Doppelgeist in the Kiro CLI: a `doppel` agent, and Doppelgeist's hooks for an agent someone already has.
 *
 * In the CLI, hooks only run as part of an agent (see cli-hook.mjs for what was measured), so
 * there are two ways in:
 *
 *   doppelAgent        `.kiro/agents/doppel.json`: the CLI's default agent with Doppelgeist's hooks.
 *                      For people who use the default agent: `kiro-cli chat --agent doppel`.
 *   mergeDoppelHooks   Doppelgeist's hooks added to an agent file of their own. People who use the
 *                      CLI heavily have agents with their own tools, permissions and context,
 *                      and would never swap those for ours; this touches only Doppelgeist's entries.
 *
 * The hook commands use absolute paths. The CLI may be started in a subfolder, and an agent in
 * `~/.kiro/agents` is used from every project, so a path relative to one project would break.
 * A path into the installed extension changes with each version; the extension repoints them.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { viaLauncher } from './project-launcher.mjs';

export const AGENT_REL = '.kiro/agents/doppel.json';

/** How a hook entry is recognised as Doppelgeist's own, so updating or removing never touches others. */
const OURS = /cli-hook\.mjs/;

const abs = (packageDir, rel) => join(packageDir, rel).split('\\').join('/');

/**
 * Doppelgeist's hooks in the CLI's agent schema. A project's own agent runs them through the launcher
 * setup put in the project (project-launcher.mjs), so it names no install folder; the person's own
 * agents in ~/.kiro/agents serve every project, and name it.
 */
export function doppelHooks(packageDir, { project = false } = {}) {
  const hook = project ? `node ${viaLauncher('bin/cli-hook.mjs')}` : `node "${abs(packageDir, 'bin/cli-hook.mjs')}"`;
  return {
    // What this prints reaches Kiro: approvals made in Doppelgeist, and code they now need.
    userPromptSubmit: [{ command: `${hook} prompt` }],
    // Runs after every tool and acts only on a proposal or a spec design being written.
    postToolUse: [{ matcher: '*', command: `${hook} after-tool` }],
    // Kiro's turn is over: a draft it never published is pointed out to the reviewer.
    stop: [{ command: `${hook} stop` }],
  };
}

/**
 * The `doppel` agent: what the CLI's built-in default agent loads, plus Doppelgeist's hooks, so
 * choosing it costs nothing the default would have given.
 */
export function doppelAgent(packageDir, { project = false } = {}) {
  return {
    name: 'doppel',
    description: "Kiro's default agent plus Doppelgeist: a drift report before every prompt, and the architecture review opens when Kiro writes a proposal or a spec design.",
    tools: ['*'],
    resources: [
      'file://AGENTS.md',
      'file://README.md',
      'file://.kiro/steering/**/*.md',
      'skill://.kiro/skills/*/SKILL.md',
      'skill://~/.kiro/skills/*/SKILL.md',
    ],
    includeMcpJson: true,
    hooks: doppelHooks(packageDir, { project }),
  };
}

/**
 * Adds Doppelgeist's hooks to an existing agent file, or with `remove` takes them out.
 *
 * Only entries recognised as Doppelgeist's are replaced or removed; every other hook, and every other
 * field, stays as it was. The file is kept once as `<name>.json.doppel-bak` before Doppelgeist first
 * changes it. A file that does not parse is left alone and reported, never rewritten.
 */
export function mergeDoppelHooks(file, packageDir, { remove = false } = {}) {
  if (!existsSync(file)) return { ok: false, why: `no agent file at ${file}` };
  const before = readFileSync(file, 'utf8');
  let agent;
  try { agent = JSON.parse(before); } catch {
    return { ok: false, why: `${file} is not valid JSON, so it was left untouched` };
  }
  if (!agent || typeof agent !== 'object' || Array.isArray(agent)) return { ok: false, why: `${file} is not an agent file` };

  const hooks = agent.hooks && typeof agent.hooks === 'object' && !Array.isArray(agent.hooks) ? agent.hooks : {};
  const ours = doppelHooks(packageDir);
  const events = new Set([...Object.keys(hooks), ...Object.keys(ours)]);
  for (const event of events) {
    const kept = (Array.isArray(hooks[event]) ? hooks[event] : [])
      .filter((h) => !(h && typeof h.command === 'string' && OURS.test(h.command)));
    const next = remove ? kept : [...kept, ...(ours[event] ?? [])];
    if (next.length) hooks[event] = next;
    else delete hooks[event];
  }
  if (Object.keys(hooks).length) agent.hooks = hooks;
  else delete agent.hooks;

  const after = `${JSON.stringify(agent, null, 2)}\n`;
  if (after === before) return { ok: true, changed: false };
  const backup = `${file}.doppel-bak`;
  if (!existsSync(backup)) copyFileSync(file, backup);
  writeFileSync(file, after, 'utf8');
  return { ok: true, changed: true, backup };
}

/** Whether an agent file already carries Doppelgeist's hooks. */
export function hasDoppelHooks(file) {
  try {
    const agent = JSON.parse(readFileSync(file, 'utf8'));
    return Object.values(agent.hooks ?? {}).some((list) => Array.isArray(list)
      && list.some((h) => h && typeof h.command === 'string' && OURS.test(h.command)));
  } catch { return false; }
}
