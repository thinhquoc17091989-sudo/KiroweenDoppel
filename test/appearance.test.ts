/**
 * How diagrams look is a view setting a reviewer or a whole project can choose. What matters
 * is that whatever is stored — by this page, by a teammate, or by hand — can only ever produce
 * a well-formed look, and that every kind keeps a colour of its own.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, KINDS, appearanceVars, mix, normaliseAppearance } from '../src/core/appearance';

describe('appearance', () => {
  it('falls back to the defaults, field by field, for anything it does not recognise', () => {
    const a = normaliseAppearance({ blocks: 'neon', background: 'dark', grid: 'dots', gridSize: 999, kinds: { ui: { color: 'red', dashed: 'yes' }, store: { color: '#ABCDEF', dashed: true } } });
    expect(a.blocks).toBe(DEFAULT_APPEARANCE.blocks);
    expect(a.background).toBe('dark');
    expect(a.grid).toBe('dots');
    expect(a.gridSize).toBe(48);
    expect(a.kinds.ui).toEqual(DEFAULT_APPEARANCE.kinds.ui);
    expect(a.kinds.store).toEqual({ color: '#abcdef', dashed: true });
    expect(normaliseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
  });

  it('gives every kind its own colour and a tint of it', () => {
    const vars = appearanceVars(DEFAULT_APPEARANCE);
    for (const k of KINDS) {
      expect(vars[`--k-${k}`]).toBe(DEFAULT_APPEARANCE.kinds[k].color);
      expect(vars[`--kt-${k}`]).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(new Set(KINDS.map((k) => vars[`--k-${k}`])).size).toBe(KINDS.length);
  });

  it('washes tints toward the background: pale on paper, dark on dark', () => {
    const light = appearanceVars(DEFAULT_APPEARANCE)['--kt-component']!;
    const dark = appearanceVars({ ...DEFAULT_APPEARANCE, background: 'dark' })['--kt-component']!;
    const lum = (h: string) => [1, 3, 5].reduce((s, i) => s + parseInt(h.slice(i, i + 2), 16), 0);
    expect(lum(light)).toBeGreaterThan(600);
    expect(lum(dark)).toBeLessThan(200);
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
});
