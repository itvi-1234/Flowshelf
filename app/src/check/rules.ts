// The checks. Each one reports only what the file itself shows.
import { actionOf, isPinned, readUses, readWorkflow } from './parse.ts';
import type { Entry, Job, Step, Text, Workflow, Yaml } from './parse.ts';
import { concurrencyFix, envFix, needsFix, noCredentialsFix, permissionEdit, pinFix, renameFix, timeoutFix, valueFix } from './fixes.ts';
import type { Edit, Fix, ShellKind } from './fixes.ts';
import { pullRequestCode, sharedSecrets, unnamedWrites } from './flow-pull.ts';
import { envAdvice, runAgain, scriptInputs, unreadText } from './flow-text.ts';
import { at as placeIn, createFlow, TEXT } from './flow-values.ts';
import type { Flow } from './flow-values.ts';
import { CALL_KEYS, EVENTS, GONE, JOB_KEYS, meant, PUSH_KEYS, SCOPES, STEP_KEYS, TOP_KEYS } from './known.ts';
import { NAMES_FILE, writesIn, writesInPowerShell } from './run-files.ts';
import type { RunFile, Write } from './run-files.ts';
import { bare, checksFile, isTest, publishes, readScript, runsFile, savedTo } from './shell.ts';
import type { Cmd, Registry, Script } from './shell.ts';
import { findExprs, fromAnyone, holds, manyLines } from './taint.ts';
import type { Asks } from './taint.ts';
import { readCode, readOutput, readPowerShell } from './secret-output.ts';
import type { Hidden, Leak, Level, Output } from './secret-output.ts';
import { mayUse } from './secret-scopes.ts';
import { typedSecrets } from './typed-secrets.ts';
import type { Node } from 'yaml';

export type Severity = 'high' | 'medium' | 'low';
export type RuleId = 'broken' | 'pin' | 'permissions' | 'untrusted-text' | 'run-file' | 'pull-request-code' | 'publish-order' | 'typed-secret' | 'long-lived-token' | 'secret-in-command' | 'secret-option' | 'timeout' | 'kept-token' | 'concurrency' | 'download' | 'old-command' | 'old-runner' | 'hidden-signs';

// What each check looks at, for the list under the result.
export const RULES: readonly { id: RuleId; looks: string }[] = [
  { id: 'broken', looks: 'The YAML can be read, and GitHub knows its names' },
  { id: 'pin', looks: 'Actions are pinned to one commit' },
  { id: 'permissions', looks: 'The token of the run gets only what it needs, and other repos do not get all your secrets' },
  { id: 'untrusted-text', looks: 'Titles, comments and branch names do not go into a script' },
  { id: 'run-file', looks: 'Text from other people does not go into $GITHUB_ENV, $GITHUB_OUTPUT or $GITHUB_PATH' },
  { id: 'pull-request-code', looks: 'Code from a pull request does not run with your secrets' },
  { id: 'publish-order', looks: 'Publishing waits for the tests in this file' },
  { id: 'typed-secret', looks: 'No token or password is typed into the file' },
  { id: 'long-lived-token', looks: 'Registry tokens that trusted publishing can replace' },
  { id: 'secret-in-command', looks: 'Secrets are not printed or written into a script' },
  { id: 'secret-option', looks: 'Secrets are not on the command line of a program' },
  { id: 'kept-token', looks: 'Checkout does not leave its token for later steps' },
  { id: 'download', looks: 'A file from the internet does not run without a check' },
  { id: 'hidden-signs', looks: 'No hidden signs that make a line look different from what runs' },
  { id: 'old-command', looks: 'No commands that GitHub has replaced or removed' },
  { id: 'old-runner', looks: 'No runner that GitHub has removed' },
  { id: 'timeout', looks: 'Jobs have a time limit' },
  { id: 'concurrency', looks: 'Two publish runs do not go at the same time' },
];

export interface Finding {
  key: string;
  rule: RuleId;
  severity: Severity;
  line: number;
  from: number; to: number;
  title: string;
  why: string;
  // What to do by hand, when there is no Fix button or it does not do all of it.
  how?: string;
  // A page of this site that helps.
  guide?: string;
  fix: Fix | null;
}
export interface Report {
  text: string;
  workflow: Workflow;
  // The file cannot be read, so only the first check ran.
  unreadable: boolean;
  // Not read because of its size.
  tooBig: boolean;
  findings: Finding[];
  // More were found than are shown.
  more: number;
  // What the checks could not see.
  notes: string[];
  // Places in this file that a check looked at and could not tell.
  unsure: string[];
}

const RANK: Readonly<Record<Severity, number>> = { high: 0, medium: 1, low: 2 };
const MAX_FINDINGS = 300;

type Add = (f: Omit<Finding, 'key' | 'line'>) => void;

export function checkWorkflow(Y: Yaml, raw: string): Report {
  const wf = readWorkflow(Y, raw), found: Finding[] = [], notes: string[] = [], unsure: string[] = [], seen = new Set<string>();
  const add: Add = (f) => {
    // A step used twice through an & name is one place in the file.
    const key = f.rule + ':' + f.from + ':' + f.title;
    if (!seen.has(key)) { seen.add(key); found.push({ ...f, key, line: wf.lineAt(f.from) }); }
  };
  if (wf.fatal.length) {
    for (const b of wf.fatal) add({ rule: 'broken', severity: 'high', from: b.from, to: Math.max(b.to, b.from), title: b.title ?? 'This file cannot be read', why: b.text, how: b.how, fix: null });
  } else {
    const all: ((c: Ctx) => void)[] = [names, pins, permissions, unusedScopes, untrusted, runFiles, unnamedWrites, pullRequestCode, sharedSecrets, publishOrder, secretsTyped, longLivedTokens, secrets, keptToken, downloads, hiddenSigns, oldCommands, oldRunners, timeouts, concurrency];
    const c = context(wf, add, notes, unsure);
    for (const rule of all) rule(c);
    // Only next to a problem: it must not look like a reason to trust the file.
    if (found.length && c.events.has('pull_request_target')) notes.push('GitHub blocks pull_request_target by default in public repos, but not in private ones, and not when a policy of the repo allows it. This page cannot see that, so do not count on it.');
  }
  found.sort((a, b) => RANK[a.severity] - RANK[b.severity] || Number(b.rule === 'broken') - Number(a.rule === 'broken') || a.from - b.from);
  return { text: wf.text, workflow: wf, unreadable: wf.fatal.length > 0, tooBig: wf.fatal.some((b) => !!b.title), findings: found.slice(0, MAX_FINDINGS), more: Math.max(0, found.length - MAX_FINDINGS), notes, unsure: [...new Set(unsure)] };
}

// ---------- what the checks share ----------
interface Publish { step: Step; to: Registry; text: string; at: number; cmd: Cmd | null }
export interface Ctx {
  wf: Workflow; add: Add; notes: string[];
  // Also shown when nothing was found: a short line about a place this page could not read.
  unsure: string[];
  events: ReadonlySet<string>;
  // Where the values in the file come from.
  flow: Flow;
  script(s: Step): Script;
  cmds(s: Step): Cmd[];
  publishes: Publish[];
  env(s: Step): Map<string, string>;
  shell(s: Step): ShellKind;
  // The text of shell: for this step, or ''.
  shellText(s: Step): string;
  // The job works with GitHub Packages.
  ghPackages(j: Job): boolean;
  // The registry addresses that actions/setup-node writes in the job.
  registries(j: Job): string[];
}
const PUBLISH_ACTIONS: ReadonlyMap<string, Registry> = new Map([
  ['pypa/gh-action-pypi-publish', 'PyPI'], ['js-devtools/npm-publish', 'npm'], ['cycjimmy/semantic-release-action', 'npm'],
  ['katyo/publish-crates', 'crates.io'], ['rubygems/release-gem', 'RubyGems'], ['dawidd6/action-publish-gem', 'RubyGems'],
]);

function context(wf: Workflow, add: Add, notes: string[], unsure: string[]): Ctx {
  const kept = new Map<Step, Script>();
  const envOf = (map: Node | null | undefined): [string, string][] => wf.entries(wf.get(map, 'env')?.value).map((e) => [e.key, wf.textOf(e.value)?.value ?? '']);
  const top = envOf(wf.root);
  const shellOf = (map: Node | null | undefined): string => wf.str(wf.get(wf.get(map, 'defaults')?.value, 'run')?.value, 'shell');
  const onGitHub = new Map<Job, boolean>(), registries = new Map<Job, string[]>();
  const c: Ctx = {
    wf, add, notes, unsure, events: new Set(wf.events.map((e) => e.key)), publishes: [], flow: createFlow(wf),
    script(s) {
      let got = kept.get(s);
      if (!got) kept.set(s, got = readScript(!s.run ? '' : c.shell(s) === 'bash' ? s.run.value : s.run.value.replace(/\\(?!\n)/g, '/').replace(/`\n/g, ' ')));
      return got;
    },
    cmds: (s) => c.script(s).cmds,
    ghPackages(j) {
      let v = onGitHub.get(j);
      if (v === undefined) onGitHub.set(j, v = j.steps.some((x) => /\b(?:npm|rubygems|nuget|maven)\.pkg\.github\.com\b/.test([x.run?.value ?? '', ...values(wf, x)].join('\n'))));
      return v;
    },
    registries(j) {
      let v = registries.get(j);
      if (!v) registries.set(j, v = [...new Set(j.steps.filter((x) => actionOf(x) === 'actions/setup-node').map((x) => wf.str(wf.get(x.map, 'with')?.value, 'registry-url')))]);
      return v;
    },
    env: (s) => new Map([...top, ...envOf(s.job.map), ...envOf(s.map)]),
    shellText: (s) => (wf.str(s.map, 'shell') || shellOf(s.job.map) || shellOf(wf.root)).trim(),
    shell(s) {
      const sh = c.shellText(s);
      if (sh) return /^(?:ba)?sh(?:\s|$)/.test(sh.trim()) ? 'bash' : 'other';
      // Without shell:, Windows runs PowerShell. A runner that is not written out can be Windows.
      const names = runsOn(wf, s.job);
      return /^\s*(?:ubuntu|macos|linux)/i.test(names) && !/windows|\$\{\{/i.test(names) ? 'bash' : 'other';
    },
  };
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    const act = PUBLISH_ACTIONS.get(actionOf(s)), withs = wf.get(s.map, 'with')?.value;
    if (act && !/^true$/i.test(wf.str(withs, 'dry-run')) && !/^true$/i.test(wf.str(withs, 'dry_run'))) c.publishes.push({ step: s, to: act, text: s.uses!.value.split('@')[0]!, at: 0, cmd: null });
    else if (actionOf(s) === 'changesets/action' && wf.str(withs, 'publish')) c.publishes.push({ step: s, to: 'npm', text: 'changesets/action', at: 0, cmd: null });
    c.cmds(s).forEach((cmd, at) => { const p = publishes(cmd); if (p) c.publishes.push({ step: s, ...p, at, cmd }); });
  }
  return c;
}
// The names in runs-on:, in one text.
export function runsOn(wf: Workflow, j: Job): string {
  const on = wf.get(j.map, 'runs-on')?.value;
  return [wf.textOf(on)?.value ?? '', ...wf.items(on).map((x) => wf.textOf(x)?.value ?? '')].join(' ');
}
// The values under with: and env: of a step.
function values(wf: Workflow, s: Step): string[] {
  return [...wf.entries(wf.get(s.map, 'with')?.value), ...wf.entries(wf.get(s.map, 'env')?.value)].map((e) => wf.textOf(e.value)?.value ?? '');
}
function stepName(s: Step): string { return s.name ? '"' + short(s.name) + '"' : 'step ' + (s.n + 1); }
export function short(s: string): string { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 60 ? t.slice(0, 57) + '...' : t; }
// The place of a piece of a script in the file, or the whole script when it cannot be told.
export function placeOf(wf: Workflow, t: Text, piece: string): { from: number; to: number } {
  const at = piece ? wf.text.indexOf(piece, t.from) : -1;
  return at >= 0 && at < t.to ? { from: at, to: at + piece.length } : { from: t.from, to: t.to };
}
// The same for a piece at or behind a place in the script.
export function placeFrom(wf: Workflow, t: Text, at: number, piece: string): { from: number; to: number } {
  if (t.node.type !== 'BLOCK_LITERAL') return placeOf(wf, t, piece);
  let from = wf.lineEnd(t.from) + 1;
  for (let i = t.value.indexOf('\n'); i >= 0 && i < at; i = t.value.indexOf('\n', i + 1)) from = wf.lineEnd(from) + 1;
  const got = wf.text.indexOf(piece, from);
  return got >= 0 && got < t.to ? { from: got, to: got + piece.length } : placeOf(wf, t, piece);
}
export function usesPlace(s: Step): { from: number; to: number } { return s.uses ?? s.run ?? s; }

// The events with a list of branches, tags or paths.
const FILTERED = new Set(['push', 'pull_request', 'pull_request_target', 'workflow_run']);

// ---------- names GitHub does not know ----------
function names(c: Ctx): void {
  const { wf, add } = c;
  const bad = (e: { from: number; to: number }, title: string, why: string, how?: string, fix: Fix | null = null): void => add({ rule: 'broken', severity: 'high', from: e.from, to: e.to, title, why, how, fix });
  // Keys of one map: known, and each only once.
  const keys = (map: Node | null | undefined, known: ReadonlySet<string> | null, where: string): void => {
    const list = wf.entries(map), had = new Set<string>();
    for (const e of list) {
      if (had.has(e.key)) bad(e, short(e.key) + ' is there twice', 'GitHub does not take a file with the same name two times in one place.', 'Put both into one, or remove one.');
      had.add(e.key);
      if (!known || known.has(e.key)) continue;
      const to = meant(e.key, known), free = to && !wf.get(map, to);
      bad(e, 'GitHub does not know "' + short(e.key) + '" ' + where, 'GitHub refuses a workflow file with a name it does not know here. Nothing in the file runs.',
        free ? 'It probably should be ' + to + '.' : 'Check the spelling and the spaces in front of it: it may belong to another part.', free ? renameFix(e, to) : null);
    }
  };
  keys(wf.root, TOP_KEYS, 'at the top of the file');
  const jobs = wf.get(wf.root, 'jobs');
  const start = { from: 0, to: wf.lineEnd(0) };
  if (!wf.get(wf.root, 'on')) bad(start, 'The file does not say when to run', 'A workflow needs on: with at least one event, such as push.');
  if (!jobs) bad(start, 'The file has no jobs', 'A workflow needs jobs: with at least one job.');
  else if (!wf.jobs.length) bad(jobs, 'jobs: is empty', 'A workflow needs at least one job.');
  for (const e of wf.events) {
    if (!EVENTS.has(e.key)) { const to = meant(e.key, EVENTS); bad(e, 'GitHub has no event named "' + short(e.key) + '"', 'GitHub refuses a workflow file with an event it does not know.', to ? 'It probably should be ' + to + '.' : undefined, to ? renameFix(e, to) : null); }
    if (e.key === 'push') keys(e.value, PUSH_KEYS, 'under push');
    if (!FILTERED.has(e.key)) continue;
    for (const k of ['branches', 'tags', 'paths']) {
      const list = wf.get(e.value, k), ignore = wf.get(e.value, k + '-ignore');
      if (list && ignore) bad(ignore, k + ' and ' + k + '-ignore are both there', 'GitHub does not take both for the same event.', 'Keep only ' + k + ', and put ! in front of each pattern to leave out.');
      const all = wf.items(list?.value).map((x) => wf.textOf(x)?.value ?? '');
      // With a pattern for the other of the two, tags: ['!**'] is a way to say "no tags".
      const other = k === 'branches' ? 'tags' : k === 'tags' ? 'branches' : '', rest = other ? wf.get(e.value, other)?.value : null;
      const kept = !!rest && (wf.textOf(rest) ? [rest] : wf.items(rest)).some((x) => { const t = wf.textOf(x)?.value; return !!t && !t.startsWith('!'); });
      if (list && !kept && all.length && all.every((x) => x.startsWith('!'))) bad(list, k + ' only leaves things out', 'GitHub asks for at least one pattern without ! in this list.', "Add '**' as the first line, or use " + k + '-ignore without the !.');
    }
  }
  keys(wf.get(wf.root, 'on')?.value, null, '');
  keys(jobs?.value, null, '');
  const scopes = (map: Node | null | undefined): void => { const p = wf.get(map, 'permissions'); if (p) keys(p.value, SCOPES, 'under permissions'); };
  scopes(wf.root);
  for (const j of wf.jobs) {
    keys(j.map, j.uses ? CALL_KEYS : JOB_KEYS, j.uses ? 'in a job that runs another workflow' : 'in a job');
    scopes(j.map);
    const at = { from: j.from, to: j.from + j.id.length };
    if (!/^[A-Za-z_][\w-]*$/.test(j.id)) bad(at, 'The job name "' + short(j.id) + '" does not work', 'The name of a job starts with a letter or _, and has only letters, digits, - and _.');
    if (!j.uses && !wf.get(j.map, 'runs-on')) bad(at, 'Job ' + short(j.id) + ' has no runs-on', 'GitHub does not know which machine to use for this job.', 'Add a line such as runs-on: ubuntu-latest.');
    if (!j.uses && !j.steps.length && !wf.get(j.map, 'steps')) bad(at, 'Job ' + short(j.id) + ' has no steps', 'A job needs steps: with at least one step.');
    for (const n of j.needs) if (!wf.jobById.has(n.value)) bad(n, 'There is no job named "' + short(n.value) + '"', 'Job ' + short(j.id) + ' waits for a job that is not in this file, so GitHub refuses the file.');
    for (const s of j.steps) {
      keys(s.map, STEP_KEYS, 'in a step');
      keys(wf.get(s.map, 'env')?.value, null, '');
      keys(wf.get(s.map, 'with')?.value, null, '');
      if (s.uses && s.run) bad(s, 'A step has both uses and run', 'A step can do only one of the two.', 'Make two steps of it.');
      else if (!s.uses && !s.run && !['wait', 'wait-all', 'cancel', 'parallel'].some((k) => wf.get(s.map, k))) bad(s, 'A step does nothing', 'A step needs uses: or run:.');
    }
  }
}

// ---------- actions not pinned ----------
function pins(c: Ctx): void {
  const { wf, add, notes } = c;
  let open = false;
  const look = (uses: Text): void => {
    const u = readUses(uses.value);
    if (u.kind === 'docker' && !u.pinned) {
      add({ rule: 'pin', severity: 'medium', from: uses.from, to: uses.to, title: short(uses.value.trim()) + ' is not pinned', why: 'The owner of this image can put other code behind the same name. It would run in your next run.', how: 'Add @sha256: and the digest of the image. This page cannot look it up.', fix: null });
    }
    if (u.kind !== 'repo' || isPinned(u.ref)) return;
    open = true;
    const own = /^(?:actions|github)$/i.test(u.owner), name = u.owner + '/' + u.repo + u.path, fix = pinFix(wf, uses, u.owner, u.repo, u.ref);
    add({
      rule: 'pin', severity: own ? 'medium' : 'high', from: uses.from, to: uses.to,
      title: name + '@' + u.ref + ' is not pinned to a commit',
      why: own ? 'GitHub makes this action, so the risk is small. Still, ' + u.ref + ' can point to other code tomorrow.'
        : 'Whoever controls ' + u.owner + '/' + u.repo + ' can move ' + u.ref + ' to other code. That code would run with your secrets.',
      how: 'Fix looks up the commit that ' + u.ref + ' points to now' + (fix?.pin?.comment === 'lost' ? '. There is no room for a comment with ' + u.ref + ' here, so note it yourself.' : ', and keeps ' + u.ref + ' as a comment.'),
      fix,
    });
  };
  for (const j of wf.jobs) {
    if (j.uses) look(j.uses);
    for (const s of j.steps) if (s.uses) look(s.uses);
  }
  if (open) notes.push('GitHub also has a lock file for actions, .github/workflows/actions.lock. If your repo has one, the actions in it are already fixed to one commit. This page cannot see that file.');
}

// ---------- permissions ----------
type Scopes = Map<string, string>;
const ACTION_NEEDS: ReadonlyMap<string, readonly [string, string][]> = (() => {
  const write: [string, string][] = [['contents', 'write']], pr: [string, string][] = [['contents', 'write'], ['pull-requests', 'write']];
  const rel: [string, string][] = [...pr, ['issues', 'write']], proof: [string, string][] = [['id-token', 'write'], ['attestations', 'write']];
  return new Map<string, readonly [string, string][]>([
    ['softprops/action-gh-release', write], ['ncipollo/release-action', write], ['actions/create-release', write], ['actions/upload-release-asset', write],
    ['svenstaro/upload-release-action', write], ['goreleaser/goreleaser-action', write], ['stefanzweifel/git-auto-commit-action', write],
    ['ad-m/github-push-action', write], ['endbug/add-and-commit', write], ['peaceiris/actions-gh-pages', write], ['jamesives/github-pages-deploy-action', write],
    ['peter-evans/create-pull-request', pr], ['changesets/action', pr], ['googleapis/release-please-action', rel], ['google-github-actions/release-please-action', rel],
    ['cycjimmy/semantic-release-action', rel], ['release-drafter/release-drafter', pr],
    ['github/codeql-action', [['security-events', 'write'], ['actions', 'read']]], ['actions/deploy-pages', [['pages', 'write'], ['id-token', 'write']]],
    ['actions/configure-pages', [['pages', 'read']]],
    ['actions/attest', proof], ['actions/attest-build-provenance', proof], ['actions/attest-sbom', proof],
    ['actions/labeler', [['pull-requests', 'write']]], ['actions/stale', [['issues', 'write'], ['pull-requests', 'write']]],
    ['actions/dependency-review-action', [['pull-requests', 'read']]], ['pypa/gh-action-pypi-publish', [['id-token', 'write']]],
    ['rust-lang/crates-io-auth-action', [['id-token', 'write']]], ['rubygems/release-gem', [['id-token', 'write'], ['contents', 'write']]], ['nuget/login', [['id-token', 'write']]],
  ]);
})();
const TOKEN_TEXT = /\bsecrets\s*\.\s*GITHUB_TOKEN\b|\bgithub\s*\.\s*token\b/i;

// What the steps of a job visibly do with the token. unsure: steps that use it in a way this page cannot read.
function visibleNeeds(c: Ctx, j: Job): { scopes: Scopes; unsure: Step[] } {
  const { wf } = c, scopes: Scopes = new Map([['contents', 'read']]), unsure: Step[] = [];
  const publishing = new Set(c.publishes.map((p) => p.step));
  const need = (k: string, v: string): void => { if (scopes.get(k) !== 'write') scopes.set(k, v); };
  for (const s of j.steps) {
    const act = actionOf(s), withs = wf.get(s.map, 'with')?.value, all = [...values(wf, s), s.run?.value ?? ''].join('\n');
    const known = ACTION_NEEDS.get(act);
    if (known && !(act === 'pypa/gh-action-pypi-publish' && wf.str(withs, 'password'))) for (const [k, v] of known) need(k, v);
    if (act === 'aws-actions/configure-aws-credentials' && wf.str(withs, 'role-to-assume')) need('id-token', 'write');
    if (act === 'google-github-actions/auth' && wf.str(withs, 'workload_identity_provider')) need('id-token', 'write');
    if (/\bghcr\.io\b/.test(all)) need('packages', 'write');
    let clear = !!known || act.startsWith('actions/setup-') || act === 'actions/checkout';
    for (const { words } of c.cmds(s)) {
      const w = bare(words), tool = w[0], rest = w.slice(1).filter((x) => !x.startsWith('-'));
      if (tool === 'git' && rest.includes('push')) { need('contents', 'write'); clear = true; }
      if (tool === 'semantic-release') { need('contents', 'write'); need('issues', 'write'); need('pull-requests', 'write'); clear = true; }
      if (w.includes('--provenance')) need('id-token', 'write');
      if (tool !== 'gh') continue;
      const [area = '', verb = ''] = rest, reads = /^(?:view|list|download|status|checks|diff|checkout)$/.test(verb);
      const scope = area === 'release' ? 'contents' : area === 'pr' ? 'pull-requests' : area === 'issue' || area === 'label' ? 'issues' : area === 'run' || area === 'workflow' ? 'actions' : '';
      if (!scope) continue;
      need(scope, reads ? 'read' : 'write');
      if (area === 'pr' && verb === 'merge') need('contents', 'write');
      clear = true;
    }
    if (publishing.has(s) && c.ghPackages(j)) need('packages', 'write');
    if ((!clear || c.cmds(s).some((x) => x.words[0] === 'gh' && x.words[1] === 'api')) && (TOKEN_TEXT.test(all) || act === 'actions/github-script')) unsure.push(s);
  }
  return { scopes, unsure };
}
function permissions(c: Ctx): void {
  const { wf, add } = c, top = wf.get(wf.root, 'permissions'), open = wf.jobs.filter((j) => !wf.get(j.map, 'permissions'));
  const all = (e: Entry | undefined): boolean => !!e && wf.textOf(e.value)?.value.trim() === 'write-all';
  const tell = (list: Job[]): { note: string; needs: Map<Job, Scopes> } => {
    const needs = new Map<Job, Scopes>(), said: string[] = [];
    for (const j of list) {
      const { scopes, unsure } = visibleNeeds(c, j);
      if (scopes.size > 1 || scopes.get('contents') === 'write') {
        needs.set(j, scopes);
        said.push('Job ' + short(j.id) + ' gets ' + [...scopes].filter(([k, v]) => k !== 'contents' || v === 'write').map(([k, v]) => k + ': ' + v).join(', ') + ', because its steps use it.');
      }
      if (j.uses) said.push('Job ' + short(j.id) + ' runs another workflow file. This page cannot see what that file needs.');
      else if (unsure.length) said.push('In job ' + short(j.id) + ', ' + stepName(unsure[0]!) + ' uses the token in a way this page cannot read.');
    }
    said.splice(5);
    said.push('If a step then fails with 403 or "Resource not accessible", add what it needs to that job.');
    return { note: said.join(' '), needs };
  };
  // A workflow that only other workflows call gets its permissions from them.
  const called = c.events.size === 1 && c.events.has('workflow_call');
  if ((all(top) || (!top && !called)) && open.length) {
    const { note, needs } = tell(open), edits: (Edit | null)[] = [permissionEdit(wf, wf.root!, 'jobs', new Map([['contents', 'read']]), true)];
    for (const [j, scopes] of needs) edits.push(permissionEdit(wf, j.map, 'steps', scopes, false));
    const ok = edits.every((e) => e !== null);
    const at = top ?? wf.get(wf.root, 'jobs')!;
    add({
      rule: 'permissions', severity: top ? 'high' : 'medium', from: at.from, to: at.to,
      title: top ? 'The run can change everything in your repo' : 'The file does not say what the run may do',
      why: top ? 'write-all gives every step the right to push code, make releases and more. One bad action is enough to use it.'
        : 'Without permissions, the run gets the default of your repo. That can be the right to change code and releases.',
      how: ok ? 'Fix lets the run only read your code.' : 'Add permissions: with contents: read at the top, and more only on the jobs that need it.',
      fix: ok ? { label: 'Read only', safe: false, note, edits: edits as Edit[] } : null,
    });
  }
  for (const j of wf.jobs) {
    const e = wf.get(j.map, 'permissions');
    if (!e || !all(e)) continue;
    const { note, needs } = tell([j]), edit = permissionEdit(wf, j.map, 'steps', needs.get(j) ?? new Map([['contents', 'read']]), false);
    add({
      rule: 'permissions', severity: 'high', from: e.from, to: e.to, title: 'Job ' + short(j.id) + ' can change everything in your repo',
      why: 'write-all gives every step the right to push code, make releases and more. One bad action is enough to use it.',
      how: 'Give the job only what its steps need.', fix: edit && { label: 'Only what it needs', safe: false, note, edits: [edit] },
    });
  }
}

// Rights to write that are written out, but that no step of a job uses.
const RISKY_SCOPES = new Set(['contents', 'packages', 'id-token']);
function unusedScopes(c: Ctx): void {
  const { wf, add } = c, top = wf.get(wf.root, 'permissions'), open = wf.jobs.filter((j) => !wf.get(j.map, 'permissions'));
  const maps: { entry: Entry; jobs: Job[] }[] = wf.jobs.flatMap((j) => { const e = wf.get(j.map, 'permissions'); return e ? [{ entry: e, jobs: [j] }] : []; });
  if (top && open.length) maps.push({ entry: top, jobs: open });
  const uses = new Map<Job, { needs: Scopes; may: ReadonlySet<string> | 'all' }>();
  const usesOf = (j: Job) => { let u = uses.get(j); if (!u) uses.set(j, u = { needs: visibleNeeds(c, j).scopes, may: mayUse(c, j) }); return u; };
  // Publishing without a stored token starts with id-token: write.
  const signsIn = new Set(c.publishes.filter((p) => p.to === 'npm' || p.to === 'PyPI' || p.to === 'NuGet').map((p) => p.step.job)), unknown = new Set<string>(), single = new Set<string>();
  for (const { entry, jobs } of maps) {
    const free: { key: string; value: Text; no: Job[] }[] = [];
    for (const e of wf.entries(entry.value)) {
      const value = wf.textOf(e.value);
      if (value?.value !== 'write' || !SCOPES.has(e.key)) continue;
      const seen = jobs.map((j) => { const u = usesOf(j); return u.needs.get(e.key) === 'write' || (e.key === 'id-token' && signsIn.has(j)) ? 'yes' : u.may === 'all' || u.may.has(e.key) ? 'maybe' : 'no'; }), no = jobs.filter((_, i) => seen[i] === 'no');
      if (no.length) free.push({ key: e.key, value, no });
      // Rights at the top reach every job. Rights written on one job were given to that job.
      else if (!seen.includes('yes')) for (const j of jobs) (jobs.length > 1 ? unknown : single).add(short(j.id));
    }
    if (!free.length) continue;
    const first = free[0]!, names = free.map((f) => f.key + ': write'), said = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1)! : names[0]!, nobody = free.every((f) => f.no.length === jobs.length);
    const who = [...new Set(free.flatMap((f) => f.no))], fixes = free.map((f) => valueFix(f.value, f.key === 'id-token' ? 'none' : 'read', '', ''));
    add({
      rule: 'permissions', severity: free.some((f) => RISKY_SCOPES.has(f.key)) ? 'medium' : 'low', from: first.value.from, to: first.value.to,
      title: nobody ? 'No step seems to use ' + said : 'Job ' + who.slice(0, 3).map((j) => short(j.id)).join(', ') + (who.length > 3 ? ' and more' : '') + (who.length > 1 ? ' get ' : ' gets ') + said + ' without using it',
      why: 'Every package and action that runs in the job gets this right too, so one bad package is enough to use it.' + (free.some((f) => f.key === 'id-token') ? ' With id-token: write it can log in as this workflow where that is trusted, such as at a registry.' : ''),
      how: nobody ? 'Take it away. If a step then fails with 403 or "Resource not accessible", give it back to that job only.' : 'Give it only to the job that uses it, under permissions: of that job. Write contents: read there too, because that list replaces the one at the top.',
      fix: nobody && fixes.every((f) => f !== null) ? { label: 'Take it away', safe: false, note: 'Look at the next run: a script of yours can use it in a way this page cannot see.', edits: fixes.flatMap((f) => f!.edits) } : null,
    });
  }
  const say = (list: string[]): string => 'This page cannot tell if ' + (list.length > 1 ? 'jobs ' : 'job ') + list.slice(0, 5).join(', ') + (list.length > 5 ? ' and ' + (list.length - 5) + ' more' : '') + (list.length > 1 ? ' need all their' : ' needs all its') + ' permissions to write.';
  if (unknown.size) c.unsure.push(say([...unknown]));
  const alone = [...single].filter((x) => !unknown.has(x));
  if (alone.length) c.notes.push(say(alone));
}

// ---------- text from anyone in a script ----------
// Events that a stranger can start and that run with your secrets.
const STRANGERS = new Set(['issues', 'issue_comment', 'pull_request_target', 'workflow_run', 'discussion', 'discussion_comment', 'gollum', 'workflow_call']);

function untrusted(c: Ctx): void {
  const { wf, add } = c, risky = [...c.events].some((e) => STRANGERS.has(e));
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    const js = actionOf(s) === 'actions/github-script', script = js ? wf.textOf(wf.get(wf.get(s.map, 'with')?.value, 'script')?.value) : s.run;
    if (!script || !script.value.includes('${{')) continue;
    const env = c.env(s), all = findExprs(script.value).map((e) => ({ ...e, origin: c.flow.expr(placeIn(s), e.body, TEXT) })), sure = all.some((e) => e.origin === 'yes');
    const list = all.filter((e) => e.origin === (sure ? 'yes' : 'unsure')), bodies = new Set(list.map((e) => e.body)), want = (body: string): boolean => bodies.has(body);
    if (!list.length) continue;
    const first = list[0]!, what = '${{ ' + short(first.body) + ' }}';
    let fix = envFix(wf, s, script, js ? 'js' : c.shell(s), want, env);
    if (!sure) {
      add({
        rule: 'untrusted-text', severity: 'medium', ...placeOf(wf, script, script.value.slice(first.from, first.to)), title: what + ' may put text from other people into a script',
        why: 'It is made from text that other people can write, and this page cannot tell what is left of it. GitHub pastes it into the script before it runs.',
        how: fix ? 'Fix puts the text in env. The script then reads it as text only.' : envAdvice(c, s), fix,
      });
      continue;
    }
    // Out of the script, the text still goes into the file: Fix is only one half.
    const half = js ? undefined : fileWrites(c, s).find((w) => w.name.startsWith('${{')), file = half?.file;
    const goes = half ? short(half.name.slice(3)) : '';
    if (fix && file) fix = { ...fix, safe: false, note: 'This is only the first half. ' + goes + ' still goes into $GITHUB_' + file + ', and the list shows that next.' };
    const merged = !risky && c.events.has('push') && list.some((e) => /\b(?:commits|head_commit)\b/i.test(e.body));
    add({
      rule: 'untrusted-text', severity: risky ? 'high' : 'medium', ...placeOf(wf, script, script.value.slice(first.from, first.to)),
      title: what + ' goes into a script' + (list.length > 1 ? ' (and ' + (list.length - 1) + ' more in this step)' : ''),
      why: 'Other people can write this text. GitHub pastes it into the script before it runs, so the text can become a command.' + (risky ? '' : merged ? ' After a merge, the message and the author name of another person come in here, and this run can have your secrets.' : ' A run for a pull request from a fork gets no secrets, so the harm is smaller there.'),
      how: file ? goes + ' also goes into $GITHUB_' + file + '. ' + (fix ? 'Fix only keeps the text from running as a command. ' : 'Do not paste it into the script. ') + fileAdvice(file) : fix ? 'Fix puts the text in env. The script then reads it as text only.' : envAdvice(c, s) + ' Fix cannot change this script for you.',
      fix,
    });
  }
  runAgain(c, risky);
  scriptInputs(c, risky);
  if ([...c.events].some((e) => STRANGERS.has(e) && e !== 'workflow_call')) unreadText(c);
}

// The same question, also for a value that comes from env.
function throughEnv(env: ReadonlyMap<string, string>, asks: Asks): Asks {
  return (path, json) => {
    if (asks(path, json)) return true;
    if (!path.startsWith('env.')) return false;
    const v = [...env].find(([k]) => k.toLowerCase() === path.slice(4))?.[1];
    return !!v && findExprs(v).some((e) => holds(e.body, asks));
  };
}

// ---------- text from anyone in a file of the run ----------
// The texts from other people that a step writes to $GITHUB_ENV, $GITHUB_OUTPUT or $GITHUB_PATH.
// A name in quotes such as '${{ x' is an expression in the script itself.
function fileWrites(c: Ctx, s: Step): Write[] {
  if (!s.run || !NAMES_FILE.test(s.run.value)) return [];
  const env = c.env(s), other = c.shell(s) === 'other', byName = new Map<string, boolean>();
  // Only a text with more than one line can add a line. For PATH, one line is enough.
  const line = throughEnv(env, manyLines), path = throughEnv(env, fromAnyone);
  const from = (what: string, file: RunFile): boolean => {
    const key = file + ' ' + what;
    let v = byName.get(key);
    if (v === undefined) {
      const asks = file === 'PATH' ? path : line;
      const value = other ? [...env].find(([k]) => k.toLowerCase() === what.toLowerCase())?.[1] : env.get(what);
      v = what.startsWith('${{') ? holds(what.slice(3), asks) : findExprs(value ?? '').some((e) => holds(e.body, asks));
      byName.set(key, v);
    }
    return v;
  };
  return [...writesIn(c.script(s), from), ...(other ? writesInPowerShell(s.run.value, from) : [])];
}
function fileAdvice(file: RunFile): string {
  return file === 'PATH' ? 'Do not write it there. Use a folder that you name yourself.'
    : 'Best: do not write it there. A later step can read the same text through its own env:. ' + (file === 'OUTPUT' ? 'If another job needs it' : 'If you must write it') + ', put it between two lines with a new random word each time, such as one from uuidgen.';
}

function runFiles(c: Ctx): void {
  const { wf, add } = c, risky = [...c.events].some((e) => STRANGERS.has(e));
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    const seen = new Set<RunFile>(), all = fileWrites(c, s).filter((w) => !w.name.startsWith('${{'));
    for (const w of all) {
      if (seen.has(w.file)) continue;
      seen.add(w.file);
      const more = all.filter((x) => x.file === w.file).length - 1;
      add({
        rule: 'run-file', severity: risky && w.file !== 'OUTPUT' ? 'high' : risky || w.file !== 'OUTPUT' ? 'medium' : 'low', ...placeFrom(wf, s.run!, w.at, w.name),
        title: '$' + short(w.name) + ' goes into $GITHUB_' + w.file + (more ? ' (and ' + more + ' more in this step)' : ''),
        why: 'Other people can write this text. ' + (w.file === 'PATH' ? 'It becomes a folder where the next steps look for programs, so they can run a program that somebody else has put there.'
          : (w.how === 'fixed' ? 'It ends at the word ' + short(w.word) + ', which is always the same. A text with that word on a line of its own can go on with lines of its own. ' : 'GitHub reads this file line by line, so a new line in the text can add one more value. ') +
            (w.file === 'ENV' ? 'With some names, such as BASH_ENV, that value runs commands in the next steps.' : 'It can change the other outputs of this step.')) +
          (risky ? '' : ' With this trigger the harm is often smaller, but it depends on what the next steps do.'),
        how: fileAdvice(w.file), fix: null,
      });
    }
  }
}

// ---------- publish before the tests ----------
const ANYWAY = /\b(?:always|failure|cancelled)\s*\(/i;
const TEST_NAME = /(?:^|[\/._-])tests?(?:[._-]|$)/i;

// These end well, whatever comes in. Behind a pipe, their result is the result of the line.
const ALWAYS_FINE = /^(?:tee|cat|ts|sed|tail|head|less|more)$/;
// The program behind a | that hides how the test ended, or ''. Only shell: bash looks at each part of the line.
function hiddenByPipe(c: Ctx, s: Step, i: number): string {
  const cmds = c.cmds(s), text = s.run!.value;
  if (cmds[i]!.into < 0 || /^bash$|pipefail/.test(c.shellText(s)) || /pipefail|PIPESTATUS/.test(text)) return '';
  const chain: Cmd[] = [];
  for (let k = cmds[i]!.into; cmds[k] && chain.length < 20; k = cmds[k]!.into) chain.push(cmds[k]!);
  if (!chain.length || !chain.every((x) => ALWAYS_FINE.test(x.words[0]!))) return '';
  // The saved output can be read later, and stop the job then.
  const files = chain.flatMap((x) => (x.words[0] === 'tee' ? x.words.slice(1).filter((w) => !w.startsWith('-')) : [])).map((f) => f.split('/').at(-1)!);
  const rest = [...cmds.slice(cmds.indexOf(chain.at(-1)!) + 1).flatMap((x) => x.words), ...s.job.steps.filter((x) => x.n > s.n).flatMap((x) => [x.run?.value ?? '', ...values(c.wf, x)])].join('\n');
  return files.some((f) => f && rest.includes(f)) ? '' : '| ' + chain.at(-1)!.words[0]!;
}

// Why a test command that fails does not stop its script, or ''.
function quiet(c: Ctx, s: Step, i: number): string {
  if (!s.run || c.shell(s) !== 'bash') return '';
  const piped = hiddenByPipe(c, s, i);
  if (piped) return piped;
  const cmds = c.cmds(s), next = cmds[i + 1], text = s.run.value;
  // Something behind it can still stop the step.
  if (!next || cmds.slice(i + 1).some((x) => (x.words[0] === 'exit' && x.words[1] !== '0') || /^(?:false|return|kill)$/.test(x.words[0]!))) return '';
  const between = text.slice(cmds[i]!.at, next.at);
  if (/\|\|\s*[{(]?\s*$/.test(between)) return /^(?:true|:|echo|printf|exit)$/.test(next.words[0]!) ? '|| ' + next.words.slice(0, 2).join(' ').slice(0, 30) : '';
  const set = cmds.slice(0, i).findLast((x) => x.words[0] === 'set' && /^[-+][a-z]*e/.test(x.words[1] ?? ''));
  return set?.words[1]!.startsWith('+') && !/\$\?|PIPESTATUS/.test(text.slice(next.at - 1)) && !/&&\s*$/.test(between) ? 'set +e' : '';
}

function whyQuiet(by: string): { why: string; how: string } {
  return by.startsWith('| ') ? { why: 'GitHub looks only at the last program of this line, ' + by.slice(2) + ', and not at the tests. So the step passes when they fail.', how: 'Write shell: bash in this step. Then a failed test stops it.' }
    : { why: 'The script goes on after this test command fails (' + by + '), so the step always passes.', how: 'Let the step fail when the tests fail.' };
}

function publishOrder(c: Ctx): void {
  const { wf, add, notes } = c;
  if (!c.publishes.length) return;
  // Where the tests are: the first test of each job.
  // soft: a first test that may fail without stopping its job, or the run. go: the setting that says so.
  interface Place { n: number; at: number }
  interface Soft extends Place { from: number; to: number; go: Text | null; why: string; how?: string; sure: boolean }
  const tests = new Map<Job, Place>(), soft = new Map<Job, Soft>();
  for (const j of wf.jobs) {
    if (j.uses && TEST_NAME.test(j.uses.value)) { tests.set(j, { n: 0, at: 0 }); continue; }
    const whole = wf.textOf(wf.get(j.map, 'continue-on-error')?.value);
    for (const s of j.steps) {
      const cmds = c.cmds(s), all = cmds.flatMap((x, i) => (isTest(x) ? [i] : [])), local = s.uses && readUses(s.uses.value).kind === 'local' && TEST_NAME.test(s.uses.value);
      if (!all.length && !local) continue;
      const go = wf.textOf(wf.get(s.map, 'continue-on-error')?.value), loud = all.find((i) => !quiet(c, s, i)), hard = local ? 0 : loud;
      if (hard !== undefined && go?.value !== 'true' && whole?.value !== 'true') { tests.set(j, { n: s.n, at: hard }); break; }
      if (soft.has(j)) continue;
      const at = all[0] ?? 0, spot = { n: s.n, at };
      if (go?.value === 'true') soft.set(j, { ...spot, go, from: go.from, to: go.to, why: 'With continue-on-error: true, GitHub goes on after this test step fails.', sure: true });
      else if (hard === undefined && s.run) soft.set(j, { ...spot, go: null, ...placeFrom(wf, s.run, cmds[at]!.at, cmds[at]!.words[0]!), ...whyQuiet(quiet(c, s, at)), sure: true });
      else if (whole) soft.set(j, { ...spot, go: whole, from: whole.from, to: whole.to, why: 'With continue-on-error: true on the job, the run does not fail when this job fails. This page cannot tell if GitHub then still holds the publishing back.', sure: false });
    }
  }
  if (!tests.size && !soft.size) { notes.push('This file publishes, but no test command was found in it. This page cannot tell if your tests run somewhere else first.'); return; }
  const next = new Map<Job, Job[]>();
  for (const j of wf.jobs) for (const n of j.needs) { const up = wf.jobById.get(n.value); if (up) next.set(up, [...(next.get(up) ?? []), j]); }
  const reach = (from: Iterable<Job>, not: ReadonlySet<Job> = new Set()): Set<Job> => {
    const got = new Set<Job>(), todo = [...from];
    while (todo.length) for (const d of next.get(todo.pop()!) ?? []) if (!got.has(d) && !not.has(d)) { got.add(d); todo.push(d); }
    return got;
  };
  // An if: that also says yes after a failure, and does not look at how the tests ended.
  const anyway = (map: Node | null | undefined, looks: RegExp): boolean => {
    const v = wf.str(map, 'if');
    if (looks.test(v) || /\bsuccess\s{0,9}\(/i.test(v)) return false;
    return /\balways\s{0,9}\(|(?<!!\s{0,9})\bfailure\s{0,9}\(/i.test(v) || (/!\s{0,9}cancelled\s{0,9}\(/i.test(v) && !/\bfailure\s{0,9}\(/i.test(v));
  };
  const loose = new Set(wf.jobs.filter((j) => anyway(j.map, /\bresult\b/i)));
  const linked = reach(tests.keys()), waits = reach(tests.keys(), loose), done = new Set<Job>();
  // Something asks how a step ended, so a test that may fail can still stop the publishing.
  const asks = wf.jobs.some((j) => [j.map, ...j.steps.map((s) => s.map)].some((m) => /\boutcome\b/i.test(wf.str(m, 'if')))) || wf.jobs.some((j) => j.steps.some((s) => /\boutcome\b/i.test(s.run?.value ?? '')));
  const softly = new Map([...soft.keys()].map((t) => [t, reach([t])]));
  const goesAnyway = (text: string, place: { from: number; to: number }, always: boolean, step: Step, j: Job): void => {
    const e = [step.map, j.map, ...wf.jobs.filter((x) => loose.has(x)).map((x) => x.map)].map((m) => wf.get(m, 'if')).find((x) => x && ANYWAY.test(wf.textOf(x.value)?.value ?? ''));
    add({
      rule: 'publish-order', severity: 'high', ...(e ?? place), title: text + ' also runs when the tests fail',
      why: 'With always(), failure() or !cancelled() in an if:, GitHub goes on after a failed test.',
      how: always ? 'Remove it from the if: of this step.' : "Remove it from that if:. To allow a skipped test job, write !failure() && !cancelled().",
      fix: null,
    });
  };
  for (const p of c.publishes) {
    const j = p.step.job, own = tests.get(j);
    if (waits.has(j) || done.has(j)) continue;
    const place = p.cmd && p.step.run ? placeOf(wf, p.step.run, p.cmd.words.slice(0, 2).join(' ')) : usesPlace(p.step);
    const after = !!own && (own.n < p.step.n || (own.n === p.step.n && own.at <= p.at)), always = after && own.n < p.step.n && anyway(p.step.map, /\b(?:outcome|conclusion)\b/i);
    if (after && !always) continue;
    const mine = soft.get(j), before = mine && (mine.n < p.step.n || (mine.n === p.step.n && mine.at <= p.at)) ? mine : [...soft].find(([t]) => softly.get(t)!.has(j))?.[1];
    if (before && asks && !always && !own && !linked.has(j)) continue;
    if (before && !own && !linked.has(j)) {
      done.add(j);
      add({
        rule: 'publish-order', severity: before.sure ? 'high' : 'medium', from: before.from, to: before.to, title: p.text + (before.sure ? ' also runs when the tests fail' : ' may also run when the tests fail'),
        why: before.why,
        how: before.go ? 'Remove it' + (before.sure ? ' from the test step' : ' from the test job') + ', or set it to false.' : before.how,
        fix: before.go && valueFix(before.go, 'false', 'Stop when the tests fail', 'A test that fails now stops the job. Fix tests that fail sometimes first.'),
      });
      // An if: on the way can let it through too.
      if (before !== mine && ![...soft.keys()].some((t) => reach([t], loose).has(j))) goesAnyway(p.text, place, false, p.step, j);
      continue;
    }
    if (!tests.size) continue;
    done.add(j);
    if (always || (!own && linked.has(j))) { goesAnyway(p.text, place, always, p.step, j); continue; }
    // A test job that waits for this one looks at what is already out, so it is not a test before it.
    const below = reach([j]);
    if (!own && [...tests.keys()].every((t) => t === j || below.has(t))) {
      c.unsure.push('The tests in this file run only after ' + p.text + '. This page cannot tell if other tests run before it.');
      continue;
    }
    const others = [...tests.keys()].filter((t) => t !== j && !below.has(t));
    let fix: Fix | null = null;
    if (!own && others.length && done.size <= 50) {
      const can = others.filter((t) => !wf.get(t.map, 'if')).slice(0, 5);
      if (can.length === Math.min(others.length, 5)) fix = needsFix(wf, j.map, can.map((t) => t.id), !/\b(?:always|failure|cancelled)\s*\(/.test(wf.str(j.map, 'if')));
    }
    add({
      rule: 'publish-order', severity: 'high', ...place, title: p.text + ' does not wait for the tests',
      why: own ? 'In this job the tests come after it. When they fail, the package is already out.'
        : 'The tests run in job ' + others.slice(0, 3).map((t) => short(t.id)).join(', ') + ', and this job does not wait for them. When they fail, the package can already be out.',
      how: fix ? 'Fix makes job ' + short(j.id) + ' wait for them.' : own ? 'Move the test step above this one.' : 'Add needs: with the test job to job ' + short(j.id) + '. If the test job is skipped for some events, this job is skipped too, so check its if: first.',
      fix,
    });
  }
}

// ---------- tokens that trusted publishing replaces ----------
const TOKEN_ENV: Readonly<Partial<Record<Registry, readonly string[]>>> = {
  npm: ['NODE_AUTH_TOKEN', 'NPM_TOKEN', 'NPM_AUTH_TOKEN', 'YARN_NPM_AUTH_TOKEN'], PyPI: ['TWINE_PASSWORD', 'UV_PUBLISH_TOKEN', 'UV_PUBLISH_PASSWORD', 'FLIT_PASSWORD', 'HATCH_INDEX_AUTH', 'MATURIN_PYPI_TOKEN', 'POETRY_PYPI_TOKEN_PYPI', 'PDM_PUBLISH_PASSWORD'],
  'crates.io': ['CARGO_REGISTRY_TOKEN'], RubyGems: ['GEM_HOST_API_KEY'], NuGet: ['NUGET_API_KEY'],
};
const TOKEN_INPUT: Readonly<Partial<Record<Registry, readonly string[]>>> = { npm: ['token'], PyPI: ['password'], 'crates.io': ['registry-token'] };
const GUIDE: Readonly<Partial<Record<Registry, string>>> = { npm: 'guides/npm.html', PyPI: 'guides/pypi.html', 'crates.io': 'guides/crates.html' };
const HOME: Readonly<Partial<Record<Registry, RegExp>>> = { npm: /^https?:\/\/registry\.npmjs\.org\/?$/, PyPI: /^https?:\/\/(?:upload|test)\.pypi\.org\/legacy\/?$/ };

function longLivedTokens(c: Ctx): void {
  const { wf, add } = c, done = new Set<string>();
  const stored = (v: string): boolean => /\bsecrets\s*[.[]/.test(v) && !TOKEN_TEXT.test(v);
  for (const p of c.publishes) {
    const s = p.step, withs = wf.get(s.map, 'with')?.value;
    if (!(p.to in TOKEN_ENV) || c.ghPackages(s.job)) continue;
    // Another address than the public registry: this page does not know what it takes.
    const urls = [...c.registries(s.job), wf.str(withs, 'registry'), wf.str(withs, 'repository-url'), wf.str(withs, 'repository_url'), c.env(s).get('TWINE_REPOSITORY_URL') ?? '', c.env(s).get('NPM_CONFIG_REGISTRY') ?? ''].filter(Boolean);
    if (urls.some((u) => !HOME[p.to]?.test(u)) || p.cmd?.words.some((w) => /^--(?:registry|repository-url|index-url|publish-url|index|repository|host)(?:=|$)/.test(w))) continue;
    if (p.to === 'NuGet' && !p.cmd?.words.some((w) => /nuget\.org/.test(w))) continue;
    const perms = wf.get(s.job.map, 'permissions') ?? wf.get(wf.root, 'permissions'), identity = /^write$/.test(wf.str(perms?.value, 'id-token'));
    // With both, npm tries trusted publishing first. The file does not show which one is used.
    const both = identity && (p.to === 'npm' || p.to === 'NuGet');
    let place: Text | null = null, wide = '';
    for (const k of p.cmd ? [] : TOKEN_INPUT[p.to] ?? []) { const t = wf.textOf(wf.get(withs, k)?.value); if (t && stored(t.value)) place = t; }
    // At the top of the file or of the job, more steps than this one get it.
    for (const map of place ? [] : [wf.root, s.job.map, s.map]) {
      for (const k of TOKEN_ENV[p.to]!) {
        const t = wf.textOf(wf.get(wf.get(map, 'env')?.value, k)?.value);
        if (!place && t && stored(t.value)) { place = t; wide = map === wf.root ? 'every step of the file' : map === s.job.map && s.job.steps.length > 1 ? 'every step of job ' + short(s.job.id) : ''; }
      }
    }
    if (both && !wide) continue;
    const inline = !place && s.run && p.cmd ? p.cmd.words.find((w) => stored(w)) : undefined;
    if (!place && !inline) continue;
    const at = place ?? placeOf(wf, s.run!, inline!), key = p.to + at.from;
    if (done.has(key)) continue;
    done.add(key);
    add({
      rule: 'long-lived-token', severity: 'medium', from: at.from, to: at.to, title: wide ? 'The ' + p.to + ' token goes to ' + wide : 'A stored token publishes to ' + p.to,
      why: (wide ? 'Only the step that publishes needs it. The other steps, and the packages they run, can read it too. ' : '') + 'Whoever gets this secret can publish as you until you remove it. ' + p.to + ' also takes trusted publishing, which needs no stored token.',
      how: (wide ? 'Move it to env: of the step that publishes. Better: ' : '') + (wide ? 'set up a trusted publisher' : 'Set up a trusted publisher') + ' on ' + p.to + (identity ? '' : ', give this job id-token: write') + ', then remove the secret.' + (p.to === 'npm' || p.to === 'crates.io' ? ' The first release of a new package still needs a token.' : '') +
        (p.to === 'npm' && /self-hosted/i.test(runsOn(wf, s.job)) ? ' npm takes it only from GitHub\u2019s own runners, and this job runs on yours.' : '') +
        (p.to === 'PyPI' && c.events.has('workflow_call') ? ' PyPI does not take it from a workflow that another workflow calls, so publish in the main file.' : ''),
      guide: GUIDE[p.to], fix: null,
    });
  }
}

// ---------- secrets in a command ----------
const isSecret: Asks = (path) => /^secrets\./.test(path) || path === 'secrets' || path === 'github.token';
const PASS_FLAG = /^(?:-p|--password|--passphrase|--token|--api-key|-k|--otp|--auth-token)$/;

// The secrets that a step can see by a name, and which ${{ }} give one.
function hiddenOf(c: Ctx, s: Step, before: ReadonlyMap<string, Level>): Hidden {
  const env = c.env(s), asks: Asks = (path) => isSecret(path, false) || (path.startsWith('env.') && [...env].some(([k, v]) => k.toLowerCase() === path.slice(4) && findExprs(v).some((e) => holds(e.body, isSecret))));
  // A value out of a secret that holds JSON is not the text that GitHub knows.
  const expr = (body: string): Level => (!holds(body, asks) ? 0 : /\bfromjson\s*\(\s*secrets\b/i.test(body) ? 2 : 1), names = new Map(before);
  for (const [k, v] of env) names.set(k, Math.max(0, ...findExprs(v).map((e) => expr(e.body))) as Level);
  return { expr, env: new Map([...names].filter(([, v]) => v)) };
}
function printed(c: Ctx, s: Step, script: Text, js: boolean, hidden: Hidden): Output {
  const sh = c.shellText(s);
  if (js || /^(?:python|node|deno|bun)/.test(sh)) return readCode(script.value, hidden, /^python/.test(sh) && !js);
  const other = c.shell(s) === 'other', out = readOutput(c.script(s), hidden, { traced: /^(?:ba)?sh\b.*\s-[a-z]*x/.test(sh), loose: other });
  if (!other) return out;
  // One line is one leak, whichever of the two found it.
  const line = (l: Leak): number => script.value.lastIndexOf('\n', l.at), byLine = new Map<number, Leak>();
  for (const l of [...readPowerShell(script.value, hidden).leaks, ...out.leaks]) { const had = byLine.get(line(l)); if (!had || l.level > had.level) byLine.set(line(l), l); }
  return { ...out, leaks: [...byLine.values()] };
}

function secrets(c: Ctx): void {
  const { wf, add } = c, later = new Map<Job, Map<string, Level>>();
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    const js = actionOf(s) === 'actions/github-script', script = js ? wf.textOf(wf.get(wf.get(s.map, 'with')?.value, 'script')?.value) : s.run;
    if (!script) continue;
    const want = (body: string): boolean => holds(body, isSecret), list = script.value.includes('${{') ? findExprs(script.value).filter((e) => want(e.body)) : [];
    const env = c.env(s), isHidden = (name: string): boolean => findExprs(env.get(name) ?? '').some((e) => holds(e.body, isSecret));
    const all = list.find((e) => /^(?:tojson\s*\()?\s*secrets\s*\)?$/i.test(e.body));
    const at = (e: { from: number; to: number }) => placeOf(wf, script, script.value.slice(e.from, e.to));
    if (all) {
      add({ rule: 'secret-in-command', severity: 'high', ...at(all), title: 'All your secrets go into a script', why: 'This puts every secret of the repo in one command. One mistake shows all of them.', how: 'Pass only the one secret this step needs, through env:.', fix: null });
      continue;
    }
    const cmds = js ? [] : c.cmds(s), known = later.get(s.job) ?? new Map<string, Level>(), hidden = hiddenOf(c, s, known);
    if (hidden.env.size || list.length || script.value.includes('${{')) {
      const out = printed(c, s, script, js, hidden);
      later.set(s.job, new Map([...known, ...out.later]));
      tellPrinted(c, s, script, hidden, out);
    }
    if (js) continue;
    const fix = list.length ? envFix(wf, s, script, c.shell(s), want, env) : null;
    if (list.length) {
      const only = list.every((e) => /^(?:github\.token|secrets\.GITHUB_TOKEN)$/i.test(e.body));
      add({
        rule: 'secret-in-command', severity: only ? 'low' : 'medium', ...at(list[0]!), title: '${{ ' + short(list[0]!.body) + ' }} is written into a command',
        why: 'The secret becomes part of the script. Other programs on the same machine can often see it there, and special characters in it can break the command.',
        how: fix ? 'Fix passes it through env.' : envAdvice(c, s), fix,
      });
      continue;
    }
    // On the command line of a program, where other programs can read it.
    const flag = cmds.find((x) => x.live.some((w, i) => i > 0 && secretIn(w, isHidden) && ((PASS_FLAG.test(x.words[i - 1]!) && i > 1) || (/^--?[a-z-]+=/.test(w) && PASS_FLAG.test(w.split('=')[0]!)) || savesSetting(x.words, i))));
    if (flag) {
      add({
        rule: 'secret-option', severity: 'low', ...placeOf(wf, script, flag.words.slice(0, 2).join(' ')), title: 'A secret is on the command line of ' + short(flag.words[0]!),
        why: 'Other programs on the same machine can read the command line while this one runs.',
        how: /^(?:npm|pnpm|yarn)$/.test(flag.words[0]!) && savesSetting(flag.words, flag.words.length) ? 'Let actions/setup-node write the .npmrc file, and give the secret to the step that needs it as NODE_AUTH_TOKEN in env:.'
          : 'Many programs read the secret from an environment variable or from their input, for example --password-stdin of docker login.', fix: null,
      });
    }
  }
}
// npm config set <name> <value>, cargo login <value> and the like. at: the place of the value.
function savesSetting(words: string[], at: number): boolean {
  const tool = words[0] ?? '';
  if (!/^(?:npm|pnpm|yarn|pip3?|poetry|uv|cargo|gem|dotnet|nuget|git)$/.test(tool)) return false;
  const verbs = words.slice(1, Math.min(at, 8)).filter((w) => !w.startsWith('-'));
  return verbs[0] === 'config' || (verbs[0] === 'set' && /pm$/.test(tool)) || (tool === 'cargo' && verbs[0] === 'login');
}
// One entry for each step, about its worst place.
function tellPrinted(c: Ctx, s: Step, script: Text, hidden: Hidden, out: Output): void {
  const { wf, add } = c, list = [...out.leaks].sort((a, b) => b.level - a.level || a.at - b.at), first = list[0];
  for (const u of out.unsure.slice(0, 1)) c.unsure.push('Line ' + wf.lineAt(placeFrom(wf, script, u.at, u.piece).from) + ' prints some variables. This page cannot tell if a secret is one of them.');
  if (!first) return;
  // The token of the run stops working when the job ends.
  const own = [...hidden.env.keys()].every((k) => TOKEN_TEXT.test(c.env(s).get(k) ?? '')), brief = own && (hidden.env.size > 0 || TOKEN_TEXT.test(first.piece)) && !/\bsecrets\.(?!GITHUB_TOKEN\b)/i.test(script.value);
  const what = first.how === 'text' ? '' : short(first.how === 'trace' ? 'set -x' : first.piece), to = first.place === 'summary' ? 'in the summary of the run' : 'to the log';
  const title = first.how === 'trace' ? 'With set -x, a secret is printed ' + to : first.how === 'all' ? what + ' prints a secret ' + to : first.level === 2 ? 'A changed secret is printed ' + to : 'A secret is printed ' + to;
  add({
    rule: 'secret-in-command', severity: first.level === 2 ? (brief ? 'medium' : 'high') : brief ? 'low' : 'medium', ...placeFrom(wf, script, first.at, first.piece),
    title: title + (list.length > 1 ? ' (and ' + (list.length - 1) + ' more in this step)' : ''),
    why: (first.how === 'trace' ? 'set -x prints each command with its values filled in. ' : first.how === 'all' ? 'It prints every variable of this step, and ' + short([...hidden.env.keys()].slice(0, 3).join(', ')) + (hidden.env.size > 1 ? ' hold secrets. ' : ' holds a secret. ') : '') +
      (first.level === 2 ? 'GitHub hides the exact text of a secret, but it can miss a changed form, such as one cut in two or encoded. Then everyone who can read the log can read the secret.' : 'GitHub hides the exact text of a secret, but not every changed form of it, such as one cut in two.'),
    how: first.how === 'trace' ? 'Remove set -x, or put set +x before the first command that uses the secret.' : 'Remove this. To see if a secret is set, print only yes or no.', fix: null,
  });
}
function secretIn(word: string, isHidden: (name: string) => boolean): boolean {
  if (findExprs(word).some((e) => holds(e.body, isSecret))) return true;
  for (const m of word.matchAll(/\$(?:env:)?(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g)) if (isHidden((m[1] ?? m[2])!)) return true;
  return false;
}

// ---------- the token checkout leaves behind ----------
const RUNS_CODE = /^(?:npm|npx|yarn|pnpm|bun|bunx|node|deno|pip3?|python[\d.]*|uv|uvx|pipx|poetry|pdm|hatch|tox|nox|pytest|cargo|go|mvnw?|gradlew?|make|bundle|gem|rake|composer|php|dotnet)$/;
export const USES_GIT: ReadonlySet<string> = new Set(['ad-m/github-push-action', 'stefanzweifel/git-auto-commit-action', 'endbug/add-and-commit', 'peter-evans/create-pull-request', 'changesets/action', 'cycjimmy/semantic-release-action', 'goreleaser/goreleaser-action', 'jamesives/github-pages-deploy-action', 'googleapis/release-please-action', 'rubygems/release-gem']);

function keptToken(c: Ctx): void {
  const { wf, add } = c;
  for (const j of wf.jobs) {
    const list = j.steps.filter((s) => actionOf(s) === 'actions/checkout');
    if (!list.length) continue;
    const usesGit = j.steps.some((s) => USES_GIT.has(actionOf(s)) || c.cmds(s).some(({ words }) => {
      const w = bare(words);
      return (w[0] === 'git' && w.some((x) => /^(?:push|fetch|pull|clone|submodule|ls-remote|lfs)$/.test(x))) || /^(?:semantic-release|lerna|changeset|release-it|np|goreleaser)$/.test(w[0]!);
    }));
    if (usesGit) continue;
    for (const s of list) {
      const w = wf.get(s.map, 'with')?.value, v = wf.str(w, 'persist-credentials').toLowerCase();
      if (v === 'false' || v.includes('${{') || wf.str(w, 'ssh-key')) continue;
      const other = j.steps.slice(s.n + 1).find((x) => (actionOf(x) && !/^(?:actions|github)\//.test(actionOf(x))) || c.cmds(x).some((k) => RUNS_CODE.test(k.words[0]!.replace(/^.*\//, ''))));
      if (!other) continue;
      add({
        rule: 'kept-token', severity: 'low', ...usesPlace(s), title: 'Checkout leaves its token for the next steps',
        why: 'Later steps run code from packages or other people. That code can read the token of this run, which checkout keeps for git.',
        how: 'Set persist-credentials: false when no later step needs git to log in.', fix: noCredentialsFix(wf, s),
      });
    }
  }
}

// ---------- no time limit ----------
function timeouts(c: Ctx): void {
  const { wf, add } = c;
  for (const j of wf.jobs) {
    if (j.uses || !j.steps.length || wf.get(j.map, 'timeout-minutes') || j.steps.every((s) => wf.get(s.map, 'timeout-minutes'))) continue;
    add({
      rule: 'timeout', severity: 'low', from: j.from, to: j.from + j.id.length, title: 'Job ' + short(j.id) + ' has no time limit',
      why: 'A step that hangs keeps the job running for up to 6 hours. On a private repo that uses your minutes.',
      how: 'Add timeout-minutes, a bit more than your slowest run.', fix: timeoutFix(wf, j.map),
    });
  }
}

// ---------- two publish runs at once ----------
function concurrency(c: Ctx): void {
  const { wf, add } = c, p = c.publishes.find((x) => !wf.get(x.step.job.map, 'concurrency'));
  if (!p || wf.get(wf.root, 'concurrency') || (c.events.size === 1 && c.events.has('workflow_call'))) return;
  // Each tag has its own ref, so a group with the ref in it would never make two of them wait.
  const push = wf.events.find((e) => e.key === 'push'), byTag = !!wf.get(push?.value, 'tags') && !wf.get(push?.value, 'branches') && !wf.get(push?.value, 'branches-ignore');
  const tagged = (!push || byTag) && (byTag || c.events.has('release')) && ![...c.events].some((e) => e === 'schedule' || e === 'workflow_run' || e === 'repository_dispatch');
  add({
    rule: 'concurrency', severity: 'low', ...(p.cmd && p.step.run ? placeOf(wf, p.step.run, p.cmd.words.slice(0, 2).join(' ')) : usesPlace(p.step)), title: 'Two publish runs can go at the same time',
    why: !push && !tagged ? 'When two runs start close together, both can try to publish. One of them fails, or they publish in the wrong order.' : tagged ? 'Two tags or releases made quickly start two runs. The older version can come out last and be shown as the newest.' : 'Two quick merges start two runs. Both can try to publish, and one of them fails or publishes in the wrong order.',
    how: tagged ? 'Add a concurrency group with the same name for every tag, and queue: max. Without queue: max, GitHub keeps only one waiting run and cancels the others.' : 'Add a concurrency group, so runs wait for each other.',
    // A called workflow takes the name of its caller, so the same group could stop the caller.
    fix: tagged || c.events.has('workflow_call') ? null : concurrencyFix(wf),
  });
}

// ---------- a token typed into the file ----------
function secretsTyped(c: Ctx): void {
  for (const t of typedSecrets(c.wf)) {
    c.add({
      rule: 'typed-secret', severity: t.sure ? 'high' : 'medium', from: t.from, to: t.to,
      title: t.sure ? 'This looks like ' + t.what + (/key$/.test(t.what) ? '' : ': ' + c.wf.text.slice(t.from, t.from + 4) + '...') : 'The value of ' + short(t.what) + ' is typed into the file',
      why: 'Everyone who can read this file can read it, also in the old commits.' + (t.sure ? '' : ' It looks like a real password or token.'),
      how: 'If it is real, make a new one and turn the old one off. Keep the new one as a secret of the repo, and write ${{ secrets.NAME }} here.', fix: null,
    });
  }
}

// ---------- a download that runs at once ----------
const SHELL = /^(?:.*\/)?(?:ba|z|da|k)?sh$/;
const GETS = /^(?:curl|wget)$/;

function downloads(c: Ctx): void {
  const { wf, add } = c;
  for (const j of wf.jobs) savedDownloads(c, j);
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    if (!s.run || !/\b(?:curl|wget)\b/.test(s.run.value)) continue;
    const cmds = c.cmds(s), fed = new Map<number, Cmd>(), near = [...values(wf, s), s.run.value, ...c.env(s).values()].some((v) => /\bsecrets\s*[.[]/.test(v));
    for (let i = 0; i < cmds.length; i++) {
      const x = cmds[i]!;
      // What came in through a pipe goes on through the next one.
      const from = GETS.test(x.words[0]!) ? x : fed.get(i);
      if (from && x.into > i) fed.set(x.into, from);
      const words = x.words.slice(x.words.findIndex((w) => !w.startsWith('-')));
      if (!SHELL.test(words[0] ?? '')) continue;
      const inside = words.includes('-c') ? words.find((w) => /^\$\(\s*(?:curl|wget)\s/.test(w)) : undefined;
      const got = fed.get(i) ?? (x.reads && GETS.test(cmds[i + 1]?.words[0] ?? '') ? cmds[i + 1] : undefined);
      const text = got?.words.join(' ') ?? inside;
      // An address with a commit in it always gives the same text.
      if (!text || /(?:^|\/)[0-9a-f]{40}\//.test(text)) continue;
      const host = /\bhttps?:\/\/([A-Za-z0-9.-]{1,100})/.exec(text)?.[1] ?? '';
      add({
        rule: 'download', severity: near ? 'medium' : 'low', ...placeFrom(wf, s.run, got?.at ?? x.at, host || /curl|wget/.exec(text)![0]),
        title: 'A script' + (host ? ' from ' + host : ' from the internet') + ' runs right after its download',
        why: 'Whoever controls that address can change the script, and nothing here checks it first.' + (near ? ' This step has a secret, so the script can read it.' : ''),
        how: 'Save it to a file, compare its sha256 with one you have written down, then run it. Many tools also have an action that you can pin.', fix: null,
      });
    }
  }
}

// Saved to a file first, and then that file runs, in this step or a later one of the job.
function savedDownloads(c: Ctx, j: Job): void {
  const { wf, add } = c, saved = new Map<string, { step: Step; cmd: Cmd }>();
  for (const s of j.steps) {
    if (!s.run) continue;
    for (const x of c.cmds(s)) {
      const file = savedTo(x);
      if (file) { if (!/(?:^|\/)[0-9a-f]{40}\//.test(x.words.join(' ')) && saved.size < 100) saved.set(file, { step: s, cmd: x }); continue; }
      if (!saved.size) continue;
      if (checksFile(x)) { saved.clear(); continue; }
      const run = [...saved].find(([f]) => runsFile(x, f));
      if (!run) continue;
      saved.delete(run[0]);
      const { step, cmd } = run[1], host = /\bhttps?:\/\/([A-Za-z0-9.-]{1,100})/.exec(cmd.words.join(' '))?.[1] ?? '';
      const near = [...values(wf, s), s.run.value, ...c.env(s).values()].some((v) => /\bsecrets\s*[.[]/.test(v));
      add({
        rule: 'download', severity: near ? 'medium' : 'low', ...placeFrom(wf, step.run!, cmd.at, host || cmd.words[0]!),
        title: 'A file' + (host ? ' from ' + host : ' from the internet') + ' runs without a check',
        why: 'Line ' + wf.lineAt(placeFrom(wf, s.run, x.at, x.words[0]!).from) + ' runs it. Whoever controls that address can change the file, and no command here compares it first.' + (near ? ' That step has a secret, so the file can read it.' : ''),
        how: 'Before it runs, compare its sha256 with one you have written down. Many tools also have an action that you can pin.', fix: null,
      });
    }
  }
}

// ---------- signs that cannot be seen ----------
const TURNS = /[\u202a-\u202e\u2066-\u2069]/g;
function hiddenSigns(c: Ctx): void {
  const all = Array.from(c.wf.text.matchAll(TURNS), (m) => m.index);
  if (!all.length) return;
  c.add({
    rule: 'hidden-signs', severity: 'high', from: all[0]!, to: all[0]! + 1, title: 'The file has ' + (all.length > 1 ? all.length + ' hidden signs' : 'a hidden sign') + ' that turn text around',
    why: 'These signs are for text that is written from right to left. They can make a line look different from what really runs.',
    how: 'Remove them, then read the lines again.',
    fix: { label: 'Remove them', safe: false, note: 'Read the changed lines again: now they show what really runs.', edits: all.map((from) => ({ from, to: from + 1, text: '' })) },
  });
}

// ---------- commands that GitHub has replaced ----------
const NEW_FILE: Readonly<Record<string, string>> = { 'set-output': 'OUTPUT', 'save-state': 'STATE', 'set-env': 'ENV', 'add-path': 'PATH' };
function oldCommands(c: Ctx): void {
  const { wf, add } = c;
  for (const s of wf.jobs.flatMap((j) => j.steps)) {
    if (!s.run?.value.includes('::')) continue;
    for (const x of c.cmds(s)) {
      if (x.piped || !/^(?:echo|printf|Write-Host|Write-Output)$/.test(x.words[0]!)) continue;
      // GitHub reads it only at the start of a line.
      const text = x.words.slice(1).filter((w) => !/^-[neE]+$/.test(w)).join(' '), m = /(?:^|\n|\\n)\s*::(?:(set-output|save-state|set-env) name=([\w.-]{0,100})|(add-path)::)/.exec(text);
      if (!m) continue;
      const name = (m[1] ?? m[3])!, off = name === 'set-env' || name === 'add-path', on = /^true$/i.test(c.env(s).get('ACTIONS_ALLOW_UNSECURE_COMMANDS') ?? '');
      add({
        rule: 'old-command', severity: off ? 'medium' : 'low', ...placeFrom(wf, s.run, x.at, '::' + name), title: (off ? 'GitHub has turned off ' : 'GitHub has replaced ') + name,
        why: off ? (on ? 'ACTIONS_ALLOW_UNSECURE_COMMANDS turns it on again here. Then any text that a step prints can set values for the next steps.' : 'The step fails with an error. GitHub turned it off because any printed text could set values for the next steps.')
          : 'It still works, but every run shows a warning, and GitHub plans to turn it off. Any printed text can use it.',
        how: 'Write to the file instead: echo "' + (name === 'add-path' ? 'folder' : (m[2] || 'name') + '=value') + '" >> "$GITHUB_' + NEW_FILE[name] + '".' + (on && off ? ' Then remove ACTIONS_ALLOW_UNSECURE_COMMANDS.' : ''), fix: null,
      });
    }
  }
}

// ---------- runners that are gone ----------
function oldRunners(c: Ctx): void {
  const { wf, add } = c;
  for (const j of wf.jobs) {
    const on = wf.get(j.map, 'runs-on')?.value, map = wf.entries(on), at = map.length ? wf.get(on, 'labels')?.value : on;
    // A runner of your own, or a group of them, can have any label.
    if (wf.get(on, 'group') || /self-hosted/i.test(runsOn(wf, j))) continue;
    const texts = (node: Node | null | undefined): Text[] => { const one = wf.textOf(node); return one ? [one] : wf.items(node).map((x) => wf.textOf(x)).filter((x) => x !== null); };
    const labels = texts(at).flatMap((t) => {
      const key = /^\$\{\{\s*matrix\s*\.\s*([A-Za-z_][\w-]*)\s*\}\}$/.exec(t.value.trim())?.[1];
      if (!key) return [{ t, near: [] as Text[] }];
      const matrix = wf.get(wf.get(j.map, 'strategy')?.value, 'matrix')?.value, near = [...texts(wf.get(matrix, key)?.value), ...wf.items(wf.get(matrix, 'include')?.value).flatMap((x) => texts(wf.get(x, key)?.value))];
      return near.map((x) => ({ t: x, near }));
    });
    for (const { t, near } of labels) {
      const now = GONE.get(t.value.trim().toLowerCase());
      if (now === undefined) continue;
      add({
        rule: 'old-runner', severity: 'medium', from: t.from, to: t.to, title: 'GitHub has removed ' + t.value.trim(),
        why: 'GitHub has no machine with this label any more, so job ' + short(j.id) + ' cannot run there. It works only if you have a runner of your own with this name.',
        how: now ? 'Use a newer one, such as ' + now + '.' : 'Use macos-15 or macos-26 for Apple chips, or macos-15-intel for Intel.',
        fix: now && !near.some((x) => x.value.trim() === now) ? valueFix(t, now, 'Change to ' + now, 'This system is newer. Tools and versions on it can be different, so look at the next run.') : null,
      });
    }
  }
}
