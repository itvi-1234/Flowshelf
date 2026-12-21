// Reads shell scripts just far enough to tell which commands they run. It does not run or
// fully understand them: what it cannot tell is left out.

export interface Cmd {
  // The words without quotes. words[0] is the command. VAR=x in front of it is left out.
  words: string[];
  // The same words with only what the shell fills in: a $ in single quotes is OFF, a $( ) is RAN.
  live: string[];
  at: number;
  // Its output goes to another command or to a file, not to the log.
  piped: boolean;
  // The file it writes to, or ''. Also when the file is behind the { } or ( ) around it.
  to: string;
  // The place in the list of the command that reads its output through a |, or -1.
  into: number;
  // It reads a <( ).
  reads: boolean;
  // The lines of its <<EOF, when the shell fills in the names in them.
  doc: string;
  // The same lines as they are in the file, also when the shell leaves the names in them alone.
  lines: string;
  // The text behind its <<<, with only what the shell fills in.
  here: string;
  // The scripts in the "$( )" of its words.
  subs: string[];
  // For a command in a $( ): the place in the list of the command that gets its output as a word,
  // or -1, and the name that gets it, or ''.
  host: number;
  gives: string;
}
// NAME=value in the script. before: how many commands come before it.
export interface Put { name: string; word: string; live: string; subs: string[]; before: number }
export interface Script { cmds: Cmd[]; sets: ReadonlySet<string>; puts: Put[] }
export const OFF = '\u0001', RAN = '\u0000';

const LEAD = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', 'time', 'exec', 'command', 'sudo', 'env', 'nohup', '{', '}', 'fi', 'done']);
const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/;
const DECLARES = /^(?:export|local|declare|typeset|readonly)$/;
// The most commands in one { } that get the file behind it.
const MAX_GROUP = 2000;
// The same for all groups of one script together, so a strange script stays fast.
const MAX_GROUPS = 1_000_000;

export function commands(script: string): Cmd[] { return readScript(script).cmds; }

// sets: the names that the script itself gives a value.
export function readScript(script: string): Script {
  const out: Cmd[] = [], sets = new Set<string>(), puts: Put[] = [], n = script.length;
  let words: string[] = [], live: string[] = [], word: string | null = null, seen = '', at = 0, piped = false, toFile = false, to = '', reads = false, here = '', subs: string[] = [], isHere = false;
  const heredocs: { end: string; plain: boolean; cmd: number }[] = [];
  let wantDoc = false, plainDoc = false;
  // The { ( do and $( that are open, and the first command of the one that just closed.
  const open: { kind: string; from: number; host?: number; gives?: string }[] = [], inner: boolean[] = [];
  let closed = -1, deep = 0, work = 0;
  // The command or the name in front of the $( ) that just closed: the words behind it belong to it.
  let host = -1, gives = '';
  const put = (s: string, l = s): void => { if (word === null) { word = ''; seen = ''; } word += s; seen += l; };
  const endWord = (): void => {
    if (word === null) return;
    if (wantDoc) { heredocs.push({ end: word, plain: plainDoc, cmd: out.length }); wantDoc = false; }
    else if (toFile) { toFile = false; if (/^(?:&?2|\/dev\/(?:stderr|stdout|tty))$/.test(word)) piped = false; else to = word; }
    else { if (isHere) here = seen; words.push(word); live.push(seen); }
    isHere = false;
    word = null;
  };
  const close = (kind: string): void => { if (open.at(-1)?.kind === kind) closed = open.pop()!.from; };
  // The output of the whole group goes to a file or to the next command.
  const group = (change: (c: Cmd) => void): void => { if (out.length - closed <= MAX_GROUP && (work += out.length - closed) <= MAX_GROUPS) for (let i = closed; i < out.length; i++) if (!inner[i]) change(out[i]!); };
  const endCmd = (pipe = false): void => {
    endWord();
    let k = 0;
    const had = host >= 0 ? out[host] : undefined;
    const put1 = (w: string, i: number): string | undefined => {
      const m = ASSIGN.exec(w);
      if (m) { sets.add(m[1]!); puts.push({ name: m[1]!, word: w.slice(m[0].length), live: live[i]!.slice(m[0].length), subs, before: out.length }); }
      return m?.[1];
    };
    if (had) {
      for (const w of words) had.words.push(w);
      for (const l of live) had.live.push(l);
      for (const x of subs) had.subs.push(x);
      if (here) had.here = here;
      if (to) had.to = to;
      if (piped || pipe) had.piped = true;
      if (pipe) had.into = out.length;
      k = words.length;
    }
    for (; k < words.length; k++) {
      const w = words[k]!;
      if (put1(w, k)) continue;
      else if (!LEAD.has(w)) break;
      else if (w === '{' || w === 'do') open.push({ kind: w, from: out.length });
      else if (w === '}') close('{');
      else if (w === 'done') close('do');
    }
    // env with nothing behind it is a command of its own.
    if (!had && k && k === words.length && words[k - 1] === 'env') k--;
    if (k < words.length) {
      const sub = deep ? open.findLast((o) => o.gives !== undefined) : undefined;
      const c: Cmd = { words: k ? words.slice(k) : words, live: k ? live.slice(k) : live, at, piped: piped || pipe, to, into: -1, reads, doc: '', lines: '', here, subs, host: sub?.host ?? -1, gives: sub?.gives ?? '' };
      if (DECLARES.test(c.words[0]!)) words.forEach((w, i) => { if (i > k) put1(w, i); });
      if (/^(?:read|mapfile|readarray)$/.test(c.words[0]!)) for (const w of c.words.slice(1)) sets.add(w);
      if (c.words[0] === 'for' && c.words[1]) sets.add(c.words[1]);
      if (c.words[0] === 'printf' && c.words[1] === '-v' && c.words[2]) sets.add(c.words[2]);
      inner.push(deep > 0);
      out.push(c);
      if (pipe) c.into = out.length;
    } else if (!had && closed >= 0) {
      if (to) group((c) => { if (!c.to) { c.to = to; c.piped = true; } });
      if (pipe) group((c) => { if (!c.to && c.into < 0) { c.into = out.length; c.piped = true; } });
    }
    words = []; live = []; piped = false; toFile = false; to = ''; reads = false; wantDoc = false; closed = -1; here = ''; subs = []; isHere = false; host = -1; gives = '';
  };
  // A $( or ` opens: what is before it gets the output.
  const openSub = (kind: string): void => {
    endWord();
    const count = out.length, name = ASSIGN.exec(words.at(-1) ?? '')?.[1] ?? (words.length ? '' : gives), before = host;
    endCmd();
    open.push({ kind, from: out.length, host: before >= 0 ? before : out.length > count ? count : -1, gives: name });
    deep++;
  };
  const closeSub = (): void => { const o = open.pop()!; host = o.host ?? -1; gives = o.gives ?? ''; deep--; };
  // ${{ ... }} and ${NAME} are one piece, whatever they hold.
  const dollar = (i: number): number => {
    const close = script.startsWith('${{', i) ? '}}' : script.startsWith('${', i) ? '}' : '';
    if (!close) return i;
    const e = script.indexOf(close, i);
    const stop = e < 0 ? n : e + close.length;
    put(script.slice(i, stop));
    return stop;
  };
  // The end of a $( ) inside quotes.
  const subEnd = (from: number): number => {
    let depth = 0;
    for (let i = from; i < n; i++) {
      if (script[i] === '\\') i++;
      else if (script[i] === '(') depth++;
      else if (script[i] === ')' && !--depth) return i + 1;
    }
    return n;
  };
  let i = 0;
  while (i < n) {
    const c = script[i]!;
    if (word === null && !words.length) at = i;
    if (c === '\\') { if (script[i + 1] !== '\n') put(script[i + 1] ?? '', script[i + 1] === '$' ? OFF : script[i + 1] ?? ''); i += 2; continue; }
    if (c === "'") { const e = script.indexOf("'", i + 1), stop = e < 0 ? n : e, t = script.slice(i + 1, stop); put(t, t.replaceAll('$', OFF)); i = stop + 1; continue; }
    if (c === '"') {
      put('');
      for (i++; i < n && script[i] !== '"';) {
        if (script[i] === '\\') { const x = script[i + 1] ?? ''; if (/["$`\\]/.test(x)) put(x, x === '$' ? OFF : x); else if (x !== '\n') put('\\' + x); i += 2; continue; }
        if (script[i] === '$') { const j = dollar(i); if (j > i) { i = j; continue; } if (script[i + 1] === '(') { const e = subEnd(i + 1); subs.push(script.slice(i + 2, e - 1)); put(script.slice(i, e), RAN); i = e; continue; } }
        if (script[i] === '`') { const e = script.indexOf('`', i + 1), stop = e < 0 ? n : e + 1; subs.push(script.slice(i + 1, stop - 1)); put(script.slice(i, stop), RAN); i = stop; continue; }
        put(script[i]!); i++;
      }
      i++;
      continue;
    }
    if (c === '$') { const j = dollar(i); if (j > i) { i = j; continue; } if (script[i + 1] === '(') { openSub('$'); i += 2; continue; } put(c); i++; continue; }
    if (c === '#' && word === null) { const e = script.indexOf('\n', i); i = e < 0 ? n : e; continue; }
    if (c === ' ' || c === '\t') { endWord(); i++; continue; }
    if (c === '<') {
      if (script.startsWith('<<<', i)) { endWord(); isHere = true; i += 3; while (script[i] === ' ') i++; continue; }
      if (script.startsWith('<<', i)) { endWord(); wantDoc = true; i += script[i + 2] === '-' ? 3 : 2; while (script[i] === ' ') i++; plainDoc = !/["'\\]/.test(script[i] ?? ''); continue; }
      endWord(); if (script[i + 1] === '(') reads = true; i++; continue;
    }
    if (c === '>') {
      if (word !== null && /^\d$|^&$/.test(word)) { const fd: string = word; word = null; if (fd === '2') { i++; if (script[i] === '>') i++; if (script[i] === '&') i++; while (script[i] === ' ') i++; while (i < n && !/[\s;|&]/.test(script[i]!)) i++; continue; } }
      endWord(); i++;
      if (script[i] === '>') i++;
      if (script[i] === '&') { put('&'); i++; }
      piped = true; toFile = true;
      while (script[i] === ' ') i++;
      continue;
    }
    if (c === '\n') {
      endCmd(); i++;
      while (heredocs.length) {
        const doc = heredocs.shift()!, from = i;
        let last = i;
        while (i < n) {
          const e = script.indexOf('\n', i), stop = e < 0 ? n : e, line = script.slice(i, stop);
          last = i;
          i = stop + 1;
          if (line.trim() === doc.end) break;
          last = i;
        }
        const cmd = out[doc.cmd];
        if (cmd) { cmd.lines = script.slice(from, last); if (doc.plain) cmd.doc = cmd.lines; }
      }
      continue;
    }
    if (c === '|' && script[i + 1] !== '|') { endCmd(true); i++; if (script[i] === '&') i++; continue; }
    if (c === ')') {
      endCmd();
      if (open.at(-1)?.kind === '$') closeSub(); else close('(');
      i++; continue;
    }
    if (c === '(') { endCmd(); open.push({ kind: '(', from: out.length }); i++; continue; }
    if (c === '`') { if (open.at(-1)?.kind === '`') { endCmd(); closeSub(); } else openSub('`'); i++; continue; }
    if (c === ';' || c === '&' || c === '|') { endCmd(); i++; continue; }
    put(c); i++;
  }
  endCmd();
  return { cmds: out, sets, puts };
}

// ---------- what a command does ----------
export function base(w: string): string { return w.slice(w.lastIndexOf('/') + 1); }
const RUNNERS: ReadonlyMap<string, ReadonlySet<string> | null> = new Map([
  ['npx', null], ['uvx', null], ['pipx', new Set(['run'])], ['bunx', null], ['corepack', null], ['xvfb-run', null],
  ['pnpm', new Set(['exec', 'dlx'])], ['yarn', new Set(['exec', 'dlx'])], ['npm', new Set(['exec', 'x'])], ['bun', new Set(['x'])],
  ['uv', new Set(['run'])], ['poetry', new Set(['run'])], ['pdm', new Set(['run'])], ['pipenv', new Set(['run'])], ['hatch', new Set(['run'])], ['bundle', new Set(['exec'])],
]);
// The words without npx, uv run, python -m and the like in front.
export function bare(words: string[]): string[] {
  let w = words;
  for (let turn = 0; turn < 3; turn++) {
    const cmd = base(w[0] ?? ''), subs = RUNNERS.get(cmd);
    let k = 0;
    if (subs === null) k = 1;
    else if (subs?.has(w[1] ?? '')) k = 2;
    else if (/^python[\d.]*$/.test(cmd) && w[1] === '-m') return w.slice(2);
    if (!k) break;
    while (w[k]?.startsWith('-')) k++;
    if (k >= w.length) break;
    w = w.slice(k);
  }
  return w;
}
const JS_TOOL = /^(?:npm|pnpm|yarn|bun)$/;

export function isTest(cmd: Cmd): boolean {
  const w = bare(cmd.words), tool = base(w[0] ?? ''), rest = w.slice(1).filter((x) => !x.startsWith('-')), has = (...xs: string[]): boolean => xs.some((x) => rest.includes(x));
  if (/^(?:run[-_]?)?tests?(?:\.[a-z0-9]+)?$/i.test(tool)) return /^\.{0,2}\//.test(w[0]!) || tool.includes('.');
  if (JS_TOOL.test(tool)) {
    if (has('install', 'i', 'add', 'publish', 'view', 'pack', 'ci')) return false;
    return rest[0] === 't' || rest.slice(0, 5).some((x) => /^tests?(?:[:_-]|$)|^(?:vitest|jest|mocha|ava)$/.test(x));
  }
  switch (tool) {
    case 'vitest': case 'jest': case 'mocha': case 'ava': case 'pytest': case 'py.test': case 'tox': case 'nox': case 'unittest': case 'rspec': case 'phpunit': case 'ctest': return true;
    case 'playwright': case 'go': case 'dotnet': case 'deno': case 'swift': case 'bazel': case 'turbo': case 'hatch': case 'flutter': case 'dart': return has('test');
    case 'nx': return rest.some((x) => /^(?:test|[\w-]+:test)$/.test(x));
    case 'cypress': return has('run');
    case 'cargo': return has('test', 't', 'nextest');
    case 'node': return w.includes('--test');
    case 'bash': case 'sh': return /(?:^|\/)(?:run[-_]?)?tests?\.sh$/.test(rest[0] ?? '');
    case 'mvn': case 'mvnw': return has('test', 'verify', 'package', 'install', 'deploy') && !skipsTests(w);
    case 'gradle': case 'gradlew': return rest.some((x) => /^(?::?[\w-]+:)*(?:test|check|build)$/.test(x)) && !skipsTests(w);
    case 'make': case 'just': case 'task': case 'rake': return rest.some((x) => /^(?:tests?|check|spec)(?:[:_-]|$)/.test(x));
    default: return false;
  }
}
function skipsTests(w: string[]): boolean { return w.some((x, i) => /^-D(?:skipTests|maven\.test\.skip)(?:=true)?$/.test(x) || (/^(?:-x|--exclude-task)$/.test(x) && w[i + 1] === 'test')); }

export type Registry = 'npm' | 'PyPI' | 'crates.io' | 'Maven' | 'RubyGems' | 'NuGet' | 'a registry';
// The registry a command publishes to, or null when it does not publish.
export function publishes(cmd: Cmd): { to: Registry; text: string } | null {
  const w = bare(cmd.words), tool = base(w[0] ?? ''), rest = w.slice(1).filter((x) => !x.startsWith('-')), has = (x: string): boolean => rest.includes(x);
  if (w.some((x) => /^--(?:dry-run|help|dryRun)(?:=true)?$/.test(x))) return null;
  const hit = (to: Registry, text: string) => ({ to, text });
  switch (tool) {
    case 'npm': case 'pnpm': case 'yarn': case 'bun': {
      if (has('run') || has('view') || has('install') || has('add')) return null;
      const k = rest.indexOf('publish');
      return k >= 0 && k < 5 ? hit('npm', tool + ' publish') : null;
    }
    case 'semantic-release': return hit('npm', 'semantic-release');
    case 'changeset': case 'lerna': return has('publish') ? hit('npm', tool + ' publish') : null;
    case 'twine': return has('upload') ? hit('PyPI', 'twine upload') : null;
    case 'uv': case 'poetry': case 'flit': case 'hatch': case 'pdm': return rest[0] === 'publish' ? hit('PyPI', tool + ' publish') : null;
    case 'maturin': return rest[0] === 'publish' || rest[0] === 'upload' ? hit('PyPI', 'maturin ' + rest[0]) : null;
    case 'cargo': return !w.includes('-n') && (rest[0] === 'publish' || (rest[0]?.startsWith('+') && rest[1] === 'publish')) ? hit('crates.io', 'cargo publish') : null;
    case 'mvn': case 'mvnw': return has('deploy') || has('release:perform') ? hit('Maven', 'mvn deploy') : null;
    case 'gradle': case 'gradlew': return rest.some((x) => /^(?::?[\w-]+:)*publish(?!ToMavenLocal)[A-Za-z]*$/.test(x)) ? hit('Maven', 'gradle publish') : null;
    case 'gem': return rest[0] === 'push' ? hit('RubyGems', 'gem push') : null;
    case 'dotnet': case 'nuget': case 'nuget.exe': return has('push') ? hit('NuGet', 'nuget push') : null;
    default: return null;
  }
}

// ---------- files from the internet ----------
const FETCHES = /^(?:curl|wget|iwr|invoke-webrequest)$/i;
const CHECKS_FILE = /\b(?:sha\d+sum|shasum|b2sum|md5sum|gpgv?|cosign|minisign|slsa-verifier|openssl\s+dgst|attestation\s+verify|get-filehash)\b/i;
const RUNS_FILE = /^(?:(?:ba|z|da|k)?sh|source|\.|python[\d.]*|node|perl|ruby|pwsh|start-process)$/i;
function plainPath(p: string): string { return p.replace(/^(?:\.\/)+/, '').replace(/\$\{(\w+)\}/g, '$$$1'); }

// The file that a download is saved to, or ''.
export function savedTo(c: Cmd): string {
  const tool = base(c.words[0]!).toLowerCase(), w = c.words.slice(1);
  if (!FETCHES.test(tool)) return '';
  const url = w.find((x) => /^['"]?https?:\/\//.test(x)) ?? '', name = /^https?:\/\/[^/?#]+\/(?:[^?#]*\/)?([^/?#]+)/.exec(url)?.[1] ?? '';
  let file = '', folder = '';
  for (let i = 0; i < w.length; i++) {
    const x = w[i]!, next = w[i + 1] ?? '';
    if (tool === 'curl') {
      if (x === '--output' || /^-[a-zA-Z#]*o$/.test(x)) file = next;
      else if (x === '--remote-name' || /^-[a-zA-Z#]*O[a-zA-Z]*$/.test(x)) file = name;
      else if (x.startsWith('--output=')) file = x.slice(9);
      else if (x === '--output-dir') folder = next;
    } else if (tool === 'wget') {
      if (x === '--output-document' || /^-[a-zA-Z]*O$/.test(x)) file = next;
      else if (x.startsWith('--output-document=')) file = x.slice(18);
      else if (/^-[a-zA-Z]*O./.test(x)) file = x.slice(x.indexOf('O') + 1);
      else if (x === '-P' || x === '--directory-prefix') folder = next;
    } else if (/^-outfile$/i.test(x)) file = next;
  }
  if (!file && c.to) file = c.to;
  if (!file && tool === 'wget' && c.into < 0) file = name;
  if (!file || file === '-' || file.startsWith('/dev/')) return '';
  return plainPath((folder ? folder.replace(/\/$/, '') + '/' : '') + file);
}
// Does this command run that file?
export function runsFile(c: Cmd, file: string): boolean {
  const w = c.words.slice(Math.max(0, c.words.findIndex((x) => !x.startsWith('-')))), tool = w[0] ?? '';
  if (tool.includes('/') && plainPath(tool) === file) return true;
  if (!RUNS_FILE.test(base(tool)) || w.includes('-c')) return false;
  const arg = w.slice(1).find((x) => !x.startsWith('-'));
  return !!arg && plainPath(arg) === file;
}
// Does this command look if a file is the right one?
export function checksFile(c: Cmd): boolean { return CHECKS_FILE.test(c.words.join(' ')) || c.subs.some((x) => CHECKS_FILE.test(x)); }

// ---------- quotes ----------
export type Quote = '' | '"' | "'" | 'odd';
// What kind of quotes each place in ats (sorted) is in. 'odd': too tricky to say.
export function quotesAt(script: string, ats: readonly number[]): Quote[] {
  const out: Quote[] = [], stack: string[] = [], n = script.length;
  let k = 0, odd = false;
  for (let i = 0; i <= n && k < ats.length; i++) {
    const top = stack[stack.length - 1] ?? '';
    if (i === ats[k]) {
      out.push(odd ? 'odd' : top === '"' ? '"' : top === "'" ? "'" : ''); k++;
      const e = script.indexOf('}}', i);
      if (e < 0) { odd = true; continue; }
      i = e + 1; continue;
    }
    const c = script[i];
    if (top === "'") { if (c === "'") stack.pop(); continue; }
    if (c === '\\') { i++; continue; }
    if (script.startsWith('${{', i)) { const e = script.indexOf('}}', i); if (e < 0) odd = true; else i = e + 1; continue; }
    if (c === '"') { if (top === '"') stack.pop(); else stack.push('"'); continue; }
    if (c === '$' && script[i + 1] === '(') { stack.push('('); i++; continue; }
    if (c === '`' || (c === '<' && script[i + 1] === '<' && script[i + 2] !== '<' && script[i - 1] !== '<') || (c === '$' && script[i + 1] === "'")) { odd = true; continue; }
    if (top === '"') continue;
    if (c === "'") { stack.push("'"); continue; }
    if (c === '(') { stack.push('('); continue; }
    if (c === ')') { if (top === '(') stack.pop(); continue; }
    if (c === '#' && (i === 0 || /\s/.test(script[i - 1]!))) {
      const e = script.indexOf('\n', i), stop = e < 0 ? n : e;
      while (k < ats.length && ats[k]! < stop) { out.push(odd ? 'odd' : ''); k++; }
      i = stop;
    }
  }
  while (out.length < ats.length) out.push('odd');
  return out;
}
