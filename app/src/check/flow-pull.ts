// Code and files of other people that run next to your secrets: checkouts of a pull request, and
// files from the run that started this one.
import { evaluate, truth, UNKNOWN } from '../builder/play/conditions.ts';
import type { Known } from '../builder/play/conditions.ts';
import { at, FILE_LINES } from './flow-values.ts';
import type { Foreign, Kind, Origin } from './flow-values.ts';
import { actionOf, commentWord, isPinned, readUses } from './parse.ts';
import type { Job, Step, Text, Workflow } from './parse.ts';
import { placeFrom, placeOf, short, usesPlace } from './rules.ts';
import type { Ctx } from './rules.ts';
import type { Cmd } from './shell.ts';
import type { Node } from 'yaml';

// These name the code of a pull request itself. A branch name alone (github.head_ref) is not here:
// git looks for that name in your own repo, not in the fork.
const PR_CODE = /\bgithub\s*\.\s*event\s*\.\s*pull_request\s*\.\s*(?:head\s*\.\s*sha|merge_commit_sha)\b|\bpull\/(?:\$\{\{[^}]{0,200}\}\}|[^\s/]{1,200})\/(?:head|merge)\b/i;
const RUN_CODE = /\bgithub\s*\.\s*event\s*\.\s*workflow_run\s*\.\s*(?:head_sha|head_commit\s*\.\s*id|pull_requests)\b/i;
const PR_REPO = /\bhead\s*\.\s*repo\s*\.\s*(?:full_name|name|clone_url|html_url|ssh_url|git_url)\b|\bhead_repository\s*\.\s*(?:full_name|name|html_url)\b/i;
const PULL_REF = /\bpull\/(?:\$\{\{[^}]{0,200}\}\}|[^\s/]{1,200})\/(?:head|merge)\b/i;
// The same after a command such as gh pr view, or in JavaScript.
const ASKED = /\b(?:headRefOid|merge_commit_sha)\b|\bhead\s*\.\s*sha\b/;
const code = (more: RegExp): Kind => ({ asks: (p) => /^github\.event\.pull_request\.(?:head\.sha|merge_commit_sha)$/.test(p) || more.test(p), raw: PULL_REF, asked: ASKED, files: true, strict: true });
const IN_PR = code(/$^/), IN_RUN = code(/^github\.event\.workflow_run\.(?:head_sha|head_commit\.id|pull_requests\b.*)$/);
const REPO: Kind = { asks: (p) => /^github\.event\.(?:pull_request\.head\.repo|workflow_run\.head_repository)\.(?:full_name|name|clone_url|html_url|ssh_url|git_url)$/.test(p), asked: /\bheadRepository\b|\bhead\s*\.\s*repo\b/, files: true, strict: true };
// What actions/checkout compares with: only the commit in the event itself, and refs/pull/.
const SEEN: Kind = { asks: (p) => IN_RUN.asks(p, false), raw: /\brefs\/pull\//i, files: false, strict: false };
const SEEN_REPO: Kind = { asks: REPO.asks, files: false, strict: false };

// The first version of each major of actions/checkout that refuses code from a fork. A tag such as
// v4 points to the newest one, so it refuses too.
const REFUSES: ReadonlyMap<number, number> = new Map([[2, 8], [3, 7], [4, 4], [5, 1], [6, 1]]);

// What GitHub fills in for a pull request of a stranger, from a fork. own and id: this repo.
function stranger(event: string, own: string, id: string): ReadonlyMap<string, Known> {
  const owner = own.split('/')[0]!, other = 'stranger/a-fork', pr = 'github.event.pull_request.', run = 'github.event.workflow_run.';
  const out = new Map<string, Known>([['github.event_name', event], ['github.repository', own], ['github.event.repository.full_name', own], ['github.repository_owner', owner], ['github.event.repository.owner.login', owner], ['github.repository_id', id], ['github.event.repository.id', Number(id)], ['github.event.repository.fork', false]]);
  const add = (at: string, more: [string, Known][]): void => { for (const [k, v] of more) out.set(at + k, v); };
  const fork: [string, Known][] = [['full_name', other], ['fork', true], ['owner.login', 'stranger'], ['id', -1]];
  if (event === 'pull_request_target') {
    add(pr + 'head.repo.', fork);
    add(pr, [['base.repo.full_name', own], ['base.repo.owner.login', owner], ['base.repo.id', Number(id)], ['head.user.login', 'stranger'], ['user.login', 'stranger'], ['author_association', 'NONE']]);
  } else if (event === 'workflow_run') {
    add(run + 'head_repository.', fork);
    add(run, [['event', 'pull_request'], ['repository.full_name', own], ['repository.id', Number(id)]]);
  } else add('github.event.', [['comment.author_association', 'NONE'], ['comment.user.login', 'stranger']]);
  return out;
}
// Is this if: surely no for a stranger? The page does not know the name of your repo, so it tries
// each text in the if: as that name, and says yes only when none of them lets the stranger in.
function shutOut(cond: string, event: string): boolean {
  const text = cond.replace(/\s+/g, ' '), texts = [...new Set(Array.from(text.matchAll(/'([^']{1,200})'/g), (m) => m[1]!))];
  if (!text || text.length > 4000 || texts.length > 40) return false;
  const id = /(?:^|[^\w.])(\d{1,15})(?![\w.])/.exec(text)?.[1] ?? '1';
  return ['owner/repo', ...texts.map((x) => (x.includes('/') ? x : x + '/repo'))].every((own) => {
    const values = stranger(event, own, id);
    return truth(evaluate(text, (name) => values.get(name) ?? UNKNOWN)) === false;
  });
}
function refuses(wf: Workflow, s: Step): boolean {
  const u = readUses(s.uses!.value), pinned = u.kind === 'repo' && isPinned(u.ref);
  const v = /^v?(\d{1,3})(?:\.(\d{1,3}))?(?:\.|$)/.exec(u.kind !== 'repo' ? '' : pinned ? commentWord(wf, s.uses!.to) : u.ref);
  if (!v) return false;
  const major = Number(v[1]), first = REFUSES.get(major);
  if (first === undefined) return major >= 7;
  // A commit with only v4 behind it can be an old v4.
  return v[2] === undefined ? !pinned : Number(v[2]) >= first;
}

const ANYWAY = /\b(?:always|failure|cancelled)\s*\(/i;
const PR_EVENTS = ['pull_request_target', 'workflow_run', 'issue_comment'] as const;
type PrEvent = typeof PR_EVENTS[number];

// Is a job or a step surely left out for a stranger?
function gate(wf: Workflow, event: PrEvent): { never(map: Node | null | undefined): boolean; closed(j: Job): boolean } {
  const kept = new Map<Job, boolean>(), never = (map: Node | null | undefined): boolean => shutOut(wf.str(map, 'if'), event);
  const closed = (j: Job, depth = 0): boolean => {
    let v = kept.get(j);
    if (v !== undefined) return v;
    kept.set(j, false);
    v = never(j.map) || (depth < 200 && !ANYWAY.test(wf.str(j.map, 'if')) && j.needs.some((n) => { const up = wf.jobById.get(n.value); return !!up && closed(up, depth + 1); }));
    kept.set(j, v);
    return v;
  };
  return { never, closed: (j) => closed(j) };
}

const GIT_GETS = /^(?:checkout|switch|fetch|pull|merge|clone|reset|worktree)$/;
const NEW_BRANCH = /^(?:-[bBcC]|--orphan|--create|--)$/;
interface Found { place: { from: number; to: number }; origin: Origin; stops: boolean }

function comesIn(c: Ctx, s: Step, event: PrEvent): Found | null {
  const { wf, flow } = c, kind = event === 'workflow_run' ? IN_RUN : IN_PR, text = event === 'workflow_run' ? RUN_CODE : PR_CODE;
  if (actionOf(s) === 'actions/checkout') {
    const withs = wf.get(s.map, 'with')?.value, ref = wf.textOf(wf.get(withs, 'ref')?.value), repo = wf.textOf(wf.get(withs, 'repository')?.value);
    const own = /^\$\{\{[^}|]*\bbase\b[^}|]*\}\}$/.test(ref?.value ?? '');
    const code: Origin = !ref || own ? 'no' : PR_CODE.test(ref.value) || text.test(ref.value) ? 'yes' : flow.value(at(s), ref.value, kind);
    const from: Origin = !repo ? 'no' : PR_REPO.test(repo.value) ? 'yes' : flow.value(at(s), repo.value, REPO);
    const [origin, t]: [Origin, Text | null] = code === 'yes' ? [code, ref] : from === 'yes' ? [from, repo] : code === 'unsure' ? [code, ref] : [from, repo];
    if (origin === 'no' || !t) return null;
    // Only what checkout can recognize by itself is refused.
    const known = t === ref ? flow.value(at(s), t.value, SEEN) === 'yes' || text.test(t.value) : flow.value(at(s), t.value, SEEN_REPO) === 'yes' || PR_REPO.test(t.value);
    return { place: t, origin, stops: origin === 'yes' && known && event !== 'issue_comment' && refuses(wf, s) && wf.str(withs, 'allow-unsafe-pr-checkout').toLowerCase() !== 'true' };
  }
  if (!s.run) return null;
  let maybe: Found | null = null;
  const env = c.env(s);
  for (const { words, live } of c.cmds(s)) {
    if (words[0] === 'gh' && words[1] === 'pr' && words[2] === 'checkout') return { place: placeOf(wf, s.run, 'gh pr checkout'), origin: 'yes', stops: false };
    if (words[0] !== 'git') continue;
    const k = words.findIndex((w, i) => i > 0 && GIT_GETS.test(w)), rest = live.slice(k + 1);
    if (k < 1 || (k > 1 && !words.slice(1, k).some((w) => w.startsWith('-')))) continue;
    const line = words.join(' '), place = placeOf(wf, s.run, 'git ' + words[1]);
    if (PR_CODE.test(line) || text.test(line) || PR_REPO.test(line)) return { place, origin: 'yes', stops: false };
    if (rest.some((w) => NEW_BRANCH.test(w))) continue;
    for (const w of rest) {
      const names = Array.from(w.matchAll(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g), (m) => (m[1] ?? m[2])!);
      const all = [flow.value(at(s), w, kind), flow.value(at(s), w, REPO), ...names.flatMap((n) => [flow.shell(s, n, kind), flow.shell(s, n, REPO)])];
      if (all.includes('yes')) return { place, origin: 'yes', stops: false };
      // A name that only the script knows says too little.
      if (!maybe && all.includes('unsure') && (w.includes('${{') || names.some((n) => env.has(n)))) maybe = { place, origin: 'unsure', stops: false };
    }
  }
  return maybe;
}

export function pullRequestCode(c: Ctx): void {
  const { wf, add } = c;
  for (const event of PR_EVENTS.filter((e) => c.events.has(e))) {
    const { never, closed } = gate(wf, event), kind = event === 'workflow_run' ? IN_RUN : IN_PR;
    const who = event === 'issue_comment' ? 'Anyone who can comment starts issue_comment, and it runs with your secrets. ' : event + ' runs with your secrets and can get a token that writes, also for a pull request from a stranger. ';
    const how = 'Use on: pull_request for building and testing. Keep ' + event + ' for jobs that do not get the code of the pull request.';
    for (const j of wf.jobs) {
      if (closed(j)) continue;
      if (j.uses) {
        const t = wf.entries(wf.get(j.map, 'with')?.value).map((e) => wf.textOf(e.value)).find((x) => x && [kind, REPO].some((k) => c.flow.value({ job: j, n: -1, step: null }, x.value, k) === 'yes'));
        if (t) add({ rule: 'pull-request-code', severity: 'medium', from: t.from, to: t.to, title: 'Another workflow file gets the code of a pull request', why: who + 'This page cannot see what ' + short(j.uses.value) + ' does with this code.', how: 'Look in that file. ' + how, fix: null });
        continue;
      }
      for (const s of j.steps) {
        if (never(s.map)) continue;
        const got = comesIn(c, s, event);
        if (!got) continue;
        const runs = j.steps.slice(s.n + 1).some((x) => x.run || (x.uses && readUses(x.uses.value).kind === 'local')) || (!!s.run && c.cmds(s).length > 1);
        // Who may start it is asked in a way this page does not read to its end.
        const asked = /author_association/i.test(wf.str(j.map, 'if') + wf.str(s.map, 'if'));
        if (got.origin === 'unsure') {
          add({
            rule: 'pull-request-code', severity: runs && !asked ? 'medium' : 'low', from: got.place.from, to: got.place.to, title: 'This page cannot tell whose code comes in here',
            why: who + 'The name of the code comes from a place that this page cannot read. ' + (runs ? 'If it is the code of a pull request, later steps can give your secrets to it.' : 'No later step in this job seems to run that code.'),
            how: 'Find out where this value comes from. If a pull request can set it: ' + how.charAt(0).toLowerCase() + how.slice(1), fix: null,
          });
          continue;
        }
        const pinned = s.uses && readUses(s.uses.value), byComment = pinned && pinned.kind === 'repo' && isPinned(pinned.ref);
        add({
          rule: 'pull-request-code', severity: runs && !got.stops && !asked ? 'high' : 'medium', from: got.place.from, to: got.place.to,
          title: 'Code from a pull request comes in with your secrets near',
          why: who +
            (got.stops ? (byComment ? 'If the comment behind the commit is right, this' : 'This') + ' version of actions/checkout refuses code from a fork here, so the step fails for forks. Do not count on that alone: branches of your own repo still come in, and an older version or another way to get the code has no such stop.'
              : asked ? 'The if: asks who the person is, and that helps. But new code can still come in after you looked at the pull request.' : runs ? 'Later steps run commands on that code, so it can take the secrets.' : 'No later step in this job seems to run that code, but it is easy to add one by mistake.'),
          how, fix: null,
        });
      }
    }
  }
  if (c.events.has('workflow_run')) foreignFiles(c);
}

// ---------- files from the run that started this one ----------
const RUNS_FILE = /^(?:(?:ba|z|da|k)?sh|node|python[\d.]*|ruby|perl|php|pwsh|source|\.|deno|bun|tsx)$/;
// They run what a file in the folder says, such as package.json or a Makefile.
const BUILDS = /^(?:make|just|mvnw?|gradlew?|cargo|rake|tox|nox|pytest)$/;
const JS_WORK = /^(?:ci|install|i|run|test|t|publish|pack|start|build)$/;

// A package file or a folder that is installed: its code runs then, or in the next command.
const PACKAGE = /^(?!-|[\w+]+:\/\/).*\.(?:whl|tar\.gz|tgz|gem)$|^\.\/./;
const installs = (words: readonly string[]): string | undefined => {
  const at = words.slice(0, 5).findIndex((w) => /^(?:install|i|add)$/.test(w)), tool = words[0]!.slice(words[0]!.lastIndexOf('/') + 1);
  return at > 0 && /^(?:pipx?|pip3|python[\d.]*|uv|npm|pnpm|yarn|bun|gem|cargo)$/.test(tool) ? words.slice(at + 1).find((w) => PACKAGE.test(w)) : undefined;
};

const folder = (dir: string): string => dir.trim().replace(/\$\{\{\s*runner\.temp\s*\}\}|\$\{RUNNER_TEMP\}/gi, '$RUNNER_TEMP').replace(/\$\{\{\s*github\.workspace\s*\}\}|\$\{?GITHUB_WORKSPACE\}?/gi, '.').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '').replace(/^\.$/, '');
// The file that a command runs, '' for a command that runs what the folder holds, null for others.
function runsFile(c: Cmd): string | null {
  const [first = '', ...rest] = c.words, tool = first.slice(first.lastIndexOf('/') + 1), pack = installs(c.words);
  if (pack) return pack;
  if (RUNS_FILE.test(tool)) {
    if (rest.some((w) => /^-\w*[cem]$|^--(?:eval|print)$/.test(w))) return null;
    const file = rest.find((w) => (w === '-' || !w.startsWith('-')) && !/^(?:run|x)$/.test(w));
    return file && /[./]/.test(file) ? file : null;
  }
  if (first.includes('/') && !/^\/(?:usr|bin|sbin|opt|home|Applications)\//.test(first) && !first.startsWith('~')) return first;
  if (BUILDS.test(tool)) return '';
  if (/^(?:npm|pnpm|yarn|bun)$/.test(tool)) return JS_WORK.test(rest[0] ?? '') && !(/^(?:install|i)$/.test(rest[0]!) && rest.slice(1).some((w) => !w.startsWith('-'))) && !rest.includes('-g') ? '' : null;
  return null;
}

function foreignFiles(c: Ctx): void {
  const { wf, add, flow } = c, { never, closed } = gate(wf, 'workflow_run');
  for (const j of wf.jobs) {
    if (closed(j)) continue;
    const all = flow.foreign(j).filter((f) => !never(f.step.map));
    if (!all.length) continue;
    const perms = wf.get(j.map, 'permissions') ?? wf.get(wf.root, 'permissions');
    const near = !perms || /\bwrite(?:-all)?\b/.test([wf.textOf(perms.value)?.value ?? '', ...wf.entries(perms.value).map((e) => wf.textOf(e.value)?.value ?? '')].join(' ')) ||
      /\bsecrets\s*[.[]/.test(wf.text.slice(j.map.range?.[0] ?? 0, j.map.range?.[1] ?? 0)) || wf.entries(wf.get(wf.root, 'env')?.value).some((e) => /\bsecrets\s*[.[]/.test(wf.textOf(e.value)?.value ?? ''));
    for (const s of j.steps) {
      if (!s.run || never(s.map) || c.shellText(s).startsWith('python')) continue;
      const cmds = c.cmds(s), got = all.filter((f) => f.step.n < s.n || f.step === s), start = got.some((f) => f.step.n < s.n) ? 0 : cmds.findIndex((x) => /^(?:gh|curl|wget)$/.test(x.words[0]!)) + 1;
      if (!got.length) continue;
      const hit = worst(c, cmds.slice(start), got, s);
      if (!hit) continue;
      const verb = installs(hit.cmd.words) ? 'install' : 'run';
      add({
        rule: 'pull-request-code', severity: hit.sure && near ? 'high' : 'medium', ...placeFrom(wf, s.run, hit.cmd.at, hit.cmd.words[0]!),
        title: hit.sure ? 'A file from another run is ' + (verb === 'run' ? 'run' : 'installed') + ' here' + (near ? ' with your secrets near' : '') : 'Files from another run can change what this command runs',
        why: 'workflow_run also starts after a run for a pull request from a stranger, and that person can choose what is in its files. ' + (hit.sure ? 'This command ' + verb + 's one of them.' : 'They are saved in the same folder as your own files, so they can take the place of a file that this command uses.'),
        how: hit.sure ? 'Do not ' + verb + ' files from that run. Build them again here from your own branch, or read them only as text.' : 'Save them in a folder of their own, such as path: ${{ runner.temp }}/files, and read them only as text.', fix: null,
      });
    }
  }
}
function worst(c: Ctx, cmds: readonly Cmd[], got: readonly Foreign[], s: Step): { cmd: Cmd; sure: boolean } | null {
  const { wf } = c, checkouts = s.job.steps.filter((x) => x.n < s.n && actionOf(x) === 'actions/checkout');
  // A checkout into the main folder removes what was there before.
  const still = got.filter((f) => folder(f.dir) || !checkouts.some((x) => x.n > f.step.n && !wf.str(wf.get(x.map, 'with')?.value, 'path')));
  const inside = still.map((f) => folder(f.dir)).filter(Boolean), open = still.some((f) => !folder(f.dir)), cwd = folder(wf.str(s.map, 'working-directory'));
  let maybe: Cmd | null = null;
  for (const cmd of cmds) {
    const file = runsFile(cmd);
    if (file === null) continue;
    const path = file.startsWith('$') || file.startsWith('/') || !cwd ? folder(file) : cwd + '/' + folder(file);
    if (inside.some((d) => path === d || path.startsWith(d + '/'))) return { cmd, sure: true };
    if (!open || /^[$/~]/.test(path) || (file === '' && cwd)) continue;
    if (!checkouts.length) return { cmd, sure: true };
    maybe ??= cmd;
  }
  return maybe && { cmd: maybe, sure: false };
}

// ---------- text without a name that goes into a file of the run ----------
export function unnamedWrites(c: Ctx): void {
  const { wf, add, flow } = c, inRun = c.events.has('workflow_run') ? gate(wf, 'workflow_run') : null;
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    const done = new Set<string>();
    const tell = (file: string, place: { from: number; to: number }, artifact: boolean): void => {
      if (done.has(file)) return;
      done.add(file);
      add({
        rule: 'run-file', severity: 'high', ...place, title: (artifact ? 'A file from another run goes into $GITHUB_' : 'Text from other people goes into $GITHUB_') + file,
        why: (artifact ? 'A pull request from a stranger can choose what is in that file. ' : 'Other people can write this text. ') + (file === 'PATH' ? 'It becomes a folder where the next steps look for programs.' : 'A new line in it can add one more value. With some names, such as BASH_ENV, that value runs commands in the next steps.'),
        how: file === 'PATH' ? 'Do not write it there. Use a folder that you name yourself.' : 'Best: do not write it there. If you only need a number, keep only the digits first, for example with tr -cd 0-9.', fix: null,
      });
    };
    for (const g of flow.given(s)) {
      if (g.file === 'OUTPUT' || flow.givenValue(s, g, FILE_LINES) !== 'yes') continue;
      const artifact = flow.foreign(s.job).some((f) => f.step.n <= s.n) && !/EVENT_PATH|event_path/.test(g.subs.join(' '));
      if (artifact && (inRun!.closed(s.job) || inRun!.never(s.map))) continue;
      tell(g.file, placeFrom(wf, s.run!, g.at, 'GITHUB_' + g.file), artifact);
    }
    for (const g of flow.fromCode(s)) if (g.file !== 'OUTPUT' && g.origin(FILE_LINES) === 'yes') { const t = wf.textOf(wf.get(wf.get(s.map, 'with')?.value, 'script')?.value); tell(g.file, t ? placeOf(wf, t, g.call) : usesPlace(s), false); }
  }
}

// ---------- every secret for a workflow in another repo ----------
export function sharedSecrets(c: Ctx): void {
  const { wf, add } = c;
  for (const j of wf.jobs) {
    const u = j.uses && readUses(j.uses.value), t = wf.textOf(wf.get(j.map, 'secrets')?.value);
    if (u?.kind !== 'repo' || t?.value.trim() !== 'inherit') continue;
    add({
      rule: 'permissions', severity: 'medium', from: t.from, to: t.to, title: 'All your secrets go to a workflow of ' + u.owner + '/' + u.repo,
      why: 'secrets: inherit gives that file every secret that this run can use, also those it does not need. Whoever can change that file can read them.',
      how: 'Under secrets:, name only the secrets it needs, such as NPM_TOKEN: ${{ secrets.NPM_TOKEN }}. This matters most when ' + u.owner + ' is not you.', fix: null,
    });
  }
}
