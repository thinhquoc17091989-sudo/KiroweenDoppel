/**
 * A platform written inside a diagram's section (core/proposals.ts separatePlatform): split into a
 * section of its own, so the diagram is approved as the diagram and the platform as the platform.
 * The shape is Kiro's own, from the BMS: the component diagram, its tables, then a drawing and a
 * `| Box | Kind |` table under the same `# ev-bms` heading.
 */
import { describe, expect, it } from 'vitest';
import { separatePlatform, splitProposals } from '../src/core/proposals.ts';
import { isPlatformText } from '../src/core/platform.ts';

const MIXED = [
  '# ev-bms', '', '```mermaid', 'flowchart TB', '  App[BMS application]', '  Chg[DC charge session]', '  App -->|tick| Chg', '```', '',
  '| Element | Responsibility | Requirements | Status | Code |', '|---|---|---|---|---|',
  '| App | Holds main | R7 | approved | app/ |', '| Chg | Runs one charging session | R9 | proposed | charging/ |', '',
  '| Requirement | Statement |', '|---|---|', '| R9 | Run a DC fast-charging session. |', '',
  '```mermaid', 'flowchart TB', '  fw[BMS firmware · C]', '  charger[[DC charger · CAN]]', '  fw -->|requests| charger', '```', '',
  '| Box | Kind | Built with | Holds | Why | Source | Status |', '|---|---|---|---|---|---|---|',
  '| fw | runtime | C | App, Chg | Existing firmware | repo | approved |', '',
].join('\n');

describe('a platform inside a diagram\'s section', () => {
  it('is split into the diagram and a platform section of its own', () => {
    const docs = splitProposals(MIXED);
    expect(docs.map((d) => d.title)).toEqual(['ev-bms', 'platform']);
    expect(isPlatformText(docs[0]!.text)).toBe(false);
    expect(docs[0]!.text).toContain('Chg[DC charge session]');
    expect(docs[0]!.text).toContain('| R9 | Run a DC fast-charging session. |');
    expect(isPlatformText(docs[1]!.text)).toBe(true);
    expect(docs[1]!.text).toContain('fw[BMS firmware · C]');
  });

  it('leaves a platform of its own, a diagram alone, and a file split already, as they are', () => {
    const platform = MIXED.slice(MIXED.indexOf('```mermaid\nflowchart TB\n  fw'));
    const own = `# platform\n\n${platform}`;
    expect(separatePlatform(own)).toBe(own);
    const diagram = MIXED.slice(0, MIXED.indexOf('```mermaid\nflowchart TB\n  fw'));
    expect(separatePlatform(diagram)).toBe(diagram);
    const once = separatePlatform(MIXED);
    expect(separatePlatform(once)).toBe(once);
    expect(once).toMatch(/\n# platform\n/);
  });
});
