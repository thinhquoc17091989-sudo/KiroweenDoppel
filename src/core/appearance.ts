/**
 * How diagrams look: the block style, a colour and border per kind, the background and the grid.
 *
 * A view setting only: nothing here reaches the diagram files. It is saved either for one
 * person (in the browser) or for the project (.doppel/appearance.json, committed with the
 * repo, so a team reviews with the same colours and screenshots in documents match).
 */
import type { ElementKind } from './model.ts';

export type BlockStyle = 'outline' | 'tinted' | 'mono';
export type Background = 'paper' | 'white' | 'dark';
export type Grid = 'lines' | 'dots' | 'none';

export interface KindLook { color: string; dashed: boolean }

export interface Appearance {
  blocks: BlockStyle;
  kinds: Record<ElementKind, KindLook>;
  background: Background;
  grid: Grid;
  /** Grid spacing in screen pixels. */
  gridSize: number;
  /** Whose these settings are: this browser only, or everyone on the project. */
  savedFor: 'me' | 'project';
}

export const KINDS: ElementKind[] = ['ui', 'component', 'interface', 'store', 'queue', 'external'];

export const KIND_NAMES: Record<ElementKind, string> = {
  ui: 'UI', component: 'Component', interface: 'Interface', store: 'Store', queue: 'Queue', external: 'External',
};

/** The shape each kind is drawn with. Fixed: the shape is how a kind is told apart in any style. */
export const KIND_SHAPES: Record<ElementKind, string> = {
  ui: 'box', component: 'box', interface: 'rounded', store: 'cylinder', queue: 'pipe', external: 'box',
};

/** Colours offered for a kind, beside its own: the free picker covers anything else. */
export const SWATCHES = ['#c47d12', '#1f6f4a', '#2a6fb8', '#1d8a7a', '#7a4bd6', '#c0504d', '#6b6f78'];

export const DEFAULT_APPEARANCE: Appearance = {
  blocks: 'outline',
  kinds: {
    ui: { color: '#c47d12', dashed: false },
    component: { color: '#1f6f4a', dashed: false },
    interface: { color: '#2a6fb8', dashed: false },
    store: { color: '#2f6db5', dashed: false },
    queue: { color: '#1d8a7a', dashed: false },
    external: { color: '#6b6f78', dashed: true },
  },
  background: 'paper',
  grid: 'lines',
  gridSize: 24,
  savedFor: 'me',
};

const HEX = /^#[0-9a-f]{6}$/i;

/** Whatever was stored, made safe: unknown values fall back to the defaults, one by one. */
export function normaliseAppearance(x: unknown): Appearance {
  const a = (x && typeof x === 'object' ? x : {}) as Partial<Appearance>;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);
  const kinds = {} as Record<ElementKind, KindLook>;
  for (const k of KINDS) {
    const given = (a.kinds as Record<string, Partial<KindLook>> | undefined)?.[k];
    kinds[k] = {
      color: typeof given?.color === 'string' && HEX.test(given.color) ? given.color.toLowerCase() : DEFAULT_APPEARANCE.kinds[k].color,
      dashed: typeof given?.dashed === 'boolean' ? given.dashed : DEFAULT_APPEARANCE.kinds[k].dashed,
    };
  }
  const size = Number(a.gridSize);
  return {
    blocks: pick(a.blocks, ['outline', 'tinted', 'mono'] as const, DEFAULT_APPEARANCE.blocks),
    kinds,
    background: pick(a.background, ['paper', 'white', 'dark'] as const, DEFAULT_APPEARANCE.background),
    grid: pick(a.grid, ['lines', 'dots', 'none'] as const, DEFAULT_APPEARANCE.grid),
    gridSize: Number.isFinite(size) ? Math.max(12, Math.min(48, Math.round(size))) : DEFAULT_APPEARANCE.gridSize,
    savedFor: pick(a.savedFor, ['me', 'project'] as const, DEFAULT_APPEARANCE.savedFor),
  };
}

/** A colour mixed toward another: `amount` 0 is the colour, 1 is the other. */
export function mix(hex: string, other: string, amount: number): string {
  const c = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const v = [0, 1, 2].map((i) => Math.round(c(hex, i) * (1 - amount) + c(other, i) * amount));
  return `#${v.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

const BACKGROUNDS: Record<Background, { paper: string; grid: string; dot: string }> = {
  paper: { paper: '#f5f3ec', grid: '#e6e2d6', dot: '#cfcabd' },
  white: { paper: '#ffffff', grid: '#eceef2', dot: '#d3d6dd' },
  dark: { paper: '#1c2027', grid: '#2a303a', dot: '#3d4553' },
};

/**
 * The CSS custom properties a look comes down to. The stylesheet reads them, so changing a
 * colour is a style change on the page, never a re-layout.
 */
export function appearanceVars(a: Appearance): Record<string, string> {
  const bg = BACKGROUNDS[a.background];
  const out: Record<string, string> = {
    '--paper': bg.paper,
    '--grid': bg.grid,
    '--grid-dot': bg.dot,
    '--grid-size': `${a.gridSize}px`,
  };
  for (const k of KINDS) {
    const c = a.kinds[k].color;
    out[`--k-${k}`] = c;
    // The tint is the kind's colour washed out toward the background, so tinted blocks stay
    // pale on paper and white, and dark-but-coloured on the dark background.
    out[`--kt-${k}`] = a.background === 'dark' ? mix(c, '#1c2027', 0.78) : mix(c, '#ffffff', 0.9);
  }
  return out;
}
