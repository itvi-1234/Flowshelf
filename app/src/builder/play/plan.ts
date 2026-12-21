// The preview run: which blocks run, when, and what GitHub does there. Pure: no DOM, no timers.
//
// The jobs, what they wait for, their if: lines and the commands are read from the compiled
// workflow file, so the preview follows the same file the user copies.
import type { Builder } from '../core/compile.ts';
import type { RegistryData } from '../core/blocks-data.ts';
import { commandIsTest } from '../core/test-command.ts';
import type { CompileResult, Graph, GraphNode, Span, TypeName } from '../core/types.ts';
import { clean, oneLine } from '../core/yaml.ts';
import type { PlayState, PlayStatus } from '../ui/contract.ts';
import { asksStatus, defaultBranch, eventOf, jobRuns, readWorkflow, startsOn } from './events.ts';
import type { Above, EventId, FileJob, Workflow } from './events.ts';
import { moreWords } from './more-words.ts';

// The blocks that share one place in the run: a job made of small blocks, or a big block
// that brings its own jobs.
export interface PlayJob {
  label: string;
  // Its jobs in the file. A big block has more than one.
  jobs: FileJob[];
  // Block ids, in the order their steps run.
  blocks: string[];
  // Which entries of the list must pass first.
  needs: number[];
}

// One line of the log. node: the block a click goes to.
export type LineKind = 'info' | 'run' | 'ok' | 'wait' | 'skip' | 'fail' | 'end';
export interface PlayLine { kind: LineKind; node: string | null; parts: Array<string | { code: string }> }
export function lineText(line: PlayLine): string { return line.parts.map((p) => (typeof p === 'string' ? p : p.code)).join(''); }

export interface PlayFrame extends PlayState { lines: PlayLine[]; marks: Span[]; running: string[] }

export interface PlayOptions {
  // The blocks: builder in the app.
  b: Pick<Builder, 'BLOCKS' | 'TYPES' | 'known' | 'props' | 'io' | 'publishOf'>;
  event: EventId;
  failTests?: boolean;
}

export const PREVIEW_NOTE = 'Only a preview. Nothing runs on GitHub.';

export function jobsOf(result: CompileResult, w: Workflow | null = readWorkflow(result)): PlayJob[] {
  if (!w) return [];
  const main = result.files.find((f) => f.main)!.path;
  const jobs: PlayJob[] = result.jobs.map((label) => ({ label, jobs: [], blocks: [], needs: [] }));
  const first = (id: string): number => result.spans[id]?.[0]?.from ?? 0;
  for (const id of Object.keys(result.jobOf)) jobs[result.jobOf[id]!.n]?.blocks.push(id);
  for (const job of jobs) {
    job.blocks.sort((a, b) => first(a) - first(b));
    const spans = job.blocks.flatMap((id) => result.spans[id] ?? []);
    job.jobs = w.jobs.filter((j) => spans.some((s) => s.file === main && j.from >= s.from && j.from < s.to));
  }
  const at = new Map(jobs.flatMap((job, n) => job.jobs.map((j) => [j.id, n] as const)));
  jobs.forEach((job, n) => {
    const needs = new Set(job.jobs.flatMap((j) => j.needs.map((id) => at.get(id) ?? n)));
    job.needs = [...needs].filter((k) => k !== n).sort((a, b) => a - b);
  });
  return jobs;
}

// Why Play cannot start, or ''.
export function playBlocked(result: CompileResult): string {
  if (result.problems.some((p) => p.level === 'error')) return 'Fix the problems first, then press Play.';
  return result.jobs.length ? '' : 'Add a block after Start first.';
}

// Does this block of the workflow run tests? Run tests is one, and any other block that gives tested.
function isTest(result: CompileResult, id: string): boolean { return result.types[id]?.gives.includes('tested') ?? false; }

// Why the tests cannot be made to fail, or ''.
export function failBlocked(graph: Graph, result: CompileResult): string {
  if (Object.keys(result.types).some((id) => isTest(result, id))) return '';
  const loose = graph.nodes.some((n) => n.type === 'runTests' || (n.type === 'runCommand' && commandIsTest((n.props ?? {}) as Parameters<typeof commandIsTest>[0])));
  return loose ? 'Join your tests to Start to use this.' : 'Add a Run tests block to use this.';
}

function names(list: string[]): string {
  const uniq = [...new Set(list)];
  return uniq.length < 2 ? uniq.join('') : uniq.slice(0, -1).join(', ') + ' and ' + uniq[uniq.length - 1];
}

export function mainBranch(graph: Graph, b: PlayOptions['b']): string {
  const start = graph.nodes.find((n) => n.type === 'start'), p = start ? b.props(start) : {};
  return p.defaultBranch || defaultBranch(oneLine(p.branches));
}

// What a step runs, from its lines in the file.
function stepRuns(lines: string[]): PlayLine['parts'] {
  for (let i = 0; i < lines.length; i++) {
    const uses = /^ {8}uses: (\S+?)@(\S+)(?: # (.*))?$/.exec(lines[i]!);
    if (uses) return [{ code: uses[1]! }, ' ' + (uses[3] || (/^[0-9a-f]{40}$/.test(uses[2]!) ? uses[2]!.slice(0, 7) : uses[2]!))];
    const run = /^ {8}run: (.*)$/.exec(lines[i]!);
    if (!run) continue;
    const code = (/^\|/.test(run[1]!) ? lines.slice(i + 1) : [run[1]!]).map((l) => l.trim()).filter(Boolean), one = code[0] ?? '';
    const more = code.length - 1;
    return [{ code: one.length > 80 ? one.slice(0, 79) + '…' : one }, ...(more > 0 ? [` and ${more} more line${more > 1 ? 's' : ''}`] : [])];
  }
  return ['this step'];
}

// The run as a list of frames. The last one has done: true. Blocks that are not part of the
// workflow (not joined to Start) are in no frame. Empty when the run cannot start.
export function playFrames(graph: Graph, result: CompileResult, { b, event, failTests }: PlayOptions): PlayFrame[] {
  const w = readWorkflow(result), file = result.files.find((f) => f.main);
  if (playBlocked(result) || !w || !file) return [];
  const text = file.text.split('\n'), jobs = jobsOf(result, w), main = mainBranch(graph, b), e = eventOf(event, w, main);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const typeOf = (id: string): string => byId.get(id)?.type ?? '';
  const titleOf = (n: GraphNode | undefined): string => (n && b.known(n.type) ? b.BLOCKS[n.type].title : 'Unknown block');
  const title = (id: string): string => titleOf(byId.get(id));
  // The publish block of the run: only one can be in it. big: the jobs of entry n are its own.
  const publishId = jobs.flatMap((j) => j.blocks).find((id) => b.publishOf(typeOf(id))), reg = b.publishOf(publishId === undefined ? '' : typeOf(publishId));
  const big = (n: number): boolean => { const t = typeOf(jobs[n]!.blocks[0]!); return b.known(t) && b.BLOCKS[t].kind === 'jobs'; };
  const nameOf = (n: number): string => (big(n) ? title(jobs[n]!.blocks[0]!) : 'the job ' + jobs[n]!.label);
  const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

  const now = new Map<string, PlayStatus>();
  const frames: PlayFrame[] = [];
  let lines: PlayLine[] = [];
  const say = (kind: LineKind, node: string | null, ...parts: PlayLine['parts']): void => { lines.push({ kind, node, parts }); };
  const push = (short: string, running: string[] = [], marks: Span[] = [], done = false): void => {
    // fromEntries makes own keys, so any block id is safe.
    frames.push({ status: Object.fromEntries(now), done, text: short, lines, marks, running });
    lines = [];
  };

  // ---------- the event ----------
  const start = graph.nodes.find((n) => n.type === 'start'), startId = start?.id ?? null;
  const go = startsOn(e, w), all = [...(startId === null ? [] : [startId]), ...jobs.flatMap((j) => j.blocks)];
  say('info', startId, e.what + '.' + (go.starts ? ' ' + go.why : ''));
  if (!go.starts) {
    const short = go.starts === null ? 'Cannot tell. ' + go.why : 'Nothing runs: ' + go.why;
    say(go.starts === null ? 'wait' : 'skip', startId, short + ' ' + go.fix);
    if (go.starts === false) {
      for (const id of all) now.set(id, 'skip');
      // A big block with a rule of its own: turning the event on is then not enough.
      jobs.forEach((job, n) => {
        const own = job.jobs[0] && big(n) ? jobRuns(job.jobs[0], e, main) : null;
        if (own?.runs === false) say('skip', job.blocks[0]!, `${title(job.blocks[0]!)} would not run on this either, because ${own.why}.`);
      });
    }
    push(short, [], [], true);
    return frames;
  }
  say('info', startId, (failTests ? 'This preview makes the tests fail.' : 'This preview lets every step pass.') +
    (w.jobs.some((j) => j.cond?.includes('default_branch')) ? ` It takes ${main} as your default branch.` : ''));
  if (startId !== null) now.set(startId, 'run');
  jobs.forEach((job, n) => {
    for (const id of job.blocks) now.set(id, 'wait');
    if (job.needs.length) say('wait', job.blocks[0]!, `${cap(nameOf(n))} waits for ${names(job.needs.map(nameOf))}.`);
  });
  push('The workflow starts', startId === null ? [] : [startId], [{ file: file.path, ...w.on }]);
  if (startId !== null) now.set(startId, 'ok');

  // ---------- the jobs ----------
  // part: some of its jobs did not run, so what waits for it is skipped. unsure: cannot tell.
  const state: Array<PlayStatus | 'unsure'> = jobs.map(() => 'wait');
  const at = jobs.map(() => 0);
  // The jobs of a big block that run, and why the next one does not.
  const inner = jobs.map((): FileJob[] => []), stop = jobs.map((): { job: FileJob; why: string; sure: boolean } | null => null);
  const thinks = new Set<string>();
  let failed = '', noPublish = '';

  function begin(n: number, above: Above = 'ok'): void {
    const job = jobs[n]!, id = job.blocks[0]!;
    if (!big(n) && job.jobs[0]?.cond) {
      const r = jobRuns(job.jobs[0], e, main, above);
      if (!r.runs) {
        state[n] = r.runs === false ? 'skip' : 'unsure';
        if (r.runs === false) for (const x of job.blocks) now.set(x, 'skip');
        say(r.runs === false ? 'skip' : 'wait', id, r.runs === false ? `${cap(nameOf(n))} is skipped, because ${r.why}.` : `Cannot tell if ${nameOf(n)} runs: ${r.why}.`);
        return;
      }
    }
    if (big(n)) {
      for (const j of job.jobs) {
        const r = jobRuns(j, e, main);
        if (!r.runs) { stop[n] = { job: j, why: r.why, sure: r.runs === false }; break; }
        if (r.thinks) thinks.add(j.id);
        inner[n]!.push(j);
      }
      const s = stop[n];
      if (s && !inner[n]!.length) {
        state[n] = s.sure ? 'skip' : 'unsure';
        if (s.sure) { now.set(id, 'skip'); noPublish = s.why; }
        say(s.sure ? 'skip' : 'wait', id, s.sure ? `${title(id)} is skipped, because ${s.why}.` : `Cannot tell if ${title(id)} runs: ${s.why}.`);
        return;
      }
    } else {
      // Only what the jobs before it set up is gone: a result, such as passed tests, is no file.
      const gone = job.needs.flatMap((k) => (big(k) ? [] : jobs[k]!.blocks.flatMap((x) => b.io(byId.get(x)!).gives))).filter((t) => !b.TYPES[t].gate);
      say('info', id, `${cap(nameOf(n))} starts on a fresh machine.` + (gone.length ? ` What ${names(job.needs.map(nameOf))} set up is not there any more: ${names(gone.map((t) => b.TYPES[t].long))}.` : ''));
    }
    state[n] = 'run';
    now.set(id, 'run');
    sayRun(n);
  }

  // What runs now in job n.
  function sayRun(n: number): void {
    const job = jobs[n]!, id = job.blocks[big(n) ? 0 : at[n]!]!, node = byId.get(id)!;
    if (big(n)) {
      const j = inner[n]![at[n]!]!;
      say('run', id, `${title(id)}, job ${at[n]! + 1} of ${job.jobs.length} (${j.name}): on a fresh machine, GitHub will ` + (reg?.jobs.find((x) => x.id === j.id)?.does ?? 'run this job.'));
      if (thinks.has(j.id) && reg) say('info', id, `This preview thinks that a ${reg.unit} has a new version. If none has, nothing is ${reg.did}.`);
      return;
    }
    const span = result.spans[id]?.[0], p = b.props(node);
    const called = node.type === 'runCommand' ? ` (${oneLine(p.name)})` : '';
    const gives = b.io(node).gives.filter((t) => !b.TYPES[t].gate);
    const version = !result.sums?.[id] && /^setup/.test(node.type) && gives.length === 1 ? ' ' + clean(p.version).trim() : '';
    const then = isTest(result, id) ? ' If a test fails, the job stops here.'
      : gives.length ? ` The next steps of this job can use ${names(gives.map((t: TypeName) => b.TYPES[t].long))}${version}.` : '';
    const words = moreWords(node.type, p);
    if (words) { say('run', id, `${title(id)}: GitHub will ${words}.`); return; }
    say('run', id, `${title(id)}${called}: GitHub will run `, ...(span ? stepRuns(text.slice(span.step ?? span.from, span.to)) : ['this step']), '.' + then);
  }

  let before: string[] = [];
  for (;;) {
    // Start the jobs whose needs passed. A job is after the jobs it waits for in the list, so
    // one pass is enough.
    jobs.forEach((job, n) => {
      if (state[n] !== 'wait') return;
      if (!big(n) && job.jobs[0] && asksStatus(job.jobs[0])) {
        // It looks at every job before it, not only at the ones it names, and waits until they are done.
        const before = new Set(job.needs);
        for (const k of before) for (const x of jobs[k]!.needs) before.add(x);
        const how = [...before].map((k) => state[k]!);
        if (how.includes('unsure')) { state[n] = 'unsure'; say('wait', job.blocks[0]!, `Cannot tell if ${nameOf(n)} runs either.`); }
        else if (!how.some((s) => s === 'wait' || s === 'run')) begin(n, how.includes('fail') ? 'failed' : how.includes('skip') || how.includes('part') ? 'skipped' : 'ok');
        return;
      }
      const bad = job.needs.filter((k) => ['fail', 'skip', 'part'].includes(state[k]!));
      if (bad.length) {
        state[n] = 'skip';
        for (const id of job.blocks) now.set(id, 'skip');
        const k = bad[0]!;
        say('skip', job.blocks[0]!, `${cap(nameOf(n))} is skipped, because ${nameOf(k)} ${state[k] === 'fail' ? 'failed' : state[k] === 'part' ? 'did not run to its end' : 'was skipped'}.`);
      } else if (job.needs.some((k) => state[k] === 'unsure')) {
        state[n] = 'unsure';
        say('wait', job.blocks[0]!, `Cannot tell if ${nameOf(n)} runs either.`);
      } else if (job.needs.every((k) => state[k] === 'ok')) begin(n);
    });
    const running = jobs.flatMap((_job, n) => (state[n] === 'run' ? [n] : []));
    if (!running.length) break;
    const ids = running.map((n) => jobs[n]!.blocks[big(n) ? 0 : at[n]!]!);
    const marks = running.flatMap((n, i): Span[] => {
      const j = big(n) ? inner[n]![at[n]!] : undefined;
      return j ? [{ file: file.path, from: j.from, to: j.to }] : result.spans[ids[i]!] ?? [];
    });
    // The blocks that just started come first: the file scrolls to the first one.
    const fresh = ids.map((id, i) => (big(running[i]!) || !before.includes(id) ? 0 : 1));
    push('Now: ' + names(ids.map(title)), ids, ids.length > 1 ? sortBy(marks, fresh) : marks);
    before = ids;

    for (const n of running) {
      const { blocks, label } = jobs[n]!, id = blocks[big(n) ? 0 : at[n]!]!;
      if (big(n)) {
        if (++at[n]! < inner[n]!.length) { sayRun(n); continue; }
        const s = stop[n];
        state[n] = !s ? 'ok' : s.sure ? 'part' : 'unsure';
        now.set(id, s?.sure === false ? 'wait' : s ? 'part' : 'ok');
        if (s) say('skip', id, s.sure ? `${title(id)}: its job ${s.job.name} is skipped, because ${s.why}. Nothing is ${reg?.did ?? 'published'}.` : `Cannot tell if its job ${s.job.name} runs: ${s.why}.`);
        if (s?.sure) noPublish = s.why;
        continue;
      }
      if (failTests && !failed && isTest(result, id)) {
        failed = id;
        state[n] = 'fail';
        now.set(id, 'fail');
        const rest = blocks.slice(at[n]! + 1);
        for (const x of rest) now.set(x, 'skip');
        say('fail', id, `${title(id)} fails, so the job ${label} stops here.` + (rest.length ? ` The rest of this job is skipped: ${names(rest.map(title))}.` : ''));
        continue;
      }
      now.set(id, 'ok');
      const next = blocks[++at[n]!];
      if (next === undefined) { state[n] = 'ok'; say('ok', id, `The job ${label} passes.`); } else { now.set(next, 'run'); sayRun(n); }
    }
  }

  const end = endText(now, failed, noPublish, reg, publishId === undefined ? undefined : now.get(publishId));
  say('end', failed || null, end);
  push(end, [], [], true);
  return frames;
}

function sortBy<T>(list: T[], rank: number[]): T[] { return list.length === rank.length ? list.map((x, i) => [x, rank[i]!] as const).sort((a, b) => a[1] - b[1]).map(([x]) => x) : list; }

// status: how the publish block ended, when there is one.
function endText(now: Map<string, PlayStatus>, failed: string, why: string, reg: RegistryData | null, status: PlayStatus | undefined): string {
  const did = reg?.did ?? 'published', title = reg?.title ?? '';
  if (status === 'wait') return `Done. Cannot tell if something is ${did}.`;
  if (failed) {
    if (status) return status === 'skip' ? `Tests failed, so nothing is ${did}.` : `Tests failed, but ${title} did not wait for them.`;
    return [...now.values()].includes('skip') ? 'Tests failed, so the blocks after them are skipped.' : 'Tests failed, so the run fails.';
  }
  if (status === 'ok') return 'Done. ' + (reg?.done ?? '');
  if (status === 'part') return `Done. New ${reg?.unit}s are built, but nothing is ${did}, because ${why}.`;
  if (status === 'skip') return `Done. Nothing is ${did}, because ${why.replace(/^it runs/, () => title + ' runs')}.`;
  return 'Done. This is the order your blocks run in.';
}
