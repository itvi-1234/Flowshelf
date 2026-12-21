// What happened on GitHub, does the workflow start on it, and which of its jobs then run. Pure.
//
// Everything is read from the compiled file (its on: block and the if: lines of its jobs), so
// the answers follow the file the user copies. Rules: docs.github.com, "Workflow syntax" and
// "Events that trigger workflows".
import type { CompileResult } from '../core/types.ts';
import { evaluate, truth, UNKNOWN } from './conditions.ts';
import type { Lookup } from './conditions.ts';
import { STATUS_FN } from '../core/job-extra.ts';
import { exampleTag, isPlain, matching, matchList } from './patterns.ts';

export const EVENTS = ['push', 'branch', 'pr', 'tag', 'handDry', 'hand'] as const;
// schedule: only offered when the file has a set time.
export type EventId = (typeof EVENTS)[number] | 'schedule';

// One job of the file. from and to: its lines (0-based, to not included).
export interface FileJob { id: string; name: string; needs: string[]; cond: string | null; from: number; to: number }
export interface Workflow {
  // null: not in the file.
  branches: string[] | null;
  tags: string[] | null;
  paths: string[];
  pr: boolean;
  hand: boolean;
  // It also runs at set times.
  schedule?: boolean;
  // The by-hand trigger has a dry run box.
  dry: boolean;
  jobs: FileJob[];
  // The lines of the on: block.
  on: { from: number; to: number };
}

// One line of the file: a list of quoted texts, as the builder writes it.
function quoted(line: string): string[] { return Array.from(line.matchAll(/'((?:[^']|'')*)'/g), (m) => m[1]!.replace(/''/g, "'")); }
function plainText(value: string): string { return /^'.*'$/.test(value) ? quoted(value)[0] ?? '' : value; }

export function readWorkflow(result: CompileResult): Workflow | null {
  const main = result.files.find((f) => f.main);
  if (!main) return null;
  const lines = main.text.split('\n'), w: Workflow = { branches: null, tags: null, paths: [], pr: false, hand: false, dry: false, jobs: [], on: { from: 0, to: 0 } };
  let top = '', key = '', job: FileJob | null = null, inNeeds = false;
  lines.forEach((line, i) => {
    const t = /^([a-z]+):/.exec(line);
    if (t) {
      if (top === 'on' && w.on.from && !w.on.to) w.on.to = i;
      top = t[1]!;
      if (top === 'on') w.on.from = i;
      return;
    }
    if (top === 'on') {
      const k = /^ {2}(\w+):/.exec(line);
      if (k) { key = k[1]!; if (key === 'pull_request') w.pr = true; if (key === 'workflow_dispatch') w.hand = true; if (key === 'schedule') w.schedule = true; return; }
      const f = key === 'push' ? /^ {4}(branches|tags|paths): (.*)$/.exec(line) : null;
      if (f) w[f[1] as 'branches' | 'tags' | 'paths'] = quoted(f[2]!);
      if (key === 'workflow_dispatch' && /^ {6}dry_run:/.test(line)) w.dry = true;
    } else if (top === 'jobs') {
      // Two spaces: a job id. Four spaces: a key of the job. Steps are deeper.
      const id = /^ {2}([A-Za-z_][\w-]*):/.exec(line);
      if (id) { job = { id: id[1]!, name: id[1]!, needs: [], cond: null, from: i, to: i + 1 }; w.jobs.push(job); inNeeds = false; return; }
      if (!job) return;
      if (line.trim()) job.to = i + 1;
      const item = inNeeds ? /^ {4,6}- (.*)$/.exec(line) : null;
      if (item) { job.needs.push(...names(item[1]!)); return; }
      const k = /^ {4}(name|needs|if):(.*)$/.exec(line);
      if (k || /^ {4}\S/.test(line)) inNeeds = false;
      if (!k) return;
      const value = k[2]!.trim();
      if (k[1] === 'name') job.name = plainText(value);
      else if (k[1] === 'if') job.cond = plainText(value);
      else { inNeeds = true; job.needs.push(...names(value)); }
    }
  });
  if (!w.on.to) w.on.to = lines.length;
  while (w.on.to > w.on.from + 1 && !lines[w.on.to - 1]!.trim()) w.on.to--;
  return w;
}
function names(text: string): string[] { return text.replace(/#.*$/, '').match(/[A-Za-z_][\w-]*/g) ?? []; }

// ---------- the event ----------
export interface PlayEvent {
  id: EventId;
  // The text of the choice.
  label: string;
  // What happens, as a sentence without its end.
  what: string;
  // What GitHub fills in for the if: lines.
  name: 'push' | 'pull_request' | 'workflow_dispatch' | 'schedule';
  ref: string;
  dryRun: boolean | null;
  // The branch or tag.
  target: string;
}

// When the default branch is not known: the first plain name in the Branches setting, else main.
export function defaultBranch(branches: string): string { return branches.split(',').map((x) => x.trim()).find((x) => x && isPlain(x)) ?? 'main'; }
const OTHERS = ['my-branch', 'other-branch', 'new-branch'];
const TAG = 'v1.0.0';

export function eventOf(id: EventId, w: Workflow | null, main: string): PlayEvent {
  const plain = w?.branches?.filter(isPlain) ?? [];
  if (id === 'push') return { id, label: `Push to the ${main} branch`, what: `You push to ${main}`, name: 'push', ref: 'refs/heads/' + main, dryRun: null, target: main };
  if (id === 'branch') {
    const other = OTHERS.find((x) => x !== main && !plain.includes(x)) ?? OTHERS[0]!;
    return { id, label: 'Push to another branch', what: `You push to another branch, ${other}`, name: 'push', ref: 'refs/heads/' + other, dryRun: null, target: other };
  }
  if (id === 'pr') return { id, label: 'Pull request', what: 'Someone opens or updates a pull request', name: 'pull_request', ref: 'refs/pull/1/merge', dryRun: null, target: '' };
  if (id === 'tag') {
    const tag = (w?.tags && exampleTag(w.tags)) || TAG;
    return { id, label: `Push a tag (${tag.length > 24 ? tag.slice(0, 23) + '…' : tag})`, what: `You push the tag ${tag}`, name: 'push', ref: 'refs/tags/' + tag, dryRun: null, target: tag };
  }
  if (id === 'schedule') return { id, label: 'At the set time', what: 'The time you set in Start comes', name: 'schedule', ref: 'refs/heads/' + main, dryRun: null, target: main };
  const dry = !!w?.dry, dryRun = dry ? id === 'handDry' : null, on = `You press Run workflow on the ${main} branch`;
  return {
    id, label: 'Run by hand' + (dry ? (dryRun ? ', dry run on' : ', dry run off') : ''), what: on + (dry ? `, with dry run ${dryRun ? 'on' : 'off'}` : ''),
    name: 'workflow_dispatch', ref: 'refs/heads/' + main, dryRun, target: main,
  };
}
// The choices of the picker. Two for a run by hand when the file has a dry run box.
export function eventIds(w: Workflow | null): EventId[] { return [...EVENTS.filter((id) => id !== 'handDry' || !!w?.dry), ...(w?.schedule ? ['schedule' as const] : [])]; }

// ---------- does the workflow start? ----------
// starts null: cannot tell. why: whole sentences. fix: what to change so it starts.
export interface Start { starts: boolean | null; why: string; fix: string }

const list = (xs: string[]): string => xs.slice(0, 6).join(', ') + (xs.length > 6 ? ` and ${xs.length - 6} more` : '');
// The files that let a push in, then the ones that ! takes out again. A ! before the first plain
// pattern takes out nothing.
function fileList(paths: string[]): string {
  const first = paths.findIndex((p) => !p.startsWith('!')), rest = paths.slice(first);
  const out = rest.filter((p) => p.startsWith('!')).map((p) => p.slice(1)), mixed = rest.some((p, i) => i > 0 && !p.startsWith('!') && rest[i - 1]!.startsWith('!'));
  return list(rest.filter((p) => !p.startsWith('!'))) + (out.length ? ` (but not ${list(out)}` + (mixed ? '; a later line in the list wins over an earlier one' : '') + ')' : '');
}
export function startsOn(e: PlayEvent, w: Workflow): Start {
  const no = (why: string, fix: string): Start => ({ starts: false, why, fix });
  if (e.name === 'pull_request') return w.pr ? { starts: true, why: 'This workflow starts when a pull request is opened, opened again or gets new commits. It does not start while the pull request has a merge conflict.', fix: '' } : no('this workflow does not start on a pull request.', 'Turn it on in the Start block.');
  if (e.name === 'workflow_dispatch') {
    return w.hand ? { starts: true, why: 'GitHub shows that button when this file is on your default branch.', fix: '' } : no('this workflow cannot be run by hand.', 'Turn it on in the Start block.');
  }
  if (e.name === 'schedule') return w.schedule ? { starts: true, why: 'GitHub starts it on your default branch. It can start some minutes late.', fix: '' } : no('this workflow has no set time.', 'Turn it on in the Start block.');
  const tag = e.id === 'tag', patterns = tag ? w.tags : w.branches, field = tag ? 'tag pattern' : 'Branches list';
  if (!patterns) {
    // A filter for only tags or only branches leaves the other kind of push out.
    return no(tag ? 'this workflow does not start on a pushed tag.' : 'this workflow does not start on a push to a branch.', 'Turn it on in the Start block.');
  }
  const m = matchList(patterns, e.target);
  if (m === null) return { starts: null, why: `This preview cannot read the ${field}: ${list(patterns)}.`, fix: 'Check it in the Start block.' };
  if (!m) return no(tag ? `the tag ${e.target} does not match the tag pattern: ${list(patterns)}.` : `${e.target} is not in the Branches list: ${list(patterns)}.`, tag ? 'Change the tag pattern in the Start block.' : 'Add it in the Start block.');
  let why = tag ? `This workflow starts, because the tag matches the pattern ${matching(patterns, e.target)}.`
    : patterns.includes(e.target) ? `This workflow starts, because ${e.target} is in its Branches list.`
      : `This workflow starts, because ${e.target} matches ${matching(patterns, e.target)} in its Branches list.`;
  if (w.paths.length) {
    if (tag) why += ' The list of files is not checked for tags.';
    else if (w.paths.every((p) => p.startsWith('!'))) return { starts: null, why: 'The list of files only leaves files out. GitHub asks for at least one pattern without !.', fix: 'Change it in the Start block.' };
    else why += ` This preview thinks that you changed one of these files: ${fileList(w.paths)}. If you did not, nothing runs.`;
  }
  return { starts: true, why, fix: '' };
}

// ---------- does a job run? ----------
// runs null: cannot tell. thinks: true when it runs only if there is something to do, which the
// preview takes as true (an earlier job says how much there is). why: the reason it does not run.
export interface JobRun { runs: boolean | null; thinks: boolean; why: string }

// above: did the jobs before it all pass? A job without failure(), always() or the like runs only then.
export type Above = 'ok' | 'failed' | 'skipped';
export function asksStatus(job: FileJob): boolean { return STATUS_FN.test(job.cond ?? ''); }
function condition(job: FileJob, e: Pick<PlayEvent, 'name' | 'ref' | 'dryRun'>, main: string, count: string | typeof UNKNOWN, above: Above = 'ok'): boolean | null {
  if (job.cond === null) return true;
  const slash = e.ref.indexOf('/', 5), look: Lookup = (name) => {
    if (name === 'github.ref') return e.ref;
    if (name === 'github.ref_name') return e.ref.slice(slash + 1);
    if (name === 'github.ref_type') return e.ref.startsWith('refs/tags/') ? 'tag' : 'branch';
    if (name === 'github.event_name') return e.name;
    if (name === 'always()') return true;
    if (name === 'cancelled()') return false;
    if (name === 'failure()') return above === 'failed';
    if (name === 'success()') return above === 'ok';
    if (name === 'github.event.repository.default_branch') return main;
    // Not run by hand, or no such box: GitHub gives null.
    if (name === 'inputs.dry_run') return e.dryRun;
    if (/^needs\.[\w-]+\.outputs\.count$/.test(name)) return count;
    return UNKNOWN;
  };
  return truth(evaluate(job.cond, look));
}

export function jobRuns(job: FileJob, e: PlayEvent, main: string, above: Above = 'ok'): JobRun {
  const now = condition(job, e, main, UNKNOWN, above);
  if (now === true) return { runs: true, thinks: false, why: '' };
  if (now === null) {
    const some = condition(job, e, main, '1', above);
    return some ? { runs: true, thinks: true, why: '' } : { runs: null, thinks: false, why: 'its if: line is not one this preview can read' };
  }
  // Which one thing would have to be different? That is the reason.
  const other = (patch: Partial<PlayEvent>): boolean => condition(job, { ...e, ...patch }, main, '1', above) === true;
  const mainRef = 'refs/heads/' + main;
  if (e.dryRun && other({ dryRun: false })) return { runs: false, thinks: false, why: 'dry run is on' };
  if (above !== 'failed' && condition(job, e, main, '1', 'failed')) return { runs: false, thinks: false, why: 'nothing above it failed' };
  if (e.name === 'pull_request' && (other({ name: 'push' }) || condition(job, { ...e, name: 'push' }, main, '1', 'failed') === true)) return { runs: false, thinks: false, why: 'it does not run on pull requests' };
  if (e.id !== 'tag' && other({ ref: 'refs/tags/' + TAG, name: 'push' })) return { runs: false, thinks: false, why: 'it runs only on a pushed tag' };
  if (e.ref !== mainRef && (other({ ref: mainRef }) || other({ ref: mainRef, name: 'push' }))) return { runs: false, thinks: false, why: `it runs only on your default branch, ${main}` };
  if (e.name !== 'push' && other({ name: 'push' })) return { runs: false, thinks: false, why: 'it runs only on a push' };
  return { runs: false, thinks: false, why: 'its if: line says no' };
}
