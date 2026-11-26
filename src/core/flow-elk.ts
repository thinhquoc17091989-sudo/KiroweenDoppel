/**
 * A state machine laid out by ELK (core/elk.ts uses it for component diagrams).
 *
 * Doppel's own flow layout (flow.ts) ranks the states and routes each transition afterwards, one
 * at a time. That reads well for a flow that runs one way, but a state machine mapped from code
 * sends a transition into Fault and Shutdown from nearly every state, and those lines were routed
 * on top of each other into a knot (the EV battery manager: 7 states, 19 transitions). ELK's
 * layered algorithm places the states and routes the lines in one job: each transition gets a
 * track of its own, the lines into a state are spread over its side, and every label is given
 * room while the states are placed.
 *
 * An activity is laid out the same way, set to keep its lines straight: flow.ts put each step a
 * little off the one before, and every connection between them drew a jog. A decision's lines
 * leave from its points, the first branch down, the second right, a third left, and come in at
 * the top, so no line meets a diamond on its slanted side.
 *
 * It is asynchronous, so the view draws with flow.ts first and is drawn again once this is ready
 * (render-dynamic.ts). A view someone has arranged by hand stays on flow.ts, which keeps their
 * positions.
 */
import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api';
import type { FlowEdge, FlowLayout, FlowNode, FlowRoute, Point, Rect } from './flow.ts';

/**
 * States framed together, their shared exits drawn once from the frame (core/state-fold.ts).
 * `edge` is the first transition an exit stands for: where its status is read.
 */
export interface FlowFold {
  members: readonly string[];
  exits: ReadonlyArray<{ to: string; label: string; edge: number }>;
  folded: ReadonlySet<number>;
  caption: string;
}
const FRAME = '@frame';

/** A label's size as dynLabel draws it: 11px text. */
const CHAR_W = 6.1;
const LABEL_H = 14;

let engine: InstanceType<typeof ELK> | null = null;

export async function layoutFlowElk(nodes: readonly FlowNode[], edges: readonly FlowEdge[], fold?: FlowFold): Promise<FlowLayout> {
  const inFrame = new Set(fold?.members ?? []);
  // A decision's branches, in the order the file gives them: down, right, left, then down again.
  const diamonds = new Set(nodes.filter((n) => n.shape === 'diamond').map((n) => n.id));
  const outPort = (id: string, i: number) => {
    const nth = edges.slice(0, i).filter((e) => e.from === id).length;
    return (['S', 'E', 'W'] as const)[nth] ?? 'S';
  };
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '44',
      'elk.layered.spacing.nodeNodeBetweenLayers': '52',
      'elk.spacing.edgeEdge': '12',
      'elk.spacing.edgeNode': '18',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
      'elk.layered.spacing.edgeNodeBetweenLayers': '18',
      'elk.spacing.edgeLabel': '4',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      // Back edges chosen by the file's order (Kiro writes a machine from its first state on): on
      // the BMS machine this halved the length of all the lines, 8383 to 4919, against depth-first.
      'elk.layered.cycleBreaking.strategy': 'MODEL_ORDER',
      'elk.layered.mergeEdges': 'false',
      'elk.edgeLabels.placement': 'CENTER',
      'elk.layered.edgeLabels.sideSelection': 'SMART_DOWN',
      'elk.padding': '[top=0,left=0,bottom=0,right=0]',
      'elk.layered.nodePlacement.favorStraightEdges': 'true',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      ...(fold ? { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN', 'elk.json.edgeCoords': 'ROOT', 'elk.json.shapeCoords': 'ROOT' } : {}),
      // An activity (one with decisions) is placed to keep its lines straight: on the BMS and hotel
      // flows this took the bends from 23 to 19 and the short jogs from 2 to 1, never worse.
      ...(diamonds.size ? {
        'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
        'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
        'elk.layered.nodePlacement.bk.edgeStraightening': 'IMPROVE_STRAIGHTNESS',
      } : {}),
    },
    children: [] as ElkNode[],
    edges: [] as ElkExtendedEdge[],
  };
  const child = (n: FlowNode): ElkNode => (n.shape === 'diamond'
      ? {
        id: n.id, width: n.w, height: n.h,
        layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
        ports: [
          { id: `${n.id}:N`, x: n.w / 2, y: 0, width: 0, height: 0, layoutOptions: { 'elk.port.side': 'NORTH' } },
          { id: `${n.id}:S`, x: n.w / 2, y: n.h, width: 0, height: 0, layoutOptions: { 'elk.port.side': 'SOUTH' } },
          { id: `${n.id}:E`, x: n.w, y: n.h / 2, width: 0, height: 0, layoutOptions: { 'elk.port.side': 'EAST' } },
          { id: `${n.id}:W`, x: 0, y: n.h / 2, width: 0, height: 0, layoutOptions: { 'elk.port.side': 'WEST' } },
        ],
      }
      : { id: n.id, width: n.w, height: n.h });
  // The frame stands where its first state does in the file, so the order the layout keeps reads
  // as the machine runs: Init, Standby, the framed states, then Fault and Shutdown.
  // Ports on the frame would place each exit on its edge, but ELK refuses them when it lays out
  // the frame's inside with the rest ("expected 2 hierarchical ports"): the renderer marks where
  // each exit leaves the frame instead (exitStart).
  const frame: ElkNode = {
    id: FRAME,
    layoutOptions: { 'elk.padding': '[top=34,left=18,bottom=18,right=18]' },
    children: nodes.filter((n) => inFrame.has(n.id)).map(child),
  };
  graph.children = fold
    ? nodes.flatMap((n, i) => (!inFrame.has(n.id) ? [child(n)] : nodes.findIndex((m) => inFrame.has(m.id)) === i ? [frame] : []))
    : nodes.map(child);
  graph.edges = [
    ...edges.flatMap((e, i): ElkExtendedEdge[] => (fold?.folded.has(i) ? [] : [{
      id: `e${i}`,
      sources: [diamonds.has(e.from) ? `${e.from}:${outPort(e.from, i)}` : e.from],
      targets: [diamonds.has(e.to) ? `${e.to}:N` : e.to],
      // A decision's "yes" / "no" sits where its line leaves the diamond; any other label mid-line.
      ...(e.label ? { labels: [{ id: `l${i}`, text: e.label, width: e.label.length * CHAR_W + 6, height: LABEL_H,
        ...(diamonds.has(e.from) ? { layoutOptions: { 'elk.edgeLabels.placement': 'TAIL' } } : {}) }] } : {}),
    }])),
    // Each shared exit once, from the frame.
    ...(fold?.exits ?? []).map((x, k): ElkExtendedEdge => ({
      id: `x${k}`, sources: [FRAME], targets: [diamonds.has(x.to) ? `${x.to}:N` : x.to],
      ...(x.label ? { labels: [{ id: `xl${k}`, text: x.label, width: x.label.length * CHAR_W + 6, height: LABEL_H }] } : {}),
    })),
  ];
  const out = await (engine ??= new ELK()).layout(graph);

  const boxes = new Map<string, Rect>();
  const frames: Array<Rect & { label: string }> = [];
  // With the frame, every position is given relative to the whole drawing (shapeCoords ROOT).
  for (const c of out.children ?? []) {
    const r = { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 };
    if (c.id !== FRAME) { boxes.set(c.id, r); continue; }
    frames.push({ ...r, label: fold!.caption });
    for (const m of c.children ?? []) boxes.set(m.id, { x: m.x ?? 0, y: m.y ?? 0, w: m.width ?? 0, h: m.height ?? 0 });
  }
  const routes: FlowRoute[] = [];
  for (const e of (out.edges ?? []) as ElkExtendedEdge[]) {
    const exit = e.id.startsWith('x') ? fold?.exits[Number(e.id.slice(1))] : undefined;
    const edge = exit ? exit.edge : Number(e.id.slice(1));
    const s = e.sections?.[0];
    if (!s) continue;
    const points: Point[] = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p) => ({ x: p.x, y: p.y }));
    const l = e.labels?.[0];
    routes.push({
      edge, points, ...(exit ? { fromFrame: true } : {}),
      ...(l && (exit ? exit.label : edges[edge]?.label) ? { label: { text: exit ? exit.label : edges[edge]!.label!, x: (l.x ?? 0) + (l.width ?? 0) / 2, y: (l.y ?? 0) + LABEL_H - 3, anchor: 'middle' as const } } : {}),
    });
  }
  // A transition back into its own state ("any request restarts S3"): ELK draws it as a tiny hook
  // on the state's corner. Drawn instead as a loop out of its right side, the label beside it.
  let right = out.width ?? 0;
  for (const r of routes) {
    const e = edges[r.edge];
    const b = e && e.from === e.to && !fold?.folded.has(r.edge) ? boxes.get(e.from) : undefined;
    if (!b) continue;
    const x = b.x + b.w, top = b.y + b.h * 0.3, bottom = b.y + b.h * 0.7, reach = 34;
    r.points = [{ x, y: top }, { x: x + reach, y: top }, { x: x + reach, y: bottom }, { x: x + 2, y: bottom }];
    if (e!.label) r.label = { text: e!.label, x: x + reach + 8, y: b.y + b.h / 2 + 4, anchor: 'start' };
    right = Math.max(right, x + reach + 8 + (e!.label?.length ?? 0) * CHAR_W);
  }
  routes.sort((a, b) => a.edge - b.edge);
  out.width = right;
  return { boxes, routes, ...(frames.length ? { frames } : {}), bounds: { x: 0, y: 0, w: out.width ?? 0, h: out.height ?? 0 } };
}
