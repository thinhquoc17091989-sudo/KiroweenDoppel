/**
 * Shared plumbing for the three dynamic dialects in Mermaid: the fence that wraps them and
 * the `%%` comments that carry an element's identity.
 *
 * It mirrors the module it replaced, which did the same job for the old envelope. The split between a
 * dialect's own grammar and this is what let all three move to Mermaid without touching
 * their renderers: a parser still returns the same StateDiagram, SequenceDiagram or
 * ActivityDiagram, whatever syntax it read to get there.
 */
export type Status = 'proposed' | 'approved' | 'modified';

export interface Pending {
  id?: string;
  req?: string[];
  status?: Status;
  desc?: string;
  /** The line of code a step or state is, copied from the code: where "go to the code" lands. */
  at?: string;
}

const RE_META = /^%%\s*(id|req|status|desc|at)\s*:\s*(.*?)\s*$/;

/** Reads a `%% key: value` line into `pending`. Returns true when the line was metadata. */
export function readMeta(line: string, pending: Pending): boolean {
  const m = RE_META.exec(line.trim());
  if (!m) return false;
  const value = (m[2] ?? '').trim();
  if (m[1] === 'id') pending.id = value;
  else if (m[1] === 'req') pending.req = value.split(/[,\s]+/).filter(Boolean);
  else if (m[1] === 'status') pending.status = value === 'proposed' || value === 'modified' ? value : 'approved';
  else if (m[1] === 'at') pending.at = value;
  else pending.desc = value;
  return true;
}

export function printMeta(id: string, req: string[], status: Status, out: string[], at?: string): void {
  out.push(`  %% id: ${id}`);
  if (at) out.push(`  %% at: ${at}`);
  if (req.length) out.push(`  %% req: ${req.join(' ')}`);
  // These views are derived from code, so approved is the ordinary case and saying it on
  // every element would be noise. Only a state awaiting a decision is worth marking.
  if (status !== 'approved') out.push(`  %% status: ${status}`);
}

export interface Fence {
  /** The diagram header mermaid itself uses, e.g. `stateDiagram-v2`. */
  header: string;
  title: string;
  lines: string[];
}

const RE_FENCE = /```mermaid\s*([\s\S]*?)```/;

/**
 * Pulls the diagram out of its markdown wrapper.
 *
 * Accepts a bare diagram too, so a parser can be handed just the fence body. The `# title`
 * heading above the fence is the diagram's name; without one the file is untitled rather
 * than wrongly named after whatever heading happened to be first.
 */
export function stripFence(text: string): Fence {
  const fence = RE_FENCE.exec(text);
  const body = fence ? (fence[1] ?? '') : text;
  const heading = /^#\s+(.*)$/m.exec(text);

  const lines = body.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  const header = (lines[0] ?? '').trim();
  return {
    header,
    title: (heading?.[1] ?? '').trim(),
    lines: lines.slice(1),
  };
}

/** Wraps a diagram back up as the markdown that renders it. */
export function wrapFence(title: string, body: string[]): string {
  // No title means no heading, rather than a made-up one: a diagram that never had a name
  // must come back without one, or printing and parsing it disagree.
  const heading = title ? [`# ${title}`, ''] : [];
  return [...heading, '```mermaid', ...body, '```', ''].join('\n');
}

/** A mermaid node key: word characters only, never empty. */
export function aliasOf(name: string, fallback = 'E'): string {
  const a = name.replace(/[^A-Za-z0-9_]+/g, '');
  return a.length ? a : fallback;
}

export function idOf(alias: string): string {
  return alias.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().replace(/^-+|-+$/g, '') || 'e';
}

/** Mermaid labels end at the closing bracket, so a bracket inside one has to go. */
export const label = (s: string): string => s.replace(/[[\]{}()|]/g, '').trim();
