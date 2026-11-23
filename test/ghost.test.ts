/**
 * Ghost mode (core/ghost.ts) and the two things it needed from the format: a block's subtype,
 * written as `%% type:` (core/mermaid.ts), and the edits a palette makes (core/review.ts).
 */
import { describe, expect, it } from 'vitest';
import { parse, print } from '../src/core/mermaid.ts';
import { addElement, addLink, approvedOnly, acceptAll, deleteElement, overlay, setKind } from '../src/core/review.ts';
import { PACKS, detectPack, kindLabel } from '../src/core/packs.ts';
import {
  alreadyAsked, dropBlocks, dueForCheck, emptyBudget, firstWord, ghostId, hintUnit, isOpen, keepBlocks, kiroUnit,
  nextHint, noteChange, spend, withGhosts,
} from '../src/core/ghost.ts';
import type { Model } from '../src/core/model.ts';

const file = (rows: string[], links: string[], table: Array<[string, string]>) => [
  '# vccu', '', '```mermaid', 'flowchart TD', ...rows.map((r) => `  ${r}`), ...links.map((l) => `  ${l}`), '```', '',
  '| Element | Responsibility | Requirements | Status |', '|---|---|---|---|',
  ...table.map(([k, s]) => `| ${k} | does ${k} | R1 | ${s} |`), ''].join('\n');

const vccu = (): Model => parse(file(
  ['UpdateScreen[/Update Screen/]', 'UpdateControl([UpdateControl])', '%% type: SW-C', 'UpdateManager[Update Manager]'],
  ['UpdateScreen --> UpdateControl', 'UpdateControl --> UpdateManager'],
  [['UpdateScreen', 'approved'], ['UpdateControl', 'approved'], ['UpdateManager', 'approved']]));

describe('subtype in the file', () => {
  it('reads a `%% type:` line as the subtype of the node under it, and only that node', () => {
    const m = vccu();
    expect(m.elements.find((e) => e.alias === 'UpdateManager')?.subtype).toBe('SW-C');
    expect(m.elements.find((e) => e.alias === 'UpdateControl')?.subtype).toBeUndefined();
  });

  it('writes it back where it was, so a file round-trips unchanged', () => {
    const text = print(vccu());
    expect(text).toContain('  %% type: SW-C\n  UpdateManager[Update Manager]');
    expect(print(parse(text))).toBe(text);
  });

  it('keeps an approved subtype when a proposal says nothing about it, and marks a changed one for review', () => {
    const base = vccu();
    const silent = overlay(base, parse(file(['UpdateManager[Update Manager]'], [], [['UpdateManager', 'proposed']])));
    expect(silent.elements.find((e) => e.id === 'update-manager')).toMatchObject({ subtype: 'SW-C', status: 'approved' });
    const changed = overlay(base, parse(file(['%% type: RTOS task', 'UpdateManager[Update Manager]'], [], [['UpdateManager', 'proposed']])));
    expect(changed.elements.find((e) => e.id === 'update-manager')).toMatchObject({ subtype: 'RTOS task', status: 'modified' });
  });
});

describe('edits the palette makes', () => {
  it('adds a block with its kind and subtype, proposed until approved', () => {
    const m = addElement(vccu(), 'Update State', 'store', { subtype: 'NVM block' });
    expect(m.elements.at(-1)).toMatchObject({ id: 'update-state', kind: 'store', subtype: 'NVM block', status: 'proposed' });
  });

  it('changes what a block is, and an approved block becomes modified', () => {
    const m = setKind(vccu(), 'update-manager', 'component', 'RTOS task');
    expect(m.elements.find((e) => e.id === 'update-manager')).toMatchObject({ subtype: 'RTOS task', status: 'modified' });
    expect(setKind(m, 'update-manager', 'component')).toMatchObject({}); // clearing the subtype is allowed
    expect(setKind(m, 'update-manager', 'component').elements.find((e) => e.id === 'update-manager')?.subtype).toBeUndefined();
  });

  it('draws a link once, and a link between two approved blocks is a change to review', () => {
    const m = addLink(vccu(), 'update-screen', 'update-manager');
    expect(m.links).toHaveLength(3);
    expect(m.elements.find((e) => e.id === 'update-screen')?.status).toBe('modified');
    expect(addLink(m, 'update-screen', 'update-manager')).toBe(m);
    expect(addLink(m, 'update-screen', 'nowhere')).toBe(m);
    expect(addLink(m, 'update-screen', 'update-screen')).toBe(m);
  });
});

describe('packs', () => {
  it('names a block by its subtype, else by the pack\'s word for its kind', () => {
    expect(kindLabel(PACKS.automotive, 'queue', 'SOME/IP event')).toBe('SOME/IP event');
    expect(kindLabel(PACKS.automotive, 'queue')).toBe('Signal');
    expect(kindLabel(PACKS.generic, 'queue')).toBe('Queue');
  });

  it('picks the pack from strong signals first', () => {
    expect(detectPack(['package.json', 'ecu/VCCU.arxml', 'ecu/Gateway.arxml']).pack).toBe('automotive');
    expect(detectPack(['package.json', 'ecu/VCCU.arxml']).reason).toBe('1 .arxml file in the repo');
    expect(detectPack(['app/src/main/AndroidManifest.xml', 'build.gradle']).pack).toBe('mobile');
    expect(detectPack(['notebooks/eda.ipynb', 'requirements.txt']).pack).toBe('data');
    expect(detectPack(['package.json', 'src/index.ts']).pack).toBe('web');
    expect(detectPack(['README.md']).pack).toBe('generic');
  });
});

describe('free hints', () => {
  it('suggests the next block from fixed rules, in the pack\'s words', () => {
    const m = vccu();
    expect(nextHint(m, 'update-manager', PACKS.automotive, () => false)).toMatchObject({ kind: 'queue', subtype: 'SOME/IP event', name: 'UpdateStatus', dir: 'out' });
    expect(nextHint(m, 'update-manager', PACKS.web, () => false)).toMatchObject({ kind: 'queue', subtype: 'Topic', name: 'update-events' });
  });

  it('never offers a block that is on the diagram, was dropped, or is already waiting', () => {
    const m = addElement(vccu(), 'UpdateStatus', 'queue');
    expect(nextHint(m, 'update-manager', PACKS.automotive, () => false)?.name).toBe('Update State');
    expect(nextHint(m, 'update-manager', PACKS.automotive, (n) => n === 'Update State')).toBeNull();
  });

  it('reads the first word of names written either way', () => {
    expect(firstWord('UpdateStatus')).toBe('Update');
    expect(firstWord('rollout-events')).toBe('Rollout');
  });
});

describe('ghost units', () => {
  const idea = { kind: 'queue' as const, subtype: 'SOME/IP event', name: 'UpdateStatus', dir: 'out' as const, why: 'progress' };

  it('draws a hint as a ghost block with a dashed link, without touching the model', () => {
    const m = vccu();
    const u = hintUnit('H1', 'update-manager', idea);
    const shown = withGhosts(m, [u], 'H1');
    const g = shown.elements.find((e) => e.id === ghostId(u, 'x'));
    expect(g).toMatchObject({ kind: 'queue', subtype: 'SOME/IP event', ghost: { src: 'hint', focus: true } });
    expect(shown.links.find((l) => l.to === g!.id)).toMatchObject({ from: 'update-manager', proposed: true });
    expect(m.elements).toHaveLength(3);
  });

  it('keeping a hint makes it a proposed block with its link, which Approve then writes', () => {
    const { model, unit } = keepBlocks(vccu(), hintUnit('H1', 'update-manager', idea));
    const kept = model.elements.find((e) => e.name === 'UpdateStatus');
    expect(kept).toMatchObject({ status: 'proposed', subtype: 'SOME/IP event' });
    expect(model.links.some((l) => l.from === 'update-manager' && l.to === kept!.id)).toBe(true);
    expect(isOpen(unit)).toBe(false);
    expect(approvedOnly(acceptAll(model)).elements.some((e) => e.name === 'UpdateStatus')).toBe(true);
    expect(print(approvedOnly(acceptAll(model)))).toContain('%% type: SOME/IP event');
  });

  it('dropping a hint leaves the model as it was, and says which name to remember', () => {
    const m = vccu();
    const r = dropBlocks(m, hintUnit('H1', 'update-manager', idea));
    expect(r.model).toBe(m);
    expect(r.names).toEqual(['UpdateStatus']);
    expect(withGhosts(m, [r.unit], null).elements).toHaveLength(3);
  });

  it('a Kiro answer is the blocks its proposal added or changed; keep leaves them proposed, drop rejects them', () => {
    const before = vccu();
    const after = overlay(before, parse(file(['%% type: RTOS task', 'FlashTask[Flash Task]', 'FlashRequest>FlashRequest]'],
      ['UpdateManager --> FlashRequest', 'FlashRequest --> FlashTask'], [['FlashTask', 'proposed'], ['FlashRequest', 'proposed']])));
    const u = kiroUnit('K1', 'Flash in the background', before, after)!;
    // Update Manager is only named, to link to it: that does not change it, so it is not part of the answer.
    expect(u.blocks.map((b) => b.name).sort()).toEqual(['Flash Task', 'FlashRequest']);
    expect(withGhosts(after, [u], 'K1').elements.filter((e) => e.ghost).map((e) => e.name).sort()).toEqual(['Flash Task', 'FlashRequest']);
    const kept = keepBlocks(after, u, [u.blocks.find((b) => b.name === 'Flash Task')!.key]);
    expect(kept.model).toBe(after);
    const dropped = dropBlocks(kept.model, kept.unit, [u.blocks.find((b) => b.name === 'FlashRequest')!.key]);
    expect(dropped.model.elements.some((e) => e.name === 'FlashRequest')).toBe(false);
    expect(isOpen(dropped.unit)).toBe(false);
    expect(withGhosts(dropped.model, [dropped.unit], 'K1').elements.some((e) => e.ghost)).toBe(false);
    expect(kiroUnit('K2', 'nothing', after, after)).toBeNull();
  });
});

describe('Kiro budget', () => {
  it('counts changes, asks only once enough changed in Smart mode, and never twice with nothing new', () => {
    let b = emptyBudget();
    b = noteChange(noteChange(b, 'A'), 'B');
    expect(dueForCheck(b, 'smart')).toBe(false);
    b = noteChange(b, 'A');
    expect(b.changed).toEqual(['B', 'A']);
    b = noteChange(b, 'C');
    expect(dueForCheck(b, 'smart')).toBe(true);
    expect(dueForCheck(b, 'hints')).toBe(false);
    b = spend(b, 'next:update-manager');
    expect(b).toMatchObject({ calls: 1, changed: [] });
    expect(alreadyAsked(b, 'next:update-manager')).toBe(true);
    expect(alreadyAsked(noteChange(b, 'D'), 'next:update-manager')).toBe(false);
  });
});

describe('delete', () => {
  it('removes a block the reviewer added, and takes out an approved one until Approve', () => {
    const m = addElement(vccu(), 'Scratch', 'component');
    expect(deleteElement(m, 'scratch').elements.some((e) => e.id === 'scratch')).toBe(false);
    const out = deleteElement(m, 'update-manager');
    expect(out.elements.find((e) => e.id === 'update-manager')?.status).toBe('removed');
    expect(deleteElement(out, 'update-manager')).toBe(out);
    expect(approvedOnly(acceptAll(out)).elements.some((e) => e.id === 'update-manager')).toBe(false);
  });
});
