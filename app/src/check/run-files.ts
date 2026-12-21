// Which text a script writes to $GITHUB_ENV, $GITHUB_OUTPUT and $GITHUB_PATH. GitHub reads these
// files line by line, so a new line in the text can add a value of its own. A text between two
// lines with a random word is safe. What cannot be told is left out.
import { OFF, RAN } from './shell.ts';
import type { Cmd, Script } from './shell.ts';
import { findExprs } from './taint.ts';

export type RunFile = 'ENV' | 'OUTPUT' | 'PATH';
// How a text gets into the file. line: as it is. fixed: between two lines with a word that is
// always the same. word: that word.
export interface Write { file: RunFile; name: string; how: 'line' | 'fixed'; word: string; at: number }

const FILE = /^(?:\$\{?GITHUB_(ENV|OUTPUT|PATH)\}?|\$\{\{\s*github\.(env|output|path)\s*\}\})$/;
export const NAMES_FILE = /GITHUB_(?:ENV|OUTPUT|PATH)\b|\bgithub\.(?:env|output|path)\b/;
const SHELLS_FILE = /\$(?:env:GITHUB_(ENV|OUTPUT|PATH)\b|\{env:GITHUB_(ENV|OUTPUT|PATH)\})/i;
const NAME = /\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g;

function fileOf(word: string): RunFile | null { const m = FILE.exec(word); return m ? (m[1] ?? m[2])!.toUpperCase() as RunFile : null; }

// Reads lines as GitHub does. from: does this name or ${{ }} hold a text from other people?
function reader(from: (what: string, file: RunFile) => boolean, out: Write[]) {
  const open = new Map<RunFile, string>();
  return (file: RunFile, text: string, at: number): void => {
    for (const line of text.split('\n')) {
      const word = open.get(file);
      if (word !== undefined && line.trim() === word) { open.delete(file); continue; }
      const doc = line.indexOf('<<'), eq = line.indexOf('=');
      if (file !== 'PATH' && word === undefined && doc > 0 && (eq < 0 || doc < eq)) { open.set(file, line.slice(doc + 2).trim()); continue; }
      // Nobody can know a word that the script makes while it runs.
      if (word !== undefined && (!word || /[$\u0000]/.test(word))) continue;
      const name = [...Array.from(line.matchAll(NAME), (m) => (m[1] ?? m[2])!), ...findExprs(line).map((e) => '${{' + e.body)].find((x) => from(x, file));
      if (name) out.push({ file, name, how: word === undefined ? 'line' : 'fixed', word: word ?? '', at });
    }
  };
}

// What echo, printf or cat gives, as lines. null for another command.
function textOf(c: Cmd): string | null {
  const [cmd] = c.words, rest = c.live.slice(1);
  if (cmd === 'cat') return c.doc ? c.doc.replace(/\\\$/g, OFF).replace(/\$\([^()\n]*\)|`[^`\n]*`/g, RAN) : null;
  if (cmd !== 'echo' && cmd !== 'printf') return null;
  while (/^-[neE]+$/.test(rest[0] ?? '')) rest.shift();
  if (cmd === 'echo') return rest.join(' ').replace(/\\n/g, '\n');
  let k = 1;
  return (rest[0] ?? '').replace(/%s|\\n/g, (x) => (x === '%s' ? rest[k++] ?? '' : '\n'));
}

export function writesIn(script: Script, from: (what: string, file: RunFile) => boolean): Write[] {
  const out: Write[] = [], { cmds, sets } = script, checked = new Set<string>();
  // The script looks at the shape of the text first, and this page cannot tell what it lets through.
  for (const c of cmds) {
    if (c.words[0] !== 'case' && !(c.words[0] === '[[' && c.words.includes('=~'))) continue;
    for (const w of c.live) for (const m of w.matchAll(NAME)) checked.add((m[1] ?? m[2])!);
  }
  const read = reader((what, file) => !sets.has(what) && !checked.has(what) && from(what, file), out);
  for (const c of cmds) {
    const next = c.into >= 0 ? cmds[c.into] : undefined;
    const file = fileOf(c.to) ?? (next?.words[0] === 'tee' ? next.words.slice(1).map(fileOf).find((x) => x !== null) : null), text = file ? textOf(c) : null;
    if (file && text !== null) read(file, text, c.at);
  }
  return out;
}

// The same for PowerShell, one line at a time: "NAME=$env:X" >> $env:GITHUB_ENV.
export function writesInPowerShell(script: string, from: (what: string, file: RunFile) => boolean): Write[] {
  const out: Write[] = [], sets = new Set<string>(), read = reader((what, file) => !sets.has(what.toLowerCase()) && from(what, file), out);
  powerShellLines(script, (file, text, at) => read(file, text, at), (name) => sets.add(name));
  return out;
}
function powerShellLines(script: string, read: (file: RunFile, text: string, at: number) => void, set: (name: string) => void): void {
  let at = 0;
  for (const line of script.split('\n')) {
    const name = /^\s*\$env:(\w+)\s*=/i.exec(line)?.[1], m = SHELLS_FILE.exec(line);
    if (name) set(name.toLowerCase());
    if (m) {
      const text = /^\s*(?:(?:echo|Write-Output)\s+)?"([^"]*)"\s*(?:>>?|\|\s*(?:Out-File|Add-Content|Tee-Object)\b)/i.exec(line.slice(0, m.index))?.[1];
      if (text !== undefined) read((m[1] ?? m[2])!.toUpperCase() as RunFile, text.replace(/\$\([^()]*\)/g, RAN).replace(/`n/g, '\n').replace(/\$(?:env:(\w+)|\{env:(\w+)\})/gi, (_, a?: string, b?: string) => '${' + (a ?? b)! + '}'), at);
    }
    at += line.length + 1;
  }
}

// ---------- the values a script gives to the next steps ----------
// key: the name, or * when a command writes the names too. text: the value, with RAN for each
// $( ) in it. subs: the scripts in those $( ), in order. at: a place in the script.
export interface Given { file: RunFile; key: string; text: string; subs: string[]; at: number }

// The scripts inside $( ) and ` ` of a text.
export function subsOf(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('${{', i)) { const e = text.indexOf('}}', i); if (e < 0) break; i = e + 1; continue; }
    if (text[i] === '`') { const e = text.indexOf('`', i + 1), stop = e < 0 ? text.length : e; out.push(text.slice(i + 1, stop)); i = stop; continue; }
    if (text[i] !== '$' || text[i + 1] !== '(') continue;
    let depth = 0, k = i + 1;
    for (; k < text.length; k++) { if (text[k] === '\\') k++; else if (text[k] === '(') depth++; else if (text[k] === ')' && !--depth) break; }
    out.push(text.slice(i + 2, k));
    i = k;
  }
  return out;
}
// echo a=$(x) >> file and A=$(x), without quotes: a second look with the quotes around them keeps
// each $( ) in its place.
const BARE_SUB = /^([ \t]*echo[ \t]+(?:-[neE]+[ \t]+)?)([\w-]+=\$\([^\n]*\))([ \t]*(?:>>?|\|[ \t]*tee\b)[^\n]*)$|^([ \t]*(?:export[ \t]+)?[A-Za-z_]\w*=)(\$\([^\n]*\))[ \t]*$/gm;
export function quoteSubs(script: string): string {
  return script.replace(BARE_SUB, (_, a?: string, b?: string, c?: string, d?: string, e?: string) => (a !== undefined ? a + '"' + b + '"' + c : d + '"' + e + '"'));
}

// script: as it is in the file. text: the same after quoteSubs(), and the commands in it.
export function givenIn(script: string, text: string, { cmds }: Script, powerShell = false): Given[] {
  const out: Given[] = [], open = new Map<RunFile, { word: string; to: Given }>();
  const read = (file: RunFile, text: string, subs: string[], at: number): void => {
    let k = 0;
    for (const line of text.split('\n')) {
      const count = line.split(RAN).length - 1, mine = subs.slice(k, k += count), in_ = open.get(file);
      if (in_ && line.trim() === in_.word) { open.delete(file); continue; }
      if (in_) { in_.to.text += '\n' + line; in_.to.subs.push(...mine); continue; }
      const doc = line.indexOf('<<'), eq = line.indexOf('=');
      if (file !== 'PATH' && doc > 0 && (eq < 0 || doc < eq)) {
        const to: Given = { file, key: line.slice(0, doc).trim(), text: '', subs: [], at };
        out.push(to);
        open.set(file, { word: line.slice(doc + 2).trim(), to });
      } else if (file === 'PATH' ? line : eq > 0) out.push({ file, key: file === 'PATH' ? '' : line.slice(0, eq).trim(), text: file === 'PATH' ? line : line.slice(eq + 1), subs: mine, at });
      // The names come out of a command too.
      else if (count) out.push({ file, key: '*', text: line, subs: mine, at });
    }
  };
  if (powerShell) {
    powerShellLines(script, (file, text, at) => read(file, text, [], at), () => {});
    return out;
  }
  // The same line in the script without the new quotes.
  const place = (at: number): number => { let from = 0; for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) from = script.indexOf('\n', from) + 1; return from; };
  for (const c of cmds) {
    if (/^(?:echo|printf|Write-Output|Write-Host)$/.test(c.words[0]!)) {
      const old = /^::set-output name=([\w.-]{1,100})::([^]*)$/.exec(c.live.slice(1).join(' '));
      if (old) { out.push({ file: 'OUTPUT', key: old[1]!, text: old[2]!, subs: [...c.subs], at: place(c.at) }); continue; }
    }
    const next = c.into >= 0 ? cmds[c.into] : undefined;
    const file = fileOf(c.to) ?? (next?.words[0] === 'tee' ? next.words.slice(1).map(fileOf).find((x) => x !== null) : null);
    if (!file) continue;
    const said = textOf(c), from = place(c.at);
    if (said !== null) { read(file, said, c.doc ? subsOf(c.doc) : [...c.subs], from); continue; }
    // What comes in through a pipe is part of it.
    let run = c.words.join(' ');
    for (let i = cmds.indexOf(c), left = 20; left && (i = cmds.findIndex((x) => x.into === i)) >= 0; left--) run = cmds[i]!.words.join(' ') + ' | ' + run;
    read(file, RAN, [run], from);
  }
  return out;
}
