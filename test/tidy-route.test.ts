/**
 * Routes cleaned before drawing (core/route.ts tidyRoute): the hooks and steps a runtime
 * diagram showed next to its context pills.
 */
import { describe, expect, it } from 'vitest';
import { tidyRoute, toPath } from '../src/core/route.ts';

describe('a route without kinks', () => {
  it('straightens a route that doubles back, which drew as a hook', () => {
    // Simulation scenario -> Tasks, as it was routed: right, back, down 5, back, right.
    const hooked = [{ x: 404, y: 225 }, { x: 422, y: 225 }, { x: 417, y: 225 }, { x: 417, y: 230 }, { x: 412, y: 230 }, { x: 430, y: 230 }];
    const tasks = { x: 430, y: 190, w: 190, h: 84 };
    expect(tidyRoute(hooked, undefined, tasks)).toEqual([{ x: 404, y: 225 }, { x: 430, y: 225 }]);
    // Drawn without rects, at least it never curls back on itself.
    expect(toPath(hooked)).not.toMatch(/Q422,225 419.5,225/);
  });

  it('slides an end along its side to take out a small step before the arrowhead', () => {
    // Down the side, a 24 px step right, then 9 px down into a pill on the frame's edge.
    const stepped = [{ x: 600, y: 500 }, { x: 600, y: 703 }, { x: 624, y: 703 }, { x: 624, y: 712 }];
    const pill = { x: 560, y: 712, w: 140, h: 36 };
    expect(tidyRoute(stepped, undefined, pill)).toEqual([{ x: 600, y: 500 }, { x: 600, y: 712 }]);
    // Not when the end would leave the side it enters.
    const narrow = { x: 610, y: 712, w: 30, h: 36 };
    expect(tidyRoute(stepped, undefined, narrow)).toHaveLength(4);
  });
});
