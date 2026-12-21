// Finds the places where a script prints a secret. It follows a secret from command to command and
// through names, but only in one step. What it cannot follow is left out.
import { base, OFF, readScript } from './shell.ts';
import type { Cmd, Script } from './shell.ts';
import { findExprs } from './taint.ts';

// 1: the exact text of a secret, which GitHub hides. 2: another form of it, which GitHub can miss.
export type Level = 0 | 1 | 2;
// at and piece: the place in the script. how: by its name, all variables at once, or by set -x.
// place: where the text can be read.
export interface Leak { at: number; piece: string; level: Level; how: 'text' | 'all' | 'trace'; place: 'log' | 'summary' }
export interface Hidden {
  // Does this ${{ }} give the text of a secret?
  expr(body: string): Level;
  // The names that hold a secret when the step starts.
  env: ReadonlyMap<string, Level>;
}
// unsure: places in the script that this page cannot tell. later: names for the next steps, from $GITHUB_ENV.
export interface Output { leaks: Leak[]; unsure: { at: number; piece: string }[]; later: ReadonlyMap<string, Level> }

const MAX_DEPTH = 4, MAX_LEAKS = 100, MAX_ARGS = 2000;
const most = (...all: Level[]): Level => Math.max(0, ...all) as Level;

const SAYS = /^(?:echo|printf|Write-Host|Write-Output|Write-Warning|Write-Error|Write-Information)$/;
// These give their input, or parts of it, as it is.
const SAME = /^(?:cat|tee|sort|uniq|head|tail|grep|egrep|fgrep|rg|nl|more|less|column|tac|paste|strings)$/;
const CHANGES = /^(?:base64|base32|basenc|xxd|od|hexdump|rev|cut|tr|sed|awk|gawk|mawk|fold|fmt|jq|yq|uuencode)$/;
const GREP = /^(?:[ef]?grep|rg)$/;
const SUMMARY = /^\$\{?GITHUB_STEP_SUMMARY\}?$/;
const ENV_FILE = /^\$(?:env:)?\{?GITHUB_ENV\}?$/i;
const DECLARES = /^(?:export|local|declare|typeset|readonly)$/;
const NAME = /\$(?:env:([A-Za-z_]\w*)|\{(?:env:)?([A-Za-z_]\w*)([^}]*)\}?|([A-Za-z_]\w*))|%([A-Za-z_]\w*)%/gi;

// What flows from one command to the next. names: the variables, when it is a list of them.
interface Flow { level: Level; names: string[] | null; at: number; piece: string }
const NOTHING: Flow = { level: 0, names: null, at: 0, piece: '' };

class Reader {
  leaks: Leak[] = [];
  unsure: Output['unsure'] = [];
  later = new Map<string, Level>();
  private vars = new Map<string, Level>();
  private files = new Map<string, Level>();
  private hidden: Hidden;
  private loose: boolean;
  constructor(hidden: Hidden, loose: boolean) {
    this.hidden = hidden;
    this.loose = loose;
    for (const [k, v] of hidden.env) this.vars.set(this.key(k), v);
  }
  // PowerShell and cmd do not look at the case of a name.
  key(name: string): string { return this.loose ? name.toLowerCase() : name; }
  setVar(name: string, level: Level): void { this.vars.set(this.key(name), level); }
  get(name: string): Level { return this.vars.get(this.key(name)) ?? 0; }

  // How a word shows a secret, and where in the word.
  word(word: string, live = word, depth = 0): { level: Level; piece: string } {
    let level: Level = 0, piece = '';
    const see = (v: Level, p: string): void => { if (v > level) { level = v; piece = p; } };
    if (word.includes('${{')) for (const e of findExprs(word)) see(this.hidden.expr(e.body), word.slice(e.from, e.to));
    for (const m of live.replace(/\$\{\{[\s\S]*?\}\}/g, (x) => ' '.repeat(x.length)).matchAll(NAME)) {
      const name = m[1] ?? m[2] ?? m[4] ?? m[5]!, rest = m[3] ?? '', had = this.get(name);
      if (m[5] && !this.loose) continue;
      if (m[1] && /^\.Length\b/i.test(live.slice(m.index + m[0].length))) continue;
      // ${T:+yes} gives only the text behind the sign.
      const other = /^:?[-+=?]/.exec(rest)?.[0];
      if (!rest || (other && !other.endsWith('+'))) see(had, m[0]);
      else if (!other && had) see(2, m[0]);
      if (other && depth < MAX_DEPTH) see(this.word(rest.slice(other.length), rest.slice(other.length), depth + 1).level, m[0]);
    }
    return { level, piece };
  }

  // Reads one script. Gives what it prints; only the first level goes to the log.
  run(script: Script, shift: number | null, depth: number, traced = false): Flow {
    const { cmds, puts } = script, input = new Map<number, Flow>(), words = new Map<number, Flow>(), all: Flow[] = [];
    const inside = new Map<number, number[]>(), done = new Set<number>();
    cmds.forEach((c, i) => { if (c.host < 0) return; const had = inside.get(c.host); if (had) had.push(i); else inside.set(c.host, [i]); });
    let p = 0, trace = traced, told = false;
    const join = (map: Map<number, Flow>, i: number, f: Flow): void => { if (f.level > (map.get(i)?.level ?? 0)) map.set(i, f); };
    const subs = (list: string[]): Flow => {
      let got = NOTHING;
      if (depth < MAX_DEPTH) for (const s of list) { const f = this.run(readScript(s), null, depth + 1); if (f.level > got.level) got = f; }
      return got;
    };
    const say = (f: Flow, at: number, how: Leak['how'], place: Leak['place'] = 'log'): void => {
      if (!f.level) return;
      all.push(f);
      if (shift !== null && this.leaks.length < MAX_LEAKS) this.leaks.push({ at: at + shift, piece: f.piece, level: f.level, how, place });
    };
    const put = (upTo: number): void => {
      for (; p < puts.length && puts[p]!.before <= upTo; p++) {
        const { name, word, live, subs: more } = puts[p]!, got = this.word(word, live);
        this.setVar(name, most(got.level, more.length ? subs(more).level : 0));
      }
    };
    const visit = (i: number, level = 0): void => {
      if (done.has(i)) return;
      done.add(i);
      put(i);
      const c = cmds[i]!;
      if (level < 50) for (const k of inside.get(i) ?? []) visit(k, level + 1);
      const cmd = base(c.words[0]!);
      if (cmd === 'set' && c.words.length > 1) {
        const flag = c.words.slice(1).join(' ');
        if (/(?:^|\s)-(?:[a-z]*x|[a-z]*o xtrace)/.test(flag)) trace = true;
        else if (/(?:^|\s)\+(?:[a-z]*x|[a-z]*o xtrace)/.test(flag)) trace = false;
        return;
      }
      if (trace && !told) {
        const got = this.best(c);
        if (got.level) { told = true; say({ ...got, names: null, at: c.at }, c.at, 'trace'); }
      }
      const added = SAYS.test(cmd) ? /^::add-mask::(?:\$\{?([A-Za-z_]\w*)\}?)?/.exec(c.live[1] ?? '') : null;
      if (added) { if (added[1]) this.setVar(added[1], most(0, Math.min(1, this.get(added[1])) as Level)); return; }
      const out = this.output(c, input.get(i) ?? NOTHING, words.get(i) ?? NOTHING, subs(c.subs));
      if (!out.level) return;
      const file = cmd === 'tee' ? c.words.slice(1).filter((w) => !w.startsWith('-')) : [];
      for (const f of [...file, c.to]) if (f) this.files.set(tidy(f), most(out.level, this.files.get(tidy(f)) ?? 0));
      const next = ENV_FILE.test(c.to) ? /^([A-Za-z_]\w*)=/.exec(c.words.slice(1).find((w) => !w.startsWith('-')) ?? '')?.[1] : undefined;
      if (next) this.later.set(next, out.level);
      const named = !!c.gives && (c.host < 0 || DECLARES.test(cmds[c.host]!.words[0]!));
      if (SUMMARY.test(c.to) || file.some((f) => SUMMARY.test(f))) say(out, out.at || c.at, out.names ? 'all' : 'text', 'summary');
      if (c.into >= 0 && !c.to) join(input, c.into, out);
      else if (c.to) return;
      else if (named) this.setVar(c.gives, most(out.level, this.get(c.gives)));
      else if (c.host >= 0) join(words, c.host, out);
      else if (!c.piped) say(out, out.at || c.at, out.names ? 'all' : 'text');
    };
    for (let i = 0; i < cmds.length; i++) visit(i);
    put(cmds.length);
    return all.reduce((a, b) => (b.level > a.level ? b : a), NOTHING);
  }

  private best(c: Cmd): { level: Level; piece: string } {
    let got: { level: Level; piece: string } = { level: 0, piece: '' };
    c.words.forEach((w, i) => { const x = this.word(w, c.live[i]); if (x.level > got.level) got = x; });
    return got;
  }

  // What a command prints. input: from the command before it. words: from a $( ) in its words.
  private output(c: Cmd, input: Flow, words: Flow, subs: Flow): Flow {
    const cmd = base(c.words[0]!), args = c.words.slice(1), flags = args.filter((a) => a.startsWith('-')).join(' '), plain = args.filter((a) => !a.startsWith('-'));
    const own = (level: Level, piece: string): Flow => ({ level, piece, names: null, at: c.at });
    if (SAYS.test(cmd)) {
      const got = this.best(c), more = [words, subs].reduce((a, b) => (b.level > a.level ? b : a));
      let level = most(got.level, more.level);
      if (level && cmd === 'printf' && /%[-\d]*\.\d+s|%q/.test(args[0] ?? '')) level = 2;
      return own(level, got.level >= more.level ? got.piece : more.piece);
    }
    const names = [...this.hidden.env.keys()].filter((k) => this.get(k));
    if (cmd === 'printenv' && plain.length) { const n = plain.find((x) => this.get(x)); return n ? own(this.get(n), n) : NOTHING; }
    if ((cmd === 'env' || cmd === 'printenv') ? !plain.length : /^(?:export|declare|typeset)$/.test(cmd) ? !plain.length && /^(?:|-p|-x|-xp|-px)$/.test(flags) : cmd === 'set' && !args.length) {
      return names.length ? { level: most(...names.map((n) => this.get(n))), names, at: c.at, piece: c.words[0]! } : NOTHING;
    }
    if (/^(?:python[\d.]*|node|bun|deno)$/.test(cmd)) {
      const k = c.words.findIndex((w) => /^(?:-c|-e|--eval|-p|eval)$/.test(w)), code = k > 0 ? c.words[k + 1] : c.lines;
      const got = code ? readCode(code, this.hidden, cmd.startsWith('python')).leaks : [], worst = got.find((l) => l.level === 2) ?? got[0];
      return worst ? own(worst.level, worst.piece) : NOTHING;
    }
    const openssl = cmd === 'openssl' && (args[0] === 'base64' || (args[0] === 'enc' && / -(?:a|base64)\b/.test(' ' + flags)));
    if (!SAME.test(cmd) && !CHANGES.test(cmd) && !openssl) return NOTHING;

    // Everything the command reads: its input, its <<< and <<EOF, and files that got a secret.
    let from = input;
    const more = (level: Level, piece: string): void => { if (level > from.level) from = own(level, piece); };
    if (c.here) { const x = this.word(c.here); more(x.level, x.piece); }
    if (c.lines) {
      const live = c.doc ? c.doc.replace(/\\\$/g, OFF) : c.lines.replaceAll('$', OFF), x = this.word(c.lines, live);
      more(x.level, x.piece);
      if (c.doc) for (const m of live.matchAll(/\$\(([^()\n]*)\)|`([^`\n]*)`/g)) more(this.run(readScript((m[1] ?? m[2])!), null, MAX_DEPTH).level, m[0]);
    }
    for (const f of plain) {
      if (f === '/proc/self/environ' && names.length) from = { level: most(...names.map((n) => this.get(n))), names: null, at: c.at, piece: f };
      if (cmd !== 'tee') more(this.files.get(tidy(f)) ?? 0, f);
    }
    if (!from.level) return NOTHING;
    if (GREP.test(cmd)) {
      if (/(?:^|\s)-(?:[a-zA-Z]*[qcl]|-quiet|-silent|-count|-files)/.test(flags)) return NOTHING;
      if (from.names) {
        const left = this.kept(from.names, plain[0] ?? '', flags);
        if (!left) { this.unsure.push({ at: from.at, piece: from.piece }); return NOTHING; }
        return left.length ? { ...from, names: left, level: most(...left.map((n) => this.get(n))) } : NOTHING;
      }
      return / -[a-zA-Z]*o| --only/.test(' ' + flags) ? { ...from, level: 2 } : from;
    }
    if (SAME.test(cmd)) return /^(?:head|tail)$/.test(cmd) && /(?:^|\s)-(?:c|-bytes)/.test(flags) ? { ...from, level: 2 } : from;
    const text = args.join(' ');
    // Only the names of the variables, or a fixed text in the place of the value.
    if (from.names && ((cmd === 'cut' && /-d ?=/.test(text) && /-f ?1(?:\D|$)/.test(text)) || (/awk$/.test(cmd) && /-F ?=/.test(text) && /\{\s*print \$1\s*;?\s*\}/.test(text)))) return NOTHING;
    if (cmd === 'sed' && /s(.)(?:\^?|[^\s]*=)\.[*+](?:\$)?\1(?![^]*[&\\])/.test(text)) return NOTHING;
    // Only the ends of the lines go.
    if (cmd === 'tr' && /^-d (?:\\+[nr]|\[:(?:space|cntrl):\]|\s)+$/.test(text)) return from;
    return { ...from, level: 2 };
  }

  // The names that a grep lets through, or null when its pattern cannot be read here.
  private kept(names: string[], pattern: string, flags: string): string[] | null {
    if (!/^[\w^$|\\=.*()\s-]{1,120}$/.test(pattern) || /[)*]\s*[*+{?]/.test(pattern) || pattern.includes('$')) return null;
    let re: RegExp;
    try { re = new RegExp(pattern.replace(/\\([|()])/g, '$1'), /(?:^|\s)-[a-zA-Z]*i/.test(flags) ? 'i' : ''); } catch { return null; }
    const not = /(?:^|\s)-(?:[a-zA-Z]*v|-invert)/.test(flags);
    return names.filter((n) => re.test(n + '=') !== not);
  }
}
function tidy(file: string): string { return file.replace(/^\.\//, '').replace(/^\$\{(\w+)\}/, '$$$1'); }

export function readOutput(script: Script, hidden: Hidden, o: { traced?: boolean; loose?: boolean } = {}): Output {
  const r = new Reader(hidden, !!o.loose);
  r.run(script, 0, 0, o.traced);
  return { leaks: r.leaks, unsure: r.unsure, later: r.later };
}

// ---------- JavaScript and Python ----------
const JS_SAYS = /\b(?:console\s*\.\s*(?:log|info|warn|error|dir)|core\s*\.\s*(?:info|notice|warning|error|setFailed)|process\s*\.\s*std(?:out|err)\s*\.\s*write)\s*\(/g;
const PY_SAYS = /\b(?:print|sys\s*\.\s*std(?:out|err)\s*\.\s*write|(?:logging|logger|log)\s*\.\s*(?:info|warning|error|critical))\s*\(/g;
const ENV_NAME = /\bprocess\.env(?:\.([A-Za-z_]\w*)|\[\s*['"]([A-Za-z_]\w*)['"]\s*\])|\bos\.(?:environ\[\s*['"]([A-Za-z_]\w*)['"]\s*\]|(?:environ\.get|getenv)\(\s*['"]([A-Za-z_]\w*)['"][^)]*\))/g;
const ENV_ALL = /\bprocess\.env\b(?!\s*[.[])|\bos\.environ\b(?!\s*(?:\[|\.(?!items|copy)))/g;
const RESHAPES = /\.\s*(?:slice|substring|substr|split|replace(?:All)?|charAt|at|encode|hex|translate)\s*\(|\.\s*toString\s*\(\s*['"](?:base64|hex)|\b(?:urlsafe_)?b(?:64|32|16)encode\b|\bbtoa\s*\(|\bencodeURIComponent\s*\(|\breversed\s*\(|[\"'][^\"']+[\"']\s*\.\s*join\s*\(\s*(?!\[)|\[[^\][]{0,40}:[^\][]{0,40}\]/;
// A call that gives its text on. What any other call gives is not known.
const GIVES = /^(?:Buffer\.from|btoa|String|encodeURIComponent|JSON\.stringify|str|repr|bytes|list|reversed|dict|b64encode|b64decode|(?:base64\.)?(?:urlsafe_)?b(?:64|32|16)(?:encode|decode)|.*\.(?:join|format|concat|encode|from))$/;
const SET_JS = /(?:\b(?:const|let|var)\s+|^\s*|[;{]\s*)([A-Za-z_$][\w$]*)\s*=(?![=>])\s*([^\n;]+)/gm;
const TAKES = /\{([^{}]{1,300})\}\s*=\s*process\.env\b/g;

// The place behind the ) that closes the ( in front of from.
function closeAt(code: string, from: number): number {
  let depth = 1, quote = '';
  const stop = Math.min(code.length, from + MAX_ARGS);
  for (let i = from; i < stop; i++) {
    const c = code[i]!;
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && !--depth) return i;
  }
  return stop;
}
// The calls that are open at the end of this text.
function callsAround(before: string): string[] {
  const open: string[] = [];
  let quote = '';
  for (let i = 0; i < before.length; i++) {
    const c = before[i]!;
    if (c === '\\') { i++; continue; }
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') open.push(/([\w.$]*)\s*$/.exec(before.slice(Math.max(0, i - 80), i))?.[1] ?? '');
    else if (c === ')') open.pop();
  }
  return open.filter(Boolean);
}
// The same length, with the texts between quotes empty. What `${x}` and f"{x}" fill in stays.
function noTexts(code: string): string {
  return code.replace(/(\bf)?(["'`])((?:\\.|(?!\2)[^\\])*)\2/gi, (all: string, f: string | undefined, q: string, text: string) => {
    const keep = q === '`' ? /\$\{[^{}]*\}/g : f ? /\{[^{}]*\}/g : null;
    let out = '', at = 0;
    if (keep) for (const m of text.matchAll(keep)) { out += ' '.repeat(m.index - at) + m[0]; at = m.index + m[0].length; }
    out += ' '.repeat(text.length - at);
    return (f ?? '') + q + out + q;
  });
}

export function readCode(code: string, hidden: Hidden, python = false): Output {
  const leaks: Leak[] = [], vars = new Map<string, Level>();
  // The worst secret that this piece of code gives.
  const look = (text: string): { level: Level; piece: string; all: boolean } => {
    let got: { level: Level; piece: string; all: boolean } = { level: 0, piece: '', all: false };
    const see = (level: Level, at: number, piece: string, all = false): void => {
      const before = text.slice(0, at), after = text.slice(at + piece.length);
      if (!level || /(?:!|\btypeof |\bif |\bnot )\s*$/.test(before) || /^\s*(?:\?(?![.?])|[!=]==?|\.\s*(?:length|startsWith|startswith|includes|endsWith)\b|&&|(?:is|and|in)\b)/.test(after)) return;
      if (callsAround(before).some((x) => !GIVES.test(x))) return;
      if (level === 1 && RESHAPES.test(text)) level = 2;
      if (level > got.level) got = { level, piece, all };
    };
    for (const e of findExprs(text)) see(hidden.expr(e.body), e.from, text.slice(e.from, e.to));
    const bare = noTexts(text);
    // The name of a variable can be between quotes, so the places are looked up in both.
    for (const m of text.matchAll(ENV_NAME)) if (bare.startsWith(m[0].slice(0, 9), m.index)) see(hidden.env.get((m[1] ?? m[2] ?? m[3] ?? m[4])!) ?? 0, m.index, m[0]);
    if (hidden.env.size) for (const m of bare.matchAll(ENV_ALL)) see(most(...hidden.env.values()), m.index, m[0], true);
    for (const [name, level] of vars) for (const m of bare.matchAll(new RegExp('(?<![\\w$.])' + name.replace(/\$/g, '\\$') + '(?![\\w$]|\\s*:)', 'g'))) see(level, m.index, name);
    return got;
  };
  const events: { at: number; run: () => void }[] = [];
  for (const m of code.matchAll(SET_JS)) {
    events.push({ at: m.index, run: () => {
      vars.set(m[1]!, look(m[2]!).level);
    } });
  }
  for (const m of code.matchAll(TAKES)) events.push({ at: m.index, run: () => { for (const x of m[1]!.split(',')) { const [from = '', to = from] = x.split(':').map((s) => s.trim().split(/\s*=/)[0]!); vars.set(to, hidden.env.get(from) ?? 0); } } });
  for (const m of code.matchAll(/\bsetSecret\s*\(\s*([A-Za-z_$][\w$]*)\s*\)|::add-mask::(?:\$\{|"\s*\+\s*|\{)([A-Za-z_$][\w$]*)/g)) events.push({ at: m.index, run: () => { const n = (m[1] ?? m[2])!; if (vars.get(n)) vars.set(n, 1); } });
  for (const m of code.matchAll(python ? PY_SAYS : JS_SAYS)) {
    const from = m.index + m[0].length;
    events.push({ at: m.index, run: () => {
      if (leaks.length >= MAX_LEAKS || /(?:\/\/|#)[^\n]*$/.test(code.slice(code.lastIndexOf('\n', m.index) + 1, m.index))) return;
      const args = code.slice(from, closeAt(code, from));
      if (args.includes('::add-mask::')) return;
      const got = look(args);
      if (got.level) leaks.push({ at: m.index, piece: got.piece, level: got.level, how: got.all ? 'all' : 'text', place: 'log' });
    } });
  }
  for (const e of events.sort((a, b) => a.at - b.at).slice(0, 2000)) e.run();
  return { leaks, unsure: [], later: new Map() };
}

// ---------- PowerShell ----------
const PS_RESHAPES = /ToBase64String|\.Substring\(|\.ToCharArray\(|\[[^\]]*\.\.|-split\b|-replace\b|-join\b|\.Split\(|\.Replace\(|\.To(?:Upper|Lower)\(|ToHexString/i;
// One line at a time.
export function readPowerShell(script: string, hidden: Hidden): Output {
  const leaks: Leak[] = [], vars = new Map<string, Level>(), env = new Map([...hidden.env].map(([k, v]) => [k.toLowerCase(), v]));
  let at = 0;
  for (const line of script.split('\n')) {
    const set = /^\s*\$(\w+)\s*=(?!=)\s*(.*)$/.exec(line), says = set ? set[2]! : /^\s*(?:Write-(?:Host|Output|Warning|Error|Information)|echo)\b(.*)$/i.exec(line)?.[1] ?? (/^\s*(?:\$env:\w|\$\w+\s*$|\[Convert\]|\[System\.Convert\])/i.test(line) ? line : '');
    const all = /^\s*(?:Get-ChildItem|gci|dir|ls)\s+(?:-Path\s+)?env:[\\/]?\*?\s*(?:\|\s*(?:sort|sort-object|format-\w+|ft|fl|out-string|out-host)\b[^|>]*)*$/i.exec(line);
    if (all && env.size) leaks.push({ at, piece: line.trim(), level: most(...env.values()), how: 'all', place: 'log' });
    if (says && (set || !/[|>]/.test(says.replace(/"[^"]*"/g, '')))) {
      let level: Level = 0, piece = '';
      const text = says.replace(/'[^']*'/g, (x) => ' '.repeat(x.length));
      for (const m of text.matchAll(/\$(?:env:(\w+)|\{env:(\w+)\}|(\w+))/gi)) {
        const v = (m[3] ? vars.get(m[3].toLowerCase()) : env.get((m[1] ?? m[2])!.toLowerCase())) ?? 0, after = text.slice(m.index + m[0].length);
        if (/^\.Length\b|^\s*-(?:eq|ne|like|match)\b/i.test(after)) continue;
        // A call that is not known can give anything.
        if (set && !/^\s*(?:["$(]|\[(?:System\.)?Convert\])/i.test(says)) continue;
        if (v > level) { level = v; piece = m[0]; }
      }
      if (level && PS_RESHAPES.test(text)) level = 2;
      if (set) vars.set(set[1]!.toLowerCase(), level);
      else if (level && !/::add-mask::/.test(line)) leaks.push({ at, piece, level, how: 'text', place: 'log' });
    }
    at += line.length + 1;
  }
  return { leaks, unsure: [], later: new Map() };
}
