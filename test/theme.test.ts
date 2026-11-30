/**
 * Kiroween Night (src/core/theme.ts): each light colour carried over by what it is for, and
 * src/ui/theme-kiroween.css written from the style.css of now.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { kiroweenCss, nightColor, nightRules } from '../src/core/theme';

const light = (hex: string) => { const n = parseInt(hex.slice(1, 7), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 / 255; };
const SCOPE = ':where(:root[data-theme="kiroween"])';

describe('a light colour in Kiroween Night', () => {
  it('turns a pale surface dark, whiter ones higher', () => {
    expect(light(nightColor('#ffffff'))).toBeLessThan(0.2);
    expect(light(nightColor('#ffffff'))).toBeGreaterThan(light(nightColor('#f0eee8')));
  });
  it('turns dark text light, and keeps a state colour bright in its own hue', () => {
    expect(light(nightColor('#1b1c20'))).toBeGreaterThan(0.75);
    const amber = nightColor('#b7791f');
    expect(light(amber)).toBeGreaterThan(light('#b7791f'));
    expect(parseInt(amber.slice(1, 3), 16)).toBeGreaterThan(parseInt(amber.slice(5, 7), 16)); // still amber: more red than blue
  });
  it('keeps a pale tint tinted, a border visible, and a shadow as it was', () => {
    const tint = nightColor('#fdf7ea');
    expect(parseInt(tint.slice(1, 3), 16)).toBeGreaterThan(parseInt(tint.slice(5, 7), 16));
    expect(light(nightColor('#e6e4dd', 'line'))).toBeGreaterThan(light(nightColor('#e6e4dd')));
    expect(nightColor('#0005')).toBe('#0005');
  });
});

describe('the theme stylesheet', () => {
  it('scopes every coloured rule without adding weight, keyframes left out', () => {
    const css = nightRules('.a { color: #1b1c20; padding: 2px } @keyframes x { from { background: #fff } } @media (max-width: 900px) { .c, .d { border: 1px solid #e6e4dd } }');
    expect(css).toContain(`${SCOPE} .a {`);
    expect(css).not.toContain('padding');
    expect(css).not.toContain('keyframes');
    expect(css).toContain(`@media (max-width: 900px) {\n${SCOPE} .c, ${SCOPE} .d { border: 1px solid #`);
  });

  it('brings the dark canvas over in the night’s purple', () => {
    const css = nightRules('body[data-bg="dark"] .b { fill: #262c36; --block-fill: #262c36 }');
    const [, dusk] = /\.b \{ fill: #([0-9a-f]{6})/.exec(css) ?? [];
    expect(dusk).toBeDefined();
    // Purple: more red than green, unlike the blue-grey it was.
    expect(parseInt(dusk!.slice(0, 2), 16)).toBeGreaterThan(parseInt(dusk!.slice(2, 4), 16));
    expect(css).toContain('--block-fill: #');
  });

  // A busy "inside" tag lost its text: the scoped base rule outranked the light theme's state rule.
  it('leaves a state rule winning over its base rule, as in the light theme', () => {
    const css = nightRules('.tag rect { fill: #fff } .tag.busy rect { fill: var(--proposed) }');
    expect(css).toContain(`${SCOPE} .tag rect`);
    expect(css).not.toMatch(/(^|[^(]):root\[data-theme="kiroween"\] \.tag/);
  });

  it('is written from the style.css of now (run npm run gen-theme after changing it)', () => {
    const ui = join(process.cwd(), 'src', 'ui');
    expect(readFileSync(join(ui, 'theme-kiroween.css'), 'utf8')).toBe(kiroweenCss(readFileSync(join(ui, 'style.css'), 'utf8')));
  });
});
