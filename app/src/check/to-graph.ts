// Turns a workflow into builder blocks. Everything the blocks cannot hold is in `lost`, with its
// line, so nothing goes away without a word. `changes` are small things that will be different.
// The builder and the yaml package are passed in, so the page loads them only when they are wanted.
import { isSha, refError } from '../builder/core/action-meta.ts';
import type { Builder } from '../builder/core/compile.ts';
import { cronIssue } from '../builder/core/cron.ts';
import { envNameIssue, plainIf, settingChecks } from '../builder/core/job-extra.ts';
import { CACHES, LINUX, MAC, MATRIX_KEY, serviceOf, WINDOWS } from '../builder/core/more-blocks.ts';
import { PERMISSION_SCOPES } from '../builder/core/permissions.ts';
import type { Access } from '../builder/core/permissions.ts';
import { PUBLISH_ONE } from '../builder/core/registries.ts';
import type { AnyProps, BlockDef, BlockType, Edge, Graph, GraphNode, Lang, SetupLang, TypeName } from '../builder/core/types.ts';
import { slug } from '../builder/core/yaml.ts';
import { finder, findPublish, withAnyPins } from './our-jobs.ts';
import type { Finder, OurBlock } from './our-jobs.ts';
import { actionOf, commentWord, isPinned, readUses, readWorkflow } from './parse.ts';
import type { Entry, Job, Step, Workflow, Yaml } from './parse.ts';
import { USES_GIT } from './rules.ts';
import { commands, isTest } from './shell.ts';
import { findExprs } from './taint.ts';
import type { Node } from 'yaml';

export interface Lost { line: number; text: string }
export interface Blocks {
  // null when no part of the file fits.
  graph: Graph | null;
  lost: Lost[];
  changes: string[];
}

const SETUP: ReadonlyMap<string, { type: BlockType; gives: TypeName; key: string; off: string }> = new Map([
  ['actions/checkout', { type: 'checkout', gives: 'code', key: '', off: 'persist-credentials' }],
  ['actions/setup-node', { type: 'setupNode', gives: 'node', key: 'node-version', off: 'package-manager-cache' }],
  ['actions/setup-python', { type: 'setupPython', gives: 'python', key: 'python-version', off: '' }],
  ['actions/setup-java', { type: 'setupJava', gives: 'java', key: 'java-version', off: '' }],
  ['actions/setup-go', { type: 'setupGo', gives: 'go', key: 'go-version', off: 'cache' }],
]);
const INPUT = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const GIT_TOOL = /\bgit\b|\b(?:semantic-release|lerna|changeset|release-it|goreleaser)\b/;
const TOKEN = /\bsecrets\s*\.\s*GITHUB_TOKEN\b|\bgithub\s*\.\s*token\b|\bgh\s+[a-z]|\bgit\s+push\b/i;
const NODE_CMD = /^(?:npm|npx|node|yarn|pnpm|vitest|jest)$/, PY_CMD = /^(?:python[\d.]*|pytest|tox|nox|uv|poetry|pipenv)$/, JAVA_CMD = /^(?:mvnw?|gradlew?)$/;
// The runner of GitHub has Rust, so its commands need no set-up block.
const needsSetup = (l: Lang): l is SetupLang => l !== 'rust';

function short(s: string): string { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 60 ? t.slice(0, 57) + '...' : t; }
function stepName(s: Step): string { return s.name ? '"' + short(s.name) + '"' : s.uses ? short(s.uses.value.split('@')[0]!) : s.run ? '"' + short(s.run.value) + '"' : 'step ' + (s.n + 1); }
// The version a person reads: the tag in the comment of a pinned action, else what is after the @.
function versionOf(wf: Workflow, s: Step): string {
  const u = s.uses ? readUses(s.uses.value) : null;
  if (u?.kind !== 'repo') return '';
  const tag = isPinned(u.ref) ? commentWord(wf, s.uses!.to) : '';
  return tag && !refError(tag) ? tag : u.ref;
}
// The text of all expressions, without the words in quotes.
function exprsOf(text: string): string { return text.includes('${{') ? findExprs(text).map((e) => e.body.replace(/'[^']*'/g, "''")).join('\n') : ''; }

export function toBlocks(Y: Yaml, wf: Workflow, b: Builder, fileName = ''): Blocks {
  // Some blocks need others around them. A job where they do not fit is read again as plain steps.
  const plain = new Set<Job>();
  for (;;) {
    const { again, ...made } = attempt(Y, wf, b, fileName, plain);
    if (!again.length) return made;
    for (const j of again) plain.add(j);
  }
}

// More variables than this, counted for each job, are too many for the blocks.
const MAX_ENV = 2000;
function attempt(Y: Yaml, wf: Workflow, b: Builder, fileName: string, plain: ReadonlySet<Job>): Blocks & { again: Job[] } {
  const lost: Lost[] = [], changes = new Set<string>();
  const lose = (at: number, text: string): void => { if (!lost.some((l) => l.text === text)) lost.push({ line: wf.lineAt(at), text }); };
  if (wf.fatal.length || !wf.root) return { graph: null, lost: [{ line: 1, text: 'The file cannot be read.' }], changes: [], again: [] };

  // What every job of the builder looks like, read from a small file it makes.
  const sample = readWorkflow(Y, b.compile({ nodes: [{ id: 'a', type: 'start', x: 0, y: 0 }, { id: 'b', type: 'checkout', x: 0, y: 0 }], edges: [{ from: 'a', to: 'b' }] }).files[0]!.text);
  const runner = sample.str(sample.jobs[0]!.map, 'runs-on'), limit = sample.str(sample.jobs[0]!.map, 'timeout-minutes');

  const nodes: GraphNode[] = [], edges: Edge[] = [];
  const put = (type: BlockType, props: Record<string, unknown>): string => { const id = 'n' + (nodes.length + 1); nodes.push({ id, type, x: 0, y: 0, props }); return id; };
  const ours = findPublish(Y, wf, b), pub = ours[0] ?? null, r = pub?.r ?? null;
  const inBlock = new Set(pub?.jobs), first = pub?.jobs[0], last = pub?.jobs.at(-1);
  const name = wf.str(wf.root, 'name'), start = put('start', {});
  // A registry may trust one file name, so the name a publish file says for itself is kept.
  const said = r ? /^# Put this file at \.github\/workflows\/([A-Za-z0-9._-]{1,100}\.ya?ml)\.$/m.exec(wf.text)?.[1] ?? r.workflow : '';
  const when = events(wf, lose, changes, pub?.sameInputs ?? false, r?.title ?? '');
  nodes[0]!.props = {
    workflowName: name || 'Workflow', fileName: /^[A-Za-z0-9._-]{1,100}\.ya?ml$/.test(fileName) ? fileName : said || slug(name || 'workflow').slice(0, 60) + '.yml',
    ...when,
  };
  if (r && !when['onManual']) changes.add('You can also start the file by hand: ' + r.title + ' adds that, with a dry run box.');

  // ---- the top of the file ----
  for (const e of wf.entries(wf.root)) {
    if (/^(?:name|on|permissions|jobs|env)$/.test(e.key)) continue;
    if (e.key === 'concurrency' && pub?.sameQueue) continue;
    lose(e.from, short(e.key) + ' at the top of the file');
  }
  const topEnv = wf.entries(wf.get(wf.root, 'env')?.value), others = topEnv.filter((e) => !pub?.env.has(e.key)).map((e) => e.key);
  const small = topEnv.length * (wf.jobs.length - inBlock.size) <= MAX_ENV, envLine = wf.get(wf.root, 'env')?.from ?? 0;
  if (others.length && !small) lose(envLine, 'env at the top of the file (' + short(others.join(', ')) + ')');
  else if (others.length && r) lose(envLine, 'env at the top of the file (' + short(others.join(', ')) + '). The jobs of ' + r.title + ' do not get it.');
  if (topEnv.length && small && wf.jobs.length > inBlock.size) changes.add('The variables at the top of the file go to each job.');
  const scripts = wf.jobs.flatMap((j) => j.steps).flatMap((s) => [s.run, wf.textOf(wf.get(wf.get(s.map, 'with')?.value, 'script')?.value)]).filter((t) => t !== null).sort((x, y) => x.from - y.from);
  if (hasComment(wf, scripts)) changes.add('The comments in the file are not kept.');

  // ---- jobs ----
  const find = finder(Y, wf, b, when['onSchedule'] === true), blocks = new Map<Job, OurBlock>();
  const ends = new Map<Job, string>(), heads = new Map<Job, string>(), names = new Set<string>(), added = new Set<Job>();
  // The name of each job, how its text is written in the blocks, and the jobs with something lost.
  const nameOf = new Map<Job, string>(), fills = new Map<Job, Fill>(), touched = new Set<Job>(), jobAt = new Map<string, Job>(), special = new Set<Job>(), conds = new Map<Job, string>();
  const put2 = (j: Job, type: BlockType, props: Record<string, unknown>): string => { const at = put(type, props); jobAt.set(at, j); return at; };
  for (const j of inBlock) { const n = short(j.name || j.id); names.add(n); nameOf.set(j, n); }
  // What must be done before the publish block. Only a check above it holds it back.
  const above = new Set<Job>(first ? [first] : []);
  for (const j of above) for (const n of j.needs) { const up = wf.jobById.get(n.value); if (up) above.add(up); }
  const out = new Map(wf.jobs.filter((j) => !inBlock.has(j)).map((j) => [j, ours.some((x) => x.jobs.includes(j)) ? { at: j.from, text: PUBLISH_ONE } : leftOut(wf, j, when['onPR'] === true)]));
  // A condition can only read jobs that are there.
  for (let more = true; more;) {
    more = false;
    for (const j of wf.jobs) for (const id of out.get(j) === null ? readsJobs(plainIf(wf.str(j.map, 'if'))) : []) {
      const up = wf.jobById.get(id);
      if (up && !out.get(up) && j.needs.some((n) => n.value === id) && !(r && inBlock.has(up))) continue;
      out.set(j, { at: wf.get(j.map, 'if')!.from, text: 'its condition reads job ' + short(id) + ', which is not there.' });
      more = true;
      break;
    }
  }
  const rightsOf = new Map<Job, Record<string, Access>>();
  // The names of saved files that a Save files block makes, each with its job.
  const saved = new Map<string, Job>();
  for (const j of wf.jobs) if (out.get(j) === null && !plain.has(j)) for (const s of j.steps) if (actionOf(s) === 'actions/upload-artifact') { const x = find.step(s, !!wf.get(j.map, 'strategy'), new Set()); if (x) saved.set(String(x.props['artifact']), j); }
  const savedFor = (j: Job): ReadonlySet<string> => {
    if (!saved.size) return new Set();
    const up = new Set<Job>([j]);
    for (const x of up) for (const n of x.needs) { const o = wf.jobById.get(n.value); if (o) up.add(o); }
    return new Set([...saved].filter(([, o]) => o !== j && up.has(o)).map(([k]) => k));
  };

  for (const j of wf.jobs) {
    if (r && inBlock.has(j)) {
      if (j !== first) continue;
      const at = put(r.type, {});
      heads.set(j, at); ends.set(j, at); ends.set(last!, at);
      for (const c of pub!.changes) changes.add(c);
      for (const l of pub!.lost) lose(l.at, l.text);
      continue;
    }
    const id = short(j.id), why = out.get(j);
    if (why) { lose(why.at, 'Job ' + id + ': ' + why.text + ' The whole job is left out.'); continue; }
    const gone: Lose = (at, text) => { touched.add(j); lose(at, text); }, simple = plain.has(j);
    const jobPermissions: Record<string, Access> = { ...rights(wf, j, gone, changes) };
    const own = simple ? null : find.job(j, jobPermissions);
    if (own) { blocks.set(j, own); special.add(j); for (const u of own.uses) version(wf, j.steps.slice(0, own.steps), u, changes); }
    for (const [k, v] of Object.entries(own?.perms ?? {})) if (jobPermissions[k] === v) delete jobPermissions[k];
    rightsOf.set(j, jobPermissions);

    const m = matrixOf(wf, b, j, gone, changes, runner, simple || (!!own && !!b.BLOCKS[own.type].solo));
    fills.set(j, m.fill);
    if (m.made) special.add(j);
    const runs = wf.get(j.map, 'runs-on'), axis = axisOf(wf, j), labels = wf.items(runs?.value), on = m.machine || (wf.textOf(labels.length === 1 ? labels[0] : runs?.value)?.value.trim() ?? '');
    if (m.systems) { /* The matrix block says the machines. */ }
    else if (on === 'ubuntu-latest') changes.add('Jobs run on ' + runner + ', not on ubuntu-latest.');
    else if (on !== runner) {
      const what = axis && !m.machine ? 'takes its machine from the matrix (' + axis + ')' : on ? 'runs on ' + short(on) : labels.length ? 'asks for a runner with more than one label' : wf.entries(runs?.value).length ? 'runs on a group of runners' : 'has no runs-on, so GitHub does not know which machine to use';
      gone(runs?.from ?? j.from, 'Job ' + id + ' ' + what + '. The builder uses ' + runner + '.');
    }
    const time = wf.str(j.map, 'timeout-minutes').trim(), max = String(Math.max(Number(limit), (own && b.BLOCKS[own.type].minutes) ?? 0));
    if (!time) changes.add('Each job gets a time limit of ' + limit + ' minutes.');
    else if (time !== max) gone(wf.get(j.map, 'timeout-minutes')!.from, 'Job ' + id + ' has a time limit of ' + short(time) + ' minutes. The builder uses ' + max + '.');
    for (const e of wf.entries(j.map)) {
      if (/^(?:name|needs|runs-on|timeout-minutes|permissions|steps|env|strategy|if|environment|services)$/.test(e.key) || own?.keys.includes(e.key)) continue;
      if (e.key === 'defaults' && m.bash && sameBash(wf, e)) continue;
      gone(e.from, short(e.key) + ' of job ' + id);
    }

    // ---- its settings ----
    const settings: Record<string, unknown> = {}, place = wf.get(j.map, 'environment');
    if (place) {
      const name = m.fill(wf.textOf(place.value)?.value ?? wf.str(place.value, 'name')).trim();
      if (name && !(own?.type === 'deployPages' && name === 'github-pages')) settings['jobEnvironment'] = name;
      for (const e of wf.entries(place.value)) if (e.key !== 'name' && !(e.key === 'url' && own?.type === 'deployPages')) gone(e.from, short(e.key) + ' of the environment of job ' + id);
    }
    const cond = own ? own.cond : plainIf(wf.str(j.map, 'if'));
    if (cond) { settings['jobIf'] = cond; conds.set(j, cond); }
    const env = new Map<string, string>(), noEnv: string[] = small ? [] : topEnv.map((e) => e.key);
    for (const e of [...(small ? topEnv : []), ...wf.entries(wf.get(j.map, 'env')?.value)]) {
      const value = m.fill(wf.textOf(e.value)?.value ?? ''), bad = envIssue(e.key, value, m);
      if (bad) { noEnv.push(e.key); env.delete(e.key); gone(e.from, 'The variable ' + short(e.key) + ' of job ' + id + ': ' + bad); } else env.set(e.key, value);
    }
    const databases = servicesOf(wf, j, env, gone, changes, simple || (!!own && !!b.BLOCKS[own.type].solo));
    if (databases.length) special.add(j);
    if (env.size) settings['jobEnv'] = Object.fromEntries(env);
    if (Object.keys(jobPermissions).length) settings['jobPermissions'] = jobPermissions;

    let jobName = nameIn(j, m);
    if (names.has(jobName)) jobName += ' (' + id + ')';
    names.add(jobName);
    nameOf.set(j, jobName);
    const made = stepsOf(wf, b, j, {
      lose: gone, changes, matrix: m, noEnv, steps: j.steps.slice(own?.steps ?? 0), cloud: own?.type === 'cloudLogin', find: simple ? null : find, saved: savedFor(j),
      waits: !r || above.has(j), odd: () => touched.add(j), special: () => special.add(j),
    });
    const list: Made[] = [...(own ? [own] : []), ...(m.made ? [m.made] : []), ...databases, ...made.list];
    if (!own && !made.list.length) { gone(j.from, 'Job ' + id + ': none of its steps fit. The whole job is left out.'); continue; }
    if (made.added) added.add(j);
    list.forEach((x, i) => {
      const at = put2(j, x.type, i ? x.props : { ...x.props, jobName, ...settings });
      if (i) edges.push({ from: ends.get(j)!, to: at }); else heads.set(j, at);
      ends.set(j, at);
    });
  }
  if (!heads.size) return { graph: null, lost: inOrder(lost), changes: [...changes], again: [] };

  // ---- the lines between jobs ----
  // A job that is left out: what waits for it waits for the jobs before it.
  const before = (j: Job, seen: Set<Job>): Job[] => j.needs.flatMap((n) => {
    const up = wf.jobById.get(n.value);
    if (!up || seen.has(up)) return [];
    seen.add(up);
    if (r && inBlock.has(up)) {
      if (up !== last) touched.add(j);
      if (up !== last) lose(n.from, 'Job ' + short(j.id) + ' waits only for job ' + short(up.id) + '. After the block ' + r.title + ' it waits for all its jobs.');
      return [first!];
    }
    if (heads.has(up)) return [up];
    touched.add(j);
    lose(n.from, 'Job ' + short(j.id) + ' waits for job ' + short(up.id) + ', which is left out.');
    return before(up, seen);
  });
  const needs = new Map([...heads.keys()].map((j) => [j, [...new Set(before(j, new Set()))]]));
  // A block that reads the image waits for the job that makes it on its own.
  const reaches = (from: Job, to: Job): boolean => { const seen = new Set([from]); for (const x of seen) for (const n of needs.get(x) ?? []) seen.add(n); return seen.delete(from) && seen.has(to); };
  for (const [j, list] of needs) if (/^(?:scan|sign)Image$/.test(blocks.get(j)?.type ?? '')) needs.set(j, list.filter((n) => blocks.get(n)?.type !== 'buildImage' || !list.some((o) => o !== n && reaches(o, n))));
  const waiting = new Map<Job, number>();
  for (const list of needs.values()) for (const n of list) waiting.set(n, (waiting.get(n) ?? 0) + 1);
  // These blocks are always a job of their own, or start one.
  const defOf = (j: Job): Partial<BlockDef> => { const x = blocks.get(j); return x ? b.BLOCKS[x.type] : {}; };
  for (const [j, list] of needs) {
    const head = heads.get(j)!;
    for (const n of list) edges.push({ from: ends.get(n)!, to: head });
    // One block after one block is one job. A line from Start as well keeps them two jobs. A
    // publish block always has its own jobs.
    if (!list.length || (list.length === 1 && waiting.get(list[0]!) === 1 && j !== first && list[0] !== first && !defOf(j).solo && !defOf(j).opens && !defOf(list[0]!).solo)) edges.push({ from: start, to: head });
  }
  const graph = b.migrate(b.layout({ nodes, edges })), ready = (): Graph => ({ nodes: graph.nodes.map((n) => withAnyPins(b, n)), edges });

  // ---- does the file the blocks make do the same? ----
  let result = b.compile(ready());
  // The builder gives the jobs new ids, and a condition can name one.
  const ids = [...conds].some(([, c]) => readsJobs(c).length) ? new Map(readWorkflow(Y, result.files[0]!.text).jobs.map((j) => [j.name, j.id])) : null;
  if (ids) {
    for (const [j, c] of conds) (nodes.find((n) => n.id === heads.get(j))!.props as AnyProps).jobIf = c.replace(NEEDS, (all, dot: string, id: string) => { const up = wf.jobById.get(id); return up ? 'needs.' + (ids.get(nameOf.get(up)!) ?? id) : all; });
    result = b.compile(ready());
  }
  const errors = result.problems.filter((p) => p.level === 'error');
  const again = [...new Set(errors.map((p) => jobAt.get(p.node ?? '')).filter((j): j is Job => !!j && special.has(j) && !plain.has(j)))];
  for (const p of errors) lose(0, 'The builder says: ' + p.text);
  const how = { name: (j: Job): string => nameOf.get(j) ?? short(j.name || j.id), fill: (j: Job): Fill => fills.get(j) ?? same, loose: true };
  const was = workOf(wf, how), now = workOf(readWorkflow(Y, result.files[0]!.text), { loose: true });
  for (const j of heads.keys()) {
    if (touched.has(j)) continue;
    const name = nameOf.get(j)!, work = was.get(name) ?? [], next = now.get(name) ?? [];
    // The steps of the block were compared before: only what it waits for can differ.
    if (inBlock.has(j)) { work.length = 1; next.length = Math.min(next.length, 1); }
    if (added.has(j)) next.splice(1, 1);
    if (work.join('\n') !== next.join('\n')) lose(j.from, 'Job ' + name + ' would not do exactly the same.');
  }
  return { graph, lost: inOrder(lost), changes: [...changes], again };
}
const inOrder = (lost: Lost[]): Lost[] => lost.sort((a, b) => a.line - b.line);

type Lose = (at: number, text: string) => void;
const same = (text: string): string => text;
// needs.build in an expression, without the words in quotes.
const NEEDS = /(?<![\w.'-])needs(\s*\.\s*)([A-Za-z_][\w-]*)/g;
const readsJobs = (cond: string): string[] => [...cond.replace(/'[^']*'/g, "''").matchAll(NEEDS)].map((m) => m[2]!);

// Says which version of an action a block uses instead of the one in the file.
function version(wf: Workflow, steps: Step[], u: { action: string; tag: string }, changes: Set<string>): void {
  for (const s of steps) {
    if (actionOf(s) !== u.action) continue;
    const old = versionOf(wf, s), had = u.action + ' ' + (isPinned(old) ? old.slice(0, 7) : old);
    if (!u.tag) changes.add(had + ' becomes the newest version. The builder looks it up.');
    else if (old !== u.tag) changes.add(had + ' becomes ' + u.tag + ', the version in the guides.');
  }
}

// A comment line outside of scripts. Comments in a script are part of it and stay.
function hasComment(wf: Workflow, scripts: { from: number; to: number }[]): boolean {
  let k = 0;
  for (let at = 0; at < wf.text.length; at = wf.lineEnd(at) + 1) {
    while (k < scripts.length && scripts[k]!.to <= at) k++;
    if (k < scripts.length && scripts[k]!.from < at) continue;
    let i = at;
    while (wf.text[i] === ' ') i++;
    if (wf.text[i] === '#') return true;
  }
  return false;
}

// ---------- when it runs ----------
// sameInputs: the by-hand inputs are the ones of the publish block.
function events(wf: Workflow, lose: Lose, changes: Set<string>, sameInputs: boolean, publish: string): Record<string, unknown> {
  const p = { onPush: false, branches: '', onTag: false, tags: '', paths: '', onPR: false, onManual: false, onSchedule: false, cron: '' };
  // A list of patterns as the builder keeps it, or null when it cannot.
  const list = (e: Entry): string | null => {
    const one = wf.textOf(e.value), all = one ? [one.value] : wf.items(e.value).map((x) => wf.textOf(x)?.value ?? '');
    return all.length && all.every((x) => x.trim() && x === x.trim() && !/[,\n]/.test(x)) ? all.join(', ') : null;
  };
  for (const e of wf.events) {
    const inside = wf.entries(e.value);
    if (e.key === 'pull_request') {
      p.onPR = true;
      if (inside.length) lose(e.from, 'pull_request: ' + short(inside.map((x) => x.key).join(', ')) + '. The blocks run for every pull request.');
    } else if (e.key === 'workflow_dispatch') {
      p.onManual = true;
      if (inside.length && !sameInputs) lose(e.from, 'The inputs of workflow_dispatch');
    } else if (e.key === 'push') {
      for (const x of inside) {
        const text = /^(?:branches|tags|paths)$/.test(x.key) ? list(x) : null;
        if (text === null) lose(x.from, 'push: ' + short(x.key) + (x.key === 'branches-ignore' ? '. The blocks run for every branch.' : x.key === 'tags-ignore' ? '. The blocks run for every tag.' : ''));
        else if (x.key === 'branches') { p.onPush = true; p.branches = text; } else if (x.key === 'tags') { p.onTag = true; p.tags = text; } else p.paths = text;
      }
      // A list for only branches, also one of names to leave out, means that tags do not run it, and
      // the other way round. Without any list every push runs it.
      const about = (what: string): boolean => inside.some((x) => x.key === what || x.key === what + '-ignore');
      const branches = about('branches'), tags = about('tags');
      if (!p.onPush && (branches || !tags)) { p.onPush = true; p.branches = '**'; }
      if (!p.onTag && (tags || !branches)) { p.onTag = true; p.tags = '**'; }
    } else if (e.key === 'schedule' && publish) lose(e.from, 'The event schedule. A timed run could publish too, so ' + publish + ' does not go with it.');
    else if (e.key === 'schedule') {
      for (const x of wf.items(e.value)) {
        const time = wf.get(x, 'cron'), cron = wf.textOf(time?.value)?.value.trim() ?? '', issue = cronIssue(cron), at = time?.from ?? e.from;
        if (issue.text && !issue.soft) lose(at, 'schedule: ' + short(cron || 'no cron') + '. GitHub cannot read this time.');
        else if (p.onSchedule) lose(at, 'schedule: ' + short(cron) + '. The blocks have one time.');
        else { p.onSchedule = true; p.cron = cron; }
        for (const o of wf.entries(x)) if (o.key !== 'cron') lose(o.from, 'schedule: ' + short(o.key) + '. The blocks use UTC.');
      }
    } else lose(e.from, 'The event ' + short(e.key));
  }
  if (!p.onPush && !p.onTag && !p.onPR && !p.onManual && !p.onSchedule) { p.onManual = true; changes.add('No event of the file fits, so the blocks start only by hand.'); }
  const { onSchedule, cron, ...rest } = p;
  return onSchedule ? { ...rest, onSchedule, cron } : rest;
}

// ---------- jobs ----------
// Without its condition or its approval, a job would run when it should not: it is left out.
function leftOut(wf: Workflow, j: Job, onPR: boolean): { at: number; text: string } | null {
  if (j.uses) return { at: j.uses.from, text: 'it runs another workflow file.' };
  const cond = wf.get(j.map, 'if'), env = wf.get(j.map, 'environment'), base = { inputs: null, inputTypes: {} };
  const wrong = (p: AnyProps): boolean => { let bad = false; settingChecks(p, base, onPR, (level) => { bad ||= level === 'error'; }); return bad; };
  const text = plainIf(wf.str(j.map, 'if')), free = text.replace(/'[^']*'/g, "''");
  if (cond) {
    if (!text) return { at: cond.from, text: 'its condition (if) is empty.' };
    if (INPUTS.test(free)) return { at: cond.from, text: 'its condition (if) reads inputs, which the blocks do not have.' };
    if (/\bneeds\s*(?:\[|\.\s*\*\s*\.\s*outputs\b|\.\s*[\w-]+\s*(?:\[|\.\s*outputs\b))/i.test(free)) return { at: cond.from, text: 'its condition (if) reads the output of another job, which the blocks do not have.' };
    if (wrong({ jobIf: text })) return { at: cond.from, text: 'the builder cannot read its condition (if).' };
  }
  if (env) {
    const name = (wf.textOf(env.value)?.value ?? wf.str(env.value, 'name')).trim(), exprs = exprsOf(name);
    if (!name || INPUTS.test(exprs) || /\b(?:needs|matrix|strategy)\b/i.test(exprs) || wrong({ jobEnvironment: name })) return { at: env.from, text: 'the builder cannot use the name of its environment.' };
  }
  return null;
}
// What an expression reads that the blocks do not have: needs, inputs, matrix or strategy. Or ''.
function missing(exprs: string, m: Matrix): string {
  const held = new Set([m.systems ? 'system' : '', m.setup ? MATRIX_KEY[SETUP.get(m.setup)!.gives]! : '']);
  const list = /\bmatrix\b(?!\s*\.\s*[A-Za-z_])/i.test(exprs) || [...exprs.matchAll(IN_TEXT)].some(([, k]) => !held.has(k!));
  return (/\b(needs|inputs)\s*[.[]/i.exec(exprs)?.[1] ?? (list ? 'matrix' : !m.made ? /\b(strategy)\s*[.[]/i.exec(exprs)?.[1] ?? '' : '')).toLowerCase();
}
const INPUTS = /\binputs\s*[.[]/i;
// Why a variable cannot be a setting of the job, or ''.
function envIssue(name: string, value: string, m: Matrix): string {
  if (envNameIssue(name)) return envNameIssue(name);
  const from = missing(exprsOf(value), m);
  if (from) return 'it reads ' + from + ', which the blocks do not have.';
  let bad = false;
  if (value.includes('${{')) settingChecks({ jobEnv: { [name]: value } }, { inputs: null, inputTypes: {} }, false, (level) => { bad ||= level === 'error'; });
  return bad ? 'the builder cannot use its value.' : '';
}
// The name of the job in the blocks. A name with an expression is not cut: half of one is an error.
function nameIn(j: Job, m: Matrix): string {
  const name = m.fill(j.name).replace(/\s+/g, ' ').trim();
  if (!name.includes('${{')) return short(name || j.id);
  return name.length > 200 || /^(?:matrix|strategy)$/.test(missing(exprsOf(name), m)) ? short(j.id) : name;
}
function sameBash(wf: Workflow, e: Entry): boolean {
  const run = wf.get(e.value, 'run')?.value;
  return wf.entries(e.value).length === 1 && wf.entries(run).length === 1 && wf.str(run, 'shell').trim() === 'bash';
}

// ---------- databases ----------
const DATABASES: ReadonlyArray<readonly [RegExp, string, string]> = [
  [/^(?:docker\.io\/)?(?:library\/)?postgres(?::([\w.-]+))?$/, 'Postgres', 'pgVersion'],
  [/^(?:docker\.io\/)?(?:library\/)?mysql(?::([\w.-]+))?$/, 'MySQL', 'mysqlVersion'],
  [/^(?:docker\.io\/)?(?:library\/)?redis(?::([\w.-]+))?$/, 'Redis', 'redisVersion'],
];
// What an image does when a variable is not there.
const USUAL: Readonly<Record<string, string>> = { POSTGRES_USER: 'postgres' };
// Takes the address of a database out of env when it is the one the block gives.
function servicesOf(wf: Workflow, j: Job, env: Map<string, string>, lose: Lose, changes: Set<string>, none: boolean): Made[] {
  const e = wf.get(j.map, 'services'), id = short(j.id), out: Made[] = [], left: string[] = [], seen = new Set<string>();
  for (const x of wf.entries(e?.value)) {
    const image = (wf.textOf(x.value)?.value ?? wf.str(x.value, 'image')).trim(), kind = DATABASES.find(([re]) => re.test(image));
    if (none || !kind || seen.has(kind[1])) { left.push(x.key + (image ? ' (' + image + ')' : '')); continue; }
    const p: Record<string, unknown> = { service: kind[1], [kind[2]]: kind[0].exec(image)![1] ?? 'latest' }, s = serviceOf(p as AnyProps), port = String(s.port), label = 'Database ' + short(x.key) + ' of job ' + id + ': ';
    const ports = wf.items(wf.get(x.value, 'ports')?.value).map((o) => wf.textOf(o)?.value.trim().replace(/\/tcp$/, '') ?? '');
    if (ports.length !== 1 || ports[0] !== port + ':' + port) lose(wf.get(x.value, 'ports')?.from ?? x.from, label + (ports.length ? 'its port is ' + short(ports.join(', ')) : 'it opens no port') + '. The block uses ' + port + ':' + port + '.');
    const given = wf.entries(wf.get(x.value, 'env')?.value).map((o) => [o.key, wf.textOf(o.value)?.value.trim() ?? '', o.from] as const);
    for (const [k, v, at] of given) {
      const ours = s.env.find(([n]) => n === k)?.[1] ?? USUAL[k];
      if (v !== ours) lose(at, label + k + ' is ' + (/\bsecrets\b/i.test(v) ? 'a secret' : "'" + short(v) + "'") + '. The block ' + (ours ? "uses '" + ours + "'." : 'does not set it.'));
    }
    for (const o of wf.entries(x.value)) if (!/^(?:image|ports|env|options)$/.test(o.key)) lose(o.from, label + short(o.key));
    const options = wf.get(x.value, 'options'), rest = wf.str(x.value, 'options').replace(/--health-[a-z-]+(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/g, '').trim();
    if (rest) lose(options!.from, label + 'the option ' + short(rest));
    if (!wf.str(x.value, 'options').includes('--health-cmd "' + s.health + '"')) changes.add('The block Database for tests has its own check that the database is ready.');
    const address = [...env].find(([, v]) => v === s.url)?.[0];
    if (address) { env.delete(address); if (address !== s.urlName) p['envName'] = address; }
    else if (!env.has(s.urlName)) changes.add('Job ' + id + ' also gets the variable ' + s.urlName + ' with the address of its database.');
    seen.add(kind[1]);
    out.push({ type: 'services', props: p });
  }
  if (left.length) lose(e!.from, 'services of job ' + id + ': ' + short(left.join(', ')) + '. The blocks can have one Postgres, one MySQL and one Redis next to a job of steps.');
  return out;
}

// What the token of the job may do besides reading the code, as far as the blocks can say it.
function rights(wf: Workflow, j: Job, lose: Lose, changes: Set<string>): Record<string, Access> {
  const e = wf.get(j.map, 'permissions') ?? wf.get(wf.root, 'permissions'), id = short(j.id);
  if (!e) {
    const uses = j.steps.some((s) => USES_GIT.has(actionOf(s)) || TOKEN.test([s.run?.value ?? '', ...inputs(wf, s).map(([, v]) => v)].join('\n')));
    if (uses) lose(j.from, 'Job ' + id + ' uses the token of the run, and the file has no permissions. The blocks let it only read the code.');
    else changes.add('The token of the run can only read the code. Now the file has no permissions, so the default of the repo is used.');
    return {};
  }
  const all = wf.textOf(e.value)?.value.trim(), list = wf.entries(e.value).map((x) => [x.key, wf.textOf(x.value)?.value ?? ''] as const).filter(([, v]) => v !== 'none');
  if (all) { lose(e.from, 'permissions: ' + short(all) + '. The blocks let it only read the code.'); return {}; }
  const keep: Record<string, Access> = {}, odd: string[] = [];
  for (const [k, v] of list) {
    const ok = Object.hasOwn(PERMISSION_SCOPES, k) ? PERMISSION_SCOPES[k]!.find((a) => a === v) : undefined;
    if (!ok) odd.push(k + ': ' + v); else if (k !== 'contents' || ok !== 'read') keep[k] = ok;
  }
  if (odd.length) lose(e.from, 'Permissions of job ' + id + ': ' + short(odd.join(', ')));
  if (!list.some(([k]) => k === 'contents')) changes.add('Job ' + id + ' gets the right to read the code.');
  return keep;
}

type Fill = (text: string) => string;
interface Matrix {
  // The text as the blocks write it: lists they have get their new name, and the others give their last value.
  fill: Fill;
  made: Made | null;
  // The set-up action that gets the versions, and the expression it gets.
  setup: string; version: string;
  // The one machine of a list with one entry, or ''.
  machine: string;
  // The machines come from the matrix block. bash: every command runs in bash.
  systems: boolean; bash: boolean;
  // Machines with another name in the blocks: old and new.
  renamed: ReadonlyMap<string, string>;
}
const MATRIX = /^matrix\s*\.\s*([A-Za-z_][\w-]*)$/i, IN_TEXT = /(?<![\w.'-])matrix\s*\.\s*([A-Za-z_][\w-]*)/gi;
const SYSTEM = /^(ubuntu|windows|macos)-(?:latest|[\d.]+)$/, MACHINES: Readonly<Record<string, string>> = { ubuntu: LINUX, windows: WINDOWS, macos: MAC };
// The matrix list that gives the machine, or ''.
function axisOf(wf: Workflow, j: Job): string { return /^\$\{\{\s*matrix\s*\.\s*([\w-]+)\s*\}\}$/i.exec(wf.str(j.map, 'runs-on').trim())?.[1]?.toLowerCase() ?? ''; }

// none: this job gets no matrix block.
function matrixOf(wf: Workflow, b: Builder, j: Job, lose: Lose, changes: Set<string>, runner: string, none: boolean): Matrix {
  const no: Matrix = { fill: same, made: null, setup: '', version: '', machine: '', systems: false, bash: false, renamed: new Map() };
  const e = wf.get(j.map, 'strategy'), map = wf.get(e?.value, 'matrix')?.value, axis = axisOf(wf, j), id = short(j.id), last = new Map<string, string>(), rename = new Map<string, string>(), renamed = new Map<string, string>();
  if (!e) return no;
  const lists = wf.entries(map).filter((x) => x.key !== 'include' && x.key !== 'exclude').map((x) => ({ at: x.from, key: x.key.toLowerCase(), all: wf.items(x.value).map((i) => wf.textOf(i)?.value.trim() ?? '') }));
  const plain = (all: string[]): boolean => all.length > 0 && all.every((v) => v && !/[,\n]|\$\{\{/.test(v));
  // The lists the block can hold: the versions of one language, and the systems.
  const extra = !!wf.get(map, 'include'), single = (l: { all: string[] }): boolean => !extra && l.all.length === 1 && plain(l.all);
  const props: Record<string, unknown> = { matrixLang: 'none', stopEarly: wf.str(e.value, 'fail-fast').trim() !== 'false' };
  let setup = '', version = '';
  const setups = j.steps.map((s) => ({ act: actionOf(s), known: SETUP.get(actionOf(s)), s })).filter((x) => x.known?.key);
  const main = none ? undefined : setups.find((x, i) => setups.findIndex((y) => y.act === x.act) === i && lists.some((l) => l.key === readsList(wf.str(wf.get(x.s.map, 'with')?.value, x.known!.key)) && plain(l.all) && !single(l)));
  if (main) {
    const from = readsList(wf.str(wf.get(main.s.map, 'with')?.value, main.known!.key)), all = lists.find((l) => l.key === from)!.all, name = MATRIX_KEY[main.known!.gives]!;
    props['matrixLang'] = main.known!.gives; props['versions'] = all.join(', ');
    setup = main.act; version = all.at(-1)!;
    rename.set(from, name);
  }
  const machines = none ? undefined : lists.find((l) => l.key === axis && !rename.has(l.key)), kinds = machines?.all.map((v) => SYSTEM.exec(v)?.[1] ?? '') ?? [];
  const systems = kinds.length > 1 && kinds.includes('ubuntu') && kinds.every((k, i) => k && kinds.indexOf(k) === i);
  if (machines && systems) {
    props['onWindows'] = kinds.includes('windows'); props['onMac'] = kinds.includes('macos');
    rename.set(axis, 'system');
    machines.all.forEach((v, i) => {
      const now = MACHINES[kinds[i]!]!;
      if (v === now) return;
      renamed.set(v, now);
      if (v.endsWith('-latest')) changes.add('Jobs run on ' + now + ', not on ' + v + '.'); else lose(machines.at, 'Job ' + id + ' runs on ' + v + '. The builder uses ' + now + '.');
    });
  }
  const made = rename.size > 0, bash = props['onWindows'] === true;
  if (bash && !(wf.get(j.map, 'defaults') && sameBash(wf, wf.get(j.map, 'defaults')!))) changes.add('Job ' + id + ' runs its commands in bash on every system. On Windows that was PowerShell.');

  // The other lists run once. The blocks have one Linux machine, so no other value of the list of
  // machines may stand in a step.
  const others = lists.filter((l) => !rename.has(l.key));
  for (const l of others) {
    const v = (l.key === axis && !single(l) ? l.all.filter((i) => /^ubuntu-/i.test(i)) : l.all).at(-1);
    if (v && !/[\n]|\$\{\{/.test(v)) last.set(l.key, v);
  }
  const fill: Fill = (text) => {
    if (!text.includes('${{')) return text;
    let out = '', at = 0;
    for (const x of findExprs(text)) {
      const v = last.get(MATRIX.exec(x.body.trim())?.[1]?.toLowerCase() ?? '');
      let body = text.slice(x.from, x.to), machine = false;
      body = body.replace(IN_TEXT, (old, k: string) => { const now = rename.get(k.toLowerCase()); machine ||= now === 'system'; return now ? 'matrix.' + now : old; });
      if (machine) for (const [old, now] of renamed) body = body.replaceAll("'" + old + "'", "'" + now + "'");
      out += text.slice(at, x.from) + (v ?? body);
      at = x.to;
    }
    return out + text.slice(at);
  };
  // Said only for the values that the steps read.
  const read = [j.name, ...j.steps.flatMap((s) => [s.run?.value ?? '', ...inputs(wf, s).map(([, v]) => v)])].flatMap((t) => (t.includes('${{') ? findExprs(t) : [])).map((x) => MATRIX.exec(x.body.trim())?.[1]?.toLowerCase() ?? '');
  const alone = new Set(lists.filter(single).map((l) => l.key)), used = [...last].filter(([k]) => !alone.has(k) && read.includes(k)).map(([k, v]) => k + ' ' + v), linux = axis ? ', only on ' + runner : '';
  // A list with one entry is that entry.
  const many = others.filter((l) => !alone.has(l.key)), machine = alone.has(axis) ? last.get(axis) ?? '' : '';
  if (!made && (many.length || !lists.length)) lose(e.from, 'The matrix of job ' + id + '. The blocks run it once' + linux + (used.length ? ', with ' + short(used.join(', ')) : '') + '.');
  if (made) {
    if (many.length) lose(many[0]!.at, 'The matrix list ' + short(many.map((l) => l.key).join(', ')) + ' of job ' + id + '. The blocks do not have it' + (used.length ? '. They use only ' + short(used.join(', ')) : '') + '.');
    for (const x of wf.entries(map)) if (x.key === 'include' || x.key === 'exclude') lose(x.from, x.key + ' in the matrix of job ' + id + '. The blocks ' + (x.key === 'exclude' ? 'run every version on every system.' : 'do not have these extra entries.'));
    for (const x of wf.entries(e.value)) if (x.key !== 'matrix' && !(x.key === 'fail-fast' && /^(?:true|false)$/.test(wf.str(e.value, 'fail-fast').trim()))) lose(x.from, short(x.key) + ' in the matrix of job ' + id);
  }
  return { fill, made: made ? { type: 'matrix', props } : null, setup, version, machine, systems, bash, renamed };
}
function readsList(value: string): string { return /^\$\{\{\s*matrix\s*\.\s*([\w-]+)\s*\}\}$/i.exec(value.trim())?.[1]?.toLowerCase() ?? ''; }

// ---------- steps ----------
function inputs(wf: Workflow, s: Step): [string, string][] { return wf.entries(wf.get(s.map, 'with')?.value).map((e) => [e.key, wf.textOf(e.value)?.value ?? '']); }
interface Made { type: BlockType; props: Record<string, unknown> }

interface StepOptions {
  lose: Lose; changes: Set<string>; matrix: Matrix;
  // The variables that the blocks do not have.
  noEnv: string[];
  steps: Step[];
  // The job starts with the sign-in to a cloud, which also checks out the code.
  cloud: boolean;
  find: Finder | null;
  saved: ReadonlySet<string>;
  // The publish block waits for this job, or there is none.
  waits: boolean;
  // A step is written in another way, so the text of the job is not compared.
  odd(): void;
  special(): void;
}
function stepsOf(wf: Workflow, b: Builder, j: Job, o: StepOptions): { list: Made[]; added: boolean } {
  const { lose, changes, matrix: m } = o, fill = m.fill, id = short(j.id), list: Made[] = [], have = new Set<TypeName>(o.cloud ? ['code', 'cloud'] : []), ids = new Set<string>();
  for (const x of wf.items(wf.get(j.map, 'steps')?.value)) { const e = wf.get(x, 'parallel'); if (e) lose(e.from, 'Steps of job ' + id + ' that run side by side. The blocks run one after another.'); }
  const names = o.noEnv.filter((k) => /^\w{1,100}$/.test(k)).slice(0, 200).join('|');
  const inScript = names ? new RegExp('\\$\\{?(' + names + ')\\b') : null, inExpr = names ? new RegExp('\\benv\\s*\\.\\s*(' + names + ')\\b', 'i') : null;
  const uses = (text: string, exprs: string): string => inScript?.exec(text)?.[1] ?? inExpr?.exec(exprs)?.[1] ?? '';
  const isCode = (s: Step): boolean => actionOf(s) === 'actions/checkout' && !inputs(wf, s).some(([k, v]) => (k === 'repository' || k === 'path') && v.trim());
  const git = j.steps.some((s) => USES_GIT.has(actionOf(s)) || (!!s.run && GIT_TOOL.test(s.run.value)));

  // Why a step cannot be a block, or ''.
  const cannot = (s: Step): string => {
    if (!s.uses && !s.run) return 'it runs nothing by itself.';
    if (wf.get(s.map, 'if')) return 'it has a condition (if).';
    if (wf.get(s.map, 'env')) return 'it has its own env.';
    if (wf.get(s.map, 'working-directory')) return 'it runs in another folder (working-directory).';
    const shell = wf.str(s.map, 'shell').trim();
    if (shell && !/^(?:ba)?sh$/.test(shell)) return 'it runs in ' + short(shell) + '.';
    const text = fill([s.run?.value ?? '', ...inputs(wf, s).map(([, v]) => v)].join('\n')), exprs = exprsOf(text);
    const other = missing(exprs, m);
    if (other) return 'it uses ' + other + ', which the blocks do not have.';
    if (/\bjob\s*\.\s*services\b/i.test(exprs)) return 'it reads the port of a database.';
    if (/\bmatrix\s*\.\s*system\b/.test(exprs)) for (const old of m.renamed.keys()) if (text.includes(old)) return 'it names the machine ' + old + ', which has another name in the blocks.';
    const env = uses(text, exprs);
    if (env) return 'it uses ' + env + ' from env.';
    for (const m of exprs.matchAll(/\bsteps\s*\.\s*([A-Za-z_][\w-]*)/gi)) if (!ids.has(m[1]!.toLowerCase())) return 'it uses the result of ' + m[1] + ', which has no id in the blocks.';
    if (/\bsteps\s*\[/i.test(exprs)) return 'it uses the result of another step.';
    if (s.run) return s.run.value.trim() ? '' : 'its command is empty.';
    const u = readUses(s.uses!.value);
    if (u.kind === 'local') return 'it is an action from the repo itself.';
    if (u.kind === 'docker') return 'it runs a Docker image.';
    if (u.kind === 'odd' || refError(u.ref)) return 'the name of the action cannot be read.';
    return '';
  };

  const add = (s: Step): void => {
    const no = cannot(s);
    // A name with an expression that says nothing here goes.
    const title = missing(exprsOf(fill(s.name)), m) ? '' : fill(s.name);
    if (no) { lose(s.from, 'Step ' + stepName(s) + ' of job ' + id + ': ' + no + ' It is left out.'); return; }
    for (const e of wf.entries(s.map)) {
      if (!/^(?:name|id|uses|with|run)$/.test(e.key)) lose(e.from, short(e.key) + ' of step ' + stepName(s));
    }
    const block = o.find?.step(s, !!m.made, o.saved);
    if (block && b.io({ id: 'x', type: block.type, x: 0, y: 0, props: block.props }).needs.every((t) => t === 'files' || have.has(t))) {
      const props = Object.fromEntries(Object.entries(block.props).map(([k, v]) => [k, typeof v === 'string' ? fill(v) : v]));
      list.push({ type: block.type, props: { ...props, ...(block.type === 'checkCode' && !o.waits ? { waits: false } : {}) } });
      for (const u of block.uses) version(wf, [s], u, changes);
      if (s.name) changes.add('Some steps get the name of their block.');
      o.special();
      return;
    }
    if (s.run) {
      const cmd = fill(s.run.value).trim(), lines = commands(cmd), word = (lines[0]?.words[0] ?? '').replace(/^.*\//, '');
      const lang: Lang | '' = NODE_CMD.test(word) ? 'node' : PY_CMD.test(word) ? 'python' : JAVA_CMD.test(word) ? 'java' : word === 'go' ? 'go' : word === 'cargo' ? 'rust' : '';
      if (cmd === 'npm ci' && have.has('node') && !have.has('deps')) { list.push({ type: 'npmCi', props: {} }); have.add('deps'); }
      else if (!cmd.includes('\n') && lines.length === 1 && isTest(lines[0]!) && lang && (!needsSetup(lang) || have.has(lang)) && (lang !== 'node' || have.has('deps'))) list.push({ type: 'runTests', props: { language: lang, command: cmd } });
      else {
        list.push({ type: 'runCommand', props: { name: title || (cmd.includes('${{') ? 'Run a command' : 'Run ' + short(cmd.split('\n')[0]!)), command: cmd, uses: lang === 'node' && have.has('deps') ? 'deps' : lang && needsSetup(lang) && have.has(lang) ? lang : 'none' } });
        return;
      }
      if (s.name) changes.add('Some steps get the name of their block.');
      return;
    }
    const u = readUses(s.uses!.value);
    if (u.kind !== 'repo') return;
    const act = u.path ? '' : actionOf(s), known = SETUP.get(act), given = inputs(wf, s).map(([k, v]) => [k, fill(v)] as const), get = (k: string): string => given.find(([x]) => x === k)?.[1].trim() ?? '';
    const gives = known && !have.has(known.gives) && (act !== 'actions/checkout' || isCode(s) || !j.steps.some(isCode)) ? known.gives : null;
    // The versions of a matrix go to a set-up block, so this step must be one.
    const many = !!m.setup && act === m.setup && !!gives && readsList(get(known!.key)) !== '';
    // The block for it, when the block does the same.
    if (known && gives && (many || !wf.str(s.map, 'id'))) {
      const keys = new Set([known.key, known.off, act === 'actions/setup-java' ? 'distribution' : ''].filter(Boolean));
      const plain = many || given.every(([k, v]) => keys.has(k) && !/\n/.test(v)) && (!known.key || !!get(known.key)) && (!known.off || ['', 'false'].includes(get(known.off)));
      const dist = act !== 'actions/setup-java' || b.BLOCKS.setupJava.fields.find((f) => f.key === 'distribution')!.options!.includes(get('distribution'));
      if (plain && dist && !(act === 'actions/checkout' && git && !get(known.off))) {
        list.push({ type: known.type, props: known.key ? { version: many ? m.version : get(known.key), ...(act === 'actions/setup-java' ? { distribution: get('distribution') } : {}) } : {} });
        have.add(gives);
        if (many) for (const [k, v] of given) {
          if (keys.has(k) || !v.trim()) continue;
          o.odd();
          const at = wf.get(wf.get(s.map, 'with')!.value, k)!.from;
          if (k === 'cache' && Object.hasOwn(CACHES, v) && have.has('code') && (!m.systems || CACHES[v]!.any)) {
            list.push({ type: 'cache', props: { cacheFor: v } });
            changes.add('The cache of ' + act + ' becomes a Cache block.');
          } else lose(at, 'The input ' + short(k) + ' (' + short(v) + ') of step ' + stepName(s));
        }
        if (many && wf.str(s.map, 'id')) lose(wf.get(s.map, 'id')!.from, 'The id of step ' + stepName(s));
        const tag = / # (\S+)/.exec(b.BLOCKS[known.type].step!(b.defaults(known.type)))?.[1] ?? '';
        if (tag) version(wf, [s], { action: act, tag }, changes);
        if (act === 'actions/checkout' && !get(known.off)) changes.add('Check out code does not leave its token for later steps.');
        if ((act === 'actions/setup-go' || act === 'actions/setup-node') && !get(known.off) && !get('cache')) changes.add('The set-up blocks do not keep a cache of packages.');
        if (s.name) changes.add('Some steps get the name of their block.');
        return;
      }
    }
    const w: Record<string, string> = {};
    for (const [k, v] of given) {
      if (!INPUT.test(k) || k === '__proto__') lose(wf.get(wf.get(s.map, 'with')!.value, k)!.from, 'The input ' + short(k) + ' of step ' + stepName(s));
      else if (!v.trim()) lose(wf.get(wf.get(s.map, 'with')!.value, k)!.from, 'The input ' + short(k) + ' of step ' + stepName(s) + ' has no text');
      else w[k] = v;
    }
    const sid = wf.str(s.map, 'id'), sha = u.ref.toLowerCase();
    list.push({ type: 'useAction', props: { action: u.owner + '/' + u.repo + u.path, ref: isSha(sha) ? versionOf(wf, s) : u.ref, sha: isSha(sha) ? sha : '', meta: null, with: w, stepId: sid, stepName: title, needs: [], gives: gives ? [gives] : [] } });
    if (gives) have.add(gives);
    if (sid) ids.add(sid.toLowerCase());
  };

  // A command block needs the code above it.
  const steps = [...o.steps];
  const first = steps.findIndex((s) => s.run && !cannot(s)), code = steps.findIndex((s) => isCode(s) && !cannot(s));
  let added = false;
  if (first >= 0 && code > first && !o.cloud) {
    lose(steps[code]!.from, 'The order of job ' + id + ': the blocks check out the code before the first command.');
    steps.splice(first, 0, ...steps.splice(code, 1));
  } else if (first >= 0 && code < 0 && !o.cloud && !steps.slice(0, first).some((s) => actionOf(s) === 'actions/checkout' && !cannot(s))) {
    list.push({ type: 'checkout', props: {} });
    have.add('code');
    added = true;
    changes.add('Job ' + id + ' also checks out the code: a command block needs it.');
  }
  for (const s of steps) add(s);
  return { list, added: added && list.length > 1 };
}

// ---------- what a workflow does, to compare two files ----------
// For each job name: the jobs it waits for, then each step, then its settings.
// fill: how the text of a job is written in the other file. loose: another version of an action is no difference.
export interface WorkOptions { name?(j: Job): string; fill?(j: Job): Fill; loose?: boolean }
export function workOf(wf: Workflow, o: WorkOptions = {}): Map<string, string[]> {
  const out = new Map<string, string[]>(), nameOf = o.name ?? ((j: Job) => (o.loose ? j.name || j.id : short(j.name || j.id)));
  for (const j of wf.jobs) {
    const fill = o.fill?.(j) ?? same, work = ['after ' + j.needs.map((n) => { const up = wf.jobById.get(n.value); return up ? nameOf(up) : short(n.value); }).sort().join(', ')];
    for (const s of j.steps) {
      if (s.run) { work.push('run ' + fill(s.run.value).split('\n').map((l) => l.trimEnd()).join('\n').trim()); continue; }
      const act = actionOf(s), known = SETUP.get(act), u = s.uses ? readUses(s.uses.value) : null;
      const given = inputs(wf, s).filter(([k]) => k !== known?.off).map(([k, v]) => k + '=' + fill(v).trim()).sort();
      work.push('use ' + act + (u?.kind === 'repo' ? u.path + (known || o.loose ? '' : '@' + u.ref.toLowerCase()) : '') + ' ' + given.join(' | '));
    }
    out.set(nameOf(j), work.concat(settingsOf(wf, j, fill, nameOf)));
  }
  return out;
}
function settingsOf(wf: Workflow, j: Job, fill: Fill, nameOf: (j: Job) => string): string[] {
  const out: string[] = [], cond = plainIf(wf.str(j.map, 'if')), place = wf.get(j.map, 'environment')?.value, matrix = wf.get(wf.get(j.map, 'strategy')?.value, 'matrix')?.value;
  if (cond) out.push('if ' + cond.replace(NEEDS, (all, _dot, id: string) => { const up = wf.jobById.get(id); return up ? 'needs(' + nameOf(up) + ')' : all; }));
  if (place) out.push('environment ' + fill(wf.textOf(place)?.value ?? wf.str(place, 'name')));
  const urls: string[] = [], services = wf.entries(wf.get(j.map, 'services')?.value).map((x) => {
    const image = wf.textOf(x.value)?.value ?? wf.str(x.value, 'image'), kind = DATABASES.find(([re]) => re.test(image));
    if (kind) urls.push(serviceOf({ service: kind[1] }).url);
    return kind ? kind[1] + ' ' + (kind[0].exec(image)![1] ?? 'latest') : image;
  });
  if (services.length) out.push('next to ' + services.sort().join(', '));
  // The builder writes the address of a database itself.
  const env = new Map([...wf.entries(wf.get(wf.root, 'env')?.value), ...wf.entries(wf.get(j.map, 'env')?.value)].map((e) => [e.key, fill(wf.textOf(e.value)?.value ?? '')]));
  for (const [k, v] of [...env].sort(([a], [b]) => (a < b ? -1 : 1))) if (!urls.includes(v)) out.push('env ' + k + '=' + v);
  const may = wf.entries((wf.get(j.map, 'permissions') ?? wf.get(wf.root, 'permissions'))?.value).map((e) => e.key + ': ' + (wf.textOf(e.value)?.value ?? '')).filter((x) => x !== 'contents: read' && !x.endsWith(': none'));
  if (may.length) out.push('may ' + may.sort().join(', '));
  const lists = wf.entries(matrix).filter((e) => wf.items(e.value).length > 1).map((e) => wf.items(e.value).map((x) => { const v = wf.textOf(x)?.value.trim() ?? ''; return SYSTEM.exec(v)?.[1] ?? v; }).sort().join(', '));
  if (lists.length) out.push('once for each ' + lists.sort().join(' and '), 'stops early: ' + (wf.str(wf.get(j.map, 'strategy')?.value, 'fail-fast').trim() !== 'false'));
  return out;
}
