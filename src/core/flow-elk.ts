/**
 * A state machine laid out by ELK (core/elk.ts uses it for component diagrams).
 *
 * Doppelgeist's own flow layout (flow.ts) ranks the states and routes each transition afterwards, one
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
import { labelExtent, LABEL_LINE, type Anchor, type FlowEdge, type FlowLayout, type FlowNode, type FlowRoute, type Point, type Rect } from './flow.ts';
import { placeLabels, routeLike, type Segment, type SideUse } from './flow-route.ts';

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
/** A label's drawn width and height, wrapped as the page draws it (core/flow.ts, labelLines). */
const labelW = (text: string) => labelExtent(text).chars * CHAR_W;
const labelH = (text: string) => LABEL_H + (labelExtent(text).lines - 1) * LABEL_LINE;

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
      ...(e.label ? { labels: [{ id: `l${i}`, text: e.label, width: labelW(e.label) + 6, height: labelH(e.label),
        ...(diamonds.has(e.from) ? { layoutOptions: { 'elk.edgeLabels.placement': 'TAIL' } } : {}) }] } : {}),
    }])),
    // Each shared exit once, from the frame.
    ...(fold?.exits ?? []).map((x, k): ElkExtendedEdge => ({
      id: `x${k}`, sources: [FRAME], targets: [diamonds.has(x.to) ? `${x.to}:N` : x.to],
      ...(x.label ? { labels: [{ id: `xl${k}`, text: x.label, width: labelW(x.label) + 6, height: labelH(x.label) }] } : {}),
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
  // Several on one state nest, each a little wider, their labels one under another beyond the
  // widest (the drone's IMU calibration: two loops on Collecting were drawn as one, labels on top).
  let right = out.width ?? 0;
  const loops = new Map<string, FlowRoute[]>();
  for (const r of routes) {
    const e = edges[r.edge];
    if (!e || e.from !== e.to || fold?.folded.has(r.edge) || !boxes.has(e.from)) continue;
    loops.set(e.from, [...(loops.get(e.from) ?? []), r]);
  }
  for (const [id, mine] of loops) {
    const b = boxes.get(id)!;
    const x = b.x + b.w, n = mine.length, widest = 34 + (n - 1) * 16;
    // The labels one under another, as many lines each as they wrap to, centred on the state.
    const heights = mine.map((r) => (edges[r.edge]?.label ? labelH(edges[r.edge]!.label!) + 2 : 0));
    let at = b.y + b.h / 2 - heights.reduce((a, h) => a + h, 0) / 2;
    mine.forEach((r, k) => {
      const e = edges[r.edge]!;
      const reach = 34 + k * 16, spread = Math.min(0.2 + k * 0.08, 0.42);
      const top = b.y + b.h * (0.5 - spread), bottom = b.y + b.h * (0.5 + spread);
      r.points = [{ x, y: top }, { x: x + reach, y: top }, { x: x + reach, y: bottom }, { x: x + 2, y: bottom }];
      if (e.label) r.label = { text: e.label, x: x + widest + 8, y: at + LABEL_H - 3, anchor: 'start' };
      at += heights[k]!;
      right = Math.max(right, x + widest + 8 + (e.label ? labelW(e.label) : 0));
    });
  }
  routes.sort((a, b) => a.edge - b.edge);
  out.width = right;
  // A machine that runs round a cycle drawn as a column is long and thin (the hotel's housekeeping
  // task: five states one under another). Drawn round its cycle instead, a diamond or a ring, it
  // is about square: kept when that is clearly more compact.
  if (!fold && !diamonds.size) {
    const ring = ringLayout(nodes, edges);
    if (ring && compactness(ring.bounds) < compactness({ x: 0, y: 0, w: right, h: out.height ?? 0 }) * 0.85) return ring;
  }
  return { boxes, routes, ...(frames.length ? { frames } : {}), bounds: { x: 0, y: 0, w: out.width ?? 0, h: out.height ?? 0 } };
}

/** How much room a drawing takes, a tall one counted as more: a screen is wider than it is high. */
const compactness = (b: Rect) => b.w * b.h * (1 + Math.max(0, b.h / Math.max(b.w, 1) - 1));

/** The longest cycle through the states: a bounded search, state machines being small. */
export function mainCycle(ids: readonly string[], edges: readonly FlowEdge[]): string[] {
  const order = new Map(ids.map((id, i) => [id, i] as const));
  const out = new Map(ids.map((id) => [id, [] as string[]]));
  for (const e of edges) if (out.has(e.from) && out.has(e.to) && e.from !== e.to) out.get(e.from)!.push(e.to);
  let best: string[] = [];
  let steps = 0;
  const path: string[] = [];
  const on = new Set<string>();
  // Each cycle is found once, from its first state in the file's order.
  const walk = (start: string, at: string) => {
    if (++steps > 20000) return;
    for (const n of out.get(at)!) {
      if (n === start) { if (path.length > best.length) best = [...path]; continue; }
      if (on.has(n) || order.get(n)! < order.get(start)!) continue;
      on.add(n); path.push(n); walk(start, n); path.pop(); on.delete(n);
    }
  };
  for (const id of ids) { path.length = 0; on.clear(); path.push(id); on.add(id); walk(id, id); }
  return best;
}

/** Most transitions per state a ring can carry before its lines have no room (a plain cycle has one). */
const RING_DENSITY = 1.5;

/**
 * Whether a ring would read, not only whether it is small. The ring is chosen on area, which says
 * nothing of its lines: a machine with a line straight across the ring (closing to opening and back,
 * both through the middle) or many more lines than states (the parking barrier: 13 for 5) drew them
 * over each other and stacked their arrowheads. Those go to ELK, which gives each line a track.
 */
function ringSuits(cycle: readonly string[], nodes: readonly FlowNode[], edges: readonly FlowEdge[]): boolean {
  const at = new Map(cycle.map((id, i) => [id, i] as const));
  const k = cycle.length;
  const lines = edges.filter((e) => e.from !== e.to);
  if (lines.length > nodes.filter((n) => n.shape === 'box').length * RING_DENSITY) return false;
  // A chord joins two ring states that are not neighbours on it; for a ring of three there are none.
  return !lines.some((e) => {
    const a = at.get(e.from), b = at.get(e.to);
    if (a === undefined || b === undefined) return false;
    const gap = Math.abs(a - b);
    return Math.min(gap, k - gap) > 1;
  });
}

/**
 * A state machine drawn round its main cycle: the cycle's states at the points of a diamond (four),
 * a triangle (three) or a ring, in the order they run, clockwise from the top; every other state
 * outward from the one it hangs off, so the way in sits outside the ring before it and the way out
 * after it. Lines routed by ELK's rules (flow-route.ts). Null for a machine with no cycle of three.
 */
export function ringLayout(nodes: readonly FlowNode[], edges: readonly FlowEdge[]): FlowLayout | null {
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const cycle = mainCycle(nodes.filter((n) => n.shape === 'box').map((n) => n.id), edges);
  if (cycle.length < 3 || !ringSuits(cycle, nodes, edges)) return null;
  const maxW = Math.max(...cycle.map((id) => byId.get(id)!.w)), maxH = Math.max(...cycle.map((id) => byId.get(id)!.h));
  const k = cycle.length;
  const rx = maxW * (k === 3 ? 0.7 : 0.85) + 60 + Math.max(0, k - 4) * 30;
  const ry = maxH + 70 + Math.max(0, k - 4) * 30;
  const centre = new Map<string, Point>();
  cycle.forEach((id, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / k;
    centre.set(id, { x: Math.round(rx * Math.cos(a)), y: Math.round(ry * Math.sin(a)) });
  });
  const boxOf = (id: string, c: Point): Rect => { const n = byId.get(id)!; return { x: c.x - n.w / 2, y: c.y - n.h / 2, w: n.w, h: n.h }; };
  const clash = (r: Rect) => [...centre].some(([id, c]) => {
    const b = boxOf(id, c);
    return r.x < b.x + b.w + 36 && b.x < r.x + r.w + 36 && r.y < b.y + b.h + 36 && b.y < r.y + r.h + 36;
  });
  // Outward from the ring, in turn from each state placed: a state's neighbours not placed yet go
  // further out in the direction it already lies from the centre, side by side when there are several.
  const queue = [...cycle];
  while (queue.length) {
    const at = queue.shift()!;
    const c = centre.get(at)!;
    const next = [...new Set(edges.flatMap((e) => (e.from === at ? [e.to] : e.to === at ? [e.from] : [])))].filter((id) => !centre.has(id) && byId.has(id));
    const len = Math.hypot(c.x, c.y) || 1;
    const dir = Math.hypot(c.x, c.y) < 1 ? { x: 0, y: -1 } : Math.abs(c.y) >= Math.abs(c.x) * 0.6 ? { x: 0, y: Math.sign(c.y) } : { x: Math.sign(c.x), y: 0 };
    next.forEach((id, j) => {
      const n = byId.get(id)!, from = byId.get(at)!;
      // Side by side, the gap holds the longest label on a line between the two (11px text).
      const words = Math.max(0, ...edges.filter((e) => (e.from === at && e.to === id) || (e.from === id && e.to === at)).map((e) => (e.label ? labelW(e.label) : 0) + 24));
      const reach = dir.y ? from.h / 2 + n.h / 2 + 70 : from.w / 2 + n.w / 2 + Math.max(70, words);
      const spread = (j - (next.length - 1) / 2) * (dir.y ? n.w + 40 : n.h + 40);
      let p = { x: c.x + dir.x * reach + (dir.y ? spread : 0), y: c.y + dir.y * reach + (dir.x ? spread : 0) };
      for (let t = 0; t < 12 && clash(boxOf(id, p)); t++) p = { x: p.x + dir.x * 60, y: p.y + dir.y * 60 };
      centre.set(id, p);
      queue.push(id);
    });
    void len;
  }
  // Anything not connected to the ring: a row under it.
  let bottom = Math.max(...[...centre].map(([id, c]) => boxOf(id, c).y + byId.get(id)!.h));
  let x = Math.min(...[...centre].map(([id, c]) => boxOf(id, c).x));
  for (const n of nodes) if (!centre.has(n.id)) { centre.set(n.id, { x: x + n.w / 2, y: bottom + 70 + n.h / 2 }); x += n.w + 40; }
  void bottom;

  const minX = Math.min(...[...centre].map(([id, c]) => boxOf(id, c).x)), minY = Math.min(...[...centre].map(([id, c]) => boxOf(id, c).y));
  const boxes = new Map<string, Rect>();
  for (const [id, c] of centre) { const b = boxOf(id, c); boxes.set(id, { ...b, x: b.x - minX + 20, y: b.y - minY + 20 }); }
  const shape = new Map(nodes.map((n) => [n.id, n.shape] as const));
  const taken: Segment[] = [];
  const use: SideUse = new Map();
  const routes: FlowRoute[] = [];
  edges.forEach((e, i) => {
    if (e.from === e.to) return;
    const r = routeLike(i, edges as FlowEdge[], boxes, shape, taken, use);
    for (let k = 1; k < r.points.length; k++) taken.push([r.points[k - 1]!, r.points[k]!]);
    routes.push(r);
  });
  // A state's loop back into itself goes round one of its corners: out of one side near the
  // corner, back into the next, so it never lands in the middle of a side where other lines meet
  // it. The corner whose sides carry fewest lines, never one facing the middle of the drawing.
  edges.forEach((e, i) => {
    if (e.from !== e.to) return;
    const b = boxes.get(e.from)!;
    const all = [...boxes.values()];
    const mx = all.reduce((n, r) => n + r.x + r.w / 2, 0) / all.length, my = all.reduce((n, r) => n + r.y + r.h / 2, 0) / all.length;
    const ddx = mx - (b.x + b.w / 2), ddy = my - (b.y + b.h / 2);
    const inward = Math.abs(ddx) > Math.abs(ddy) ? (ddx > 0 ? 'E' : 'W') : (ddy > 0 ? 'S' : 'N');
    const corners = [['N', 'E'], ['S', 'E'], ['S', 'W'], ['N', 'W']] as const;
    const cost = (c: readonly [string, string]) => c.reduce((n, s) => n + (use.get(`${e.from}:${s}`) ?? 0) * 10 + (s === inward ? 25 : 0), 0);
    // A side no other line touches takes the loop whole; failing one, the quietest corner.
    const freeSide = (['E', 'W', 'S', 'N'] as const).find((side) => side !== inward && !(use.get(`${e.from}:${side}`) ?? 0));
    if (freeSide) {
      use.set(`${e.from}:${freeSide}`, 1);
      routes.push({ edge: i, ...selfLoop(b, freeSide, e.label) });
      return;
    }
    const corner = corners.reduce((best, c) => (cost(c) < cost(best) ? c : best), corners[0]);
    routes.push({ edge: i, ...cornerLoop(b, corner, e.label) });
  });
  orderEnds(routes, edges, boxes);
  routes.sort((x, y) => x.edge - y.edge);
  placeLabels(routes, boxes);
  // The extent, labels included (a label's width estimated as the layout does).
  const pts: Point[] = [...[...boxes.values()].flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]), ...routes.flatMap((r) => r.points)];
  for (const r of routes) if (r.label) {
    const w = labelW(r.label.text);
    const x0 = r.label.anchor === 'start' ? r.label.x : r.label.anchor === 'end' ? r.label.x - w : r.label.x - w / 2;
    pts.push({ x: x0, y: r.label.y - LABEL_H }, { x: x0 + w, y: r.label.y - LABEL_H + labelH(r.label.text) + 4 });
  }
  const bx = Math.min(...pts.map((q) => q.x)), by = Math.min(...pts.map((q) => q.y));
  return { boxes, routes, bounds: { x: bx, y: by, w: Math.max(...pts.map((q) => q.x)) - bx, h: Math.max(...pts.map((q) => q.y)) - by } };
}

/** A loop out of one side of a box and back into it, its label beside it on the outside. */
function selfLoop(b: Rect, side: 'N' | 'S' | 'E' | 'W', text?: string): Omit<FlowRoute, 'edge'> {
  const R = 34;
  const x0 = b.x, x1 = b.x + b.w, y0 = b.y, y1 = b.y + b.h;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const [points, label]: [Point[], FlowRoute['label']] =
    side === 'E' ? [[{ x: x1, y: y0 + b.h * 0.3 }, { x: x1 + R, y: y0 + b.h * 0.3 }, { x: x1 + R, y: y0 + b.h * 0.7 }, { x: x1 + 2, y: y0 + b.h * 0.7 }], text ? { text, x: x1 + R + 8, y: cy + 4, anchor: 'start' } : undefined]
    : side === 'W' ? [[{ x: x0, y: y0 + b.h * 0.3 }, { x: x0 - R, y: y0 + b.h * 0.3 }, { x: x0 - R, y: y0 + b.h * 0.7 }, { x: x0 - 2, y: y0 + b.h * 0.7 }], text ? { text, x: x0 - R - 8, y: cy + 4, anchor: 'end' } : undefined]
    : side === 'S' ? [[{ x: x0 + b.w * 0.35, y: y1 }, { x: x0 + b.w * 0.35, y: y1 + R }, { x: x0 + b.w * 0.65, y: y1 + R }, { x: x0 + b.w * 0.65, y: y1 + 2 }], text ? { text, x: cx, y: y1 + R + 16, anchor: 'middle' } : undefined]
    : [[{ x: x0 + b.w * 0.35, y: y0 }, { x: x0 + b.w * 0.35, y: y0 - R }, { x: x0 + b.w * 0.65, y: y0 - R }, { x: x0 + b.w * 0.65, y: y0 - 2 }], text ? { text, x: cx, y: y0 - R - 8, anchor: 'middle' } : undefined];
  return { points, ...(label ? { label } : {}) };
}

/** A loop round one corner of a box: out of the first side near the corner, back into the second. */
function cornerLoop(b: Rect, corner: readonly ['N' | 'S', 'E' | 'W'], text?: string): Omit<FlowRoute, 'edge'> {
  const R = 30;
  const [v, h] = corner;
  const sx = h === 'E' ? 1 : -1, sy = v === 'S' ? 1 : -1;
  const edgeX = h === 'E' ? b.x + b.w : b.x, edgeY = v === 'S' ? b.y + b.h : b.y;
  // Out of the top or bottom near the corner, back into the side near it too: clear of the side's
  // middle, where the other lines meet the box.
  const out = { x: edgeX - sx * b.w * 0.12, y: edgeY };
  const back = { x: edgeX, y: b.y + b.h / 2 + sy * b.h * 0.34 };
  const points: Point[] = [out, { x: out.x, y: edgeY + sy * R }, { x: edgeX + sx * R, y: edgeY + sy * R }, { x: edgeX + sx * R, y: back.y }, { x: back.x + sx * 2, y: back.y }];
  const label = text ? { text, x: edgeX + sx * (R + 6), y: edgeY + sy * R + (sy > 0 ? 14 : -4), anchor: (sx > 0 ? 'start' : 'end') as Anchor } : undefined;
  return { points, ...(label ? { label } : {}) };
}

/**
 * The lines meeting one side of a box, put in the order their other ends lie along that side and
 * spread over its middle: routed one by one, a line from the left could land right of one leaving
 * to the right, and the two crossed at the box (the hotel's Assigned: "inspect failed" coming in
 * from Done, on the left, attached right of "start" leaving for In progress, on the right).
 * Each end moves along its side, and the first stretch of its line with it.
 */
function orderEnds(routes: FlowRoute[], edges: readonly FlowEdge[], boxes: ReadonlyMap<string, Rect>): void {
  type End = { r: FlowRoute; atStart: boolean; along: number; other: number };
  const groups = new Map<string, End[]>();
  const sideOf = (b: Rect, p: Point) => (Math.abs(p.y - b.y) < 1 ? 'N' : Math.abs(p.y - (b.y + b.h)) < 1 ? 'S' : Math.abs(p.x - b.x) < 1 ? 'W' : Math.abs(p.x - (b.x + b.w)) < 1 ? 'E' : null);
  for (const r of routes) {
    const e = edges[r.edge];
    if (!e || e.from === e.to || r.points.length < 2) continue;
    for (const atStart of [true, false]) {
      const id = atStart ? e.from : e.to;
      const b = boxes.get(id);
      const p = atStart ? r.points[0]! : r.points[r.points.length - 1]!;
      const side = b && sideOf(b, p);
      if (!b || !side) continue;
      // Where the line goes once it has left the box: its far end decides its place on the side.
      const far = atStart ? r.points[r.points.length - 1]! : r.points[0]!;
      const flat = side === 'N' || side === 'S';
      const key = `${id}:${side}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push({ r, atStart, along: flat ? p.x : p.y, other: flat ? far.x : far.y });
    }
  }
  for (const [key, ends] of groups) {
    if (ends.length < 2) continue;
    const [id, side] = key.split(':') as [string, string];
    const b = boxes.get(id)!;
    const flat = side === 'N' || side === 'S';
    // The middle half of the side, its ends included: two lines meet it a quarter in from each corner.
    const lo = flat ? b.x + b.w * 0.25 : b.y + b.h * 0.25, hi = flat ? b.x + b.w * 0.75 : b.y + b.h * 0.75;
    ends.sort((a, c) => a.other - c.other || a.along - c.along);
    ends.forEach((end, k) => {
      const v = lo + ((hi - lo) * k) / (ends.length - 1);
      const pts = end.r.points;
      const [i0, i1] = end.atStart ? [0, 1] : [pts.length - 1, pts.length - 2];
      // The end and the corner after it move together, so the first stretch stays straight (a
      // straight line moves whole: both its ends are that pair).
      if (flat) { pts[i0] = { ...pts[i0]!, x: v }; pts[i1] = { ...pts[i1]!, x: v }; }
      else { pts[i0] = { ...pts[i0]!, y: v }; pts[i1] = { ...pts[i1]!, y: v }; }
    });
  }
}
