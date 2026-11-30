/**
 * Boo, Kiroween Night's little ghost: how it moves, pure, so it can be tested without a page.
 *
 * It wanders slowly on its own, and flees from a pointer that comes near. A pointer that stays near
 * and keeps moving toward it is a chase (it need not gain: Boo is quick); chased for longer than
 * CHASE_MS, it turns angry and haunts the diagram once (the page scatters the blocks on screen only;
 * Ctrl+Z puts them back). A pointer resting or passing beside it is no chase, and a chase is
 * forgotten after a short calm.
 *
 * Nosy: given a target (something in the diagram that needs a look), it circles it and pokes it now
 * and then, until the page gives it none; a chase still sends it running first.
 */

export interface Boo {
  x: number; y: number;
  /** Heading, radians, and speed, px/s. */
  heading: number; speed: number;
  /** How long it has been chased, ms; and how long since it last was. */
  chased: number; calm: number;
  /** Angry for this many ms more: red, after a haunt. */
  angry: number;
  /** Where the pointer was last step, to tell a chase (moving toward Boo) from working beside it. */
  lastPointer: Point | null;
  /** Since the pointer last moved toward Boo, ms: a pause between moves stays one chase. */
  sincePursuit: number;
  /** Nosy: where on its circle round the target it is, radians; and how long until it pokes, ms. */
  orbit: number; pokeIn: number;
}

/** Something that needs a look (a drifted block, a waiting proposal, the map button): its middle and size. */
export interface Target { x: number; y: number; r: number }

export interface Box { w: number; h: number }
export interface Point { x: number; y: number }

export const BOO = {
  /** Its size, px: kept inside the box by this margin. */
  size: 34,
  wander: 28,
  flee: 230,
  /** A pointer this near is close enough to chase it. */
  near: 150,
  /** Chased this long in all, it haunts. */
  CHASE_MS: 2000,
  /** A pause this long between moves toward Boo still counts as chasing. */
  holdMs: 250,
  /** Not chased this long, the chase is forgotten. */
  forgetMs: 700,
  angryMs: 3500,
  /** Nosy: how fast it circles a target (radians per second), how far outside it, its top speed getting there. */
  orbitSpeed: 1.3, orbitGap: 26, approach: 240,
  /** How quickly it eases into a new move, ms: quick to flee, lazy to wander. */
  easeFlee: 90, easeNosy: 260, easeWander: 450,
  /** Nosy: between two pokes, ms (and up to this much more, so it does not tick like a clock). */
  pokeEvery: 2200, pokeJitter: 1200,
} as const;

export const newBoo = (box: Box, rand: () => number = Math.random): Boo => ({
  x: BOO.size + rand() * Math.max(1, box.w - 2 * BOO.size),
  y: BOO.size + rand() * Math.max(1, box.h - 2 * BOO.size),
  heading: rand() * Math.PI * 2, speed: BOO.wander, chased: 0, calm: 0, angry: 0, lastPointer: null, sincePursuit: Infinity,
  orbit: rand() * Math.PI * 2, pokeIn: BOO.pokeEvery,
});

/**
 * One step of `dt` ms. `pointer` is where the pointer is in the box, or null when it is outside or
 * busy (a drag). Returns the new Boo, and whether this step it haunts the diagram.
 */
export function stepBoo(b: Boo, dt: number, box: Box, pointer: Point | null, rand: () => number = Math.random, target: Target | null = null): { boo: Boo; haunt: boolean; poke: boolean } {
  const s = dt / 1000;
  let { heading, chased, calm, angry, orbit, pokeIn } = b;
  let poke = false;
  angry = Math.max(0, angry - dt);
  const dx = pointer ? b.x - pointer.x : 0, dy = pointer ? b.y - pointer.y : 0;
  const dist = pointer ? Math.hypot(dx, dy) : null;
  const near = dist !== null && dist < BOO.near;
  // Pursuit: the pointer moved toward Boo this step (its move points at Boo, not past it).
  const mx = pointer && b.lastPointer ? pointer.x - b.lastPointer.x : 0, my = pointer && b.lastPointer ? pointer.y - b.lastPointer.y : 0;
  const moved = Math.hypot(mx, my);
  const toward = moved > 0.5 && dist !== null && (mx * dx + my * dy) / (moved * (dist || 1)) > 0.5;
  const sincePursuit = toward ? 0 : b.sincePursuit + dt;
  // A chase: near, and pursued within the last moment (a mouse sends a move every few frames).
  const closing = near && sincePursuit < BOO.holdMs;
  // Where it wants to go this step; it gets there by easing, never by snapping, so it moves smoothly.
  let wantHeading = heading, wantSpeed: number = BOO.wander, ease: number = BOO.easeWander;
  if (near) {
    // Away from the pointer, a little wobble so it does not run in a straight line.
    wantHeading = Math.atan2(dy, dx) + (rand() - 0.5) * 0.6;
    wantSpeed = BOO.flee;
    ease = BOO.easeFlee;
  } else if (target) {
    // Nosy: round and round the target, a little outside it, poking it now and then.
    orbit += BOO.orbitSpeed * s;
    const ring = target.r + BOO.orbitGap;
    const gx = target.x + Math.cos(orbit) * ring - b.x, gy = target.y + Math.sin(orbit) * ring - b.y;
    const far = Math.hypot(gx, gy);
    wantHeading = Math.atan2(gy, gx);
    wantSpeed = Math.min(BOO.approach, far * 4);
    ease = BOO.easeNosy;
    pokeIn -= dt;
    if (pokeIn <= 0 && far < 40) { poke = true; pokeIn = BOO.pokeEvery + rand() * BOO.pokeJitter; }
  } else {
    wantHeading = heading + (rand() - 0.5) * 1.6 * s;
  }
  // The velocity eased toward the wanted one, by how quick this mood is.
  const k = 1 - Math.exp(-dt / ease);
  const vx = Math.cos(heading) * b.speed + (Math.cos(wantHeading) * wantSpeed - Math.cos(heading) * b.speed) * k;
  const vy = Math.sin(heading) * b.speed + (Math.sin(wantHeading) * wantSpeed - Math.sin(heading) * b.speed) * k;
  const speed = Math.hypot(vx, vy);
  heading = speed > 0.01 ? Math.atan2(vy, vx) : wantHeading;
  if (closing) { chased += dt; calm = 0; } else { calm += dt; if (calm > BOO.forgetMs) chased = 0; }
  let haunt = false;
  if (chased >= BOO.CHASE_MS && angry === 0) { haunt = true; angry = BOO.angryMs; chased = 0; }
  // Kept in the box: it turns back from an edge.
  let x = b.x + Math.cos(heading) * speed * s, y = b.y + Math.sin(heading) * speed * s;
  const m = BOO.size;
  // Circling a target, an edge only holds it in: turning back would fight the circle and shake it.
  if (x < m || x > box.w - m) { if (!target || near) heading = Math.PI - heading; x = Math.min(Math.max(x, m), Math.max(m, box.w - m)); }
  if (y < m || y > box.h - m) { if (!target || near) heading = -heading; y = Math.min(Math.max(y, m), Math.max(m, box.h - m)); }
  return { boo: { x, y, heading, speed, chased, calm, angry, lastPointer: pointer, sincePursuit, orbit, pokeIn }, haunt, poke };
}

/** How each block is thrown when Boo haunts: a shift and a tilt, small enough that names stay readable. */
export const scatter = (rand: () => number = Math.random): { dx: number; dy: number; turn: number } => ({
  dx: Math.round((rand() - 0.5) * 70), dy: Math.round((rand() - 0.5) * 50), turn: Math.round((rand() - 0.5) * 28),
});
