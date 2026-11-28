/**
 * What drawing inside a block makes at its level of the code (core/inner.ts, innerKindOf), and the
 * request Kiro gets for each (bin/ghost-request.mjs). Found on the elevator controller: car_door.c,
 * one module, became a diagram of one block with the same state machine drawn under it twice.
 */
import { describe, expect, it } from 'vitest';
import { innerKindOf, modulesOf } from '../src/core/inner.ts';
// @ts-expect-error: a plain .mjs module, typed by its use here
import { ghostRequest } from '../bin/ghost-request.mjs';

describe('the kind of inner diagram', () => {
  it('draws the behaviour of one module: a source file with its header and tests', () => {
    expect(innerKindOf(['car/car_door.c', 'car/car_door.h', 'tests/test_car_door.c'])).toBe('behaviour');
    expect(innerKindOf(['hotel/billing/invoice.py', 'hotel/billing/__init__.py', 'tests/test_invoice.py'])).toBe('behaviour');
    expect(innerKindOf(['config/config.h'])).toBe('behaviour'); // a header alone: nothing to split
    // A Rust module's root above it only declares it (the drone controller's safety/mod.rs).
    expect(innerKindOf(['src/safety/arming/mod.rs', 'src/safety/mod.rs'])).toBe('behaviour');
    expect(innerKindOf(['src/safety/arming.rs', 'src/safety.rs'])).toBe('behaviour');
    expect(innerKindOf(['com/x/Screening.java', 'com/x/package-info.java'])).toBe('behaviour');
  });

  it('draws a component diagram for several modules, or for a block with no code', () => {
    expect(innerKindOf(['car/car_ctrl.c', 'car/car_ctrl.h', 'car/car_door.c', 'car/car_motion.c'])).toBe('component');
    expect(innerKindOf([])).toBe('component');
    // Beside its files, a Rust mod.rs is a module like them (the drone controller's IMU driver).
    expect(innerKindOf(['src/imu/mod.rs', 'src/imu/calibration.rs', 'src/imu/plausibility.rs'])).toBe('component');
    expect(modulesOf(['src/lib.rs', 'src/math.rs', 'src/config/mod.rs'])).toEqual(['src/math.rs', 'src/config/mod.rs']);
  });

  it('counts only source files as modules', () => {
    expect(modulesOf(['a/x.c', 'a/x.h', 'a/__init__.py', 'a/y.py', 'tests/test_y.py', 'a/y.pyi', 'src/z.spec.ts'])).toEqual(['a/x.c', 'a/y.py']);
  });
});

describe('what Kiro is asked', () => {
  const ask = { kind: 'inner', block: 'Car door machine', parent: 'drafts/elevator/car-ctrl.md', code: ['car/car_door.c', 'car/car_door.h'] };

  it('asks for the behaviour views of one module, beside where its inner diagram would be, with no draft', () => {
    const r = ghostRequest({ path: 'drafts/elevator/car-ctrl/car-door.md', ask: { ...ask, views: true } });
    expect(r.views).toBe(true);
    expect(r.request).toContain('do not write a component diagram');
    for (const kind of ['state', 'seq', 'activity']) expect(r.request).toContain(`architecture/elevator/car-ctrl/car-door.${kind}.md`);
    expect(r.request).toContain('Do not change any code');
  });

  it('asks for a component diagram in the draft otherwise, as before', () => {
    const r = ghostRequest({ path: 'drafts/elevator/car-ctrl/car-door.md', ask });
    expect(r.views).toBeUndefined();
    expect(r.request).toContain('Edit that file directly');
    expect(r.request).toContain('one block per real part, as few as tell how it works');
    // Only the blocks: behaviour views are asked for block by block, so one ask gives what it says.
    expect(r.request).toContain('write no behaviour view');
    // What comes back is drawn too, so a block that only answers is not a dead end.
    expect(r.request).toContain('add a link the other way labelled with what is returned');
  });

  it('has nothing to ask without a block', () => {
    expect(ghostRequest({ path: 'drafts/x.md', ask: { kind: 'inner', views: true } }).request).toBeUndefined();
  });
});
