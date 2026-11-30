/**
 * Boo on the page (src/core/boo.ts says how it moves): a small ghost in a layer over the canvas that
 * lets every click through. Three faces:
 *
 *   happy   nothing needs a look: it wanders.
 *   nosy    something does: it circles it and pokes it, saying why, moving on to the next every few
 *           seconds (a drifted block, new code no block covers, a waiting proposal, a block not built
 *           yet, the map button of a project with no map; in Ghost mode, the brief's Sketch button and
 *           Kiro's ghost blocks to keep or drop). Clicked, it selects what it is poking.
 *   angry   only when poked: chased too long, it scatters the diagram's blocks on screen only, by CSS
 *           on each block's group; the arrangement, the design and every file stay as they are.
 *           Ctrl+Z, while it is haunted, calms it and puts the blocks back, before the page's own undo.
 */
import { BOO, newBoo, scatter, stepBoo, type Boo, type Point, type Target } from '../core/boo.ts';

/** What Nosy Boo pokes, most pressing first; `el` is the block's group or the button on screen. */
export type BooTargetKind = 'drift' | 'stranger' | 'proposal' | 'unbuilt' | 'map' | 'brief' | 'sketch';
export interface BooTarget { kind: BooTargetKind; el: Element; id?: string }

export interface BooHost {
  /** Whether Boo may be out: Kiroween Night, switched on, motion not reduced. */
  enabled(): boolean;
  /** Whether it holds still: another view open, the window hidden. */
  paused(): boolean;
  /** The drawing it haunts, when one is shown. */
  canvas(): SVGSVGElement | null;
  /** What needs a look now, most pressing first. */
  targets(): BooTarget[];
  /** Nosy Boo clicked: show what it was poking. */
  focus(t: BooTarget): void;
  say(text: string): void;
}

/** What Nosy Boo says as it pokes. */
const SAYS: Record<BooTargetKind, string> = {
  drift: 'My code changed… ask Kiro to redraw me!',
  stranger: 'Stranger code here… ask Kiro to give me a block!',
  proposal: 'Review me… before I haunt you!',
  unbuilt: 'I’m empty inside… Generate me!',
  map: 'Nobody lives here yet… map me?',
  brief: 'Write your idea… Kiro will sketch it!',
  sketch: 'Keep me or drop me?',
};

/**
 * Nosy Boo's rhythm: a visit to one thing (circling it, poking it, saying why once), then a roam on
 * its own, then a visit to the next thing. Never a nag that circles one block for good.
 */
const VISIT_MS = 4500, ROAM_MS = 5000;
/** A visit's clock starts when Boo gets there; a trip longer than this counts as arrived anyway. */
const TRAVEL_MS = 6000;
/** How far to the other side a target must be before Boo turns to face it: no flipping as it passes over. */
const TURN_PX = 24;

// Drawn with its own colours, not the stylesheet's, so the theme's colour carrying never touches it.
const BODY = 'M3 17a14 14 0 0 1 28 0v19l-4.7-3.5L21.7 36 17 32.5 12.3 36l-4.6-3.5L3 36z';
const LOOK = `<svg viewBox="-6 0 46 40" width="46" height="40" aria-hidden="true">
  <g class="booCalm">
    <path d="${BODY}" fill="#f4efff"/>
    <ellipse cx="12" cy="17" rx="2.6" ry="3.4" fill="#2a2238"/><ellipse cx="22" cy="17" rx="2.6" ry="3.4" fill="#2a2238"/>
    <path d="M14 24q3 2.6 6 0" stroke="#2a2238" stroke-width="1.6" fill="none" stroke-linecap="round"/>
  </g>
  <g class="booNosy">
    <path d="M30 22q6-1 9-5" stroke="#f4efff" stroke-width="3.2" fill="none" stroke-linecap="round"/>
    <path d="${BODY}" fill="#f4efff"/>
    <path d="M8.5 10.5q3.5-2.4 7 0M18.5 10.5q3.5-2.4 7 0" stroke="#2a2238" stroke-width="1.5" fill="none" stroke-linecap="round"/>
    <circle cx="12" cy="17" r="3.6" fill="#2a2238"/><circle cx="22" cy="17" r="3.6" fill="#2a2238"/>
    <circle cx="13.2" cy="15.8" r="1.1" fill="#ffffff"/><circle cx="23.2" cy="15.8" r="1.1" fill="#ffffff"/>
    <ellipse cx="17" cy="26" rx="2.3" ry="2.8" fill="#2a2238"/>
  </g>
  <g class="booAngry">
    <path d="M7 7 9 1l3 5M27 7 25 1l-3 5" fill="#ff3b3b"/>
    <path d="${BODY}" fill="#ff3b3b"/>
    <path d="M8 12l7 3M26 12l-7 3" stroke="#1a0606" stroke-width="2" stroke-linecap="round"/>
    <ellipse cx="12" cy="18" rx="2.4" ry="2.8" fill="#1a0606"/><ellipse cx="22" cy="18" rx="2.4" ry="2.8" fill="#1a0606"/>
    <path d="M12 27q5-3.5 10 0" stroke="#1a0606" stroke-width="1.8" fill="none" stroke-linecap="round"/>
  </g>
</svg>`;

/**
 * The things to visit, kinds taking turns (a drifted block, the stranger code, a proposal, the next
 * drifted block…), most pressing kind first: six drifted blocks no longer keep the rest waiting.
 */
function takingTurns(all: BooTarget[]): BooTarget[] {
  const byKind = new Map<BooTargetKind, BooTarget[]>();
  for (const t of all) byKind.set(t.kind, [...(byKind.get(t.kind) ?? []), t]);
  const out: BooTarget[] = [];
  for (let round = 0; out.length < all.length; round++) for (const list of byKind.values()) if (list[round]) out.push(list[round]!);
  return out;
}

export function startBoo(wrap: HTMLElement, host: BooHost): { calm(): boolean } {
  const layer = document.createElement('div');
  layer.className = 'booLayer';
  const ghost = document.createElement('div');
  ghost.className = 'boo';
  ghost.innerHTML = LOOK;
  const bubble = document.createElement('div');
  bubble.className = 'booBubble';
  layer.append(ghost, bubble);
  wrap.append(layer);

  let boo: Boo | null = null;
  let pointer: Point | null = null;
  let busy = false;
  let haunted: SVGSVGElement | null = null;
  let last = performance.now();
  // Nosy: what needs a look (read again twice a second), which one it is at, and for how long.
  let targets: BooTarget[] = [];
  let at = 0, lookedAgo = Infinity;
  let visiting = true, phaseLeft = VISIT_MS, saidThisVisit = false, facing = 1, travelled = 0;
  let bubbleFor = 0;

  wrap.addEventListener('pointermove', (e) => { const r = wrap.getBoundingClientRect(); pointer = { x: e.clientX - r.left, y: e.clientY - r.top }; }, { passive: true });
  wrap.addEventListener('pointerleave', () => { pointer = null; }, { passive: true });
  // A drag or a click is work, never a chase.
  wrap.addEventListener('pointerdown', () => { busy = true; }, { passive: true });
  window.addEventListener('pointerup', () => { busy = false; }, { passive: true });
  // Nosy Boo is the one face that can be clicked: it shows what it is poking.
  ghost.addEventListener('click', () => { const t = targets[at]; if (t && ghost.classList.contains('nosy')) host.focus(t); });

  const calm = (): boolean => {
    if (!haunted) return false;
    for (const g of haunted.querySelectorAll<SVGGElement>('g.node')) { g.style.translate = ''; g.style.rotate = ''; }
    haunted.classList.remove('haunted');
    haunted = null;
    return true;
  };
  const haunt = () => {
    const svg = host.canvas();
    if (!svg) return;
    svg.classList.add('haunted');
    for (const g of svg.querySelectorAll<SVGGElement>('g.node')) {
      const s = scatter();
      g.style.translate = `${s.dx}px ${s.dy}px`;
      g.style.rotate = `${s.turn}deg`;
    }
    haunted = svg;
    host.say('Boo! It scattered your diagram, on screen only. Ctrl+Z puts it back.');
  };
  const poke = (t: BooTarget) => {
    t.el.classList.remove('booPoked');
    void (t.el as HTMLElement).getBoundingClientRect(); // the wobble plays again
    t.el.classList.add('booPoked');
    setTimeout(() => t.el.classList.remove('booPoked'), 650);
  };
  /** What a visit is for, said once, as Boo gets there; the wobbles after it are enough. */
  const sayWhy = (t: BooTarget) => {
    saidThisVisit = true;
    bubble.textContent = SAYS[t.kind];
    bubbleFor = 2200;
    poke(t);
  };

  // Ctrl+Z while haunted calms Boo, and stops there: the page's own undo is not used up by it.
  window.addEventListener('keydown', (e) => {
    if (!haunted || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
    calm();
    e.preventDefault();
    e.stopImmediatePropagation();
    host.say('Boo calmed down: your diagram is back.');
  }, true);

  /** A target where Boo can circle it, in the layer's own pixels; none when it is off screen. */
  const placeOf = (t: BooTarget | undefined): Target | null => {
    if (!t?.el.isConnected) return null;
    const w = wrap.getBoundingClientRect(), r = t.el.getBoundingClientRect();
    if (!r.width || r.right < w.left || r.left > w.right || r.bottom < w.top || r.top > w.bottom) return null;
    return { x: r.left - w.left + r.width / 2, y: r.top - w.top + r.height / 2, r: Math.hypot(r.width, r.height) * 0.4 };
  };

  const frame = (now: number) => {
    const dt = Math.min(64, now - last);
    last = now;
    const on = host.enabled();
    layer.hidden = !on;
    if (!on) { calm(); boo = null; }
    else if (!host.paused()) {
      const box = { w: wrap.clientWidth, h: wrap.clientHeight };
      boo ??= newBoo(box);
      lookedAgo += dt;
      if (lookedAgo > 500) { targets = haunted ? [] : takingTurns(host.targets()); lookedAgo = 0; if (at >= targets.length) at = 0; }
      // A visit, then a roam, then a visit to the next thing that needs a look. A visit's clock runs
      // once Boo is there: a far corner is not a visit spent flying.
      const t = visiting ? targets[at] : undefined;
      const place = placeOf(t);
      const there = !place || Math.abs(Math.hypot(boo.x - place.x, boo.y - place.y) - (place.r + BOO.orbitGap)) < 50;
      travelled = there ? 0 : travelled + dt;
      if (!visiting || there || travelled > TRAVEL_MS) phaseLeft -= dt;
      if (phaseLeft <= 0) {
        visiting = !visiting;
        phaseLeft = visiting ? VISIT_MS : ROAM_MS;
        travelled = 0;
        if (visiting) { at = targets.length ? (at + 1) % targets.length : 0; saidThisVisit = false; }
      }
      const r = stepBoo(boo, dt, box, busy ? null : pointer, Math.random, boo.angry > 0 ? null : place);
      boo = r.boo;
      if (r.haunt) haunt();
      // Arrived: it says why at once, with a first poke; a visit is never only pointing.
      if (t && place && there && !saidThisVisit) sayWhy(t);
      else if (r.poke && t) poke(t);
      const mood = boo.angry > 0 ? 'angry' : place ? 'nosy' : 'happy';
      ghost.classList.toggle('angry', mood === 'angry');
      ghost.classList.toggle('nosy', mood === 'nosy');
      // It faces where it is going; nosy, it faces what it pokes.
      const lean = mood === 'nosy' && place ? place.x - boo.x : Math.cos(boo.heading) * 100;
      if (Math.abs(lean) > TURN_PX) facing = lean < 0 ? -1 : 1;
      const x = (boo.x - 23).toFixed(1), y = (boo.y - 20).toFixed(1);
      ghost.style.transform = `translate(${x}px, ${y}px) scaleX(${facing})`;
      bubbleFor = Math.max(0, bubbleFor - dt);
      bubble.classList.toggle('on', bubbleFor > 0);
      bubble.style.transform = `translate(${boo.x.toFixed(1)}px, ${(boo.y - 50).toFixed(1)}px)`;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return { calm };
}
