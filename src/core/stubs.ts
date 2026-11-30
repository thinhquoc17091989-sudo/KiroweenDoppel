/**
 * Fewer lines on a dense diagram: the lines that tangle it are drawn as stubs.
 *
 * Above a little over one link per block, every engine starts sending lines across others or
 * round the outside. Instead of drawing those, a stub is drawn at each end: a short line out of
 * the source, labelled where it goes ("→ Payment processor · charge card"), and a short arrow
 * into the target. The diagram is then laid out again without them, so it tightens round the
 * lines that are left. Measured on Kiro's diagrams this left no line crossing another and none
 * round the outside, and drew payments at 128% where it had been 99%.
 *
 * The connection is still there to be read: the label names the other end, hovering a stub
 * picks that block out, and selecting either block draws its stubbed lines in full.
 */
import type { Model } from './model.ts';
import { elementOfPill } from './ports.ts';
import { labelSize, type Geometry, type LineShape } from './geometry.ts';
import { labelBox } from './labels.ts';
import type { Point, Rect } from './route.ts';

/** Radius of a connector circle. */
export const CONNECTOR_R = 10;

/** A, B, … Z, then AA, AB, …: the names connectors are paired by. */
export function connectorName(n: number): string {
  let out = '';
  let k = n;
  do { out = String.fromCharCode(65 + (k % 26)) + out; k = Math.floor(k / 26) - 1; } while (k >= 0);
  return out;
}

/** Links per block above which a diagram counts as dense. */
export const DENSE = 1.25;
/** At most this share of the lines become stubs: past it the diagram stops saying anything. */
export const MAX_STUB_SHARE = 1 / 3;

/**
 * Dense by the lines drawn, not the links: every link between the same two blocks is one line. The
 * parcel locker's v2 added three links between blocks already joined, went from 8 links to 11 on six
 * blocks, and turned three of its lines into connectors though it drew the same five lines as v1.
 */
export const isDense = (m: Model): boolean =>
  new Set(m.links.filter((l) => l.from !== l.to).map((l) => [l.from, l.to].sort().join('>'))).size / Math.max(1, m.elements.length) > DENSE;

const lengthOf = (pts: Point[]) => pts.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - pts[i]!.x, q.y - pts[i]!.y), 0);

function crossings(a: Point[], b: Point[]): number {
  const side = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  let n = 0;
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      const p = a[i - 1]!, q = a[i]!, c = b[j - 1]!, e = b[j]!;
      const d1 = side(p, q, c), d2 = side(p, q, e), d3 = side(c, e, p), d4 = side(c, e, q);
      if (((d1 > 0.5 && d2 < -0.5) || (d1 < -0.5 && d2 > 0.5)) && ((d3 > 0.5 && d4 < -0.5) || (d3 < -0.5 && d4 > 0.5))) n++;
    }
  }
  return n;
}

/**
 * The links to draw as stubs, chosen on the full drawing: repeatedly the worst remaining line
 * — the one crossing most others, then any going round the outside, then any far longer than
 * the rest — until none is bad or a third are stubs. `flat` turns a line's points into a
 * polyline (a curve's control points are not its path).
 *
 * 'travel' considers only lines that go round the outside or far: the dense-diagram rule.
 * 'crossing' considers any line that crosses another, on any diagram: Auto tries it as one more
 * drawing, and keeps it only when the letters cost less than the crossings they remove.
 */
export function chooseStubs(g: Geometry, flat: (l: LineShape) => Point[], mode: 'travel' | 'crossing' = 'travel'): Set<number> {
  const lines = g.lines.filter((l) => l.from !== l.to && !l.stub && l.points.length >= 2).map((l) => ({ l, pts: flat(l) }));
  if (!lines.length) return new Set();
  const lengths = lines.map((x) => lengthOf(x.pts)).sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)] || 1;
  const shapes: Rect[] = [...g.boxes.values(), ...g.pills.map((p) => p.box), ...g.frames.map((f) => f.box)];
  const x0 = Math.min(...shapes.map((b) => b.x)), y0 = Math.min(...shapes.map((b) => b.y));
  const x1 = Math.max(...shapes.map((b) => b.x + b.w)), y1 = Math.max(...shapes.map((b) => b.y + b.h));
  const outside = (pts: Point[]) => pts.some((p) => p.x < x0 - 4 || p.y < y0 - 4 || p.x > x1 + 4 || p.y > y1 + 4);

  const stubbed = new Set<(typeof lines)[number]>();
  const limit = Math.ceil(lines.length * MAX_STUB_SHARE);
  while (stubbed.size < limit) {
    let worst: (typeof lines)[number] | null = null;
    let bad = 0;
    for (const x of lines) {
      if (stubbed.has(x)) continue;
      // A line to the level above is never a connector: it already has its place, the pill on
      // the subsystem's boundary, and a letter would hide that it leaves the subsystem.
      if (x.l.port) continue;
      // Inside, only a line that travels is worth replacing: one that goes round the outside,
      // or one far longer than the rest. A short line between two blocks that sit side by side
      // is easier to follow than any connector, even if it crosses something.
      // In 'crossing' mode a line that crosses others qualifies however long it is: past a
      // couple of crossings, a pair of letters is easier to follow than a line through a knot.
      const travels = outside(x.pts) || lengthOf(x.pts) > 2.5 * median;
      if (mode === 'travel' && !travels) continue;
      const crossed = lines.filter((o) => o !== x && !stubbed.has(o)).reduce((s, o) => s + crossings(x.pts, o.pts), 0);
      if (mode === 'crossing' && crossed === 0) continue;
      const b = crossed * 2 + (outside(x.pts) ? 3 : 0) + (lengthOf(x.pts) > 2.5 * median ? 1 : 0);
      if (b > bad) { bad = b; worst = x; }
    }
    if (!worst) break;
    stubbed.add(worst);
  }
  return new Set([...stubbed].flatMap((x) => x.l.links));
}

/** Gap up to which two blocks side by side count as neighbours. */
export const NEIGHBOURS = 140;

/**
 * The stubs whose two blocks ended up neighbours: side by side or one above the other, at most
 * NEIGHBOURS apart, with nothing between them. Chosen on the full drawing, a stub's blocks can land
 * next to each other once it is laid out without it (the haunted ride's payment provider, right
 * beside the backend, joined to it by two pairs of letters): a short line there reads better than
 * any connector. `g` is the drawing without the stubs; a link to the level above stays as it is.
 *
 * With `fit`, for blocks that stay where they are (arranged by hand), only where the line's words
 * fit between them: thirty pixels apart, the payment link's label was crushed into the gap. An
 * engine laying the drawing out again makes room for them itself.
 */
export function neighbourStubs(m: Model, g: Geometry, drop: ReadonlySet<number>, { fit = false } = {}): Set<number> {
  const out = new Set<number>();
  const hits = (r: Rect, s: Rect) => r.x < s.x + s.w && s.x < r.x + r.w && r.y < s.y + s.h && s.y < r.y + r.h;
  /** Roughly what the label of the line between two blocks takes: every link between them, wrapped. */
  const wordsOf = (p: string, q: string) => {
    const { text, lines } = labelSize(m.links.filter((x) => (x.from === p && x.to === q) || (x.from === q && x.to === p)).map((x) => x.label ?? '').filter(Boolean));
    return { w: text ? text.length * 6.2 + 12 : 0, h: text ? lines * 13 + 8 : 0 };
  };
  for (const i of drop) {
    const l = m.links[i];
    const a = l && g.boxes.get(l.from), b = l && g.boxes.get(l.to);
    if (!l || !a || !b || l.from === l.to) continue;
    const across = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    const down = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    let lane: Rect | null = null;
    if (across >= 16) {
      const x = Math.min(a.x + a.w, b.x + b.w), gap = Math.max(a.x, b.x) - x;
      if (gap >= 0 && gap <= NEIGHBOURS) lane = { x, y: Math.max(a.y, b.y), w: gap, h: across };
    } else if (down >= 16) {
      const y = Math.min(a.y + a.h, b.y + b.h), gap = Math.max(a.y, b.y) - y;
      if (gap >= 0 && gap <= NEIGHBOURS) lane = { x: Math.max(a.x, b.x), y, w: down, h: gap };
    }
    if (lane && fit) {
      const words = wordsOf(l.from, l.to);
      if (across >= 16 ? lane.w < words.w : lane.h < words.h) lane = null;
    }
    if (lane && [...g.boxes].every(([id, r]) => id === l.from || id === l.to || !hits(r, lane))) out.add(i);
  }
  return out;
}

/** The model without some links, and where each remaining link came from. */
export function withoutLinks(m: Model, drop: ReadonlySet<number>): { model: Model; back: number[] } {
  const back: number[] = [];
  const links = m.links.filter((_, i) => { if (drop.has(i)) return false; back.push(i); return true; });
  return { model: { ...m, links }, back };
}

/**
 * Adds the stubs to a drawing of the thinned model, and puts every line's link indices back
 * into the original model's numbering, so the drawing is a drawing of the whole diagram.
 */
export function addStubs(m: Model, g: Geometry, back: number[], drop: ReadonlySet<number>): Geometry {
  const lines: LineShape[] = g.lines.map((l) => ({ ...l, links: l.links.map((i) => back[i]!) }));
  const boxOf = (id: string): Rect | undefined => g.boxes.get(id) ?? g.pills.find((p) => p.id === id)?.box;
  const nameOf = (id: string) => m.elements.find((e) => e.id === id)?.name ?? id;
  const face = (box: Rect, toward: Point) => {
    const dx = toward.x - (box.x + box.w / 2), dy = toward.y - (box.y + box.h / 2);
    return Math.abs(dx) * box.h > Math.abs(dy) * box.w
      ? { p: { x: dx > 0 ? box.x + box.w : box.x, y: box.y + box.h / 2 }, v: { x: Math.sign(dx), y: 0 } }
      : { p: { x: box.x + box.w / 2, y: dy > 0 ? box.y + box.h : box.y }, v: { x: 0, y: Math.sign(dy) || 1 } };
  };
  const centre = (b: Rect) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  // Subsystem titles count as obstacles too: a circle on "CALENDAR AND REMINDERS" hid both.
  const titles = g.frames.map((f) => ({ x: f.box.x, y: f.box.y, w: Math.max(80, f.title.length * 7.5 + 28), h: 28 }));
  const others = [...g.boxes.values(), ...g.pills.map((p) => p.box), ...titles];
  /** Free distance from a side of a block, straight out, before the next block in the way. */
  const room = (box: Rect, side: { p: Point; v: Point }) => {
    let free = 400;
    for (const o of others) {
      if (o === box) continue;
      if (side.v.x) {
        if (o.y > side.p.y + 10 || o.y + o.h < side.p.y - 10) continue;
        const d = side.v.x > 0 ? o.x - side.p.x : side.p.x - (o.x + o.w);
        if (d >= 0) free = Math.min(free, d);
      } else {
        if (o.x > side.p.x + 60 || o.x + o.w < side.p.x - 60) continue;
        const d = side.v.y > 0 ? o.y - side.p.y : side.p.y - (o.y + o.h);
        if (d >= 0) free = Math.min(free, d);
      }
    }
    return free;
  };
  const sides = (box: Rect) => [
    { p: { x: box.x + box.w, y: box.y + box.h / 2 }, v: { x: 1, y: 0 } },
    { p: { x: box.x, y: box.y + box.h / 2 }, v: { x: -1, y: 0 } },
    { p: { x: box.x + box.w / 2, y: box.y + box.h }, v: { x: 0, y: 1 } },
    { p: { x: box.x + box.w / 2, y: box.y }, v: { x: 0, y: -1 } },
  ];
  /**
   * Which side a labelled stub leaves by: the one facing its target, if the stub and its label
   * fit before the next block; otherwise the side with the most room. Squeezed into a narrow
   * gap between two blocks, the label had nowhere to go but over one of them.
   */
  // Where a circle would sit on a line already drawn, it is moved to another side: a lettered
  // circle on top of a line reads as part of that line.
  const segs = lines.flatMap((l) => l.points.slice(1).map((q, k) => [l.points[k]!, q] as const));
  // The lines' own labels too: packed tight, two circles landed on "phone booking, check-in,
  // co-payment entry" and hid it.
  const labelled = lines.filter((l) => l.labelAt && l.labels.length && !l.stub)
    .map((l) => labelBox(labelSize(l.labels, l.port).text, l.labelAt!, labelSize(l.labels, l.port).lines));
  const onTitle = (c: Point) => [...titles, ...labelled].some((t) => c.x > t.x - CONNECTOR_R && c.x < t.x + t.w + CONNECTOR_R && c.y > t.y - CONNECTOR_R && c.y < t.y + t.h + CONNECTOR_R);
  const nearLine = (c: Point) => onTitle(c) || segs.some(([p, q]) => {
    const dx = q.x - p.x, dy = q.y - p.y, len = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((c.x - p.x) * dx + (c.y - p.y) * dy) / len));
    return Math.hypot(p.x + dx * t - c.x, p.y + dy * t - c.y) < CONNECTOR_R + 4;
  });
  const NEED = 18 + 2 * CONNECTOR_R + 6;
  const circleAt = (sd: { p: Point; v: Point }) => ({ x: sd.p.x + sd.v.x * (18 + CONNECTOR_R), y: sd.p.y + sd.v.y * (18 + CONNECTOR_R) });
  const leaveBy = (box: Rect, toward: Point, _label: string) => {
    const facing = face(box, toward);
    if (room(box, facing) >= NEED && !nearLine(circleAt(facing))) return facing;
    return sides(box).map((sd) => ({ sd, score: Math.min(room(box, sd), 200) - NEED - (nearLine(circleAt(sd)) ? 150 : 0) }))
      .sort((a, b) => b.score - a.score)[0]!.sd;
  };

  // Each stubbed link becomes a pair of lettered connectors, the way a flowchart continues on
  // another page: an arrow from the block into circle "A" where it leaves, and circle "A" with
  // an arrow into the block where it arrives. A letter is short enough to never crowd the
  // diagram, and two circles with the same letter are plainly one connection. The names and
  // what the link does are in the tooltip, and hovering a circle lights up its partner.
  const STUB = 18;
  const stubs: LineShape[] = [];
  const drawn = (id: string): Rect | undefined => g.boxes.get(id);
  const order = [...drop].sort((x, y) => x - y);
  // One letter per connection, except where the far end is not on this diagram (context with
  // no pill left): every link to that block shares its letter, which then stands for the block.
  const letters = new Map<string, string>();
  const letterFor = (key: string) => {
    if (!letters.has(key)) letters.set(key, connectorName(letters.size));
    return letters.get(key)!;
  };
  // Links the same way between the same two blocks are one connector, as they are one line: the
  // parcel locker's backend sent the resident's code and, later, a reminder to the SMS provider, and
  // drew two pairs of letters for what was drawn as one line before.
  const sameWay = new Map<string, LineShape[]>();
  order.forEach((i) => {
    const l = m.links[i]!;
    const a = drawn(l.from), b = drawn(l.to);
    const port = !a || !b;
    const said = `${nameOf(l.from)} → ${nameOf(l.to)}${l.label ? ` — ${l.label}` : ''}`;
    const way = `${l.from}>${l.to}`;
    const twin = a && b ? sameWay.get(way) : undefined;
    if (twin) {
      for (const s of twin) { s.links = [...s.links, i]; s.tip = `${s.tip}\n${said}`; }
      return;
    }
    const letter = letterFor(!a ? `ctx:${l.from}` : !b ? `ctx:${l.to}` : `link:${i}`);
    const tip = `${letter}: ${said}`;
    const base = { links: [i], curve: false, both: false, proposed: l.proposed, port, tip, labels: [letter] };
    if (a) {
      const f = leaveBy(a, b ? centre(b) : { x: centre(a).x, y: a.y + a.h + 200 }, letter);
      stubs.push({ ...base, key: `stub:${i}:out`, from: l.from, to: l.to, d: '', points: [f.p, { x: f.p.x + f.v.x * STUB, y: f.p.y + f.v.y * STUB }], stub: 'out', other: l.to });
    }
    if (b) {
      const f = leaveBy(b, a ? centre(a) : { x: centre(b).x, y: b.y - 200 }, letter);
      stubs.push({ ...base, key: `stub:${i}:in`, from: l.from, to: l.to, d: '', points: [{ x: f.p.x + f.v.x * STUB, y: f.p.y + f.v.y * STUB }, f.p], stub: 'in', other: l.from });
    }
    if (a && b) sameWay.set(way, stubs.filter((s) => s.key === `stub:${i}:out` || s.key === `stub:${i}:in`));
  });
  /** The block-side end and the outer end of a stub, and which way it points out. */
  const ends = (s: LineShape) => {
    const [inner, outer] = s.stub === 'out' ? [s.points[0]!, s.points[1]!] : [s.points[1]!, s.points[0]!];
    return { inner, outer, v: { x: Math.sign(outer.x - inner.x), y: Math.sign(outer.y - inner.y) } };
  };
  // Connectors on one side of one block sit side by side, a circle and a gap apart.
  const bySide = new Map<string, LineShape[]>();
  for (const s of stubs) {
    const { inner } = ends(s);
    const k = `${Math.round(inner.x)}|${Math.round(inner.y)}`;
    bySide.set(k, [...(bySide.get(k) ?? []), s]);
  }
  // Each takes the nearest place along its side that is clear: of the lines that already meet
  // that side (their arrowheads), and of the connectors placed before it. Spread evenly about
  // the middle instead, "A" and "B" sat exactly where "report" and "due, card, cash" left the
  // Console app, and read as part of those lines.
  const STEP = 2 * CONNECTOR_R + 8;
  const placed: Point[] = [];
  const clear = (p0: Point, v: Point) => {
    const p1 = { x: p0.x + v.x * STUB, y: p0.y + v.y * STUB };
    const c = { x: p1.x + v.x * CONNECTOR_R, y: p1.y + v.y * CONNECTOR_R };
    const mid = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    return !nearLine(c) && !nearLine(mid) && !placed.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < STEP);
  };
  for (const group of bySide.values()) {
    const box = [...g.boxes.values(), ...g.pills.map((p) => p.box)].find((b) => {
      const { inner } = ends(group[0]!);
      return inner.x >= b.x - 1 && inner.x <= b.x + b.w + 1 && inner.y >= b.y - 1 && inner.y <= b.y + b.h + 1;
    });
    group.forEach((s, j) => {
      const first = ends(s);
      // Its own side first; when every place there is taken by lines (a short side with two
      // arrows already on it), the block's other sides, the roomiest first.
      const options = [{ p: first.inner, v: first.v }, ...(box ? sides(box)
        .filter((sd) => sd.v.x !== first.v.x || sd.v.y !== first.v.y)
        .filter((sd) => room(box, sd) >= NEED)
        .sort((a, b) => room(box, b) - room(box, a)) : [])];
      let chosen: { p0: Point; v: Point } | null = null;
      for (const o of options) {
        const along = (shift: number) => (o.v.x !== 0 ? { x: o.p.x, y: o.p.y + shift } : { x: o.p.x + shift, y: o.p.y });
        // How far along the side a connector may sit, keeping clear of the block's corners.
        const half = box ? (o.v.x !== 0 ? box.h : box.w) / 2 - CONNECTOR_R - 4 : STEP * group.length;
        const tries = [0];
        for (let k = 1; k * STEP / 2 <= half; k++) tries.push((k * STEP) / 2, (-k * STEP) / 2);
        const shift = tries.find((t) => clear(along(t), o.v));
        if (shift !== undefined) { chosen = { p0: along(shift), v: o.v }; break; }
      }
      if (!chosen) {
        const shift = (j - (group.length - 1) / 2) * STEP;
        chosen = { p0: first.v.x !== 0 ? { x: first.inner.x, y: first.inner.y + shift } : { x: first.inner.x + shift, y: first.inner.y }, v: first.v };
      }
      const { p0, v } = chosen;
      const p1 = { x: p0.x + v.x * STUB, y: p0.y + v.y * STUB };
      placed.push({ x: p1.x + v.x * CONNECTOR_R, y: p1.y + v.y * CONNECTOR_R });
      s.points = s.stub === 'out' ? [p0, p1] : [p1, p0];
    });
  }
  for (const s of stubs) {
    const { inner, outer, v } = ends(s);
    // The circle sits just beyond the stub; the label is its letter, centred in it.
    const c = { x: outer.x + v.x * CONNECTOR_R, y: outer.y + v.y * CONNECTOR_R };
    s.connector = { x: c.x, y: c.y, r: CONNECTOR_R };
    s.d = s.stub === 'out' ? `M${inner.x},${inner.y} L${outer.x},${outer.y}` : `M${outer.x},${outer.y} L${inner.x},${inner.y}`;
    s.labelAt = { x: c.x, y: c.y + 4, anchor: 'middle' };
  }

  const count = drop.size;
  return { ...g, frames: roomForConnectors(g, stubs, m.groups), lines: [...lines, ...stubs], setting: `${g.setting}, ${count} as stub${count === 1 ? '' : 's'}` };
}

/** Room kept between a connector's circle and the edge of the subsystem's frame. */
const CONNECTOR_CLEAR = 14;

/** Height of the title strip along a frame's top edge (render.ts). */
const TITLE_H = 28;

/** A frame's box grown to hold some connector circles, leaving fixed the sides in `keep`. */
function grown(f: Geometry['frames'][number], circles: { x: number; y: number; r: number }[], keep: Partial<Record<'left' | 'right' | 'top' | 'bottom', boolean>> = {}): Rect {
  const b = f.box;
  const titleW = Math.max(80, f.title.length * 7.5 + 28);
  let left = b.x, right = b.x + b.w, top = b.y, bottom = b.y + b.h;
  for (const c of circles) {
    const reach = c.r + CONNECTOR_CLEAR;
    if (!keep.left) left = Math.min(left, c.x - reach);
    if (!keep.right) right = Math.max(right, c.x + reach);
    // The title strip along the top edge: a circle under it needs the edge above the strip.
    if (!keep.top) top = Math.min(top, c.y - reach - (c.x - c.r < b.x + titleW ? TITLE_H : 0));
    if (!keep.bottom) bottom = Math.max(bottom, c.y + reach);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

const sameBox = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * The frames, grown to hold their connectors. They are placed after the frames were sized,
 * so a circle beyond a block near the edge sat on the frame's line (the drone's Control: A and B
 * under Altitude controller, on the bottom edge; midnight-manor's Ride sensing: A left of Message
 * queue, half in and half out). A subsystem's frame takes the connectors of its own blocks; the
 * frame round the whole diagram takes any near its edge, except on a side with pills: they sit
 * on it, and their lines end there.
 */
export function roomForConnectors(g: Geometry, stubs: LineShape[], groups: readonly { id: string; members: string[] }[] = []): Geometry['frames'] {
  const owner = (s: LineShape) => (s.stub === 'out' ? s.from : s.to);
  const members = new Map(groups.map((gr) => [gr.id, new Set(gr.members)]));
  return g.frames.map((f) => {
    if (!f.context) {
      const own = members.get(f.key);
      if (!own) return f;
      const box = grown(f, stubs.filter((s) => s.connector && own.has(owner(s))).map((s) => s.connector!));
      return sameBox(box, f.box) ? f : { ...f, box };
    }
    const b = f.box;
    const near = (a: number, z: number) => Math.abs(a - z) < 3;
    const keep = {
      left: g.pills.some((p) => near(p.box.x + p.box.w / 2, b.x)),
      right: g.pills.some((p) => near(p.box.x + p.box.w / 2, b.x + b.w)),
      top: g.pills.some((p) => near(p.box.y + p.box.h / 2, b.y)),
      bottom: g.pills.some((p) => near(p.box.y + p.box.h / 2, b.y + b.h)),
    };
    // Only connectors near this frame: a circle well outside it belongs to no edge here.
    const circles = stubs.flatMap((s) => (s.connector ? [s.connector] : [])).filter((c) =>
      c.x >= b.x - 2 * c.r - CONNECTOR_CLEAR && c.x <= b.x + b.w + 2 * c.r + CONNECTOR_CLEAR
      && c.y >= b.y - 2 * c.r - CONNECTOR_CLEAR - TITLE_H && c.y <= b.y + b.h + 2 * c.r + CONNECTOR_CLEAR);
    const box = grown(f, circles, keep);
    return sameBox(box, b) ? f : { ...f, box };
  });
}

/** The links a drawing shows as connectors. */
export const stubbedLinks = (g: Geometry): Set<number> => new Set(g.lines.filter((l) => l.stub).flatMap((l) => l.links));

/**
 * The links of `m` that `g` drew as connectors, found by their ends rather than their place in
 * the list: still the right ones after a link is added or taken away (Ghost mode, drawing by hand).
 */
export function stubbedIn(m: Model, g: Geometry): Set<number> {
  const ends = new Set(g.lines.filter((l) => l.stub).map((l) => `${l.from}>${l.to}`));
  const out = new Set<number>();
  m.links.forEach((l, i) => { if (ends.has(`${l.from}>${l.to}`)) out.add(i); });
  return out;
}

/** The element at the far end of a stub, as an element id even when it is drawn as a pill. */
export const stubOther = (s: LineShape): string | undefined => (s.other ? elementOfPill(s.other) : undefined);

/**
 * Which lines an arrangement drew as lettered connectors, saved with its positions.
 *
 * Positions alone did not bring them back: on opening, the connectors were found again by
 * matching the saved positions to what the engines draw now, and once an engine changed (its
 * spacing, say) nothing matched and every connector came back as a long crossing line. So the
 * choice is kept beside the positions, one `@stub:<from>><to>` entry per connector, and a
 * reopened arrangement draws exactly those.
 */
export const STUB_PREFIX = '@stub:';
const linkKey = (l: { from: string; to: string }) => `${STUB_PREFIX}${l.from}>${l.to}`;

/** The entries to save for the connectors of a drawing. */
export function stubEntries(m: Model, g: Geometry | null | undefined): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  if (!g) return out;
  for (const i of stubbedLinks(g)) { const l = m.links[i]; if (l) out[linkKey(l)] = { x: 0, y: 0 }; }
  return out;
}

/** A saved layout split into its positions and the connectors it was saved with (undefined: none were). */
/**
 * Saved with an arrangement an engine made (Arrange), not one moved by hand: when Kiro's next update
 * adds blocks it is made again, as it would have been. Kept as it was, the Séance Room's new hint
 * blocks were put beside it with every line in full, and it took an Arrange to read it again.
 */
export const ENGINE_MARK = '@arranged-by-engine';

export function splitStubs<T extends Record<string, unknown>>(saved: T): { layout: T; stubs: string[] | undefined; byEngine: boolean } {
  const layout = {} as Record<string, unknown>;
  const stubs: string[] = [];
  let byEngine = false;
  for (const [k, v] of Object.entries(saved)) {
    if (k === ENGINE_MARK) byEngine = true;
    else if (k.startsWith(STUB_PREFIX)) stubs.push(k); else layout[k] = v;
  }
  return { layout: layout as T, stubs: stubs.length ? stubs : undefined, byEngine };
}

/** The links of `m` those saved entries name, as the set doppelThinned keeps as connectors. */
export function stubsIn(m: Model, keys: readonly string[] | undefined): Set<number> | undefined {
  if (!keys) return undefined;
  const want = new Set(keys);
  return new Set(m.links.flatMap((l, i) => (want.has(linkKey(l)) ? [i] : [])));
}
