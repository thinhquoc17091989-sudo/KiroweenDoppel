/**
 * A proposal can take blocks out of a diagram (core/review.ts): by naming them with Status
 * `removed`, or by splitting them off into a subsystem's own diagram. Found by the firmware
 * evaluation, where Kiro's split showed the old blocks and the new ones together, and approving
 * would have kept all of them.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/mermaid.ts';
import { acceptAll, approvedOnly, movedOut, overlay, reject } from '../src/core/review.ts';
import { reviewability } from '../src/core/limits.ts';
import type { Model } from '../src/core/model.ts';

const diagram = (title: string, rows: Array<[string, string, string]>, links: string[] = []) => parse([`# ${title}`, '', '```mermaid', 'flowchart TD',
  ...rows.map(([k, , ]) => `  ${k}[${k}]`), ...links.map((l) => `  ${l}`), '```', '',
  '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|',
  ...rows.map(([k, status, code]) => `| ${k} | does ${k} | R1 | ${status} | ${code} |`), ''].join('\n'));

const firmware = diagram('fw', [['Sim', 'approved', 'sim/'], ['Sched', 'approved', 'src/sched.c'], ['Tasks', 'approved', 'src/tasks.c'], ['Gen', 'approved', 'gen/']],
  ['Sim --> Sched', 'Tasks --> Sched', 'Tasks --> Gen']);

describe('taking blocks out', () => {
  it('takes out a block the proposal names with Status removed, and approving drops it', () => {
    const m = overlay(firmware, diagram('fw', [['Gen', 'removed', 'gen/']]));
    expect(m.elements.find((e) => e.id === 'gen')?.status).toBe('removed');
    const approved = approvedOnly(acceptAll(m));
    expect(approved.elements.map((e) => e.id)).toEqual(['sim', 'sched', 'tasks']);
    expect(approved.links.some((l) => l.to === 'gen')).toBe(false);
  });

  it('keeps it as it was when the reviewer does not take it out', () => {
    const m = reject(overlay(firmware, diagram('fw', [['Gen', 'removed', 'gen/']])), 'gen');
    expect(m.elements.find((e) => e.id === 'gen')?.status).toBe('approved');
  });

  it('moves the blocks a split puts into a subsystem\'s own diagram, and only those', () => {
    const parent = parse(['# fw', '', '```mermaid', 'flowchart TD', '  Sim[Sim]', '  %% detail: fw/core', '  Core[Core]', '  Sim --> Core', '```', '',
      '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|',
      '| Sim | does Sim | R1 | approved | sim/ |', '| Core | the core | R1 | proposed | - |', ''].join('\n'));
    // Inside the core: Sim is context (repeated, no code of its own there); Sched and Tasks moved in.
    const core = diagram('fw/core', [['Sim', 'approved', '-'], ['Sched', 'proposed', 'src/sched.c'], ['Tasks', 'proposed', 'src/tasks.c']]);
    const diagrams: Record<string, Model> = { 'fw/core': core };
    const moved = movedOut(firmware, parent, (t) => diagrams[t]);
    expect([...moved].sort()).toEqual(['sched', 'tasks']);
    const m = overlay(firmware, parent, moved);
    expect(Object.fromEntries(m.elements.map((e) => [e.id, e.status]))).toEqual({ sim: 'approved', sched: 'removed', tasks: 'removed', gen: 'approved', core: 'proposed' });
    // What it will be is what is measured: the blocks on their way out are not counted.
    expect(reviewability(m, 1).blocks).toBe(3);
  });

  it('moves nothing when the proposal does not split anything off', () => {
    const delta = diagram('fw', [['Tasks', 'modified', 'src/tasks.c']]);
    expect(movedOut(firmware, delta, () => undefined).size).toBe(0);
    expect(overlay(firmware, delta).elements.every((e) => e.status !== 'removed')).toBe(true);
  });

  it('relabels a link the proposal words differently, instead of drawing a second one beside it', () => {
    const lock = (label: string, extra = '') => parse(['# door', '', '```mermaid', 'flowchart TD', '  LockSm[Lock]', '  Diag[Diag]',
      `  LockSm -->|${label}| Diag`, ...(extra ? [extra] : []), '```', '',
      '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
      '| LockSm | locks | R1 | approved |', '| Diag | diagnoses | R1 | approved |', ''].join('\n'));
    const m = overlay(lock('over-current, timeout DTC'), lock('over-current, timeout DTC, stall DTC'));
    expect(m.links.map((l) => l.label)).toEqual(['over-current, timeout DTC, stall DTC']);
    expect(m.elements.find((e) => e.id === 'lock-sm')?.status).toBe('modified');
    // Restating the approved link and adding another: two links is what it says.
    const both = overlay(lock('over-current'), lock('over-current', '  LockSm -->|stall| Diag'));
    expect(both.links.map((l) => l.label)).toEqual(['over-current', 'stall']);
    // Something else between the same two blocks, not restating the first: a second link.
    const other = overlay(lock('stock.reserved'), lock('stock.low'));
    expect(other.links.map((l) => l.label)).toEqual(['stock.reserved', 'stock.low']);
    // Its words all kept, though no part of it is word for word one of the new label's (the drone).
    const drone = overlay(lock('pre-arm and failsafe inputs'), lock('pre-arm, failsafe and command-authority inputs'));
    expect(drone.links.map((l) => l.label)).toEqual(['pre-arm, failsafe and command-authority inputs']);
    const rc = overlay(lock('RC frames in, telemetry frames out'), lock('RC and GCS frames in, telemetry and acknowledgements out'));
    expect(rc.links.map((l) => l.label)).toEqual(['RC and GCS frames in, telemetry and acknowledgements out']);
    const swapped = overlay(lock('pre-arm inputs for arm commands'), lock('pre-arm refusal for arm commands'));
    expect(swapped.links.map((l) => l.label)).toEqual(['pre-arm refusal for arm commands']);
    const plural = overlay(lock('GCS commands to authorise, mission uploads, GCS link state'),
      lock('GCS commands to authorise, mission upload and mission progress, GCS link state, obstacle distance'));
    expect(plural.links).toHaveLength(1);
    const twoThings = overlay(lock('SBUS frame encoding'), lock('scripted GCS command frames'));
    expect(twoThings.links.map((l) => l.label)).toEqual(['SBUS frame encoding', 'scripted GCS command frames']);
  });
});

