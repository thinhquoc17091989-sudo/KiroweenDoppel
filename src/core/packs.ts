/**
 * Packs: the words a field uses for the six kinds.
 *
 * The six kinds are what Doppelgeist reasons about (what runs, what persists, what is outside our
 * control), and they stay fixed: review checks, code generation and the file's bracket shapes all
 * depend on them. But an automotive engineer does not think in "Component" and "Queue"; they think
 * in SW-Cs and SOME/IP events. A pack renames the kinds for one field and offers subtypes, and every
 * subtype still resolves to one core kind, so nothing downstream has to know packs exist.
 *
 * A block's subtype is written to the file (`%% type:` in core/mermaid.ts); the pack is not. The
 * pack is how this project names things, chosen once (detectPack) and kept in .doppel/.
 */
import type { ElementKind } from './model.ts';

export type PackId = 'automotive' | 'web' | 'data' | 'mobile' | 'generic';

export interface Pack {
  id: PackId;
  label: string;
  /** What the pack calls each kind, in the palette and on a block with no subtype. */
  names: Record<ElementKind, string>;
  /** The subtypes on offer per kind, most usual first. A kind may have none. */
  subtypes: Partial<Record<ElementKind, string[]>>;
}

export const KINDS: readonly ElementKind[] = ['ui', 'component', 'interface', 'store', 'queue', 'external'];

const GENERIC_NAMES: Record<ElementKind, string> = { ui: 'UI', component: 'Component', interface: 'Interface', store: 'Store', queue: 'Queue', external: 'External' };

export const PACKS: Record<PackId, Pack> = {
  automotive: {
    id: 'automotive',
    label: 'Automotive / embedded',
    names: { ui: 'HMI', component: 'SW-C', interface: 'Port', store: 'NVM', queue: 'Signal', external: 'ECU / HW' },
    subtypes: {
      ui: ['HMI screen', 'Cluster view'],
      component: ['SW-C', 'RTOS task', 'Diag service', 'Crypto service'],
      interface: ['Service port', 'S/R port'],
      store: ['NVM block', 'Calibration'],
      queue: ['SOME/IP event', 'CAN signal'],
      external: ['Other ECU', 'Sensor', 'Actuator', 'HSM'],
    },
  },
  web: {
    id: 'web',
    label: 'Web / cloud',
    names: { ui: 'Web app', component: 'Service', interface: 'API', store: 'Database', queue: 'Topic', external: 'SaaS' },
    subtypes: {
      ui: ['Web app', 'Admin console'],
      component: ['Service', 'Function', 'Worker'],
      interface: ['REST API', 'gRPC API', 'Gateway'],
      store: ['Database', 'Cache', 'Object store'],
      queue: ['Topic', 'Job queue'],
      external: ['SaaS', 'Partner API', 'IdP'],
    },
  },
  data: {
    id: 'data',
    label: 'Data / ML',
    names: { ui: 'Dashboard', component: 'Pipeline', interface: 'Feature API', store: 'Dataset', queue: 'Stream', external: 'Source' },
    subtypes: {
      ui: ['Dashboard', 'Notebook'],
      component: ['Pipeline step', 'Model', 'Scheduler'],
      interface: ['Feature API', 'Model endpoint'],
      store: ['Dataset', 'Feature store', 'Model registry'],
      queue: ['Stream', 'Batch drop'],
      external: ['Data source', 'Labeling vendor'],
    },
  },
  mobile: {
    id: 'mobile',
    label: 'Mobile',
    names: { ui: 'Screen', component: 'ViewModel', interface: 'SDK API', store: 'Local DB', queue: 'Push channel', external: 'OS service' },
    subtypes: {
      ui: ['Screen', 'Widget'],
      component: ['ViewModel', 'Repository', 'Background job'],
      interface: ['SDK API', 'Backend API'],
      store: ['Local DB', 'Key store'],
      queue: ['Push channel', 'Event bus'],
      external: ['OS service', 'App store'],
    },
  },
  generic: {
    id: 'generic',
    label: 'Generic',
    names: GENERIC_NAMES,
    subtypes: {},
  },
};

export const isPackId = (x: unknown): x is PackId => typeof x === 'string' && x in PACKS;

/** What a block is called on the canvas: its subtype if it has one, else the pack's name for its kind. */
export function kindLabel(pack: Pack, kind: ElementKind, subtype?: string): string {
  return subtype || pack.names[kind];
}

/** The first subtype the pack offers for a kind, or none. */
export const firstSubtype = (pack: Pack, kind: ElementKind): string | undefined => pack.subtypes[kind]?.[0];

/**
 * Which pack a repository looks like, from the paths of its files (relative, `/`-separated).
 *
 * Only strong signals count. AUTOSAR descriptions and DBC files are automotive whatever else is
 * there; a mobile manifest is mobile; notebooks or a DVC file are data. A package.json, a
 * Dockerfile or a go.mod alone only say "web" when nothing stronger was found, because an
 * embedded project often has tooling in Node too.
 */
export function detectPack(paths: readonly string[]): { pack: PackId; reason: string } {
  const count = (re: RegExp) => paths.filter((p) => re.test(p)).length;
  const say = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'} in the repo`;
  const arxml = count(/\.arxml$/i);
  if (arxml) return { pack: 'automotive', reason: say(arxml, '.arxml file') };
  const dbc = count(/\.(dbc|a2l|odx|cdd)$/i);
  if (dbc) return { pack: 'automotive', reason: say(dbc, 'bus or diagnostic description') };
  if (count(/(^|\/)(AndroidManifest\.xml|Podfile|pubspec\.yaml|Info\.plist)$/)) return { pack: 'mobile', reason: 'a mobile app manifest in the repo' };
  const nb = count(/\.ipynb$/i);
  if (nb || count(/(^|\/)(dvc\.yaml|MLproject)$/)) return { pack: 'data', reason: nb ? say(nb, 'notebook') : 'a data pipeline file in the repo' };
  if (count(/(^|\/)(package\.json|Dockerfile|go\.mod|pom\.xml|requirements\.txt)$/)) return { pack: 'web', reason: 'a service project file in the repo' };
  return { pack: 'generic', reason: 'nothing field-specific found' };
}
