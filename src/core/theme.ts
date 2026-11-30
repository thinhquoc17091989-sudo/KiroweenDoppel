/**
 * Kiroween Night: Doppelgeist's dark theme (docs/mockups/dark-modes.html, option B), and its words.
 *
 * The page's colours are tokens on :root plus a few hundred written straight into style.css. The
 * tokens are set by hand below; every other colour is carried over by `nightColor`, which keeps a
 * colour's hue and what it is for: a pale surface becomes a dark one (whiter stays higher), a tint a
 * dark tint, dark text light text, and a state colour (amber, green, purple, blue, orange) a brighter
 * one that holds up on the dark. bin/gen-theme.mjs writes those rules to src/ui/theme-kiroween.css;
 * a test fails when style.css has changed and the file was not written again.
 *
 * Pure: the generator, the page and the tests use the same mapping.
 */

/** The theme's tokens, matching mockup B. Text on the accent is dark: white on pumpkin orange is too faint. */
export const NIGHT_TOKENS: Record<string, string> = {
  '--bg': '#120f19',
  '--panel': '#1c1726',
  '--line': '#322a44',
  '--line-2': '#271f35',
  '--text': '#f1ecf8',
  '--muted': '#ab9fc0',
  '--faint': '#7d7192',
  '--hover': '#251e33',
  '--accent': '#ff7a1a',
  '--accent-soft': '#3d2210',
  '--accent-ink': '#1a0d05',
  '--ink': '#f1ecf8',
  '--proposed': '#c39bff',
  '--proposed-soft': '#2e2147',
  '--modified': '#f0b44c',
  '--approved': '#6fd3a0',
  '--iface': '#7ab8ff',
  '--note': '#3a3214',
  '--note-line': '#6b5a1e',
  '--approve': '#9b7bf5',
  '--approve-soft': '#2a2040',
  '--gen': '#5aa2f0',
  '--gen-soft': '#16263b',
  '--done': '#6fd3a0',
  '--done-soft': '#1a3326',
};

/** The canvas: night paper, its grid and dots. Set over Appearance's own, which it writes inline. */
export const NIGHT_CANVAS = { '--paper': '#16121f', '--grid': '#2b2339', '--grid-dot': '#3a2f4d' } as const;

const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');

function toHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** The night's hue for a grey: the purple of the background, so greys sit in the theme. */
const NIGHT_HUE = 266;

/**
 * A colour as Kiroween Night shows it, from what it is in the light theme. `#rgb`, `#rgba`, `#rrggbb`
 * and `#rrggbbaa`; the alpha is kept. Anything else is returned as it is.
 */
export function nightColor(color: string, role: 'fill' | 'line' = 'fill'): string {
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color.trim());
  if (!m) return color;
  let h = m[1]!;
  if (h.length <= 4) h = [...h].map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  const alpha = h.length === 8 ? h.slice(6, 8) : '';
  const [hue, s, l] = toHsl(r, g, b);
  // A see-through dark (a shadow, a scrim) is dark on any background: kept as it is.
  if (alpha && l < 0.35) return color;
  // How coloured it is, in channel steps: near white, HSL saturation says "tinted" for a hint of cream.
  const neutral = Math.max(r, g, b) - Math.min(r, g, b) < 10;
  let out: [number, number, number];
  if (!neutral && s >= 0.3 && l > 0.12 && l < 0.8) {
    // A state or accent colour: the same hue, bright enough to read on the dark.
    out = [hue, Math.min(1, s * 1.05), Math.max(0.62, Math.min(0.74, 0.62 + (l - 0.4) * 0.3))];
  } else if (l >= 0.8 && role === 'line') {
    // A pale border or line: a line that shows on the dark, tinted as it was.
    out = [neutral ? NIGHT_HUE : hue, neutral ? 0.22 : Math.max(0.25, Math.min(0.45, s * 0.6)), 0.22];
  } else if (l >= 0.8 && !neutral) {
    // A pale tint (a callout's amber, a new block's green): a dark tint of the same hue.
    out = [hue, Math.max(0.2, Math.min(0.35, s * 0.5)), 0.15];
  } else if (l >= 0.8) {
    // A pale surface: dark, the whiter the higher, as raised surfaces are in a dark theme.
    out = [NIGHT_HUE, 0.24, Math.max(0.06, 0.155 - (1 - l) * 0.7)];
  } else if (l <= 0.35) {
    // Dark text and ink: light, keeping a little of its hue.
    out = [neutral ? NIGHT_HUE : hue, neutral ? 0.2 : s * 0.5, 0.93 - l * 0.5];
  } else {
    // A mid grey (muted text, a quiet line): mirrored around the middle.
    out = [NIGHT_HUE, Math.min(0.2, s + 0.1), 1 - l * 0.75];
  }
  const [R, G, B] = fromHsl(...out);
  return `#${hex2(R)}${hex2(G)}${hex2(B)}${alpha}`;
}

/** Every hex colour in a piece of CSS, carried over. */
export const nightCss = (css: string, role: 'fill' | 'line' = 'fill'): string => css.replace(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g, (c) => nightColor(c, role));
/** Whether a declaration draws a line (a border, an outline, a stroke), whose pale colour must still show. */
const isLine = (decl: string) => /^(border|outline|stroke|column-rule|text-decoration)/.test(decl.trim());

/**
 * A dark-canvas colour (style.css's blue-greys for body[data-bg="dark"]) in the night's purple: a
 * greyish colour takes the purple hue, keeping how light it is; a clear colour (a requirement's blue)
 * stays as it is.
 */
export function duskColor(color: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  let h = m[1]!;
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  if (Math.max(r, g, b) - Math.min(r, g, b) >= 40) return color;
  const [, s, l] = toHsl(r, g, b);
  const [R, G, B] = fromHsl(NIGHT_HUE, Math.max(s, 0.2), l);
  return `#${hex2(R)}${hex2(G)}${hex2(B)}`;
}

/**
 * The rules of style.css that carry a colour, again for Kiroween Night, each colour carried over. The
 * prefix is wrapped in :where(), which weighs nothing: each rule outranks exactly the light rule it
 * stands for (this file comes after style.css) and nothing more, so a state rule (a busy tag, a
 * hovered button) keeps winning over the base rule it overrides, as it does in the light theme.
 * The dark canvas's own rules come over too, in the night's purple. Left out: rules for a dark system
 * setting, and keyframes, whose steps cannot take a prefix.
 */
export function nightRules(styleCss: string): string {
  const css = styleCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  const SCOPE = ':where(:root[data-theme="kiroween"])';
  const prefix = (selectors: string) => selectors.split(',').map((s) => s.trim()).filter(Boolean)
    .map((s) => (/^(html|:root)\b/.test(s) ? `:root[data-theme="kiroween"]${s.replace(/^(html|:root)/, '')}` : `${SCOPE} ${s}`)).join(', ');
  const walk = (text: string, into: string[]) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      const head = text.slice(i, open).trim();
      // The block's end, nested braces counted.
      let depth = 1, j = open + 1;
      while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
      const body = text.slice(open + 1, j - 1);
      i = j;
      if (/^@keyframes|^@font-face|^@supports/.test(head)) continue;
      if (/^@media/.test(head)) {
        if (/prefers-color-scheme:\s*dark|prefers-reduced-motion/.test(head)) continue;
        const inner: string[] = [];
        walk(body, inner);
        if (inner.length) into.push(`${head} {\n${inner.join('\n')}\n}`);
        continue;
      }
      if (head.startsWith('@') || /data-theme/.test(head)) continue;
      const hex = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
      const all = body.split(';').map((d) => d.trim()).filter((d) => /#[0-9a-fA-F]{3,8}\b/.test(d));
      if (/data-bg="dark"/.test(head)) {
        // Already dark: only its blue-greys turn purple, its own custom properties included.
        if (all.length) into.push(`${prefix(head)} { ${all.map((d) => d.replace(hex, (c) => duskColor(c))).join('; ')}; }`);
        continue;
      }
      // A custom property of one element's own (the Inspector's zones: --zbg, --za) is that element's
      // colour, turned like any other: kept light, the connections card stayed white and the block
      // names on it, in the night's light text, could not be read. The root's tokens are the theme's own.
      const decls = all.filter((d) => !/^--/.test(d) || !/^(html|:root)\b/.test(head));
      if (!decls.length) continue;
      const role = (d: string) => (/^--/.test(d) ? (/^--[\w-]*(bg|soft|head|fill)\s*:/.test(d) ? 'fill' : 'line') : isLine(d) ? 'line' : 'fill');
      into.push(`${prefix(head)} { ${decls.map((d) => nightCss(d, role(d))).join('; ')}; }`);
    }
  };
  walk(css, out);
  return out.join('\n');
}

/**
 * Kiroween Night's words, for the moments that are only telling: a headline, a wait, a toast, an
 * empty screen. Never a status word or a button's verb ("⚠ Design out of date", "Approve" stay).
 * Shown only in Kiroween Night with Plain words off.
 */
export const SPOOKY = {
  driftHead: 'The code is haunted',
  driftQuiet: 'All quiet in the crypt: code unchanged since approved',
  kiroWorking: 'Kiro is stirring the cauldron…',
  proposalArrives: 'An apparition appears: Kiro’s proposal, ready to review',
  outsideHead: 'A ghost edited the design',
  exorcise: (label: string) => `Exorcise this edit? ${label} returns`,
  sealed: 'Sealed at midnight',
  conjuring: 'Conjuring the code…',
  versionsHead: 'Ghosts of versions past',
  phantom: 'still a phantom: drawn, not built',
  wandering: 'Wandering code: no block claims it',
  emptyProject: 'Who haunts this code?',
  banish: (label: string) => `Banish “${label}”?`,
  updated: 'Doppelgeist took a new form. Reload to see it.',
  loading: 'Waking the spirits…',
  insideDrawing: '✦ Conjuring its insides…',
  insideQueued: '✦ Next to be conjured',
} as const;

/** The whole of src/ui/theme-kiroween.css, from style.css: the tokens, the canvas, then every coloured rule carried over. */
export function kiroweenCss(styleCss: string): string {
  const tokens = Object.entries(NIGHT_TOKENS).map(([k, v]) => `  ${k}: ${v};`).join('\n');
  return [
    '/* Kiroween Night, the dark theme. Written by bin/gen-theme.mjs from style.css and src/core/theme.ts: do not edit by hand. */',
    `:root[data-theme="kiroween"] {\n${tokens}\n  color-scheme: dark;\n}`,
    nightRules(styleCss),
    '',
  ].join('\n');
}
