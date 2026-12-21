// The lines at the top of a job that come from its settings (environment, env, if) and from its
// blocks (matrix, database, permissions), and the checks of those settings. A job without any of
// them gets the same lines as always.
import { exprIssue, exprText, JOB_NAME_CTX } from './expr.ts';
import type { Where } from './expr.ts';
import { evaluate, truth, UNKNOWN } from '../play/conditions.ts';
import { TIME_LIMIT } from './limits.ts';
import { LINUX, MATRIX_KEY, serviceOf, systemsOf, urlName, versionsOf } from './more-blocks.ts';
import type { AnyProps, BlockCond, BlockDef, Problem, ProblemCode } from './types.ts';
import { flowList, oneLine, q, yamlKey, yamlValue } from './yaml.ts';

// A block of a job: its settings and its definition.
export interface Part { id: string; type: string; p: AnyProps; b: Pick<BlockDef, 'perms' | 'cond' | 'minutes' | 'outputs' | 'solo' | 'opens' | 'title' | 'job'> }
export interface JobExtra {
  // The if: of the job, or ''.
  cond: string;
  runsOn: string;
  minutes: number;
  // Lines after timeout-minutes:, and after permissions:. Indented 4 spaces.
  mid: string[];
  tail: string[];
  perms: Record<string, 'read' | 'write'>;
  // Which lines of tail a block without a step made: [from, to].
  at: Map<string, [number, number]>;
  // The versions a matrix gives a set-up block: block id -> the expression.
  versions: Map<string, string>;
}

const SETUP: Readonly<Record<string, string>> = { setupNode: 'node', setupPython: 'python', setupJava: 'java', setupGo: 'go' };
const MAIN = "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)";

// timed: the workflow also runs on a schedule. That run is always on the default branch, and GitHub
// does not say that it sends the name of that branch along.
export function condText(cond: BlockCond, timed: boolean): string {
  if (cond === 'tag') return "github.ref_type == 'tag'";
  if (cond === 'noPR') return "github.event_name != 'pull_request'";
  if (cond === 'failure') return "failure() && github.event_name != 'pull_request'";
  return timed ? "github.event_name == 'schedule' || " + MAIN : MAIN;
}

// The if: of a user without the ${{ }} around it.
export function plainIf(text: unknown): string { const t = oneLine(text), m = /^\$\{\{([\s\S]*)\}\}$/.exec(t); return m && !m[1]!.includes('${{') ? m[1]!.trim() : t; }
export const STATUS_FN = /\b(?:always|failure|cancelled|success)\s*\(/i;
// With always(), failure() and the like in an if:, GitHub no longer asks that the jobs above passed.
// A block that ships asks for it here, so no condition of a user lets it run after a failed test.
const PASSED = 'success() && (';
function whenPassed(cond: string): string {
  // Is it there already, around the whole condition?
  if (!STATUS_FN.test(cond) || (cond.startsWith(PASSED) && cond.endsWith(')') && closes(cond.slice(PASSED.length, -1)))) return cond;
  return PASSED + cond + ')';
}
// Does every bracket in this text have its other one? Quoted text does not count.
function closes(cond: string): boolean {
  let deep = 0, quoted = false;
  for (const c of cond) {
    if (c === "'") quoted = !quoted;
    else if (!quoted && c === '(') deep++;
    else if (!quoted && c === ')' && --deep < 0) return false;
  }
  return quoted || !deep;
}
function both(a: string, b: string): string { return !a ? b : !b ? a : '(' + a + ') && (' + b + ')'; }
// The value of if:, in quotes only when YAML would read it another way.
export function ifValue(cond: string): string { return /^[A-Za-z(]/.test(cond) && !/: | #|:$/.test(cond) ? cond : q(cond); }

export function mergePerms(...list: Array<Record<string, 'read' | 'write'> | undefined>): Record<string, 'read' | 'write'> {
  const out: Record<string, 'read' | 'write'> = {};
  for (const x of list) for (const [k, v] of Object.entries(x ?? {})) if (out[k] !== 'write') out[k] = v;
  return out;
}

export function envEntries(p: AnyProps): Array<[string, string]> { return Object.entries(p.jobEnv ?? {}).filter((x): x is [string, string] => typeof x[1] === 'string'); }
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
export function envNameIssue(name: string): string {
  if (!ENV_NAME.test(name)) return 'a name can use letters, digits and _, and does not start with a digit.';
  return /^(?:GITHUB_|RUNNER_)/i.test(name) ? 'GitHub keeps this name for itself. Pick another one.' : '';
}

export function jobExtra(parts: Part[], imageRegistry: string, timed: boolean): JobExtra {
  const head = parts[0]!.p, solo = parts.find((x) => x.b.solo), more: AnyProps = imageRegistry ? { registry: imageRegistry } : {};
  const x: JobExtra = { cond: '', runsOn: LINUX, minutes: TIME_LIMIT, mid: [], tail: [], perms: {}, at: new Map(), versions: new Map() };
  const own = parts.map((o) => o.b.cond?.(o.p)).find(Boolean), user = oneLine(plainIf(head.jobIf).replace(/\$\{\{|\}\}/g, ' '));
  // A bracket too many could end the brackets around the condition. Alone, GitHub rejects it.
  x.cond = !closes(user) ? user : both(own && own !== 'failure' ? whenPassed(user) : user, own ? condText(own, timed) : '');
  for (const o of parts) { x.perms = mergePerms(x.perms, o.b.perms?.({ ...o.p, ...more })); x.minutes = Math.max(x.minutes, o.b.minutes ?? 0); }

  const pages = solo?.type === 'deployPages', environment = oneLine(head.jobEnvironment);
  if (pages) x.mid.push('environment:', '  name: ' + (environment ? q(environment) : 'github-pages'), '  url: ${{ steps.deployment.outputs.page_url }}', '# One deploy at a time. A running one is not stopped.', 'concurrency:', '  group: pages', '  cancel-in-progress: false');
  else if (environment) x.mid.push('environment: ' + q(environment));

  if (solo?.b.outputs) x.tail.push('outputs:', ...Object.entries(solo.b.outputs).map(([k, v]) => '  ' + k + ': ' + v));
  const env = envEntries(head).filter(([k]) => !envNameIssue(k)), names = new Set(env.map(([k]) => k));
  const services = parts.filter((o) => o.type === 'services').filter((o, i, all) => all.findIndex((y) => y.p.service === o.p.service) === i);
  const urls = services.filter((o) => { const n = urlName(o.p); return !envNameIssue(n) && !names.has(n) && !!names.add(n); }).map((o): [string, string] => [urlName(o.p), serviceOf(o.p).url]);
  if (env.length || urls.length) x.tail.push('env:', ...env.flatMap(([k, v]) => ('  ' + yamlKey(k) + ': ' + yamlValue(v, 2)).split('\n')), ...urls.map(([k, v]) => '  ' + yamlKey(k) + ': ' + v));

  const matrix = parts.find((o) => o.type === 'matrix');
  if (matrix) {
    const versions = versionsOf(matrix.p), systems = systemsOf(matrix.p), key = MATRIX_KEY[matrix.p.matrixLang!];
    if (systems.length) x.runsOn = '${{ matrix.system }}';
    // Windows has another shell. bash is on all three systems, so a command does the same on each.
    if (matrix.p.onWindows) x.tail.push('defaults:', '  run:', '    shell: bash');
    const from = x.tail.length;
    if (versions.length || systems.length) {
      x.tail.push('strategy:', '  fail-fast: ' + (matrix.p.stopEarly ? 'true' : 'false'), '  matrix:');
      if (systems.length) x.tail.push('    system: [' + systems.join(', ') + ']');
      if (versions.length && key) x.tail.push('    ' + key + ': ' + flowList(versions));
    }
    x.at.set(matrix.id, [from, x.tail.length]);
    if (versions.length && key) for (const o of parts) if (SETUP[o.type] === matrix.p.matrixLang) x.versions.set(o.id, '${{ matrix.' + key + ' }}');
  }
  if (services.length) {
    x.tail.push('services:');
    for (const o of services) {
      const s = serviceOf(o.p), from = x.tail.length;
      x.tail.push('  ' + s.id + ':', '    image: ' + q(s.image), ...(s.env.length ? ['    # Not a secret: this database is empty and is gone after the job.', '    env:', ...s.env.map(([k, v]) => '      ' + k + ': ' + v)] : []),
        "    ports: ['" + s.port + ':' + s.port + "']",
        '    # The steps start when this check passes.',
        '    options: ' + q('--health-cmd "' + s.health + '" --health-interval 5s --health-timeout 5s --health-retries 20'));
      x.at.set(o.id, [from, x.tail.length]);
    }
  }
  x.mid = x.mid.map((l) => '    ' + l);
  x.tail = x.tail.map((l) => (l ? '    ' + l : l));
  return x;
}

// ---------- the checks of the job settings ----------
type Add = (level: Problem['level'], text: string, code?: ProblemCode) => void;
const IF_CTX: readonly string[] = ['github', 'needs', 'vars', 'inputs'];
const ENV_CTX: readonly string[] = [...JOB_NAME_CTX, 'secrets'];

// Is a run of this event surely left out by a condition? false when that cannot be told.
const REF_START = { pull_request: /\bstartsWith\(\s*github\.ref\s*,\s*'refs\/(?:heads|tags)\/[^']*'\s*\)/gi, schedule: /\bstartsWith\(\s*github\.ref\s*,\s*'refs\/tags\/[^']*'\s*\)/gi } as const;
export function leavesOut(jobIf: unknown, event: keyof typeof REF_START): boolean {
  let cond = plainIf(jobIf).replace(REF_START[event], 'false');
  if (event === 'pull_request') cond = cond.replaceAll(MAIN, 'false');
  const known: Readonly<Record<string, string>> = { 'github.event_name': event, 'github.ref_type': 'branch', ...(event === 'pull_request' ? { 'github.ref': 'refs/pull/0/merge' } : {}) };
  return truth(evaluate(cond, (name) => (Object.hasOwn(known, name) ? known[name]! : UNKNOWN))) === false;
}
// Does a text field read a secret?
export function readsSecret(v: unknown): boolean { return /\$\{\{(?:(?!\}\}).)*\bsecrets\b/i.test(oneLine(v)); }

function say(add: Add, label: string, text: string, where: Where): boolean {
  if (/\$\{\{[^}]*\bhashFiles\s*\(/i.test(text)) { add('error', label + ': hashFiles() works only in a step. GitHub will reject the file.', 'invalid-yaml-value'); return false; }
  const issue = exprIssue(text, where);
  if (issue.level === 'soft') add('warn', exprText(label, issue, where));
  else if (issue.level) add('error', exprText(label, issue, where), 'invalid-yaml-value');
  return !issue.level;
}

// base: the inputs of the by-hand trigger. onPR: the job can run on pull requests.
export function settingChecks(p: AnyProps, base: Pick<Where, 'inputs' | 'inputTypes'>, onPR: boolean, add: Add): void {
  const environment = oneLine(p.jobEnvironment);
  if (environment) {
    say(add, 'Environment', environment, { ...base, ctx: JOB_NAME_CTX, use: 'github or vars' });
    if (environment.length > 255) add('error', 'Environment: use at most 255 characters.');
  }
  const seen = new Set<string>();
  for (const [k, v] of Object.entries(p.jobEnv ?? {})) {
    const label = 'Variable ' + oneLine(k).slice(0, 60), wrong = envNameIssue(k);
    if (wrong) { add('error', label + ': ' + wrong); continue; }
    if (typeof v !== 'string') { add('error', label + ': its value must be text.'); continue; }
    // Windows reads both as one name.
    if (seen.has(k.toUpperCase())) add('warn', label + ' is there twice, with other capital letters. On Windows that is one name.');
    seen.add(k.toUpperCase());
    say(add, label, v, { ...base, ctx: ENV_CTX, use: 'github, vars or secrets' });
    if (readsSecret(v) && onPR && !leavesOut(p.jobIf, 'pull_request')) {
      add('warn', label + ': this job also runs on pull requests, so their code can read the secret. In pull requests from forks it is empty. Fill in Run only if: github.event_name != \'pull_request\'.');
    }
  }
  const cond = plainIf(p.jobIf);
  if (cond) {
    if (cond.includes('${{') || cond.includes('}}')) add('error', 'Run only if: write it without ${{ }}. Text around ${{ }} is always true, so the job would always run.');
    else if (!closes(cond)) add('error', 'Run only if: a bracket is missing, or there is one too many. GitHub will reject the file.', 'invalid-yaml-value');
    else say(add, 'Run only if', '${{ ' + cond + ' }}', { ...base, ctx: IF_CTX, use: 'github, needs, vars or inputs', cond: true });
  }
}
