// Reads the if: line of a job, the way GitHub does: https://docs.github.com/actions, "Evaluate
// expressions". It knows the parts the guide files use. Anything else gives 'unknown', so the
// preview says "cannot tell" and never guesses.

export type Known = string | number | boolean | null;
export type Value = Known | typeof UNKNOWN;
export const UNKNOWN = Symbol('unknown');

// name: a context value in lower case, such as 'github.ref' or 'needs.build.outputs.count'.
export type Lookup = (name: string) => Value;

type Token = { t: 'op'; v: string } | { t: 'name'; v: string } | { t: 'lit'; v: Known };

function tokens(text: string): Token[] | null {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i), two = text.slice(i, i + 2);
    if (c === ' ') { i++; continue; }
    if (['&&', '||', '==', '!=', '<=', '>='].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('()!<>,'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    if (c === "'") {
      let s = '';
      for (i++; ; i++) {
        if (i >= text.length) return null;
        if (text.charAt(i) !== "'") { s += text.charAt(i); continue; }
        if (text.charAt(i + 1) !== "'") break;
        s += "'"; i++;
      }
      i++;
      out.push({ t: 'lit', v: s });
      continue;
    }
    const word = /^[A-Za-z0-9_.-]+/.exec(text.slice(i, i + 200))?.[0];
    if (!word) return null;
    i += word.length;
    if (/^-?\d+(\.\d+)?$/.test(word)) out.push({ t: 'lit', v: Number(word) });
    else if (/^(true|false|null)$/.test(word)) out.push({ t: 'lit', v: word === 'null' ? null : word === 'true' });
    else if (/^[A-Za-z_]/.test(word)) out.push({ t: 'name', v: word.toLowerCase() });
    else return null;
  }
  return out;
}

function num(v: Known): number {
  if (v === null) return 0;
  if (typeof v === 'string') return v.trim() === '' ? 0 : Number(v);
  return Number(v);
}
// true, false, or null when it cannot be told.
export function truth(v: Value): boolean | null { return v === UNKNOWN ? null : typeof v === 'number' ? !!v : v !== null && v !== '' && v !== false; }

function same(a: Known, b: Known): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  if (typeof a === typeof b) return a === b;
  // Different types: GitHub compares them as numbers. null and false are both 0.
  return num(a) === num(b);
}

export function evaluate(text: string, look: Lookup): Value {
  let src = text.trim();
  if (src.startsWith('${{') && src.endsWith('}}')) src = src.slice(3, -2);
  const list = src.length > 4000 ? null : tokens(src);
  if (!list?.length) return UNKNOWN;
  let at = 0, bad = false;
  const op = (v: string): boolean => { const x = list[at]; if (x?.t !== 'op' || x.v !== v) return false; at++; return true; };

  function or(): Value {
    let a = and();
    while (op('||')) { const b = and(), t = truth(a); a = t === true ? a : t === false ? b : truth(b) === true ? true : UNKNOWN; }
    return a;
  }
  function and(): Value {
    let a = compare();
    while (op('&&')) { const b = compare(), t = truth(a); a = t === false ? a : t === true ? b : truth(b) === false ? false : UNKNOWN; }
    return a;
  }
  function compare(): Value {
    let a = not();
    for (;;) {
      const x = list![at];
      if (x?.t !== 'op' || !['==', '!=', '<', '>', '<=', '>='].includes(x.v)) return a;
      at++;
      const b = not();
      if (a === UNKNOWN || b === UNKNOWN) { a = UNKNOWN; continue; }
      if (x.v === '==' || x.v === '!=') a = same(a, b) === (x.v === '==');
      else if (typeof a === 'string' && typeof b === 'string') a = UNKNOWN;
      else { const p = num(a), q = num(b); a = x.v === '<' ? p < q : x.v === '>' ? p > q : x.v === '<=' ? p <= q : p >= q; }
    }
  }
  function not(): Value {
    let n = 0;
    while (op('!')) n++;
    const v = one(), t = truth(v);
    return !n ? v : t === null ? UNKNOWN : n % 2 ? !t : t;
  }
  function one(): Value {
    if (op('(')) { const v = at > 200 ? UNKNOWN : or(); if (!op(')')) bad = true; return v; }
    const x = list![at++];
    if (!x || x.t === 'op') { bad = true; return UNKNOWN; }
    if (x.t === 'lit') return x.v;
    if (!op('(')) return look(x.v);
    const args: Value[] = [];
    if (!op(')')) { do args.push(or()); while (op(',')); if (!op(')')) bad = true; }
    // A call without anything in it, such as failure(), is looked up by its name.
    return x.v === 'format' ? format(args) : args.length ? UNKNOWN : look(x.v + '()');
  }
  const v = or();
  return bad || at < list.length ? UNKNOWN : v;
}

function format([text, ...args]: Value[]): Value {
  if (typeof text !== 'string' || args.includes(UNKNOWN)) return UNKNOWN;
  // {{ and }} are written braces: not needed here.
  if (text.includes('{{') || text.includes('}}')) return UNKNOWN;
  return text.replace(/\{(\d{1,3})\}/g, (all, n: string) => { const a = args[Number(n)]; return a === undefined || a === UNKNOWN ? all : a === null ? '' : String(a); });
}
