// The changes behind the Fix buttons. Each one changes only its own place in the text, so
// comments and layout stay as they are.
import { SHA_ACCEPT, shaUrl } from '../builder/core/action-meta.ts';
import { TIME_LIMIT } from '../builder/core/limits.ts';
import { commentWord, isPinned } from './parse.ts';
import type { Entry, Step, Text, Workflow } from './parse.ts';
import { quotesAt } from './shell.ts';
import type { YAMLMap } from 'yaml';
import { findExprs } from './taint.ts';

export interface Edit { from: number; to: number; text: string }
export interface Fix {
  label: string;
  // The workflow still does the same work after it.
  safe: boolean;
  // What to look at after the fix.
  note?: string;
  edits: Edit[];
  // The commit to look up first. edits are then made by pinEdits().
  pin?: Pin;
}
export interface Pin { owner: string; repo: string; ref: string; at: number; to: number; comment: 'add' | 'has' | 'none' | 'lost'; end?: number }

// ---------- changing the text ----------
export function clash(a: Edit, b: Edit): boolean {
  return a.from === b.from || (a.from < b.to && b.from < a.to);
}
export function applyEdits(text: string, edits: readonly Edit[]): string {
  const list = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
  let out = '', at = 0;
  for (const e of list) {
    if (e.from < at || e.to > text.length) throw new Error('These changes do not fit together.');
    out += text.slice(at, e.from) + e.text;
    at = e.to;
  }
  return out + text.slice(at);
}

// The lines of the new text where the changes are, each once, in order.
export function changedLines(text: string, edits: readonly Edit[]): number[] {
  const list = [...edits].sort((a, b) => a.from - b.from || a.to - b.to), lines = new Set<number>();
  const count = (s: string): number => { let n = 0; for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) n++; return n; };
  let line = 1, at = 0;
  for (const e of list) {
    line += count(text.slice(at, e.from));
    // New lines behind a line start with a line break: the change is on the next line.
    lines.add(line + (e.text.startsWith('\n') ? 1 : 0));
    line += count(e.text);
    at = e.to;
  }
  return [...lines];
}

const pad = (n: number): string => ' '.repeat(n);
function column(wf: Workflow, at: number): number { return at - wf.lineStart(at); }
// The first place of the comment lines right above, when the key starts its line.
function aboveComments(wf: Workflow, at: number): number {
  const col = column(wf, at);
  let start = wf.lineStart(at);
  if (wf.text.slice(start, at).trim()) return at;
  while (start > 0) {
    const up = wf.lineStart(start - 1), line = wf.text.slice(up, start - 1);
    if (!line.startsWith(pad(col) + '#')) break;
    start = up;
  }
  return start + col;
}
// New lines in front of a key. null for a map written on one line, like { a: 1 }.
export function linesBefore(wf: Workflow, map: YAMLMap, key: Entry | undefined, lines: string[], gap = false): Edit | null {
  if (map.flow || !key) return null;
  const at = aboveComments(wf, key.from), sp = pad(column(wf, key.from));
  return { from: at, to: at, text: lines.map((l) => l + '\n').join(sp) + (gap ? '\n' : '') + sp };
}
// New lines under the line where a value ends.
function linesAfter(wf: Workflow, at: number, col: number, lines: string[]): Edit {
  const end = wf.lineEnd(at);
  return { from: end, to: end, text: lines.map((l) => '\n' + pad(col) + l).join('') };
}
// Can this value be put in another place's stead without breaking the line?
function plainText(t: Text): boolean { return t.node.type === 'PLAIN' || t.node.type === 'QUOTE_SINGLE' || t.node.type === 'QUOTE_DOUBLE'; }

// ---------- pin an action ----------
export function pinFix(wf: Workflow, uses: Text, owner: string, repo: string, ref: string): Fix | null {
  const raw = wf.text.slice(uses.from, uses.to), at = raw.lastIndexOf('@' + ref);
  if (at < 0 || !plainText(uses)) return null;
  const rest = wf.text.slice(uses.to, wf.lineEnd(uses.to));
  const from = uses.from + at + 1, start = wf.lineStart(uses.from);
  // Inside { } or [ ] the comment goes to the end of the line, when nothing there is still open.
  const inside = /^([^#'"]*(?:(?:'[^'#]*'|"[^"\\#]*")[^#'"]*)*[,}\]])\s*(\s#.*)?$/.exec(rest), alone = (wf.text.slice(start, wf.lineEnd(uses.to)).match(/\buses['"]?\s*:/g) ?? []).length === 1;
  const later = inside && alone && uses.to + inside[1]!.length;
  return {
    label: 'Pin it', safe: true, edits: [],
    pin: { owner, repo, ref, at: from, to: uses.to, comment: !rest.trim() ? 'add' : /^\s+#/.test(rest) ? (commentWord(wf, uses.to) === ref ? 'none' : 'has') : later ? 'add' : 'lost', ...(later ? { end: later } : {}) },
  };
}
export function pinEdits(pin: Pin, sha: string): Edit[] {
  const edits: Edit[] = [{ from: pin.at, to: pin.at + pin.ref.length, text: sha }];
  if (pin.comment === 'none' || pin.comment === 'lost') return edits;
  // Next to the ref when there are no closing quotes between them, so the two are one change.
  if (pin.end !== undefined) edits.push({ from: pin.end, to: pin.end, text: ' # ' + pin.ref });
  else if (pin.at + pin.ref.length === pin.to) edits[0]!.text += ' # ' + pin.ref;
  else edits.push({ from: pin.to, to: pin.to, text: ' # ' + pin.ref });
  return edits;
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;
export class LookupError extends Error {
  // More lookups will fail too.
  stop: boolean;
  constructor(message: string, stop = false) { super(message); this.name = 'LookupError'; this.stop = stop; }
}
const NO_NET = 'Could not reach GitHub. Check your connection and try again.';

export function limitText(res: Response): string {
  const at = Number(res.headers.get('x-ratelimit-reset')), d = new Date(at * 1000);
  const when = at > 0 ? 'Try again after ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + '.' : 'Try again later.';
  return 'GitHub allows only a few lookups an hour without a login, and they are used up. ' + when;
}
export function isLimit(res: Response): boolean {
  return res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
}

// Finds the commit of a tag or branch. Answers are kept, so the same action is asked for once.
export function createLookup(get: FetchFn, timeLimit = 15000): (pin: Pick<Pin, 'owner' | 'repo' | 'ref'>) => Promise<string> {
  const kept = new Map<string, Promise<string>>();
  const ask = async (pin: Pick<Pin, 'owner' | 'repo' | 'ref'>): Promise<string> => {
    let address: string;
    try { address = shaUrl(pin); } catch { throw new LookupError('"' + pin.ref + '" is not a tag, branch or commit.'); }
    const name = pin.owner + '/' + pin.repo + '@' + pin.ref;
    let res: Response, text: string;
    try {
      res = await get(address, { headers: { Accept: SHA_ACCEPT }, signal: AbortSignal.timeout(timeLimit) });
      text = await res.text();
    } catch { throw new LookupError(NO_NET, true); }
    if (isLimit(res)) throw new LookupError(limitText(res), true);
    if (res.status === 404 || res.status === 422) throw new LookupError('GitHub has no public ' + name + '.');
    const sha = text.trim().toLowerCase();
    if (!res.ok || !isPinned(sha)) throw new LookupError('GitHub sent no commit for ' + name + '. Try again later.');
    return sha;
  };
  return (pin) => {
    const key = (pin.owner + '/' + pin.repo).toLowerCase() + '@' + pin.ref;
    let p = kept.get(key);
    if (!p) {
      p = ask(pin);
      kept.set(key, p);
      p.catch(() => kept.delete(key));
    }
    return p;
  };
}

// ---------- move ${{ }} out of a script, into env: ----------
function envName(body: string, taken: ReadonlySet<string>): string {
  const bits = body.replace(/\[\s*'([^']*)'\s*\]/g, '.$1').split(/[^A-Za-z0-9_-]+/).filter((x) => /[A-Za-z]/.test(x)).map((x) => x.replace(/-/g, '_').toUpperCase());
  const path = /^[\w.\-\s[\]'*]+$/.test(body);
  let name = !path ? 'VALUE' : bits.length > 2 && /^(?:TITLE|BODY|NAME|EMAIL|MESSAGE|REF|LABEL)$/.test(bits[bits.length - 1]!) ? bits.slice(-2).join('_') : bits[bits.length - 1] ?? 'VALUE';
  name = name.replace(/^(?=\d)/, '_').slice(0, 60);
  // GitHub keeps these names for itself.
  if (/^(?:GITHUB|RUNNER)_/.test(name) || /^(?:PATH|HOME|CI|SHELL|USER|IFS|ENV)$/.test(name)) name = 'MY_' + name;
  let out = name;
  for (let i = 2; taken.has(out); i++) out = name + '_' + i;
  return out;
}
export type ShellKind = 'bash' | 'other';

// want: which expressions to move. known: the env names a step can use, with their values.
// null when the change is not a simple one: a person has to do it.
export function envFix(wf: Workflow, step: Step, script: Text, lang: ShellKind | 'js', want: (body: string) => boolean, known: ReadonlyMap<string, string>): Fix | null {
  if (lang === 'other' || step.map.flow) return null;
  const inText = findExprs(script.value).filter((e) => want(e.body));
  const raw = wf.text.slice(script.from, script.to), inRaw = findExprs(raw).filter((e) => want(e.body));
  if (!inText.length || inText.length !== inRaw.length) return null;
  const quoted = script.node.type;
  if (quoted === 'PLAIN' && inRaw[0]!.from === 0) return null;
  // Only text that already shows its quotes the same way in the file.
  const esc = (s: string): string => quoted === 'QUOTE_SINGLE' ? s.replace(/'/g, "''") : quoted === 'QUOTE_DOUBLE' ? s.replace(/"/g, '\\"') : s;

  const quotes = lang === 'js' ? [] : quotesAt(script.value, inText.map((e) => e.from));
  if (quotes.includes('odd')) return null;
  // The text is handed to another program that reads it as code again.
  if (lang === 'bash' && /(?:^|[\s;&|(])(?:eval|ssh|awk|sed|jq|perl|(?:ba|z|da)?sh\s+-\w*c|(?:python[\d.]*|node|ruby|php)\s+-\w*[ce])(?:\s|$)/.test(script.value)) return null;

  const names = new Map<string, string>(), taken = new Set<string>(known.keys()), fresh: [string, string][] = [];
  const byValue = new Map<string, string>();
  for (const [k, v] of known) byValue.set(v.replace(/\s+/g, ''), k);
  for (const m of script.value.matchAll(/\$\{?([A-Za-z_]\w*)/g)) taken.add(m[1]!);
  for (const e of inText) {
    if (names.has(e.body)) continue;
    const direct = /^env\.([A-Za-z_]\w*)$/.exec(e.body)?.[1];
    const had = direct && known.has(direct) ? direct : byValue.get('${{' + e.body.replace(/\s+/g, '') + '}}');
    if (had) { names.set(e.body, had); continue; }
    const name = envName(e.body, taken);
    taken.add(name);
    names.set(e.body, name);
    fresh.push([name, e.body]);
  }
  const edits: Edit[] = [];
  for (let i = 0; i < inRaw.length; i++) {
    const r = inRaw[i]!, t = inText[i]!, name = names.get(t.body)!;
    let from = script.from + r.from, to = script.from + r.to, text: string;
    if (lang === 'js') {
      const before = script.value[t.from - 1] ?? '', after = script.value[t.to] ?? '';
      if (before && before === after && /['"`]/.test(before) && /^(?:PLAIN|BLOCK)/.test(quoted ?? '')) { from--; to++; text = 'process.env.' + name; } else return null;
    } else text = esc(quotes[i] === '"' ? '${' + name + '}' : quotes[i] === "'" ? '\'"${' + name + '}"\'' : '"${' + name + '}"');
    edits.push({ from, to, text });
  }
  if (fresh.length) {
    const lines = fresh.map(([k, body]) => k + ': ${{ ' + body.replace(/\s*\n\s*/g, ' ') + ' }}');
    // A plain value cannot hold these.
    if (lines.some((l) => /: .*: | #/.test(l))) return null;
    const env = wf.get(step.map, 'env');
    let put: Edit | null;
    if (env) {
      const m = env.value;
      if (!wf.isMap(m) || m.flow) return null;
      put = linesBefore(wf, m, wf.entries(m)[0], lines);
    } else {
      const key = wf.get(step.map, lang === 'js' ? 'uses' : 'run');
      put = linesBefore(wf, step.map, key, ['env:', ...lines.map((l) => '  ' + l)]);
    }
    if (!put) return null;
    edits.push(put);
  }
  return { label: 'Move it to env', safe: true, edits };
}

// ---------- small ones ----------
export function renameFix(e: Entry, to: string): Fix {
  return { label: 'Change to ' + to, safe: false, edits: [{ from: e.from, to: e.to, text: to }] };
}

export function noCredentialsFix(wf: Workflow, step: Step): Fix | null {
  if (!step.uses || step.map.flow) return null;
  const note = 'If a later step uses git to push, or to get a private repo, it will need the token.';
  const w = wf.get(step.map, 'with'), line = 'persist-credentials: false';
  if (!w) {
    const uses = wf.get(step.map, 'uses')!;
    return { label: 'Drop the token', safe: false, note, edits: [linesAfter(wf, step.uses.to, column(wf, uses.from), ['with:', '  ' + line])] };
  }
  const old = wf.get(w.value, 'persist-credentials'), t = old ? wf.textOf(old.value) : null;
  if (old) return t && plainText(t) && t.from < t.to ? { label: 'Drop the token', safe: false, note, edits: [{ from: t.from, to: t.to, text: 'false' }] } : null;
  if (!wf.isMap(w.value)) return null;
  const put = linesBefore(wf, w.value, wf.entries(w.value)[0], [line]);
  return put && { label: 'Drop the token', safe: false, note, edits: [put] };
}

export function timeoutFix(wf: Workflow, map: YAMLMap): Fix | null {
  const put = linesBefore(wf, map, wf.get(map, 'steps'), ['timeout-minutes: ' + TIME_LIMIT]);
  return put && { label: 'Add a limit', safe: false, note: 'It stops the job after ' + TIME_LIMIT + ' minutes. Use a bigger number if your job can take longer.', edits: [put] };
}

export function concurrencyFix(wf: Workflow): Fix | null {
  const put = wf.root && linesBefore(wf, wf.root, wf.get(wf.root, 'jobs'), ['concurrency:', '  group: ${{ github.workflow }}-${{ github.ref }}', '  cancel-in-progress: false'], true);
  return put && { label: 'Run one at a time', safe: false, note: 'GitHub keeps one waiting run for each branch or tag. A newer one takes the place of the one that waits.', edits: [put] };
}

// Puts another value in the place of a plain one.
export function valueFix(t: Text, to: string, label: string, note: string): Fix | null {
  return plainText(t) && t.from < t.to ? { label, safe: false, note, edits: [{ from: t.from, to: t.to, text: to }] } : null;
}

// Makes a job wait for other jobs.
export function needsFix(wf: Workflow, map: YAMLMap, ids: string[], safe: boolean): Fix | null {
  if (ids.some((x) => !/^[A-Za-z_][\w-]*$/.test(x))) return null;
  const had = wf.get(map, 'needs'), label = 'Wait for ' + (ids.length === 1 ? ids[0]! : 'the tests');
  if (!had) {
    const put = linesBefore(wf, map, wf.get(map, 'runs-on') ?? wf.get(map, 'uses') ?? wf.entries(map)[0], ['needs: ' + (ids.length === 1 ? ids[0] : '[' + ids.join(', ') + ']')]);
    return put && { label, safe, edits: [put] };
  }
  const one = had.value ? wf.textOf(had.value) : null;
  if (one && plainText(one) && one.from < one.to) return { label, safe, edits: [{ from: one.from, to: one.to, text: '[' + [one.value, ...ids].join(', ') + ']' }] };
  const last = wf.items(had.value).at(-1), t = last ? wf.textOf(last) : null, seq = wf.real(had.value) as { flow?: boolean } | null;
  if (!t || seq !== had.value) return null;
  if (seq?.flow) return { label, safe, edits: [{ from: t.to, to: t.to, text: ', ' + ids.join(', ') }] };
  const dash = wf.text.lastIndexOf('-', t.from);
  return { label, safe, edits: [linesAfter(wf, t.to, column(wf, dash), ids.map((x) => '- ' + x))] };
}

export function permissionLines(scopes: ReadonlyMap<string, string>): string[] {
  return ['permissions:', ...[...scopes].map(([k, v]) => '  ' + k + ': ' + v)];
}
// Puts a permissions block in a map, or in the place of the one that is there.
export function permissionEdit(wf: Workflow, map: YAMLMap, before: string, scopes: ReadonlyMap<string, string>, gap: boolean): Edit | null {
  const had = wf.get(map, 'permissions'), lines = permissionLines(scopes);
  if (!had) return linesBefore(wf, map, wf.get(map, before) ?? wf.entries(map)[0], lines, gap);
  const t = wf.textOf(had.value);
  if (map.flow || !t || !plainText(t)) return null;
  const sp = pad(column(wf, had.from));
  // A comment behind write-all stays on the line of the key.
  const rest = wf.text.slice(t.to, wf.lineEnd(t.to)), colon = wf.text.lastIndexOf(':', t.from) + 1;
  return { from: colon, to: wf.lineEnd(t.to), text: (rest.trim() ? ' ' + rest.trim() : '') + '\n' + sp + lines.slice(1).join('\n' + sp) };
}
