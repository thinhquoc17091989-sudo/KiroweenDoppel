/**
 * Ghost mode's brief (`%% brief:`) and a block's inner diagram, drawn by Kiro in its own draft.
 */
import { describe, expect, it } from 'vitest';
import { parse, print } from '../src/core/mermaid.ts';
import { innerSkeleton, innerTarget } from '../src/core/inner.ts';
import { setDetail } from '../src/core/review.ts';
import { contextIds } from '../src/core/ports.ts';

const system = parse(`# vehicle-access

\`\`\`mermaid
flowchart TD
  %% brief: Unlock the car from the phone in under 3 s.
  %% brief: Must reuse the central gateway.
  Phone[/Phone App/]
  Cloud[[Cloud Backend]]
  Telematics[Telematics Unit]
  Gateway[Central Gateway]
  Door[Door Control ECU]
  Phone --> Cloud
  Cloud -->|MQTT| Telematics
  Telematics --> Gateway
  Gateway -->|SOME/IP| Door
\`\`\`

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| Telematics | Talks to the cloud |  | approved |
`);

describe('the brief', () => {
  it('is read from %% brief: lines, in order, and written back the same', () => {
    expect(system.brief).toBe('Unlock the car from the phone in under 3 s.\nMust reuse the central gateway.');
    const again = parse(print(system));
    expect(again.brief).toBe(system.brief);
    expect(again.elements.map((e) => e.id)).toEqual(system.elements.map((e) => e.id));
  });

  it('is left out of a diagram that has none', () => {
    const none = parse(print({ ...system, brief: undefined }));
    expect(none.brief).toBeUndefined();
    expect(print({ ...system, brief: '  ' })).not.toContain('%% brief');
  });
});

describe('an inner diagram', () => {
  it('lives under the diagram, named by the block', () => {
    expect(innerTarget('vehicle-access.md', 'telematics')).toBe('vehicle-access/telematics');
    expect(innerTarget('cars/vehicle-access', 'door')).toBe('cars/vehicle-access/door');
  });

  it('starts with the block\'s neighbours as context, and nothing else', () => {
    const inner = innerSkeleton(system, 'telematics')!;
    expect(inner.title).toBe('Telematics Unit');
    expect(inner.elements.map((e) => e.id).sort()).toEqual(['cloud', 'gateway']);
    expect(inner.links).toEqual([]);
    expect(innerSkeleton(system, 'nowhere')).toBeNull();
  });

  it('reads its starting blocks as context once Kiro has drawn something inside', () => {
    const inner = innerSkeleton(system, 'telematics')!;
    const drawn = parse(print(inner).replace('```\n', '  Modem[Modem]\n  Client[Cloud Client]\n  Cloud --> Modem\n  Modem --> Client\n  Client --> Gateway\n```\n'));
    const ports = contextIds(drawn, system, 'telematics');
    expect([...ports].sort()).toEqual(['cloud', 'gateway']);
    expect(ports.roles?.get('cloud')).toBe('in');
    expect(ports.roles?.get('gateway')).toBe('out');
  });

  it('is what the block opens into, and an approved block is then a change to review', () => {
    const m = setDetail(system, 'telematics', 'vehicle-access/telematics');
    const t = m.elements.find((e) => e.id === 'telematics')!;
    expect(t.detail).toBe('vehicle-access/telematics');
    expect(t.status).toBe('modified');
    expect(parse(print(m)).elements.find((e) => e.id === 'telematics')!.detail).toBe('vehicle-access/telematics');
    expect(setDetail(m, 'telematics', 'vehicle-access/telematics')).toEqual(m);
  });
});
