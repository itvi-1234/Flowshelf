// The rules that keep a publish block behind every test, and the messages about triggers, names,
// permissions and secrets: run with npm test, or `node tests/core/order.test.ts`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { parse } from 'yaml';
import type { Graph, GraphNode, Problem } from '../../src/builder/core/compile.ts';
import { PERMISSION_SCOPES } from '../../src/builder/core/permissions.ts';
import { readGuideFiles } from '../../scripts/guide-files.ts';
import { createStore } from '../../src/builder/ui/store.ts';
import { test } from '../harness.ts';
import { makeBuilder, ROOT } from './guide-files.ts';

const B = makeBuilder(), ALL = Object.values(B.PUBLISH);
type Item = [string, Record<string, unknown>?];
function chain(list: Item[]): Graph {
  const nodes: GraphNode[] = list.map(([type, props], i) => ({ id: 'n' + i, type, x: 0, y: 0, props: { ...(props || {}) } }));
  return { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id })) };
}
const add = (g: Graph, id: string, item: Item, after: string[]): Graph => ({
  nodes: [...g.nodes, { id, type: item[0], x: 0, y: 0, props: item[1] ?? {} }], edges: [...g.edges, ...after.map((from) => ({ from, to: id }))],
});
const about = (g: Graph, code: Problem['code']): Problem[] => B.compile(g).problems.filter((p) => p.code === code);
const texts = (g: Graph): string[] => B.compile(g).problems.map((p) => p.level + ': ' + p.text);
const main = (g: Graph): string => B.compile(g).files[0]!.text;
const errors = (g: Graph): string[] => texts(g).filter((t) => t.startsWith('error: '));
// Three ways to write tests.
const TESTS: Array<[string, Item]> = [
  ['Run a command (Build)', ['runCommand', { command: 'npm ci\nnpm test' }]],
  ['Run a command (Check all)', ['runCommand', { name: 'Check all', command: './check-all', isTest: true }]],
  ['Use an action (Tests)', ['useAction', { action: 'a/b', ref: 'v1', sha: 'a'.repeat(40), stepName: 'Tests', needs: ['code'], gives: ['tested'] }]],
];

test('a publish block cannot be put before or beside tests, however the tests are written', () => {
  for (const r of ALL) {
    for (const [name, item] of TESTS) {
      const g = chain([['start'], ['checkout'], item]), first = 'must come after the tests';
      // Added from the list after Start, or in the middle: not before the tests. After them: fine.
      assert.equal(B.canAdd(g, r.type, 'n0'), `${name.replace(/ \(.*/, '')}: ${r.title} ${first}. Add it below ${name} instead.`);
      assert.match(B.canAdd(g, r.type, 'n1'), /must come after the tests/);
      assert.equal(B.canAdd(g, r.type, 'n2'), '');
      // A line, also from the Runs after list: only from the tests.
      const loose = add(g, 'p', [r.type], []);
      assert.match(B.canConnect(loose, 'n0', 'p'), /must come after the tests\. Join it below /);
      assert.match(B.canConnect(loose, 'n1', 'p'), /must come after the tests/);
      assert.equal(B.canConnect(loose, 'n2', 'p'), '');
      // A graph from a link, a save or a repository: an error on the test.
      for (const from of ['n0', 'n1']) {
        const beside = about(add(g, 'p', [r.type], [from]), 'publish-order');
        assert.deepEqual(beside.map((p) => [p.level, p.node]), [['error', 'n2']]);
        assert.ok(beside[0]!.text.startsWith(`${r.title} ${first}. Join ${name.replace(/ \(.*/, '')} (`), beside[0]!.text);
      }
      const before = chain([['start'], [r.type], ['checkout'], item]);
      assert.match(about(before, 'publish-order')[0]!.text, /must come after the tests\. Put .* above it\./);
      assert.match(B.canConnect({ nodes: before.nodes, edges: [before.edges[0]!, before.edges[2]!] }, 'n1', 'n2'), /must come after the tests, so .* cannot run after it\./);
      const good = add(g, 'p', [r.type], ['n2']);
      assert.deepEqual(errors(good), []);
      assert.ok((parse(main(good)) as { jobs: Record<string, { needs?: string[] }> }).jobs[r.jobs[0]!.id]!.needs!.length === 1);
    }
  }
});
test('publish waits for all tests, also when only some are Run tests', () => {
  const g = add(add(B.fromTemplate('testNpm'), 'c', ['checkout'], ['n1']), 't', ['runCommand', { name: 'Python tests', command: 'pytest' }], ['c']);
  const [p] = about(g, 'publish-order');
  assert.equal(p!.node, 't');
  assert.equal(p!.text, 'Publish to npm must come after the tests. Also join Run a command (Python tests) to it. This command looks like a test. If it is not one, untick "This runs the tests" in its settings.');
  g.edges.push({ from: 't', to: 'n6' });
  assert.deepEqual(errors(g), []);
  assert.match(main(g), /needs: \[test, python-tests\]/);
});
test('a command that is no test, or that the user says is none, may run beside a publish block', () => {
  for (const props of [{ command: 'npm run lint' }, { command: 'npm test', isTest: false }]) {
    const g = chain([['start'], ['checkout'], ['runCommand', props]]);
    assert.equal(B.countsAsTest(g.nodes[2]!), false);
    assert.deepEqual(about(add(g, 'p', ['npmPublish'], ['n0']), 'publish-order'), []);
    // Still never put in front of all other jobs.
    assert.equal(B.canAdd(g, 'npmPublish', 'n0'), 'Publish to npm: It would run before all other blocks. Add it after the last one instead.');
  }
  assert.equal(B.canAdd(chain([['start']]), 'npmPublish', 'n0'), '');
});
test('the message names the test and the block to draw the line from', () => {
  const g = add(B.fromTemplate('matrix'), 'p', ['npmPublish'], []), tests = g.nodes.filter((n) => n.type === 'runTests').map((n) => n.id);
  assert.equal(B.canConnect(g, tests[0]!, 'p'), '');
  g.edges.push({ from: tests[0]!, to: 'p' });
  const [p, more] = about(g, 'publish-order');
  assert.equal(p!.text, 'Publish to npm must come after the tests. Also join Run tests (Test 2, python -m pytest) to it.');
  assert.deepEqual([p!.node, more], [tests[1], undefined]);
  // A line from the test would split its job when a block follows it: the last block is named.
  const long = add(g, 'after', ['runCommand', { name: 'Report', command: 'make report' }], [tests[1]!]);
  assert.match(about(long, 'publish-order')[0]!.text, /Also join Run a command \(Test 2, Report\) to it\./);
  // Two tests: the reason for a block says which one.
  const two = B.fromTemplate('matrix');
  assert.match(B.canAdd(two, 'npmPublish', 'n1'), /Add it below Run tests \((?:npm test|python -m pytest)\) instead\./);
});
test('the publish block needs tested when there are tests', () => {
  const g = B.fromTemplate('testNpm'), id = g.nodes.at(-1)!.id;
  assert.deepEqual([B.compile(g).types[id]!.needs, B.compile(g).types[id]!.missing], [['tested'], []]);
  const beside: Graph = { nodes: g.nodes, edges: g.edges.map((e) => (e.to === id ? { from: g.nodes[0]!.id, to: id } : e)) };
  assert.deepEqual(B.compile(beside).types[id]!.missing, ['tested']);
  assert.deepEqual(B.compile(B.fromTemplate('npm')).types.n2!.needs, []);
});

// ---------- the store ----------
test('the first block after a new start is joined to Start when it can run there', () => {
  for (const type of ['checkout', 'setupNode', 'npmPublish', 'useAction']) {
    const s = createStore(B, null);
    s.actions.clear();
    assert.equal(s.actions.addNode(type), '');
    assert.equal(s.getState().graph.edges.length, 1, type);
  }
});

// ---------- secrets ----------
test('a secret in a setting is an error on its block, and no message shows it', () => {
  const token = 'npm_' + 'EXAMPLE0'.repeat(5);
  const cases: Array<[Item, string]> = [
    [['runTests', { command: 'NODE_AUTH_TOKEN=' + token + ' npm test' }], 'an npm token'],
    [['runCommand', { name: token, command: 'make ' + token }], 'an npm token'],
    [['useAction', { action: 'a/b', ref: 'v1', sha: 'a'.repeat(40), needs: ['code'], with: { password: 'hunter2hunter2' } }], 'a password or token'],
  ];
  for (const [item, what] of cases) {
    const g = add(chain([['start'], ['checkout'], ['setupNode'], ['npmCi'], item]), 'p', ['npmPublish'], ['n0']), got = about(g, 'secret');
    assert.deepEqual(got.map((p) => [p.level, p.node]), [['error', 'n4']]);
    assert.ok(got[0]!.text.startsWith('This looks like ' + what + '. '));
    const all = JSON.stringify(B.compile(g).problems) + B.canAdd({ nodes: g.nodes.slice(0, -1), edges: g.edges.slice(0, -1) }, 'npmPublish', 'n0') + B.canConnect({ nodes: g.nodes, edges: g.edges.slice(0, -1) }, 'n0', 'p');
    assert.ok(!all.includes(token) && !all.includes('hunter2'), all);
  }
  for (const command of ['POSTGRES_PASSWORD=postgres npm test', 'echo "token: required"', 'TOKEN=$TOKEN npm test']) assert.deepEqual(about(chain([['start'], ['runCommand', { command }]]), 'secret'), [], command);
  assert.equal(about(chain([['start'], ['runCommand', { command: 'DB_PASSWORD=postgres-9f3kd ./x' }]]), 'secret').length, 1);
  for (const key of Object.keys(B.TEMPLATES)) assert.deepEqual(about(B.fromTemplate(key), 'secret'), []);
});

// ---------- triggers ----------
const start = (props: Record<string, unknown>, type = 'npmPublish'): Graph => chain([['start', { fileName: 'x.yml', ...props }], [type]]);
test('events that never publish are named', () => {
  const said = (props: Record<string, unknown>): string[] => about(start(props), 'no-publish-event').map((p) => p.level + ': ' + p.text);
  assert.deepEqual(said({}), []);
  assert.deepEqual(said({ onTag: true }), ['warn: A pushed tag does not publish: Publish to npm runs only on your default branch.']);
  assert.match(said({ onPush: false })[0]!, /With no push trigger it only runs by hand/);
  assert.deepEqual(said({ branches: 'release/*' }), ['warn: Publish to npm runs only on your default branch, such as main. Add it to Branches, or no push publishes.']);
  assert.deepEqual(said({ branches: 'develop' }), ['info: Publish to npm runs only on your default branch. Check that it is in Branches: develop.']);
  assert.deepEqual(said({ branches: 'develop, main' }), []);
  assert.deepEqual(said({ branches: '**' }), []);
  // When the default branch is known.
  assert.deepEqual(said({ branches: 'main', defaultBranch: 'trunk' }), ['warn: No push can publish: Publish to npm runs only on your default branch, trunk, and Branches does not have it.']);
  assert.deepEqual(said({ branches: 'develop', defaultBranch: 'develop' }), []);
  assert.deepEqual(about(chain([['start', { branches: 'release/*', onTag: true }], ['checkout'], ['runCommand', { command: 'make' }]]), 'no-publish-event'), []);
});
test('a list with only ! patterns is an error', () => {
  for (const [props, label] of [[{ branches: '!gh-pages' }, 'Branches'], [{ onTag: true, tags: '!v1*' }, 'Tag pattern'], [{ paths: '!docs/**' }, 'Only when these files change']] as const) {
    const g = chain([['start', props], ['checkout'], ['runCommand', { command: 'make' }]]);
    assert.deepEqual(errors(g), ['error: ' + label + ': add a pattern without ! first, such as **. GitHub needs at least one.']);
  }
  for (const props of [{ branches: '**, !gh-pages' }, { paths: '**, !docs/**' }, { onPush: false, onPR: true, branches: '!x', paths: '!y' }]) assert.deepEqual(errors(chain([['start', props], ['checkout'], ['runCommand', { command: 'make' }]])), []);
  // The publish block adds its own files to the list.
  assert.deepEqual(errors(start({ paths: '!docs/**' })), []);
});
test('the block that adds the by-hand trigger is named', () => {
  assert.equal(B.manualBy(start({ onManual: false })), 'Publish to npm');
  assert.equal(B.manualBy(start({})), '');
  assert.equal(B.manualBy(chain([['start', { onManual: false }], ['checkout']])), '');
  const g = start({ onManual: false });
  g.edges = [];
  assert.equal(B.manualBy(g), '');
});
test('tests that do not run on pull requests get a note', () => {
  const note = (props: Record<string, unknown>): boolean => texts(chain([['start', props], ['checkout'], ['runCommand', { command: 'npm test' }]])).some((t) => t.startsWith('info: Pull requests do not run your tests.'));
  assert.deepEqual([note({}), note({ onPR: true }), note({ branches: '**' })], [true, false, false]);
  assert.ok(!texts(start({})).some((t) => t.includes('Pull requests do not run')));
});

// ---------- values ----------
test('a ${{ }} that GitHub cannot read is an error, one the builder cannot check a warning', () => {
  const job = (jobName: string): Problem[] => B.compile(chain([['start'], ['checkout', { jobName }], ['runCommand', { command: 'make' }]])).problems.filter((p) => p.text.startsWith('Job name'));
  assert.deepEqual(job('test ${{ x }}').map((p) => [p.level, p.code]), [['error', 'invalid-yaml-value']]);
  assert.deepEqual(job('test ${{ github.sha').map((p) => [p.level, p.code]), [['error', 'invalid-yaml-value']]);
  assert.deepEqual(job('test ${{ matrix.os }}').map((p) => [p.level, p.code]), [['warn', undefined]]);
  for (const text of B.compile(chain([['start'], ['checkout'], ['runCommand', { name: '${{ y }}', command: 'echo ${{ z }}' }]])).problems) if (/reject the file/.test(text.text)) assert.equal(text.level, 'error');
});
test('job ids stay shorter than 100 characters, also the ones with a number', () => {
  const jobName = 'unit and integration tests for every package in the monorepo including the command line tool and the shared core library';
  const g = chain([['start'], ['checkout', { jobName }], ['runCommand', { command: 'make' }]]);
  for (let i = 0; i < 12; i++) { Object.assign(g, add(add(g, 'c' + i, ['checkout', { jobName }], ['n0']), 'r' + i, ['runCommand', { command: 'make' }], ['c' + i])); }
  const ids = Object.keys((parse(main(g)) as { jobs: object }).jobs);
  assert.equal(new Set(ids).size, 13);
  for (const id of ids) assert.match(id, /^[a-z_][a-z0-9_-]{0,98}$/);
  assert.ok(main(g).includes("name: '" + jobName + "'"));
  const step = chain([['start'], ['checkout'], ['useAction', { action: 'a/b', ref: 'v1', needs: ['code'], stepId: 'a'.repeat(100) }]]);
  assert.ok(errors(step).includes('error: Step id: use fewer than 100 characters.'));
});
test('a version that no setup action can read gets a warning', () => {
  const bad = (type: string, version: string): boolean => texts(chain([['start'], [type, { version }], ['checkout'], ['runCommand', { command: 'make' }]])).some((t) => t.startsWith('warn: This does not look like a '));
  const ok: Record<string, string[]> = {
    setupNode: ['24', '20.x', 'v22.1.0', 'lts/*', 'lts/iron', 'lts/-1', 'latest', 'current', '>=20 <23', '^20 || ^22', '18 - 20', '>= 20', '*', '24-nightly', '21.0.0-rc.1', '20.0.0-v8-canary', '${{ vars.NODE }}'],
    setupPython: ['3.x', '3.13', '3.13t', '3.14-dev', '>=3.11 <3.15', '3.13.0-alpha - 3.13.0', '3.13.0a1', 'pypy3.11', 'pypy-3.11-v7.3.x', 'graalpy-24.0', '~3.12.0-0'],
    setupJava: ['21', '8.0.282+8', '15-ea', '15.0.0-ea', '18.0.1.1', '26.0.2.1+1', 'latest', '1.8', '11.0.x'],
    setupGo: ['stable', 'oldstable', '1.25', '1.25.x', '1.24.0-rc.1', 'go1.21', 'go1.18beta2', '1.21rc2', '>=1.22.0 <1.24.0', '^1.25.1'],
  };
  for (const [type, versions] of Object.entries(ok)) for (const v of versions) assert.equal(bad(type, v), false, type + ' ' + v);
  for (const type of Object.keys(ok)) for (const v of ['banana', "24' }}: #x ${{ secrets.FOO }}", '20, 22', 'node 24', 'npm']) assert.equal(bad(type, v), true, type + ' ' + v);
});
test('an action with no name asks for a name, not for a tag', () => {
  const t = texts(chain([['start'], ['useAction']]));
  assert.ok(t.includes('error: Type an action, like actions/cache, then press Load.'));
  assert.ok(!t.some((x) => /@v\d/.test(x)));
});

// ---------- permissions ----------
test('the permissions of a job are in the file, and the other jobs keep theirs', () => {
  const g = B.fromTemplate('testNpm'), head = g.nodes[1]!;
  const jobs = (): Record<string, { permissions: Record<string, string> }> => (parse(main(g)) as { jobs: Record<string, { permissions: Record<string, string> }> }).jobs;
  const before = jobs();
  assert.deepEqual(before.test!.permissions, { contents: 'read' });
  head.props = { jobPermissions: { issues: 'write', 'pull-requests': 'read' } };
  assert.deepEqual(errors(g), []);
  assert.deepEqual(jobs(), { ...before, test: { ...before.test, permissions: { contents: 'read', issues: 'write', 'pull-requests': 'read' } } });
  head.props = { jobPermissions: { contents: 'write' } };
  assert.deepEqual(jobs().test!.permissions, { contents: 'write' });
  head.props = { jobPermissions: {} };
  assert.deepEqual(jobs(), before);
  // Not on the block that starts the job.
  head.props = {};
  g.nodes[2]!.props = { jobPermissions: { issues: 'write' } };
  assert.deepEqual(jobs(), before);
  assert.ok(texts(g).includes('info: Its job permissions are not used: the job starts at Check out code. Set them there.'));
});
test('unknown permissions and values are refused, and never in the file', () => {
  const said = (jobPermissions: unknown): [string[], string] => { const g = chain([['start'], ['checkout', { jobPermissions }], ['runCommand', { command: 'make' }]]); return [errors(g), main(g)]; };
  assert.deepEqual(said({ 'id-token': 'read' })[0], ['error: Job permissions: id-token can only be write.']);
  assert.deepEqual(said({ issues: 'admin' })[0], ['error: Job permissions: issues can only be read or write.']);
  for (const k of ['everything', 'toString', 'x: write\n      issues']) {
    const [e, text] = said({ [k]: 'write' });
    assert.match(e[0]!, /^error: Job permissions: GitHub has no permission named "/);
    assert.match(text, /permissions:\n {6}contents: read\n {4}steps:/);
  }
  assert.deepEqual(said(JSON.parse('{"__proto__":"write"}'))[0].length, 1);
  assert.deepEqual(said('write-all'), said(undefined));
});
test('Use an action keeps the permissions of its job when it is saved', () => {
  const g = B.migrate(chain([['start'], ['useAction', { action: 'softprops/action-gh-release', ref: 'v2', sha: 'a'.repeat(40), gives: ['deps'], jobName: 'Release', jobPermissions: { contents: 'write' } }]]));
  assert.match(main(g), /name: 'Release'[\s\S]*permissions:\n {6}contents: write\n {4}steps:/);
});
test('actionlint knows the scopes that are as old as it is', () => {
  const lint = process.env.ACTIONLINT;
  if (!lint) { console.log('SKIP actionlint: set ACTIONLINT'); return; }
  const jobPermissions = Object.fromEntries(Object.entries(PERMISSION_SCOPES).map(([k, v]) => [k, v.at(-1)!]));
  let out = '';
  try { execFileSync(lint, ['-no-color', '-oneline', '-'], { input: main(chain([['start'], ['checkout', { jobPermissions }], ['runCommand', { command: 'make' }]])), stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { out = String((e as { stdout: unknown }).stdout); }
  // Scopes GitHub added later are the only thing it may not know.
  for (const l of out.split('\n').filter(Boolean)) assert.match(l, /unknown permission scope "(?:code-quality|copilot-requests|vulnerability-alerts)"/);
});

// ---------- templates ----------
test('the templates of each registry have the name and the file name of its guide', () => {
  const files = readGuideFiles(ROOT);
  for (const [key, t] of Object.entries(B.TEMPLATES)) {
    const type = t.nodes.at(-1)![0], r = B.publishOf(type);
    if (!r) continue;
    const p = t.nodes[0]![1]!;
    assert.deepEqual([p.fileName, p.workflowName], [r.workflow, /^name: (.*)$/m.exec(files[r.source]!)![1]], key);
  }
});
