// GitHub's branch and tag patterns: does a name match a list of them, and a name that would.
// Rules: docs.github.com, "Filter pattern cheat sheet". No regexes are made from user text, so
// a long pattern cannot make the page slow.
import { globIssue } from '../core/expr.ts';

// yes, no, or null when GitHub's docs do not say (or the pattern is not a fine one).
export type Match = boolean | null;

// One place in a pattern: which characters fit, and how many of them.
interface Part { fits: (c: string) => boolean; min: 0 | 1; many: boolean; star: boolean; sample: string }

function parts(pattern: string): Part[] | null {
  const out: Part[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === '*') {
      const deep = pattern.charAt(i + 1) === '*';
      if (deep) i++;
      out.push({ fits: deep ? () => true : (x) => x !== '/', min: 0, many: true, star: true, sample: '' });
    } else if (c === '?' || c === '+') {
      const before = out[out.length - 1];
      if (!before || before.star || before.many || !before.min) return null;
      if (c === '?') before.min = 0; else before.many = true;
    } else if (c === '[') {
      const end = pattern.indexOf(']', i + 1);
      // The docs name only lists and ranges of letters and digits.
      if (end < 0 || !/^[A-Za-z0-9-]+$/.test(pattern.slice(i + 1, end))) return null;
      const inside = pattern.slice(i + 1, end), ranges: Array<[string, string]> = [];
      for (let k = 0; k < inside.length; k++) {
        if (inside.charAt(k + 1) === '-' && k + 2 < inside.length) { ranges.push([inside.charAt(k), inside.charAt(k + 2)]); k += 2; }
        else ranges.push([inside.charAt(k), inside.charAt(k)]);
      }
      const fits = (x: string): boolean => ranges.some(([a, b]) => x >= a && x <= b);
      out.push({ fits, min: 1, many: false, star: false, sample: fits('1') ? '1' : ranges[0]![0] });
      i = end;
    } else {
      const x = c === '\\' ? pattern.charAt(++i) : c;
      if (!x) return null;
      out.push({ fits: (y) => y === x, min: 1, many: false, star: false, sample: x });
    }
  }
  return out;
}

function fits(list: Part[], name: string): boolean {
  // at: the places of the pattern that the text read so far can stand at.
  let at = new Set<number>();
  // Every place reached from p without reading more text.
  const add = (to: Set<number>, p: number): void => {
    for (let i = p; ; i++) { to.add(i); if (i >= list.length || list[i]!.min) return; }
  };
  add(at, 0);
  for (const c of name) {
    const next = new Set<number>();
    for (const p of at) {
      const part = list[p];
      if (!part?.fits(c)) continue;
      if (part.many) next.add(p);
      add(next, p + 1);
    }
    if (!next.size) return false;
    at = next;
  }
  return at.has(list.length);
}

// One pattern, without a ! in front.
export function matchOne(pattern: string, name: string): Match {
  if (pattern.length > 1000 || name.length > 1000 || globIssue(pattern, true)) return null;
  const list = parts(pattern);
  if (!list) return null;
  const yes = fits(list, name);
  // The docs show **/ matching no folder at all only for file paths, not for names.
  const less = pattern.startsWith('**/') ? pattern.slice(3) : pattern.replace('/**/', '/');
  if (!yes && less !== pattern && matchOne(less, name) !== false) return null;
  return yes;
}

// A list of patterns, in order: a later one wins over an earlier one, and ! takes names out.
export function matchList(patterns: readonly string[], name: string): Match {
  // GitHub asks for at least one pattern without !.
  if (!patterns.some((p) => !p.startsWith('!'))) return null;
  let now: Match = false;
  for (const p of patterns) {
    const not = p.startsWith('!'), m = matchOne(not ? p.slice(1) : p, name);
    if (m === null) { if (now !== !not) now = null; } else if (m) now = !not;
  }
  return now;
}

export function isPlain(pattern: string): boolean { return /^[^*?+[\]!\\]+$/.test(pattern) && !globIssue(pattern, true); }

// The first pattern that lets the name in, to show in a sentence.
export function matching(patterns: readonly string[], name: string): string {
  return patterns.find((p) => !p.startsWith('!') && matchOne(p, name)) ?? '';
}

// A tag name that the patterns let in, or '' when none was found.
const VERSIONS = [['1', '0', '0'], ['2', '0', '0'], ['3', '1', '4'], ['10', '0', '0'], ['next', '0', '0']];
export function exampleTag(patterns: readonly string[]): string {
  for (const v of VERSIONS) {
    for (const p of patterns) {
      if (p.startsWith('!') || p.length > 1000) continue;
      const list = /^\*+$/.test(p) ? parts('v' + p) : parts(p);
      if (!list) continue;
      const stars = list.filter((x) => x.star).length;
      let n = 0;
      // One star stands for a whole version, more stars for one number each.
      const tag = list.map((x) => (!x.star ? x.sample : stars === 1 ? v.join('.') : v[n++] ?? '0')).join('');
      if (tag && matchList(patterns, tag) === true) return tag;
    }
  }
  return '';
}
