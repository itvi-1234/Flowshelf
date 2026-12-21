// Checks of the preview run: run with npm test, or `node tests/ui/play.test.ts`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate, UNKNOWN } from '../../src/builder/play/conditions.ts';
import type { Value } from '../../src/builder/play/conditions.ts';
import { defaultBranch, eventIds, eventOf, EVENTS, readWorkflow, startsOn } from '../../src/builder/play/events.ts';
import type { EventId } from '../../src/builder/play/events.ts';
import { exampleTag, matchList, matchOne } from '../../src/builder/play/patterns.ts';
import { failBlocked, jobsOf, lineText, mainBranch, playBlocked, playFrames } from '../../src/builder/play/plan.ts';
import type { PlayFrame } from '../../src/builder/play/plan.ts';
import type { Graph } from '../../src/builder/core/types.ts';
import type { PlayStatus } from '../../src/builder/ui/contract.ts';
import { makeBuilder, ROOT } from '../core/guide-files.ts';
import { test } from '../harness.ts';

const B = makeBuilder();

function graph(nodes: Array<[string, string, Record<string, unknown>?]>, edges: Array<[string, string]>): Graph {
  return {
    nodes: nodes.map(([id, type, props]) => ({ id, type, x: 0, y: 0, props })),
    edges: edges.map(([from, to]) => ({ from, to })),
  };
}
function run(g: Graph, event: EventId = 'push', failTests = false): PlayFrame[] {
  const r = B.compile(g);
  assert.equal(playBlocked(r), '', JSON.stringify(r.problems));
  const frames = playFrames(g, r, { b: B, event, failTests });
  frames.forEach((f, i) => assert.equal(f.done, i === frames.length - 1));
  // A block only moves forward: wait, then run or skip, then its end.
  const next: Record<PlayStatus, PlayStatus[]> = { wait: ['wait', 'run', 'skip'], run: ['run', 'ok', 'part', 'fail'], ok: ['ok'], part: ['part'], fail: ['fail'], skip: ['skip'] };
  frames.slice(1).forEach((f, i) => {
    for (const id of Object.keys(f.status)) assert.ok(next[frames[i]!.status[id]!].includes(f.status[id]!), id + ' in frame ' + (i + 1));
  });
  const lines = r.files.find((f) => f.main)!.text.split('\n').length;
  for (const f of frames) {
    assert.ok(f.lines.length, 'each frame says something');
    // Every running block has its lines in the file, and nothing else is marked.
    assert.deepEqual([...f.running].sort(), Object.keys(f.status).filter((id) => f.status[id] === 'run').sort());
    if (f.running.length) assert.ok(f.marks.length);
    for (const m of f.marks) assert.ok(m.from < m.to && m.to <= lines);
    for (const l of f.lines) assert.ok(!/undefined|\[object|null/.test(lineText(l)), lineText(l));
  }
  return frames;
}
const last = (f: PlayFrame[]): PlayFrame => f[f.length - 1]!;
const firstRun = (f: PlayFrame[], id: string): number => f.findIndex((x) => x.status[id] === 'run');
const firstOk = (f: PlayFrame[], id: string): number => f.findIndex((x) => x.status[id] === 'ok');
const log = (f: PlayFrame[]): string => f.flatMap((x) => x.lines.map(lineText)).join('\n');
const idOf = (g: Graph, type: string): string => g.nodes.find((n) => n.type === type)!.id;
const status = (g: Graph, f: PlayFrame[], type: string): PlayStatus | undefined => last(f).status[idOf(g, type)];
function withStart(key: string, props: Record<string, unknown>): Graph {
  const g = B.fromTemplate(key), s = g.nodes.find((n) => n.type === 'start')!;
  s.props = { ...(s.props as Record<string, unknown>), ...props };
  return g;
}

test('a run plays to the end, and no block runs before the blocks it follows', () => {
  for (const key of Object.keys(B.TEMPLATES)) {
    const g = B.fromTemplate(key), f = run(g);
    assert.deepEqual(Object.keys(last(f).status).sort(), g.nodes.map((n) => n.id).sort(), key);
    assert.ok(Object.values(last(f).status).every((s) => s === 'ok'), key);
    for (const e of g.edges) assert.ok(firstRun(f, e.to) >= firstOk(f, e.from), key + ' ' + e.from + ' > ' + e.to);
  }
});

test('every template with every event', () => {
  // o: tests and publish as they are there; the letters: Run tests, the publish block (o ok, s skip, p part, - not there).
  const want: Record<string, Record<(typeof EVENTS)[number], string>> = {
    test: { push: 'o-', branch: 's-', pr: 'o-', tag: 's-', handDry: 's-', hand: 's-' },
    npm: { push: '-o', branch: '-s', pr: '-s', tag: '-s', handDry: '-p', hand: '-o' },
    testNpm: { push: 'oo', branch: 'ss', pr: 'os', tag: 'ss', handDry: 'op', hand: 'oo' },
    testPypi: { push: 'oo', branch: 'ss', pr: 'os', tag: 'ss', handDry: 'op', hand: 'oo' },
    testMaven: { push: 'oo', branch: 'ss', pr: 'os', tag: 'ss', handDry: 'op', hand: 'oo' },
    testCrates: { push: 'oo', branch: 'ss', pr: 'os', tag: 'ss', handDry: 'op', hand: 'oo' },
    testGo: { push: 'oo', branch: 'ss', pr: 'os', tag: 'ss', handDry: 'op', hand: 'oo' },
    matrix: { push: 'o-', branch: 's-', pr: 'o-', tag: 's-', handDry: 'o-', hand: 'o-' },
  };
  assert.deepEqual(Object.keys(want).sort(), Object.keys(B.TEMPLATES).sort());
  for (const key of Object.keys(want)) {
    const g = B.fromTemplate(key), w = readWorkflow(B.compile(g))!;
    // The type of its publish block, or '' when it has none.
    const publish = g.nodes.find((n) => B.isPublish(n.type))?.type ?? '';
    assert.equal(w.dry, publish !== '');
    assert.deepEqual(eventIds(w), EVENTS.filter((e) => e !== 'handDry' || w.dry));
    for (const event of EVENTS) {
      for (const fail of [false, true]) {
        const f = run(g, event, fail), letter = (type: string): string => {
          // The first test to run fails; another one may be fine.
          const all = g.nodes.filter((x) => x.type === type), n = all.find((x) => last(f).status[x.id] === 'fail') ?? all[0];
          return n ? last(f).status[n.id]![0]! : '-';
        };
        const started = f.length > 1, base = want[key]![event], seen = letter('runTests') + letter(publish);
        assert.equal(started, base !== 'ss' && base !== 's-' && !(key === 'npm' && ['branch', 'pr', 'tag'].includes(event)), key + ' ' + event);
        if (fail && base[0] === 'o') assert.equal(seen, 'f' + (base[1] === '-' ? '-' : 's'), key + ' ' + event + ' fail');
        else assert.equal(seen, base, key + ' ' + event);
        if (!started) {
          assert.match(last(f).text, /^Nothing runs: /);
          assert.equal(last(f).status[idOf(g, 'start')], 'skip');
          assert.match(log(f), /in the Start block\./);
        }
      }
    }
  }
});

test('the npm block: its own rules, with the reason', () => {
  const g = withStart('testNpm', { branches: 'main, release/**, my-*', onTag: true, tags: 'v*' });
  const dry = run(g, 'handDry');
  assert.equal(status(g, dry, 'npmPublish'), 'part');
  assert.match(last(dry).text, /built, but nothing is published, because dry run is on/);
  const branch = run(g, 'branch');
  assert.equal(status(g, branch, 'runTests'), 'ok');
  assert.equal(status(g, branch, 'npmPublish'), 'skip');
  assert.match(log(branch), /my-branch matches my-\*/);
  assert.match(last(branch).text, /only on your default branch, main/);
  const tag = run(g, 'tag');
  assert.match(log(tag), /You push the tag v1\.0\.0\. This workflow starts, because the tag matches the pattern v\*/);
  assert.equal(status(g, tag, 'npmPublish'), 'skip');
  assert.match(log(run(g, 'push')), /If none has, nothing is published/);
  // The default branch is the first plain name.
  assert.equal(status(withStart('testNpm', { branches: 'v*, trunk' }), run(withStart('testNpm', { branches: 'v*, trunk' })), 'npmPublish'), 'ok');
  assert.equal(defaultBranch('!old, v*, trunk, main'), 'trunk');
  assert.equal(defaultBranch(' '), 'main');
});

test('every registry has its own words for each event', () => {
  const TEST: Record<string, string> = { npmPublish: 'testNpm', pypiPublish: 'testPypi', mavenPublish: 'testMaven', cratesPublish: 'testCrates', goPublish: 'testGo' };
  // The end of a push, and what does not happen in a dry run.
  const want: Record<string, [string, string]> = {
    npmPublish: ['New versions would be published to npm, if npmjs.com and GitHub are set up. A package that is new there is only staged: it waits for your approval.', 'New packages are built, but nothing is published'],
    pypiPublish: ['New versions would be published to PyPI, if pypi.org and GitHub are set up.', 'New packages are built, but nothing is published'],
    mavenPublish: ['New versions would be uploaded to the Central Portal, if central.sonatype.com, your signing key and GitHub are set up. Then press Publish there.', 'New projects are built, but nothing is uploaded'],
    cratesPublish: ['New versions would be published to crates.io, if crates.io and GitHub are set up. A crate that is new there needs your token.', 'New crates are built, but nothing is published'],
    goPublish: ['New versions would be tagged, and proxy.golang.org asked to fetch them.', 'New modules are built, but nothing is published'],
  };
  assert.deepEqual(Object.keys(want), Object.keys(B.PUBLISH));
  for (const r of Object.values(B.PUBLISH)) {
    const g = B.fromTemplate(TEST[r.type]!), [done, dry] = want[r.type]!, push = run(g), text = log(push);
    assert.equal(last(push).text, 'Done. ' + done);
    // Each of its jobs says what it does.
    for (const j of r.jobs) assert.ok(text.includes('on a fresh machine, GitHub will ' + j.does), j.id);
    assert.ok(text.includes(`thinks that a ${r.unit} has a new version. If none has, nothing is ${r.did}.`), r.id);
    assert.equal(last(run(g, 'handDry')).text, `Done. ${dry}, because dry run is on.`);
    assert.match(log(run(g, 'handDry')), new RegExp(`${r.title}: its job .+ is skipped, because dry run is on\\. Nothing is ${r.did}\\.`));
    assert.equal(last(run(g, 'pr')).text, `Done. Nothing is ${r.did}, because ${r.title} runs only on your default branch, main.`);
    assert.equal(last(run(g, 'push', true)).text, `Tests failed, so nothing is ${r.did}.`);
    assert.match(last(run(g, 'tag')).text, /^Nothing runs: /);
    // No word of another registry.
    for (const o of Object.values(B.PUBLISH)) if (o !== r) assert.ok(!text.includes(o.title) && !(o.id !== 'go' && text.includes(o.name)), r.id + ' ' + o.name);
    if (r.type === 'mavenPublish') for (const e of EVENTS) assert.ok(!/published/.test(log(run(g, e))), e);
  }
});

test('a block after the npm block runs only when it really publishes', () => {
  const g = B.fromTemplate('npm');
  g.nodes.push({ id: 'c', type: 'checkout', x: 0, y: 0 }, { id: 'say', type: 'runCommand', x: 0, y: 0, props: { command: 'echo hi\necho there', name: 'Tell' } });
  g.edges.push({ from: idOf(g, 'npmPublish'), to: 'c' }, { from: 'c', to: 'say' });
  assert.equal(last(run(g)).status.say, 'ok');
  assert.match(log(run(g)), /Run a command \(Tell\): GitHub will run echo hi and 1 more line\./);
  assert.equal(last(run(g, 'handDry')).status.say, 'skip');
});

// The preview reads the rules of the npm jobs from the guide file. When one of these lines
// changes, look again at what the preview says about them (events.ts, and the npm texts in plan.ts).
test('the npm guide still has the rules and jobs the preview explains', () => {
  const lines = readFileSync(join(ROOT, 'guides/npm/npm-publish.yml'), 'utf8').split('\n');
  const jobs = lines.indexOf('jobs:');
  assert.deepEqual(lines.slice(lines.indexOf('on:'), jobs).filter((l) => /^ {2,6}[\w]+:/.test(l)).map((l) => l.trim()).filter((l) => !/^(description|default|group|cancel|contents)/.test(l)), [
    'push:', 'branches: [main, master]', "paths: ['**/package.json']", 'workflow_dispatch:', 'inputs:', 'dry_run:', 'packages:',
  ]);
  assert.deepEqual(lines.slice(jobs).filter((l) => /^ {2}\w|^ {4}(name|needs|if):/.test(l)).map((l) => l.trim()), [
    'build:', 'name: Build and check', "if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
    'publish:', 'name: Publish', 'needs: build', "if: needs.build.outputs.count != '0' && (github.event_name == 'push' || inputs.dry_run == false)",
  ]);
  const w = readWorkflow(B.compile(B.fromTemplate('testNpm')))!;
  assert.deepEqual(w.jobs.map((j) => [j.id, j.needs, j.cond === null]), [['test', [], true], ['npm-build', ['test'], false], ['npm-publish', ['npm-build'], false]]);
  assert.deepEqual([w.pr, w.hand, w.dry, w.branches, w.tags], [true, true, true, ['main', 'master'], null]);
});

test('if: lines are read the way GitHub does, and an unknown part gives unknown', () => {
  const ctx = new Map<string, Value>([['github.event_name', 'push'], ['inputs.dry_run', null], ['github.ref', 'refs/heads/Main']]);
  const is = (text: string): Value => evaluate(text, (n) => (ctx.has(n) ? ctx.get(n)! : UNKNOWN));
  assert.equal(is("github.event_name == 'PUSH'"), true);
  assert.equal(is('inputs.dry_run == false'), true); // null and false are both 0
  assert.equal(is("github.ref == format('refs/heads/{0}', 'main')"), true);
  assert.equal(is("needs.a.outputs.b != '0' && github.event_name == 'x'"), false);
  assert.equal(is("needs.a.outputs.b != '0' && github.event_name == 'push'"), UNKNOWN);
  assert.equal(is("needs.a.outputs.b || !(1 > 2)"), true);
  assert.equal(is("${{ 'it''s' }}"), "it's");
  for (const bad of ['', "'open", 'a ==', 'always()', 'secrets.X', '(true', 'true true', "contains('a','b')", '|', '__proto__', '('.repeat(5000)]) assert.equal(is(bad), UNKNOWN, bad.slice(0, 20));
});

test("branch and tag patterns follow GitHub's table", () => {
  const yes: Array<[string, string]> = [['feature/*', 'feature/my-branch'], ['feature/**', 'feature/beta-a/my-branch'], ['*', 'main'], ['**', 'all/the/branches'], ['*feature', 'feature'], ['*feature', 'ver-10-feature'],
    ['v2*', 'v2'], ['v2*', 'v2.9'], ['v[12].[0-9]+.[0-9]+', 'v1.10.1'], ['colou?r', 'color'], ['colou?r', 'colour'], ['v1\\+x', 'v1+x'], ['a.c', 'a.c']];
  const no: Array<[string, string]> = [['feature/*', 'feature/a/b'], ['*', 'a/b'], ['v[12].[0-9]+.[0-9]+', 'v3.0.0'], ['v[12].[0-9]+.[0-9]+', 'v1.0'], ['main', 'Main'], ['a.c', 'abc'], ['v2*', 'av2']];
  for (const [p, n] of yes) assert.equal(matchOne(p, n), true, p + ' ' + n);
  for (const [p, n] of no) assert.equal(matchOne(p, n), false, p + ' ' + n);
  for (const p of ['[!a]b', '**/main', '${{ x }}', 'a**?']) assert.equal(matchOne(p, 'main'), null, p);
  // The order matters.
  assert.equal(matchList(['releases/**', '!releases/**-alpha'], 'releases/10-alpha'), false);
  assert.equal(matchList(['!releases/**-alpha', 'releases/**'], 'releases/10-alpha'), true);
  assert.equal(matchList(['!main'], 'x'), null);
  assert.equal(matchList(['**/main', 'main'], 'main'), true);
  assert.equal(matchList(['main', '**/main'], 'main'), true);
  const slow = Date.now();
  matchOne('*a'.repeat(400), 'a'.repeat(900) + 'b');
  assert.ok(Date.now() - slow < 1000);
});

test('the example tag comes from the pattern', () => {
  const all: Array<[string[], string]> = [[['v*'], 'v1.0.0'], [['v*.*.*'], 'v1.0.0'], [['v[0-9]+.[0-9]+.[0-9]+'], 'v1.1.1'], [['pkg@*'], 'pkg@1.0.0'], [['*'], 'v1.0.0'], [['v*', '!v1*'], 'v2.0.0'], [['release/**'], 'release/1.0.0'], [['!v*'], '']];
  for (const [patterns, tag] of all) {
    assert.equal(exampleTag(patterns), tag, patterns.join());
    if (tag) assert.equal(matchList(patterns, tag), true);
  }
});

test('an event the preview cannot decide says so', () => {
  const odd = withStart('test', { branches: '[!a]*' }), f = run(odd);
  assert.match(last(f).text, /^Cannot tell\. /);
  assert.deepEqual(last(f).status, {});
  // Only files left out: GitHub asks for one that is not.
  const g = withStart('test', { paths: '!docs/**' });
  assert.notEqual(playBlocked(B.compile(g)), '');
  assert.match(log(run(withStart('test', { paths: 'src/**' }))), /thinks that you changed one of these files: src\/\*\*/);
  const tags = withStart('test', { onTag: true, onPush: false, paths: 'src/**' });
  assert.match(log(run(tags, 'tag')), /not checked for tags/);
  assert.match(last(run(tags, 'push')).text, /does not start on a push to a branch/);
  const w = readWorkflow(B.compile(tags))!;
  assert.equal(startsOn(eventOf('hand', w, 'main'), w).starts, false);
});

test('jobs side by side run at the same time', () => {
  const g = B.fromTemplate('matrix'), f = run(g);
  assert.equal(Math.max(...f.map((x) => x.running.length)), 2);
  assert.deepEqual(g.nodes.filter((n) => n.type === 'checkout').map((n) => firstRun(f, n.id)), [1, 1]);
  assert.equal(f[1]!.marks.length, 2);
});

test('when the tests fail, nothing is published', () => {
  const g = B.fromTemplate('testNpm'), f = run(g, 'push', true);
  assert.equal(status(g, f, 'runTests'), 'fail');
  assert.equal(status(g, f, 'npmPublish'), 'skip');
  assert.equal(firstRun(f, idOf(g, 'npmPublish')), -1);
  assert.equal(last(f).text, 'Tests failed, so nothing is published.');
  assert.match(log(f), /Publish to npm is skipped, because the job Test failed\./);
});

test('a failed test skips its own later steps and every job that needs it, not the job beside it', () => {
  const g = graph([
    ['s', 'start'], ['c', 'checkout'], ['n', 'setupNode'], ['i', 'npmCi'], ['t', 'runTests'], ['after', 'runCommand', { command: 'echo done' }],
    ['c2', 'checkout'], ['p2', 'setupPython'], ['t2', 'runTests', { language: 'python' }], ['more', 'runCommand', { command: 'echo more' }],
    ['npm', 'npmPublish'],
  ], [['s', 'c'], ['c', 'n'], ['n', 'i'], ['i', 't'], ['t', 'after'], ['s', 'c2'], ['c2', 'p2'], ['p2', 't2'], ['t2', 'more'], ['after', 'npm'], ['more', 'npm']]);
  const ok = run(g);
  assert.ok(firstRun(ok, 'npm') >= Math.max(firstOk(ok, 'after'), firstOk(ok, 'more')));
  // t2 is the first test to run: its job has one step less before it.
  const s = last(run(g, 'push', true)).status;
  assert.deepEqual([s.t2, s.more, s.npm], ['fail', 'skip', 'skip']);
  assert.deepEqual([s.t, s.after], ['ok', 'ok']);
});

test('the log says what runs, what it gives, and what a new machine does not have', () => {
  const g = B.fromTemplate('test');
  g.nodes.push({ id: 'c1', type: 'checkout', x: 0, y: 0 }, { id: 'c2', type: 'checkout', x: 0, y: 0 });
  const t = idOf(g, 'runTests');
  g.edges.push({ from: t, to: 'c1' }, { from: t, to: 'c2' });
  const text = log(run(g));
  assert.match(text, /Check out code: GitHub will run actions\/checkout v[\d.]+\. The next steps of this job can use your repository files\./);
  assert.match(text, /Set up Node\.js: GitHub will run actions\/setup-node v[\d.]+\. The next steps of this job can use Node\.js 24\./);
  assert.match(text, /Install npm packages: GitHub will run npm ci\./);
  assert.match(text, /Run tests: GitHub will run npm test\. If a test fails, the job stops here\./);
  assert.match(text, /starts on a fresh machine\. What the job Test set up is not there any more: your repository files, Node\.js and installed npm packages\./);
  assert.match(text, /The job Job 2 waits for the job Test\./);
});

test('needs are read from the file', () => {
  const g = B.fromTemplate('testNpm'), jobs = jobsOf(B.compile(g));
  assert.deepEqual(jobs.map((j) => j.needs), [[], [0]]);
  assert.deepEqual(jobs.map((j) => j.jobs.map((x) => x.id)), [['test'], ['npm-build', 'npm-publish']]);
});

test('blocks not joined to Start stay out', () => {
  const g = B.fromTemplate('test');
  g.nodes.push({ id: 'alone', type: 'runTests', x: 0, y: 0 });
  const f = run(g, 'push', true);
  assert.ok(f.every((x) => !('alone' in x.status)));
  const only = graph([['s', 'start'], ['c', 'checkout'], ['cmd', 'runCommand', { command: 'ls' }], ['t', 'runTests']], [['s', 'c'], ['c', 'cmd']]);
  assert.match(failBlocked(only, B.compile(only)), /Join/);
});

test('Play and the switch say why they are off', () => {
  const bad = graph([['s', 'start'], ['npm', 'npmPublish'], ['cmd', 'runCommand', { command: '' }]], [['s', 'npm'], ['s', 'cmd']]);
  const r = B.compile(bad);
  assert.match(playBlocked(r), /Fix the problems/);
  assert.deepEqual(playFrames(bad, r, { b: B, event: 'push' }), []);
  assert.match(failBlocked(bad, r), /Add a Run tests/);
  const empty: Graph = { nodes: [], edges: [] };
  assert.notEqual(playBlocked(B.compile(empty)), '');
  assert.deepEqual(playFrames(empty, B.compile(empty), { b: B, event: 'push' }), []);
  const g = B.fromTemplate('test');
  assert.equal(failBlocked(g, B.compile(g)), '');
});

test('a command that runs tests can be made to fail, and nothing is published then', () => {
  const g = graph([['s', 'start'], ['c', 'checkout'], ['t', 'runCommand', { name: 'Check it', command: 'npm ci\nnpm test' }], ['npm', 'npmPublish']], [['s', 'c'], ['c', 't'], ['t', 'npm']]);
  assert.equal(failBlocked(g, B.compile(g)), '');
  const f = run(g, 'push', true);
  assert.deepEqual([last(f).status.t, last(f).status.npm], ['fail', 'skip']);
  assert.match(log(f), /Run a command \(Check it\): GitHub will run npm ci and 1 more line\. If a test fails, the job stops here\./);
  // The user says that it is no test.
  (g.nodes[2]!.props as Record<string, unknown>).isTest = false;
  assert.match(failBlocked(g, B.compile(g)), /Add a Run tests/);
  assert.doesNotMatch(log(run(g)), /If a test fails/);
  const loose = graph([['s', 'start'], ['c', 'checkout'], ['m', 'runCommand', { command: 'make' }], ['t', 'runCommand', { command: 'npm test' }]], [['s', 'c'], ['c', 'm']]);
  assert.match(failBlocked(loose, B.compile(loose)), /Join/);
});

test('the default branch of the repository is kept when Branches changes', () => {
  const g = withStart('testNpm', { defaultBranch: 'master', branches: 'release/*' });
  assert.equal(mainBranch(g, B), 'master');
  assert.match(last(run(g)).text, /master is not in the Branches list: release\/\*/);
  assert.equal(mainBranch(withStart('testNpm', { defaultBranch: 'a b*', branches: 'trunk' }), B), 'trunk');
  assert.ok(!B.compile(g).files[0]!.text.includes('master'));
});
