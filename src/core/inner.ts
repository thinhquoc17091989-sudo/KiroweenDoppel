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

/** A behaviour view's file: `<name>.state.md`, `<name>.seq.md` or `<name>.activity.md`. */
export const BEHAVIOUR_VIEW = /\.(state|seq|activity)\.md$/i;

/** A test, a header or a package marker: files that come with a module, not modules of their own. */
const TEST_FILE = /(^|\/)(tests?|spec|__tests__)\/|(^|\/)test_[^/]*$|[._-](test|spec)\.[a-z]+$/i;
const NOT_A_MODULE = /\.(h|hh|hpp|hxx|ipp|pyi)$|\.d\.ts$|(^|\/)__init__\.py$/i;
const SOURCE_FILE = /\.(py|java|kt|kts|scala|c|cc|cpp|cxx|cs|go|rs|swift|dart|rb|php|ts|tsx|js|jsx|mjs|cjs|vue|svelte)$/i;

/** The source files among `files`: each one a module, without its headers and tests. */
export const modulesOf = (files: readonly string[]): string[] =>
  files.filter((f) => SOURCE_FILE.test(f) && !NOT_A_MODULE.test(f) && !TEST_FILE.test(f));

/**
 * What drawing inside a block means at its level of the code. Code of several modules: a
 * component diagram, one block per part. One module (a source file, with its header and tests):
 * splitting it into blocks only drew the block again, a level down, so its behaviour is drawn
 * instead: its states, the order it works in with its neighbours, its algorithm. No code (a
 * diagram being designed, or a block whose code is not written yet): a component diagram.
 * Found on the elevator controller: car_door.c became a diagram of one block, DoorTable, with
 * the same door state machine drawn under it a second time.
 */
export type InnerKind = 'component' | 'behaviour';
export function innerKindOf(blockFiles: readonly string[]): InnerKind {
  return blockFiles.length && modulesOf(blockFiles).length <= 1 ? 'behaviour' : 'component';
}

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
