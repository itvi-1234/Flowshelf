// Finds ${{ }} in a text, and says which of them give text that anyone can write.

export interface Expr { from: number; to: number; body: string }

export function findExprs(s: string): Expr[] {
  const out: Expr[] = [];
  let i = s.indexOf('${{');
  while (i >= 0) {
    // A }} inside quotes does not close it.
    let k = i + 3, quote = false;
    for (; k < s.length; k++) {
      if (s[k] === "'") quote = !quote;
      else if (!quote && s[k] === '}' && s[k + 1] === '}') break;
    }
    if (k >= s.length) break;
    out.push({ from: i, to: k + 2, body: s.slice(i + 3, k).trim() });
    i = s.indexOf('${{', k + 2);
  }
  return out;
}

// From GitHub's page on script injections and the list of GitHub Security Lab.
const LIST = [
  'github.head_ref',
  'github.event.issue.title', 'github.event.issue.body',
  'github.event.pull_request.title', 'github.event.pull_request.body',
  'github.event.pull_request.head.ref', 'github.event.pull_request.head.label', 'github.event.pull_request.head.repo.default_branch',
  'github.event.comment.body', 'github.event.review.body', 'github.event.review_comment.body',
  'github.event.discussion.title', 'github.event.discussion.body',
  'github.event.pages.*.page_name',
  'github.event.commits.*.message', 'github.event.commits.*.author.email', 'github.event.commits.*.author.name',
  'github.event.head_commit.message', 'github.event.head_commit.author.email', 'github.event.head_commit.author.name',
  'github.event.workflow_run.head_branch', 'github.event.workflow_run.display_title',
  'github.event.workflow_run.head_commit.message', 'github.event.workflow_run.head_commit.author.email', 'github.event.workflow_run.head_commit.author.name',
  'github.event.workflow_run.pull_requests.*.head.ref',
];
const LEAVES: ReadonlySet<string> = new Set(LIST);
// Every object that holds one of them: toJSON() prints all of it.
const HOLDERS: ReadonlySet<string> = new Set(LIST.flatMap((p) => { const bits = p.split('.'); return bits.map((_, i) => bits.slice(0, i).join('.')).filter(Boolean); }));

// The functions whose answer is only true, false or a hash.
const CLEAN = new Set(['contains', 'startswith', 'endswith', 'hashfiles', 'success', 'failure', 'always', 'cancelled']);
const TOKEN = /\s+|'(?:[^']|'')*'|-?0x[0-9a-f]+|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|[a-z_][\w-]*|==|!=|<=|>=|&&|\|\||[<>!.,()[\]*]/iy;
const MAX_TOKENS = 2000, MAX_DEPTH = 60;

// asks: for each path such as 'env.title', is its text from anyone? json: inside toJSON().
export type Asks = (path: string, json: boolean) => boolean;
export const fromAnyone: Asks = (path, json) => LEAVES.has(path) || (json && HOLDERS.has(path));

// Texts that can have more than one line. Names of branches and people cannot. In toJSON() a new
// line is written as \n.
const ONE_LINE = /\.(?:ref|label|default_branch|head_branch|email|name)$|^github\.head_ref$/;
export const manyLines: Asks = (path, json) => !json && LEAVES.has(path) && !ONE_LINE.test(path);

// Can the answer of this expression hold a text that asks() says yes to? False for what cannot be read.
export function holds(body: string, asks: Asks): boolean { return answer(body, asks) === true; }
// The same, with null for an expression that cannot be read.
export function answer(body: string, asks: Asks): boolean | null {
  const toks: string[] = [];
  for (let i = 0; i < body.length;) {
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(body);
    if (!m || toks.length > MAX_TOKENS) return null;
    if (m[0].trim()) toks.push(m[0]);
    i += m[0].length;
  }
  let p = 0, depth = 0;
  const eat = (t: string): boolean => toks[p] === t && !!++p;
  const or = (json: boolean): boolean => {
    if (++depth > MAX_DEPTH) throw new Error('deep');
    let v = and(json);
    while (eat('||')) v = and(json) || v;
    depth--;
    return v;
  };
  // a && b gives b, or an a that is empty.
  const and = (json: boolean): boolean => { let v = compare(json); while (eat('&&')) v = compare(json); return v; };
  const compare = (json: boolean): boolean => {
    let v = one(json);
    while (/^(?:==|!=|<=?|>=?)$/.test(toks[p] ?? '')) { p++; one(json); v = false; }
    return v;
  };
  const one = (json: boolean): boolean => {
    if (eat('!')) { while (eat('!')); one(json); return false; }
    if (eat('(')) { const v = or(json); if (!eat(')')) throw new Error('bad'); return v; }
    const t = toks[p++];
    if (t === undefined) throw new Error('bad');
    if (!/^[a-z_]/i.test(t) || /^(?:true|false|null)$/i.test(t)) return false;
    if (eat('(')) {
      const name = t.toLowerCase();
      let v = false;
      while (toks[p] !== ')') { v = or(json || name === 'tojson') || v; if (!eat(',')) break; }
      if (!eat(')')) throw new Error('bad');
      return !CLEAN.has(name) && v;
    }
    let path = t.toLowerCase();
    for (;;) {
      if (eat('.')) path += '.' + (toks[p++] ?? '').toLowerCase();
      else if (eat('[')) {
        const x = toks[p];
        if (x !== undefined && toks[p + 1] === ']') { p += 2; path += '.' + (/^'/.test(x) ? x.slice(1, -1).toLowerCase() : '*'); }
        else { or(false); if (!eat(']')) throw new Error('bad'); path += '.*'; }
      } else break;
    }
    return asks(path, json);
  };
  try { const v = or(false); return p === toks.length ? v : null; } catch { return null; }
}
