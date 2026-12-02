/**
 * Every view that shows a version of a diagram draws it as the review does, through one function
 * (src/main.ts, drawnAsReviewed). Compare's sides, its drawing of a change in words only and the
 * peek in its report each laid out on their own, and each in turn showed a version with other
 * places, other lines or without its connectors, so a change to how the review draws reached some
 * of them and not others. This pins that they ask the one function and lay out nothing themselves.
 *
 * That the drawings are then the same, block for block, was checked in the page on the Séance
 * Room's two versions (review against both sides of Compare and the peek).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const main = readFileSync('src/main.ts', 'utf8');
/** A top-level function's text, up to the next top-level declaration. */
function body(name: string): string {
  const start = main.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
  expect(start, name).toBeGreaterThan(-1);
  const rest = main.slice(start + 1);
  const end = rest.search(/^(async )?function |^const |^let |^\/\*\*/m);
  return rest.slice(0, end < 0 ? undefined : end);
}

describe('one drawing of a version, wherever it is shown', () => {
  it('has Compare\'s sides and the peek ask the review\'s drawing, and lay out nothing themselves', () => {
    for (const name of ['drawCmpPair', 'showCmpPeek']) {
      const text = body(name);
      expect(text, name).toContain('drawnAsReviewed(');
      expect(text, name).not.toMatch(/matchSaved\(|doppelThinned\(|arrangeVersion\(/);
    }
    // The peek has no layout of its own at all; the sides only for a diagram no longer open.
    expect(body('showCmpPeek')).not.toMatch(/candidates\(|arrangeAll\(|mergeLayout\(/);
    // The platform's side by side draws through the same pair, and builds its model as the review does.
    expect(body('drawPlatformSide')).toContain('drawCmpPair(');
    expect(body('drawPlatformSide')).toContain('platformDrawing(');
    expect(body('drawPlatformSide')).not.toMatch(/candidates\(|arrangeAll\(|mergeLayout\(|render\(/);
    expect(body('syncPlatform')).toContain('platformDrawing(');
  });

  it('arranges an earlier version the same way in the review and in Compare', () => {
    expect(body('showVersion')).toContain('arrangeVersion(');
    expect(body('drawnAsReviewed')).toContain('arrangeVersion(');
    // And draws it with the review's own layOut.
    expect(body('drawnAsReviewed')).toContain('layOut(');
  });
});

describe('a behaviour view in Compare', () => {
  // Compared side by side, the attitude estimator's flow looked laid out differently from the review:
  // both must come from the review's own renderer, with the reviewer's arrangement, and nothing else.
  it('is drawn by the review\'s renderer with the arrangement the review uses, and zoomed with the rest', () => {
    const side = body('drawViewSide');
    expect(side).toContain('paintCmp(');
    expect(side).toContain('cmpPanZoom(');
    expect(side).toMatch(/pinned = state\.files\.find\(.*\)\?\.layout/);
    expect(side).not.toMatch(/layoutFlow\(|arrangeAll\(|candidates\(/);
    const paint = body('paintCmp');
    // The review asks for ELK's layout (onLayout); without it the renderer stops at its first, quick one.
    expect(paint).toContain('renderDynamic(d.svg, d.view.dialect, d.view.text, { pinned: d.view.pinned, onLayout: ');
    expect(body('drawDynamicView')).toContain('onLayout: ');
    expect(body('drawDynamicView')).toContain('renderDynamic(svg, f.dialect, f.text, {');
  });
});
