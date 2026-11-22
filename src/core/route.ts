/**
 * Where a link's line actually goes.
 *
 * Two styles, because they are good at different things:
 *  - **free**  — a smooth curve straight from one box to the other. Reads well when the
 *                diagram is sparse, and makes it obvious at a glance which pairs are linked.
 *  - **elbow** — horizontal and vertical segments only, meeting at right angles. Harder to
 *                follow one line in isolation, but far easier to read when many links run
 *                through the same space, which is exactly when free curves turn to spaghetti.
 *
 * Both avoid drawing a line straight through a box that is not either endpoint. A line
 * crossing a component is actively misleading: it reads as touching something it does not.
 */

export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }
export type RouteStyle = 'free' | 'elbow';

/** How far a line stands off a box before turning, so corners do not graze the border. */
const STANDOFF = 18;
/** Clearance kept when routing around an obstacle. */
const CLEAR = 14;

const right = (r: Rect) => r.x + r.w;
const bottom = (r: Rect) => r.y + r.h;
const centre = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Does a horizontal or vertical segment pass through this rect? Endpoints touching the
 *  rect's own border do not count, or every link would collide with its own endpoints. */
export function segmentHitsRect(p: Point, q: Point, r: Rect): boolean {
  const minX = Math.min(p.x, q.x), maxX = Math.max(p.x, q.x);
  const minY = Math.min(p.y, q.y), maxY = Math.max(p.y, q.y);
  // Shrink the rect a hair so a line running exactly along an edge is not counted as a hit.
  const rx1 = r.x + 0.5, rx2 = right(r) - 0.5, ry1 = r.y + 0.5, ry2 = bottom(r) - 0.5;
  return maxX > rx1 && minX < rx2 && maxY > ry1 && minY < ry2;
}

/** Any obstacle crossed by this chain of points? */
export function pathHitsAny(points: Point[], obstacles: Rect[]): boolean {
  for (let i = 1; i < points.length; i++) {
    for (const o of obstacles) {
      if (segmentHitsRect(points[i - 1]!, points[i]!, o)) return true;
    }
  }
  return false;
}

/** Which way the diagram reads, when the caller knows. Only top-down changes anything. */
export type Across = 'LR' | 'TD';

/**
 * Which side of `from` faces `to`, used to decide where a line leaves a box.
 *
 * Geometry alone decides in a left-to-right diagram. In a top-down one, a link between two
 * rows leaves by the bottom and arrives at the top even when the blocks are further apart
 * sideways than down: rows are wide, and judging by distance sent those links out of the
 * side of a block and across the row, which is the opposite of the way the diagram reads.
 */
function exitSide(from: Rect, to: Rect, flow: Across = 'LR'): 'left' | 'right' | 'up' | 'down' {
  const a = centre(from), b = centre(to);
  if (flow === 'TD' && (bottom(from) <= to.y || bottom(to) <= from.y)) return b.y >= a.y ? 'down' : 'up';
  if (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)) return b.x >= a.x ? 'right' : 'left';
  return b.y >= a.y ? 'down' : 'up';
}

function portOn(r: Rect, side: 'left' | 'right' | 'up' | 'down'): Point {
  const c = centre(r);
  switch (side) {
    case 'left': return { x: r.x, y: c.y };
    case 'right': return { x: right(r), y: c.y };
    case 'up': return { x: c.x, y: r.y };
    case 'down': return { x: c.x, y: bottom(r) };
  }
}

const opposite = { left: 'right', right: 'left', up: 'down', down: 'up' } as const;

/**
 * Orthogonal route between two boxes. The usual shape is out-across-in: leave the source,
 * run to a channel halfway between, cross, then come in to the target. If that channel is
 * blocked the route is retried through other channels — above everything, below everything,
 * or hugging either box — and the first clear one wins. If nothing is clear it returns the
 * straightforward route anyway rather than nothing at all, because a slightly ugly line
 * beats a missing one.
 */
/** Where an elbow route leaves, where it arrives, and which way its middle runs. */
function legs(from: Rect, to: Rect, flow: Across) {
  const side = exitSide(from, to, flow);
  const horizontal = side === 'left' || side === 'right';
  const start = portOn(from, side);
  const end = portOn(to, opposite[side]);
  const out: Point = horizontal
    ? { x: start.x + (side === 'right' ? STANDOFF : -STANDOFF), y: start.y }
    : { x: start.x, y: start.y + (side === 'down' ? STANDOFF : -STANDOFF) };
  const into: Point = horizontal
    ? { x: end.x + (side === 'right' ? -STANDOFF : STANDOFF), y: end.y }
    : { x: end.x, y: end.y + (side === 'down' ? -STANDOFF : STANDOFF) };
  return { horizontal, start, end, out, into };
}

/** One link to be routed, for planning the channels of several at once. */
export interface Wanted { from: Rect; to: Rect; fromId: string; toId: string }

/** Room between two links sharing a gap, so they read as two lines and not one thick one. */
const TRACK = 12;

/**
 * Gives links that would run along the same channel a track each.
 *
 * An elbow crosses the gap between two rows (or columns) at the midpoint, so every link
 * between the same two rows crossed at the same height, and three unrelated links laid over
 * one another read as one line going everywhere. Kiro's payments diagram did exactly that.
 *
 * Links that share an end are allowed to share a track: two lines leaving one block and
 * forking, or arriving at one block and merging, are a single picture anyway. Any other two
 * whose crossings overlap get different tracks, spread evenly across the gap.
 *
 * Returns the preferred channel for each link, in order; undefined where the route has none.
 */
export function planChannels(links: Wanted[], flow: Across = 'LR'): (number | undefined)[] {
  const info = links.map((w, i) => {
    if (w.fromId === w.toId) return null;
    const g = legs(w.from, w.to, flow);
    const mid = g.horizontal ? (g.out.x + g.into.x) / 2 : (g.out.y + g.into.y) / 2;
    const span = g.horizontal ? [Math.min(g.out.y, g.into.y), Math.max(g.out.y, g.into.y)] : [Math.min(g.out.x, g.into.x), Math.max(g.out.x, g.into.x)];
    const room = Math.abs(g.horizontal ? g.into.x - g.out.x : g.into.y - g.out.y);
    return { i, w, mid, span: span as [number, number], room, key: `${g.horizontal ? 'h' : 'v'}:${Math.round(mid / 6)}` };
  });
  const out: (number | undefined)[] = links.map(() => undefined);
  const groups = new Map<string, NonNullable<(typeof info)[number]>[]>();
  for (const x of info) if (x) groups.set(x.key, [...(groups.get(x.key) ?? []), x]);

  for (const members of groups.values()) {
    members.sort((a, b) => (a.span[0] - b.span[0]) || (a.i - b.i));
    const tracks: (typeof members)[] = [];
    for (const m of members) {
      const fits = (t: typeof members) => t.every((o) =>
        o.w.fromId === m.w.fromId || o.w.toId === m.w.toId
        || m.span[1] < o.span[0] - 2 || o.span[1] < m.span[0] - 2);
      const t = tracks.find(fits);
      if (t) t.push(m); else tracks.push([m]);
    }
    const room = Math.min(...members.map((m) => m.room));
    const step = Math.min(TRACK, room / (tracks.length + 1));
    tracks.forEach((t, k) => {
      const offset = (k - (tracks.length - 1) / 2) * step;
      for (const m of t) out[m.i] = m.mid + offset;
    });
  }
  return out;
}

export function elbowRoute(from: Rect, to: Rect, obstacles: Rect[], flow: Across = 'LR', channel?: number): Point[] {
  const { horizontal, start, end, out, into } = legs(from, to, flow);

  const build = (channel: number): Point[] => horizontal
    ? [start, out, { x: channel, y: out.y }, { x: channel, y: into.y }, into, end]
    : [start, out, { x: out.x, y: channel }, { x: into.x, y: channel }, into, end];

  // Candidate channels, best first: the midpoint, then routes that skirt the obstacles.
  const spread = obstacles.length
    ? {
        min: Math.min(...obstacles.map((o) => (horizontal ? o.x : o.y))) - CLEAR,
        max: Math.max(...obstacles.map((o) => (horizontal ? right(o) : bottom(o)))) + CLEAR,
      }
    : null;

  const candidates = [
    ...(channel === undefined ? [] : [channel]),
    horizontal ? (out.x + into.x) / 2 : (out.y + into.y) / 2,
    horizontal ? out.x : out.y,
    horizontal ? into.x : into.y,
    ...(spread ? [spread.min, spread.max] : []),
  ];

  for (const channel of candidates) {
    const points = build(channel);
    if (!pathHitsAny(points, obstacles)) return points;
  }
  // Nothing clear off the shelf: take the straightforward route and shove its middle clear.
  return nudgeClearOfBoxes(build(channel ?? (horizontal ? (out.x + into.x) / 2 : (out.y + into.y) / 2)), obstacles);
}

/**
 * Shifts a route's interior segments off any box they cut through.
 *
 * Two rules make this safe, and both are easy to get wrong:
 *  - **Only interior segments move.** The first and last segments are the stubs leaving and
 *    entering a box; moving either detaches the line from its anchor. Shifting an interior
 *    segment's shared coordinate only changes how long its neighbours are, never their
 *    direction, so the path stays orthogonal.
 *  - **Score both sides against every obstacle before choosing.** Sliding to the nearer face
 *    is the obvious move and the wrong one in a packed diagram: it pushes the line straight
 *    into the next box, the following pass pushes it back, and the route ends up wedged
 *    between two boxes instead of clear of either.
 *
 * Bounded passes, because clearing one box can expose a collision with another.
 */
export function nudgeClearOfBoxes(points: Point[], obstacles: Rect[]): Point[] {
  if (!obstacles.length || points.length < 4) return points;
  const pts = points.map((p) => ({ ...p }));

  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let i = 1; i < pts.length - 2; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      const vertical = Math.abs(a.x - b.x) < 0.5;
      const horizontalSeg = Math.abs(a.y - b.y) < 0.5;
      if (!vertical && !horizontalSeg) continue; // diagonal: not ours to move

      const blocking = obstacles.filter((o) => segmentHitsRect(a, b, o));
      if (!blocking.length) continue;

      // Candidate coordinates: clear of every blocking box on one side or the other.
      const options = vertical
        ? blocking.flatMap((o) => [o.x - CLEAR, right(o) + CLEAR])
        : blocking.flatMap((o) => [o.y - CLEAR, bottom(o) + CLEAR]);

      const current = vertical ? a.x : a.y;
      let best: number | null = null;
      let bestCost = Infinity;
      for (const v of options) {
        const trial = vertical
          ? [{ x: v, y: a.y }, { x: v, y: b.y }]
          : [{ x: a.x, y: v }, { x: b.x, y: v }];
        const hits = obstacles.filter((o) => segmentHitsRect(trial[0]!, trial[1]!, o)).length;
        // Prefer a side that is genuinely free; among equals, move the least.
        const cost = hits * 1000 + Math.abs(v - current);
        if (cost < bestCost) { bestCost = cost; best = v; }
      }
      if (best === null) continue;

      if (vertical) { a.x = best; b.x = best; } else { a.y = best; b.y = best; }
      moved = true;
    }
    if (!moved) break;
  }
  return squareUp(pts, points);
}

/**
 * Puts a corner into every slanted stretch, keeping the way the line leaves and enters.
 *
 * Shifting a segment drags its two ends with it, and a neighbour running the same way is pulled
 * off its own line: a line leaving a block straight towards one two rows down came out with its
 * stub slanting sideways round the block in between. The corner goes where the stretch keeps
 * the direction of the segment before it, and, at either end of the route, the direction the
 * route was planned to leave or enter by. One point per slanted stretch, so it cannot run on.
 */
function squareUp(pts: Point[], planned: Point[]): Point[] {
  const flat = (p: Point, q: Point) => Math.abs(p.y - q.y) < 0.5;
  const upright = (p: Point, q: Point) => Math.abs(p.x - q.x) < 0.5;
  const slant = (p: Point, q: Point) => !flat(p, q) && !upright(p, q);
  if (!pts.some((p, i) => i > 0 && slant(pts[i - 1]!, p))) return pts;
  const leavesUpright = upright(planned[0]!, planned[1]!);
  const entersUpright = upright(planned[planned.length - 2]!, planned[planned.length - 1]!);
  const out: Point[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const p = out[out.length - 1]!, q = pts[i]!;
    if (slant(p, q)) {
      // The direction to carry on in: the stretch before this one, ignoring zero-length steps.
      let before: 'upright' | 'flat' | null = null;
      for (let k = out.length - 1; k > 0 && !before; k--) {
        const s = out[k - 1]!, t = out[k]!;
        if (s.x !== t.x || s.y !== t.y) before = upright(s, t) ? 'upright' : 'flat';
      }
      // Into the last point, enter the way the route was planned to; otherwise carry on as before,
      // and out of the first point, leave the way it was planned to.
      const goUprightFirst = i === pts.length - 1
        ? !entersUpright
        : before ? before === 'upright' : leavesUpright;
      out.push(goUprightFirst ? { x: p.x, y: q.y } : { x: q.x, y: p.y });
    }
    out.push(q);
  }
  return out;
}

/**
 * The free route: a straight line where the boxes already line up, otherwise a curve. If
 * the direct line would cut through something, it falls back to the elbow route — a curve
 * that passes through a component is worse than a right angle that does not.
 */
export function freeRoute(from: Rect, to: Rect, obstacles: Rect[], flow: Across = 'LR'): { points: Point[]; curved: boolean } {
  const a = centre(from), b = centre(to);
  const side = exitSide(from, to, flow);
  const start = portOn(from, side);
  const end = portOn(to, opposite[side]);

  const level = Math.abs(start.y - end.y) < 4 || Math.abs(start.x - end.x) < 4;
  if (!pathHitsAny([start, end], obstacles)) {
    return { points: [start, end], curved: !level };
  }
  // Direct line is blocked; right angles at least stay out of the boxes.
  void a; void b;
  return { points: elbowRoute(from, to, obstacles, flow), curved: false };
}

/** An SVG path for a chain of points: straight segments, with corners slightly rounded so
 *  an elbow does not look like a staircase of hard pixels. */
export function toPath(route: Point[], radius = 7): string {
  // A route that doubles back would draw its rounded corners as a hook: straight runs are one.
  const points = tidyRoute(route);
  if (points.length < 2) return '';
  if (points.length === 2) return `M${points[0]!.x},${points[0]!.y} L${points[1]!.x},${points[1]!.y}`;

  let d = `M${points[0]!.x},${points[0]!.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!, cur = points[i]!, next = points[i + 1]!;
    const inLen = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const outLen = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r < 1) { d += ` L${cur.x},${cur.y}`; continue; }
    const t1 = { x: cur.x + ((prev.x - cur.x) / inLen) * r, y: cur.y + ((prev.y - cur.y) / inLen) * r };
    const t2 = { x: cur.x + ((next.x - cur.x) / outLen) * r, y: cur.y + ((next.y - cur.y) / outLen) * r };
    d += ` L${t1.x},${t1.y} Q${cur.x},${cur.y} ${t2.x},${t2.y}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L${last.x},${last.y}`;
}

/** A smooth curve for the free style, bulging horizontally or vertically as appropriate. */
export function toCurve(p1: Point, p2: Point): string {
  if (Math.abs(p1.y - p2.y) < 4) return `M${p1.x},${p1.y} L${p2.x},${p2.y}`;
  const mx = (p1.x + p2.x) / 2;
  return `M${p1.x},${p1.y} C${mx},${p1.y} ${mx},${p2.y} ${p2.x},${p2.y}`;
}

/** A curve's control points (cubic Béziers end to end) as a polyline, so a curved line can be
 *  measured and avoided like any other. A polyline is returned as it is. */
export function flatten(points: Point[], curve: boolean): Point[] {
  if (!curve || points.length < 4 || (points.length - 1) % 3 !== 0) return points;
  const out = [points[0]!];
  for (let i = 0; i + 3 < points.length; i += 3) {
    const [p0, p1, p2, p3] = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!];
    for (let t = 0.1; t <= 1.0001; t += 0.1) {
      const u = 1 - t;
      out.push({
        x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
      });
    }
  }
  return out;
}

/**
 * Keeps a straight stem at each end of a right-angled route: at least `min` before the arrow,
 * and the same leaving the block. A route that bent a few pixels from its target put the
 * arrowhead on the corner itself, which reads as a broken line rather than an arrival.
 *
 * Where the stem is too short, the bend is moved back along the route, taking the whole
 * crossing segment with it, so the route stays orthogonal. It only moves where that does not
 * turn the segment before it back on itself.
 */
export function keepStems(points: Point[], min = 16): Point[] {
  if (points.length < 3) return points;
  const p = points.map((q) => ({ ...q }));
  const fix = (end: number, bend: number, next: number, beyond: number) => {
    const e = p[end]!, a = p[bend]!, b = p[next]!;
    const c = beyond >= 0 && beyond < p.length ? p[beyond]! : null;
    if (Math.abs(e.x - a.x) < 0.5) {
      const d = e.y - a.y;
      if (d === 0 || Math.abs(d) >= min || Math.abs(a.y - b.y) > 0.5) return;
      const y = e.y - Math.sign(d) * min;
      if (c && Math.sign(c.y - y) !== Math.sign(c.y - a.y) && Math.abs(c.y - a.y) > 0.5) return;
      a.y = y; b.y = y;
    } else if (Math.abs(e.y - a.y) < 0.5) {
      const d = e.x - a.x;
      if (d === 0 || Math.abs(d) >= min || Math.abs(a.x - b.x) > 0.5) return;
      const x = e.x - Math.sign(d) * min;
      if (c && Math.sign(c.x - x) !== Math.sign(c.x - a.x) && Math.abs(c.x - a.x) > 0.5) return;
      a.x = x; b.x = x;
    }
  };
  const n = p.length;
  fix(n - 1, n - 2, n - 3, n - 4);
  fix(0, 1, 2, 3);
  return p;
}

/**
 * A route without the kinks routing leaves near its ends: points repeated, points in the middle
 * of a straight run (a route that doubled back drew a hook, its rounded corners curling back on
 * themselves), and a small step right beside an end. A step like that is removed by sliding the
 * end along the side of its block, as long as the end stays on that side; lines to a context
 * pill seated on a frame's edge ended in such a step just before the arrowhead.
 */
export function tidyRoute(points: Point[], from?: Rect, to?: Rect, step = 40): Point[] {
  const flatX = (a: Point, b: Point) => Math.abs(a.x - b.x) < 0.5;
  const flatY = (a: Point, b: Point) => Math.abs(a.y - b.y) < 0.5;
  let p = points.filter((q, i) => i === 0 || !(flatX(q, points[i - 1]!) && flatY(q, points[i - 1]!)));
  const merge = () => {
    for (let i = 1; i < p.length - 1;) {
      const a = p[i - 1]!, b = p[i]!, c = p[i + 1]!;
      if ((flatX(a, b) && flatX(b, c)) || (flatY(a, b) && flatY(b, c))) p.splice(i, 1);
      else i++;
    }
  };
  merge();
  // Whether a point is on a side of the box, away from its corners.
  const onSide = (q: Point, r: Rect | undefined, vertical: boolean) => !!r && (vertical
    ? q.x >= r.x + 8 && q.x <= r.x + r.w - 8
    : q.y >= r.y + 8 && q.y <= r.y + r.h - 8);
  const parallel = (a: Point, b: Point, c: Point, d: Point) => (flatX(a, b) && flatX(c, d)) || (flatY(a, b) && flatY(c, d));
  const short = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y) < step;
  if (p.length >= 4) {
    const n = p.length;
    const [a, b, c, e] = [p[n - 4]!, p[n - 3]!, p[n - 2]!, p[n - 1]!];
    if (parallel(a, b, c, e) && short(b, c)) {
      const end = { x: e.x - (c.x - b.x), y: e.y - (c.y - b.y) };
      if (onSide(end, to, flatX(c, e))) { p = [...p.slice(0, n - 3), end]; merge(); }
    }
  }
  if (p.length >= 4) {
    const [s, a, b, c] = [p[0]!, p[1]!, p[2]!, p[3]!];
    if (parallel(s, a, b, c) && short(a, b)) {
      const start = { x: s.x + (b.x - a.x), y: s.y + (b.y - a.y) };
      if (onSide(start, from, flatX(s, a))) { p = [start, ...p.slice(3)]; merge(); }
    }
  }
  return p;
}
