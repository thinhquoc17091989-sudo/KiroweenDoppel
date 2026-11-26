import { describe, expect, it } from 'vitest';
import { archPath, defaultTarget, layoutPathFor, normaliseTarget, slug } from '../src/core/paths';
import { isApprovedArchitectureFile } from '../src/core/trace';

describe('archPath', () => {
  // A BMS mapped from code has a subsystem called Platform (its OS, HAL and simulation): read as
  // the platform, its diagram was lost and the Platform tab could pick it up instead.
  it('reads only architecture/platform.md as the platform, not a subsystem of that name', () => {
    expect(archPath('architecture/platform.md').dialect).toBe('platform');
    expect(archPath('platform.md').dialect).toBe('platform');
    expect(archPath('architecture/bms-firmware/platform.md').dialect).toBe('static');
  });

  it('lists a subsystem called Platform as a diagram, and still leaves notes out', () => {
    expect(isApprovedArchitectureFile('platform.md')).toBe(false);
    expect(isApprovedArchitectureFile('bms-firmware/platform.md')).toBe(true);
    expect(isApprovedArchitectureFile('bms-firmware/README.md')).toBe(false);
    expect(isApprovedArchitectureFile('bms-firmware\\proposals.md')).toBe(false);
  });

  it('reads the feature from the folder and the dialect from the suffix', () => {
    expect(archPath('architecture/irrigation/watering-cycle.seq.md')).toEqual({
      rel: 'irrigation/watering-cycle.seq.md',
      feature: 'irrigation',
      dialect: 'seq',
      label: 'watering-cycle',
    });
  });

  it('treats a file sitting directly in architecture/ as having no feature', () => {
    expect(archPath('architecture/plant-watering.md')).toMatchObject({ feature: '', dialect: 'static', label: 'plant-watering' });
  });

  it('works with or without the leading architecture/, and with backslashes', () => {
    expect(archPath('irrigation/pump-driver.state.md').feature).toBe('irrigation');
    expect(archPath('architecture\\irrigation\\pump-driver.state.md')).toMatchObject({ feature: 'irrigation', dialect: 'state', label: 'pump-driver' });
  });

  it('only takes the FIRST folder as the feature, however deep the file sits', () => {
    expect(archPath('architecture/irrigation/zone-a/valve.activity.md')).toMatchObject({
      feature: 'irrigation',
      dialect: 'activity',
      label: 'valve',
    });
  });

  it('leaves a name alone when the suffix is not a dialect', () => {
    // "plant.watering.md" is one name with a dot in it, not an unknown dialect.
    expect(archPath('architecture/plant.watering.md')).toMatchObject({ dialect: 'static', label: 'plant.watering' });
  });
});

describe('normaliseTarget', () => {
  it('accepts a plain name and a nested one, with or without the architecture/ prefix', () => {
    expect(normaliseTarget('irrigation.md')).toBe('irrigation.md');
    expect(normaliseTarget('irrigation/irrigation.md')).toBe('irrigation/irrigation.md');
    expect(normaliseTarget('architecture/irrigation/irrigation.md')).toBe('irrigation/irrigation.md');
  });

  it('tidies separators, leading slashes and empty segments', () => {
    expect(normaliseTarget('  /irrigation//irrigation.md  ')).toBe('irrigation/irrigation.md');
    expect(normaliseTarget('./irrigation\\irrigation.md')).toBe('irrigation/irrigation.md');
  });

  it('refuses to climb out of architecture/', () => {
    // The write runs against a directory handle granted for the project, so a path that
    // escapes architecture/ would write somewhere the reviewer never agreed to.
    expect(normaliseTarget('../secrets.md')).toBeNull();
    expect(normaliseTarget('irrigation/../../escape.md')).toBeNull();
  });

  it('refuses anything that is not a diagram, and refuses to overwrite a proposals file', () => {
    expect(normaliseTarget('irrigation')).toBeNull();
    expect(normaliseTarget('notes.txt')).toBeNull();
    expect(normaliseTarget('')).toBeNull();
    expect(normaliseTarget('proposals.md')).toBeNull();
    expect(normaliseTarget('irrigation/PROPOSALS.PUML')).toBeNull();
  });
});

describe('slug and defaultTarget', () => {
  it('makes a filename-safe stem out of a title', () => {
    expect(slug('Plant Watering')).toBe('plant-watering');
    expect(slug('  Irrigation / Zone A  ')).toBe('irrigation-zone-a');
  });

  it('never produces an empty name', () => {
    expect(slug('   ')).toBe('architecture');
    expect(slug('!!!')).toBe('architecture');
  });

  it('defaults to a flat file, so approving never invents a folder on its own', () => {
    expect(defaultTarget('Irrigation')).toBe('irrigation.md');
    expect(normaliseTarget(defaultTarget('Irrigation'))).toBe('irrigation.md');
  });
});

describe('layoutPathFor', () => {
  it('mirrors the diagram path under .doppel/layout, as json', () => {
    expect(layoutPathFor('architecture/plant-watering.md')).toBe('architecture/plant-watering.json');
    expect(layoutPathFor('architecture/irrigation/watering-cycle.seq.md')).toBe('architecture/irrigation/watering-cycle.seq.json');
    expect(layoutPathFor('proposals.md')).toBe('proposals.json');
  });

  it('gives a proposal and the file it is approved into DIFFERENT keys', () => {
    // The bug this exists to prevent is the opposite one: they must not collide, but the
    // approve step has to copy one to the other deliberately, not rely on a shared key.
    expect(layoutPathFor('proposals.md')).not.toBe(layoutPathFor('architecture/plant-watering.md'));
  });

  it('refuses anything that is not a diagram, or that climbs out', () => {
    expect(layoutPathFor('../escape.md')).toBeNull();
    expect(layoutPathFor('architecture/../../escape.md')).toBeNull();
    expect(layoutPathFor('notes.txt')).toBeNull();
    expect(layoutPathFor('')).toBeNull();
  });
});

/**
 * A proposal nobody named.
 *
 * The starter proposals file used to carry `# proposals` as its heading, and an agent that
 * filled it in kept that heading — so a link shortener was proposed into
 * `architecture/proposals.md`: a diagram called "proposals" living permanently among the
 * approved design. `normaliseTarget` has always refused that name when a reviewer typed it;
 * these pin that the default refuses it too, rather than the two disagreeing.
 */
describe('a proposal still titled "proposals"', () => {
  it('does not become a diagram called proposals', () => {
    expect(defaultTarget('proposals')).not.toBe('proposals.md');
    expect(defaultTarget('Proposals')).not.toBe('proposals.md');
  });

  it('still names a real feature after itself', () => {
    expect(defaultTarget('link-shortener')).toBe('link-shortener.md');
    expect(defaultTarget('Order platform')).toBe('order-platform.md');
  });

  it('agrees with what a reviewer is allowed to type', () => {
    // normaliseTarget refuses this name; the default must not hand it out either.
    expect(normaliseTarget('proposals.md')).toBeNull();
    expect(normaliseTarget(defaultTarget('proposals'))).not.toBeNull();
  });
});
