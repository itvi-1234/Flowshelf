// Reads a workflow file into jobs and steps, and keeps the place of each part in the text.
// The yaml package is passed in, so the page loads it only when there is something to check.
import type { Alias, Node, Pair, Scalar, YAMLMap } from 'yaml';

export type Yaml = typeof import('yaml');
export const loadYaml = (): Promise<Yaml> => import('yaml');

export const MAX_TEXT = 300_000;
const MAX_JOBS = 1000, MAX_STEPS = 5000, MAX_LEVELS = 3;

// One "key: value". from: where the key starts.
export interface Entry { key: string; from: number; to: number; value: Node | null }
// A piece of text in the file. from and to include its quotes, or the | of a block.
export interface Text { value: string; from: number; to: number; node: Scalar }
export interface Step {
  job: Job; n: number; map: YAMLMap; from: number; to: number;
  name: string; id: string; uses: Text | null; run: Text | null;
}
export interface Job {
  id: string; from: number; map: YAMLMap; name: string;
  needs: Text[]; uses: Text | null; steps: Step[];
}
// text: what is wrong, in simple words.
// title: when it is not that the file cannot be read.
export interface Broken { from: number; to: number; text: string; how?: string; title?: string }

export interface Workflow {
  text: string;
  // The file cannot be read at all: no other check can run.
  fatal: Broken[];
  root: YAMLMap | null;
  events: Entry[];
  jobs: Job[];
  jobById: Map<string, Job>;
  // The 1-based line of a place in the text.
  lineAt(at: number): number;
  lineStart(at: number): number;
  // The end of the line, before its new line.
  lineEnd(at: number): number;
  entries(map: Node | null | undefined): Entry[];
  get(map: Node | null | undefined, key: string): Entry | undefined;
  real(node: Node | null | undefined): Node | null;
  textOf(node: Node | null | undefined): Text | null;
  str(map: Node | null | undefined, key: string): string;
  items(node: Node | null | undefined): Node[];
  isMap(node: Node | null | undefined): node is YAMLMap;
}

const YAML_ERROR: ReadonlyMap<string, string> = new Map([
  ['TAB_AS_INDENT', 'A tab is used at the start of this line. YAML takes only spaces there.'],
  ['BAD_INDENT', 'The spaces at the start of this line do not fit the lines above.'],
  ['BLOCK_AS_IMPLICIT_KEY', 'This line has a second ": " in it. Put the whole value in quotes.'],
  ['MISSING_CHAR', 'Something is missing here, such as a :, a - or a closing quote.'],
  ['MULTILINE_IMPLICIT_KEY', 'This name goes over more than one line. A : may be missing.'],
  ['BAD_SCALAR_START', 'A value cannot start with this character. Put the value in quotes.'],
  ['BAD_ALIAS', 'This * name does not point to an & name above it. If it is only text, put it in quotes.'],
  ['MULTIPLE_DOCS', 'There is a second document (---) in this file. A workflow file holds one.'],
  ['UNEXPECTED_TOKEN', 'This text does not fit here. Check the spaces and quotes around it.'],
]);

export function tidy(text: string): string { return text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'); }

export function readWorkflow(Y: Yaml, raw: string): Workflow {
  const text = tidy(raw);
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const row = (at: number): number => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid]! <= at) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const targets = new Map<Alias, Node>();
  const cache = new WeakMap<YAMLMap, { list: Entry[]; by: Map<string, Entry> }>();

  const real = (node: Node | null | undefined): Node | null => {
    let n: Node | null = node ?? null;
    for (let i = 0; n && Y.isAlias(n); i++) n = i < 5 ? targets.get(n) ?? null : null;
    return n;
  };
  const isMap = (node: Node | null | undefined): node is YAMLMap => Y.isMap(node);
  const textOf = (node: Node | null | undefined): Text | null => {
    const n = real(node);
    if (!n || !Y.isScalar(n) || !n.range) return null;
    const value = typeof n.value === 'string' ? n.value : n.value === null || n.value === undefined ? '' : n.source ?? String(n.value);
    return { value, from: n.range[0], to: n.range[1], node: n };
  };
  const index = (node: Node | null | undefined) => {
    const map = real(node);
    if (!isMap(map)) return { list: [], by: new Map<string, Entry>() };
    let got = cache.get(map);
    if (!got) {
      got = { list: [], by: new Map() };
      for (const p of map.items as Pair<Node, Node | null>[]) {
        const k = textOf(p.key);
        if (!k) continue;
        const e: Entry = { key: k.value, from: k.from, to: k.to, value: p.value ?? null };
        got.list.push(e);
        if (!got.by.has(e.key)) got.by.set(e.key, e);
      }
      cache.set(map, got);
    }
    return got;
  };
  const wf: Workflow = {
    text, fatal: [], root: null, events: [], jobs: [], jobById: new Map(),
    lineAt: (at) => row(at) + 1,
    lineStart: (at) => starts[row(at)]!,
    lineEnd: (at) => { const r = row(at); return r + 1 < starts.length ? starts[r + 1]! - 1 : text.length; },
    entries: (map) => index(map).list,
    get: (map, key) => index(map).by.get(key),
    real, textOf, isMap,
    str: (map, key) => textOf(index(map).by.get(key)?.value)?.value ?? '',
    items: (node) => { const n = real(node); return Y.isSeq(n) ? n.items as Node[] : []; },
  };
  const big = (why: string): Workflow => { wf.fatal.push({ from: 0, to: 0, title: 'This file is too big to check here', text: why }); return wf; };
  const stop = (why: string, from = 0, to = from, how?: string): Workflow => { wf.fatal.push({ from, to, text: why, how }); return wf; };

  if (text.length > MAX_TEXT) return big('The limit is ' + MAX_TEXT / 1000 + ' kB.');
  if (!text.trim()) return stop('This file is empty.');
  let root: Node | null;
  try {
    // Twin keys are checked in rules.ts: the package compares every pair of keys, which is slow on a big file.
    const doc = Y.parseDocument(text, { uniqueKeys: false, prettyErrors: false, logLevel: 'silent', merge: false });
    for (const e of doc.errors.slice(0, 5)) {
      wf.fatal.push({ from: e.pos[0], to: e.pos[1], text: YAML_ERROR.get(e.code) ?? 'YAML cannot read this line. Check its spaces and quotes.' });
    }
    if (wf.fatal.length) return wf;
    root = doc.contents;
    const lost = linkAliases(Y, root, targets);
    if (lost?.range) return stop(YAML_ERROR.get('BAD_ALIAS')!, lost.range[0], lost.range[1]);
  } catch {
    return stop('This file is nested too deep to read.');
  }
  if (!isMap(root)) return stop('This is not a workflow file. A workflow has names with values, starting with name:, on: and jobs:.');
  wf.root = root;
  if (!wf.get(root, 'jobs') && wf.get(root, 'runs')) return stop('This looks like an action.yml, the file of an action. This page checks workflow files (.github/workflows/).');
  readEvents(wf);
  if (!readJobs(wf)) return big('It has too many jobs or steps. The limit is ' + MAX_JOBS + ' jobs and ' + MAX_STEPS + ' steps.');
  return wf;
}

// Points each *name at the last &name before it. One pass, without recursion. Gives the first
// *name that points to nothing.
function linkAliases(Y: Yaml, root: Node | null, targets: Map<Alias, Node>): Alias | null {
  const named = new Map<string, Node>(), stack: unknown[] = [root];
  while (stack.length) {
    const n = stack.pop();
    if (Y.isPair(n)) { stack.push(n.value, n.key); continue; }
    if (Y.isAlias(n)) { const t = named.get(n.source); if (!t) return n; targets.set(n, t); continue; }
    if (!Y.isNode(n)) continue;
    if ((Y.isScalar(n) || Y.isCollection(n)) && n.anchor) named.set(n.anchor, n);
    if (Y.isCollection(n)) for (let i = n.items.length - 1; i >= 0; i--) stack.push(n.items[i]);
  }
  return null;
}

function readEvents(wf: Workflow): void {
  const on = wf.get(wf.root, 'on');
  if (!on) return;
  const node = wf.real(on.value);
  if (wf.isMap(node)) { wf.events = wf.entries(node); return; }
  for (const x of wf.textOf(node) ? [node] : wf.items(node)) {
    const t = wf.textOf(x);
    if (t?.value) wf.events.push({ key: t.value, from: t.from, to: t.to, value: null });
  }
}

function readJobs(wf: Workflow): boolean {
  let total = 0;
  for (const e of wf.entries(wf.get(wf.root, 'jobs')?.value)) {
    const map = wf.real(e.value);
    if (!wf.isMap(map)) continue;
    const needs = wf.get(map, 'needs')?.value, one = wf.textOf(needs);
    const job: Job = {
      id: e.key, from: e.from, map, name: wf.str(map, 'name'), uses: wf.textOf(wf.get(map, 'uses')?.value), steps: [],
      needs: one ? (one.value ? [one] : []) : wf.items(needs).map((x) => wf.textOf(x)).filter((x) => x !== null),
    };
    const add = (list: Node[], level: number): boolean => {
      for (const x of list) {
        const m = wf.real(x);
        if (!wf.isMap(m)) continue;
        if (++total > MAX_STEPS) return false;
        // Steps that run side by side are read as steps one after another.
        const group = wf.items(wf.get(m, 'parallel')?.value);
        if (group.length && level < MAX_LEVELS) { if (!add(group, level + 1)) return false; continue; }
        job.steps.push({
          job, n: job.steps.length, map: m, from: wf.entries(m)[0]?.from ?? m.range?.[0] ?? 0, to: m.range?.[1] ?? 0,
          name: wf.str(m, 'name'), id: wf.str(m, 'id'),
          uses: wf.textOf(wf.get(m, 'uses')?.value), run: wf.textOf(wf.get(m, 'run')?.value),
        });
      }
      return true;
    };
    if (!add(wf.items(wf.get(map, 'steps')?.value), 0)) return false;
    wf.jobs.push(job);
    if (!wf.jobById.has(job.id)) wf.jobById.set(job.id, job);
    if (wf.jobs.length > MAX_JOBS) return false;
  }
  return true;
}

// ---------- uses: ----------
export type Uses =
  | { kind: 'local' }
  | { kind: 'docker'; pinned: boolean }
  | { kind: 'repo'; owner: string; repo: string; path: string; ref: string }
  | { kind: 'odd' };

export function readUses(value: string): Uses {
  const s = value.trim();
  if (/^(?:\.{1,2}|\$)\//.test(s)) return { kind: 'local' };
  if (/^docker:\/\//i.test(s)) return { kind: 'docker', pinned: /@sha256:[0-9a-f]{64}$/i.test(s) };
  const m = /^([A-Za-z0-9][A-Za-z0-9_-]{0,38})\/([A-Za-z0-9._-]{1,100})((?:\/[A-Za-z0-9._-]{1,100}){0,20})@([^\s@{}]{1,200})$/.exec(s);
  return m ? { kind: 'repo', owner: m[1]!, repo: m[2]!, path: m[3]!, ref: m[4]! } : { kind: 'odd' };
}
// 'owner/repo' in lower case, or '' for anything that is not an action in a repo.
export function actionOf(step: Step): string {
  const u = step.uses ? readUses(step.uses.value) : null;
  return u?.kind === 'repo' ? (u.owner + '/' + u.repo).toLowerCase() : '';
}
export function isPinned(ref: string): boolean { return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(ref); }
// The first word of the comment behind a value: 'v4.1.0' in "uses: a/b@<sha> # v4.1.0", also behind
// the } or ] around it.
export function commentWord(wf: Workflow, at: number): string {
  return /^(?:[^#\n]*[,}\]])?\s+#\s*([A-Za-z0-9][A-Za-z0-9._\/+-]{0,99})/.exec(wf.text.slice(at, Math.min(wf.lineEnd(at), at + 300)))?.[1] ?? '';
}
