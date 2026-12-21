// Picks one version from what a repo says: a version file, or a range such as ">=20" or ">=3.9,<3.13".
export interface Picked { version: string; why: string }

type Triple = [number, number, number];
const ANY = 99999;
const NODE_MAX = 60;

function cmp(a: Triple, b: Triple): number { return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]; }
// '20', '20.1', 'v20.1.2', '20.x' or '*'. parts: how many numbers are given. null: something else.
function read(v: string): { at: Triple; parts: number } | null {
  const m = /^[v=]*(\d{1,4}|[xX*])(?:\.(\d{1,5}|[xX*]))?(?:\.(\d{1,5}|[xX*]))?(?:[-+][0-9A-Za-z.+-]*)?$/.exec(v);
  if (!m) return null;
  const at: Triple = [0, 0, 0];
  let parts = 0;
  for (const x of [m[1], m[2], m[3]]) {
    if (x === undefined || !/^\d/.test(x)) break;
    at[parts++] = +x;
  }
  return { at, parts };
}
// The first version after every one that starts with these numbers.
function after(at: Triple, parts: number): Triple {
  if (parts === 0) return [ANY, 0, 0];
  return parts === 1 ? [at[0] + 1, 0, 0] : parts === 2 ? [at[0], at[1] + 1, 0] : [at[0], at[1], at[2] + 1];
}
interface Span { lo: Triple; hi: Triple }

// One set of rules that must all hold, as a span: lo is in it, hi is not. null: cannot be read.
function span(rules: string[], python: boolean): Span | null {
  let lo: Triple = [0, 0, 0], hi: Triple = [ANY, 0, 0];
  const from = (t: Triple): void => { if (cmp(t, lo) > 0) lo = t; };
  const to = (t: Triple): void => { if (cmp(t, hi) < 0) hi = t; };
  for (const rule of rules) {
    const m = /^(~=|===?|!=|>=|<=|>|<|\^|~>?|=)?(.*)$/.exec(rule)!;
    const op = m[1] ?? '', v = read(m[2]!.replace(/\.\*$/, ''));
    if (!v) return null;
    // One version left out does not change which one to pick.
    if (op === '!=') continue;
    const end = after(v.at, v.parts);
    if (op === '>=') from(v.at);
    else if (op === '>') from(python || v.parts === 3 ? after(v.at, 3) : end);
    else if (op === '<') to(v.at);
    else if (op === '<=') to(python ? after(v.at, 3) : end);
    else if (op === '^') { from(v.at); to(v.at[0] > 0 || v.parts < 2 ? [v.at[0] + 1, 0, 0] : v.at[1] > 0 ? [0, v.at[1] + 1, 0] : [0, 0, v.at[2] + 1]); }
    else if (op === '~=') { from(v.at); to(v.parts === 3 ? [v.at[0], v.at[1] + 1, 0] : [v.at[0] + 1, 0, 0]); }
    else if (op === '~' || op === '~>') { from(v.at); to(v.parts > 1 ? [v.at[0], v.at[1] + 1, 0] : end); }
    else { from(v.at); to(end); }
  }
  return { lo, hi };
}

// '>= 20', '^18 || ^20.1' and '18 - 22' as spans. null: cannot be read.
function nodeSpans(range: string): Span[] | null {
  if (range.length > 200) return null;
  const out: Span[] = [];
  for (const part of range.split('||')) {
    const dash = /^\s*(\S+)\s+-\s+(\S+)\s*$/.exec(part);
    const rules = dash ? ['>=' + dash[1], '<=' + dash[2]] : part.replace(/([<>=~^])\s+/g, '$1').split(/[\s,]+/).filter(Boolean);
    const s = span(rules, false);
    if (!s) return null;
    out.push(s);
  }
  return out;
}
function text(t: Triple, parts: number): string { return t.slice(0, parts).join('.'); }

// The Node.js version for a range: `usual` when it fits, else the nearest even one that does.
export function nodeForRange(range: string, usual: string): string {
  const spans = nodeSpans(range);
  if (!spans) return '';
  // The newest release of a major must be inside.
  const fits = (n: number): boolean => spans.some((s) => cmp([n, ANY, 0], s.lo) >= 0 && cmp([n, ANY, 0], s.hi) < 0);
  const want = parseInt(usual, 10);
  if (fits(want)) return usual;
  for (let n = want - 1; n > 0; n--) if (n % 2 === 0 && fits(n)) return String(n);
  for (let n = want + 1; n < NODE_MAX; n++) if (n % 2 === 0 && fits(n)) return String(n);
  for (let n = want + 1; n < NODE_MAX; n++) if (fits(n)) return String(n);
  for (let n = want - 1; n > 0; n--) if (fits(n)) return String(n);
  // Only a few exact versions, such as "18.17.0": the lowest one.
  const first = spans.map((s) => s.lo).sort(cmp)[0]!;
  return first[0] > 0 && first[0] < NODE_MAX ? text(first, 3) : '';
}

// The version in a .nvmrc or .node-version, or ''.
export function nodeFromFile(file: string): string {
  const line = file.split('\n').map((l) => l.split('#')[0]!.trim()).find(Boolean) ?? '';
  if (/^v?\d{1,3}(\.\d{1,3}){0,2}$/.test(line)) return line.replace(/^v/, '');
  if (/^(node|latest|current|lts\/(\*|-\d|[a-z]{3,12}))$/i.test(line)) return line.toLowerCase();
  return '';
}

// The Python version for requires-python: `usual` (the newest 3) unless the range ends before it.
export function pythonForRange(range: string, usual: string): string {
  if (range.length > 200) return '';
  const s = span(range.replace(/\s+/g, '').split(',').filter(Boolean), true);
  if (!s) return '';
  if (s.hi[0] > 3) return s.lo[0] <= 3 ? usual : '';
  if (s.hi[0] !== 3) return s.hi[0] === 2 ? text(s.lo, 2) : '';
  // Below 3.13 means 3.12; below 3.12.5 means some 3.12.
  const minor = s.hi[2] > 0 ? s.hi[1] : s.hi[1] - 1;
  return minor >= s.lo[1] || s.lo[0] < 3 ? '3.' + Math.max(0, minor) : '';
}

// The version in a .python-version, or ''.
export function pythonFromFile(file: string): string {
  const line = file.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#')) ?? '';
  return /^3\.\d{1,2}(\.\d{1,2})?$/.test(line) ? line : '';
}

// Is version a lower than version b? Only the three numbers count.
export function isLower(a: string, b: string): boolean {
  const x = read(a), y = read(b);
  return x?.parts === 3 && y?.parts === 3 && cmp(x.at, y.at) < 0;
}
