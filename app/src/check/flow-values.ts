// Follows a value back to where it comes from: env of the workflow, the job and the step, outputs
// of steps and jobs, $GITHUB_ENV, and files that come from another run.
import { actionOf } from './parse.ts';
import type { Job, Step, Text, Workflow } from './parse.ts';
import { givenIn, quoteSubs, subsOf } from './run-files.ts';
import type { Given } from './run-files.ts';
import { RAN, readScript } from './shell.ts';
import type { Cmd, Put, Script } from './shell.ts';
import { answer, findExprs, fromAnyone, manyLines } from './taint.ts';
import type { Asks } from './taint.ts';
import type { Node } from 'yaml';

// yes: it holds what was asked for. unsure: this page cannot tell. no: it does not.
export type Origin = 'yes' | 'unsure' | 'no';

// What to look for in a value.
export interface Kind {
  // The paths, such as github.event.issue.title.
  asks: Asks;
  // A text that says it by itself, and a command or a piece of JavaScript that gets it.
  raw?: RegExp;
  asked?: RegExp;
  // Files from another run count too.
  files: boolean;
  // A value that cannot be followed is "unsure", not "no".
  strict: boolean;
  // Only a text with more than one line counts.
  lines?: boolean;
}

export const TEXT: Kind = { asks: fromAnyone, files: true, strict: false };
export const ANY_TEXT: Kind = { ...TEXT, strict: true };
// What a script gets without a name of its own: from the file with the event, or from another run.
export const FILE_LINES: Kind = { asks: () => false, files: true, strict: false, lines: true };

// Where an expression is. n: only the steps before it have run.
export interface Place { job: Job; n: number; step: Step | null }
export interface Foreign { step: Step; dir: string }
export interface Flow {
  // A text with ${{ }} in it, in with: or env: of a step.
  value(at: Place, text: string, kind: Kind): Origin;
  // One expression, without its ${{ }}.
  expr(at: Place, body: string, kind: Kind): Origin;
  // $NAME in the script of a step.
  shell(s: Step, name: string, kind: Kind): Origin;
  given(s: Step): readonly Given[];
  givenValue(s: Step, g: Given, kind: Kind): Origin;
  // The same for core.exportVariable() and core.addPath() of actions/github-script. call: its first words.
  fromCode(s: Step): { file: string; call: string; origin(kind: Kind): Origin }[];
  // The steps of a job that get files from the run that started this one.
  foreign(j: Job): readonly Foreign[];
}
export const at = (step: Step): Place => ({ job: step.job, n: step.n, step });

const MAX_DEPTH = 40, MAX_WORK = 150_000;
const SHELL_NAME = /\$(?:\{([A-Za-z_]\w*)([^}]*)\}|([A-Za-z_]\w*))/g;
// Commands that give back the text they get, and those that give something else.
const SAME = /^(?:echo|printf|cat|tee|head|tail|xargs|sort|tac|<)$/;
const OTHER = /^(?:wc|sha\d*sum|md5sum|shasum|cksum|date|uuidgen|test|\[|\[\[|basename|dirname|stat|ls|mktemp|expr|seq|true|false|:)$/;
const ONE_LINE = /\bhead\s+(?:-n\s*)?-?1\b|\btr\s+-d\s+\S*\\n|\bwc\b|\bbase64\b|\bjq\b(?![^|]*\s-\w*r)/;
// Only signs that can do no harm are left.
const CLEANED = /\btr\s+(?:-cd|-dc|-d\s+-c|-c\s+-d)\b|\bgrep\s+(?:-\w+\s+)*-\w*o|\bsed\b[^|]*\[\^/;
const OWN_GIT = /^(?:rev-parse|describe|rev-list|merge-base|symbolic-ref|tag|branch|log|show|config|ls-files|status)$/;
const RUN_ID = /\bgithub\s*\.\s*event\s*\.\s*workflow_run\s*\.\s*(?:id|artifacts_url)\b/i;
const RUN: Kind = { asks: (path) => path === 'github.event.workflow_run.id' || path === 'github.event.workflow_run.artifacts_url', files: false, strict: false };

interface Call { what: string; name: string; value: string; call: string }

export function createFlow(wf: Workflow): Flow {
  const events = new Set(wf.events.map((e) => e.key));
  let work = 0;
  const once = <K extends object, V>(make: (k: K) => V): ((k: K) => V) => {
    const kept = new WeakMap<K, V>();
    return (k) => { let v = kept.get(k); if (v === undefined) kept.set(k, v = make(k)); return v; };
  };
  const envList = (map: Node | null | undefined): Map<string, Text> => {
    const out = new Map<string, Text>();
    for (const e of wf.entries(wf.get(map, 'env')?.value)) { const t = wf.textOf(e.value); if (t) out.set(e.key.toLowerCase(), t); }
    return out;
  };
  const envOf = once(envList as (map: Node) => Map<string, Text>);
  const jobIds = new Map(wf.jobs.map((j) => [j.id.toLowerCase(), j]));
  const byId = once((j: Job) => new Map(j.steps.filter((s) => s.id).map((s) => [s.id.toLowerCase(), s])));
  const reads = once((s: Step): { text: string; script: Script; puts: Map<string, Put[]> } => {
    const text = quoteSubs(s.run?.value ?? ''), script = readScript(text), puts = new Map<string, Put[]>();
    for (const x of script.puts) { const l = puts.get(x.name); if (l) l.push(x); else puts.set(x.name, [x]); }
    return { text, script, puts };
  });
  const given = once((s: Step): Given[] => {
    if (!s.run || !/GITHUB_(?:ENV|OUTPUT|PATH)\b|github\.(?:env|output|path)\b|::set-output/.test(s.run.value)) return [];
    const { text, script } = reads(s);
    return [...givenIn(s.run.value, text, script), ...(/\$(?:\{)?env:GITHUB_/i.test(s.run.value) ? givenIn(s.run.value, text, script, true) : [])];
  });
  const js = once((s: Step) => ({ code: actionOf(s) === 'actions/github-script' ? wf.str(wf.get(s.map, 'with')?.value, 'script') : '' }));
  const calls = once((s: Step): Call[] => {
    const { code } = js(s), out: Call[] = [];
    for (const m of code.matchAll(/\bcore\s*\.\s*(setOutput|exportVariable|addPath)\s*\(/g)) {
      const from = m.index + m[0].length, end = closing(code, from), args = code.slice(from, end);
      const name = m[1] === 'addPath' ? null : /^\s*(['"`])([^'"`]{1,200})\1\s*,/.exec(args);
      if (m[1] === 'addPath') out.push({ what: 'PATH', name: '', value: args, call: m[0] });
      else out.push({ what: m[1] === 'setOutput' ? 'OUTPUT' : 'ENV', name: name?.[2]?.toLowerCase() ?? '*', value: name ? args.slice(name[0].length) : args, call: m[0] });
    }
    for (const m of code.matchAll(/^\s{0,40}return\s+([^\n]{1,1000})/gm)) out.push({ what: 'OUTPUT', name: 'result', value: m[1]!, call: 'return' });
    return out;
  });
  // The names that the steps of a job put in $GITHUB_ENV.
  type EnvGift = { step: Step; given: Given | null; value: string };
  const gifts = once((j: Job): Map<string, EnvGift[]> => {
    const out = new Map<string, EnvGift[]>(), put = (k: string, g: EnvGift): void => { const l = out.get(k); if (l) l.push(g); else out.set(k, [g]); };
    for (const s of j.steps) {
      for (const g of given(s)) if (g.file === 'ENV') put(g.key.toLowerCase(), { step: s, given: g, value: '' });
      for (const c of calls(s)) if (c.what === 'ENV') put(c.name, { step: s, given: null, value: c.value });
    }
    return out;
  });
  const foreign = once((j: Job): Foreign[] => {
    if (!events.has('workflow_run')) return [];
    return j.steps.flatMap((s): Foreign[] => {
      const act = actionOf(s), withs = wf.get(s.map, 'with')?.value, id = (k: string): boolean => can(at(s), wf.str(withs, k), RUN, false, 0);
      if (act === 'actions/download-artifact') return id('run-id') ? [{ step: s, dir: wf.str(withs, 'path') }] : [];
      if (act === 'dawidd6/action-download-artifact') return id('run_id') ? [{ step: s, dir: wf.str(withs, 'path') }] : [];
      if (js(s).code) return /\bdownloadArtifact\b/.test(js(s).code) && /\bworkflow_run\b/.test(js(s).code) ? [{ step: s, dir: '' }] : [];
      if (!s.run || !/\bgh\b|\bcurl\b|\bwget\b/.test(s.run.value)) return [];
      for (const c of reads(s).script.cmds) {
        const line = c.words.join(' ');
        const gets = c.words[0] === 'gh' && c.words[1] === 'run' && c.words[2] === 'download' || (/^(?:gh|curl|wget)$/.test(c.words[0]!) && /\/artifacts\/[^ ]*\/zip\b|\barchive_download_url\b/.test(line));
        if (!gets || !(can(at(s), c.live.join(' '), RUN, false, 0, true) || RUN_ID.test(s.run.value))) continue;
        const k = c.words.findIndex((w) => w === '-D' || w === '--dir');
        return [{ step: s, dir: k > 0 ? c.words[k + 1] ?? '' : '' }];
      }
      return [];
    });
  });
  const hasForeign = (p: Place): boolean => foreign(p.job).some((f) => f.step.n < p.n || f.step === p.step);

  // ---------- the questions, as yes or no ----------
  // loose: a value that cannot be told counts as yes. level: 0 sees the env of the step, 1 what is
  // above it, 2 only the env of the workflow.
  const kept = new Map<string, boolean>(), ids = new Map<object, number>();
  const idOf = (o: object): number => { let v = ids.get(o); if (v === undefined) ids.set(o, v = ids.size); return v; };
  let depth = 0;
  const open = new Set<string>();
  // A question about itself, such as T=$(echo "$T"), gets inside: the answer.
  const ask = (key: string, kind: Kind, loose: boolean, make: () => boolean, inside: () => boolean = () => false): boolean => {
    const had = kept.get(key);
    if (had !== undefined) return had;
    if (open.has(key)) return inside();
    if (depth >= MAX_DEPTH || ++work > MAX_WORK) return loose && kind.strict;
    open.add(key); depth++;
    const v = make();
    open.delete(key); depth--;
    kept.set(key, v);
    return v;
  };
  const keyOf = (p: Place, kind: Kind, loose: boolean, level: number, what: string): string => [idOf(p.job), p.n, idOf(kind), loose ? 1 : 0, level, what].join(' ');

  // shell: the text is from a script, so $NAME in it is a name too. subs: its $( ).
  function can(p: Place, text: string, kind: Kind, loose: boolean, level: number, shell = false, subs: readonly string[] = []): boolean {
    if (!text) return false;
    if (kind.raw?.test(text)) return true;
    for (const e of text.includes('${{') ? findExprs(text) : []) if (canExpr(p, e.body, kind, loose, level)) return true;
    if (!shell || !p.step) return false;
    const rest = text.replace(/\$\{\{[^]*?\}\}/g, ' ');
    for (const m of rest.matchAll(SHELL_NAME)) {
      const name = (m[1] ?? m[3])!, changed = !!m[2] && !/^:?[-=?]/.test(m[2]);
      if (canShell(p.step, name, kind, loose) && (!changed || loose)) return true;
    }
    let k = 0;
    for (const c of rest) if (c === RAN) { const sub = subs[k++]; if (sub === undefined ? loose && kind.strict : canSub(p.step, sub, kind, loose)) return true; }
    return false;
  }
  function canExpr(p: Place, body: string, kind: Kind, loose: boolean, level: number): boolean {
    const v = answer(body, (path, json) => kind.asks(path, json) || canPath(p, path, json, kind, loose, level));
    return v ?? (loose && kind.strict);
  }
  function canPath(p: Place, path: string, json: boolean, kind: Kind, loose: boolean, level: number): boolean {
    const bits = path.split('.'), [head, id = ''] = bits;
    if (head === 'env') return bits.length > 1 && canEnv(p, bits.slice(1).join('.'), kind, loose, level, true);
    if (head === 'matrix') {
      return ask(keyOf(p, kind, loose, level, 'matrix'), kind, loose, () => {
        const m = wf.real(wf.get(wf.get(p.job.map, 'strategy')?.value, 'matrix')?.value);
        return !!m?.range && can({ job: p.job, n: -1, step: null }, wf.text.slice(m.range[0], m.range[1]), kind, loose, 2);
      });
    }
    if (head !== 'steps' && head !== 'needs') return false;
    if (bits.length < 4 || bits[2] !== 'outputs') return (bits.length < 3 || bits[2] === 'outputs' || json) && loose && kind.strict;
    const name = bits.slice(3).join('.');
    return ask(keyOf(p, kind, loose, 0, path), kind, loose, () => {
      if (head === 'steps') { const s = byId(p.job).get(id); return !!s && canOutput(s, name, kind, loose); }
      const up = jobIds.get(id);
      if (!up) return false;
      if (up.uses) return loose && kind.strict;
      const out = wf.entries(wf.get(up.map, 'outputs')?.value).find((e) => e.key.toLowerCase() === name), t = out && wf.textOf(out.value);
      return !!t && can({ job: up, n: Infinity, step: null }, t.value, kind, loose, 1);
    });
  }
  function canOutput(s: Step, name: string, kind: Kind, loose: boolean): boolean {
    const unknown = loose && kind.strict;
    if (s.run) {
      const list = given(s).filter((g) => g.file === 'OUTPUT' && (g.key === '*' || g.key.toLowerCase() === name));
      return list.length ? list.some((g) => canGiven(s, g, kind, loose)) : unknown;
    }
    const act = actionOf(s);
    if (act === 'actions/checkout') return can(at(s), wf.str(wf.get(s.map, 'with')?.value, 'ref'), kind, loose, 0);
    if (act !== 'actions/github-script') return unknown;
    const list = calls(s).filter((c) => c.what === 'OUTPUT' && (c.name === name || c.name === '*'));
    return list.length ? list.some((c) => canCode(s, c.value, kind, loose)) : unknown;
  }
  function canGiven(s: Step, g: Given, kind: Kind, loose: boolean): boolean { return can(at(s), g.text, kind, loose, 0, true, g.subs); }
  // Can one of the steps before this place have put it in $GITHUB_ENV? null when none of them gives
  // this name. The answers are kept from the first one on, because each can use the one before it.
  const lists = new Map<string, { all: EnvGift[]; yes: boolean[] }>();
  function canGift(p: Place, key: string, kind: Kind, loose: boolean): boolean | null {
    const id = [idOf(p.job), idOf(kind), loose ? 1 : 0, key].join(' ');
    let l = lists.get(id);
    if (!l) {
      const mine = gifts(p.job).get(key) ?? [], any = gifts(p.job).get('*') ?? [];
      lists.set(id, l = { all: any.length ? [...mine, ...any].sort((a, b) => a.step.n - b.step.n) : mine, yes: [] });
    }
    const { all, yes } = l;
    let lo = 0, hi = all.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid]!.step.n < p.n) lo = mid + 1; else hi = mid; }
    if (!lo) return null;
    for (let i = yes.length; i < lo; i = yes.length) {
      const g = all[i]!, v = (i > 0 && yes[i - 1]!) || (g.given ? canGiven(g.step, g.given, kind, loose) : canCode(g.step, g.value, kind, loose));
      if (yes.length === i) yes.push(v);
    }
    return yes[lo - 1]!;
  }
  // asked: by its name in ${{ }}, not as $NAME in a script.
  function canEnv(p: Place, name: string, kind: Kind, loose: boolean, level: number, asked: boolean): boolean {
    const key = name.toLowerCase();
    return ask(keyOf(p, kind, loose, level, 'env ' + key + (asked ? '' : ' $')), kind, loose, () => {
      if (level < 1 && p.step) { const t = envOf(p.step.map).get(key); if (t) return can(p, t.value, kind, loose, 1); }
      let found = false;
      if (level < 2) {
        const had = canGift(p, key, kind, loose);
        if (had) return true;
        found = had === false;
        const t = envOf(p.job.map).get(key);
        if (t) return can({ job: p.job, n: -1, step: null }, t.value, kind, loose, 2);
      }
      const t = wf.root && envOf(wf.root).get(key);
      if (t) return can({ job: p.job, n: -1, step: null }, t.value, kind, loose, 3);
      if (key === 'github_head_ref') return kind.asks('github.head_ref', false);
      if (found || /^(?:github|runner)_|^(?:ci|home|path|pwd|user|shell)$/.test(key)) return false;
      return loose && kind.strict;
    });
  }
  function canShell(s: Step, name: string, kind: Kind, loose: boolean): boolean {
    const { script, puts: all } = reads(s), puts = all.get(name) ?? [], env = (): boolean => canEnv(at(s), name, kind, loose, 0, false);
    if (!puts.length) return script.sets.has(name) ? loose && kind.strict : env();
    return ask(keyOf(at(s), kind, loose, 0, 'sh ' + name), kind, loose, () => puts.some((x) => can(at(s), x.live, kind, loose, 0, true, x.subs) || (!x.live && loose && kind.strict && script.cmds.some((c) => c.gives === name))), env);
  }
  // The script in a $( ), or a command that writes to a file.
  function canSub(s: Step, sub: string, kind: Kind, loose: boolean): boolean {
    return ask(keyOf(at(s), kind, loose, 0, 'sub ' + sub), kind, loose, () => {
      const file = /^\s*<\s*(\S+)\s*$/.test(sub), list: Cmd[] = file ? [] : readScript(quoteSubs(sub)).cmds, all = list.map((c) => c.words[0]!);
      if (kind.lines && ONE_LINE.test(sub)) return false;
      if (kind.asked?.test(sub)) return true;
      if (all.length && OTHER.test(all.at(-1)!)) return false;
      // A field of the file that holds the event.
      if (/\bjq\b/.test(sub) && /\bGITHUB_EVENT_PATH\b|\bgithub\.event_path\b/.test(sub)) {
        for (const m of sub.matchAll(/(?<![\w)\]])((?:\.[A-Za-z_]\w*)+)/g)) if ((kind.lines ? manyLines : kind.asks)('github.event' + m[1]!.toLowerCase(), false)) return !CLEANED.test(sub) || (loose && !kind.lines);
      }
      const same = (file || all.every((x) => SAME.test(x) || x === 'jq')) && !CLEANED.test(sub);
      if (kind.files && hasForeign(at(s)) && (file || list.some((c) => /^(?:cat|jq|head|tail|grep|sed|awk|cut|tr|unzip)$/.test(c.words[0]!) && !c.doc && !c.lines && !c.here && (c.words[0] !== 'tr') && !list.some((x) => /^(?:echo|printf|gh|curl|git)$/.test(x.words[0]!)))) && !/GITHUB_EVENT_PATH|\/proc\/|\/etc\//.test(sub)) return same || (loose && !kind.lines && !CLEANED.test(sub));
      const inner = list.some((c) => can(at(s), [...c.live, c.doc].join(' '), kind, loose, 0, true, [...c.subs, ...subsOf(c.doc)]));
      if (inner) return same || (loose && (kind.strict || !CLEANED.test(sub)));
      if (!loose || !kind.strict) return false;
      return !(list.length && list.every((c) => (c.words[0] === 'git' && OWN_GIT.test(c.words.slice(1).find((w) => !w.startsWith('-')) ?? '')) || SAME.test(c.words[0]!)));
    });
  }
  // A piece of the JavaScript of actions/github-script.
  function canCode(s: Step, value: string, kind: Kind, loose: boolean): boolean {
    return ask(keyOf(at(s), kind, loose, 0, 'js ' + value), kind, loose, () => {
      const { code } = js(s);
      let v = value;
      // const x = ... above it.
      const one = /^\s*([A-Za-z_$][\w$]*)\b(?!\s*[(.])/.exec(v)?.[1];
      if (one) { const def = new RegExp('\\b(?:const|let|var)\\s+' + one.replace(/\$/g, '\\$') + '\\s*=\\s*([^\\n]{1,1000})').exec(code)?.[1]; if (def) v = def; }
      if (/^\s*(?:(['"`])(?:(?!\1|\$\{)[^\\])*\1|\d+|true|false)\s*;?\s*$/.test(v)) return false;
      if (/\b(?:Number|parseInt|Boolean)\s*\(|\.(?:length|includes|startsWith|endsWith|test|some|every|indexOf)\b|===?|!==?/.test(v)) return loose && kind.strict;
      const changed = /\.(?:replace|replaceAll|match|split|slice|substring)\s*\(/.test(v);
      const from = kind.lines ? manyLines : kind.asks;
      for (const m of v.matchAll(/\bcontext\s*\.\s*payload((?:\s*[?!]?\.\s*[A-Za-z_]\w*)+)/g)) {
        const bits = m[1]!.replace(/[\s?!]/g, '').toLowerCase().split('.').slice(1);
        for (let k = 1; k <= bits.length; k++) if (from('github.event.' + bits.slice(0, k).join('.'), false)) return !changed || (loose && !kind.lines);
      }
      if (kind.asked?.test(v) || kind.raw?.test(v)) return true;
      for (const m of v.matchAll(/\bprocess\s*\.\s*env\s*\.\s*([A-Za-z_]\w*)/g)) if (canEnv(at(s), m[1]!, kind, loose, 0, false)) return !changed || loose;
      if (can(at(s), v, kind, loose, 0)) return true;
      return loose && kind.strict;
    });
  }
  const origin = (f: (loose: boolean) => boolean): Origin => (f(false) ? 'yes' : f(true) ? 'unsure' : 'no');
  return {
    value: (p, text, kind) => origin((l) => can(p, text, kind, l, 0)),
    expr: (p, body, kind) => origin((l) => canExpr(p, body, kind, l, 0)),
    shell: (s, name, kind) => origin((l) => canShell(s, name, kind, l)),
    given,
    givenValue: (s, g, kind) => origin((l) => canGiven(s, g, kind, l)),
    foreign,
    fromCode: (s) => calls(s).map((x) => ({ file: x.what, call: x.call, origin: (kind) => origin((l) => canCode(s, x.value, kind, l)) })),
  };
}
// The place of the ) that belongs to a ( before from.
function closing(code: string, from: number): number {
  let depth = 1, quote = '';
  for (let i = from; i < code.length; i++) {
    const c = code[i]!;
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && !--depth) return i;
  }
  return code.length;
}
