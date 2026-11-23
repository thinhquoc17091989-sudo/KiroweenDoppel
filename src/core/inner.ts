/**
 * A block's inner diagram, drawn by Kiro while the designer keeps drawing the level above (Ghost
 * mode's Generate inner diagram).
 *
 * The inner diagram is a draft of its own, `drafts/<diagram>/<block id>.md`, which is where Approve
 * would write it under architecture/, and the block points at it with `%% detail:`, as any block
 * that opens into a diagram does. It starts with the block's neighbours on the level above: they
 * are its context (core/ports.ts reads them as such once there is something inside), so Kiro draws
 * the inside against what the block really talks to.
 */
import { emptyModel, type Model } from './model.ts';

/** Where a block's inner diagram lives: under the diagram's path, named by the block's id. */
export const innerTarget = (diagram: string, id: string): string => `${diagram.replace(/\.md$/i, '')}/${id}`;

/**
 * The inner diagram as it starts: titled by the block, holding the blocks it is linked to on the
 * level above (as they are there, without their own inner diagrams), and nothing else yet.
 */
export function innerSkeleton(parent: Model, id: string): Model | null {
  const self = parent.elements.find((e) => e.id === id);
  if (!self) return null;
  const near = new Set(parent.links.flatMap((l) => (l.from === id ? [l.to] : l.to === id ? [l.from] : [])));
  near.delete(id);
  const elements = parent.elements.filter((e) => near.has(e.id)).map(({ detail: _d, code: _c, ...e }) => ({ ...e }));
  return { ...emptyModel(), title: self.name, elements };
}
