/**
 * Shared exits folded into one frame (core/state-fold.ts), on the EV battery manager's state
 * machine as Kiro mapped it from bms_fsm.c: 18 transitions, 5 of them the main path.
 */
import { describe, expect, it } from 'vitest';
import { foldExits, sharedWords } from '../src/core/state-fold.ts';

const t = (from: string, to: string, label: string) => ({ from, to, label });
const states = ['init', 'standby', 'precharge', 'drive', 'charge', 'fault', 'shutdown'];
const bms = [
  t('init', 'standby', 'self test ok and 100 ms elapsed'),
  t('init', 'fault', 'critical fault or 5000 ms timeout'),
  t('standby', 'fault', 'critical fault'),
  t('standby', 'precharge', 'drive request without charger, or charge request with charger'),
  t('precharge', 'fault', 'critical fault or precharge failed'),
  t('precharge', 'standby', 'request changed or mode no longer allowed'),
  t('precharge', 'drive', 'precharge done, target drive'),
  t('precharge', 'charge', 'precharge done, target charge'),
  t('drive', 'fault', 'critical fault or precharge failed'),
  t('drive', 'standby', 'request changed or charger plugged'),
  t('charge', 'fault', 'critical fault or precharge failed'),
  t('charge', 'standby', 'request changed or charger removed'),
  t('fault', 'standby', 'no critical fault for 2000 ms, no request, self test ok'),
  t('standby', 'shutdown', 'shutdown request'),
  t('precharge', 'shutdown', 'shutdown request'),
  t('drive', 'shutdown', 'shutdown request'),
  t('charge', 'shutdown', 'shutdown request'),
  t('fault', 'shutdown', 'shutdown request'),
];

describe('folding shared exits', () => {
  const f = foldExits(states, bms)!;

  // Fault, Shutdown and Standby (its returns) are each entered from three or more states; the
  // states all three are left from are the active ones, with the contactors closed.
  it('frames the states every shared exit leaves', () => {
    expect(f.members.sort()).toEqual(['charge', 'drive', 'precharge']);
  });

  it('draws each shared exit once, from the frame, and keeps the rest as they are', () => {
    expect(f.exits.map((e) => `${e.to}: ${e.label}`).sort()).toEqual([
      'fault: critical fault or precharge failed', 'shutdown: shutdown request', 'standby: request changed or …']);
    expect(f.folded.size).toBe(9); // 3 each into Fault, Shutdown and Standby
    expect(bms.length - f.folded.size + f.exits.length).toBe(12);
    // Standby's and Init's ways into Fault, and Fault's into Shutdown, are lines of their own.
    expect([1, 2, 13, 17].some((i) => f.folded.has(i))).toBe(false);
  });

  it('folds nothing when no exit is shared by three states', () => {
    expect(foldExits(['a', 'b', 'c'], [t('a', 'b', 'go'), t('b', 'c', 'go'), t('c', 'a', 'back')])).toBeNull();
  });

  it('falls back to the one exit shared most when the exits share too few states', () => {
    const g = foldExits(['a', 'b', 'c', 'd', 'e', 'x', 'y'], [
      t('a', 'x', 'err'), t('b', 'x', 'err'), t('c', 'x', 'err'),
      t('c', 'y', 'stop'), t('d', 'y', 'stop'), t('e', 'y', 'stop'), t('a', 'y', 'stop'),
    ])!;
    expect(g.members.sort()).toEqual(['a', 'c', 'd', 'e']);
    expect(g.exits.map((e) => e.to)).toEqual(['y']);
  });

  it('says the words the labels share', () => {
    expect(sharedWords(['critical fault', 'critical fault or precharge failed'])).toBe('critical fault …');
    expect(sharedWords(['shutdown request', 'shutdown request'])).toBe('shutdown request');
    expect(sharedWords(['timeout', 'fault'])).toBe('timeout …');
  });
});
