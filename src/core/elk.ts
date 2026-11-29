/**
 * ELK, the Eclipse Layout Kernel, as a second layout engine.
 *
 * Doppelgeist's own engine places blocks well but routes lines afterwards, one at a time, round
 * whatever is already there. ELK's layered algorithm does placement, routing and label room as
 * one job: it spreads lines over the sides of a block, gives each line its own track, keeps a
 * gap for every label while it lays out, and treats a subsystem as a box with blocks inside
 * it. On Kiro's four test diagrams that took 44 crossings to 4.
 *
 * It is not always better — it draws everything a little smaller, and on one diagram it sent
 * two lines round the outside — which is why it is one candidate among several (auto.ts)
 * rather than a replacement. elkjs is EPL-2.0, used as a library and listed in the notices.
 */
import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkNode } from 'elkjs/lib/elk-api';
import type { Model } from './model.ts';
import { nodeHeight, nodeWidth, type Flow, type Layout } from './layout.ts';
import { frameTitleBox, labelSize, relationships, LABEL_LINE, type FrameShape, type Geometry, type GeometryOptions, type LineShape, type Pill } from './geometry.ts';
import { labelBox, labelTrouble, placeLabels } from './labels.ts';
import { elementOfPill, portWidth, PORT_CLEAR, PORT_H, roleOf, withoutPorts } from './ports.ts';
import { flatten, keepStems, toPath, type Point, type Rect } from './route.ts';
import { alignFacing, slideAlong, unjog } from './unjog.ts';

/** One way of running ELK. The cycle-breaking strategy decides which lines point backwards,
 *  and no one strategy is best on every diagram, so several are tried. */
export interface ElkSetting {
  dir: 'DOWN' | 'RIGHT';
  cycles: 'GREEDY' | 'DEPTH_FIRST' | 'MODEL_ORDER';
  /**
   * Lay the blocks out without reserving room for labels, and place the labels afterwards.
   * ELK keeps each label's full width free between blocks, and one long label ("co-payments,
   * rejected claims fix and resend") spread a six-block overview to 79%, 175 px between rows.
   * Compact, the blocks pack close and Doppelgeist's placer puts the labels in the gaps; Auto keeps
   * it only when that reads better, labels included.
   */
  compact?: boolean;
  /**
   * The context as ports of the subsystem's frame: ELK puts each pill on the frame's edge, on the
   * side its lines face, spaced so none overlaps another, and routes the lines to it. Seated on
   * the edge afterwards instead, pills landed on each other and on blocks; left beside the frame,
   * they hung far off its edge at the end of long lines.
   */
  edge?: boolean;
}

export const ELK_SETTINGS: ElkSetting[] = [
  ...(['DOWN', 'RIGHT'] as const).flatMap((dir) =>
    (['GREEDY', 'DEPTH_FIRST', 'MODEL_ORDER'] as const).map((cycles) => ({ dir, cycles }))),
  // One compact run each way: which lines point backwards matters less once it is packed.
  { dir: 'DOWN', cycles: 'GREEDY', compact: true },
  { dir: 'RIGHT', cycles: 'GREEDY', compact: true },
];

const CHAR_W = 6.1;
let engine: InstanceType<typeof ELK> | null = null;
const elk = () => (engine ??= new ELK());

/** A curve's control points as an SVG path: ELK's splines are cubic Béziers end to end. */
function curvePath(pts: Point[]): string {
  if (pts.length < 4 || (pts.length - 1) % 3 !== 0) return toPath(pts);
  let d = `M${pts[0]!.x},${pts[0]!.y}`;
  for (let i = 1; i + 2 < pts.length; i += 3) d += ` C${pts[i]!.x},${pts[i]!.y} ${pts[i + 1]!.x},${pts[i + 1]!.y} ${pts[i + 2]!.x},${pts[i + 2]!.y}`;
  return d;
}

/**
 * Lays a diagram out with ELK and returns the drawing, plus the positions of the subsystem's
 * own blocks (what Doppelgeist stores as its layout).
 */
export async function elkGeometry(m: Model, o: GeometryOptions, s: ElkSetting): Promise<{ geometry: Geometry; layout: Layout }> {
  const ports = o.ports;
  const inner = withoutPorts(m, ports);
  const H = nodeHeight(inner);
  const curved = o.style === 'free';
  const rels = relationships(m, ports, o.merge).filter((r) => r.from !== r.to);
  const pillKeys = [...new Set(rels.flatMap((r) => [r.from, r.to]).filter((k) => ports.has(elementOfPill(k))))];

  const nodeOf = (id: string, w: number, h: number, extra: Record<string, string> = {}): ElkNode =>
    ({ id, width: w, height: h, ...(Object.keys(extra).length ? { layoutOptions: extra } : {}) });
  // Context sits where the flow starts if it sends into the subsystem, where it ends if not.
  // Left to ELK, ports lined up below and their lines wound round the subsystem.
  const contextPills = pillKeys.map((key) => {
    const e = m.elements.find((x) => x.id === elementOfPill(key))!;
    const sendsIn = key.endsWith('@in') || (!key.includes('@') && roleOf(m, ports, key) === 'in');
    return { sendsIn, node: nodeOf(key, portWidth(e.name), PORT_H, { 'elk.layered.layering.layerConstraint': sendsIn ? 'FIRST' : 'LAST' }) };
  });
  const pillNodes = contextPills.map((p) => p.node);
  // The pills are then seated on the frame's edge (seatPills), half of each inside it: the frame
  // leaves that half, and clearance past it, on the sides they will sit on.
  const across = s.dir === 'RIGHT';
  const room = (first: boolean) => {
    const half = Math.max(0, ...contextPills.filter((p) => p.sendsIn === first).map((p) => (across ? p.node.width! : p.node.height!) / 2));
    return half ? half + PORT_CLEAR : 0;
  };
  const pad = across
    ? { top: 46, left: Math.max(26, room(true)), bottom: 26, right: Math.max(26, room(false)) }
    : { top: Math.max(46, room(true)), left: 26, bottom: Math.max(26, room(false)), right: 26 };
  const grouped = new Set(inner.groups.flatMap((g) => g.members));
  // Blocks of a column line up on the edge the flow comes in on, not centred on each other: blocks of
  // different widths, centred, left the drone's Control with a ragged column.
  const flush = { 'elk.alignment': s.dir === 'DOWN' ? 'TOP' : 'LEFT' };
  const titled = '[top=40,left=22,bottom=22,right=22]';
  // Spacing, at every level of the graph. ELK reads it from the node whose children it is
  // placing, not from the root: set on the root alone, it never reached the blocks of a
  // subsystem (all inside its context frame) or of a group, which were packed at ELK's defaults.
  // Compact reserves no room for labels, so its gaps have to hold them: tighter than this, a
  // label sat on the block below it or was cut short by a line.
  const spacing = {
    'elk.layered.spacing.nodeNodeBetweenLayers': s.compact ? '104' : '44',
    'elk.spacing.nodeNode': s.compact ? '64' : '36',
    'elk.spacing.edgeEdge': s.compact ? '44' : '14',
    'elk.spacing.edgeNode': s.compact ? '34' : '20',
    'elk.layered.spacing.edgeNodeBetweenLayers': s.compact ? '20' : '12',
    'elk.spacing.edgeLabel': '4',
  };
  const innerNodes: ElkNode[] = [
    ...inner.groups.filter((g) => g.members.length).map((g) => ({
      id: `group:${g.id}`, layoutOptions: { ...spacing, 'elk.padding': titled },
      children: inner.elements.filter((e) => g.members.includes(e.id)).map((e) => nodeOf(e.id, nodeWidth(e.name), H, flush)),
    })),
    ...inner.elements.filter((e) => !grouped.has(e.id)).map((e) => nodeOf(e.id, nodeWidth(e.name), H, flush)),
  ];
  // On the edge, half of each pill inside the frame: room for that half, past the title strip.
  const sideOf = (sendsIn: boolean) => (across ? (sendsIn ? 'WEST' : 'EAST') : (sendsIn ? 'NORTH' : 'SOUTH'));
  const edgePad = across
    ? { top: 46, left: 26 + PORT_H, bottom: 26, right: 26 + PORT_H }
    : { top: 46 + PORT_H / 2, left: 26, bottom: 26 + PORT_H / 2, right: 26 };
  const framePad = s.edge ? edgePad : pad;
  const contextNode: ElkNode = {
    id: '@context',
    layoutOptions: {
      ...spacing, 'elk.padding': `[top=${framePad.top},left=${framePad.left},bottom=${framePad.bottom},right=${framePad.right}]`,
      // Pinned to the side their lines face. Left free to choose, ELK chose the same sides.
      ...(s.edge ? { 'elk.portConstraints': 'FIXED_SIDE', 'elk.spacing.portPort': '18', 'elk.portAlignment.default': 'DISTRIBUTED' } : {}),
    },
    children: innerNodes,
    ...(s.edge ? {
      ports: contextPills.map((p) => ({
        id: p.node.id, width: p.node.width, height: p.node.height,
        layoutOptions: { 'elk.port.side': sideOf(p.sendsIn), 'elk.port.borderOffset': String(-((across ? p.node.width! : p.node.height!) / 2)) },
      })),
    } : {}),
  };
  const children = ports.size ? [contextNode, ...(s.edge ? [] : pillNodes)] : innerNodes;

  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': s.dir,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': curved ? 'SPLINES' : 'ORTHOGONAL',
      ...spacing,
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.thoroughness': '30',
      'elk.layered.cycleBreaking.strategy': s.cycles,
      'elk.edgeLabels.placement': 'CENTER',
      ...(curved ? { 'elk.layered.edgeRouting.splines.mode': 'CONSERVATIVE' } : {}),
    },
    children,
    edges: rels.map((r, i) => {
      const { text, lines } = labelSize(r.labels, r.port);
      return {
        id: `e${i}`, sources: [r.from], targets: [r.to],
        labels: r.labels.length && !s.compact ? [{ id: `e${i}l`, text, width: Math.ceil(text.length * CHAR_W) + 8, height: lines * LABEL_LINE + 2 }] : [],
      };
    }),
  };

  const out = await elk().layout(graph);

  // ELK reports each node relative to its parent and each edge relative to its container.
  const abs = new Map<string, Point>();
  const boxes = new Map<string, Rect>();
  const pills: Pill[] = [];
  const frames: FrameShape[] = [];
  const layout: Layout = {};
  const walk = (n: ElkNode, ox: number, oy: number) => {
    const x = ox + (n.x ?? 0), y = oy + (n.y ?? 0);
    abs.set(n.id, { x, y });
    if (n.id !== 'root') {
      const box = { x, y, w: n.width ?? 0, h: n.height ?? 0 };
      if (n.children?.length) {
        const g = n.id.startsWith('group:') ? m.groups.find((x) => `group:${x.id}` === n.id) : undefined;
        frames.push({ key: g ? g.id : '@context', title: g ? g.name : (o.title ?? ''), box, context: !g });
        // Pills ELK placed as ports of the frame: where they are drawn.
        for (const p of n.ports ?? []) {
          if (pillKeys.includes(p.id)) pills.push({ key: p.id, id: elementOfPill(p.id), box: { x: x + (p.x ?? 0), y: y + (p.y ?? 0), w: p.width ?? 0, h: p.height ?? 0 } });
        }
      } else if (pillKeys.includes(n.id)) {
        pills.push({ key: n.id, id: elementOfPill(n.id), box });
      } else {
        boxes.set(n.id, box);
        layout[n.id] = { x: Math.round(x), y: Math.round(y) };
      }
    }
    for (const c of n.children ?? []) walk(c, x, y);
  };
  walk(out, 0, 0);
  // Positions are rounded for storage, so the boxes are drawn from the stored positions: a
  // drawing must match the layout it claims to be for exactly, or it is thrown away (auto.ts).
  for (const [id, b] of boxes) boxes.set(id, { ...b, x: layout[id]!.x, y: layout[id]!.y });
  // The context frame goes first, so subsystems inside it are drawn on top of it.
  frames.sort((a, b) => Number(b.context) - Number(a.context));

  const lines: LineShape[] = (out.edges ?? []).map((e, i) => {
    const r = rels[i]!;
    const container = (e as { container?: string }).container;
    const off = (container && abs.get(container)) || { x: 0, y: 0 };
    const sec = e.sections?.[0];
    const raw = sec ? [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((p) => ({ x: p.x + off.x, y: p.y + off.y })) : [];
    // A line to a pill ELK placed as a port of the frame ends at the port's anchor, inside the
    // pill, where its arrowhead is drawn under it: it stops at the pill's border instead.
    const atBorder = (pts: Point[], end: boolean, key: string) => {
      const box = pills.find((p) => p.key === key)?.box;
      if (!box || pts.length < 2) return pts;
      const i = end ? pts.length - 1 : 0, a = pts[end ? i - 1 : 1]!, b = pts[i]!;
      const inside = (q: Point) => q.x > box.x && q.x < box.x + box.w && q.y > box.y && q.y < box.y + box.h;
      if (inside(a) || !inside(b) && !(b.x >= box.x && b.x <= box.x + box.w && b.y >= box.y && b.y <= box.y + box.h)) return pts;
      const c = Math.abs(a.x - b.x) < 0.5 ? { x: b.x, y: a.y < b.y ? box.y : box.y + box.h }
        : Math.abs(a.y - b.y) < 0.5 ? { x: a.x < b.x ? box.x : box.x + box.w, y: b.y } : b;
      const out = [...pts];
      out[i] = c;
      return out;
    };
    const clipped = s.edge ? atBorder(atBorder(raw, true, r.to), false, r.from) : raw;
    const points = curved ? clipped : keepStems(clipped);
    const lab = e.labels?.[0];
    return {
      key: r.key, links: r.links, from: r.from, to: r.to,
      d: curved ? curvePath(points) : toPath(points), points, curve: curved,
      both: r.both, proposed: r.proposed, port: r.port, labels: r.labels,
      ...(lab && r.labels.length ? { labelAt: { x: off.x + (lab.x ?? 0) + (lab.width ?? 0) / 2, y: off.y + (lab.y ?? 0) + 11, anchor: 'middle' as const } } : {}),
    };
  });
  // A line between two blocks ELK left a few pixels apart is drawn straight where it can be
  // (unjog.ts), before the labels are placed: a label ELK put on the old route is placed again.
  if (!curved) {
    const before = lines.map((l) => l.points);
    // Blocks a few pixels off level are lined up first: a line ends on a connection point, and only
    // level blocks have points level with each other, so only then can it stay straight (unjog.ts).
    alignFacing(lines, boxes, layout, [...pills.map((p) => p.box), ...frames.filter((f) => f.title).map(frameTitleBox)],
      frames.filter((f) => !f.context).map((f) => f.box));
    const all = new Map<string, Rect>([...boxes, ...pills.map((p) => [p.key, p.box] as const)]);
    unjog(lines, all);
    lines.forEach((l, i) => { if (l.points !== before[i]) { l.d = toPath(l.points); delete l.labelAt; } });
  }
  // Compaction (unjog.ts slideAlong, squeeze below): a column far back in a wide band slides on along
  // the flow, and the strips only straight runs cross are squeezed out. It is a trial: the labels are
  // placed both ways, and the compact drawing is kept only where they are no worse off. On the drone's
  // flight-app draft four labels had nowhere to go, the drawing lost to one with its context beside it,
  // and the pills came off the frame.
  const snapshot = () => ({ boxes: new Map(boxes), layout: { ...layout }, pills: pills.map((p) => p.box), frames: frames.map((f) => f.box),
    lines: lines.map((l) => ({ points: l.points, d: l.d, labelAt: l.labelAt })) });
  const restore = (w: ReturnType<typeof snapshot>) => {
    boxes.clear(); for (const [k, v] of w.boxes) boxes.set(k, v);
    for (const k of Object.keys(layout)) delete layout[k];
    Object.assign(layout, w.layout);
    pills.forEach((p, i) => { p.box = w.pills[i]!; });
    frames.forEach((f, i) => { f.box = w.frames[i]!; });
    w.lines.forEach((x, i) => { const l = lines[i]!; l.points = x.points; l.d = x.d; if (x.labelAt) l.labelAt = x.labelAt; else delete l.labelAt; });
  };
  let plain: ReturnType<typeof snapshot> | undefined;
  if (s.edge && !curved) {
    const ctx = frames.find((f) => f.context);
    const byLine = new Map(lines.map((l) => [l as object, l]));
    const labelLength = (j: object) => { const l = byLine.get(j); if (!l?.labels.length) return 0; const z = labelSize(l.labels, l.port); return labelBox(z.text, { x: 0, y: 0, anchor: 'middle' }, z.lines).w; };
    // Blocks with a loop on them: it is drawn later, and needs its room.
    const loops = new Set(relationships(m, ports, o.merge).filter((x) => x.from === x.to).map((x) => x.from));
    const along = s.dir === 'DOWN' ? 'y' : 'x';
    const worth = () => (ctx ? strips(ctx, frames, pills, boxes, lines, along, loops).reduce((n, c) => n + c.by, 0) : 0);
    const was = snapshot();
    let cut = 0;
    // Twice: a strip squeezed out can leave a column more room to slide on into.
    for (let pass = 0; pass < 2; pass++) {
      const slid = slideAlong(lines, boxes, layout, new Map(pills.map((p) => [p.key, p.box] as const)), along, labelLength, worth);
      const now = squeeze(frames, pills, boxes, layout, lines, 'x', loops) + squeeze(frames, pills, boxes, layout, lines, 'y', loops);
      cut += now;
      if (!slid.size && !now) break;
    }
    if (cut) { plain = was; for (const l of lines) delete l.labelAt; }
  }
  // A link from a block to itself is not given to ELK; it is drawn as a loop on the block.
  const unlooped = lines.length;
  const addLoops = () => {
    for (const r of relationships(m, ports, o.merge).filter((x) => x.from === x.to)) {
      const a = boxes.get(r.from);
      if (!a) continue;
      const d = `M${a.x + a.w - 20},${a.y} C${a.x + a.w + 30},${a.y - 40} ${a.x + a.w + 50},${a.y + 20} ${a.x + a.w},${a.y + a.h / 2}`;
      lines.push({ key: r.key, links: r.links, from: r.from, to: r.to, d, points: [{ x: a.x + a.w + 30, y: a.y - 24 }, { x: a.x + a.w + 50, y: a.y - 24 }],
        curve: false, both: false, proposed: r.proposed, port: false, labels: r.labels,
        ...(r.labels.length ? { labelAt: { x: a.x + a.w + 40, y: a.y - 30, anchor: 'middle' as const } } : {}) });
    }
  };
  // ELK places each label on its own line well, but not against every other line: a label on a
  // short in-row line ran into the block beside it, and long lines ran through labels. So
  // Doppelgeist's placer, which steers round blocks, labels and lines alike, places them too, and
  // whichever set gets in the way less is kept.
  const placeAll = (): number => {
    const labelled = lines.map((l, i) => ({ l, i })).filter(({ l }) => l.labels.length && l.from !== l.to);
    if (!labelled.length) return 0;
    const polylines = lines.map((l) => flatten(l.points, l.curve));
    const blocks = [...boxes.values(), ...pills.map((p) => p.box), ...frames.filter((f) => f.title).map(frameTitleBox)];
    const boxFor = (l: LineShape, at: NonNullable<LineShape['labelAt']>) => labelBox(labelSize(l.labels, l.port).text, at, labelSize(l.labels, l.port).lines);
    const elkWay = labelled.filter(({ l }) => l.labelAt).map(({ l, i }) => ({ box: boxFor(l, l.labelAt!), line: i }));
    const spots = placeLabels(labelled.map(({ l, i }) => ({ key: l.key, ...labelSize(l.labels, l.port), points: polylines[i]!, line: i })), blocks, polylines);
    const ourWay = labelled.filter(({ l }) => spots.has(l.key)).map(({ l, i }) => ({ box: boxFor(l, spots.get(l.key)!), line: i }));
    // Compact, ELK placed no labels, so Doppelgeist's placer has the only spots there are.
    const elkPlacedAll = elkWay.length === labelled.length;
    if (!elkPlacedAll || (ourWay.length === labelled.length && labelTrouble(ourWay, blocks, polylines) < labelTrouble(elkWay, blocks, polylines))) {
      for (const { l } of labelled) { const at = spots.get(l.key); if (at) l.labelAt = at; }
    }
    const kept = labelled.filter(({ l }) => l.labelAt).map(({ l, i }) => ({ box: boxFor(l, l.labelAt!), line: i }));
    return labelTrouble(kept, blocks, polylines) + labelled.length - kept.length;
  };
  addLoops();
  if (plain) {
    const trouble = placeAll();
    lines.length = unlooped;
    const compacted = snapshot();
    restore(plain);
    addLoops();
    if (trouble <= placeAll()) { lines.length = unlooped; restore(compacted); addLoops(); placeAll(); }
  } else placeAll();
  if (s.edge) closeUp(frames, pills, boxes, layout, lines, s.dir === 'DOWN' ? 'y' : 'x');
  if (s.edge) trimFrame(frames, pills, boxes, lines);
  const flow: Flow = s.dir === 'DOWN' ? 'TD' : 'LR';
  const words = `ELK, ${flow === 'TD' ? 'top-down' : 'left to right'}${s.compact ? ', compact' : ''}${s.edge ? ', context on the edge' : ''}`;
  return { geometry: { engine: 'elk', setting: words, flow, boxes, pills, frames, lines, buses: [], ...(s.edge ? { beside: true } : {}) }, layout };
}

/** Room kept between a trimmed frame and what it holds. */
const FRAME_PAD = 24;

/**
 * The subsystem's frame, brought in to what it holds. With the context as ports on its edge, ELK
 * sizes the frame itself and left bands of nothing inside it: the drone's Simulator had empty strips
 * down both sides and its blocks in a corner. Each side comes in to the blocks, lines, labels (those
 * shown only on selection too) and pills, with a margin, and never so far that the title no longer
 * fits. A side with pills on it stays where it is: they sit on it, and their lines end there.
 */
function trimFrame(frames: FrameShape[], pills: Pill[], boxes: ReadonlyMap<string, Rect>, lines: LineShape[]): void {
  const ctx = frames.find((f) => f.context);
  if (!ctx) return;
  const f = ctx.box;
  const near = (a: number, b: number) => Math.abs(a - b) < 3;
  const on = { left: false, right: false, top: false, bottom: false };
  for (const p of pills) {
    const cx = p.box.x + p.box.w / 2, cy = p.box.y + p.box.h / 2;
    if (near(cx, f.x)) on.left = true;
    if (near(cx, f.x + f.w)) on.right = true;
    if (near(cy, f.y)) on.top = true;
    if (near(cy, f.y + f.h)) on.bottom = true;
  }
  const held: Rect[] = [...boxes.values(), ...pills.map((p) => p.box), ...frames.filter((x) => !x.context).map((x) => x.box)];
  for (const l of lines) {
    for (const p of l.points) held.push({ x: p.x, y: p.y, w: 0, h: 0 });
    if (l.labelAt && l.labels.length) { const z = labelSize(l.labels, l.port); held.push(labelBox(z.text, l.labelAt, z.lines)); }
  }
  if (!held.length) return;
  const x0 = Math.min(...held.map((r) => r.x)) - FRAME_PAD, x1 = Math.max(...held.map((r) => r.x + r.w)) + FRAME_PAD;
  const title = frameTitleBox(ctx);
  // The title strip runs along the top: content may not start above it.
  const y0 = Math.min(...held.map((r) => r.y)) - FRAME_PAD - title.h, y1 = Math.max(...held.map((r) => r.y + r.h)) + FRAME_PAD;
  let left = f.x, right = f.x + f.w, top = f.y, bottom = f.y + f.h;
  if (!on.left && x0 > left) left = x0;
  if (!on.right && x1 < right) right = x1;
  if (!on.top && y0 > top) top = y0;
  if (!on.bottom && y1 < bottom) bottom = y1;
  if (right - left < title.w + FRAME_PAD) right = Math.min(f.x + f.w, left + title.w + FRAME_PAD);
  // The title goes in the top-left corner: brought in, it must not land under a pill on the top edge
  // (the Simulator's Flight app did). Then the left side comes in only as far as the title still clears it.
  const under = (l: number) => pills.filter((p) => p.box.x < l + title.w + 8 && p.box.x + p.box.w > l - 8 && p.box.y < top + title.h && p.box.y + p.box.h > top);
  if (under(left).length) left = Math.max(f.x, Math.min(left, Math.min(...under(left).map((p) => p.box.x)) - title.w - 8));
  if (under(left).length) left = f.x;
  ctx.box = { x: left, y: top, w: right - left, h: bottom - top };
}

/** Room kept between the pills on an edge and the first line or label past them. */
const PILL_GAP = 28;

/**
 * Takes out the band of nothing ELK leaves between the pills on an edge and what follows them.
 * With the context as ports, ELK kept 70 to 115 units clear past the pills down the left of the
 * drone's Flight application, before the first line or label, which no setting of its removed.
 * Everything past the pills on that side moves towards them, together, until the first line or label
 * is PILL_GAP from the widest pill: blocks, labels and lines alike, so each line keeps its shape and
 * only its stretch from the pill gets shorter. The same on the far side, and top and bottom in a
 * top-down drawing. `layout` follows the blocks.
 */
function closeUp(frames: FrameShape[], pills: Pill[], boxes: Map<string, Rect>, layout: Layout, lines: LineShape[], along: 'x' | 'y'): void {
  const ctx = frames.find((f) => f.context);
  if (!ctx) return;
  const len = (r: Rect) => (along === 'x' ? r.w : r.h);
  const near = (a: number, b: number) => Math.abs(a - b) < 3;
  const labelRects = () => lines.filter((l) => l.labelAt && l.labels.length).map((l) => { const z = labelSize(l.labels, l.port); return { l, r: labelBox(z.text, l.labelAt!, z.lines) }; });
  for (const start of [true, false]) {
    const f = ctx.box;
    const edge = start ? f[along] : f[along] + len(f);
    const mine = pills.filter((p) => near(p.box[along] + len(p.box) / 2, edge));
    if (!mine.length) continue;
    // Where the pills end, inwards, and the first thing past them.
    const lip = start ? Math.max(...mine.map((p) => p.box[along] + len(p.box))) : Math.min(...mine.map((p) => p.box[along]));
    const past = (v: number) => (start ? v > lip + 0.5 : v < lip - 0.5);
    const firsts: number[] = [];
    for (const b of boxes.values()) firsts.push(start ? b[along] : b[along] + len(b));
    for (const g of frames) if (!g.context) firsts.push(start ? g.box[along] : g.box[along] + len(g.box));
    for (const { r } of labelRects()) firsts.push(start ? r[along] : r[along] + len(r));
    for (const l of lines) for (const q of l.points) if (past(q[along])) firsts.push(q[along]);
    const inner = firsts.filter(past);
    if (!inner.length) continue;
    const first = start ? Math.min(...inner) : Math.max(...inner);
    const shift = start ? first - (lip + PILL_GAP) : (lip - PILL_GAP) - first;
    if (shift < 8) continue;
    // Moved towards these pills: on the start side everything past them goes back by `shift`, on
    // the far side these pills and the edge come in by it instead.
    const by = start ? -shift : shift;
    const moves = (v: number) => (start ? past(v) : !past(v));
    if (start) {
      for (const [id, b] of boxes) { boxes.set(id, { ...b, [along]: b[along] + by }); if (layout[id]) layout[id] = { ...layout[id]!, [along]: layout[id]![along] + by }; }
      for (const g of frames) if (!g.context) g.box = { ...g.box, [along]: g.box[along] + by };
      for (const p of pills) if (!mine.includes(p)) p.box = { ...p.box, [along]: p.box[along] + by };
    } else {
      for (const p of mine) p.box = { ...p.box, [along]: p.box[along] - shift };
    }
    for (const { l } of labelRects()) if (moves(l.labelAt![along])) l.labelAt = { ...l.labelAt!, [along]: l.labelAt![along] + (start ? by : -shift) };
    for (const l of lines) {
      const pts = l.points.map((q) => (moves(q[along]) ? { ...q, [along]: q[along] + (start ? by : -shift) } : q));
      if (pts.some((q, i) => q !== l.points[i])) { l.points = pts; l.d = l.curve ? curvePath(pts) : toPath(pts); }
    }
    ctx.box = start ? { ...f, [along === 'x' ? 'w' : 'h']: len(f) - shift } : { ...f, [along === 'x' ? 'w' : 'h']: len(f) - shift };
  }
}

/** The narrowest a strip of straight runs is squeezed to. */
const STRIP_KEEP = 40;
/** Room kept round a label on the run it will sit on. */
const LABEL_ROOM = 24;

/**
 * Squeezes out the strips of a subsystem that only straight runs of line cross, before the labels
 * are placed. A strip right across the frame (top to bottom for `along` x) holding no block, pill,
 * bend or slanted stretch can be narrowed without changing anything else: everything past it moves
 * back together, and only the runs across it get shorter, so no line meets anything it did not. ELK
 * keeps its columns as wide as their widest member and its own compaction fails on these drawings;
 * on the drone's Flight application this took the band Demo mission and Integration tests left when
 * they slid on along their row (unjog.ts, slideAlong). Each strip is kept STRIP_KEEP wide, and less
 * goes where a line would be left with no run long enough for its label: along a run for a label
 * above it, across one for a label beside it. Widest strips go first. `layout` follows the blocks.
 * Returns how much went.
 */
function squeeze(frames: FrameShape[], pills: Pill[], boxes: Map<string, Rect>, layout: Layout, lines: LineShape[], along: 'x' | 'y', loops: ReadonlySet<string>): number {
  const ctx = frames.find((f) => f.context);
  const cuts = ctx ? strips(ctx, frames, pills, boxes, lines, along, loops) : [];
  if (!ctx || !cuts.length) return 0;
  const f = ctx.box;
  const len = (r: Rect) => (along === 'x' ? r.w : r.h);
  const map = (v: number) => v - cuts.filter((c) => c.at <= v + 0.5).reduce((s, c) => s + c.by, 0);
  for (const [id, b] of boxes) {
    const to = map(b[along]), by = to - b[along];
    if (!by) continue;
    boxes.set(id, { ...b, [along]: to });
    if (layout[id]) layout[id] = { ...layout[id]!, [along]: layout[id]![along] + by };
  }
  for (const g of frames) if (!g.context) g.box = { ...g.box, [along]: map(g.box[along]) };
  for (const p of pills) p.box = { ...p.box, [along]: map(p.box[along]) };
  for (const l of lines) {
    const pts = l.points.map((q) => { const v = map(q[along]); return v === q[along] ? q : { ...q, [along]: v }; });
    if (pts.some((q, i) => q !== l.points[i])) { l.points = pts; l.d = l.curve ? curvePath(pts) : toPath(pts); }
  }
  const lo = map(f[along]), hi = map(f[along] + len(f));
  ctx.box = { ...f, [along]: lo, [along === 'x' ? 'w' : 'h']: hi - lo };
  return cuts.reduce((s, c) => s + c.by, 0);
}

/** The strips squeeze would take out, and how much of each: where each ends, and by how much. */
function strips(ctx: FrameShape, frames: FrameShape[], pills: Pill[], boxes: ReadonlyMap<string, Rect>, lines: LineShape[], along: 'x' | 'y', loops: ReadonlySet<string>): { at: number; by: number }[] {
  const across = along === 'x' ? 'y' : 'x';
  const len = (r: Rect) => (along === 'x' ? r.w : r.h);
  const taken: [number, number][] = [];
  const take = (lo: number, hi: number) => taken.push([Math.min(lo, hi), Math.max(lo, hi)]);
  const f = ctx.box;
  take(f[along], f[along]);
  take(f[along] + len(f), f[along] + len(f));
  const title = frameTitleBox(ctx);
  take(title[along], title[along] + len(title));
  for (const b of boxes.values()) take(b[along], b[along] + len(b));
  for (const g of frames) if (!g.context) take(g.box[along], g.box[along] + len(g.box));
  for (const p of pills) take(p.box[along], p.box[along] + len(p.box));
  for (const l of lines) {
    if (l.curve) { take(Math.min(...l.points.map((q) => q[along])), Math.max(...l.points.map((q) => q[along]))); continue; }
    for (const q of l.points) take(q[along], q[along]);
    l.points.slice(1).forEach((q, i) => { const p = l.points[i]!; if (Math.abs(p[across] - q[across]) > 0.5 && Math.abs(p[along] - q[along]) > 0.5) take(p[along], q[along]); });
  }
  // A line to itself is a loop on the right of its block, above it.
  for (const id of loops) { const a = boxes.get(id); if (a) along === 'x' ? take(a.x, a.x + a.w + 50) : take(a.y - 40, a.y + a.h); }
  taken.sort((a, b) => a[0] - b[0]);
  const gaps: { lo: number; hi: number }[] = [];
  let reach = taken[0]![1];
  for (const [lo, hi] of taken.slice(1)) {
    if (lo - reach - STRIP_KEEP >= 8) gaps.push({ lo: reach, hi: lo });
    reach = Math.max(reach, hi);
  }
  if (!gaps.length) return [];
  // Every labelled line's level runs, and what each needs to carry its label above it. Room beside an
  // upright run is not counted on: next to Flight controller on the drone's flight-app draft, a two-way
  // label put beside one hung over the five lines running up alongside it. A line with no level run
  // long enough for its label to start with is left to the placer.
  const runs = lines.filter((l) => l.labels.length && !l.curve).map((l) => {
    const z = labelSize(l.labels, l.port), w = labelBox(z.text, { x: 0, y: 0, anchor: 'middle' }, z.lines).w;
    return l.points.slice(1).map((q, i) => ({ p: l.points[i]!, q })).filter(({ p, q }) => Math.abs(p.y - q.y) < 0.5)
      .map(({ p, q }) => ({ on: 'x' as const, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x), len: Math.abs(q.x - p.x), need: w + LABEL_ROOM }));
  }).filter((rs) => rs.some((r) => r.len >= r.need));
  const cuts: { at: number; by: number }[] = [];
  for (const g of [...gaps].sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo))) {
    const crosses = (r: { on: string; lo: number; hi: number }) => r.on === along && r.lo <= g.lo + 0.5 && r.hi >= g.hi - 0.5;
    let by = g.hi - g.lo - STRIP_KEEP;
    for (const rs of runs) {
      const can = Math.max(...rs.map((r) => (crosses(r) ? r.len - r.need : r.len >= r.need ? Infinity : -Infinity)));
      by = Math.min(by, can);
    }
    by = Math.floor(by);
    if (by < 8) continue;
    for (const rs of runs) for (const r of rs) if (crosses(r)) r.len -= by;
    cuts.push({ at: g.hi, by });
  }
  return cuts;
}
