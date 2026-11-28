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
const NOT_A_MODULE = /\.(h|hh|hpp|hxx|ipp|pyi)$|\.d\.ts$|(^|\/)__init__\.py$|(^|\/)(package|module)-info\.java$/i;
const SOURCE_FILE = /\.(py|java|kt|kts|scala|c|cc|cpp|cxx|cs|go|rs|swift|dart|rb|php|ts|tsx|js|jsx|mjs|cjs|vue|svelte)$/i;

/**
 * A Rust module's root above another of the block's files (`safety/mod.rs`, `lib.rs` or
 * `safety.rs` over `safety/arming/mod.rs`): it declares that module (`pub mod arming;`), as an
 * `__init__.py` does, rather than being one. Found on the drone controller: Kiro put
 * `src/safety/mod.rs` with the arming checks, and the one module they are was split into a
 * diagram of two blocks, one of them "Safety module root".
 */
function rustRootAbove(f: string, files: readonly string[]): boolean {
  const m = /^(.*\/)?(mod|lib|main)\.rs$/i.exec(f) ?? /^(.*\/)?([^/]+)\.rs$/i.exec(f);
  if (!m) return false;
  // mod.rs declares what is in the folders below its own; safety.rs, what is in safety/.
  const named = !/^(mod|lib|main)$/i.test(m[2]!);
  const dir = named ? `${m[1] ?? ''}${m[2]}/` : (m[1] ?? '');
  return files.some((g) => g !== f && g.startsWith(dir) && (named || g.slice(dir.length).includes('/')) && SOURCE_FILE.test(g));
}

/** The source files among `files`: each one a module, without its headers, tests and package markers. */
export const modulesOf = (files: readonly string[]): string[] =>
  files.filter((f) => SOURCE_FILE.test(f) && !NOT_A_MODULE.test(f) && !TEST_FILE.test(f) && !rustRootAbove(f, files));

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

/** Statements that only declare, one per language: no states, calls, events or decisions in them. */
const RUST_DECL = /^(?:#!?\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:mod\s+\w+|use\s+[^;{]+(?:\{[^}]*\})?[^;]*|extern\s+crate\s+\w+(?:\s+as\s+\w+)?)\s*;$/;
const PY_DECL = /^(?:from\s+[\w.]+\s+import\s+(?:\*|[\w\s,]+|\()|import\s+[\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*|__all__\s*=\s*[[(].*|__version__\s*=\s*['"][^'"]*['"])$/;
const JS_DECL = /^(?:export\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\}|type\s+\{[^}]*\})\s+from\s+['"][^'"]+['"]|import\s+(?:type\s+)?(?:[\w*{}\s,]+\s+from\s+)?['"][^'"]+['"])\s*;?$/;

/**
 * Whether a source file only declares what lives elsewhere: a Rust `mod.rs` of `pub mod x;` lines,
 * a Python `__init__.py` of imports, a JS or TS index that re-exports. There is no behaviour in it
 * to draw, so a block that is only such a file has no state machine, flow or sequence to show.
 * Found on the drone flight controller: "Sensors module root" and "Navigation module root" were
 * each `mod.rs` of a few `pub mod` lines, and Kiro rightly answered "I wrote no files". Sure or no:
 * anything this cannot read as a declaration (a body, an expression, a call) makes it false.
 */
export function onlyDeclares(path: string, text: string): boolean {
  const rust = /\.rs$/i.test(path);
  const py = /(^|\/)__init__\.py$/i.test(path);
  const js = /(^|\/)index\.(?:[cm]?[jt]sx?)$/i.test(path);
  if (!rust && !py && !js) return false;
  // Comments out first (and a Python docstring), then each remaining statement must be a declaration.
  let t = text.replace(/\/\*[\s\S]*?\*\//g, ' ');
  if (py) t = t.replace(/^\s*(?:"""[\s\S]*?"""|'''[\s\S]*?''')/, ' ').replace(/#.*$/gm, '');
  else t = t.replace(/\/\/.*$/gm, '');
  let open = 0; // lines of an import or export list that run over several lines
  for (const raw of t.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (rust && /^#!?\[[^\]]*\]$/.test(line)) continue; // an attribute on a line of its own
    if (open > 0) { open += (line.match(/[({[]/g)?.length ?? 0) - (line.match(/[)}\]]/g)?.length ?? 0); continue; }
    if (rust ? RUST_DECL.test(line) : py ? PY_DECL.test(line) : JS_DECL.test(line)) {
      open = Math.max(0, (line.match(/[({[]/g)?.length ?? 0) - (line.match(/[)}\]]/g)?.length ?? 0));
      continue;
    }
    // A list that opens on this line and closes on a later one: `export {`, `from x import (`.
    if (/^(?:export\s+(?:type\s+)?\{|from\s+[\w.]+\s+import\s*\()\s*$/.test(line) || /\{\s*$/.test(line) && /^(?:pub(?:\([^)]*\))?\s+)?use\s/.test(line)) {
      open = 1;
      continue;
    }
    return false;
  }
  return open === 0;
}

/** Whether every module among `files` only declares: the block they make has nothing to draw. */
export function declaresOnly(files: ReadonlyArray<{ path: string; text: string }>): boolean {
  const mods = new Set(modulesOf(files.map((f) => f.path)));
  const own = files.filter((f) => mods.has(f.path));
  return own.length > 0 && own.every((f) => onlyDeclares(f.path, f.text));
}
