// Checks of the builder core: run with npm test, or `node tests/core/compile.test.ts`.
// - Every template compiles with no problems, and its files pass actionlint.
// - 500 random graphs with no warnings (or $GRAPHS of them): their files pass actionlint.
// - The fixed findings stay fixed, and compile() does not throw on odd or huge input.
// actionlint comes from $ACTIONLINT or the PATH; without it, the lint parts are skipped and
// said so.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CompileResult, Graph, GraphNode } from '../../src/builder/core/compile.ts';
import { test } from '../harness.ts';
import { makeBuilder } from './guide-files.ts';

const B = makeBuilder();
const COUNT = +(process.env.GRAPHS || 500);
function findActionlint(): string | null {
  for (const c of [process.env.ACTIONLINT, 'actionlint'].filter((x): x is string => !!x)) {
    try { execFileSync(c, ['-version'], { stdio: 'ignore' }); return c; } catch { /* try the next one */ }
  }
  return null;
}
const lint = findActionlint();
// Lint the YAML files of many results in one actionlint run. Returns actionlint's output, '' when fine.
// actionlint also runs shellcheck on the scripts when that is installed, as on GitHub's machines.
function lintAll(results: CompileResult[], ...options: string[]): string {
  if (!lint) return '';
  const dir = mkdtempSync(join(tmpdir(), 'shipblocks-core-'));
  try {
    const paths: string[] = [];
    results.forEach((r, i) => {
      for (const f of r.files) {
        if (f.lang !== 'yaml') continue;
        const p = join(dir, String(i), f.path);
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, f.text);
        paths.push(p);
      }
    });
    try { execFileSync(lint, ['-no-color', '-oneline', ...options, ...paths], { cwd: dir, stdio: 'pipe', maxBuffer: 1 << 26 }); return ''; }
    catch (e) { return String((e as { stdout?: unknown }).stdout || e); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const notInfo = (r: CompileResult) => r.problems.filter((p) => p.level !== 'info');
function chain(list: Array<[string, Record<string, unknown>?]>, pre = 'n'): Graph {
  const nodes: GraphNode[] = list.map(([type, props], i) => ({ id: pre + i, type, x: 0, y: 0, props: { ...(props || {}) } }));
  return { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id })) };
}
const texts = (r: CompileResult) => r.problems.map((p) => p.level + ': ' + p.text);
const SHA = '0057852bfaa89a56745cba8c7296529d2fc39830';

// ---------- templates ----------
const tpl: CompileResult[] = [];
for (const key of Object.keys(B.TEMPLATES)) {
  test('template ' + key + ' has no problems', () => {
    const r = B.compile(B.fromTemplate(key));
    assert.deepEqual(notInfo(r), []);
    tpl.push(r);
  });
}
test('templates pass actionlint', () => assert.equal(lintAll(tpl), ''));

// ---------- fixed findings ----------
test('#5 Use an action needs exactly the ticked types', () => {
  const g = chain([['start'], ['useAction', { action: 'actions/cache', ref: 'v4', sha: SHA, needs: ['deps'] }]]);
  assert.deepEqual(B.io(g.nodes[1]!).needs, ['deps']);
  assert.ok(texts(B.compile(g)).includes('error: Needs installed npm packages. Add Install npm packages above it.'));
  const ok = chain([['start'], ['checkout'], ['setupNode'], ['npmCi'], ['useAction', { action: 'actions/cache', ref: 'v4', sha: SHA, needs: ['deps'], gives: ['tested'] }]]);
  assert.deepEqual(notInfo(B.compile(ok)), []);
});
test('#6 a SHA typed in capitals is pinned, in lower case, with no comment', () => {
  const g = chain([['start'], ['checkout'], ['useAction', { action: 'actions/cache', ref: SHA.toUpperCase(), needs: ['code'], gives: ['tested'] }]]);
  const r = B.compile(g);
  assert.ok(r.files[0]!.text.includes('uses: actions/cache@' + SHA + '\n'));
  assert.ok(!texts(r).some((t) => t.includes('Not pinned')));
});
test('#10 untrusted text in the script of actions/github-script gets a warning', () => {
  const g = chain([['start', { onPR: true }], ['checkout'], ['useAction', { action: 'actions/github-script', ref: 'v7', sha: SHA, needs: ['code'], gives: ['tested'],
    meta: { name: 'GitHub Script', inputs: { script: { description: 'x', required: true } }, outputs: {} }, with: { script: 'console.log("${{ github.event.pull_request.title }}")' } }]]);
  assert.ok(texts(B.compile(g)).some((t) => t.startsWith('warn: Input script: github.event and github.head_ref can hold text from anyone')));
});
test('#10 the whole github context in a command gets the same warning', () => {
  const unsafe = (command: string) => texts(B.compile(chain([['start'], ['checkout'], ['runCommand', { command }]]))).some((t) => t.startsWith('warn: Command: github.event and github.head_ref can hold text from anyone'));
  for (const c of ["echo '${{ toJSON(github) }}'", 'echo ${{ fromJSON(toJSON(github)).event.issue.title }}', "echo ${{ github[format('{0}', 'event')].issue.title }}", "echo ${{ toJSON(github || 'x') }}"]) assert.ok(unsafe(c), c);
  for (const c of ['echo ${{ github.sha }}', "echo ${{ github['ref_name'] }}", 'echo ${{ toJSON(github.actor) }}', 'echo ${{ toJSON(env) }}']) assert.ok(!unsafe(c), c);
});
test('#13 steps.<id>.outputs.<name> of a step above is checked, not soft', () => {
  const g = chain([['start'], ['checkout'],
    ['useAction', { action: 'actions/cache', ref: 'v4', sha: SHA, stepId: 'cache', needs: ['code'], meta: { name: 'Cache', inputs: { path: {} }, outputs: { 'cache-hit': {} } }, with: { path: 'x' } }],
    ['runCommand', { name: 'Use it', command: 'echo "${{ steps.cache.outputs.cache-hit }}"' }]]);
  const r = B.compile(g);
  assert.deepEqual(notInfo(r), []);
  assert.equal(lintAll([r]), '');
  const g2 = structuredClone(g);
  (g2.nodes[3]!.props as Record<string, string>).command = 'echo "${{ steps.cache.outputs.nope }}"';
  assert.ok(texts(B.compile(g2)).some((t) => t.includes('The builder cannot check this ${{ }}')));
});
test('#17 newProps gives what a click adds, and previewCode shows it', () => {
  const g = B.fromTemplate('matrix');
  const py = g.nodes.find((n) => n.type === 'setupPython')!;
  const extra = B.newProps(g, 'runTests', py.id);
  assert.deepEqual(extra, { language: 'python' });
  assert.ok(B.previewCode('runTests', extra, g.nodes[0]!.props)!.code.includes('python -m pytest'));
  assert.deepEqual(B.newProps(g, 'checkout', py.id), {});
});
test('#20 deeply nested ${{ }} does not throw: it gets the soft warning', () => {
  for (const cmd of ['echo ${{ ' + '('.repeat(5000) + 'github.sha' + ')'.repeat(5000) + ' }}', 'echo ${{ ' + '!'.repeat(20000) + 'x }}', 'echo ${{ ' + '('.repeat(5000) + ' }}',
    'echo ${{ ' + 'format('.repeat(3000) + "'a'" + ')'.repeat(3000) + ' }}', 'echo ${{ ' + 'github['.repeat(3000) + '0' + ']'.repeat(3000) + ' }}']) {
    const r = B.compile(chain([['start'], ['checkout'], ['runCommand', { command: cmd }]]));
    assert.ok(texts(r).includes('warn: Command: The builder cannot check this ${{ }}. Check the file with actionlint.'), cmd.slice(0, 40));
  }
  const r = B.compile(chain([['start'], ['checkout'], ['runCommand', { command: 'echo ${{ ' + '('.repeat(500) + 'github.head_ref' + ')'.repeat(500) + ' }}' }]]));
  assert.ok(texts(r).some((t) => t.startsWith('warn: Command: github.event and github.head_ref')));
});
test('#21 block ids that every object has (toString, __proto__ ...) work', () => {
  const ids = ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty'];
  const g: Graph = { nodes: [{ id: 'hasOwnProperty', type: 'start', x: 0, y: 0, props: {} }].concat(ids.slice(0, 4).map((id, i) => ({ id, type: ['checkout', 'setupNode', 'npmCi', 'runTests'][i]!, x: 0, y: 0, props: {} }))), edges: [] };
  g.edges = g.nodes.slice(1).map((n, i) => ({ from: g.nodes[i]!.id, to: n.id }));
  const r = B.compile(g);
  assert.deepEqual(notInfo(r), []);
  for (const id of ids) assert.ok(B.blockCode(g, id, r), id);
  assert.equal(B.compile({ nodes: [g.nodes[0]!, { id: 'toString', type: 'checkout', x: 0, y: 0, props: {} }], edges: [] }).problems[0]!.text.startsWith('Not joined to Start'), true);
  B.layout(structuredClone(g));
  assert.ok(texts(B.compile(chain([['start'], ['checkout'], ['runCommand', { command: 'echo ${{ constructor() }}' }]]))).some((t) => t.includes('GitHub cannot read')));
  assert.equal(B.compile(chain([['start'], ['checkout'], ['runCommand', { name: 'constructor', command: 'make' }]])).jobs[0], 'constructor');
});
test('#22 ${{ }} that actionlint rejects gets a warning', () => {
  for (const e of ['github.sha < strategy.fail-fast', 'contains(github.sha, true)', 'contains(runner.os, null)', "join(runner.debug || 3, ',')", 'contains(3 && github.sha, github.event.commits.*.id)', "fromJSON('{\"a\":1}').zz", '!env && strategy', "'a' && (env) || vars", "fromJSON('[1]')[true]", 'github.*[env.A]', '1 < 2 != false', 'vars == env == true']) {
    const r = B.compile(chain([['start'], ['checkout'], ['runCommand', { command: 'echo "${{ ' + e + ' }}"' }]]));
    assert.ok(texts(r).some((t) => t.startsWith('warn: Command: The builder cannot check')), e);
  }
  for (const e of ["env && 'x'", "null || 'a'", '(1 < 2) != false', 'github.sha']) {
    const r = B.compile(chain([['start'], ['checkout'], ['runCommand', { command: 'echo "${{ ' + e + ' }}"' }]]));
    assert.deepEqual(notInfo(r), [], e);
  }
});
test('numbers and true or false from github, job and strategy are checked as such', () => {
  const run = (e: string) => B.compile(chain([['start'], ['checkout'], ['runCommand', { command: 'echo "${{ ' + e + ' }}"' }]]));
  const fine: CompileResult[] = [];
  for (const n of ['strategy.job-index', 'strategy.job-total', 'strategy.max-parallel', 'job.check_run_id', 'github.retention_days', 'github.artifact_cache_size_limit']) {
    for (const e of ["fromJSON('[1]')[" + n + ']', n + ' < 1', "startsWith(github.sha, " + n + ')']) {
      const r = run(e);
      assert.deepEqual(notInfo(r), [], e);
      fine.push(r);
    }
  }
  assert.equal(lintAll(fine), '');
  for (const b of ['github.ref_protected', 'strategy.fail-fast']) {
    for (const e of ['startsWith(' + b + ", 't')", 'contains(github.sha, ' + b + ')', b + ' < 1', "fromJSON('[1]')[" + b + ']']) {
      const r = run(e);
      assert.ok(texts(r).some((t) => t.startsWith('warn: Command: The builder cannot check')), e);
      if (lint) assert.notEqual(lintAll([r]), '', e);
    }
  }
});
test('#15 long runs of spaces and new lines take linear time', () => {
  const t0 = Date.now();
  B.compile(chain([['start'], ['checkout'], ['runCommand', { command: 'a' + ' '.repeat(200000) + 'b\n' + '\n'.repeat(200000) + 'c' }],
    ['useAction', { action: 'a/b', ref: 'v1', sha: SHA, with: { v: 'a' + '\n'.repeat(200000) + 'b' }, needs: ['code'] }]]));
  assert.ok(Date.now() - t0 < 2000, 'took ' + (Date.now() - t0) + ' ms');
});

test('a step name becomes the job name only when it works there', () => {
  const job = (name: string) => {
    const r = B.compile(chain([['start'], ['checkout'], ['runCommand', { name, command: 'make' }]]));
    assert.deepEqual(notInfo(r), [], name);
    assert.equal(lintAll([r]), '', name);
    return r.jobs[0];
  };
  assert.equal(job('Build'), 'Build');
  assert.equal(job('Build ${{ github.ref_name }}'), 'Build ${{ github.ref_name }}');
  for (const e of ['runner.os', 'env.TARGET', "hashFiles('**/x')"]) assert.equal(job('Build ${{ ' + e + ' }}'), 'Job 1');
});
test('a command that starts with an indented no-break space keeps its indent', () => {
  for (const c of ['\u00a0', '\ufeff', '\u3000']) {
    const r = B.compile(chain([['start'], ['checkout'], ['runCommand', { command: '  ' + c + '\nnpm test' }]]));
    assert.ok(r.files[0]!.text.includes('run: |2\n            ' + c + '\n          npm test\n'), JSON.stringify(c));
    // The script is broken on purpose: only the YAML counts here.
    assert.equal(lintAll([r], '-shellcheck='), '');
  }
});

// ---------- adding a block ----------
test('insertAfter puts a block into a chain, or starts a branch where lines split', () => {
  const g = chain([['start'], ['checkout'], ['runTests']]);
  const node = (id: string): GraphNode => ({ id, type: 'setupNode', x: 0, y: 0, props: {} });
  assert.equal(B.insertTakesOver(g, 'n1'), true);
  const mid = B.insertAfter(g, node('new'), 'n1');
  assert.deepEqual(mid.edges, [{ from: 'n0', to: 'n1' }, { from: 'new', to: 'n2' }, { from: 'n1', to: 'new' }]);
  assert.equal(mid.nodes.length, 4);
  assert.equal(g.edges.length, 2);
  const end = B.insertAfter(g, node('new'), 'n2');
  assert.deepEqual(end.edges, [...g.edges, { from: 'n2', to: 'new' }]);
  // Two lines out: both stay, and the new block gets a free spot one row below.
  const split: Graph = { nodes: [...g.nodes, { id: 'b', type: 'runCommand', x: 0, y: B.STEP_Y }], edges: [...g.edges, { from: 'n1', to: 'b' }] };
  assert.equal(B.insertTakesOver(split, 'n1'), false);
  const added = B.insertAfter(split, node('new'), 'n1');
  assert.deepEqual(added.edges, [...split.edges, { from: 'n1', to: 'new' }]);
  const at = added.nodes[added.nodes.length - 1]!;
  assert.deepEqual([at.x, at.y], [B.STEP_X, B.STEP_Y]);
});
test('freeSpot gives the nearest spot that covers no block', () => {
  const at = (id: string, x: number, y: number): GraphNode => ({ id, type: 'checkout', x, y });
  const g: Graph = { nodes: [at('a', 0, 0), at('b', B.STEP_X, 0)], edges: [] };
  assert.deepEqual(B.freeSpot(g, 0, B.STEP_Y), { x: 0, y: B.STEP_Y });
  assert.deepEqual(B.freeSpot(g, 0, 0), { x: 2 * B.STEP_X, y: 0 });
  assert.deepEqual(B.freeSpot(g, 0, 0, 'a'), { x: 0, y: 0 });
  assert.deepEqual(B.freeSpot(null, -50, 10), { x: 0, y: 10 });
});
test('suggestLang takes the nearest language set up above in the same job', () => {
  const g = chain([['start'], ['checkout'], ['setupNode'], ['setupPython'], ['runCommand', { command: 'x' }]]);
  assert.equal(B.suggestLang(g, 'n1'), 'node');
  assert.equal(B.suggestLang(g, 'n2'), 'node');
  assert.equal(B.suggestLang(g, 'n4'), 'python');
  // With two lines out of n4, a new block starts a job of its own.
  g.nodes.push({ id: 'p', type: 'runTests', x: 0, y: 0 }, { id: 'q', type: 'runTests', x: 0, y: 0 });
  g.edges.push({ from: 'n4', to: 'p' }, { from: 'n4', to: 'q' });
  assert.equal(B.suggestLang(g, 'n4'), 'node');
  // A chain that Start does not reach.
  const loose = chain([['setupGo'], ['runCommand', { command: 'x' }]]);
  assert.equal(B.suggestLang(loose, 'n1'), 'go');
});
test('Rust tests need only the code, and count as tests', () => {
  const g = chain([['start', { onPR: true }], ['checkout'], ['runTests', { language: 'rust' }], ['cratesPublish']]), r = B.compile(g);
  assert.deepEqual(r.problems, []);
  assert.match(r.files[0]!.text, /- name: Run tests\n {8}run: \|\n {10}cargo test\n/);
  assert.deepEqual(r.types.n2!.needs, ['code']);
  // Beside the publish block they stop it, as for other languages.
  const beside: Graph = { nodes: g.nodes, edges: [{ from: 'n0', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n0', to: 'n3' }] };
  assert.ok(texts(B.compile(beside)).includes('error: Publish to crates.io must come after the tests. Join Run tests (Test, cargo test) to it.'));
  // Another tool in the command still needs its language.
  assert.ok(texts(B.compile(chain([['start'], ['checkout'], ['runTests', { language: 'rust', command: 'npm test' }]]))).some((t) => t.includes('The command uses Node.js')));
  assert.ok(!texts(B.compile(chain([['start'], ['checkout'], ['runCommand', { command: 'cargo build' }]]))).some((t) => t.includes('Rust')));
});
test('suggestLang finds Rust by a cargo command, an action or the crates block', () => {
  const lang = (list: Parameters<typeof chain>[0], id: string): string => B.suggestLang(chain(list), id);
  assert.equal(lang([['start'], ['checkout'], ['runCommand', { command: 'cargo build --release' }]], 'n2'), 'rust');
  assert.equal(lang([['start'], ['checkout'], ['useAction', { action: 'dtolnay/rust-toolchain', ref: 'stable' }]], 'n2'), 'rust');
  assert.equal(lang([['start'], ['checkout'], ['runTests', { language: 'rust' }]], 'n2'), 'rust');
  assert.equal(lang([['start'], ['checkout'], ['cratesPublish']], 'n1'), 'rust');
  assert.equal(lang([['start'], ['checkout'], ['pypiPublish']], 'n1'), 'python');
  // A language set up in the job wins over the registry.
  assert.equal(lang([['start'], ['checkout'], ['setupNode'], ['cratesPublish']], 'n2'), 'node');
  const g = chain([['start'], ['checkout'], ['cratesPublish']]);
  assert.equal(B.canAdd(g, 'runTests', 'n1', B.newProps(g, 'runTests', 'n1')), '');
  assert.deepEqual(B.newProps(g, 'runTests'), { language: 'rust' });
});
test('saved Run tests blocks keep their language', () => {
  const g = B.migrate(chain([['start'], ['runTests', { command: 'cargo test --all' }], ['runTests', { command: 'npm test' }], ['runTests', { language: 'node', command: 'cargo test' }], ['runTests', { language: 'cobol' }]]));
  assert.deepEqual(g.nodes.slice(1).map((n) => B.props(n).language), ['rust', 'node', 'node', 'node']);
});
test('every template is in the menu once, with short names only for the registries', () => {
  const items = B.TEMPLATE_GROUPS.flatMap((g) => g.items);
  assert.deepEqual(items.map((i) => i.key).sort(), Object.keys(B.TEMPLATES).sort());
  for (const i of items) {
    if (!i.icon) { assert.equal(i.name, B.TEMPLATES[i.key]!.title); continue; }
    const r = Object.values(B.PUBLISH).find((x) => x.name === i.name)!;
    assert.deepEqual([B.TEMPLATES[i.key]!.nodes.at(-1)![0], i.icon], [r.type, r.icon]);
  }
});
test('wouldLoop and canConnect refuse a line that makes a loop', () => {
  const g = chain([['start'], ['checkout'], ['setupNode'], ['npmCi']]);
  assert.equal(B.wouldLoop(g, 'n3', 'n1'), true);
  assert.equal(B.wouldLoop(g, 'n1', 'n1'), true);
  assert.equal(B.wouldLoop(g, 'n1', 'n3'), false);
  assert.notEqual(B.canConnect(g, 'n3', 'n1'), '');
});

// ---------- compile never throws ----------
test('10 million characters inside ${{ }} do not throw', () => {
  const n = 1e7;
  for (const e of ["'" + 'a'.repeat(n) + "'", "'" + "''".repeat(n / 2) + "'", "'" + "''".repeat(n / 2), "'" + 'a'.repeat(n), '1'.repeat(n), ' '.repeat(n) + "'a'"]) {
    B.compile(chain([['start'], ['checkout'], ['runCommand', { command: 'echo ${{ ' + e + ' }}' }]]));
  }
});
test('a loop of 20000 blocks, a chain of 2000 jobs and a 300000-line command do not throw', () => {
  const n = 20000;
  const loop: Graph = { nodes: [{ id: 's', type: 'start', x: 0, y: 0 }], edges: [{ from: 's', to: 'c0' }] };
  for (let i = 0; i < n; i++) { loop.nodes.push({ id: 'c' + i, type: 'checkout', x: 0, y: 0 }); loop.edges.push({ from: 'c' + i, to: 'c' + ((i + 1) % n) }); }
  assert.equal(B.compile(loop).problems.filter((p) => p.text.includes('part of a loop')).length, n);
  // Each runCommand has two lines out, so each starts a job that waits for the one before.
  const jobs: Graph = { nodes: [{ id: 's', type: 'start', x: 0, y: 0 }, { id: 'c', type: 'checkout', x: 0, y: 0 }], edges: [{ from: 's', to: 'c' }] };
  let prev = 'c';
  for (let i = 0; i < 2000; i++) {
    jobs.nodes.push({ id: 'r' + i, type: 'runCommand', x: 0, y: 0, props: { command: 'make' } }, { id: 'x' + i, type: 'runTests', x: 0, y: 0 });
    jobs.edges.push({ from: prev, to: 'r' + i }, { from: prev, to: 'x' + i });
    prev = 'r' + i;
  }
  assert.ok(B.compile(jobs).jobs.length > 2000);
  const big = chain([['start'], ['checkout'], ['runCommand', { command: 'echo x\n'.repeat(300000) }]]);
  const r = B.compile(big);
  assert.ok(B.blockCode(big, 'n2', r)!.code.length > 300000);
});
test('odd saved values do not throw', () => {
  const odd: Graph = { nodes: [
    { id: 's', type: 'start', x: 0, y: 0, props: null }, { id: 'a', type: 'bogus', x: 0, y: 0, props: [] },
    { id: 'b', type: 'useAction', x: 0, y: 0, props: { with: { __proto__: 'x', toString: '${{ ' }, meta: { inputs: { constructor: 5 }, outputs: 'x' }, needs: 'deps' } },
    { id: 'c', type: 'runTests', x: 0, y: 0, props: 'str' }, { id: 'd', type: 'toString', x: 0, y: 0 }], edges: [
    { from: 's', to: 'a' }, { from: 's', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'b' }, { from: 'x', to: 'b' }, { from: 's', to: 'd' }] };
  B.compile(odd);
  B.canConnect(odd, 's', 'c'); B.canAdd(odd, 'runTests', 'b'); B.migrate(structuredClone(odd));
});

test('an unknown block type does not throw in any function that takes a graph', () => {
  const bad: unknown[] = ['bogus', 'toString', 'constructor', '__proto__', '', undefined, null, 5, {}, ['start'], { toString: null }];
  for (const t of bad) {
    const type = t as string, name = JSON.stringify(t) + '';
    // Start > u > Check out > Run tests, with a second line from Start to Set up Go.
    const g = chain([['start'], [type], ['checkout'], ['runTests']]);
    g.nodes.push({ id: 'go', type: 'setupGo', x: 0, y: 0 });
    g.edges.push({ from: 'n0', to: 'go' });
    const ids = [...g.nodes.map((n) => n.id), 'gone'];
    assert.equal(B.known(type), false, name);
    assert.deepEqual(B.defaults(type), {}, name);
    assert.deepEqual(B.props(g.nodes[1]!), {}, name);
    assert.deepEqual(B.io(g.nodes[1]!), { needs: [], gives: [] }, name);
    assert.equal(B.previewCode(type), null, name);
    assert.ok(texts(B.compile(g)).some((x) => x.startsWith('error: Unknown block: ')), name);
    B.migrate(structuredClone(g)); B.layout(structuredClone(g));
    for (const id of ids) {
      assert.equal(B.suggestLang(g, id), id === 'go' ? 'go' : 'node', name);
      B.newProps(g, 'runTests', id); B.blockCode(g, id); B.insertAfter(structuredClone(g), { id: 'new', type, x: 0, y: 0 }, id);
      assert.ok(B.canAdd(g, type, id).startsWith('Unknown block: '), name);
      for (const k of Object.keys(B.BLOCKS)) B.canAdd(g, k, id);
      for (const to of ids) B.canConnect(g, id, to);
    }
    // On a loop: the reason still names the block.
    const loop: Graph = { nodes: g.nodes, edges: [...g.edges, { from: 'n2', to: 'n1' }] };
    assert.equal(B.canAdd(loop, 'checkout', 'n1'), 'Unknown block: It is part of a loop or runs after one. Fix the loop first.', name);
  }
});

// ---------- random graphs with no warnings pass actionlint ----------
let seed = 7;
function rnd(): number { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
const SAFE = ['echo hi', 'make build', 'echo "${{ github.sha }}"', 'echo "${{ runner.os }}"', "echo '${{ format('{0}-x', github.ref_name) }}'", 'echo "${{ steps.cache.outputs.cache-hit }}"',
  'echo "${{ env.A || \'x\' }}"', '  indented\n  two lines', 'echo "${{ hashFiles(\'**/package-lock.json\') }}"', 'echo "${{ inputs.dry_run }}"', 'echo ready\n\n\n', "echo 'it''s'"];
function sane(): Graph {
  const g = B.fromTemplate(pick(['test', 'npm', 'testNpm', 'matrix']));
  const start = g.nodes[0]!.props as Record<string, unknown>;
  start.workflowName = pick(['Release', 'CI: main', "it's #1", 'Test ${{ x']).replace('${{ x', 'x');
  start.onTag = rnd() < 0.3; start.tags = pick(['v*', 'v[0-9]*', 'release-*']);
  start.branches = pick(['main', 'main, dev', 'feat/**']);
  if (rnd() < 0.3) start.paths = pick(['src/**', '**/*.js, package.json', '!docs/**, **']);
  if (start.onTag && !start.onPush && g.nodes.some((n) => n.type === 'npmPublish')) start.onTag = false;
  const tail = g.nodes.filter((n) => n.type !== 'npmPublish' && n.type !== 'start' && !g.edges.some((e) => e.from === n.id));
  let id = 0;
  for (const t of tail) {
    let prev = t.id;
    const n = Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const nid = 'x' + id++;
      const kind = pick(['runCommand', 'runCommand', 'useAction']);
      const props: Record<string, unknown> = kind === 'runCommand'
        ? { name: pick(['Build', 'Lint ${{ github.ref_name }}', 'it\'s "x"']), command: pick(SAFE), uses: 'none' }
        : { action: pick(['actions/cache', 'actions/upload-artifact']), ref: pick(['v4', 'v4.2.0']), sha: SHA, stepId: i === 0 ? 'cache' : 'step' + i, needs: ['code'], gives: ['tested'],
            meta: { name: 'Act', inputs: { path: { description: 'p' }, key: { description: 'k' }, 'if-no-files-found': {} }, outputs: { 'cache-hit': {} } },
            with: { path: pick(['dist', 'a\nb\n', '  lead\n  x', '${{ github.workspace }}/out']), key: pick(['k-${{ hashFiles(\'x\') }}', 'on', 'true', '']) } };
      g.nodes.push({ id: nid, type: kind, x: 0, y: 0, props });
      g.edges.push({ from: prev, to: nid });
      if (rnd() < 0.8) prev = nid;
    }
  }
  if (rnd() < 0.3) (g.nodes[1]!.props as Record<string, unknown>).jobName = pick(['Main job', '${{ github.ref_name }} job', 'it\'s']);
  return g;
}
test(COUNT + ' random graphs with no warnings pass actionlint', () => {
  const ok: CompileResult[] = [];
  for (let tries = 0; ok.length < COUNT && tries < COUNT * 20; tries++) {
    const r = B.compile(sane());
    if (!notInfo(r).length) ok.push(r);
  }
  assert.equal(ok.length, COUNT, 'only ' + ok.length + ' graphs with no warnings');
  assert.equal(lintAll(ok), '');
});

if (!lint) console.log('SKIP actionlint: not found (set ACTIONLINT or put it on the PATH)');
