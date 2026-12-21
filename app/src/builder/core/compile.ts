// The blocks, and the code that turns a graph of blocks into a GitHub Actions workflow.
// No DOM here, so it also runs in Node for checks.
//
// The blocks use data from the guide files (pinned action versions, the publish jobs), so the
// builder is made from that data: createBuilder(data). The app uses the one made from the
// bundled guide files (builder.ts); Node tests make one from files read from disk.
import { isSha, parseActionRef } from './action-meta.ts';
import { BRANCHES } from './blocks-data.ts';
import type { BlocksData, RegistryData } from './blocks-data.ts';
import { exprIssue, exprText, globIssue, JOB_NAME_CTX, STEP_CTX } from './expr.ts';
import type { ExprIssue, ValueType, Where } from './expr.ts';
import { isPlain, matchList } from '../play/patterns.ts';
import { cronIssue } from './cron.ts';
import { DEPENDABOT_PATH, dependabotFile } from './dependabot.ts';
import { dict, index, order, wouldLoop } from './graph.ts';
import type { GraphIndex, Order } from './graph.ts';
import { ifValue, jobExtra, mergePerms, settingChecks } from './job-extra.ts';
import type { Part } from './job-extra.ts';
import { artifactIssue, imageAbove, matrixOf, moreChecks, savedAbove } from './more-checks.ts';
import type { View } from './more-checks.ts';
import { actionsIn, checkCmd, isMore, MORE_GROUPS, moreBlocks, moreNewProps, readPins } from './more-blocks.ts';
import { permissionIssue, permissionLines, PERMISSION_SCOPES } from './permissions.ts';
import { isPublish, PUBLISH_ONE, REGISTRIES } from './registries.ts';
import { secretHints } from './secrets.ts';
import { commandIsTest, looksLikeTest } from './test-command.ts';
import type {
  ActionMetaInfo, ActionProps, AnyProps, BlockCode, BlockDef, BlockType, CommandProps, CompileResult,
  Edge, Graph, GraphNode, IO, JavaProps, JobLabel, Lang, Problem, ProblemCode, PublishType, ReasonParts, SetupLang, Span, StartProps, StepInfo, Template,
  TemplateGroup, TestProps, TypeCheck, TypeInfo, TypeName, VersionProps,
} from './types.ts';
import { clean, flowList, list, oneLine, pad, q, runBlock, slug, yamlKey, yamlValue } from './yaml.ts';

export type * from './types.ts';
export type { BlocksData, RegistryData, RegistryFile, RegistryJob } from './blocks-data.ts';
export type { GraphIndex } from './graph.ts';
export { isPublish, looksLikeTest, PERMISSION_SCOPES, PUBLISH_ONE };

// ---------- jobs ----------
export interface StepsJob {
  kind: 'steps';
  head: string;
  steps: string[];
  needs: Job[];
  id?: string;
  name?: string;
  label?: string;
}
// The jobs of a publish block. id: the first one, last: the one that publishes.
export interface PublishJobs { kind: 'publish'; id: string; last: string; node: string; needs: Job[]; label: string }
export type Job = StepsJob | PublishJobs;
export interface Analysis {
  ix: GraphIndex;
  starts: GraphNode[];
  start: GraphNode | null;
  ord: Order;
  reach: Set<string>;
  // The publish blocks Start reaches, and the one that is used: the first.
  publishNodes: GraphNode[];
  publish: GraphNode | null;
  jobs: Job[];
  // Each block's job. A null-prototype object, in the key order of a plain object.
  jobOf: Record<string, { job: Job }>;
  loop: string[];
  afterLoop: string[];
}

// Layout grid: room for one block and the lines between blocks.
export const STEP_X = 248;
export const STEP_Y = 128;

// ---------- types ----------
// What blocks pass along. A block's io() says what it needs from the blocks above it and
// what it gives to the blocks below. Inside one job everything given above is there.
// A new job runs on a fresh machine: only gate types (a result, not a file) carry over.
export const TYPES: Readonly<Record<TypeName, TypeInfo>> = {
  code: { label: 'code', long: 'your repository files', from: 'Check out code' },
  node: { label: 'node', long: 'Node.js', from: 'Set up Node.js' },
  python: { label: 'python', long: 'Python', from: 'Set up Python' },
  java: { label: 'java', long: 'Java', from: 'Set up Java' },
  go: { label: 'go', long: 'Go', from: 'Set up Go' },
  deps: { label: 'deps', long: 'installed npm packages', from: 'Install npm packages' },
  tested: { label: 'tested', long: 'tests passed', from: 'Run tests', gate: true },
  // Some registries still wait for a person after this: the block says so.
  published: { label: 'publish done', long: 'the publish jobs passed', from: 'a publish block', gate: true },
  checked: { label: 'checked', long: 'checks passed', from: 'Check code', gate: true },
  // Kept on GitHub and not on the machine of a job, so a later job can still get them.
  files: { label: 'files', long: 'files saved for later jobs', from: 'Save files', gate: true },
  image: { label: 'image', long: 'an image in a registry', from: 'Build and push image', gate: true },
  cloud: { label: 'cloud', long: 'a cloud sign-in', from: 'Sign in to a cloud' },
};
// What a Use an action block can say it needs and gives: the needs are files and set-up
// tools; it may also give tested. SETUP_TYPES: a block that gives only these sets things up.
export const ACTION_NEEDS: readonly TypeName[] = ['code', 'node', 'python', 'java', 'go', 'deps'];
export const ACTION_GIVES: readonly TypeName[] = ACTION_NEEDS.concat(['tested']);
const SETUP_TYPES: readonly TypeName[] = ['code', 'node', 'python', 'java', 'go'];

// Which language a setup block installs, and which language a command uses.
const SETUP_LANG: Readonly<Partial<Record<string, SetupLang>>> = Object.assign(dict<SetupLang>(), { setupNode: 'node', setupPython: 'python', setupJava: 'java', setupGo: 'go' });
const LANG_NAME: Readonly<Record<SetupLang, string>> = { node: 'Node.js', python: 'Python', java: 'Java', go: 'Go' };
const TEST_CMD: Readonly<Record<Lang, string>> = { node: 'npm test', python: 'python -m pytest', java: 'mvn -B test', go: 'go test ./...', rust: 'cargo test' };

// closed: the group shows only its title until the user opens it.
export const PALETTE: ReadonlyArray<{ title: string; items: BlockType[]; closed?: true }> = [
  { title: 'Start', items: ['start'] },
  { title: 'Small blocks', items: ['checkout', 'setupNode', 'setupPython', 'setupJava', 'setupGo', 'npmCi', 'runTests', 'runCommand', 'useAction'] },
  ...MORE_GROUPS,
  // Last, as in a workflow.
  { title: 'Publish to registries', items: REGISTRIES.map((r) => r.type) },
];

export const SID_TEXT = 'Another step in this job has the same step id';
const UNSAFE_TEXT = ': github.event and github.head_ref can hold text from anyone. Pass them through env: instead of putting them in the command.';
const SCRIPT_UNSAFE = ': github.event and github.head_ref can hold text from anyone. Pass them through env: instead of putting them in the script.';
const FILE_ONCE = 'There is already a Dependabot file. A repo has only one.';
const FILE_LINE = 'It is a file of its own, not a part of the run. It needs no line.';
// What the messages say about a publish block, by its title.
function gateText(title: string, test = true): string { return title + ' must come after the ' + (test ? 'tests' : 'checks'); }
function oneText(title: string): string { return 'Use one ' + title + ' block per workflow.'; }
function titleOf(type: PublishType): string { return REGISTRIES.find((r) => r.type === type)!.title; }
export const NPM_ONE = oneText(titleOf('npmPublish'));
const FRESH_SPLIT = ' in this job: it is a new job (lines split or meet above it), and a new job runs on a fresh machine.';
function freshAfter(title: string): string { return ' in this job: it comes after ' + title + ', so it is a new job on a fresh machine.'; }

// ---------- templates ----------
// Tests, then a publish block. The file has the name the guide uses, so the setup steps of the
// guide fit as they are.
function testThen(type: PublishType, desc: string, steps: Template['nodes']): Template {
  const r = REGISTRIES.find((x) => x.type === type)!;
  return {
    title: 'Test, then ' + r.title.charAt(0).toLowerCase() + r.title.slice(1), desc,
    nodes: [['start', { workflowName: r.title, fileName: r.workflow, onPR: true }], ...steps, [type]],
    chain: true,
  };
}
export const TEMPLATES: Readonly<Record<string, Template>> = {
  test: {
    title: 'Test on pull requests',
    desc: 'Runs your tests on every pull request.',
    nodes: [['start', { workflowName: 'Test', fileName: 'test.yml', onPR: true, onManual: false }], ['checkout'], ['setupNode'], ['npmCi'], ['runTests']],
    chain: true,
  },
  npm: {
    title: 'Publish to npm',
    desc: 'Publishes new versions of your packages to npm.',
    nodes: [['start', { workflowName: 'Publish to npm', fileName: 'npm-publish.yml', paths: '**/package.json' }], ['npmPublish']],
    chain: true,
  },
  testNpm: testThen('npmPublish', 'Runs your tests, then publishes new versions to npm.',
    [['checkout'], ['setupNode'], ['npmCi'], ['runTests']]),
  testPypi: testThen('pypiPublish', 'Runs your tests, then publishes new versions to PyPI.',
    [['checkout'], ['setupPython'], ['runCommand', { name: 'Install packages', command: 'python -m pip install -e . pytest', uses: 'python' }], ['runTests', { language: 'python' }]]),
  testMaven: testThen('mavenPublish', 'Runs your tests, then signs new versions and uploads them to Maven Central.',
    [['checkout'], ['setupJava'], ['runTests', { language: 'java' }]]),
  testCrates: testThen('cratesPublish', 'Runs your tests, then publishes new versions to crates.io.',
    [['checkout'], ['runTests', { language: 'rust' }]]),
  testGo: testThen('goPublish', 'Runs your tests, then tags new versions of your Go modules.',
    [['checkout'], ['setupGo'], ['runTests', { language: 'go' }]]),
  matrix: {
    title: 'Two test jobs side by side',
    desc: 'Runs Node.js and Python tests at the same time.',
    nodes: [['start', { workflowName: 'Test', fileName: 'test.yml', onPR: true }], ['checkout'], ['setupNode'], ['npmCi'], ['runTests'], ['checkout'], ['setupPython'], ['runTests', { language: 'python' }]],
    edges: [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7]],
  },
};
// The Templates menu: every template, in groups. A registry has a short row in its group.
const TEST_PUBLISH: Readonly<Record<PublishType, string>> = { npmPublish: 'testNpm', pypiPublish: 'testPypi', mavenPublish: 'testMaven', cratesPublish: 'testCrates', goPublish: 'testGo' };
export const TEMPLATE_GROUPS: readonly TemplateGroup[] = [
  { title: 'Test', items: ['test', 'matrix'].map((key) => ({ key, name: TEMPLATES[key]!.title })) },
  { title: 'Test, then publish', items: REGISTRIES.map((r) => ({ key: TEST_PUBLISH[r.type], name: r.name, icon: r.icon })) },
  { title: 'Publish only', items: ['npm'].map((key) => ({ key, name: TEMPLATES[key]!.title })) },
];

// ---------- small helpers ----------
// A plain object: not null, not a list.
function isObj(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }
function own(o: object, k: string): boolean { return Object.prototype.hasOwnProperty.call(o, k); }
function str(v: unknown): string { return typeof v === 'string' ? v : ''; }
function scalarText(v: unknown): string { return typeof v === 'number' || typeof v === 'boolean' ? String(v) : str(v); }
// Set a key on a plain object, also a key such as __proto__.
function setKey<T>(o: Record<string, T>, k: string, v: T): void { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); }
function typeList<T extends string>(v: unknown, allowed: readonly T[]): T[] { return Array.isArray(v) ? allowed.filter((t) => v.indexOf(t) >= 0) : []; }
function longList(ts: readonly TypeName[]): string {
  const names = ts.map((t) => TYPES[t].long);
  return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]!;
}
function andList(names: string[]): string {
  return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]!;
}
// Text as # comment lines of at most 78 characters.
function comment(text: string): string[] {
  const lines: string[] = [];
  let line = '#';
  for (const word of text.split(' ')) {
    if (line.length + 1 + word.length > 78 && line !== '#') { lines.push(line); line = '#'; }
    line += ' ' + word;
  }
  return lines.concat(line);
}
function testCmd(p: AnyProps): string {
  return clean(p.command).trim() ? p.command! : TEST_CMD[p.language as Lang] || TEST_CMD.node;
}
function toolOf(cmd: unknown): Lang | '' {
  const w = (clean(cmd).trim().split(/\s+/)[0] || '').replace(/^\.\//, '');
  if (/^(npm|npx|node|yarn|pnpm)$/.test(w)) return 'node';
  if (/^(python3?|pytest|pip3?|uv|tox|poetry)$/.test(w)) return 'python';
  if (/^(mvn|mvnw|gradle|gradlew|java)$/.test(w)) return 'java';
  if (/^go$/.test(w)) return 'go';
  if (/^(cargo|rustc|rustup)$/.test(w)) return 'rust';
  return '';
}

// ---------- Use an action ----------
// Its settings: see ActionProps. Anything else in a saved graph is dropped.
const ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
function normMeta(m: unknown): ActionMetaInfo | null {
  if (!isObj(m)) return null;
  const out: ActionMetaInfo = { name: str(m.name), description: str(m.description), using: str(m.using), inputs: {}, outputs: {} };
  const inputs = m.inputs, outputs = m.outputs;
  if (isObj(inputs)) {
    for (const k of Object.keys(inputs)) {
      const x = isObj(inputs[k]) ? inputs[k] : {};
      setKey(out.inputs, k, { description: str(x.description), required: x.required === true || x.required === 'true', default: scalarText(x.default), deprecated: str(x.deprecated) });
    }
  }
  if (isObj(outputs)) {
    for (const k of Object.keys(outputs)) {
      const x = outputs[k];
      setKey(out.outputs, k, { description: str(isObj(x) ? x.description : '') });
    }
  }
  return out;
}
export function normAction(o: unknown): ActionProps {
  const src = isObj(o) ? o : {};
  let action = str(src.action), ref = str(src.ref);
  const at = action.indexOf('@'), w: Record<string, string> = {};
  // 'owner/repo@v1' typed into the action: the part after @ is the version.
  if (at >= 0) { if (!ref.trim()) ref = action.slice(at + 1); action = action.slice(0, at); }
  const sha = str(src.sha).trim().toLowerCase();
  const wi = src.with;
  if (isObj(wi)) {
    for (const k of Object.keys(wi)) {
      const v = wi[k];
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') setKey(w, k, scalarText(v));
    }
  }
  return {
    action, ref, sha: isSha(sha) ? sha : '', meta: normMeta(src.meta), with: w,
    stepId: str(src.stepId), stepName: str(src.stepName), needs: typeList(src.needs, ACTION_NEEDS), gives: typeList(src.gives, ACTION_GIVES),
  };
}
// The action as it goes in the file. pin: the commit it runs (the loaded SHA, or a version
// that is a SHA itself, in lower case), or '' when it is not pinned.
interface ActionRef { action: string; ref: string; pin: string; error: string }
function actionRef(p: ActionProps): ActionRef {
  const a = clean(p.action).trim(), ref = clean(p.ref).trim();
  if (!a) return { action: '', ref: '', pin: '', error: 'Type an action, like actions/cache, then press Load.' };
  const r = parseActionRef(a + '@' + (ref || p.sha));
  // A SHA typed in capitals is the same commit: GitHub reads it in lower case.
  const low = r.ref.toLowerCase();
  return { action: r.action, ref: r.ref, pin: r.error ? '' : p.sha || (isSha(low) ? low : ''), error: r.error };
}
function actionName(p: ActionProps): string {
  return oneLine(p.stepName) || oneLine(p.meta && p.meta.name) || actionRef(p).action || 'Use an action';
}
// The inputs that go under with:, the action's own inputs first, in its order. Empty ones are left out.
function withKeys(p: ActionProps): string[] {
  const keys: string[] = [], seen = new Set<string>();
  if (p.meta) for (const k of Object.keys(p.meta.inputs)) if (own(p.with, k) && !seen.has(k)) { keys.push(k); seen.add(k); }
  for (const k of Object.keys(p.with)) if (!seen.has(k)) { keys.push(k); seen.add(k); }
  return keys.filter((k) => clean(p.with[k]).trim() !== '');
}
function actionStep(p: ActionProps): string {
  const r = actionRef(p), id = oneLine(p.stepId), out = ['- name: ' + q(actionName(p))];
  if (ID_RE.test(id)) out.push('  id: ' + yamlKey(id));
  if (r.error) out.push('  # ' + r.error);
  else out.push('  uses: ' + r.action + '@' + (r.pin || r.ref) + (r.pin && r.ref.toLowerCase() !== r.pin ? ' # ' + r.ref : ''));
  const keys = withKeys(p).filter((k) => ID_RE.test(k));
  if (keys.length) {
    out.push('  with:');
    for (const k of keys) out.push('    ' + yamlKey(k) + ': ' + yamlValue(p.with[k], 4));
  }
  return out.join('\n');
}
// A ${{ }} that GitHub cannot read stops the whole file. One the builder cannot check may be fine.
type Add = (level: Problem['level'], text: string, code?: ProblemCode) => void;
function addExpr(add: Add, label: string, issue: ExprIssue, where: Where): void {
  if (!issue.level) return;
  if (issue.level === 'soft') add('warn', exprText(label, issue, where));
  else add('error', exprText(label, issue, where), 'invalid-yaml-value');
}
// GitHub takes ids of jobs and steps with fewer than 100 characters.
const MAX_ID = 99;
// What each setup action can read as a version: numbers, ranges, and a few names.
const VERSION_WORDS: Readonly<Record<SetupLang, RegExp>> = {
  node: /^(?:lts\/(?:\*|-\d+|[a-z]+)|latest|current|node|nightly|\*)$/i, python: /^(?:pypy|graalpy)-?\d[\w.+-]*$/i, java: /^latest$/i, go: /^(?:stable|oldstable|(?:go)\d[\w.]*)$/i,
};
const VERSION_LIKE: Readonly<Record<SetupLang, string>> = { node: '24 or lts/*', python: '3.13 or 3.x', java: '21', go: '1.25 or stable' };
function versionOk(lang: SetupLang, version: string): boolean {
  // One whole ${{ }}: its value is not known here.
  if (/^\$\{\{[^{}]*\}\}$/.test(version) || VERSION_WORDS[lang].test(version)) return true;
  return version.length <= 100 && version.split(/\s*\|\|\s*|\s+-\s+|\s+/).every((x) => /^(?:[<>]=?|[=~^])?$|^(?:[<>]=?|[=~^])?v?\d+(?:\.(?:\d+|[xX*]))*(?:[a-z]+\d*)?(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(x));
}
// The checks of one Use an action block. add(level, text) gets each problem.
function actionChecks(p: ActionProps, add: Add, where: Where): void {
  const r = actionRef(p), id = oneLine(p.stepId), meta = p.meta, inputs = meta ? meta.inputs : {};
  if (r.error) add('error', r.error);
  else if (!r.pin) add('warn', 'Not pinned to a commit. Click Load to pin it.');
  if (id && !ID_RE.test(id)) add('error', 'Step id: use letters, digits, - and _, starting with a letter or _.');
  else if (id.length > MAX_ID) add('error', 'Step id: use fewer than 100 characters.');
  addExpr(add, 'Step name', exprIssue(actionName(p), where), where);
  // GitHub does not tell input names apart by case.
  const low = new Map<string, string>();
  for (const k of Object.keys(inputs)) low.set(k.toLowerCase(), k);
  const keys = withKeys(p), seen = new Set<string>();
  // The script input of actions/github-script is code that runs, like a command.
  const script = r.action.toLowerCase() === 'actions/github-script';
  const runWhere: Where = { ...where, run: true };
  for (const k of keys) {
    if (!ID_RE.test(k)) { add('error', 'Input "' + oneLine(k) + '": a name can use letters, digits, - and _, starting with a letter or _.'); continue; }
    if (seen.has(k.toLowerCase())) { add('error', 'Input ' + k + ' is there twice. Names do not care about case.'); continue; }
    seen.add(k.toLowerCase());
    const defKey = low.get(k.toLowerCase());
    const def = defKey != null ? inputs[defKey] : null;
    if (meta && !def) add('warn', 'The action has no input named ' + k + '.');
    else if (def && oneLine(def.deprecated)) add('warn', 'Input ' + k + ' will go away. The action says: ' + oneLine(def.deprecated));
    const w = script && k.toLowerCase() === 'script' ? runWhere : where, issue = exprIssue(p.with[k], w);
    addExpr(add, 'Input ' + k, issue, w);
    if (issue.unsafe) add('warn', 'Input ' + k + SCRIPT_UNSAFE);
  }
  for (const k of Object.keys(inputs)) {
    if (inputs[k]!.required && !clean(inputs[k]!.default).trim() && !seen.has(k.toLowerCase())) add('warn', 'Add a value for ' + k + ': the action needs it.');
  }
  if (!meta && !r.error) add('info', 'Load the action to see its inputs.');
  if (!p.needs.length && !p.gives.length) add('info', 'The builder cannot see what this action does. Tick what it needs and gives.');
}

// Split a reason from canAdd or canConnect into the block it is about and the text:
// '<Block title>: <text>' gives { block: title, text }. Other reasons give { block: '', text }.
// A canConnect reason may start with '<Title> already leads to a block, so a second line
// would split its job. ' before that; it is returned in split: true and left out of text.
function reasonPartsOf(blocks: Readonly<Record<BlockType, BlockDef>>, why: unknown): ReasonParts {
  const r: ReasonParts = { block: '', text: String(why || ''), split: false };
  const titles = Object.keys(blocks).map((k) => blocks[k as BlockType].title);
  const m = /^.+? already leads to a block, so a second line would split its job\. /.exec(r.text);
  if (m && titles.some((t) => m[0].indexOf(t + ' already') === 0)) { r.split = true; r.text = r.text.slice(m[0].length); }
  for (const title of titles) {
    const t = title + ': ';
    if (!r.block && r.text.indexOf(t) === 0) { r.block = title; r.text = r.text.slice(t.length); }
  }
  return r;
}

// Rows by depth from Start (top to bottom), columns in order inside a row.
// Changes the graph's nodes in place and returns the graph.
export function layout<G extends Graph>(graph: G): G {
  const ix = index(graph), ord = order(graph, ix), depth = new Map<string, number>();
  const all = ord.order.concat(ord.rest);
  for (const id of all) {
    let d = 0;
    for (const p of ix.ins.get(id)!) { const pd = depth.get(p); if (pd != null) d = Math.max(d, pd + 1); }
    depth.set(id, d);
  }
  // Keep a chain in one column: a node goes in the column of its first parent when that spot is free.
  const used = new Map<number, Set<number>>(), row = new Map<string, number>();
  for (const id of all) {
    const d = depth.get(id)!, p = ix.ins.get(id)![0];
    let want = 0;
    if (p != null && row.get(p) != null) want = row.get(p)!;
    if (!used.has(d)) used.set(d, new Set());
    const u = used.get(d)!;
    while (u.has(want)) want++;
    u.add(want);
    row.set(id, want);
  }
  for (const n of graph.nodes) { n.x = 40 + row.get(n.id)! * STEP_X; n.y = 40 + depth.get(n.id)! * STEP_Y; }
  return graph;
}

// Does a new block after `after` take over its lines? Only when `after` has at most one line
// out. With more, the new block starts a branch of its own and the other branches stay.
export function insertTakesOver(graph: Graph, after: string): boolean {
  return graph.edges.filter((e) => e.from === after).length <= 1;
}

// The nearest spot at height y where a block fits without covering another one, on either side,
// never left of 0. When the spot straight below is taken, the nearest free x is right next to a
// block in the way (one column from it) or at 0, so only those are tried. At the same distance the
// right side wins. skipId: a block to leave out (the one being placed).
export function freeSpot(graph: Graph | null | undefined, x: unknown, y: unknown, skipId?: string): { x: number; y: number } {
  const fx = Math.max(0, +(x as number) || 0), fy = +(y as number) || 0;
  const nodes: unknown[] = (graph && graph.nodes) || [];
  const row = nodes.filter((o): o is GraphNode => !!o && (o as GraphNode).id !== skipId && Math.abs((+(o as GraphNode).y || 0) - fy) < STEP_Y);
  const free = (cx: number): boolean => cx >= 0 && !row.some((o) => Math.abs((+o.x || 0) - cx) < STEP_X);
  if (free(fx)) return { x: fx, y: fy };
  let best: number | null = null;
  const cands = [0, 0];
  for (const o of row) cands.push((+o.x || 0) - STEP_X, (+o.x || 0) + STEP_X);
  for (const cx of cands) {
    if (!free(cx)) continue;
    const d = Math.abs(cx - fx), bd = best == null ? Infinity : Math.abs(best - fx);
    if (d < bd || (d === bd && cx > best!)) best = cx;
  }
  return { x: best as number, y: fy };
}

// Put a new block right after block `after`. When `after` has one line out (or none), the
// new block goes into the chain: that line now leaves the new block. Otherwise the new block
// is a new branch, placed where no block is. Returns the new graph; `n` is used as it is.
export function insertAfter(graph: Graph, n: GraphNode, after: string): Graph {
  if (insertTakesOver(graph, after)) {
    const edges: Edge[] = graph.edges.map((e) => (e.from === after ? { from: n.id, to: e.to } : e));
    return { nodes: graph.nodes.concat([n]), edges: edges.concat([{ from: after, to: n.id }]) };
  }
  const p = graph.nodes.filter((o) => o.id === after)[0];
  if (p) {
    const at = freeSpot(graph, p.x || 0, (p.y || 0) + STEP_Y, n.id);
    n.x = at.x; n.y = at.y;
  }
  return { nodes: graph.nodes.concat([n]), edges: graph.edges.concat([{ from: after, to: n.id }]) };
}

export { index, wouldLoop };

// Make the builder from the guide data.
export function createBuilder(DATA: BlocksData) {
  function act(name: string): string {
    const ref = own(DATA.actions, name) ? DATA.actions[name] : undefined;
    if (!ref) throw new Error('No pinned version for ' + name);
    return ref;
  }

  // ---------- blocks ----------
  // The publish blocks: their jobs check out and set up tools themselves, so they need nothing
  // from above.
  const PUBLISH: Readonly<Record<PublishType, RegistryData>> = DATA.registries;
  const publishBlocks = Object.fromEntries(Object.values(PUBLISH).map((r): [PublishType, BlockDef] => [r.type, {
    kind: 'jobs', title: r.title, icon: r.icon, about: r.about, guide: r.guide, fields: [],
    io() { return { needs: [], gives: ['published'] }; },
    summary() { return r.summary; },
  }])) as Record<PublishType, BlockDef>;
  // What a publish block brings, or null for another block.
  function publishOf(type: unknown): RegistryData | null { return isPublish(type) ? PUBLISH[type] : null; }

  const BLOCKS: Readonly<Record<BlockType, BlockDef>> = {
    start: {
      kind: 'start', title: 'Start', icon: 'play',
      about: 'When the workflow runs, and its name. Every other block hangs off this one.',
      fields: [
        { key: 'workflowName', label: 'Workflow name', type: 'text', def: 'Release' },
        { key: 'fileName', label: 'File name', type: 'text', def: 'release.yml', help: 'The file goes in .github/workflows/.' },
        { key: 'onPush', label: 'On a push to these branches', type: 'check', def: true },
        { key: 'branches', label: 'Branches', type: 'text', def: BRANCHES.join(', '), help: 'Comma-separated.', when: 'onPush' },
        { key: 'onTag', label: 'On a pushed tag', type: 'check', def: false },
        { key: 'tags', label: 'Tag pattern', type: 'text', def: 'v*', when: 'onTag' },
        { key: 'paths', label: 'Only when these files change', type: 'text', def: '', help: 'Optional, comma-separated, for example src/**, package.json. Empty means any change.', whenAny: ['onPush', 'onTag'] },
        { key: 'onPR', label: 'On a pull request', type: 'check', def: false },
        { key: 'onManual', label: 'By hand from the Actions tab', type: 'check', def: true },
        { key: 'onSchedule', label: 'At a set time', type: 'check', def: false },
        { key: 'cron', label: 'Time', type: 'text', def: '17 3 * * 1', help: 'Minute, hour, day of the month, month, day of the week, in UTC. 17 3 * * 1 is Monday at 03:17. It runs on your default branch. In a public repo GitHub stops it after 60 days without a change.', when: 'onSchedule' },
      ],
      io() { return { needs: [], gives: [] }; },
      summary(p: StartProps) {
        const on: string[] = [];
        if (p.onPush) on.push('push');
        if (p.onTag) on.push('tag');
        if (p.onPR) on.push('pull request');
        if (p.onManual) on.push('by hand');
        if (p.onSchedule) on.push('on time');
        return on.join(' · ') || 'never';
      },
    },
    checkout: {
      kind: 'step', title: 'Check out code', icon: 'branch',
      about: 'Gets your repository onto the runner. Every job that reads your code needs it first.',
      fields: [],
      io() { return { needs: [], gives: ['code'] }; },
      summary() { return 'actions/checkout'; },
      step() {
        return '- name: Check out\n  uses: ' + act('actions/checkout') + '\n  with:\n    persist-credentials: false';
      },
    },
    setupNode: {
      kind: 'step', title: 'Set up Node.js', icon: 'node',
      about: 'Installs one Node.js version.',
      fields: [{ key: 'version', label: 'Node.js version', type: 'text', def: '24' }],
      io() { return { needs: [], gives: ['node'] }; },
      summary(p: VersionProps) { return 'Node.js ' + oneLine(p.version); },
      step(p: VersionProps) {
        return '- name: Set up Node.js\n  uses: ' + act('actions/setup-node') + '\n  with:\n    node-version: ' + q(oneLine(p.version)) + '\n    package-manager-cache: false';
      },
    },
    setupPython: {
      kind: 'step', title: 'Set up Python', icon: 'python',
      about: 'Installs one Python version. 3.x means the newest 3 release.',
      fields: [{ key: 'version', label: 'Python version', type: 'text', def: '3.x' }],
      io() { return { needs: [], gives: ['python'] }; },
      summary(p: VersionProps) { return 'Python ' + oneLine(p.version); },
      step(p: VersionProps) {
        return '- name: Set up Python\n  uses: ' + act('actions/setup-python') + '\n  with:\n    python-version: ' + q(oneLine(p.version));
      },
    },
    setupJava: {
      kind: 'step', title: 'Set up Java', icon: 'java',
      about: 'Installs one Java version from the build you pick.',
      fields: [
        { key: 'distribution', label: 'Java build', type: 'select', def: 'temurin', options: ['temurin', 'zulu', 'corretto', 'microsoft', 'liberica'] },
        { key: 'version', label: 'Java version', type: 'text', def: '21' },
      ],
      io() { return { needs: [], gives: ['java'] }; },
      summary(p: JavaProps) { return 'Java ' + oneLine(p.version) + ' (' + p.distribution + ')'; },
      step(p: JavaProps) {
        return '- name: Set up Java\n  uses: ' + act('actions/setup-java') + '\n  with:\n    distribution: ' + q(p.distribution) + '\n    java-version: ' + q(oneLine(p.version));
      },
    },
    setupGo: {
      kind: 'step', title: 'Set up Go', icon: 'go',
      about: 'Installs one Go version. stable means the newest release.',
      fields: [{ key: 'version', label: 'Go version', type: 'text', def: 'stable' }],
      io() { return { needs: [], gives: ['go'] }; },
      summary(p: VersionProps) { return 'Go ' + oneLine(p.version); },
      step(p: VersionProps) {
        return '- name: Set up Go\n  uses: ' + act('actions/setup-go') + '\n  with:\n    go-version: ' + q(oneLine(p.version)) + '\n    cache: false';
      },
    },
    npmCi: {
      kind: 'step', title: 'Install npm packages', icon: 'box',
      about: 'Runs npm ci: installs exactly what package-lock.json lists.',
      fields: [],
      needsCode: true,
      io() { return { needs: ['code', 'node'], gives: ['deps'] }; },
      summary() { return 'npm ci'; },
      step() { return '- name: Install npm packages\n  run: npm ci'; },
    },
    runTests: {
      kind: 'step', title: 'Run tests', icon: 'check',
      about: 'Runs your tests. The job fails when the tests fail.',
      fields: [
        { key: 'language', label: 'Language', type: 'select', def: 'node', options: ['node', 'python', 'java', 'go', 'rust'], help: 'The block needs this language set up above it in the same job. Rust needs no setup: GitHub\u2019s machine has it.' },
        { key: 'command', label: 'Test command', type: 'text', def: '', help: 'Empty runs the usual one: npm test, python -m pytest, mvn -B test, go test ./... or cargo test.' },
      ],
      needsCode: true,
      // Node.js tests also need the installed npm packages.
      io(p: TestProps) {
        const lang = p.language, tools: TypeName[] = lang === 'rust' ? [] : lang === 'node' ? ['node', 'deps'] : [lang];
        return { needs: (['code'] as TypeName[]).concat(tools), gives: ['tested'] };
      },
      summary(p: TestProps) { return oneLine(testCmd(p)); },
      step(p: TestProps) { return '- name: Run tests\n  ' + runBlock(testCmd(p)); },
    },
    runCommand: {
      kind: 'step', title: 'Run a command', icon: 'term',
      about: 'Runs any shell command, one or more lines.',
      fields: [
        { key: 'name', label: 'Step name', type: 'text', def: 'Build' },
        { key: 'command', label: 'Command', type: 'area', def: 'npm run build' },
        { key: 'uses', label: 'Also needs', type: 'select', def: 'none', options: ['none', 'node', 'deps', 'python', 'java', 'go'], help: 'What the command needs set up above it, besides your code. deps means installed npm packages.' },
      ],
      needsCode: true,
      io(p: CommandProps) {
        const more: TypeName[] = p.uses === 'none' ? [] : p.uses === 'deps' ? ['node', 'deps'] : [p.uses as TypeName];
        return { needs: (['code'] as TypeName[]).concat(more), gives: commandIsTest(p) ? ['tested'] : [] };
      },
      summary(p: CommandProps) { return oneLine(p.name); },
      step(p: CommandProps) { return '- name: ' + q(oneLine(p.name) || 'Run a command') + '\n  ' + runBlock(p.command); },
    },
    useAction: {
      kind: 'step', title: 'Use an action', icon: 'plug',
      about: 'Runs any action from GitHub, pinned to one commit.',
      // The settings panel for this block is its own: action, version, inputs, id, name,
      // and what it needs and gives. See normAction for the settings it keeps.
      fields: [],
      norm: normAction,
      // A job of only actions that set things up (code or a language) runs nothing.
      doesWork(p: ActionProps) {
        const g = this.io(p).gives;
        return !(g.length && g.every((t) => SETUP_TYPES.indexOf(t) >= 0));
      },
      // Exactly the types the user ticked. Installed npm packages come with your code and
      // Node.js, but the block needs those only when they are ticked too, so what the panel
      // shows and what the checks use are the same.
      io(p: ActionProps) {
        return {
          needs: ACTION_NEEDS.filter((t) => p.needs.indexOf(t) >= 0),
          gives: ACTION_GIVES.filter((t) => p.gives.indexOf(t) >= 0),
        };
      },
      summary(p: ActionProps) {
        const r = actionRef(p);
        return r.action ? r.action + (r.ref ? '@' + r.ref : '') : oneLine(p.action) || 'No action yet';
      },
      step(p: ActionProps) { return actionStep(p); },
    },
    ...publishBlocks,
    ...moreBlocks((action) => (own(DATA.actions, action) ? DATA.actions[action] : undefined)),
  };

  // Is `type` one of the blocks? Not a name that every object has, such as toString.
  function known(type: unknown): type is BlockType { return typeof type === 'string' && own(BLOCKS, type); }
  // What stands in for a block of an unknown type (a saved graph can hold one): it has no
  // settings, needs and gives nothing, and is neither Start, a small block nor a big one.
  // compile() reports such a block and leaves it out.
  const NO_BLOCK: Omit<BlockDef, 'kind'> & { kind: '' } = {
    kind: '', title: 'Unknown block', icon: '', about: '', fields: [],
    io() { return { needs: [], gives: [] }; },
    summary() { return ''; },
  };
  function blockFor(type: unknown): BlockDef | typeof NO_BLOCK { return known(type) ? BLOCKS[type] : NO_BLOCK; }
  function blockOf(n: GraphNode): BlockDef | typeof NO_BLOCK { return blockFor(n.type); }
  function unknownText(type: unknown): string {
    return NO_BLOCK.title + ': ' + (type !== null && typeof type === 'object' ? '?' : String(type));
  }

  function defaults(type: string): AnyProps {
    const b = blockFor(type);
    const p: Record<string, unknown> = b.norm ? { ...b.norm({}) } : {};
    for (const f of b.fields) p[f.key] = f.def;
    return p as AnyProps;
  }
  // A block's settings: saved values where they fit the field, defaults otherwise.
  function props(node: GraphNode): AnyProps {
    const b = blockOf(node);
    const saved: Record<string, unknown> = isObj(node.props) ? node.props : {};
    let p = defaults(node.type) as Record<string, unknown>;
    if (b.norm) p = b.norm(saved) as unknown as Record<string, unknown>;
    for (const f of b.fields) {
      if (!(f.key in saved)) continue;
      const v = saved[f.key];
      if (f.type === 'check') p[f.key] = v === true;
      else if (f.type === 'select') { if (f.options!.indexOf(v as string) >= 0) p[f.key] = v; }
      else if (typeof v === 'string') p[f.key] = v;
    }
    if (typeof saved.jobName === 'string') p.jobName = saved.jobName;
    // Wrong names and values stay, so compile() can say so.
    if (b.kind === 'step' && isObj(saved.jobPermissions)) p.jobPermissions = { ...saved.jobPermissions };
    if (b.kind === 'step') Object.assign(p, jobSettings(saved));
    if (isMore(node.type)) p.pins = readPins(saved.pins);
    if (node.type === 'runCommand' && typeof saved.isTest === 'boolean') p.isTest = saved.isTest;
    if (node.type === 'start' && typeof saved.defaultBranch === 'string' && isPlain(saved.defaultBranch)) p.defaultBranch = saved.defaultBranch;
    return p as AnyProps;
  }
  // The other settings of a job: environment, variables and if. Only the ones that are there.
  function jobSettings(saved: Record<string, unknown>): Record<string, unknown> {
    return {
      ...(typeof saved.jobEnvironment === 'string' ? { jobEnvironment: saved.jobEnvironment } : {}),
      ...(typeof saved.jobIf === 'string' ? { jobIf: saved.jobIf } : {}),
      ...(isObj(saved.jobEnv) ? { jobEnv: { ...saved.jobEnv } } : {}),
    };
  }
  // The blocks that always start a job, and the ones no other block shares a job with.
  function opensJob(n: GraphNode): boolean { const b = blockOf(n) as Partial<BlockDef>; return !!b.solo || !!b.opens; }
  function isSolo(n: GraphNode): boolean { return !!(blockOf(n) as Partial<BlockDef>).solo; }
  function io(node: GraphNode): IO {
    return blockOf(node).io(props(node));
  }
  // Does this block run tests? Run tests, a command that runs tests, and an action the user ticked
  // as tested. A publish block must come after all of them.
  function countsAsTest(node: GraphNode): boolean { return io(node).gives.includes('tested'); }
  // Must a publish block come after this one? All tests, and the checks the user did not leave out.
  function holdsPublish(node: GraphNode): boolean { return io(node).gives.some((t) => t === 'tested' || t === 'checked'); }
  // Does block n do real work in its job, not only set things up?
  function doesWork(n: GraphNode): boolean {
    const b = blockOf(n);
    return b.doesWork ? b.doesWork(props(n)) : !!b.needsCode;
  }
  // The step id, lower case (GitHub does not tell ids apart by case), or '' when there is no fine one.
  function stepIdOf(n: GraphNode): string {
    if (n.type !== 'useAction') return '';
    const id = oneLine(props(n).stepId);
    return ID_RE.test(id) ? id.toLowerCase() : '';
  }

  // Give every block settings it can keep: a saved props that is not a plain object becomes {}.
  // Give every Run tests a saved language, so it does not change when the user edits the
  // command. A Run tests saved before it had a language takes it from its command.
  // Give every Use an action its settings in the shape normAction makes.
  // Changes the graph in place and returns it.
  function migrate<G>(graph: G): G {
    const nodes: unknown = graph && (graph as { nodes?: unknown }).nodes;
    for (const n of (nodes || []) as Array<Record<string, unknown> | null>) {
      if (!n || typeof n !== 'object') continue;
      if (!isObj(n.props)) n.props = {};
      const pr = n.props as Record<string, unknown>;
      if (n.type === 'useAction') {
        const { jobName, jobPermissions } = pr;
        const next: ActionProps = normAction(pr);
        if (typeof jobName === 'string') next.jobName = jobName;
        if (isObj(jobPermissions)) next.jobPermissions = jobPermissions as NonNullable<ActionProps['jobPermissions']>;
        n.props = Object.assign(next, jobSettings(pr));
        continue;
      }
      if (n.type !== 'runTests') continue;
      if ('language' in pr) continue;
      const cmd = typeof pr.command === 'string' ? pr.command : '';
      pr.language = toolOf(cmd) || 'node';
    }
    return graph;
  }

  // ---------- jobs ----------
  // Which blocks Start reaches, and how they group into jobs. A small block joins the job
  // of the block before it when that is the only block before it and it has no other block
  // after it. Otherwise it starts a job. Used by compile() and by the type checks.
  function analyze(graph: Graph): Analysis {
    const ix = index(graph);
    const starts = graph.nodes.filter((n) => blockOf(n).kind === 'start');
    const a: Analysis = { ix, starts, start: starts[0] || null, ord: order(graph, ix), reach: new Set(), publishNodes: [], publish: null, jobs: [], jobOf: dict(), loop: [], afterLoop: [] };
    if (!a.start) return a;
    const reach = a.reach, stack = [a.start.id];
    while (stack.length) {
      const id = stack.pop()!;
      // A block of an unknown type is left out, and so are the blocks after it.
      if (reach.has(id) || !known(ix.byId.get(id)!.type) || blockOf(ix.byId.get(id)!).kind === 'file') continue;
      reach.add(id);
      for (const t of ix.outs.get(id)!) stack.push(t);
    }
    // The job order counts only blocks Start reaches, so a loop that Start does not reach
    // cannot hold up the jobs. Blocks on a reached loop, and blocks after one, are left out.
    const rord = order(graph, ix, reach);
    a.loop = rord.cycle;
    a.afterLoop = rord.after;
    a.publishNodes = graph.nodes.filter((n) => isPublish(n.type) && reach.has(n.id));
    const publish = a.publish = a.publishNodes[0] || null;
    const jobs = a.jobs, jobOf = a.jobOf, start = a.start;
    const isStep = (id: string): boolean => blockOf(ix.byId.get(id)!).kind === 'step';
    // The jobs this block waits for: the job of each block before it.
    function upstream(id: string): Job[] {
      const need: Job[] = [];
      for (const p of ix.ins.get(id)!) {
        if (!reach.has(p) || p === start.id || !(p in jobOf)) continue;
        if (need.indexOf(jobOf[p]!.job) < 0) need.push(jobOf[p]!.job);
      }
      return need;
    }
    for (const id of rord.order) {
      const n = ix.byId.get(id)!;
      if (!reach.has(id) || !known(n.type)) continue;
      const b = BLOCKS[n.type];
      if (b.kind === 'start') continue;
      if (b.kind === 'jobs') {
        const r = publishOf(n.type);
        if (n !== publish || !r) continue;
        const job: PublishJobs = { id: r.jobs[0]!.id, last: r.jobs[r.jobs.length - 1]!.id, kind: 'publish', node: id, needs: upstream(id), label: r.jobs.length + ' jobs' };
        jobs.push(job);
        jobOf[id] = { job };
        continue;
      }
      const ins = ix.ins.get(id)!.filter((p) => reach.has(p));
      const p0 = ins[0];
      if (ins.length === 1 && isStep(p0!) && !opensJob(n) && !isSolo(ix.byId.get(p0!)!) && ix.outs.get(p0!)!.filter((t) => reach.has(t)).length === 1 && p0! in jobOf) {
        jobOf[id] = jobOf[p0!]!;
        (jobOf[id].job as StepsJob).steps.push(id);
        continue;
      }
      const j2: StepsJob = { kind: 'steps', head: id, steps: [id], needs: upstream(id) };
      jobs.push(j2);
      jobOf[id] = { job: j2 };
    }
    return a;
  }

  // Type checks: for each block in a job, what it needs that is not there (missing), what it
  // gives that is already there (dup), and a command that uses a language not set up (tool).
  function typeIssues(a: Analysis): Record<string, TypeCheck> {
    const out = dict<TypeCheck>();
    // The gate types after each job: the gates of the jobs it waits for, and its own. A job
    // waits only for jobs made before it, so one pass in job order is enough.
    const after = new Map<Job, Set<TypeName>>();
    const gatesIn = (j: Job): Set<TypeName> => {
      const g = new Set<TypeName>();
      for (const n of j.needs) for (const t of after.get(n) || []) g.add(t);
      return g;
    };
    for (const j of a.jobs) {
      const g = gatesIn(j);
      const gives: TypeName[] = j.kind === 'publish' ? ['published'] : j.steps.flatMap((s) => io(a.ix.byId.get(s)!).gives);
      for (const t of gives) if (TYPES[t].gate) g.add(t);
      after.set(j, g);
    }
    for (const j of a.jobs) {
      if (j.kind !== 'steps') continue;
      const avail = gatesIn(j);
      // A job after another block, not right after Start: it is a new job on a fresh machine.
      // after: the publish block it comes after, when it starts because of that.
      const ups = a.ix.ins.get(j.head)!.filter((q) => a.reach.has(q));
      const fresh = ups.some((q) => blockOf(a.ix.byId.get(q)!).kind !== 'start');
      const up = ups.length === 1 ? blockOf(a.ix.byId.get(ups[0]!)!) : null, headNode = a.ix.byId.get(j.head)!;
      const afterBig = up && (up.kind === 'jobs' || isSolo(a.ix.byId.get(ups[0]!)!)) ? { after: up.title } : {};
      for (const s of j.steps) {
        const n = a.ix.byId.get(s)!, x = io(n), p = props(n);
        const missing = x.needs.filter((t) => !avail.has(t));
        const dup = x.gives.filter((t) => !TYPES[t].gate && avail.has(t));
        const cmd = n.type === 'runTests' ? testCmd(p) : n.type === 'runCommand' ? p.command : n.type === 'checkCode' ? checkCmd(p) : '';
        const word = toolOf(cmd), tool = word === 'rust' ? '' : word;
        out[s] = { needs: x.needs, gives: x.gives, missing, dup, fresh: fresh || (s !== j.head && opensJob(headNode)), ...(s !== j.head && opensJob(headNode) ? { after: blockOf(headNode).title } : afterBig), tool: tool && !avail.has(tool) && !missing.length ? tool : '' };
        for (const t of x.gives) avail.add(t);
      }
    }
    for (const j of a.jobs) {
      if (j.kind !== 'publish') continue;
      // Its jobs set up all they need, but they wait for every test of the workflow.
      const holds = Object.keys(a.jobOf).map((id) => a.ix.byId.get(id)!), lateIds = gateIssues(a).map((id) => a.ix.byId.get(id)!);
      const gate = (list: GraphNode[]): TypeName[] => (['tested', 'checked'] as TypeName[]).filter((t) => list.some((n) => io(n).gives.includes(t)));
      out[j.node] = { needs: gate(holds), gives: ['published'], missing: gate(lateIds), dup: [], fresh: false, tool: '' };
    }
    return out;
  }
  // files and image are kept outside the machine of a job, so any job above will do.
  function missingText(ts: TypeName[], fresh?: boolean, after?: string): string {
    const from: string[] = [];
    for (const x of ts) if (from.indexOf(TYPES[x].from) < 0) from.push(TYPES[x].from);
    return 'Needs ' + longList(ts) + '. Add ' + from.join(', then ') + ' above it' + (!fresh || ts.every((t) => t === 'files' || t === 'image') ? '.' : after ? freshAfter(after) : FRESH_SPLIT);
  }
  function issueText(t: TypeCheck): string {
    if (t.missing.length) return missingText(t.missing, t.fresh, t.after);
    if (t.dup.length) return 'Gives ' + longList(t.dup) + ', but a block above already did. Remove one.';
    return '';
  }

  // The inputs of the by-hand trigger that a publish block adds, and the type of each value:
  // a boolean input gives true or false, a number input a number, the others text.
  interface Inputs { names: string[]; types: Record<string, ValueType> }
  const INPUTS = new Map<string, Inputs>(Object.values(PUBLISH).map((r) => {
    const got: Inputs = { names: [], types: dict<ValueType>() };
    for (const part of r.dispatchInputs.split(/\n(?=[A-Za-z_])/)) {
      const m = /^([A-Za-z_][\w-]*):/.exec(part);
      if (!m) continue;
      const name = m[1]!.toLowerCase(), ty = (/^\s+type:\s*['"]?(\w+)/m.exec(part) || [])[1];
      got.names.push(name);
      got.types[name] = ty === 'boolean' ? 'bool' : ty === 'number' ? 'num' : 'str';
    }
    return [r.type, got];
  }));

  // The publish block must come after every test: each block in a job that counts as a test must
  // be above it. Returns the tests that are after it or beside it.
  function gateIssues(a: Analysis): string[] {
    if (!a.publish) return [];
    const above = new Set<string>(), stack = a.ix.ins.get(a.publish.id)!.slice();
    while (stack.length) {
      const id = stack.pop()!;
      if (above.has(id) || !a.reach.has(id)) continue;
      above.add(id);
      for (const t of a.ix.ins.get(id)!) stack.push(t);
    }
    return Object.keys(a.jobOf).filter((id) => !above.has(id) && holdsPublish(a.ix.byId.get(id)!));
  }
  // Is some test above the publish block?
  function testedBefore(a: Analysis): boolean {
    const tests = Object.keys(a.jobOf).filter((id) => holdsPublish(a.ix.byId.get(id)!)).length;
    return !!a.publish && tests > gateIssues(a).length;
  }
  // The blocks after the publish block.
  function belowPublish(a: Analysis): Set<string> {
    const below = new Set<string>(), st = a.publish ? a.ix.outs.get(a.publish.id)!.slice() : [];
    while (st.length) {
      const b = st.pop()!;
      if (below.has(b)) continue;
      below.add(b);
      for (const x of a.ix.outs.get(b)!) st.push(x);
    }
    return below;
  }
  // A block's title with what tells it apart from others like it: 'Run tests (Test 2, npm test)'.
  function nameOf(n: GraphNode, job?: string): string {
    // A setting that looks like a secret is in no message.
    const p = props(n), about = secretHints({ nodes: [n], edges: [] }).length ? '' : n.type === 'useAction' ? actionName(p as ActionProps) : blockOf(n).summary(p);
    const more = [...new Set([job ?? '', about])].filter(Boolean).join(', ');
    return blockOf(n).title + (more ? ' (' + (more.length > 60 ? more.slice(0, 59) + '\u2026' : more) + ')' : '');
  }
  // What to do about the test `id`, which the publish block does not wait for.
  function orderText(a: Analysis, id: string, below: ReadonlySet<string>): string {
    const n = a.ix.byId.get(id)!, title = gateText(blockOf(a.publish!).title, countsAsTest(n)), job = a.jobOf[id]!.job;
    const guess = n.type === 'runCommand' && props(n).isTest === undefined ? ' This command looks like a test. If it is not one, untick "This runs the tests" in its settings.' : '';
    if (below.has(id)) return title + '. Put ' + nameOf(n, job.label) + ' above it.' + guess;
    // A line from the middle of a job would split it, so the line starts at the last block of the job.
    const last = job.kind === 'steps' ? a.ix.byId.get(job.steps[job.steps.length - 1]!)! : n;
    return title + '. ' + (testedBefore(a) ? 'Also join ' : 'Join ') + nameOf(last, job.label) + ' to it.' + guess;
  }
  // The title of the publish block that adds the by-hand trigger to a Start with that box not
  // ticked, or ''. The file then has workflow_dispatch all the same.
  function manualBy(graph: Graph): string {
    const a = analyze(graph);
    return a.start && a.publish && !props(a.start).onManual ? blockOf(a.publish).title : '';
  }

  // The workflow file name, when the publish block brings a file of its own with that name. '' otherwise.
  function fileClash(a: Analysis): string {
    const r = a.publish && publishOf(a.publish.type);
    if (!r || !a.start) return '';
    const name = oneLine(props(a.start).fileName);
    return r.files.some((f) => f.path === '.github/workflows/' + name) ? name : '';
  }
  // Why a graph with these publish blocks has one too many: two of the same, or two registries.
  function oneWhy(types: string[]): string {
    return types.every((t) => t === types[0]) ? oneText(blockFor(types[0]).title) : PUBLISH_ONE;
  }
  // Why a new block of `type` would be one publish block too many, or ''. It counts every block
  // on the canvas, also one that is not joined to Start yet.
  function publishOnce(graph: Graph, type: string): string {
    const there = graph.nodes.map((n) => n.type).filter(isPublish);
    if (type === 'dependabot' && graph.nodes.some((n) => n.type === type)) return FILE_ONCE;
    return isPublish(type) && there.length ? oneWhy([...there, type]) : '';
  }

  // Hard errors of a graph, one key per block and per problem (and per type for type errors),
  // so two graphs can be compared: a change is bad only when it adds a key.
  interface HardKey { id: string; kind: string; type: string }
  interface HardInfo { a: Analysis; t: Record<string, TypeCheck>; keys: Map<string, HardKey> }
  function hardInfo(graph: Graph): HardInfo {
    const a = analyze(graph), t = typeIssues(a), keys = new Map<string, HardKey>();
    const add = (id: string, kind: string, type?: string): void => { keys.set(id + ':' + kind + (type ? ':' + type : ''), { id, kind, type: type || '' }); };
    for (const id of Object.keys(t)) {
      // The tests a publish block waits for have keys of their own, below.
      if (id === a.publish?.id) continue;
      for (const x of t[id]!.missing) add(id, 'm', x);
      for (const x of t[id]!.dup) add(id, 'd', x);
    }
    // A test below the publish block gets its own key, so moving one there from beside it counts
    // as a new problem.
    const below = belowPublish(a);
    for (const id of gateIssues(a)) add(id, below.has(id) ? 'gatebelow' : 'gate');
    if (a.publishNodes.length > 1) for (const n of a.publishNodes) add(n.id, 'publish2');
    if (fileClash(a)) add(a.start!.id, 'publishfile');
    // Two steps with one id in a job: each of them gets a key.
    for (const j of a.jobs) {
      if (j.kind !== 'steps') continue;
      const c = new Map<string, number>();
      for (const s of j.steps) { const x = stepIdOf(a.ix.byId.get(s)!); if (x) c.set(x, (c.get(x) || 0) + 1); }
      for (const s of j.steps) { const x = stepIdOf(a.ix.byId.get(s)!); if (x && c.get(x)! > 1) add(s, 'sid', x); }
    }
    for (const id of a.loop) add(id, 'loop');
    for (const id of a.afterLoop) add(id, 'afterloop');
    return { a, t, keys };
  }
  // The first hard error a change brings that the graph did not have, as
  // '<Block title>: <reason>', or '' when there is none. Only the new problems are named.
  // opts.add: the change is a new block '__new' (canAdd wording).
  // opts.publishHook: the change hooks up a publish block; it may leave tests beside it (not
  // below it) while some test is already above it (the other lines can be drawn next).
  // opts.found: when given, gets the reported block's id and problem kind.
  interface NewErrorOpts { add?: boolean; publishHook?: boolean; found?: { id?: string; kind?: string } }
  function newError(before: HardInfo, graph: Graph, opts: NewErrorOpts = {}): string {
    const after = hardInfo(graph);
    // Types that a block needed before and gets now.
    const fixed = new Set<string>();
    for (const [k, e] of before.keys) if (e.kind === 'm' && !after.keys.has(k)) fixed.add(e.type);
    const fresh: HardKey[] = [];
    for (const [k, e] of after.keys) {
      if (before.keys.has(k)) continue;
      // A block below now gives a type twice because the change gives it higher up, where a
      // block needed it: that is a fix. The message then tells the user to remove the lower one.
      if (e.kind === 'd' && e.id !== '__new' && fixed.has(e.type)) continue;
      // A test below the publish block ('gatebelow') is never let through.
      if (e.kind === 'gate' && opts.publishHook && testedBefore(after.a)) continue;
      fresh.push(e);
    }
    if (!fresh.length) return '';
    // Report one block: the one with the most serious new problem; on a tie the new block,
    // else the first.
    const RANK: Readonly<Record<string, number>> = { publish2: 0, publishfile: 0, loop: 1, afterloop: 2, gatebelow: 3, gate: 3, m: 4, d: 5, sid: 6 };
    const best = fresh.slice().sort((x, y) =>
      RANK[x.kind]! - RANK[y.kind]! || Number(y.id === '__new') - Number(x.id === '__new') || fresh.indexOf(x) - fresh.indexOf(y))[0]!;
    const id = best.id;
    const mine = fresh.filter((e) => e.id === id);
    const kinds = (k: string): string[] => mine.filter((e) => e.kind === k).map((e) => e.type);
    const n = after.a.ix.byId.get(id)!, ty: Partial<TypeCheck> = (id in after.t ? after.t[id] : undefined) || {}, isNew = id === '__new';
    const publish = after.a.publish ? blockOf(after.a.publish).title : '';
    let text = '';
    if (opts.found) { opts.found.id = id; opts.found.kind = best.kind; }
    if (kinds('publish2').length) text = oneWhy(after.a.publishNodes.map((o) => o.type));
    else if (kinds('publishfile').length) text = publish + ' brings its own ' + fileClash(after.a) + '. Pick another file name first.';
    else if (kinds('loop').length) text = 'It is part of a loop. Fix the loop first.';
    else if (kinds('afterloop').length) text = 'It runs after a loop. Fix the loop first.';
    else if (kinds('gate').length || kinds('gatebelow').length) {
      // With one Run tests its title is enough.
      const tests = Object.keys(after.a.jobOf).filter((x) => holdsPublish(after.a.ix.byId.get(x)!)).length;
      const name = n.type === 'runTests' && tests < 2 ? blockOf(n).title : nameOf(n);
      text = gateText(publish, countsAsTest(n)) + (isNew ? ', so ' + blockOf(n).title + ' cannot go after it or beside it.'
        : opts.add ? '. Add it below ' + name + ' instead.'
          : best.kind === 'gate' ? '. Join it below ' + name + ' instead.' : ', so ' + name + ' cannot run after it.');
    } else if (kinds('m').length) {
      text = opts.add && !isNew
        ? 'Adding it here would split the job, so this block would lose ' + longList(kinds('m') as TypeName[]) + '.'
        : missingText(kinds('m') as TypeName[], ty.fresh, ty.after);
    } else if (kinds('d').length) {
      text = opts.add && !isNew
        ? 'Adding it here gives ' + longList(kinds('d') as TypeName[]) + ' twice: this block below already gives it.'
        : 'A block above already gives ' + longList(kinds('d') as TypeName[]) + '.';
    } else if (kinds('sid').length) {
      text = SID_TEXT + ' (' + kinds('sid')[0] + ').';
    }
    return blockOf(n).title + ': ' + text;
  }

  // Blocks on a loop anywhere, and blocks that Start reaches after a loop.
  function loopBlocks(graph: Graph, ix: GraphIndex): Set<string> {
    return new Set(order(graph, ix).cycle.concat(analyze(graph).afterLoop));
  }
  // Can a line go from block `from` to block `to`? '' when it can, else the reason.
  function canConnect(graph: Graph, from: string, to: string): string {
    const ix = index(graph), a = ix.byId.get(from), b = ix.byId.get(to);
    if (!a || !b) return 'That block is not there any more.';
    if (blockOf(b).kind === 'start') return 'Nothing can run before Start.';
    for (const n of [a, b]) if (blockOf(n).kind === 'file') return blockOf(n).title + ': ' + FILE_LINE;
    if (graph.edges.some((e) => e.from === from && e.to === to)) return 'These blocks are already joined.';
    if (wouldLoop(graph, from, to)) return 'That would make a loop.';
    if (loopBlocks(graph, ix).has(from)) return blockOf(a).title + ': It is part of a loop or runs after one. Fix the loop first.';
    // Types and other hard errors: the new line must not bring a problem that was not there.
    const before = hardInfo(graph), found: { id?: string; kind?: string } = {};
    let why = newError(before, { nodes: graph.nodes, edges: graph.edges.concat([{ from, to }]) }, { publishHook: isPublish(b.type), found });
    // Say that the line splits the job only when that is why the block lost a type: it was
    // below `from` in the job of `from`.
    const job = from in before.a.jobOf ? before.a.jobOf[from]!.job : null;
    if (why && found.kind === 'm' && blockOf(a).kind === 'step' && ix.outs.get(from)!.length && job && job.kind === 'steps' &&
        job.steps.indexOf(found.id!) > job.steps.indexOf(from)) {
      why = blockOf(a).title + ' already leads to a block, so a second line would split its job. ' + why;
    }
    return why;
  }
  // Can a new block of `type` go right after block `after`? '' when it can, else the reason.
  function canAdd(graph: Graph, type: string, after: string, extra?: Record<string, unknown>): string {
    if (!known(type)) return unknownText(type);
    const n: GraphNode = { id: '__new', type, x: 0, y: 0, props: extra || {} };
    if (BLOCKS[type].kind === 'start') return '';
    const once = publishOnce(graph, type);
    if (once || BLOCKS[type].kind === 'file') return once;
    const ix = index(graph), p = ix.byId.get(after);
    if (p && loopBlocks(graph, ix).has(after)) return blockOf(p).title + ': It is part of a loop or runs after one. Fix the loop first.';
    const why = newError(hardInfo(graph), insertAfter(graph, n, after), { add: true, publishHook: isPublish(type) });
    // Between Start and the rest, a publish block would run first and hold up every other job.
    if (!why && isPublish(type) && p && blockOf(p).kind === 'start' && ix.outs.get(after)!.length === 1) {
      return BLOCKS[type].title + ': It would run before all other blocks. Add it after the last one instead.';
    }
    return why;
  }

  // The language a block says its job uses, or ''. Rust has no setup block: a cargo command or an
  // action for Rust shows it.
  function langOf(n: GraphNode): Lang | '' {
    const p = props(n);
    if (n.type === 'runTests') return p.language === 'rust' ? 'rust' : '';
    if (n.type === 'runCommand') return toolOf(p.command) === 'rust' ? 'rust' : '';
    if (n.type === 'checkCode') return p.language ?? '';
    if (n.type === 'useAction') return /\brust\b/i.test(actionRef(p as ActionProps).action) ? 'rust' : '';
    return SETUP_LANG[n.type] ?? '';
  }
  // The language when no block above says one: the one of the registry the workflow publishes to.
  function usualLang(graph: Graph): Lang {
    for (const n of graph.nodes) { const r = publishOf(n.type); if (r) return r.lang; }
    return 'node';
  }
  // The language of the job of `fromId` (the nearest block that says one wins), for a new
  // Run tests that goes right after `fromId`. The walk stops where the job starts: where lines
  // split or meet, or after a big block.
  function suggestLang(graph: Graph, fromId: string): Lang {
    const ix = index(graph);
    const first = ix.byId.get(fromId), usual = usualLang(graph);
    // With 2 or more lines out, the new block starts a branch of its own: a new job.
    if (!first || blockOf(first).kind !== 'step' || ix.outs.get(fromId)!.length > 1) return usual;
    // A block that Start reaches: walk up its job, as compile() builds it.
    const a = analyze(graph), job = fromId in a.jobOf ? a.jobOf[fromId]!.job : null;
    if (job) {
      const steps = job.kind === 'steps' ? job.steps : [];
      for (let i = steps.indexOf(fromId); i >= 0; i--) {
        const lang = langOf(ix.byId.get(steps[i]!)!);
        if (lang) return lang;
      }
      return usual;
    }
    if (a.reach.has(fromId)) return usual;
    // A loose block: walk up its own chain.
    let id: string | undefined = fromId, guard = 0;
    while (id && guard++ < 200) {
      const n = ix.byId.get(id);
      if (!n) break;
      const lang = langOf(n);
      if (lang) return lang;
      if (blockOf(n).kind !== 'step' || ix.ins.get(id)!.length !== 1) break;
      const up: string = ix.ins.get(id)![0]!;
      const un = ix.byId.get(up);
      if (!un || blockOf(un).kind !== 'step' || ix.outs.get(up)!.length !== 1) break;
      id = up;
    }
    return usual;
  }
  // The settings a new block of `type` starts with when it is added right after block
  // `afterId` (or on its own when afterId is not given). A new Run tests takes the language
  // of its job, or the one of the publish block, or Node.js. Adding a block and showing its code before it is added
  // both use this, so the code shown is the code a click adds.
  function newProps(graph: Graph, type: string, afterId?: string | null): Record<string, unknown> {
    if (isMore(type)) {
      const a = analyze(graph), saves = graph.nodes.filter((n) => n.type === 'saveFiles' && !artifactIssue(oneLine(props(n).artifact)));
      return moreNewProps(type, afterId ? suggestLang(graph, afterId) : usualLang(graph), oneLine(saves.filter((n) => a.reach.has(n.id)).concat(saves).map((n) => props(n).artifact)[0]));
    }
    if (type !== 'runTests') return {};
    return { language: afterId ? suggestLang(graph, afterId) : usualLang(graph) };
  }

  // ---------- compile ----------
  function compile(graph: Graph): CompileResult {
    const problems: Problem[] = [];
    const problem = (level: Problem['level'], text: string, node?: string | null, code?: ProblemCode): void => { problems.push({ level, text, node: node || null, ...(code ? { code } : {}) }); };

    const a = analyze(graph), ix = a.ix, starts = a.starts;
    for (const n of graph.nodes) if (!known(n.type)) problem('error', unknownText(n.type), n.id);
    if (!starts.length) {
      problem('error', 'Add a Start block: it says when the workflow runs.');
      return { problems, files: [], jobOf: dict(), heads: dict(), types: dict(), jobs: [], spans: dict() };
    }
    if (starts.length > 1) for (const n of starts.slice(1)) problem('error', 'Use one Start block. Remove this one.', n.id);
    const start = starts[0]!, sp = props(start) as StartProps;

    const ord = a.ord, reach = a.reach;
    for (const id of ord.cycle) problem('error', 'This block is part of a loop. Remove one of the lines.', id);
    for (const id of a.afterLoop) problem('warn', 'Runs after a loop, so it is left out. Fix the loop above first.', id);

    // Blocks that Start reaches. The rest are left out of the file.
    for (const n of graph.nodes) {
      if (!reach.has(n.id) && known(n.type) && BLOCKS[n.type].kind !== 'start' && BLOCKS[n.type].kind !== 'file') problem('warn', 'Not joined to Start, so it is left out. Draw a line to it from a block above.', n.id);
    }
    const publish = a.publish, reg = publish ? publishOf(publish.type) : null;
    for (const n of a.publishNodes.slice(1)) problem('error', oneWhy([publish!.type, n.type]), n.id);
    // Their texts name jobs, so they are filled in when the jobs have their names.
    const unordered = gateIssues(a).map((id): Problem & { node: string } => ({ level: 'error', text: '', node: id, code: 'publish-order' }));
    problems.push(...unordered);
    for (const h of secretHints(graph)) {
      problem('error', 'This looks like ' + h.what + '. Do not put it in the file. Save it as a secret on GitHub and use ${{ secrets.NAME }} here.', h.node, 'secret');
    }

    // ---- events ----
    const fileName = oneLine(sp.fileName);
    if (!/^[A-Za-z0-9._-]+\.ya?ml$/.test(fileName)) problem('error', 'File name: use letters, digits, dots, dashes or underscores, ending in .yml.', start.id);
    const branches = list(oneLine(sp.branches)), tags = list(oneLine(sp.tags)), paths = list(oneLine(sp.paths));
    if (fileClash(a)) problem('error', 'File name: ' + reg!.title + ' brings its own ' + fileName + '. Pick another name.', start.id);
    // Pattern checks: one message per kind of problem, naming the first pattern that has it.
    const refs = (sp.onPush ? branches : []).concat(sp.onTag ? tags : []);
    const found: Partial<Record<string, string>> = {};
    const pats: Array<[string, boolean]> = refs.map((x): [string, boolean] => [x, true])
      .concat((sp.onPush || sp.onTag ? paths : []).map((x): [string, boolean] => [x, false]));
    for (const [x, isRef] of pats) { const k = globIssue(x, isRef); if (k && !found[k]) found[k] = x; }
    if (found.expr) problem('warn', 'Branch, tag and file patterns cannot use ${{ }}.', start.id);
    if (found.ref) problem('warn', 'Branch and tag names cannot hold spaces, :, ~, ^ or \\, start with /, or end with / or a dot. Check "' + found.ref + '".', start.id);
    if (found.glob) problem('warn', 'The pattern "' + found.glob + '" uses [ ], ?, + or ! the wrong way.', start.id);
    if (found.dot) problem('warn', 'File patterns start at the top of your repository, so they cannot start with ./ or ../. Check "' + found.dot + '".', start.id);
    // GitHub's rule for branches, tags and files.
    const onlyNot = (xs: string[]): boolean => xs.length > 0 && xs.every((x) => x.startsWith('!'));
    const noPlus = (label: string): void => problem('error', label + ': add a pattern without ! first, such as **. GitHub needs at least one.', start.id);
    if (sp.onPush && onlyNot(branches)) noPlus('Branches');
    if (sp.onTag && onlyNot(tags)) noPlus('Tag pattern');
    if (oneLine(sp.workflowName).indexOf('${{') >= 0) problem('warn', 'Workflow name: ${{ }} does not work here.', start.id);
    if (sp.onPush && !branches.length) problem('error', 'Add at least one branch, or untick the push trigger.', start.id);
    if (sp.onTag && !tags.length) problem('error', 'Add a tag pattern, or untick the tag trigger.', start.id);
    let manual = !!sp.onManual;
    if (publish && reg) {
      if (!manual) { manual = true; problem('info', reg.title + ' adds the by-hand trigger with a dry run box: its jobs use it.', publish.id); }
      if (paths.length) {
        for (const p of reg.pushPaths) if (paths.indexOf(p) < 0) paths.push(p);
      }
      if (!sp.onPush) problem('warn', reg.title + ' publishes on a push to your default branch. With no push trigger it only runs by hand.', publish.id, 'no-publish-event');
      if (sp.onTag) problem('warn', 'A pushed tag does not publish: ' + reg.title + ' runs only on your default branch.', start.id, 'no-publish-event');
      if (sp.onPush && branches.length && !onlyNot(branches) && !Object.keys(found).length) {
        const main = sp.defaultBranch, plain = branches.filter(isPlain);
        if (main) {
          if (matchList(branches, main) === false) problem('warn', 'No push can publish: ' + reg.title + ' runs only on your default branch, ' + main + ', and Branches does not have it.', start.id, 'no-publish-event');
        } else if (BRANCHES.every((b) => matchList(branches, b) === false)) {
          // Any plain name can be the default branch: only the user knows.
          if (plain.length) problem('info', reg.title + ' runs only on your default branch. Check that it is in Branches: ' + plain.slice(0, 4).join(', ') + '.', start.id, 'no-publish-event');
          else problem('warn', reg.title + ' runs only on your default branch, such as main. Add it to Branches, or no push publishes.', start.id, 'no-publish-event');
        }
      }
    }
    if ((sp.onPush || sp.onTag) && onlyNot(paths)) noPlus('Only when these files change');
    if (paths.length && sp.onTag) problem('info', 'The file list is not checked for tag pushes: every matching tag runs the workflow.', start.id);
    const timed = !!sp.onSchedule, cron = timed ? cronIssue(oneLine(sp.cron)) : null;
    if (cron?.text) problem(cron.soft ? 'warn' : 'error', cron.text, start.id);
    if (!sp.onPush && !sp.onTag && !sp.onPR && !manual && !timed) problem('error', 'Pick at least one trigger.', start.id);
    if (!sp.onPR && !(sp.onPush && branches.includes('**')) && Object.keys(a.jobOf).some((id) => countsAsTest(ix.byId.get(id)!))) {
      problem('info', 'Pull requests do not run your tests. Tick On a pull request to test a change before you merge it.', start.id);
    }

    const on: string[] = [];
    if (sp.onPush || sp.onTag) {
      on.push('  push:');
      if (sp.onPush && branches.length) on.push('    branches: ' + flowList(branches));
      if (sp.onTag && tags.length) on.push('    tags: ' + flowList(tags));
      if (paths.length) on.push('    paths: ' + flowList(paths));
    }
    if (sp.onPR) on.push('  pull_request:');
    if (manual) {
      on.push('  workflow_dispatch:');
      if (reg) on.push('    inputs:', pad(reg.dispatchInputs, 6));
    }
    if (timed) on.push('  schedule:', '    - cron: ' + q(sp.cron));

    // ---- jobs ----
    const jobs = a.jobs, jobOf = a.jobOf, types = typeIssues(a);
    const added = reg ? INPUTS.get(reg.type)! : null, inputs = added && added.names, inputTypes = added ? added.types : {};
    const stepWhere: Where = { ctx: STEP_CTX, inputs, inputTypes, step: true };
    const runWhere: Where = { ctx: STEP_CTX, inputs, inputTypes, step: true, run: true };
    const nameWhere: Where = { ctx: JOB_NAME_CTX, inputs, inputTypes, use: reg ? 'github, vars or inputs' : 'github or vars' };
    const lastId = (j: Job): string => (j.kind === 'publish' ? j.last : j.id!);
    const takenIds = new Set<string>();
    if (reg) for (const j of reg.jobs) takenIds.add(j.id);
    // Names and ids for step jobs, now that each job knows its steps.
    let count = 0;
    const usedNames = new Set<string>();
    for (const j of jobs) {
      if (j.kind !== 'steps') continue;
      count++;
      const head = props(ix.byId.get(j.head)!);
      let name = oneLine(head.jobName);
      const addTo = (id: string): Add => (level, text, code) => problem(level, text, id, code);
      addExpr(addTo(j.head), 'Job name', exprIssue(name, nameWhere), nameWhere);
      if (!name) {
        const stepTypes = j.steps.map((s) => ix.byId.get(s)!.type);
        const cmd = j.steps.filter((s) => ix.byId.get(s)!.type === 'runCommand')[0], first = blockOf(ix.byId.get(j.head)!) as Partial<BlockDef>;
        // A step name may use a ${{ }} that does not work in a job name, such as runner.os.
        const cmdName = cmd ? oneLine(props(ix.byId.get(cmd)!).name) : '';
        name = first.opens ? first.job! : stepTypes.indexOf('runTests') >= 0 ? 'Test' : (!exprIssue(cmdName, nameWhere).level && cmdName) || j.steps.map((s) => (blockOf(ix.byId.get(s)!) as Partial<BlockDef>).job).find(Boolean) || 'Job ' + count;
      }
      if (usedNames.has(name)) { let n2 = 2; while (usedNames.has(name + ' ' + n2)) n2++; name = name + ' ' + n2; }
      usedNames.add(name);
      const base = slug(name), idWith = (end: string): string => (base.length + end.length > MAX_ID ? base.slice(0, MAX_ID - end.length).replace(/-+$/, '') : base) + end;
      let jid = idWith(''), k = 2;
      while (takenIds.has(jid)) jid = idWith('-' + k++);
      takenIds.add(jid);
      j.id = jid; j.name = name; j.label = name;
      // Checks for this job.
      if (!j.steps.some((s) => doesWork(ix.byId.get(s)!))) {
        problem('warn', 'Job "' + name + '" only sets things up and runs nothing. Add Run tests or Run a command after it.', j.steps[j.steps.length - 1]);
      }
      const idCount = new Map<string, number>();
      for (const s of j.steps) { const x = stepIdOf(ix.byId.get(s)!); if (x) idCount.set(x, (idCount.get(x) || 0) + 1); }
      // The steps above, with their ids, so ${{ steps.<id>.outputs.<name> }} can be checked.
      const above = dict<string[] | null>();
      const stepW: Where = { ...stepWhere, steps: above }, runW: Where = { ...runWhere, steps: above };
      for (const s of j.steps) {
        const sn = ix.byId.get(s)!, t = sn.type as BlockType;
        const sp2 = props(sn);
        const ty = s in types ? types[s] : undefined;
        if (ty && (ty.missing.length || ty.dup.length)) problem('error', issueText(ty), s);
        else if (ty && ty.tool) problem('warn', 'The command uses ' + LANG_NAME[ty.tool] + ', but no block above it in this job sets up ' + LANG_NAME[ty.tool] + '.', s);
        if (t === 'runCommand' && !clean(sp2.command).trim()) problem('error', 'Add a command.', s);
        if (t === 'useAction') {
          const sid = stepIdOf(sn);
          if (sid && idCount.get(sid)! > 1) problem('error', SID_TEXT + ' (' + oneLine(sp2.stepId) + ').', s);
          actionChecks(sp2 as ActionProps, addTo(s), stepW);
        }
        const lang = SETUP_LANG[t], version = oneLine(sp2.version);
        if (lang && !version) problem('warn', 'Add a version, or the step installs nothing you chose.', s);
        else if (lang && !versionOk(lang, version)) problem('warn', 'This does not look like a ' + LANG_NAME[lang] + ' version. Use one like ' + VERSION_LIKE[lang] + '.', s);
        const more = sp2.jobPermissions, moreIssue = more ? permissionIssue(more) : '';
        if (moreIssue) problem('error', moreIssue, s);
        else if (more && s !== j.head && Object.keys(more).length) problem('info', 'Its job permissions are not used: the job starts at ' + blockOf(ix.byId.get(j.head)!).title + '. Set them there.', s);
        if (s === j.head) settingChecks(sp2, { inputs, inputTypes }, !!sp.onPR && !j.steps.some((o) => (blockOf(ix.byId.get(o)!) as Partial<BlockDef>).cond), addTo(s));
        else if (oneLine(sp2.jobEnvironment) || oneLine(sp2.jobIf) || Object.keys(sp2.jobEnv ?? {}).length) problem('info', 'Its job settings are not used: the job starts at ' + blockOf(ix.byId.get(j.head)!).title + '. Set them there.', s);
        for (const f of BLOCKS[t].fields) {
          const v = (sp2 as Record<string, unknown>)[f.key];
          if (typeof v !== 'string' || (f.only && !f.only.is.includes(String((sp2 as Record<string, unknown>)[f.only.key])))) continue;
          // The command of Run tests and Run a command is a shell script.
          const w = f.key === 'command' ? runW : stepW, issue = exprIssue(v, w);
          addExpr(addTo(s), f.label, issue, w);
          if (issue.unsafe) problem('warn', f.label + UNSAFE_TEXT, s);
        }
        const sid2 = stepIdOf(sn);
        if (sid2 && !(sid2 in above)) {
          const meta = sp2.meta;
          above[sid2] = meta ? Object.keys(meta.outputs).map((o) => o.toLowerCase()) : null;
        }
      }
    }
    // ---- the blocks of more-blocks.ts, and the settings of jobs ----
    const views = new Map<Job, View>(), partOf = (id: string): Part => { const n = ix.byId.get(id)!; return { id, type: n.type, p: props(n), b: BLOCKS[n.type as BlockType] }; };
    for (const j of jobs) {
      const v: View = { parts: j.kind === 'steps' ? j.steps.map(partOf) : [], above: new Set() };
      for (const n of j.needs) { v.above.add(views.get(n)!); for (const x of views.get(n)!.above) v.above.add(x); }
      views.set(j, v);
    }
    const jobOfView = new Map([...views].map(([j, v]) => [v, j]));
    // What the steps of a block must know about the jobs above it.
    const infoOf = (v: View, part: Part): StepInfo => {
      const image = imageAbove(v)[0], from = image && (jobOfView.get(image.view) as StepsJob), saved = savedAbove(v, oneLine(part.type === 'githubRelease' ? part.p.attach : part.p.artifact));
      const out = from && 'needs.' + from.id + '.outputs.';
      return { ...(image ? { image: { ref: '${{ ' + out + 'name }}@${{ ' + out + 'digest }}', registry: image.part.p.registry! } } : {}), many: !!saved && !!matrixOf(saved.view), inMatrix: !!matrixOf(v) };
    };
    const yamlOf = (v: View, part: Part, p: AnyProps = part.p): string => BLOCKS[part.type as BlockType].step!(p, infoOf(v, part));
    const extras = new Map([...views].filter(([j]) => j.kind === 'steps').map(([j, v]) => [j, jobExtra(v.parts, v.parts.some((x) => x.type === 'scanImage' || x.type === 'signImage') ? imageAbove(v)[0]?.part.p.registry ?? '' : '', timed)]));
    const sums: Record<string, string> = dict(), adds: NonNullable<CompileResult['adds']> = dict();
    for (const [j, x] of extras) if (Object.keys(x.perms).length) adds[(j as StepsJob).head] = x.perms;
    if (sp.onSchedule || [...views.values()].some((v) => v.parts.some((x) => isMore(x.type)))) {
      moreChecks({
        views: [...views.values()], start: sp, startId: start.id, add: problem, versionOk, pinned: (action) => own(DATA.actions, action),
        publish: reg ? { title: reg.title, saved: reg.jobs.flatMap((x) => Array.from(x.body.matchAll(/upload-artifact@[^\n]*\n(?:[^\n]*\n){0,3}?\s+name: (\S+)/g), (m) => m[1]!.toLowerCase())) } : null,
        gates: [...views.values()].flatMap((v) => v.parts.filter((x) => holdsPublish(ix.byId.get(x.id)!)).map((x) => ({ id: x.id, name: nameOf(ix.byId.get(x.id)!), view: v }))),
        yaml: (part) => yamlOf([...views.values()].find((v) => v.parts.includes(part))!, part),
      });
      for (const [j, x] of extras) {
        if (![...views.get(j)!.parts].some((o) => yamlOf(views.get(j)!, o))) problem('error', 'This job has no steps. Add a block that runs something after it.', (j as StepsJob).head);
        for (const id of x.versions.keys()) {
          sums[id] = 'Each version of the list';
          problem('info', 'Its version comes from Run on many versions. The one in its settings is not used.', id);
        }
      }
    }
    const under = belowPublish(a);
    for (const p of unordered) p.text = orderText(a, p.node, under);
    // Does a job wait for the publish jobs, directly or through other jobs? A job waits only for
    // jobs made before it, so one pass in job order is enough.
    const afterPublish = new Set<Job>();
    for (const j of jobs) if (j.needs.some((n) => n.kind === 'publish' || afterPublish.has(n))) afterPublish.add(j);
    for (const j of jobs) {
      if (reg && j.kind === 'steps' && afterPublish.has(j) && ix.byId.get(j.head)!.type !== 'notify') {
        problem('info', 'This job runs only when ' + reg.title + ' really ' + reg.did + ': a merge with a new version, or a run by hand with dry run unticked.', j.head);
      }
    }

    // A guide that looks for the last good run of the workflow counts a version as new again when
    // another job of the same run failed. The jobs the block waits for passed before it ran.
    const pubJob = jobs.find((j) => j.kind === 'publish');
    if (reg && reg.lastGoodRun && sp.onPush && pubJob) {
      const before = new Set<Job>([pubJob]);
      for (const j of before) for (const n of j.needs) before.add(n);
      for (const j of jobs) {
        // A message about a failure runs only when the run failed already.
        if (j.kind === 'steps' && !before.has(j) && ix.byId.get(j.head)!.type !== 'notify') {
          problem('warn', 'If this job fails, the same version can be ' + reg.did + ' again on the next push. Put this job above ' + reg.title + ', or in another workflow.', j.head);
        }
      }
    }

    // out holds one line per item. spans[id]: the line ranges each block made, so the editor
    // can show a block's own code. The first block of a job also holds the job's own lines
    // (its name, runs-on, steps:): step is then where its step starts.
    const out: string[] = [], spans = dict<Span[]>(), mainPath = '.github/workflows/' + (fileName || 'workflow.yml');
    const emit = (...items: unknown[]): void => {
      for (const it of items) for (const l of String(it).split('\n')) out.push(l);
    };
    const span = (id: string, from: number, step?: number): void => {
      const s: Span = { file: mainPath, from, to: out.length };
      if (step != null) s.step = step;
      (spans[id] = spans[id] || []).push(s);
    };
    emit('name: ' + q(oneLine(sp.workflowName) || 'Workflow'));
    span(start.id, 0);
    emit('');
    emit('# Put this file at .github/workflows/' + fileName + '.');
    if (reg) {
      if (reg.trusted) {
        const cards = reg.files.filter((f) => f.named && !f.into).map((f) => f.path.split('/').pop()!);
        emit(...comment(reg.name + ' trusts one workflow file name: keep this one. If you rename the file, change the trusted publisher on ' +
          reg.site + ' and PUBLISH_WORKFLOW in ' + andList(cards) + ' to match.'), '#');
      }
      emit(...reg.header);
    }
    emit('');
    const onFrom = out.length;
    emit('on:', ...on);
    span(start.id, onFrom);
    emit('', 'permissions:', '  contents: read');
    if (reg) {
      // Only runs that can publish share the 'release' group. Every other run (a dry run, a pull
      // request, a tag, another branch) queues in a group of its own ref, so it never pushes a
      // waiting merge run out of the queue: GitHub keeps one waiting run per group.
      const key = "(github.ref != format('refs/heads/{0}', github.event.repository.default_branch) || (github.event_name == 'workflow_dispatch' && inputs.dry_run)) && format('other-{0}', github.ref) || 'release'";
      // Two workflows can have the same name, so the group ends with the registry: a run for one
      // never replaces a waiting run for the other. npm has no ending: the files people already
      // made with it stay as they are.
      const end = reg.type === 'npmPublish' ? '' : '-' + reg.id;
      emit('');
      const ccFrom = out.length;
      emit('# One publish at a time. A running publish is never cancelled.',
        '# Runs that cannot publish (dry runs, pull requests, tags) queue on their own,',
        '# so they never push a waiting merge run out of the queue.',
        'concurrency:', '  group: ${{ github.workflow }}-${{ ' + key + ' }}' + end, '  cancel-in-progress: false');
      span(start.id, ccFrom);
    }
    emit('', 'jobs:');
    if (!jobs.length) problem('error', 'Add a block after Start: a job needs at least one step.', start.id);

    jobs.forEach((j, i) => {
      if (i) emit('');
      if (j.kind === 'publish') {
        const publishFrom = out.length;
        reg!.jobs.forEach((dj, k) => {
          let body = dj.body;
          if (k === 0 && j.needs.length) body = body.replace(/^(    name:.*)$/m, '$1\n    needs: [' + j.needs.map(lastId).join(', ') + ']');
          if (k) emit('');
          emit('  ' + dj.id + ':', body);
        });
        span(j.node, publishFrom);
        return;
      }
      const jobFrom = out.length;
      emit('  ' + j.id + ':', '    name: ' + q(j.name));
      const x = extras.get(j)!, v = views.get(j)!, waits = j.needs.map(lastId);
      // A job can read the outputs only of the jobs in its own needs:.
      if (v.parts.some((o) => o.type === 'scanImage' || o.type === 'signImage')) for (const o of imageAbove(v)) { const id = lastId(jobOfView.get(o.view)!); if (!waits.includes(id)) waits.push(id); }
      if (waits.length) emit('    needs: [' + waits.join(', ') + ']');
      if (x.cond) emit('    if: ' + ifValue(x.cond));
      emit('    runs-on: ' + x.runsOn, '    timeout-minutes: ' + x.minutes, ...x.mid, '    permissions:', ...permissionLines(mergePerms(x.perms, props(ix.byId.get(j.head)!).jobPermissions)).map((l) => '      ' + l));
      const tailFrom = out.length;
      emit(...x.tail, '    steps:');
      let first = true;
      v.parts.forEach((part, k) => {
        const s = part.id, version = x.versions.get(s), text = yamlOf(v, part, version ? { ...part.p, version } : part.p);
        if (!text) {
          // Its lines are at the top of the job.
          const [from, to] = x.at.get(s) ?? [0, 0];
          (spans[s] = spans[s] || []).push({ file: mainPath, from: k ? tailFrom + from : jobFrom, to: tailFrom + to, ...(k ? {} : { step: tailFrom + from }) });
          return;
        }
        if (!first) emit('');
        first = false;
        const stepFrom = out.length;
        emit(pad(text, 6));
        if (k) span(s, stepFrom); else span(s, jobFrom, stepFrom);
      });
    });

    const files: CompileResult['files'] = [{ path: mainPath, lang: 'yaml', text: out.join('\n') + '\n', main: true }];
    for (const f of reg ? reg.files : []) {
      const text = f.named ? f.text.split(reg!.workflow).join(fileName) : f.text;
      files.push({ path: f.path, lang: f.lang, text, ...(f.into ? { into: f.into } : {}) });
    }
    // The files that are blocks of their own.
    graph.nodes.filter((n) => n.type === 'dependabot').forEach((n, i) => {
      if (i) { problem('error', FILE_ONCE + ' Remove this block.', n.id); return; }
      const on = graph.nodes.filter((o) => reach.has(o.id)), langs = new Set(on.flatMap((o) => langOf(o) || (publishOf(o.type)?.lang ?? []))), text = dependabotFile(props(n), langs, on.some((o) => o.type === 'buildImage'));
      problem('info', 'If your repo has a ' + DEPENDABOT_PATH + ' already, add the new parts to it. Do not replace it.', n.id);
      files.push({ path: DEPENDABOT_PATH, lang: 'yaml', text });
      spans[n.id] = [{ file: DEPENDABOT_PATH, from: 0, to: text.split('\n').length - 1 }];
    });
    // For the canvas: each block's job (label and colour number) and the blocks that start a job.
    const jobLabels = dict<JobLabel>(), heads = dict<true>();
    for (const id of Object.keys(jobOf)) {
      const j = jobOf[id]!.job;
      jobLabels[id] = { label: j.label!, n: jobs.indexOf(j) };
    }
    for (const j of jobs) if (j.kind === 'steps') heads[j.head] = true;
    return { problems, files, jobOf: jobLabels, heads, types, jobs: jobs.map((j) => j.label!), spans, ...(Object.keys(sums).length ? { sums } : {}), ...(Object.keys(adds).length ? { adds } : {}) };
  }
  // The actions a block uses that no guide file pins: they are looked up on GitHub.
  function lookups(node: GraphNode): ReturnType<typeof actionsIn> {
    return isMore(node.type) && BLOCKS[node.type].step ? actionsIn(BLOCKS[node.type].step!(props(node))).filter((u) => !own(DATA.actions, u.action)) : [];
  }

  // ---------- templates ----------
  function fromTemplate(key: string): Graph {
    const t = TEMPLATES[key]!, nodes: GraphNode[] = [], edges: Edge[] = [];
    t.nodes.forEach((n, i) => {
      nodes.push({ id: 'n' + (i + 1), type: n[0], x: 0, y: 0, props: { ...(n[1] || {}) } });
    });
    const pairs = t.edges || nodes.slice(1).map((_, i): [number, number] => [i, i + 1]);
    for (const p of pairs) edges.push({ from: nodes[p[0]]!.id, to: nodes[p[1]]!.id });
    return migrate(layout({ nodes, edges }));
  }

  // ---------- one block's code ----------
  // The code a block adds to the file, cut from the real compile() output. Each range loses the
  // indent its lines share. The first block of a job also shows the job's lines.
  // result: a compile(graph) result to reuse (optional).
  // Returns null when the block is in no job.
  function blockCode(graph: Graph, id: string, result?: CompileResult | null): BlockCode | null { return codeOf(graph, id, result, false); }
  // stepOnly: leave out the job's lines, and show only the block's step.
  function codeOf(graph: Graph, id: string, result: CompileResult | null | undefined, stepOnly: boolean): BlockCode | null {
    const r = result || compile(graph);
    const spans = r.spans && own(r.spans, id) ? r.spans[id] : undefined;
    if (!spans || !spans.length) return null;
    const file = r.files.filter((f) => f.path === spans[0]!.file)[0];
    if (!file) return null;
    const lines = file.text.split('\n');
    const lead = (l: string): number => { let i = 0; while (l.charCodeAt(i) === 32) i++; return i; };
    const parts = spans.map((s) => {
      const part = lines.slice(stepOnly && s.step != null ? s.step : s.from, s.to);
      while (part.length && !part[part.length - 1]!.trim()) part.pop();
      let cut = Infinity;
      for (const l of part) if (l.trim()) cut = Math.min(cut, lead(l));
      return part.map((l) => l.slice(Math.min(cut, lead(l)))).join('\n');
    }).filter(Boolean);
    const node = index(graph).byId.get(id);
    let note = '';
    const reg = node && publishOf(node.type);
    if (reg) {
      const names = reg.files.filter((f) => !f.into).map((f) => f.path.split('/').pop()!);
      note = 'Also adds ' + names.length + ' files: ' + andList(names) + '.' +
        reg.files.filter((f) => f.into).map((f) => ' Put the text of ' + f.path + ' in your ' + f.into + '.').join('');
    }
    return { file: file.path.split('/').pop()!, path: file.path, code: parts.join('\n\n'), lang: 'yaml', note };
  }
  // The code of a block that is not on the canvas: a small graph with Start, the blocks it needs
  // above it in one job, then the block with `extra` over its defaults. startProps: the settings
  // of the Start on the canvas, so the code names the same file (optional). To show the code a
  // click adds, pass newProps(graph, type, afterId) as extra.
  function previewCode(type: string, extra?: unknown, startProps?: unknown): BlockCode | null {
    if (!known(type)) return null;
    const ownProps = isObj(extra) ? extra : {};
    const block: GraphNode = { id: 'preview', type, x: 0, y: 0, props: ownProps };
    if (BLOCKS[type].kind === 'start') {
      if (!isObj(extra) && isObj(startProps)) block.props = startProps;
      return codeOf({ nodes: [block], edges: [] }, 'preview', null, true);
    }
    // The step block that gives each type, in palette order.
    const giver = new Map<TypeName, BlockType>();
    for (const g of PALETTE) {
      for (const k of g.items) {
        if (BLOCKS[k].kind !== 'step') continue;
        for (const t of BLOCKS[k].io(defaults(k)).gives) if (!TYPES[t].gate && !giver.has(t)) giver.set(t, k);
      }
    }
    const chain: BlockType[] = [], seen = new Set<BlockType>();
    const need = (t: TypeName): void => {
      const k = giver.get(t);
      if (!k || seen.has(k)) return;
      seen.add(k);
      for (const x of BLOCKS[k].io(defaults(k)).needs) need(x);
      chain.push(k);
    };
    if (BLOCKS[type].kind === 'step') for (const t of io(block).needs) need(t);
    const nodes: GraphNode[] = [{ id: 'p0', type: 'start', x: 0, y: 0, props: isObj(startProps) ? startProps : {} } as GraphNode]
      .concat(chain.map((k, i) => ({ id: 'p' + (i + 1), type: k, x: 0, y: 0, props: {} })), [block]);
    const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id }));
    return codeOf({ nodes, edges }, 'preview', null, true);
  }

  const reasonParts = (why: unknown): ReasonParts => reasonPartsOf(BLOCKS, why);

  return {
    BLOCKS, PALETTE, TEMPLATES, TEMPLATE_GROUPS, TYPES, PUBLISH, NPM_ONE, STEP_X, STEP_Y,
    isPublish, publishOf, publishOnce,
    known, compile, canConnect, wouldLoop, canAdd, insertAfter, insertTakesOver,
    defaults, props, migrate, suggestLang, newProps, reasonParts, io,
    fromTemplate, layout, index,
    blockCode, previewCode, freeSpot, countsAsTest, manualBy, lookups,
  };
}

export type Builder = ReturnType<typeof createBuilder>;
