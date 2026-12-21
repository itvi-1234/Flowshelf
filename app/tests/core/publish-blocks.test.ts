// The publish blocks of every registry: run with npm test, or
// `node tests/core/publish-blocks.test.ts`.
// 1. The jobs in the file are the jobs of the guide, except for the ids and where env: is.
// 2. Alone and after tests, the files pass actionlint ($ACTIONLINT or the PATH).
// 3. Messages, names and extra files are right for each registry.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { readGuideFiles } from '../../scripts/guide-files.ts';
import type { CompileResult, Graph, GraphNode } from '../../src/builder/core/compile.ts';
import type { RegistryData } from '../../src/builder/core/blocks-data.ts';
import { PUBLISH_ONE } from '../../src/builder/core/registries.ts';
import { test } from '../harness.ts';
import { makeBuilder, ROOT } from './guide-files.ts';

const B = makeBuilder(), files = readGuideFiles(ROOT), ALL: RegistryData[] = Object.values(B.PUBLISH);
type Job = Record<string, unknown> & { needs?: string | string[]; if?: string; env?: Record<string, string>; permissions?: Record<string, string> };
interface Flow { name: string; concurrency?: Record<string, unknown>; on: { push: { paths?: string[] }; workflow_dispatch: unknown }; env?: Record<string, string>; jobs: Record<string, Job> }
const flow = (t: string): Flow => parse(t) as Flow;
const main = (r: CompileResult): string => r.files.find((f) => f.main)!.text;
const texts = (r: CompileResult): string[] => r.problems.map((p) => p.level + ': ' + p.text);
const notInfo = (r: CompileResult): string[] => texts(r).filter((t) => !t.startsWith('info: '));
function chain(list: Array<[string, Record<string, unknown>?]>): Graph {
  const nodes: GraphNode[] = list.map(([type, props], i) => ({ id: 'n' + i, type, x: 0, y: 0, props: { ...(props || {}) } }));
  return { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id })) };
}
const TESTS: Array<[string, Record<string, unknown>?]> = [['checkout'], ['setupGo'], ['runTests', { language: 'go' }]];
const alone = (r: RegistryData, start = {}): Graph => chain([['start', { fileName: r.workflow, ...start }], [r.type]]);
const tested = (r: RegistryData, start = {}): Graph => chain([['start', { fileName: 'my-flow.yml', onPR: true, ...start }], ...TESTS, [r.type]]);

function findActionlint(): string | null {
  for (const c of [process.env.ACTIONLINT, 'actionlint'].filter((x): x is string => !!x)) {
    try { execFileSync(c, ['-version'], { stdio: 'ignore' }); return c; } catch { /* try the next one */ }
  }
  return null;
}
const lint = findActionlint();
function lintAll(results: CompileResult[]): string {
  if (!lint) return '';
  const dir = mkdtempSync(join(tmpdir(), 'shipblocks-publish-'));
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
    try { execFileSync(lint, ['-no-color', '-oneline', ...paths], { cwd: dir, stdio: 'pipe', maxBuffer: 1 << 26 }); return ''; }
    catch (e) { return String((e as { stdout?: unknown }).stdout || e); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

for (const r of ALL) {
  test(r.title + ': the jobs are the jobs of the guide', () => {
    const guide = flow(files[r.source]!), ids = Object.keys(guide.jobs), id = (x: string): string => r.id + '-' + x;
    for (const [g, before] of [[alone(r), null], [tested(r), 'test']] as const) {
      const out = B.compile(g), made = flow(main(out));
      assert.deepEqual(notInfo(out), []);
      assert.equal(made.env, undefined);
      assert.deepEqual(Object.keys(made.jobs), [...(before ? [before] : []), ...ids.map(id)]);
      assert.deepEqual(made.on.workflow_dispatch, guide.on.workflow_dispatch);
      ids.forEach((x, i) => {
        const want = structuredClone(guide.jobs[x]!), got = structuredClone(made.jobs[id(x)]!);
        // The env: of the guide's workflow is on the jobs: the values each job uses.
        for (const [k, v] of Object.entries(got.env ?? {})) assert.equal(v, guide.env![k], k);
        for (const k of Object.keys(guide.env ?? {})) assert.equal(k in (got.env ?? {}), new RegExp('\\b' + k + '\\b').test(JSON.stringify(want)), x + ' ' + k);
        delete got.env;
        if (i === 0 && before) { assert.deepEqual(got.needs, [before]); delete got.needs; }
        if (want.needs) want.needs = id(want.needs as string);
        const text = JSON.stringify(want).replace(/\bneeds\.(\w+)\./g, (_m, a: string) => 'needs.' + id(a) + '.');
        assert.deepEqual(got, JSON.parse(text));
      });
      // Line for line too: the comments stay.
      const rest = new Set(main(out).split('\n').map((l) => l.trim()));
      for (const l of files[r.source]!.split(/^jobs:$/m)[1]!.split('\n')) if (/^\s+#/.test(l)) assert.ok(rest.has(l.trim()), l);
    }
  });
  test(r.title + ': the file name, the header and the other files', () => {
    const out = B.compile(tested(r)), text = main(out), head = text.slice(0, text.indexOf('\non:'));
    assert.ok(head.includes('# Put this file at .github/workflows/my-flow.yml.'));
    for (const l of head.slice(0, head.indexOf(r.header[0]!)).split('\n')) assert.ok(l.length <= 80, l);
    assert.equal(head.includes('trusts one workflow file name'), r.trusted);
    if (r.trusted) assert.ok(head.replace(/\n# /g, ' ').includes('change the trusted publisher on ' + r.site + ' and PUBLISH_WORKFLOW in '));
    const guideName = flow(files[r.source]!).name;
    for (const f of out.files) {
      // The user's workflow has a name of its own, so no text may send people to the guide's name.
      if (!f.main) assert.ok(!f.text.includes(guideName), f.path + ' has the name ' + guideName);
      // Every place that must follow the name does. A script has the name only as its last resort.
      if (f.lang === 'yaml' || f.into) assert.ok(!f.text.includes(r.workflow), f.path);
      for (const m of f.text.matchAll(/PUBLISH_WORKFLOW: (.*)/g)) {
        assert.equal(m[1], 'my-flow.yml');
        assert.ok(head.includes(f.path.split('/').pop()!), f.path);
      }
    }
    // With the name of the guide, the other files are the guide's own.
    for (const f of B.compile(alone(r)).files.filter((x) => !x.main)) assert.equal(f.text, files['guides/' + r.id + '/' + f.path.split('/').pop()!]);
    const note = B.previewCode(r.type)!.note;
    assert.ok(note.startsWith('Also adds 3 files: '), note);
    assert.equal(note.includes('in your pom.xml'), r.id === 'maven');
  });
  test(r.title + ': the triggers and the messages', () => {
    const paths = flow(main(B.compile(alone(r, { paths: 'src/**' })))).on.push.paths;
    assert.deepEqual(paths, ['src/**', ...r.pushPaths]);
    assert.ok(texts(B.compile(alone(r, { onManual: false }))).includes('info: ' + r.title + ' adds the by-hand trigger with a dry run box: its jobs use it.'));
    assert.ok(texts(B.compile(alone(r, { fileName: r.id + '-setup-card.yml' }))).includes('error: File name: ' + r.title + ' brings its own ' + r.id + '-setup-card.yml. Pick another name.'));
    const beside = tested(r);
    beside.edges = beside.edges.filter((e) => e.to !== 'n4').concat({ from: 'n0', to: 'n4' });
    assert.ok(texts(B.compile(beside)).includes('error: ' + r.title + ' must come after the tests. Join Run tests (Test, go test ./...) to it.'));
    const after = B.compile(chain([['start'], [r.type], ['runCommand', { command: 'make' }]]));
    assert.ok(texts(after).includes('error: Needs your repository files. Add Check out code above it in this job: it comes after ' + r.title + ', so it is a new job on a fresh machine.'), texts(after).join('\n'));
    assert.ok(texts(after).some((t) => t.startsWith('info: This job runs only when ' + r.title + ' really ' + r.did + ': ')));
    assert.match(B.canAdd(alone(r), 'runTests', 'n1'), /must come after the tests|Needs/);
  });
}
test('Go keeps contents: write on its last job only, and has no environment', () => {
  const jobs = flow(main(B.compile(tested(B.PUBLISH.goPublish)))).jobs;
  assert.deepEqual(jobs['go-tag']!.permissions, { contents: 'write' });
  assert.deepEqual(jobs['go-build']!.permissions, { contents: 'read' });
  assert.ok(!('environment' in jobs['go-tag']!));
});
test('Maven: only the job that uploads has AUTO_PUBLISH, and the test job has no env:', () => {
  const jobs = flow(main(B.compile(tested(B.PUBLISH.mavenPublish)))).jobs;
  assert.deepEqual(Object.keys(jobs['maven-build']!.env!), ['JAVA_VERSION', 'MAVEN_VERSION', 'MAVEN_SHA512']);
  assert.deepEqual(Object.keys(jobs['maven-publish']!.env!), ['AUTO_PUBLISH', 'JAVA_VERSION', 'MAVEN_VERSION', 'MAVEN_SHA512']);
  assert.ok(!('env' in jobs.test!));
});
test('one publish block per workflow', () => {
  for (const a of ALL) {
    for (const b of ALL) {
      const want = a === b ? 'Use one ' + a.title + ' block per workflow.' : PUBLISH_ONE;
      const g = chain([['start'], [a.type]]);
      assert.equal(B.publishOnce(g, b.type), want);
      assert.equal(B.canAdd(g, b.type, 'n0'), want);
      const two: Graph = { nodes: [...g.nodes, { id: 'b', type: b.type, x: 0, y: 0 }], edges: g.edges };
      assert.equal(B.canConnect(two, 'n0', 'b'), a.title + ': ' + want);
      const r = B.compile({ nodes: two.nodes, edges: [...g.edges, { from: 'n0', to: 'b' }] });
      assert.deepEqual(r.problems.filter((p) => p.level === 'error'), [{ level: 'error', text: want, node: 'b' }]);
      assert.deepEqual(r.jobs, ['2 jobs']);
    }
    assert.equal(B.publishOnce(chain([['start'], [a.type]]), 'runTests'), '');
    assert.equal(B.publishOnce(chain([['start']]), a.type), '');
  }
});
test('two workflows with the same name never share a concurrency group', () => {
  const groups = ALL.map((r) => flow(main(B.compile(alone(r)))).concurrency!.group as string);
  assert.equal(new Set(groups).size, ALL.length);
  // The npm file stays as it was.
  assert.ok(groups[0]!.startsWith('${{ github.workflow }}-') && groups[0]!.endsWith("|| 'release' }}"));
  ALL.slice(1).forEach((r, i) => assert.equal(groups[i + 1], groups[0] + '-' + r.id));
});
test('Maven: a job the block does not wait for gets a warning, as its failure can upload a version again', () => {
  const warn = 'If this job fails, the same version can be uploaded again on the next push. Put this job above Publish to Maven Central, or in another workflow.';
  for (const r of ALL) {
    const about = (g: Graph): Array<string | null> => B.compile(g).problems.filter((p) => p.level === 'warn' && p.text === warn).map((p) => p.node);
    const own = r.type === 'mavenPublish';
    // A job from the block `from` on: start is beside the publish block, n4 is the block itself.
    const lint = (from: string, start = {}): Graph => {
      const g = tested(r, start);
      g.nodes.push({ id: 'c', type: 'checkout', x: 0, y: 0 }, { id: 'd', type: 'runCommand', x: 0, y: 0 });
      g.edges.push({ from, to: 'c' }, { from: 'c', to: 'd' });
      return g;
    };
    assert.deepEqual(about(tested(r)), []);
    assert.deepEqual(about(lint('n0')), own ? ['c'] : []);
    assert.deepEqual(about(lint('n4')), own ? ['c'] : []);
    // Above the block, also through another job, it is fine. With no push trigger too.
    const above = lint('n0');
    above.edges.push({ from: 'd', to: 'n1' });
    above.edges = above.edges.filter((e) => !(e.from === 'n0' && e.to === 'n1'));
    assert.deepEqual(about(above), []);
    const both = lint('n0');
    both.edges.push({ from: 'd', to: 'n4' });
    assert.deepEqual(about(both), []);
    assert.deepEqual(about(lint('n0', { onPush: false })), []);
  }
});
test('a small job can have the id build beside the jobs of the block', () => {
  for (const r of ALL) {
    const g = tested(r);
    (g.nodes[1]!.props as Record<string, unknown>).jobName = r.id + ' build';
    assert.deepEqual(Object.keys(flow(main(B.compile(g))).jobs), [r.id + '-build-2', ...r.jobs.map((j) => j.id)]);
  }
});
test('alone, after tests, and with a job after it, the files pass actionlint', () => {
  const out = ALL.flatMap((r) => [
    alone(r), tested(r), alone(r, { onManual: false, onPR: true, paths: 'src/**' }), tested(r, { onTag: true }),
    chain([['start'], [r.type], ['checkout'], ['runCommand', { command: 'echo "${{ inputs.dry_run }} ${{ inputs.packages }}"' }]]),
  ].map((g) => B.compile(g)));
  for (const r of out) assert.deepEqual(notInfo(r).filter((t) => !t.startsWith('warn: If this job fails, the same version can be uploaded again') && !t.startsWith('warn: A pushed tag does not publish: ')), []);
  assert.equal(lintAll(out), '');
});
if (!lint) console.log('SKIP actionlint: not found (set ACTIONLINT or put it on the PATH)');
