// Open as blocks: a file that fits gives blocks that do the same, and everything else is named.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '../harness.ts';
import { makeBuilder, ROOT } from '../core/guide-files.ts';
import { readWorkflow } from '../../src/check/parse.ts';
import { toBlocks, workOf } from '../../src/check/to-graph.ts';
import type { Blocks } from '../../src/check/to-graph.ts';
import { PUBLISH_ONE } from '../../src/builder/core/registries.ts';
import { decodeFlow, encodeFlow } from '../../src/builder/share/share-link.ts';
import { check, lintText, of, press, SHA, Y } from './helper.ts';
import { TIME_LIMIT } from '../../src/builder/core/limits.ts';
import { graph, NODE as NODE_BLOCKS, pin } from '../core/more-helper.ts';
import type { Item } from '../core/more-helper.ts';

const B = makeBuilder();
const open = (text: string): Blocks => toBlocks(Y, readWorkflow(Y, text), B);
const types = (r: Blocks): string => r.graph?.nodes.map((n) => n.type).join(' ') ?? '';
const texts = (r: Blocks): string[] => r.lost.map((l) => l.text);
// As the page does it: the actions without a version get one after a lookup.
const built = (r: Blocks) => B.compile({ nodes: r.graph!.nodes.map(pin), edges: r.graph!.edges });
const yaml = (r: Blocks): string => built(r).files[0]!.text;
// The blocks have no error, their file passes actionlint, and it does the same work.
function same(text: string): Blocks {
  const r = open(text);
  assert.deepEqual(texts(r), []);
  assert.deepEqual(built(r).problems.filter((p) => p.level === 'error'), []);
  assert.equal(lintText(yaml(r)), '');
  return r;
}
const HEAD = 'name: CI\non: pull_request\npermissions:\n  contents: read\njobs:\n';
const job = (id: string, steps: string, more = ''): string => '  ' + id + ':\n    runs-on: ubuntu-latest\n' + more + '    steps:\n' + steps.split('\n').map((l) => '      ' + l + '\n').join('');

const NODE = '- uses: actions/checkout@v4\n- uses: actions/setup-node@v4\n  with:\n    node-version: 22\n- run: npm ci\n- run: npm test';

test('known steps become their own blocks', () => {
  const r = same(HEAD + job('test', NODE));
  assert.equal(types(r), 'start checkout setupNode npmCi runTests');
  assert.match(yaml(r), /node-version: '22'/);
  assert.ok(r.changes.some((c) => /setup-node v4 becomes v\d/.test(c)));
  assert.equal(types(same(HEAD + job('a', "- uses: actions/checkout@v5\n- uses: actions/setup-python@v6\n  with:\n    python-version: 3.10\n- run: python -m pytest -q\n- uses: actions/setup-java@v5\n  with:\n    java-version: 21\n    distribution: zulu\n- run: mvn -B verify\n- uses: actions/setup-go@v6\n  with:\n    go-version: stable\n- run: go test ./..."))), 'start checkout setupPython runTests setupJava runTests setupGo runTests');
  assert.match(yaml(open(HEAD + job('a', "- uses: actions/checkout@v5\n- uses: actions/setup-python@v6\n  with:\n    python-version: 3.10\n- run: pytest"))), /python-version: '3\.10'/);
});

test('other steps keep their action, inputs, id and text', () => {
  const r = same(HEAD + job('build', '- uses: actions/checkout@v5\n- uses: actions/cache@' + SHA + ' # v5.0.1\n  id: cache\n  with:\n    path: |\n      a\n      b\n    key: x-${{ github.sha }}\n- uses: actions/setup-node@v6\n  with:\n    node-version: 24\n    cache: npm\n- name: Show\n  run: |\n    echo "${{ steps.cache.outputs.cache-hit }}"\n    if true; then\n      echo "it\'s"\n    fi'));
  assert.equal(types(r), 'start checkout useAction useAction runCommand');
  assert.match(yaml(r), new RegExp('uses: actions/cache@' + SHA + ' # v5\\.0\\.1'));
  assert.match(yaml(r), /uses: actions\/setup-node@v6\n/);
  // Checkout keeps its token when git needs it.
  assert.equal(types(open(HEAD + job('a', '- uses: actions/checkout@v5\n- run: git fetch --tags'))), 'start useAction runCommand');
});

test('jobs stay apart and wait for the same jobs', () => {
  const step = '- uses: actions/checkout@v5\n- run: make';
  for (const needs of [
    { a: '', b: 'a' }, { a: '', b: 'a', c: 'b' }, { a: '', b: 'a', c: 'a', d: 'b, c' }, { a: '', b: '', c: 'a, b' }, { a: '', b: 'a', c: 'a, b' },
  ] as Record<string, string>[]) {
    const text = HEAD + Object.entries(needs).map(([id, n]) => job(id, step, n ? '    needs: [' + n + ']\n' : '')).join('');
    const r = same(text), now = workOf(readWorkflow(Y, yaml(r)));
    assert.deepEqual([...now].sort(), [...workOf(readWorkflow(Y, text))].sort());
  }
});

test('events', () => {
  const on = (s: string): string => 'name: T\n' + s + '\npermissions:\n  contents: read\njobs:\n' + job('a', '- uses: actions/checkout@v5\n- run: make');
  const start = (r: Blocks) => r.graph!.nodes[0]!.props as Record<string, unknown>;
  assert.deepEqual({ ...start(same(on('on: push'))) , workflowName: 0 }, { workflowName: 0, fileName: 't.yml', onPush: true, branches: '**', onTag: true, tags: '**', paths: '', onPR: false, onManual: false });
  assert.equal(start(same(on("on:\n  push:\n    branches: main\n    paths: ['src/**', b.txt]\n  workflow_dispatch:")))['paths'], 'src/**, b.txt');
  assert.deepEqual(texts(open(on('on:\n  push:\n    branches-ignore: [x]\n  pull_request:\n    branches: [main]\n  schedule:\n    - cron: "0 0 * * *"\n  workflow_dispatch:\n    inputs:\n      a: {}'))),
    ['push: branches-ignore. The blocks run for every branch.', 'pull_request: branches. The blocks run for every pull request.', 'The inputs of workflow_dispatch']);
  const timed = start(same(on("on:\n  schedule:\n    - cron: '0 0 * * *'")));
  assert.deepEqual([timed['onSchedule'], timed['cron'], timed['onManual']], [true, '0 0 * * *', false]);
  assert.deepEqual(texts(open(on("on:\n  schedule:\n    - cron: '0 0 * * *'\n      timezone: Asia/Tokyo\n    - cron: '9 9 * * *'\n    - cron: often"))),
    ['schedule: timezone. The blocks use UTC.', 'schedule: 9 9 * * *. The blocks have one time.', 'schedule: often. GitHub cannot read this time.']);
  // GitHub: with a list for only branches, a push of a tag does not run the workflow, and the other way round.
  const push = (s: string) => { const p = start(open(on('on:\n  push:\n    ' + s))); return [p['onPush'], p['branches'], p['onTag'], p['tags']]; };
  assert.deepEqual(push('branches-ignore: [wip]'), [true, '**', false, '']);
  assert.deepEqual(push('tags-ignore: [v0]'), [false, '', true, '**']);
  assert.deepEqual(push('branches: [main]\n    tags-ignore: [v0]'), [true, 'main', true, '**']);
  assert.deepEqual(push('branches-ignore: [wip]\n    tags: [v1]'), [true, '**', true, 'v1']);
  assert.deepEqual(push('branches: ["a,b"]'), [true, '**', false, '']);
  assert.deepEqual(push('paths: [src]'), [true, '**', true, '**']);
  const none = open(on('on: release'));
  assert.deepEqual(texts(none), ['The event release']);
  assert.equal(start(none)['onManual'], true);
});

test('what does not fit is named, with its line', () => {
  const has = (text: string, re: RegExp, line?: number): Blocks => { const r = open(text), l = r.lost.find((x) => re.test(x.text)); assert.ok(l, re + ' not in ' + texts(r).join(' | ')); if (line) assert.equal(l.line, line); return r; };
  const one = '- uses: actions/checkout@v5\n- run: make';
  has('concurrency: x\n' + HEAD + job('a', one), /^concurrency at the top/, 1);
  has(HEAD + job('a', one, '    services:\n      db:\n        image: x\n'), /^services of job a/, 8);
  has(HEAD + job('a', one, '    container: x\n'), /^container of job a/);
  has(HEAD + job('a', one, '    permissions:\n      contents: read\n      packages: admin\n      nope: write\n'), /^Permissions of job a: packages: admin, nope: write$/);
  has(HEAD + job('a', one, '    permissions: write-all\n'), /^permissions: write-all\./);
  has(HEAD + job('a', one, '    timeout-minutes: 90\n'), /time limit of 90/);
  has(HEAD + job('a', one).replace('ubuntu-latest', 'windows-latest'), /runs on windows-latest/);
  has(HEAD + job('a', '- run: make\n- uses: actions/checkout@v5'), /order of job a/);
  assert.equal(types(has(HEAD + job('a', one + '\n- run: x\n  if: failure()'), /"x" of job a: it has a condition/)), 'start checkout runCommand');
  assert.equal(types(has(HEAD + job('a', one + '\n- run: x\n  env:\n    A: b'), /it has its own env/)), 'start checkout runCommand');
  has(HEAD + job('a', one + '\n- uses: ./x'), /from the repo itself/);
  has(HEAD + job('a', one + '\n- uses: docker://x'), /Docker/);
  has(HEAD + job('a', one + '\n- run: echo $FOO', '    env:\n      FOO: ${{ needs.b.outputs.x }}\n'), /it uses FOO from env/);
  has(HEAD + job('a', one, '    env:\n      GITHUB_X: 1\n'), /^The variable GITHUB_X of job a: GitHub keeps this name/, 9);
  has(HEAD + job('a', one + '\n- run: echo 1\n  id: x\n- run: echo ${{ steps.x.outputs.y }}'), /result of x/);
  has(HEAD + job('a', one + '\n- run: x\n  continue-on-error: true'), /^continue-on-error of step "x"/);
  // Never runs more than before: a job with a condition the blocks cannot hold is left out.
  for (const cond of ["needs.x.outputs.y == '1'", 'inputs.go', "github.ref == ${{ 'x' }}", 'nope(']) assert.equal(open(HEAD + job('a', one, '    if: ' + JSON.stringify(cond) + '\n')).graph, null, cond);
  const r = has(HEAD + job('a', one) + job('b', one, '    needs: a\n    if: needs.a.outputs.x\n') + job('c', one, '    needs: b\n') + job('d', one, "    needs: b\n    if: needs.b.result == 'success'\n"), /Job b: its condition \(if\) reads the output of another job/);
  assert.ok(texts(r).includes('Job c waits for job b, which is left out.'));
  assert.ok(texts(r).includes('Job d: its condition reads job b, which is not there. The whole job is left out.'));
  assert.deepEqual(workOf(readWorkflow(Y, yaml(r))).get('c')![0], 'after a');
  assert.equal(open('a: [').graph, null);
});

test('a job without a machine, with a list of labels, or with a group', () => {
  const runs = (on: string): string[] => texts(open(HEAD + job('a', '- uses: actions/checkout@v5\n- run: make').replace('    runs-on: ubuntu-latest\n', on)));
  assert.match(runs('')[0]!, /^Job a has no runs-on/);
  assert.match(runs('    runs-on: [self-hosted, x64]\n')[0]!, /more than one label/);
  assert.match(runs('    runs-on:\n      group: big\n')[0]!, /a group of runners/);
  assert.deepEqual(runs('    runs-on: [ubuntu-latest]\n'), []);
});

test('the time limit of Fix is the one of the builder', () => {
  const text = HEAD + job('a', NODE), f = of(check(text), 'timeout')[0]!, fixed = press(text, f);
  assert.ok(fixed.includes('timeout-minutes: ' + TIME_LIMIT + '\n'));
  assert.deepEqual(texts(open(fixed)), []);
  assert.match(B.compile(B.fromTemplate('test')).files[0]!.text, new RegExp('timeout-minutes: ' + TIME_LIMIT + '\n'));
});

test('the permissions of a job stay', () => {
  const r = same(HEAD + job('a', '- uses: actions/checkout@v5\n- run: make', '    permissions:\n      contents: write\n      id-token: write\n      issues: none\n') + job('b', '- uses: actions/checkout@v5\n- run: make'));
  assert.equal(yaml(r).match(/contents: write\n +id-token: write/g)?.length, 1);
  assert.doesNotMatch(yaml(r), /issues/);
  assert.ok(open(HEAD + job('a', '- uses: actions/checkout@v5\n- run: make', '    permissions:\n      checks: write\n')).changes.includes('Job a gets the right to read the code.'));
});

const first = (r: Blocks, type: string) => r.graph!.nodes.find((n) => n.type === type)!.props as Record<string, unknown>;
const MATRIX = '    strategy:\n      matrix:\n';
test('environment, condition and variables are settings of the job', () => {
  const text = 'env:\n  A: 1\n  B: x\n' + HEAD + job('a', '- uses: actions/checkout@v5\n- run: echo $A ${{ env.B }}') +
    job('b', '- uses: actions/checkout@v5\n- run: make', "    needs: a\n    if: ${{ always() && needs.a.result == 'success' }}\n    environment:\n      name: live\n    env:\n      B: 'y ${{ github.ref }}'\n      C: ${{ secrets.C }}\n");
  const r = same(text), out = yaml(r), props = first({ ...r, graph: { nodes: r.graph!.nodes.slice(3), edges: [] } }, 'checkout');
  assert.deepEqual(props['jobEnv'], { A: '1', B: 'y ${{ github.ref }}', C: '${{ secrets.C }}' });
  assert.equal(props['jobEnvironment'], 'live');
  assert.match(out, /if: always\(\) && needs\.a\.result == 'success'/);
  assert.ok(r.changes.includes('The variables at the top of the file go to each job.'));
  // The id of a job in the blocks comes from its name.
  assert.match(yaml(same(text.replace('  a:\n', '  a:\n    name: First one\n'))), /needs\.first-one\.result == 'success'/);
  assert.deepEqual(texts(open(text.replace('name: live', 'name: live\n      url: https://x.y'))), ['url of the environment of job b']);
  const pub = open(HEAD + job('a', '- uses: actions/checkout@v5\n- run: make', '    environment: ${{ inputs.where }}\n'));
  assert.equal(pub.graph, null);
});

test('a matrix of versions and machines is a block', () => {
  const m = (os: string, more = '', extra = ''): Blocks => open(HEAD + job('a', NODE.replace('22', '${{ matrix.node-version }}') + more, MATRIX + '        os: [' + os + ']\n        node-version: [20, 22.x]\n' + extra).replace('ubuntu-latest\n', '${{ matrix.os }}\n'));
  const r = m('ubuntu-latest, windows-latest', "\n- run: echo ${{ matrix.os }} ${{ matrix.os == 'windows-latest' }} ${{ matrix.node-version }}");
  assert.deepEqual(texts(r), []);
  assert.equal(types(r), 'start matrix checkout setupNode npmCi runTests runCommand');
  assert.deepEqual([first(r, 'matrix')['versions'], first(r, 'matrix')['onWindows'], first(r, 'matrix')['onMac'], first(r, 'matrix')['stopEarly']], ['20, 22.x', true, false, true]);
  assert.match(yaml(r), /echo \$\{\{ matrix\.system \}\} \$\{\{ matrix\.system == 'windows-2025' \}\} \$\{\{ matrix\.node \}\}/);
  assert.ok(r.changes.includes('Job a runs its commands in bash on every system. On Windows that was PowerShell.'));
  assert.equal(lintText(yaml(r)), '');
  // Only what the blocks have no place for is named.
  assert.deepEqual(texts(m('ubuntu-22.04, macos-latest')), ['Job a runs on ubuntu-22.04. The builder uses ubuntu-24.04.']);
  assert.deepEqual(texts(m('ubuntu-latest, macos-latest', '', '        exclude:\n          - os: macos-latest\n            node-version: 20\n        db: [a, b]\n      max-parallel: 2\n')),
    ['exclude in the matrix of job a. The blocks run every version on every system.', 'The matrix list db of job a. The blocks do not have it.', 'max-parallel in the matrix of job a']);
  assert.match(texts(m('ubuntu-latest, windows-latest', '\n- run: if [ ${{ matrix.os }} = windows-latest ]; then x; fi')).join(), /it names the machine windows-latest/);
  // Without a Linux machine the blocks would run on one more: the machines stay out, the versions stay in.
  const none = m('windows-latest, macos-latest', '\n- run: echo ${{ matrix.os }}');
  assert.match(texts(none).join('\n'), /takes its machine from the matrix \(os\)[^]*it uses matrix, which the blocks do not have/);
  assert.equal(first(none, 'matrix')['onWindows'], undefined);
});

test('a list with one entry is no matrix', () => {
  const r = same(HEAD + job('a', NODE.replace('22', '${{ matrix.node }}') + '\n- run: echo ${{ matrix.os }}', MATRIX + '        os: [ubuntu-latest]\n        node: [22]\n').replace('ubuntu-latest\n', '${{ matrix.os }}\n'));
  assert.equal(types(r), 'start checkout setupNode npmCi runTests runCommand');
  assert.match(yaml(r), /node-version: '22'[^]*echo ubuntu-latest/);
  assert.match(texts(open(HEAD + job('a', NODE, MATRIX + '        os: [macos-15]\n').replace('ubuntu-latest\n', '${{ matrix.os }}\n'))).join(), /^Job a runs on macos-15\. The builder uses ubuntu-[\d.]+\.$/);
  // Values that only the extra entries have.
  const extra = open(HEAD + job('a', '- uses: actions/checkout@v5\n- run: echo $A', MATRIX + '        include:\n          - x: 1\n    env:\n      A: ${{ matrix.x }}\n'));
  assert.deepEqual(texts(extra), ['The matrix of job a. The blocks run it once.', 'The variable A of job a: it reads matrix, which the blocks do not have.', 'Step "echo $A" of job a: it uses A from env. It is left out.']);
});

test('the matrix file that GitHub offers', () => {
  const steps = '- uses: actions/checkout@v4\n- name: Use Node.js ${{ matrix.node-version }}\n  uses: actions/setup-node@v4\n  with:\n    node-version: ${{ matrix.node-version }}\n    cache: npm\n- run: npm ci\n- run: npm run build --if-present\n- run: npm test';
  const text = HEAD + job('build', steps, MATRIX + '        node-version: [18.x, 20.x, 22.x]\n'), r = same(text);
  assert.equal(types(r), 'start matrix checkout setupNode cache npmCi runCommand runTests');
  assert.ok(r.changes.includes('The cache of actions/setup-node becomes a Cache block.'));
  assert.deepEqual(texts(open(text.replace('cache: npm', 'cache: yarn'))), ['The input cache (yarn) of step "Use Node.js ${{ matrix.node-version }}"']);
  assert.equal((first(r, 'matrix'))['jobName'], 'build');
  assert.match(yaml(same(text.replace('  build:\n', '  build:\n    name: Node ${{ matrix.node-version }}\n'))), /name: 'Node \$\{\{ matrix\.node \}\}'/);
});

test('a matrix the blocks do not have runs once, with its last value', () => {
  const r = open(HEAD + job('a', '- uses: actions/checkout@v5\n- name: With ${{ matrix.db }}\n  run: echo ${{ matrix.db }}', MATRIX + '        db: [pg, my]\n'));
  assert.deepEqual(texts(r), ['The matrix of job a. The blocks run it once, with db my.']);
  assert.match(yaml(r), /'With my'[^]*echo my/);
});

test('a database is a block, and what is different is said', () => {
  const db = (more: string, env = ''): string => HEAD + job('a', '- uses: actions/checkout@v5\n- run: make', '    services:\n      db:\n        image: postgres:17\n        ports: ["5432:5432"]\n        options: --health-cmd "pg_isready" --health-interval 9s\n' + more + env);
  const env = '        env:\n          POSTGRES_PASSWORD: postgres\n          POSTGRES_DB: test\n', url = '    env:\n      PG: postgres://postgres:postgres@localhost:5432/test\n';
  const r = same(db(env, url));
  assert.equal(types(r), 'start services checkout runCommand');
  assert.deepEqual([first(r, 'services')['pgVersion'], first(r, 'services')['envName']], ['17', 'PG']);
  assert.match(yaml(r), /    env:\n      PG: postgres:/);
  assert.ok(same(db(env)).changes.includes('Job a also gets the variable DATABASE_URL with the address of its database.'));
  assert.deepEqual(texts(open(db(env.replace('test', 'shop').replace(': postgres\n', ': ${{ secrets.P }}\n') + '        volumes: [a]\n'))),
    ["Database db of job a: POSTGRES_PASSWORD is a secret. The block uses 'postgres'.", "Database db of job a: POSTGRES_DB is 'shop'. The block uses 'test'.", 'Database db of job a: volumes']);
  assert.match(texts(open(db(env).replace('5432:5432', '5432'))).join(), /its port is 5432\. The block uses 5432:5432/);
  assert.match(texts(open(db(env).replace('postgres:17', 'mongo:8'))).join(), /^services of job a: db \(mongo:8\)/);
});

test('steps of the new blocks', () => {
  const save = '- uses: actions/upload-artifact@v4\n  with:\n    name: site\n    path: out/\n    if-no-files-found: error\n    retention-days: 3', get = '- uses: actions/download-artifact@v4\n  with:\n    name: site\n    path: www';
  const text = HEAD + job('a', NODE + '\n- run: npm run lint\n' + save) + job('b', get + '\n- uses: actions/checkout@v5\n- run: make', '    needs: a\n');
  const r = open(text);
  assert.match(types(r), /^start checkout setupNode npmCi runTests checkCode saveFiles /);
  assert.match(types(r), /getFiles/);
  // Files that no Save files block keeps, and a save that works in another way, stay as they are.
  assert.equal(types(same(HEAD + job('a', '- uses: actions/checkout@v5\n' + save.replace('    if-no-files-found: error\n', '') + '\n' + get))), 'start checkout useAction useAction');
  // The lint has nothing to install it: it stays a command.
  assert.equal(types(same(HEAD + job('a', '- uses: actions/checkout@v5\n- run: npm run lint'))), 'start checkout runCommand');
});

// The file of these blocks opens as the same blocks and gives the same file, letter for letter.
function again(list: Item[]): Blocks {
  const was = graph(list), text = B.compile(was).files.find((f) => f.main)!.text;
  assert.deepEqual(B.compile(was).problems.filter((p) => p.level === 'error'), []);
  const r = open(text), now = yaml(r);
  assert.deepEqual(texts(r), []);
  assert.equal(now, text);
  assert.deepEqual(types(r).split(' ').sort(), was.nodes.map((n) => n.type).filter((t) => t !== 'dependabot').sort());
  return r;
}
const FILES: Item[] = [['saveFiles', { artifact: 'site', path: 'dist/\nREADME.md', days: '5' }]], START: Item = ['start', { onPR: true, onTag: true, onSchedule: true, cron: '5 4 * * 1' }];
test('files with the new blocks open again as the same blocks', () => {
  const set = { jobEnvironment: 'live', jobIf: "github.actor != 'x' || vars.GO == '1'", jobEnv: { A: 'b', URL: '${{ vars.URL }}' }, jobPermissions: { issues: 'write' } };
  again([START, ['matrix', { ...set, versions: '20, 22', onWindows: true, onMac: true, stopEarly: false }], ...NODE_BLOCKS, ['cache', { cacheFor: 'maven' }], ['runTests']]);
  again([START, ['matrix', { versions: '20, 22' }], ...NODE_BLOCKS, ['runCommand', { name: 'Build', command: 'make' }], ...FILES, ['checkout', { jobName: 'Use' }], ['getFiles', { artifact: 'site', path: 'x' }], ['runCommand', { name: 'Go', command: 'ls' }]].map((x, i): Item => (i === 7 ? [x[0] as string, x[1] as Record<string, unknown>, ['saveFiles', 'start']] : x as Item)));
  again([START, ['services', { ...set, service: 'Postgres' }], ['services', { service: 'Redis', envName: 'CACHE' }], ['services', { service: 'MySQL', envName: 'SQL' }], ...NODE_BLOCKS, ['cache', { cacheFor: 'my own', cachePath: 'a\nb', cacheKey: 'k-${{ runner.os }}' }], ['checkCode', { check: 'types' }], ['runTests']]);
  again([START, ['depReview', { severity: 'low' }]]);
  again([START, ['codeScan', { scanLang: 'go' }]]);
  for (const attach of ['', 'site']) for (const p of [{}, { tagFrom: 'version in package.json' }, { tagFrom: 'the VERSION file', draft: true }, { tagFrom: 'a tag I type', tag: 'v1' }]) again([START, ['checkout'], ...FILES, ['githubRelease', { attach, ...p, ...set }]]);
  again([START, ['matrix'], ...NODE_BLOCKS, ...FILES, ['githubRelease', { attach: 'site' }]]);
  again([START, ['releasePr', { releaseType: 'node', storedAs: 'MY_TOKEN' }]]);
  for (const sbom of [true, false]) again([START, ['checkout'], ...FILES, ['attest', { artifact: 'site', sbom }]]);
  for (const environment of ['', 'live']) again([START, ['checkout'], ...FILES, ['deployPages', { artifact: 'site', jobEnvironment: environment, jobIf: 'vars.GO' }]]);
  for (const p of [{ registry: 'ghcr.io', latest: true }, { registry: 'docker.io', imageName: 'me/app', context: 'x', dockerfile: 'x/D' }]) {
    const r = again([START, ['buildImage', p], ['scanImage', { cutoff: 'low' }], ['signImage']]);
    assert.equal(r.graph!.edges.length, 3);
  }
  for (const p of [{ role: 'arn:aws:iam::123456789012:role/x', region: 'eu-west-1' }, { cloud: 'Google Cloud', provider: 'p', account: 'a' }, { cloud: 'Azure', clientId: 'a', tenantId: 'b', subscription: 'c' }]) again([START, ['cloudLogin', { ...p, ...set }], ['runCommand', { name: 'Go', command: 'make' }]]);
  for (const p of [{}, { tell: 'Slack' }]) again([START, ...NODE_BLOCKS, ['runTests'], ['notify', p]]);
  again([START, ...NODE_BLOCKS, ['checkCode'], ['npmPublish'], ['notify'], ['dependabot']].map((x, i): Item => (i ? x as Item : ['start', { fileName: 'npm-publish.yml' }])));
});

test('a block that does not fit its job stays plain steps', () => {
  // A database runs only on Linux, so the blocks cannot hold this job with a Windows machine.
  const r = open(HEAD + job('a', '- uses: actions/checkout@v5\n- run: make', MATRIX + '        os: [ubuntu-latest, windows-latest]\n    services:\n      r:\n        image: redis:8\n        ports: ["6379:6379"]\n').replace('ubuntu-latest\n', '${{ matrix.os }}\n'));
  assert.equal(types(r), 'start checkout runCommand');
  assert.deepEqual(built(r).problems.filter((p) => p.level === 'error'), []);
  assert.match(texts(r).join('\n'), /The matrix of job a[^]*services of job a: r \(redis:8\)/);
  // A check beside the publish block does not hold it back.
  const text = B.compile(graph([['start', { fileName: 'npm-publish.yml' }], ...NODE_BLOCKS, ['checkCode', { waits: false }], ['npmPublish', {}, 'start']])).files[0]!.text, beside = same(text);
  assert.equal(first(beside, 'checkCode')['waits'], false);
  assert.equal(yaml(beside), text);
});

test('a job that does a little more or less than a block is no block', () => {
  const text = B.compile(graph([START, ['checkout'], ...FILES, ['deployPages', { artifact: 'site' }]])).files[0]!.text, no = (t: string): void => { assert.notEqual(t, text); assert.doesNotMatch(types(open(t)), /deployPages/); };
  no(text.replace("github.event_name == 'schedule' || ", ''));
  no(text.replace(/      pages: write\n/, ''));
  no(text.replace('group: pages', 'group: other'));
  no(text.replace('-f site/index.html', '-f site/index.htm'));
});

test('a job without checkout gets one, and it is said', () => {
  const r = same(HEAD + job('a', '- run: echo hi'));
  assert.equal(types(r), 'start checkout runCommand');
  assert.ok(r.changes.some((c) => /also checks out/.test(c)));
});

test('strange names stay text', () => {
  const r = open(HEAD + job('toString', '- uses: actions/checkout@v5\n- uses: acme/x@v1\n  with:\n    __proto__: 1\n    constructor: 2\n- run: echo'));
  assert.deepEqual(texts(r), ['The input __proto__ of step acme/x']);
  assert.match(yaml(r), /constructor: '2'/);
});

test('files made by the builder open again as the same file', () => {
  for (const key of ['test', 'matrix']) {
    const text = B.compile(B.fromTemplate(key)).files[0]!.text, r = same(text);
    assert.deepEqual([...workOf(readWorkflow(Y, yaml(r)))], [...workOf(readWorkflow(Y, text))]);
  }
});

const guide = (id: string, file: string): string => readFileSync(join(ROOT, 'guides', id, file), 'utf8');
const props = (r: Blocks) => r.graph!.nodes[0]!.props as Record<string, unknown>;
test('the publish file of each guide becomes its publish block', () => {
  for (const r of Object.values(B.PUBLISH)) {
    const text = guide(r.id, r.workflow), got = same(text);
    assert.equal(types(got), 'start ' + r.type);
    assert.equal(props(got)['fileName'], r.workflow);
    assert.equal(props(got)['paths'], r.pushPaths.join(', '));
    // Written in another way, with other versions of the actions: still the same jobs.
    const other = same(Y.stringify(Y.parse(text.replace(/@[0-9a-f]{40} # (v\d+)\S*/g, '@$1').replace('    needs: build\n', '    needs: [build]\n')), { lineWidth: 0, defaultStringType: 'QUOTE_DOUBLE' }));
    assert.equal(types(other), 'start ' + r.type);
    assert.equal(props(other)['fileName'], r.workflow);
    assert.ok(other.changes.some((c) => /^actions\/checkout v\d+ becomes v\d/.test(c)), other.changes.join());
    // A line of a script is not there: it may do something else, so it is not our job.
    assert.ok(!types(open(text.replace(/^ {12,}#.*\n/m, ''))).includes(r.type), r.id);
    // Another step: not our jobs any more. The publish job is left out, as before.
    const changed = open(text.replace('persist-credentials: false', 'persist-credentials: true'));
    assert.ok(!types(changed).includes(r.type) && changed.lost.length, r.id);
  }
});

test('files with a publish block open again as the same blocks', () => {
  for (const key of ['npm', 'testNpm', 'testPypi', 'testMaven', 'testCrates', 'testGo']) {
    const was = B.fromTemplate(key), text = B.compile(was).files[0]!.text, r = same(text);
    assert.equal(types(r), was.nodes.map((n) => n.type).join(' '));
    assert.equal(r.graph!.edges.length, was.edges.length, key);
    assert.equal(props(r)['fileName'], (B.props(was.nodes[0]!) as Record<string, unknown>)['fileName']);
    assert.deepEqual([...workOf(readWorkflow(Y, yaml(r)))], [...workOf(readWorkflow(Y, text))], key);
  }
  // A job after the block waits for it, and a job beside it does not.
  const g = B.fromTemplate('testCrates'), last = g.nodes.at(-1)!.id, step = (id: string, from: string): void => { g.nodes.push({ id, type: 'checkout', x: 0, y: 0, props: { jobName: id } }, { id: id + '2', type: 'runCommand', x: 0, y: 0, props: { command: 'make' } }); g.edges.push({ from, to: id }, { from: id, to: id + '2' }); };
  step('after', last); step('beside', g.nodes[0]!.id);
  const text = B.compile(g).files[0]!.text, r = same(text);
  assert.deepEqual([...workOf(readWorkflow(Y, yaml(r)))].sort(), [...workOf(readWorkflow(Y, text))].sort());
});

test('what the publish block does not keep is said', () => {
  const maven = open(guide('maven', 'maven-publish.yml').replace("AUTO_PUBLISH: 'false'", "AUTO_PUBLISH: 'true'").replace('env:\n', 'env:\n  MINE: 1\n'));
  assert.equal(types(maven), 'start mavenPublish');
  assert.deepEqual(texts(maven), ['env at the top of the file (MINE). The jobs of Publish to Maven Central do not get it.', "AUTO_PUBLISH is 'true'. The block uses 'false'."]);
  const npm = guide('npm', 'npm-publish.yml'), more = (needs: string): string => npm + '\n  site:\n    runs-on: ubuntu-24.04\n    needs: ' + needs + '\n    steps:\n      - uses: actions/checkout@v5\n      - run: make\n';
  assert.deepEqual(texts(open(more('publish'))), []);
  assert.match(texts(open(more('build')))[0]!, /^Job site waits only for job build\. After the block Publish to npm it waits for all its jobs\.$/);
  assert.ok(texts(open(npm.replace('cancel-in-progress: false', 'cancel-in-progress: true'))).includes('concurrency at the top of the file'));
  assert.ok(texts(open(npm.replace('default: true', 'default: false'))).includes('The inputs of workflow_dispatch'));
  // Two registries in one file: the first gets the block.
  const rename = (t: string): string => t.slice(t.indexOf('\njobs:\n') + 7).replace(/^  build:/m, '  b2:').replace(/^  publish:/m, '  p2:').replace(/needs: build\b/, 'needs: b2').replaceAll('needs.build.', 'needs.b2.');
  const two = open(npm + '\n' + rename(guide('crates', 'crates-publish.yml')));
  assert.equal(types(two), 'start npmPublish');
  assert.deepEqual(texts(two), ['b2', 'p2'].map((id) => 'Job ' + id + ': ' + PUBLISH_ONE + ' The whole job is left out.'));
});

test('the parts that fit of every guide file make a graph a link can hold, or none', async () => {
  let n = 0;
  for (const g of readdirSync(join(ROOT, 'guides'), { withFileTypes: true })) {
    if (!g.isDirectory()) continue;
    for (const f of readdirSync(join(ROOT, 'guides', g.name)).filter((x) => x.endsWith('.yml'))) {
      const r = open(readFileSync(join(ROOT, 'guides', g.name, f), 'utf8'));
      n++;
      assert.equal(!r.lost.length, Object.values(B.PUBLISH).some((x) => x.workflow === f), f);
      if (r.graph) assert.equal((await decodeFlow(await encodeFlow(r.graph)))?.nodes.length, r.graph.nodes.length);
    }
  }
  assert.ok(n >= 10);
});

test('big files stay fast', () => {
  const big = HEAD + job('a', '- uses: actions/checkout@v5') + '      - run: echo ${{ env.A }} $B\n'.repeat(4500);
  const many = 'env:\n' + Array.from({ length: 300 }, (_, i) => '  V' + i + ': 1\n').join('') + HEAD + Array.from({ length: 700 }, (_, i) => job('j' + i, '- run: make $V1x', i ? '    needs: j' + (i - 1) + '\n' : '')).join('');
  for (const text of [big, many]) {
    const t = performance.now();
    open(text);
    const ms = Math.round(performance.now() - t);
    if (ms > 800) console.log('open as blocks: ' + ms + ' ms');
    assert.ok(ms < 5000, ms + ' ms');
  }
});
