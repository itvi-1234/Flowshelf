// The data the builder's blocks use, read from the guide files.
//
// The builder does not keep its own copy of any workflow. Its blocks use the files in
// guides/: the pinned action versions, and for each publish block the jobs of its guide's
// workflow as they are. loadBlocksData reads those files and stops with an error when a guide
// file no longer has the shape the builder expects, so a change in a guide is never dropped
// without notice. registries.ts lists the guides.
//
// It takes the file texts as input, so it does no file reading itself: the app passes the
// files that Vite bundles (see builder.ts), and Node tests pass files read from disk.

import { REGISTRIES } from './registries.ts';
import type { RegistrySpec } from './registries.ts';
import type { PublishType } from './types.ts';

// Guide file texts by path from the repository root, for example
// 'guides/npm/npm-publish.yml': every file in the folders guides/<name>/.
export type GuideFiles = Readonly<Record<string, string>>;

// A file that goes with the workflow. path: where it goes in the user's repository. into: it is
// not a file of its own there; its text goes inside this file, and path is only its name.
// named: the text holds the workflow's file name, so it changes when the user picks another.
export interface RegistryFile { path: string; lang: string; text: string; into?: string; named: boolean }
// id: the job's id in the user's file, such as npm-build. body: its lines after the id, with
// the ids of the other jobs changed to match.
export interface RegistryJob { id: string; body: string; does: string }
// Everything about one publish block: the words from registries.ts and what the guide says.
export interface RegistryData extends Omit<RegistrySpec, 'jobs' | 'env' | 'inside'> {
  // The guide page, and the workflow the jobs come from.
  guide: string;
  source: string;
  // The comment lines under name:, without the lines about the file's own name.
  header: string[];
  // The registry trusts one workflow file name (trusted publishing).
  trusted: boolean;
  pushPaths: string[];
  // The inputs of the by-hand trigger, as YAML lines (not indented).
  dispatchInputs: string;
  // The GitHub environment of the job that publishes, or ''.
  environment: string;
  // The names of the secrets the jobs read.
  secrets: string[];
  // On a push the jobs look at what changed since the last good run of the whole workflow. So
  // when another job of that workflow fails, the same version counts as new again.
  lastGoodRun: boolean;
  jobs: RegistryJob[];
  files: RegistryFile[];
}
export interface BlocksData {
  // 'owner/repo' -> 'owner/repo@<sha> # <tag>'.
  actions: Record<string, string>;
  // By block type, in the order of registries.ts.
  registries: Record<PublishType, RegistryData>;
}

// The branches every guide publishes from. Start has the same ones when it is new.
export const BRANCHES: readonly string[] = ['main', 'master'];

// The actions the small blocks use. Some guide must pin each of them.
const NEEDED = ['actions/checkout', 'actions/setup-node', 'actions/setup-python', 'actions/setup-java', 'actions/setup-go'];

// The white space that Python's str.strip() and \s know, so the shape checks read the
// guide files the same way on any text.
const WS = '\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const S = '[' + WS + ']';
const NS = '[^' + WS + ']';
// A word letter: a letter, a digit or _.
const W = '[\\p{L}\\p{N}_]';
const rx = (src: string, flags = ''): RegExp => new RegExp(src, 'u' + flags);

const USES = rx('uses:' + S + '*((?:' + W + '|[.-])+/(?:' + W + '|[.-])+)@([0-9a-f]{40})' + S + '*#' + S + '*(' + NS + '+)', 'g');
const JOB_KEY = rx('^  ([A-Za-z_](?:' + W + '|-)*):' + S + '*$');
const TOP_KEY = rx('^([A-Za-z_](?:' + W + '|-)*):');
const ON_KEY = rx('^  ([A-Za-z_](?:' + W + '|-)*):');
const PUSH_KEY = rx('^    ([A-Za-z_](?:' + W + '|-)*):');
const PATHS_LINE = rx('^' + S + "*paths:" + S + "*\\[" + S + "*'[^']+'(?:" + S + '*,' + S + "*'[^']+')*" + S + '*\\]' + S + '*$');
const ENV_LINE = rx('^    environment:' + S + '*(' + NS + '+)' + S + '*$', 'm');
const VAR_LINE = rx('^  ([A-Z][A-Z0-9_]*): ' + NS);
const PUT_LINE = rx('^# Put this file at \\.github/workflows/(' + NS + '+?)( and keep the name:|\\.)$');
const LANGS: Readonly<Record<string, string>> = { yml: 'yaml', mjs: 'js', py: 'py', xml: 'xml' };
const EDGE_WS = rx('^' + S + '+|' + S + '+$', 'g');

function fail(msg: string): never { throw new Error('blocks-data: ' + msg); }
function strip(s: string): string { return s.replace(EDGE_WS, ''); }
// A list of names, written the way the error messages show it: ['a', 'b'].
function show(xs: string[]): string { return '[' + xs.map((x) => "'" + x + "'").join(', ') + ']'; }
// Text as a file read in text mode gives it: \r\n and \r become \n.
function text(files: GuideFiles, path: string): string {
  const t = Object.prototype.hasOwnProperty.call(files, path) ? files[path] : undefined;
  if (typeof t !== 'string') fail(path + ': file not found');
  return t.replace(/\r\n?/g, '\n');
}
// Paths in the order of their parts, so guides/go/ sorts before guides/go-x/.
function byParts(a: string, b: string): number {
  const pa = a.split('/'), pb = b.split('/');
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i]! < pb[i]!) return -1;
    if (pa[i]! > pb[i]!) return 1;
  }
  return pa.length - pb.length;
}

// Every action the guides use, pinned to one commit SHA.
function pinnedActions(files: GuideFiles): Record<string, string> {
  const found: Record<string, string> = {};
  const paths = Object.keys(files).filter((p) => /^guides\/[^/]+\/[^/]+\.yml$/.test(p)).sort(byParts);
  for (const path of paths) {
    for (const m of text(files, path).matchAll(USES)) {
      const [, repo, sha, tag] = m as unknown as [string, string, string, string];
      const ref = repo + '@' + sha + ' # ' + tag;
      if (!Object.prototype.hasOwnProperty.call(found, repo)) found[repo] = ref;
      else if (found[repo] !== ref) fail(repo + ' is pinned to two different versions (' + found[repo] + ' and ' + ref + '); use one');
    }
  }
  return found;
}

// The lines after lines[start] that are indented more than `indent` (blank lines kept).
function blockLines(lines: string[], start: number, indent: number): string[] {
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    let lead = 0;
    while (line.charAt(lead) === ' ') lead++;
    if (strip(line) && lead <= indent) break;
    out.push(line);
  }
  while (out.length && !strip(out[out.length - 1]!)) out.pop();
  return out;
}

function find(src: string, lines: string[], pattern: string, what: string, after = 0): number {
  const re = rx(pattern);
  for (let i = after; i < lines.length; i++) if (re.test(lines[i]!)) return i;
  fail(src + ': ' + what + ' not found');
}

function keysOf(lines: string[], re: RegExp): string[] {
  const out: string[] = [];
  for (const l of lines) { const m = re.exec(l); if (m) out.push(m[1]!); }
  return out;
}

// The lines without the ones that are only a comment.
function codeLines(body: string): string { return body.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'); }
function count(s: string, part: string): number { return s.split(part).length - 1; }

// The env: of the whole workflow, moved to the jobs of the block, so it does not reach the
// other jobs in the user's file. Each job gets the values it uses, with their comments.
// Returns every value by name, as it is written.
function envOnJobs(src: string, lines: string[], jobs: Array<{ id: string; body: string }>, script: { name: string; text: string }): Map<string, string> {
  const vars: Array<{ name: string; lines: string[]; used: boolean }> = [];
  let notes: string[] = [];
  for (const line of blockLines(lines, find(src, lines, '^env:' + S + '*$', 'env:'), 0)) {
    if (!strip(line)) continue;
    const m = VAR_LINE.exec(line);
    if (m) { vars.push({ name: m[1]!, lines: notes.concat(line), used: false }); notes = []; }
    else if (line.startsWith('  #')) notes.push(line);
    else fail(src + ": env: has the line '" + strip(line) + "'; the builder knows NAME: value on one line, and comments");
  }
  for (const j of jobs) {
    if (/^    env:/m.test(j.body)) fail(src + ': the job ' + j.id + ' has an env: of its own; the builder puts the env: of the workflow there');
    if (j.body.split('\n').filter((l) => l === '    steps:').length !== 1) fail(src + ': the job ' + j.id + ' has no steps: line');
    const text = j.body + (j.body.includes(script.name) ? '\n' + script.text : '');
    const mine = vars.filter((v) => rx('\\b' + v.name + '\\b').test(text));
    for (const v of mine) v.used = true;
    if (!mine.length) continue;
    const env = ['    env:', ...mine.flatMap((v) => v.lines.map((l) => '    ' + l))].join('\n');
    j.body = j.body.replace(/^    steps:$/m, () => env + '\n    steps:');
  }
  const left = vars.find((v) => !v.used);
  if (left) fail(src + ': no job uses ' + left.name + ' from env:');
  return new Map(vars.map((v) => [v.name, strip(v.lines[v.lines.length - 1]!.slice(v.name.length + 3))]));
}

function registryBlock(files: GuideFiles, spec: RegistrySpec): RegistryData {
  const { jobs: wantJobs, env: hasEnv, inside = [], ...words } = spec;
  const dir = 'guides/' + spec.id + '/', src = dir + spec.workflow;
  const cardName = spec.id + '-setup-card.yml', commentName = spec.id + '-setup-card-comment.yml';
  const names = [spec.workflow, spec.script, cardName, commentName, ...inside.map((x) => x.file)];
  const lines = text(files, src).replace(/\n+$/, '').split('\n');

  // A file the builder does not know would be left out of the user's files without notice.
  const extraFile = Object.keys(files).find((p) => p.startsWith(dir) && !names.includes(p.slice(dir.length)));
  if (extraFile) fail(extraFile + ': the builder does not know this file; add it to registries.ts');

  // The comment block under `name:`, without the lines about this file's own name:
  // the builder writes those itself, for the file name the user picks.
  const onAt = find(src, lines, '^on:' + S + '*$', 'the on: block');
  let header = lines.slice(1, onAt).filter((l) => strip(l));
  if (!header.every((l) => l.startsWith('#'))) fail(src + ': expected only comments between name: and on:');
  const put = header.findIndex((l) => l.startsWith('# Put this file at')), putLine = PUT_LINE.exec(header[put] ?? '');
  // 'and keep the name:' goes on with a line that says who trusts the name.
  const trusted = !!putLine && putLine[2] !== '.', trustLine = header[put + 1] ?? '';
  if (!putLine || putLine[1] !== spec.workflow || (trusted && !(/\btrust/.test(trustLine) && trustLine.includes('workflow file')))) {
    fail(src + ": the 'Put this file at ... trusts one workflow file name' lines changed");
  }
  header = header.slice(0, put).concat(header.slice(put + (trusted ? 2 : 1)));

  // compile writes on:, permissions: and concurrency: itself, so the guide must have
  // only the keys and values it knows. Anything else would be dropped without notice.
  const top = keysOf(lines, TOP_KEY);
  const want = ['name', 'on', 'permissions', 'concurrency', ...(hasEnv ? ['env'] : []), 'jobs'];
  if (top.slice().sort().join('\n') !== want.slice().sort().join('\n')) {
    fail(src + ': top-level keys are ' + show(top) + '; the builder knows ' + want.slice(0, -1).join(', ') + ' and jobs');
  }
  if (top[top.length - 1] !== 'jobs') fail(src + ': jobs: must be the last top-level key');
  const onKeys = keysOf(blockLines(lines, onAt, 0), ON_KEY);
  if (onKeys.join('\n') !== 'push\nworkflow_dispatch') fail(src + ': on: has ' + show(onKeys) + '; the builder knows push and workflow_dispatch');
  const perm = blockLines(lines, find(src, lines, '^permissions:' + S + '*$', 'permissions:'), 0).filter((l) => strip(l));
  if (perm.length !== 1 || perm[0] !== '  contents: read') fail(src + ": top-level permissions changed; compile writes 'contents: read'");
  const conc = blockLines(lines, find(src, lines, '^concurrency:' + S + '*$', 'concurrency:'), 0);
  if (!conc.some((l) => strip(l) === 'cancel-in-progress: false')) fail(src + ": concurrency changed; compile writes 'cancel-in-progress: false'");
  const concKeys = keysOf(conc, ON_KEY);
  if (concKeys.join('\n') !== 'group\ncancel-in-progress') fail(src + ': concurrency has ' + show(concKeys) + '; the builder knows group and cancel-in-progress');

  const pushAt = find(src, lines, '^  push:' + S + '*$', 'on.push', onAt);
  const push = blockLines(lines, pushAt, 2);
  const pushKeys = keysOf(push, PUSH_KEY);
  if (pushKeys.join('\n') !== 'branches\npaths') fail(src + ': on.push has ' + show(pushKeys) + '; the builder knows branches and paths');
  const branchesLine = 'branches: [' + BRANCHES.join(', ') + ']';
  if (!push.some((l) => strip(l) === branchesLine)) fail(src + ": on.push.branches changed; a new Start block has '" + branchesLine + "'");
  const pathsLine = push.find((l) => strip(l).startsWith('paths:')) || '';
  if (!PATHS_LINE.test(pathsLine)) fail(src + ': on.push.paths must stay a one-line list of quoted patterns');
  const pushPaths = Array.from(pathsLine.matchAll(/'([^']+)'/g), (m) => m[1]!);

  const dispAt = find(src, lines, '^  workflow_dispatch:' + S + '*$', 'on.workflow_dispatch', onAt);
  const inputsAt = find(src, lines, '^    inputs:' + S + '*$', 'on.workflow_dispatch.inputs', dispAt);
  const inputs = blockLines(lines, inputsAt, 4).map((l) => (strip(l) ? l.slice(6) : ''));

  const jobsAt = find(src, lines, '^jobs:' + S + '*$', 'the jobs: block');
  const jobs: Array<{ id: string; body: string }> = [];
  for (const line of lines.slice(jobsAt + 1)) {
    const m = JOB_KEY.exec(line), current = jobs[jobs.length - 1];
    if (m) jobs.push({ id: m[1]!, body: '' });
    else if (current) current.body += line + '\n';
    else if (strip(line)) fail(src + ': unexpected line before the first job');
  }
  for (const j of jobs) j.body = j.body.replace(/\n+$/, '');
  const ids = jobs.map((j) => j.id);
  if (ids.join('\n') !== wantJobs.map((j) => j.id).join('\n')) fail(src + ': expected the jobs ' + wantJobs.map((j) => j.id).join(' and '));
  // compile puts needs: under the name: of the first job.
  const first = jobs[0]!;
  if (!/^    name: /m.test(first.body) || /^    needs:/m.test(first.body)) fail(src + ': the job ' + first.id + ' must have a name: and no needs:');

  const scriptText = text(files, dir + spec.script);
  const envValues = hasEnv ? envOnJobs(src, lines, jobs, { name: spec.script, text: scriptText }) : new Map<string, string>();

  let environment = '', idToken = false, lastGoodRun = false, readsRuns = false;
  const secrets: string[] = [];
  for (const j of jobs) {
    const code = codeLines(j.body), hidden = /\b(?:needs|secrets)\s*[[)]/.exec(code);
    // The builder finds these names by the dot, to rename the jobs and to list the secrets.
    if (hidden) fail(src + ': the job ' + j.id + " has '" + hidden[0] + "'; write needs.<name> or secrets.<name>, so the builder sees the name");
    lastGoodRun ||= /\bstatus=success\b/.test(code);
    readsRuns ||= /^      actions: read$/m.test(code);
    const own = Array.from(code.matchAll(/\bsecrets\.([A-Za-z_]\w*)/g), (m) => m[1]!);
    const token = /^      id-token: write$/m.test(code), env = ENV_LINE.exec(j.body);
    if ((own.length || token) && !env) fail(src + ': the ' + j.id + ' job has no environment');
    for (const s of own) if (!secrets.includes(s)) secrets.push(s);
    idToken ||= token;
    if (env) environment = env[1]!;
  }
  if (idToken !== trusted) fail(src + ": 'id-token: write' and the 'and keep the name' comment must be there together: both are for a trusted publisher");
  if (lastGoodRun !== readsRuns) fail(src + ": 'actions: read' and 'status=success' must be there together: both are to find the last good run");

  if (header.concat(jobs.map((j) => j.body)).some((t) => t.includes(spec.workflow))) fail(src + ': its own file name is in more places than the first comment; a new name would not reach them');

  // The guide writes the environment's name in more than one place.
  const sameEnvironment = (path: string, t: string): void => {
    for (const m of t.matchAll(/PUBLISH_ENVIRONMENT: *(\S*)/g)) if (m[1] !== environment) fail(path + ": PUBLISH_ENVIRONMENT is '" + m[1] + "', but the environment in " + spec.workflow + " is '" + environment + "'");
  };
  sameEnvironment(src, lines.join('\n'));
  // A value of the workflow's env: that a card workflow has too must be the same there.
  const sameEnv = (path: string, t: string): void => {
    for (const [name, value] of envValues) {
      for (const m of t.matchAll(rx('^ *' + name + ': *(.*?) *$', 'gm'))) if (m[1] !== value) fail(path + ': ' + name + ' is ' + m[1] + ', but it is ' + value + ' in ' + spec.workflow);
    }
  };

  // The files that go with the workflow. The card workflows name it in PUBLISH_WORKFLOW when the
  // registry trusts the name: the comment always, the card when it needs it.
  const wfLine = 'PUBLISH_WORKFLOW: ' + spec.workflow;
  const yml = (name: string, least: number): RegistryFile => {
    const path = dir + name, t = text(files, path), n = count(t, wfLine), most = trusted ? 1 : 0;
    if (n < least || n > most || count(t, 'PUBLISH_WORKFLOW:') !== n) fail(path + ': expected ' + (most ? 'one' : 'no') + " '" + wfLine + "' line");
    sameEnvironment(path, t);
    sameEnv(path, t);
    return { path: '.github/workflows/' + name, lang: 'yaml', text: t, named: t.includes(spec.workflow) };
  };
  const langOf = (name: string): string => LANGS[name.slice(name.lastIndexOf('.') + 1)] ?? 'text';
  const extra: RegistryFile[] = [
    { path: '.github/scripts/' + spec.script, lang: langOf(spec.script), text: scriptText, named: false },
    yml(cardName, 0),
    yml(commentName, trusted ? 1 : 0),
    ...inside.map((x): RegistryFile => {
      const t = text(files, dir + x.file);
      return { path: x.file, lang: langOf(x.file), text: t, into: x.into, named: t.includes(spec.workflow) };
    }),
  ];

  // The user's file can have a job named build too, so each id gets the registry in front.
  const newId = (id: string): string => (ids.includes(id) ? spec.id + '-' + id : id);
  return {
    ...words,
    guide: 'guides/' + spec.id + '.html', source: src,
    header, trusted, pushPaths, dispatchInputs: inputs.join('\n'), environment, secrets, lastGoodRun,
    jobs: jobs.map((j, i) => ({
      id: newId(j.id),
      does: wantJobs[i]!.does,
      body: j.body
        .replace(/^(    needs:\s*)(.*)$/gm, (_m, key: string, list: string) => key + list.replace(/[A-Za-z_][\w-]*/g, newId))
        .replace(/\bneeds\.([A-Za-z_][\w-]*)\./g, (_m, id: string) => 'needs.' + newId(id) + '.'),
    })),
    files: extra,
  };
}

// Read the guide files into the builder's data. Throws an Error that names the file and
// what changed when a guide does not have the shape the builder expects.
export function loadBlocksData(files: GuideFiles): BlocksData {
  const data: BlocksData = {
    actions: pinnedActions(files),
    registries: Object.fromEntries(REGISTRIES.map((r) => [r.type, registryBlock(files, r)])) as Record<PublishType, RegistryData>,
  };
  for (const need of NEEDED) {
    if (!Object.prototype.hasOwnProperty.call(data.actions, need)) fail('no guide uses ' + need + ', so the builder has no pinned version for it');
  }
  return data;
}
