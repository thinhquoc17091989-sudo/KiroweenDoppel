/**
 * Moving a block re-routes that block's lines, and only those.
 *
 * A diagram is drawn by the best engine (core/auto.ts), and that drawing is used while it still
 * matches the layout. Once a block is dragged it no longer does, and the renderer used to fall back
 * to Doppelgeist's own engine for the whole diagram: every line was routed again, so moving one block
 * redrew lines that had nothing to do with it, and a reviewer arranging a diagram by hand watched
 * it change under them each time.
 *
 * So the old drawing is kept for everything the move did not touch: its boxes, its lines, their
 * labels, its frames and buses. Only the lines with an end on a moved block are taken from a fresh
 * drawing, which is routed from the positions as they now are.
 *
 * It applies only while the move is the whole change. Anything else (a block or link added or
 * removed, a block renamed to a different width, a bus or a merged line the move reaches into)
 * returns null, and the caller draws the diagram afresh as before.
 */
import type { Model } from './model.ts';
import { nodeWidth, type Layout } from './layout.ts';
import { withoutPorts } from './ports.ts';
import type { Geometry, LineShape } from './geometry.ts';
import type { Point, Rect } from './route.ts';

/** How close a bus point must be to a moved block's old place to count as attached to it. */
const NEAR = 14;

export function keepRoutes(m: Model, ports: ReadonlySet<string>, layout: Layout, drawn: Geometry, fresh: Geometry, live = false): Geometry | null {
  const inner = withoutPorts(m, ports);
  if (drawn.boxes.size !== inner.elements.length) return null;
  const moved = new Set<string>();
  for (const e of inner.elements) {
    const b = drawn.boxes.get(e.id), p = layout[e.id];
    if (!b || !p || b.w !== nodeWidth(e.name)) return null;
    if (b.x !== p.x || b.y !== p.y) moved.add(e.id);
  }
  if (!moved.size) return null;

  // The same links, drawn once each: nothing was added or taken away.
  const drawnLinks = drawn.lines.flatMap((l) => l.links);
  if (drawnLinks.some((i) => i >= m.links.length)) return null;
  const covered = new Set(drawnLinks);
  if (!m.links.every((_, i) => covered.has(i) || busCarries(drawn, i))) return null;

  // A bus is drawn as a whole: if a moved block sits on one, the diagram is drawn afresh.
  const near = (pt: Point, r: Rect) => pt.x >= r.x - NEAR && pt.x <= r.x + r.w + NEAR && pt.y >= r.y - NEAR && pt.y <= r.y + r.h + NEAR;
  for (const id of moved) {
    const was = drawn.boxes.get(id)!;
    for (const bus of drawn.buses) {
      const pts = [...bus.trunk, ...bus.stem, ...bus.stubs.flat(), ...bus.joints];
      if (pts.some((pt) => near(pt, was))) return null;
    }
  }

  const touches = (l: LineShape) => l.links.some((i) => moved.has(m.links[i]!.from) || moved.has(m.links[i]!.to));
  const kept = drawn.lines.filter((l) => !touches(l));
  const keptLinks = new Set(kept.flatMap((l) => l.links));
  const redo = new Set(drawn.lines.filter(touches).flatMap((l) => l.links));
  const lines = [...kept];
  const keys = new Set(kept.map((l) => l.key));
  for (const l of fresh.lines) {
    if (!l.links.some((i) => redo.has(i))) continue;
    // A fresh line that also draws a link kept from before would draw that link twice.
    if (l.links.some((i) => keptLinks.has(i)) || keys.has(l.key)) return null;
    lines.push(l);
    keys.add(l.key);
  }
  const now = new Set(lines.flatMap((l) => l.links));
  if (![...redo].every((i) => now.has(i))) return null;

  const boxes = new Map(drawn.boxes);
  for (const id of moved) {
    const b = fresh.boxes.get(id);
    if (!b) return null;
    boxes.set(id, b);
  }
  // The frame round a whole subsystem diagram, with its context pills on the edge: a block dragged
  // past it left the frame where it was (the BMS's NTC conversion, below Temperature measurement).
  // Growing it moves the pills and so every line to them, so the diagram is drawn afresh: once the
  // block is let go (`live` is mid-drag), since doing it on every move only made the drag heavy.
  const outer = (g: Geometry) => g.frames.find((f) => f.context)?.box;
  const before = outer(drawn), after = outer(fresh);
  if (!live && before && after && (before.x !== after.x || before.y !== after.y || before.w !== after.w || before.h !== after.h)) return null;
  // A subsystem's frame follows its blocks: drawn afresh when one of them moved.
  const grouped = m.groups.some((g) => g.members.some((id) => moved.has(id)));
  return { ...drawn, boxes, lines, frames: grouped ? fresh.frames : drawn.frames };
}

/** A bus draws links too, without naming them; a link no line draws is taken to be on one. */
function busCarries(g: Geometry, _link: number): boolean {
  return g.buses.length > 0;
}
