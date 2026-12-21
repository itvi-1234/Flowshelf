// Line-art diagrams for the cards and guide heads. Each one is a 240 x 118 SVG built from a few
// small shapes. Colours come from CSS custom properties (--dg-*), so one drawing works in both themes.
// Classes: s-ink / s-line = stroke colour, f-hole / f-fill / f-ink = fill colour.

export type DiagramName = 'npm' | 'pypi' | 'maven' | 'crates' | 'go';

const NO_STROKE = ' stroke="none"';

const box = (x: number, y: number, w: number, h: number, r: number, attrs: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ${attrs}/>`;
const node = (x: number, y: number, w: number, h: number, r = 8) => box(x, y, w, h, r, 'class="f-hole s-ink"');
const ghost = (x: number, y: number, w: number, h: number, r = 8) => box(x, y, w, h, r, 'class="s-line"');
const slab = (x: number, y: number, w: number, h: number, r = 4, ink = false) =>
  box(x, y, w, h, r, `class="f-fill ${ink ? 's-ink' : 's-line'}" stroke-width="1"`);
// A line of text.
const bar = (x: number, y: number, w: number, ink = false, extra = '') =>
  box(x, y - 2.5, w, 5, 2.5, `class="${ink ? 'f-ink' : 'f-line'}"${NO_STROKE}${extra}`);
// The small square where a wire meets a box.
const pin = (x: number, y: number) => box(x - 3, y - 3, 6, 6, 1.5, 'class="f-hole s-ink" stroke-width="1.2"');
const circle = (x: number, y: number, r: number, cls: string, extra = '') => `<circle cx="${x}" cy="${y}" r="${r}" class="${cls}"${extra}/>`;
const path = (d: string, cls: string, extra = '') => `<path d="${d}" class="${cls}"${extra}/>`;

const wire = (d: string) => path(d, 's-line');
const dashed = (d: string) => path(d, 's-line', ' stroke-dasharray="3 4"');
const moving = (d: string) => path(d, 's-ink dg-march', ' stroke-dasharray="4 4"');
// A dot that travels along a path.
const travel = (d: string) =>
  `<circle r="3.2" class="f-ink s-hole dg-travel" stroke-width="1.5"><animateMotion path="${d}" dur="3.6s" begin="0s" repeatCount="indefinite"/></circle>`;

// Points down, tip at x,y.
const chevron = (x: number, y: number) => path(`M${x - 3.5} ${y - 3.5} L${x} ${y} L${x + 3.5} ${y - 3.5}`, 's-ink');
const check = (x: number, y: number, s = 1) => path(`M${x - 4 * s} ${y} l${3 * s} ${3 * s} l${5 * s} ${-6 * s}`, 's-ink', ' stroke-width="1.6"');
const key = (x: number, y: number) =>
  circle(x - 5, y, 3.5, 's-ink') + path(`M${x - 1.5} ${y} H${x + 8} M${x + 4} ${y} v3 M${x + 7} ${y} v3`, 's-ink');
const label = (x: number, y: number, text: string) => `<text x="${x}" y="${y}" class="dg-label" text-anchor="middle">${text}</text>`;

function cube(cx: number, cy: number, s: number, extra = ''): string {
  const a = 0.866 * s;
  const h = 0.5 * s;
  const outline = `M${cx} ${cy - s} L${cx + a} ${cy - h} L${cx + a} ${cy + h} L${cx} ${cy + s} L${cx - a} ${cy + h} L${cx - a} ${cy - h} Z`;
  const edges = `M${cx} ${cy} V${cy + s} M${cx} ${cy} L${cx - a} ${cy - h} M${cx} ${cy} L${cx + a} ${cy - h}`;
  return `<g${extra}>${path(outline, 'f-fill s-ink')}${path(edges, 's-ink', ' stroke-width="1.2"')}</g>`;
}

const shield = (x: number, y: number) =>
  path(
    `M${x} ${y - 8} L${x + 7} ${y - 5} V${y + 1} C${x + 7} ${y + 5} ${x + 3.5} ${y + 7} ${x} ${y + 8}` +
      ` C${x - 3.5} ${y + 7} ${x - 7} ${y + 5} ${x - 7} ${y + 1} V${y - 5} Z`,
    'f-fill s-ink',
  ) + check(x + 0.5, y, 0.65);

function clock(x: number, y: number, r: number): string {
  const ticks = [[0, -1], [1, 0], [0, 1], [-1, 0]]
    .map(([dx, dy]) => `M${x + dx * (r - 3)} ${y + dy * (r - 3)} L${x + dx * (r - 5.5)} ${y + dy * (r - 5.5)}`)
    .join(' ');
  return (
    circle(x, y, r, 'f-hole s-ink') +
    path(ticks, 's-line', ' stroke-width="1.2"') +
    path(`M${x} ${y} V${y - r * 0.55} M${x} ${y} L${x + r * 0.4} ${y + r * 0.15}`, 's-ink') +
    circle(x, y, 1.6, 'f-ink', NO_STROKE)
  );
}

// Workflow -> short-lived token -> npm, with a provenance badge.
function npm(): string {
  return (
    dashed('M120 30 V51') + wire('M80 59 H106') + wire('M134 59 H160') +
    node(28, 37, 52, 44) + bar(37, 49, 34) + bar(37, 59, 26) + bar(37, 69, 30, true) +
    circle(120, 22, 8, 'f-hole s-ink') + circle(120, 22, 2.5, 'f-ink', NO_STROKE) +
    travel('M80 59 H160') + // drawn before the key chip, so the chip hides the dot
    slab(106, 51, 28, 16, 8, true) + key(122, 59) +
    node(160, 37, 52, 44) + cube(186, 59, 12) +
    pin(80, 59) + pin(160, 59) + shield(208, 82)
  );
}

// Four details in the workflow must match the publisher settings on PyPI.
function pypi(): string {
  const rows = [34, 50, 66, 82];
  const widths = [48, 40, 44, 32];
  let out = rows.map((y, i) => (i === 2 ? moving : dashed)(`M92 ${y} H148`)).join('');
  out += ghost(28, 22, 64, 74) + node(148, 22, 64, 74);
  rows.forEach((y, i) => {
    const last = i === 3;
    const dim = last ? ' opacity=".5"' : '';
    out += bar(36, y, widths[i], false, dim) + bar(156, y, widths[i], !last, dim);
    out += last ? circle(120, y, 5, 's-line', ' stroke-dasharray="2 2.4"') : circle(120, y, 5, 'f-fill s-ink') + check(120.5, y - 0.5, 0.55);
  });
  return out + pin(92, 34) + pin(148, 34);
}

// One key signs every file, the bundle goes to Maven Central.
function maven(): string {
  const rows = [24, 51, 78];
  let out = rows
    .map((y) => wire(`M48 59 C60 59, 58 ${y + 8}, 70 ${y + 8}`) + wire(`M117.5 ${y + 8} C130 ${y + 8}, 128 59, 140 59`))
    .join('');
  out += moving('M172 59 H190') + node(20, 45, 28, 28) + key(36, 59);
  for (const y of rows) out += slab(70, y, 44, 16) + bar(76, y + 8, 22) + circle(114, y + 8, 3.5, 'f-ink', NO_STROKE);
  out += node(140, 35, 32, 48, 6) + path('M156 42 V76', 's-ink', ' stroke-dasharray="3 4"');
  return out + node(190, 39, 34, 40, 10) + check(207, 59, 1.1) + pin(172, 59) + pin(190, 59);
}

// A bucket of five new-crate tokens that refills slowly.
function crates(): string {
  let out = dashed('M168 41 C168 12, 108 12, 108 33') + moving('M124 59 H150') + ghost(24, 40, 100, 38, 10);
  [36, 52, 68, 84, 100].forEach((x, i) => {
    out += box(x, 53, 12, 12, 3, i < 2 ? `class="f-ink"${NO_STROKE}` : 'class="s-line"');
  });
  out += chevron(108, 37) + clock(168, 59, 17) + label(168, 96, '10m');
  return out + cube(210, 59, 10, ' opacity=".45"') + pin(124, 59);
}

// A tag on a commit, then the module proxy fetches that version.
function go(): string {
  let out = wire('M34 59 H70') + dashed('M66 45 V52') + moving('M80 59 H118') + wire('M162 59 H184') + node(24, 37, 56, 44);
  out += circle(38, 59, 3.5, 'f-hole s-ink') + circle(52, 59, 3.5, 'f-hole s-ink') + circle(66, 59, 4, 'f-ink', NO_STROKE);
  out += slab(50, 26, 32, 15, 7.5, true) + label(66, 37, 'v1.2') + travel('M80 59 H118');
  out += node(118, 43, 44, 32) + label(140, 63, 'proxy') + node(184, 37, 36, 44) + cube(202, 59, 11);
  return out + pin(80, 59) + pin(118, 59) + pin(162, 59) + pin(184, 59);
}

const DRAWINGS: Record<DiagramName, () => string> = { npm, pypi, maven, crates, go };

export function diagramSvg(name: DiagramName): string {
  return (
    '<svg viewBox="0 0 240 118" aria-hidden="true" focusable="false" class="dg">' +
    `<g class="art" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${DRAWINGS[name]()}</g></svg>`
  );
}
