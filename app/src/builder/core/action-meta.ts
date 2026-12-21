/* shipblocks builder: what the user types as owner/repo@version, and the action.yml of a
   GitHub action. No DOM here, so it also runs in Node for checks.

   parseActionYaml reads the part of YAML that action.yml files use: block maps and lists,
   plain, single-quoted and double-quoted values, | and > blocks, comments, simple [ ] and
   { } lists, anchors and aliases. It keeps only what the builder shows.

   Every loop and regex here takes time in step with the length of the text, so a long or
   strange file or pasted line cannot freeze the page. */

/** What parseActionRef read. error is '' when the text is fine, else what to fix. */
export interface ActionRef {
  /** owner/repo or owner/repo/folder. Filled in when the name part is fine. */
  action: string;
  /** The tag, branch or commit after @. */
  ref: string;
  /** The folder inside the repo, or ''. */
  sub: string;
  owner: string;
  repo: string;
  error: string;
}

/** One input of an action, as the builder shows it. */
export interface ActionInput {
  description: string;
  required: boolean;
  default: string;
  deprecated: string;
}

/** One output of an action. */
export interface ActionOutput {
  description: string;
}

/** What the builder keeps from an action.yml. inputs and outputs are in the order of the file. */
export interface ActionMeta {
  name: string;
  description: string;
  using: string;
  inputs: Record<string, ActionInput>;
  outputs: Record<string, ActionOutput>;
}

/** A value read from YAML. Maps keep the order of the file. */
export type YamlValue = string | boolean | null | YamlValue[] | YamlMap;
export type YamlMap = Map<string, YamlValue>;

const MAX_TEXT = 1000000;
const MAX_DEPTH = 100;
const SHA = /^[0-9a-f]{40}$/;

// ---------- owner/repo@version ----------
// GitHub names: letters, digits and - (and _ for some company accounts). Repository and
// folder names: letters, digits, ., _ and -.
const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
const PART = /^[A-Za-z0-9._-]{1,100}$/;
const LIKE = 'like actions/cache@v4';
const LINK_BAD = 'This github.com link does not point to an action. Use a link to the action\u2019s repo, like https://github.com/actions/cache, or type owner/repo@version.';
const LINK_FILE = 'This github.com link points to a file that is not action.yml. Use a link to the action\u2019s folder or its action.yml.';
const LINK_NO_REF = 'This link has no version. Add @ and a version at the end, like https://github.com/actions/cache@v4.';
const MARKET = 'Marketplace links do not name the repo. Open the action\u2019s repo and copy owner/repo@version.';

/** '' when ref is a fine tag, branch or commit, else what to fix. */
export function refError(ref: string): string {
  if (!ref) return 'Add a version after @, ' + LIKE + '.';
  // The length test comes first, so the regexes only ever see short text.
  if (ref.length > 200 || !/^[A-Za-z0-9_][A-Za-z0-9._\/+-]*$/.test(ref) || /\.\.|\/\/|\/\.|\.lock(\/|$)|[\/.]$/.test(ref)) {
    return 'The version after @ is not a tag, branch or commit. It can use letters, digits and . _ - / +.';
  }
  return '';
}

function isSpace(c: string): boolean {
  return c === ' ' || c === '\t';
}
// Text with the spaces and tabs at its end cut off. A loop, not a regex: a regex anchored
// at the end is tried again at each space of a long run.
function trimEnd(s: string): string {
  let e = s.length;
  while (e > 0 && isSpace(s.charAt(e - 1))) e--;
  return s.slice(0, e);
}
function trimStart(s: string): string {
  let x = 0;
  while (x < s.length && isSpace(s.charAt(x))) x++;
  return x ? s.slice(x) : s;
}
// Text up to a # comment: a # with white space before it.
function cutComment(s: string): string {
  for (let x = 1; x < s.length; x++) {
    if (s.charAt(x) === '#' && /\s/.test(s.charAt(x - 1))) return s.slice(0, x);
  }
  return s;
}
function isActionFile(p: string | undefined): boolean {
  return /^action\.ya?ml$/i.test(p || '');
}
function isWorkflowPath(parts: string[]): boolean {
  for (let i = 0; i + 1 < parts.length; i++) {
    if (/^\.github$/i.test(parts[i]) && /^workflows$/i.test(parts[i + 1])) return true;
  }
  return false;
}

// A github.com link, as the text owner/repo[/folder][@ref], or an error. path is what comes
// after github.com/, up to any ? or #.
function fromLink(path: string): { text: string; error: string } {
  let lp = path;
  // All of the text after releases/tag/ is the tag, also an @ in it (pkg@1.0.0).
  const lat = /^[^/]*\/[^/]*\/releases\/tag\//.test(lp) ? -1 : lp.indexOf('@');
  const lref = lat < 0 ? '' : lp.slice(lat + 1);
  if (lat >= 0) lp = lp.slice(0, lat);
  let le = lp.length;
  while (le > 0 && lp.charAt(le - 1) === '/') le--;
  lp = lp.slice(0, le);
  const bits = lp.split('/');
  if (/^marketplace$/i.test(bits[0])) return { text: '', error: MARKET };
  if (bits.length < 2 || !bits[0] || !bits[1]) return { text: '', error: LINK_BAD };
  const kind = bits[2];
  let folder: string[] = [], ref = '';
  if (kind === undefined) {
    if (lat < 0) return { text: bits[0] + '/' + bits[1], error: LINK_NO_REF };
  } else if ((kind === 'tree' || kind === 'blob') && bits[3]) {
    // tree/<ref>/<folder> or blob/<ref>/<folder>/action.yml. A branch name with / in it
    // cannot be told apart from a folder, so the ref is the part right after tree or blob.
    // GitHub also writes the ref in full: tree/refs/tags/<tag> or tree/refs/heads/<branch>.
    const full = bits[3] === 'refs' && bits[4] !== undefined;
    if (full && (!/^(heads|tags)$/.test(bits[4]) || !bits[5])) return { text: '', error: LINK_BAD };
    ref = full ? bits[5] : bits[3];
    folder = bits.slice(full ? 6 : 4);
    if (kind === 'blob') {
      if (!folder.length) return { text: '', error: LINK_BAD };
      if (isActionFile(folder[folder.length - 1])) folder.pop();
      else if (!isWorkflowPath(folder)) return { text: '', error: LINK_FILE };
    }
  } else if (kind === 'releases' && bits[3] === 'tag' && bits[4]) {
    // A tag can have / in it: all of the rest is the tag.
    ref = bits.slice(4).join('/');
  } else if (kind === 'commit' && bits.length === 4 && bits[3]) {
    ref = bits[3];
  } else {
    return { text: '', error: LINK_BAD };
  }
  return { text: [bits[0], bits[1]].concat(folder).join('/') + '@' + (lref || ref), error: '' };
}

/**
 * Read 'owner/repo@ref' or 'owner/repo/path@ref'. A pasted "uses: ..." line or a github.com
 * link works too. Never throws.
 */
export function parseActionRef(text: unknown): ActionRef {
  const r: ActionRef = { action: '', ref: '', sub: '', owner: '', repo: '', error: '' };
  let s = cutComment(String(text == null ? '' : text).trim().replace(/^-?\s*uses:\s*/, '')).trim()
    .replace(/^(['"])(.*)\1$/, '$2');
  const fail = (msg: string): ActionRef => { r.error = msg; return r; };
  // A link from github.com: owner/repo, a folder or file at a tag or branch (tree or blob),
  // a release or a commit. The ref in the link is the version, unless @version comes after it
  // (not after a release link, where an @ is part of the tag).
  const link = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^?#]*)/i.exec(s);
  let linkError = '';
  if (link) {
    const got = fromLink(link[1]);
    if (!got.text) return fail(got.error);
    s = got.text;
    linkError = got.error;
  }
  if (!s) return fail('Add an action, ' + LIKE + '.');
  if (s.indexOf('${{') >= 0) return fail('The action cannot use ${{ }}. Type its name, ' + LIKE + '.');
  if (/^\.{0,2}\//.test(s)) return fail('Actions from a folder of your repository (./path) do not work here. Use owner/repo@version.');
  if (/^docker:/i.test(s)) return fail('Docker images do not work here. Use owner/repo@version, or Run a command.');
  const at = s.indexOf('@');
  let path = at < 0 ? s : s.slice(0, at);
  const ref = at < 0 ? '' : s.slice(at + 1);
  const parts = path.split('/');
  if (parts.length < 2 || !OWNER.test(parts[0]) || parts.slice(1).some((p) => !PART.test(p) || p === '.' || p === '..')) {
    return fail('Use owner/repo@version, ' + LIKE + '.');
  }
  if (isWorkflowPath(parts.slice(1))) {
    return fail('This is a workflow file, not an action. It works as a whole job, not as a step.');
  }
  // owner/repo/action.yml: the action is the folder the file is in.
  if (parts.length > 2 && isActionFile(parts[parts.length - 1])) {
    parts.pop();
    path = parts.join('/');
  }
  r.owner = parts[0];
  r.repo = parts[1];
  r.sub = parts.slice(2).join('/');
  r.action = path;
  r.ref = ref;
  r.error = linkError || refError(ref);
  return r;
}

/** True for a full 40-letter commit SHA in lower case. */
export function isSha(s: unknown): s is string {
  return typeof s === 'string' && SHA.test(s);
}
function seg(p: string): string {
  return p.split('/').map(encodeURIComponent).join('/');
}

/** The two places the action's metadata file can be, at one commit (or tag or branch). */
export function rawUrls(parsed: Pick<ActionRef, 'owner' | 'repo' | 'sub'> | null | undefined, sha: string): [string, string] {
  if (!parsed || !parsed.owner || !parsed.repo || refError(String(sha || ''))) throw new Error('Load needs a fine action name and commit.');
  const base = 'https://raw.githubusercontent.com/' + seg(parsed.owner) + '/' + seg(parsed.repo) + '/' + seg(sha) + '/' + (parsed.sub ? seg(parsed.sub) + '/' : '');
  return [base + 'action.yml', base + 'action.yaml'];
}

/**
 * The GitHub API address that turns a tag or branch into a commit SHA. Send it with the
 * header Accept: SHA_ACCEPT and the answer is the 40-letter SHA as plain text.
 */
export function shaUrl(parsed: Pick<ActionRef, 'owner' | 'repo' | 'ref'> | null | undefined): string {
  if (!parsed || !parsed.owner || !parsed.repo || refError(parsed.ref || '')) throw new Error('Load needs a fine action name and version.');
  return 'https://api.github.com/repos/' + seg(parsed.owner) + '/' + seg(parsed.repo) + '/commits/' + seg(parsed.ref);
}
export const SHA_ACCEPT = 'application/vnd.github.sha';

// ---------- a small YAML reader ----------
class YamlError extends Error {}
function yamlError(msg: string, line?: number): YamlError {
  return new YamlError(line == null ? msg : 'Line ' + (line + 1) + ': ' + msg);
}
const ESC: Record<string, string> = {
  '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
  ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029'
};
const HEX_LEN: Record<string, number> = { x: 2, u: 4, U: 8 };
function isBlank(line: string): boolean {
  return /^[ \t]*(#|$)/.test(line);
}
// The rest of a line after a value: nothing, spaces or a comment. Tested apart from the
// value: in one regex a long run of # could be split between the two in many ways.
function onlyComment(rest: string): boolean {
  return /^[ \t]*(#.*)?$/.test(rest);
}
function isItem(s: string): boolean {
  return /^-([ \t]|$)/.test(s);
}
function newLines(n: number): string {
  return '\n'.repeat(n);
}
// Plain values: null and true/false are read as such; everything else, numbers too, stays text.
function resolve(t: string): string | boolean | null {
  if (/^(~|null|Null|NULL|)$/.test(t)) return null;
  if (/^(true|True|TRUE|false|False|FALSE)$/.test(t)) return t.charAt(0).toLowerCase() === 't';
  return t;
}

interface Quoted {
  value: string;
  /** The line the value ends on. */
  line: number;
  /** The column after the closing quote. */
  end: number;
}
// A quoted value that starts at L[line][col]. multi: it may go on over more lines.
function readQuoted(L: string[], line: number, col: number, multi: boolean): Quoted {
  const q = L[line].charAt(col), dq = q === '"';
  let out = '', ws = '', x = col + 1;
  for (;;) {
    const s = L[line];
    if (x >= s.length) {
      // A line break inside the value: spaces at the end of the line go, and the break
      // becomes a space, or n empty lines become n new lines. In "..." a \ at the end of
      // the line joins the lines with nothing between them.
      if (!multi || line + 1 >= L.length) throw yamlError('A quoted value has no closing ' + q + '.', line);
      const joined = ws === '\\';
      ws = '';
      line++;
      let breaks = 0;
      while (line < L.length && /^[ \t]*$/.test(L[line])) { breaks++; line++; }
      if (line >= L.length) throw yamlError('A quoted value has no closing ' + q + '.', line - 1);
      out += joined || breaks ? newLines(breaks) : ' ';
      x = 0;
      while (x < L[line].length && isSpace(L[line].charAt(x))) x++;
      continue;
    }
    const c = s.charAt(x);
    if (!dq && c === "'") {
      if (s.charAt(x + 1) === "'") { out += ws + "'"; ws = ''; x += 2; continue; }
      return { value: out + ws, line, end: x + 1 };
    }
    if (dq && c === '"') return { value: out + ws, line, end: x + 1 };
    if (dq && c === '\\') {
      if (x + 1 >= s.length) { out += ws; ws = '\\'; x++; continue; }
      const e = s.charAt(x + 1);
      out += ws;
      ws = '';
      if (Object.prototype.hasOwnProperty.call(ESC, e)) { out += ESC[e]; x += 2; continue; }
      const n = Object.prototype.hasOwnProperty.call(HEX_LEN, e) ? HEX_LEN[e] : 0;
      const hex = s.slice(x + 2, x + 2 + n);
      if (!n || hex.length !== n || !/^[0-9a-fA-F]+$/.test(hex)) throw yamlError('A quoted value has an unknown \\ code.', line);
      const cp = parseInt(hex, 16);
      if (cp > 0x10ffff) throw yamlError('A quoted value has an unknown \\ code.', line);
      out += String.fromCodePoint(cp);
      x += 2 + n;
      continue;
    }
    if (isSpace(c)) { ws += c; x++; continue; }
    out += ws + c;
    ws = '';
    x++;
  }
}

function parse(text: string): YamlValue {
  const L = text.split('\n');
  let finalBreak = true, i = 0;
  const anchors = new Map<string, YamlValue>();
  if (L[L.length - 1] === '') L.pop();
  else finalBreak = false;
  // The document: after a --- line when there is one, up to the next --- or ... line.
  let k = 0;
  while (k < L.length && (isBlank(L[k]) || L[k].charAt(0) === '%')) k++;
  let from = k;
  if (k < L.length && /^---([ \t]|$)/.test(L[k])) {
    const tagged = /^---[ \t]+[!&]\S*/.exec(L[k]);
    L[k] = tagged && onlyComment(L[k].slice(tagged[0].length)) ? '' : '   ' + L[k].slice(3);
    from = k + 1;
    // %YAML and %TAG lines before the --- are not part of the document.
    for (let d0 = 0; d0 < k; d0++) L[d0] = '';
  }
  for (let e = from; e < L.length; e++) {
    if (/^(---|\.\.\.)([ \t]|$)/.test(L[e])) { L.length = e; finalBreak = true; break; }
  }
  const lineBreak = (j: number): string => (j < L.length - 1 || finalBreak ? '\n' : '');
  // The next line at or after j that is not empty or only a comment. Worked out once.
  const after = new Int32Array(L.length + 1);
  after[L.length] = L.length;
  for (let b = L.length - 1; b >= 0; b--) after[b] = isBlank(L[b]) ? after[b + 1] : b;
  const next = (j: number): number => after[Math.min(j, L.length)];
  // A list item that starts on its own line ("- a: 1") is read as if the - were a space.
  // start[j] is then the column its text starts at; -1 for other lines.
  const start = new Int32Array(L.length).fill(-1);
  function lead(j: number): number {
    if (start[j] >= 0) return start[j];
    const s = L[j];
    let x = 0;
    while (x < s.length && s.charCodeAt(x) === 32) x++;
    return x;
  }
  function noTabs(j: number): void {
    if (start[j] < 0 && /^ *\t/.test(L[j])) throw yamlError('Use spaces, not tabs, to indent.', j);
  }
  function deep(d: number): void {
    if (d > MAX_DEPTH) throw yamlError('The file is nested too deep.', i);
  }

  // A block node made of the lines below, indented more than pi. null when there is none.
  function node(pi: number, d: number): YamlValue {
    const j = next(i);
    if (j >= L.length) return null;
    noTabs(j);
    const ind = lead(j);
    if (ind <= pi) return null;
    i = j;
    return blockAt(ind, d, pi);
  }
  // The node that starts at L[i], column ind.
  function blockAt(ind: number, d: number, pi: number): YamlValue {
    deep(d);
    const s = L[i].slice(ind);
    if (isItem(s)) return seq(ind, d);
    if (keyOf(s)) return map(ind, d);
    return inline(s, pi, ind, d);
  }
  // 'name:' at the start of s: the key and the column after the :, or null.
  function keyOf(s: string): { key: string; end: number } | null {
    const c = s.charAt(0);
    if (c === '"' || c === "'") {
      let qv: Quoted;
      try { qv = readQuoted([s], 0, 0, false); } catch { return null; }
      let x = qv.end;
      while (x < s.length && isSpace(s.charAt(x))) x++;
      if (s.charAt(x) !== ':' || (x + 1 < s.length && !isSpace(s.charAt(x + 1)))) return null;
      return { key: qv.value, end: x + 1 };
    }
    if (!c || /[,\[\]{}#&*!|>%@`]/.test(c) || (/[-?:]/.test(c) && !/\S/.test(s.charAt(1)))) return null;
    for (let x = 0; x < s.length; x++) {
      const ch = s.charAt(x);
      if (ch === '#' && isSpace(s.charAt(x - 1))) return null;
      if (ch === ':' && (x + 1 === s.length || isSpace(s.charAt(x + 1)))) return { key: trimEnd(s.slice(0, x)), end: x + 1 };
    }
    return null;
  }
  function map(ind: number, d: number): YamlMap {
    const m: YamlMap = new Map();
    for (;;) {
      const j = next(i);
      if (j >= L.length) break;
      noTabs(j);
      const li = lead(j);
      if (li < ind) break;
      if (li > ind) throw yamlError('This line is indented too far.', j);
      const s = L[j].slice(ind);
      if (isItem(s)) throw yamlError('A - list line is out of place.', j);
      const key = keyOf(s);
      if (!key) throw yamlError('Expected a name: value line.', j);
      i = j;
      const rest = s.slice(key.end), t = trimStart(rest);
      let v: YamlValue;
      if (t === '' || t.charAt(0) === '#') {
        i++;
        // The value is on the lines below: indented more, or a - list at the same indent.
        const j2 = next(i);
        if (j2 < L.length && lead(j2) === ind && isItem(L[j2].slice(ind))) { i = j2; v = seq(ind, d + 1); }
        else v = node(ind, d + 1);
      } else v = inline(t, ind, ind + key.end + rest.length - t.length, d + 1);
      m.set(key.key, v);
    }
    return m;
  }
  function seq(ind: number, d: number): YamlValue[] {
    const a: YamlValue[] = [];
    for (;;) {
      const j = next(i);
      if (j >= L.length) break;
      noTabs(j);
      const li = lead(j);
      if (li < ind) break;
      if (li > ind) throw yamlError('This line is indented too far.', j);
      const s = L[j].slice(ind);
      if (!isItem(s)) break;
      i = j;
      const rest = s.slice(1), t = trimStart(rest);
      if (t === '' || t.charAt(0) === '#') { i++; a.push(node(ind, d + 1)); continue; }
      // The item starts on this line: read it as if the - were a space.
      const col = ind + 1 + rest.length - t.length;
      start[i] = col;
      a.push(blockAt(col, d + 1, ind));
    }
    return a;
  }
  // A value that starts at L[i], column col, as text s. Lines that go on with it must be
  // indented more than pi.
  function inline(s: string, pi: number, col: number, d: number): YamlValue {
    deep(d);
    let anchor: string | null = null, tag: string | null = null, m: RegExpExecArray | null;
    for (;;) {
      if ((m = /^&([^\s,\[\]{}]+)([ \t]+|$)/.exec(s))) anchor = m[1];
      else if ((m = /^(![^\s,\[\]{}]*)([ \t]+|$)/.exec(s))) tag = m[1];
      else break;
      col += m[0].length;
      s = s.slice(m[0].length);
    }
    const c = s.charAt(0);
    let v: YamlValue;
    if (s === '' || c === '#') { i++; v = node(pi, d + 1); }
    else if (c === '*') {
      m = /^\*([^\s,\[\]{}]+)/.exec(s);
      if (anchor || !m || !onlyComment(s.slice(m[0].length))) throw yamlError('This alias (*name) is not written the right way.', i);
      const name = m[1];
      if (!anchors.has(name)) throw yamlError('The alias *' + name + ' has no &' + name + ' before it.', i);
      v = anchors.get(name) as YamlValue;
      i++;
    } else if (c === '|' || c === '>') v = block(s, pi);
    else if (c === '"' || c === "'") {
      const qv = readQuoted(L, i, col, true);
      if (!onlyComment(L[qv.line].slice(qv.end))) throw yamlError('There is extra text after a quoted value.', qv.line);
      i = qv.line + 1;
      v = qv.value;
    } else if (c === '[' || c === '{') v = flow(col, d);
    else {
      if (/^[,\]}%@`]/.test(s) || /^[-?:]([ \t]|$)/.test(s)) throw yamlError('A value cannot start with ' + c + ' here. Put it in quotes.', i);
      const raw = plain(s, pi);
      v = tag === '!!str' ? raw : resolve(raw);
    }
    if (tag === '!!str' && (v === null || typeof v === 'boolean')) v = v === null ? '' : String(v);
    if (anchor) anchors.set(anchor, v);
    return v;
  }
  function plainPart(t: string, j: number): { text: string; comment: boolean } {
    const m = /[ \t]#/.exec(t), text = trimEnd(m ? t.slice(0, m.index) : t);
    if (/:([ \t]|$)/.test(text)) throw yamlError('A value cannot hold ": " unless it is in quotes.', j);
    return { text, comment: !!m };
  }
  function plain(s: string, pi: number): string {
    const first = plainPart(s, i);
    let out = first.text, last = i, breaks = 0;
    if (!first.comment) {
      for (let j = i + 1; j < L.length; j++) {
        const line = L[j];
        if (/^[ \t]*$/.test(line)) { breaks++; continue; }
        const t = trimStart(line);
        if (lead(j) <= pi || t.charAt(0) === '#') break;
        const part = plainPart(t, j);
        out += breaks ? newLines(breaks) : ' ';
        out += part.text;
        breaks = 0;
        last = j;
        if (part.comment) break;
      }
    }
    i = last + 1;
    return out;
  }
  // A | or > block. Its lines are indented more than pi.
  function block(s: string, pi: number): string {
    const m = /^([|>])(?:([-+])?([1-9])?|([1-9])([-+]))[ \t]*(#.*)?$/.exec(s);
    if (!m) throw yamlError('This | or > line has extra text after it.', i);
    const folded = m[1] === '>', chomp = m[2] || m[5] || '', step = +(m[3] || m[4] || 0);
    const min = Math.max(pi + 1, 1);
    let ci: number, j = i + 1;
    if (step) ci = Math.max(pi, 0) + step;
    else {
      // The first line with text sets the indent; empty lines before it count too.
      let most = 0;
      for (let a = j; a < L.length; a++) {
        const sp = lead(a);
        most = Math.max(most, sp);
        if (sp < L[a].length) break;
      }
      ci = Math.max(min, most);
    }
    // A line of text has more than ci characters and at least ci spaces in front. An empty
    // line has only spaces, at most ci of them. Any other line ends the block.
    const textAt = (x: number): boolean => x < L.length && lead(x) >= ci && L[x].length > ci;
    const blankAt = (x: number): boolean => x < L.length && L[x].length <= ci && lead(x) === L[x].length;
    const chunks: string[] = [];
    let br = '', breaks = '';
    // Empty lines before the first line of text.
    while (blankAt(j)) { breaks += lineBreak(j); j++; }
    while (j < L.length && textAt(j)) {
      chunks.push(breaks);
      const txt = L[j].slice(ci), nonSpace = !isSpace(txt.charAt(0));
      chunks.push(txt);
      br = lineBreak(j);
      j++;
      breaks = '';
      while (blankAt(j)) { breaks += lineBreak(j); j++; }
      if (j < L.length && textAt(j)) {
        if (folded && br === '\n' && nonSpace && !isSpace(L[j].charAt(ci))) { if (!breaks) chunks.push(' '); }
        else chunks.push(br);
      } else break;
    }
    if (chomp !== '-') chunks.push(br);
    if (chomp === '+') chunks.push(breaks);
    i = j;
    return chunks.join('');
  }
  // [ ... ] or { ... }, maybe over more lines, starting at L[i], column col.
  function flow(col: number, d: number): YamlValue {
    let line = i, x = col;
    const peek = (): string => (x < L[line].length ? L[line].charAt(x) : line + 1 < L.length ? '\n' : '');
    const adv = (): void => { if (x < L[line].length) x++; else { line++; x = 0; } };
    function ws(): void {
      for (;;) {
        const c = peek();
        if (c === ' ' || c === '\t' || c === '\n') adv();
        else if (c === '#' && (x === 0 || isSpace(L[line].charAt(x - 1)))) x = L[line].length;
        else return;
      }
    }
    function value(dd: number): YamlValue {
      deep(dd);
      ws();
      const c = peek();
      let m: RegExpExecArray | null;
      if (c === '') throw yamlError('A [ or { has no closing ] or }.', line);
      if (c === '[') {
        adv();
        const a: YamlValue[] = [];
        for (;;) {
          ws();
          if (peek() === ']') { adv(); return a; }
          let v = value(dd + 1);
          ws();
          if (peek() === ':') {
            adv();
            ws();
            const pm: YamlMap = new Map();
            const p = peek();
            pm.set(keyText(v), p === ',' || p === ']' ? null : value(dd + 1));
            v = pm;
            ws();
          }
          a.push(v);
          if (peek() === ',') adv();
          else if (peek() === ']') { adv(); return a; }
          else throw yamlError('Expected , or ] in a [ ] list.', line);
        }
      }
      if (c === '{') {
        adv();
        const mm: YamlMap = new Map();
        for (;;) {
          ws();
          if (peek() === '}') { adv(); return mm; }
          const key = value(dd + 1);
          let val: YamlValue = null;
          ws();
          if (peek() === ':') {
            adv();
            ws();
            const p = peek();
            if (p !== ',' && p !== '}') val = value(dd + 1);
            ws();
          }
          mm.set(keyText(key), val);
          if (peek() === ',') adv();
          else if (peek() === '}') { adv(); return mm; }
          else throw yamlError('Expected , or } in a { } map.', line);
        }
      }
      if (c === '"' || c === "'") {
        const qv = readQuoted(L, line, x, true);
        line = qv.line;
        x = qv.end;
        return qv.value;
      }
      if (c === '*') {
        m = /^\*([^\s,\[\]{}]+)/.exec(L[line].slice(x));
        if (!m || !anchors.has(m[1])) throw yamlError('This alias (*name) has no &name before it.', line);
        x += m[0].length;
        return anchors.get(m[1]) as YamlValue;
      }
      if (c === '&' || c === '!') {
        m = /^[&!][^\s,\[\]{}]*/.exec(L[line].slice(x)) as RegExpExecArray;
        x += m[0].length;
        const v2 = value(dd + 1);
        if (c === '&') anchors.set(m[0].slice(1), v2);
        return v2;
      }
      if (c === ',' || c === ']' || c === '}') throw yamlError('A [ ] list or { } map has an empty item.', line);
      // A plain value: up to , [ ] { } or ": " or " #", maybe over more lines.
      let out = '', sep = '';
      for (;;) {
        const n = plainEnd(L[line], x);
        if (n > x) { out += (out ? sep : '') + L[line].slice(x, n); x = n; }
        // Look past spaces and line breaks: does the value go on?
        const sl = line, sx = x;
        let nl = 0;
        for (let p = peek(); p === ' ' || p === '\t' || p === '\n'; p = peek()) { if (p === '\n') nl++; adv(); }
        const c3 = peek();
        if (!nl || c3 === '' || /[,\[\]{}#]/.test(c3) || (c3 === ':' && stops(L[line], x))) { line = sl; x = sx; break; }
        sep = nl > 1 ? newLines(nl - 1) : ' ';
      }
      return resolve(out);
    }
    const v = value(d);
    if (!onlyComment(L[line].slice(x))) throw yamlError('There is extra text after a ] or }.', line);
    i = line + 1;
    return v;
  }
  // A : that ends a plain value in [ ] or { }: one followed by a space, a [ ] { } , or the line end.
  function stops(t: string, x: number): boolean {
    return x + 1 >= t.length || /[\s,\[\]{}]/.test(t.charAt(x + 1));
  }
  // Where a plain value in [ ] or { } that starts at column x of line t ends on that line.
  // Spaces at its end are not part of it.
  function plainEnd(t: string, x: number): number {
    let end = x;
    for (; x < t.length; x++) {
      const c = t.charAt(x);
      if (c === ',' || c === '[' || c === ']' || c === '{' || c === '}' || (c === ':' && stops(t, x))) break;
      if (isSpace(c)) {
        let y = x;
        while (y < t.length && isSpace(t.charAt(y))) y++;
        if (t.charAt(y) === '#') break;
        x = y - 1;
        continue;
      }
      end = x + 1;
    }
    return end;
  }
  function keyText(k: YamlValue): string {
    return k == null ? '' : typeof k === 'string' ? k : typeof k === 'boolean' ? String(k) : '';
  }

  const doc = node(-1, 0), left = next(i);
  if (left < L.length) throw yamlError('This line is out of place.', left);
  return doc;
}

function textOf(v: YamlValue | undefined): string {
  return typeof v === 'string' ? v : typeof v === 'boolean' ? String(v) : '';
}
// Set a key on a plain object, also a key such as __proto__.
function put<T>(o: Record<string, T>, k: string, v: T): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}
const BAD_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x84\x86-\x9f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(^|[^\ud800-\udbff])[\udc00-\udfff]/;

/**
 * Read an action.yml. inputs and outputs are in the order of the file. Throws an Error with a
 * short message when the file cannot be read.
 */
export function parseActionYaml(text: unknown): ActionMeta {
  let doc: YamlValue;
  try {
    let s = String(text == null ? '' : text);
    if (s.length > MAX_TEXT) throw yamlError('The file is too big for an action.yml.');
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    s = s.replace(/\r\n?/g, '\n');
    const bad = BAD_CHARS.exec(s);
    if (bad) throw yamlError('The file has characters that YAML does not allow.', s.slice(0, bad.index).split('\n').length - 1);
    doc = parse(s);
  } catch (e) {
    if (e instanceof YamlError) throw new Error(e.message);
    throw new Error('The builder cannot read this file.');
  }
  if (doc == null) throw new Error('The file is empty.');
  if (!(doc instanceof Map)) throw new Error('This is not an action.yml file: it has no name: value lines.');
  const runs = doc.get('runs');
  if (!(runs instanceof Map)) throw new Error('This file has no runs: part, so it is not an action.');
  const res: ActionMeta = {
    name: textOf(doc.get('name')), description: textOf(doc.get('description')), using: textOf(runs.get('using')),
    inputs: {}, outputs: {}
  };
  const inputs = doc.get('inputs'), outputs = doc.get('outputs');
  if (inputs instanceof Map) {
    inputs.forEach((v, k) => {
      const o = v instanceof Map ? v : new Map<string, YamlValue>(), req = o.get('required');
      put(res.inputs, k, {
        description: textOf(o.get('description')),
        required: req === true || (typeof req === 'string' && req.trim().toLowerCase() === 'true'),
        default: textOf(o.get('default')),
        deprecated: textOf(o.get('deprecationMessage'))
      });
    });
  }
  if (outputs instanceof Map) {
    outputs.forEach((v, k) => { put(res.outputs, k, { description: textOf(v instanceof Map ? v.get('description') : null) }); });
  }
  return res;
}
