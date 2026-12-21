// The checks of ${{ }} in text fields, and of branch, tag and file patterns. No DOM, no data.
//
// The builder fully checks the simple parts of ${{ }}: the syntax, the names, the properties
// it knows and how many values each function takes. A problem there means GitHub rejects
// the file. What it cannot check fully gets a soft warning instead.

import { clean } from './yaml.ts';

// The type of a value in an expression. 'any' when the builder cannot tell.
export type ValueType = 'str' | 'num' | 'bool' | 'null' | 'obj' | 'arr' | 'any';

// Where a field goes decides what ${{ }} can use there.
export interface Where {
  // The context names that work here.
  ctx: readonly string[];
  // The input names of the by-hand trigger, or null when it has none the builder knows.
  inputs: readonly string[] | null;
  // The type of each of those inputs (lower case names).
  inputTypes?: Readonly<Record<string, ValueType>>;
  // true in a step.
  step?: boolean;
  // true in a command (or in code that runs, like the script of actions/github-script).
  run?: boolean;
  // true in an if:, where always(), failure() and the like work.
  cond?: boolean;
  // The names to suggest when a name does not work here.
  use?: string;
  // The steps above with an id (lower case): their output names, or null when not known.
  steps?: Readonly<Record<string, readonly string[] | null>>;
}

// level: '' (fine), 'soft' (the builder cannot check it), 'bad' (GitHub cannot read it) or
// 'open' (a ${{ with no }}). here: a name GitHub knows but not in this field. unsafe: text
// from github.event or github.head_ref goes into a command.
export interface ExprIssue { level: '' | 'soft' | 'bad' | 'open'; here: string; unsafe: boolean }

export const STEP_CTX: readonly string[] = ['github', 'needs', 'strategy', 'matrix', 'job', 'runner', 'env', 'vars', 'secrets', 'steps', 'inputs'];
export const JOB_NAME_CTX: readonly string[] = ['github', 'needs', 'strategy', 'matrix', 'vars', 'inputs'];

// The properties the builder knows. Others get the soft warning.
const CTX_PROPS: Readonly<Record<string, readonly string[]>> = Object.assign(Object.create(null) as Record<string, readonly string[]>, {
  github: ('action action_path action_ref action_repository action_status actor actor_id api_url artifact_cache_size_limit ' +
    'base_ref env event event_name event_path graphql_url head_ref job output path ref ref_name ref_protected ref_type ' +
    'repository repository_id repository_owner repository_owner_id repository_visibility repositoryurl retention_days ' +
    'run_attempt run_id run_number secret_source server_url sha state step_summary token triggering_actor workflow ' +
    'workflow_ref workflow_sha workspace').split(' '),
  runner: ['arch', 'debug', 'environment', 'name', 'os', 'temp', 'tool_cache'],
  job: ['status', 'check_run_id'],
  strategy: ['fail-fast', 'job-index', 'job-total', 'max-parallel'],
});

// The properties above that are not text.
const PROP_TYPES: ReadonlyMap<string, ValueType> = new Map<string, ValueType>([
  ['github.artifact_cache_size_limit', 'num'], ['github.ref_protected', 'bool'], ['github.retention_days', 'num'],
  ['job.check_run_id', 'num'],
  ['strategy.fail-fast', 'bool'], ['strategy.job-index', 'num'], ['strategy.job-total', 'num'], ['strategy.max-parallel', 'num'],
]);
function propType(ctx: string, name: string): ValueType { return PROP_TYPES.get(ctx + '.' + name) || 'str'; }

// Functions: [fewest values, most values, where they work: 'if' only in if:, 'step' only in a step].
type FuncSpec = readonly [number, number, ('if' | 'step')?];
const EXPR_FUNCS: ReadonlyMap<string, FuncSpec> = new Map<string, FuncSpec>([
  ['contains', [2, 2]], ['startswith', [2, 2]], ['endswith', [2, 2]], ['format', [1, Infinity]], ['join', [1, 2]],
  ['tojson', [1, 1]], ['fromjson', [1, 1]], ['hashfiles', [1, Infinity, 'step']], ['case', [3, Infinity]],
  ['success', [0, 0, 'if']], ['always', [0, 0, 'if']], ['cancelled', [0, 0, 'if']], ['failure', [0, 0, 'if']],
]);

// How deep one expression may nest (brackets, !, calls, [ ]). Deeper text gets the soft
// warning: reading it would need a deeper call stack than the browser has.
const MAX_DEPTH = 100;

// A number may not start with 0 unless it is 0 (01 does not read).
// Quoted text is read by quotedEnd().
const TOKEN = /\s+|-?0x[0-9a-fA-F]+|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[A-Za-z_][\w-]*|==|!=|<=|>=|&&|\|\||[<>!.,()[\]*]/y;

// Where the quoted text that starts at s[i] ends (after its closing quote), or -1. A '' in it
// is a plain quote. A loop, not a regex: a regex runs out of stack on very long text.
function quotedEnd(s: string, i: number): number {
  let pair = -1;
  for (let k = s.indexOf("'", i + 1); k >= 0; k = s.indexOf("'", k + 2)) {
    if (s.charAt(k + 1) !== "'") return k + 1;
    pair = k;
  }
  // No closing quote: when there is a '' the text ends at its first quote.
  return pair < 0 ? -1 : pair + 1;
}

const RANK = { '': 0, soft: 1, bad: 2 } as const;

// Check each ${{ }} in a text field.
export function exprIssue(text: unknown, where: Where): ExprIssue {
  const s = clean(text);
  let at = 0;
  const res: ExprIssue = { level: '', here: '', unsafe: false };
  while ((at = s.indexOf('${{', at)) >= 0) {
    const toks: string[] = [];
    let i = at + 3, end = -1, lexBad = false;
    while (i < s.length) {
      if (s.startsWith('}}', i)) { end = i + 2; break; }
      if (s.startsWith('${{', i)) break;
      if (s.charAt(i) === "'") {
        const e = quotedEnd(s, i);
        if (e < 0) { lexBad = true; break; }
        toks.push(s.slice(i, e));
        i = e;
        continue;
      }
      TOKEN.lastIndex = i;
      const m = TOKEN.exec(s);
      if (!m) { lexBad = true; break; }
      if (!/^\s/.test(m[0])) toks.push(m[0]);
      i += m[0].length;
    }
    let r: Result = { level: 'bad', here: '', unsafe: false };
    if (lexBad) {
      // Go on after its }}, to find a ${{ with no }} further on.
      end = s.indexOf('}}', i);
      if (end >= 0 && s.slice(at + 3, end).indexOf('${{') < 0) end += 2;
      else end = -1;
    } else if (end >= 0) r = checkExpr(toks, where);
    if (end < 0) return { level: 'open', here: '', unsafe: false };
    if (RANK[r.level] > RANK[res.level as Result['level']]) res.level = r.level;
    if (r.here && !res.here) res.here = r.here;
    if (r.unsafe) res.unsafe = true;
    at = end;
  }
  return res;
}

interface Result { level: '' | 'soft' | 'bad'; here: string; unsafe: boolean }

// A value while reading an expression. ctx: which context it is. lit: the text of a string
// literal. unsafe: it holds text from anyone. mixed: from a || b or a && b where one of them
// may be an object or a list. objy: the result may be an object, a list or null (from a || b
// or a && b). cmp: it is the result of a comparison with no brackets around it.
interface Val {
  t: ValueType;
  ctx?: string;
  lit?: string;
  unsafe?: boolean;
  mixed?: boolean;
  objy?: boolean;
  cmp?: boolean;
  outs?: readonly string[] | null;
}

class ExprBad { here: string; constructor(here: string) { this.here = here; } }
class ExprDeep {}

function many(v: Val): boolean { return v.t === 'obj' || v.t === 'arr'; }
// Text from anyone, or the whole github context, which holds github.event.
function tainted(v: Val): boolean { return !!v.unsafe || v.ctx === 'github'; }

// Read the tokens of one expression.
function checkExpr(toks: string[], where: Where): Result {
  let p = 0, depth = 0;
  const out: Result = { level: '', here: '', unsafe: false };
  function soft(): void { if (!out.level) out.level = 'soft'; }
  function fail(here?: string): never { throw new ExprBad(here || ''); }
  function eat(t: string): boolean { if (toks[p] === t) { p++; return true; } return false; }
  // a || b and a && b give one of the two. An object or a list is always true, and null is
  // always false, so only some of them can be the result: objy says one that can is an
  // object, a list or null.
  function either(l: Val, r: Val, and: boolean): Val {
    const objy = and
      ? l.t === 'null' || !!l.objy || r.t === 'null' || many(r) || !!r.objy
      : many(l) || !!l.objy || (!many(l) && (r.t === 'null' || many(r) || !!r.objy));
    // Text or a number, true or false gives a value to use as text, never an object or a list.
    const asText = (l.t === 'str' && /^(num|bool)$/.test(r.t)) || (r.t === 'str' && /^(num|bool)$/.test(l.t));
    return { t: l.t === r.t ? l.t : asText ? 'str' : 'any', unsafe: tainted(l) || tainted(r), mixed: l.t !== r.t && (many(l) || many(r) || l.mixed || r.mixed), objy };
  }
  function orExpr(): Val { let l = andExpr(); while (eat('||')) l = either(l, andExpr(), false); return l; }
  function andExpr(): Val { let l = eqExpr(); while (eat('&&')) l = either(l, eqExpr(), true); return l; }
  // == and != compare any two values, but an object or a list only with its own kind (or null).
  // GitHub reads a == b != c from the left, but linters such as actionlint read it from the
  // right, so a chain of comparisons with no brackets gets the soft warning.
  function eqExpr(): Val {
    let l = cmpExpr();
    while (eat('==') || eat('!=')) {
      const r = cmpExpr();
      if (l.cmp) soft();
      if ((many(l) || many(r)) && l.t !== r.t && !/^(any|null)$/.test(l.t) && !/^(any|null)$/.test(r.t)) soft();
      l = { t: 'bool', unsafe: l.unsafe || r.unsafe, cmp: true };
    }
    return l;
  }
  // < and > compare numbers or text. Other values: the builder does not check how they compare.
  // A comparison still holds the text it compared, so a command keeps its warning.
  function cmpExpr(): Val {
    let l = unary();
    while (eat('<') || eat('>') || eat('<=') || eat('>=')) {
      const r = unary();
      if (l.cmp) soft();
      if (!/^(str|num|any)$/.test(l.t) || !/^(str|num|any)$/.test(r.t) || l.mixed || r.mixed) soft();
      l = { t: 'bool', unsafe: l.unsafe || r.unsafe, cmp: true };
    }
    return l;
  }
  // Every nested part goes through unary(), so this is where the depth is counted.
  function unary(): Val {
    if (++depth > MAX_DEPTH) throw new ExprDeep();
    try {
      if (eat('!')) { const v = unary(); return { t: 'bool', unsafe: v.unsafe }; }
      return postfix(primary());
    } finally { depth--; }
  }
  function primary(): Val {
    const t = toks[p++];
    if (t == null) fail();
    if (t === '(') {
      const v = orExpr();
      if (!eat(')')) fail();
      return { ...v, cmp: false };
    }
    if (t.charAt(0) === "'") return { t: 'str', lit: t.slice(1, -1).replace(/''/g, "'") };
    if (/^-?\d/.test(t)) return { t: 'num' };
    if (!/^[A-Za-z_]/.test(t)) fail();
    const lw = t.toLowerCase();
    if (toks[p] === '(') { p++; return call(lw); }
    if (/^(true|false|null)$/.test(t)) return { t: t === 'null' ? 'null' : 'bool' };
    if (/^(true|false|null|nan|infinity)$/.test(lw)) { soft(); return { t: 'any' }; }
    if (where.ctx.indexOf(lw) < 0) fail(STEP_CTX.indexOf(lw) >= 0 ? lw : '');
    if (lw in CTX_PROPS) return { t: 'obj', ctx: lw };
    if (lw === 'env' || lw === 'secrets') return { t: 'obj', ctx: 'map' };
    if (lw === 'vars') return { t: 'obj', ctx: 'vars' };
    if (lw === 'inputs' && where.inputs) return { t: 'obj', ctx: 'inputs' };
    if (lw === 'steps' && where.steps) return { t: 'obj', ctx: 'steps' };
    // matrix, steps, needs, and inputs with no inputs: GitHub knows them, the builder cannot check them.
    soft();
    return { t: 'any' };
  }
  function postfix(v: Val): Val {
    for (;;) {
      if (eat('.')) {
        const n = toks[p++];
        if (n === '*') v = filter(v);
        else if (n && /^[A-Za-z_]/.test(n)) v = prop(v, n.toLowerCase());
        else fail();
      } else if (eat('[')) {
        if (eat('*')) { soft(); v = filter(v); } else {
          const k = orExpr();
          // Inside [ ] the name must match its case: github['SHA'] is not github.sha.
          if (k.lit != null && k.lit !== k.lit.toLowerCase() && ((v.ctx != null && v.ctx in CTX_PROPS) || v.ctx === 'inputs')) soft();
          // A list takes a number in [ ], not a name or another value.
          if (v.t === 'arr' && k.t !== 'num' && k.t !== 'any') soft();
          v = k.lit != null ? prop(v, k.lit.toLowerCase()) : index(v, k);
        }
        if (!eat(']')) fail();
      } else return v;
    }
  }
  function prop(v: Val, name: string): Val {
    const unsafe = !!v.unsafe;
    if (v.ctx === 'github') {
      if (name === 'event') return { t: 'obj', ctx: 'event', unsafe: true };
      if (CTX_PROPS.github!.indexOf(name) < 0) { soft(); return { t: 'any' }; }
      return { t: propType(v.ctx, name), unsafe: name === 'head_ref' };
    }
    if (v.ctx === 'event') return name === 'inputs' && where.inputs ? { t: 'obj', ctx: 'inputs', unsafe: true } : { t: 'any', unsafe: true };
    // steps.<id>.outputs.<name>, .outcome and .conclusion, for the steps above with an id.
    if (v.ctx === 'steps') {
      const steps = where.steps;
      if (!steps || !Object.prototype.hasOwnProperty.call(steps, name)) { soft(); return { t: 'any' }; }
      return { t: 'obj', ctx: 'step', outs: steps[name] };
    }
    if (v.ctx === 'step') {
      if (name === 'outputs') return { t: 'obj', ctx: 'stepout', outs: v.outs };
      if (name === 'outcome' || name === 'conclusion') return { t: 'str' };
      soft();
      return { t: 'any' };
    }
    if (v.ctx === 'stepout') { if (!v.outs || v.outs.indexOf(name) < 0) soft(); return { t: 'str' }; }
    if (v.ctx != null && v.ctx in CTX_PROPS) {
      if (CTX_PROPS[v.ctx]!.indexOf(name) < 0) soft();
      return { t: propType(v.ctx, name) };
    }
    // A property of fromJSON('{...}'): the builder does not check which ones it has.
    if (v.ctx === 'json') { soft(); return { t: 'any' }; }
    if (v.ctx === 'map') return { t: 'str' };
    // A variable name: letters, digits and _, not starting with a digit or with GITHUB_.
    if (v.ctx === 'vars') { if (!/^[a-z_][a-z0-9_]*$/.test(name) || /^github_/.test(name)) soft(); return { t: 'str' }; }
    if (v.ctx === 'inputs') {
      if (!where.inputs || where.inputs.indexOf(name) < 0) { soft(); return { t: 'any', unsafe }; }
      const ty = where.inputTypes && Object.prototype.hasOwnProperty.call(where.inputTypes, name) ? where.inputTypes[name] : undefined;
      return { t: ty || 'any', unsafe };
    }
    if (v.t === 'any' || v.t === 'obj') return { t: 'any', unsafe };
    if (v.t === 'arr') return { t: 'arr', unsafe };
    soft();
    return { t: 'any', unsafe };
  }
  // a[k]: the value may come from k, so text from anyone in k makes it unsafe too. An index
  // the builder cannot read may be 'event', so any github[k] is unsafe.
  function index(v: Val, k: Val): Val {
    if (v.t !== 'any' && v.t !== 'arr') soft();
    return { t: 'any', unsafe: tainted(v) || tainted(k) };
  }
  function filter(v: Val): Val {
    // .* needs values that hold objects: env, vars, secrets, runner and the like hold only text.
    if ((v.t !== 'any' && v.t !== 'arr' && v.t !== 'obj') || (v.ctx && v.ctx !== 'github' && v.ctx !== 'event')) soft();
    return { t: 'arr', unsafe: tainted(v) };
  }
  function call(lw: string): Val {
    const args: Val[] = [];
    if (!eat(')')) {
      do { args.push(orExpr()); } while (eat(','));
      if (!eat(')')) fail();
    }
    const f = EXPR_FUNCS.get(lw);
    if (!f || args.length < f[0] || args.length > f[1]) fail();
    if ((f[2] === 'if' && !where.cond) || (f[2] === 'step' && !where.step)) soft();
    const a0: Val = args[0] || { t: 'any' };
    const unsafe = args.some(tainted);
    // A value that must be text: true, false, null, an object or a list is wrong there.
    const notText = (a: Val): boolean => /^(bool|null|obj|arr)$/.test(a.t);
    if (/^(startswith|endswith|hashfiles|fromjson)$/.test(lw) && args.some(notText)) soft();
    // contains(text, text) or contains(list, any value).
    if (lw === 'contains' && (/^(bool|null|obj)$/.test(a0.t) || (/^(str|num)$/.test(a0.t) && notText(args[1]!)))) soft();
    // case(test, value, test, value, ..., default): an odd number of values.
    if (lw === 'case') {
      if (args.length % 2 === 0) soft();
      return { t: 'any', unsafe };
    }
    if (lw === 'format') {
      if (a0.lit == null || !formatOk(a0.lit, args.length - 1)) soft();
      return { t: 'str', unsafe };
    }
    if (lw === 'join') {
      if ((a0.t !== 'arr' && a0.t !== 'any') || (args[1] && notText(args[1]))) soft();
      return { t: 'str', unsafe };
    }
    if (lw === 'tojson') return { t: 'str', unsafe };
    if (lw === 'fromjson') {
      if (a0.lit == null) return { t: 'any', unsafe };
      let j: unknown;
      try { j = JSON.parse(a0.lit); } catch { soft(); return { t: 'any' }; }
      if (j !== null && typeof j === 'object' && !Array.isArray(j)) return { t: 'obj', ctx: 'json' };
      return { t: j === null ? 'null' : Array.isArray(j) ? 'arr' : typeof j === 'string' ? 'str' : typeof j === 'number' ? 'num' : 'bool' };
    }
    if (lw === 'hashfiles') return { t: 'str', unsafe };
    return { t: 'bool' };
  }
  try {
    const v = orExpr();
    if (p < toks.length) fail();
    // An object, a list or null cannot be printed as text.
    if (v.t === 'obj' || v.t === 'arr' || v.t === 'null' || v.objy) soft();
    out.unsafe = !!(where.run && v.unsafe);
  } catch (e) {
    if (e instanceof ExprDeep) {
      // Too deep to read. In a command, a github name anywhere in it counts as unsafe.
      return { level: 'soft', here: '', unsafe: !!where.run && toks.some((t) => t.toLowerCase() === 'github') };
    }
    if (!(e instanceof ExprBad)) throw e;
    return { level: 'bad', here: e.here, unsafe: false };
  }
  return out;
}

// format('text {0}', a): each {N} needs a value, and each value needs its {N}. {{ and }} are
// a plain { and }.
function formatOk(s: string, n: number): boolean {
  const seen = new Set<number>();
  const ARG = /\{(\d+)\}/y;
  let i = 0;
  while (i < s.length) {
    const two = s.slice(i, i + 2);
    if (two === '{{' || two === '}}') { i += 2; continue; }
    if (s.charAt(i) === '}') return false;
    if (s.charAt(i) === '{') {
      ARG.lastIndex = i;
      const m = ARG.exec(s);
      if (!m) return false;
      seen.add(+m[1]!);
      i += m[0].length;
      continue;
    }
    i++;
  }
  if (n < 1) return false;
  for (let k = 0; k < n; k++) if (!seen.has(k)) return false;
  for (const x of seen) if (!(x < n)) return false;
  return true;
}

// The warning text for an issue in the field called `label`.
export function exprText(label: string, r: ExprIssue, where?: Where): string {
  if (r.level === 'open') return label + ': ${{ needs a closing }}, or GitHub will reject the file.';
  if (r.level === 'bad' && r.here) {
    return label + ': ' + r.here + ' does not work in ${{ }} here.' + (where && where.use ? ' Use ' + where.use + '.' : '') + ' GitHub will reject the file.';
  }
  if (r.level === 'bad') return label + ': GitHub cannot read the text inside ${{ }}. GitHub will reject the file.';
  if (r.level === 'soft') return label + ': The builder cannot check this ${{ }}. Check the file with actionlint.';
  return '';
}

// Branch, tag and file patterns. '' when the builder sees no problem, else 'expr' (a ${{ }}),
// 'ref' (a branch or tag name git does not allow), 'glob' ([ ], ?, + or ! used the wrong way)
// or 'dot' (a file pattern that starts with ./ or ../, or is . or ..).
// A [ ] set needs a ] and a range that goes up, such as a-z. ? and + act on the letter
// before them. ! needs text after it. In file patterns \ makes the next letter plain.
export type GlobIssue = '' | 'expr' | 'ref' | 'glob' | 'dot';
export function globIssue(x: string, ref: boolean): GlobIssue {
  if (x.indexOf('${{') >= 0) return 'expr';
  const s = x.charAt(0) === '!' ? x.slice(1) : x;
  let plain = '', prev = '';
  if (!s) return 'glob';
  // File patterns start from the top folder of the repository.
  if (!ref && /^\.\.?(\/|$)/.test(s)) return 'dot';
  for (let i = 0; i < s.length; i++) {
    const c = s.charAt(i);
    if (c === '\\') {
      // In a branch or tag name only +, ! and \ can follow a \: the other letters are not allowed in a name.
      if (ref && !/^[+!\\]$/.test(s.charAt(i + 1))) return 'ref';
      i++; plain += 'x'; prev = 'x';
    } else if (c === '[') {
      let members = 0, ranged = false;
      const neg = /[!^]/.test(s.charAt(i + 1));
      let j = neg ? i + 2 : i + 1;
      for (; j < s.length && s.charAt(j) !== ']'; j++) {
        let a = s.charAt(j);
        if (a === '\\' && !ref) a = s.charAt(++j);
        if (s.charAt(j + 1) === '-' && j + 2 < s.length) {
          let b = s.charAt(j + 2);
          if (b === ']') return 'glob';
          if (b === '\\' && !ref) { b = s.charAt(j + 3); j++; }
          if (b < a) return 'glob';
          j += 2; ranged = true;
        }
        members++;
      }
      // A set of one letter is allowed by GitHub, but linters reject it: write the letter.
      if (j >= s.length || !members || (members === 1 && !ranged && !neg)) return 'glob';
      i = j; plain += 'x'; prev = 'x';
    } else {
      if ((c === '?' || c === '+') && /^$|[*?+]/.test(prev)) return 'glob';
      plain += c; prev = c;
    }
  }
  if (ref && (/[\s:~^]/.test(plain) || /^\//.test(x) || /[/.]$/.test(plain))) return 'ref';
  return '';
}
