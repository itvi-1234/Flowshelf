import assert from 'node:assert/strict';
import { makeBuilder } from '../core/guide-files.ts';
import { test } from '../harness.ts';
import type { Graph } from '../../src/builder/core/types.ts';
import { TICKS_KEY, makeChecklist, namesIn, readTicks, saveTicks } from '../../src/builder/share/checklist.ts';

const B = makeBuilder(), repo = { owner: 'Octo', repo: 'lib' };
const list = (g: Graph, r: typeof repo | null = repo) => makeChecklist(g, B.compile(g), r, B.PUBLISH);
const yaml = (text: string) => [{ path: 'a.yml', lang: 'yaml', text, main: true }];
const chain = (...nodes: Array<[string, Record<string, unknown>?]>): Graph => ({
  nodes: nodes.map(([type, props], i) => ({ id: 'n' + i, type, x: 0, y: i * 200, props: props ?? {} })),
  edges: nodes.slice(1).map((_, i) => ({ from: 'n' + i, to: 'n' + (i + 1) })),
});

test('a test workflow needs nothing', () => {
  for (const key of ['test', 'testNpm']) {
    const { items, notes } = list(B.fromTemplate(key));
    if (key === 'test') assert.deepEqual([items, notes], [[], []]);
    else assert.ok(items.length);
  }
});

test('Publish to npm: the files, the token, the environment and the trusted publisher', () => {
  const g = B.fromTemplate('testNpm'), { items } = list(g), item = (id: string) => items.find((i) => i.id.startsWith(id))!;
  assert.deepEqual(items.map((i) => i.id.split(':')[0]), ['npm-token', 'npm-env', 'npm-branch', 'npm-repository', 'npm-trust', 'files', 'npm-first']);
  // The workflow is the last file, and its name comes from the blocks.
  assert.deepEqual(item('files').files!.map((f) => !!f.main), [false, false, false, true]);
  const main = B.compile(g).files.find((f) => f.main)!.path, name = main.split('/').pop()!;
  assert.equal(item('files').files!.at(-1)!.path, main);
  assert.deepEqual(item('npm-env').fields, [{ label: 'Name', value: 'npm' }, { label: 'Secret name', value: 'NPM_STAGE_TOKEN' }]);
  assert.deepEqual(item('npm-trust').fields!.map((f) => [f.label, f.value]), [['Organization or user', 'Octo'], ['Repository', 'lib'], ['Workflow filename', name], ['Environment name', 'npm']]);
  assert.equal(item('npm-repository').fields![0]!.value, 'git+https://github.com/Octo/lib.git');
});

test('every registry: its own steps, with the names of its files, environment and secrets', () => {
  const want: Record<string, string[]> = {
    testPypi: ['pypi-env', 'pypi-branch', 'pypi-pending', 'pypi-trust', 'files'],
    testMaven: ['maven-pom', 'maven-namespace', 'maven-token', 'maven-key', 'maven-env', 'maven-branch', 'inside', 'files', 'maven-press'],
    testCrates: ['crates-token', 'crates-env', 'crates-branch', 'crates-fields', 'crates-trust', 'files'],
    testGo: ['go-version', 'go-path', 'go-access', 'go-public', 'files'],
  };
  for (const [key, ids] of Object.entries(want)) {
    const g = B.fromTemplate(key), r = B.publishOf(g.nodes.at(-1)!.type)!, start = g.nodes[0]!;
    start.props = { ...(start.props as object), fileName: 'ship.yml' };
    const { items } = list(g), values = items.flatMap((i) => i.fields ?? []).map((f) => f.value), text = JSON.stringify(items.map((i) => [i.title, i.why, i.steps]));
    assert.deepEqual(items.map((i) => i.id.split(':')[0]), ids);
    assert.equal(new Set(items.map((i) => i.id)).size, items.length);
    assert.deepEqual(items.find((i) => i.id.startsWith(r.id + '-env'))?.fields!.map((f) => f.value) ?? [], r.environment ? [r.environment, ...r.secrets] : []);
    // A trusted publisher gets the real file name, and no other text names the old one.
    for (const i of items.filter((x) => /-(?:trust|pending):/.test(x.id))) assert.ok(['Octo', 'lib', 'ship.yml', r.environment].every((v) => i.fields!.some((f) => f.value === v)), i.id);
    assert.equal(items.some((i) => /-trust:/.test(i.id)), r.trusted);
    assert.ok(!values.includes(r.workflow) && !text.includes(r.workflow), key);
    assert.ok(!items.some((i) => i.id.startsWith('secrets')));
  }
});

test('a file that goes inside another one is not in the list of files to add', () => {
  const { items } = list(B.fromTemplate('testMaven')), item = (id: string) => items.find((i) => i.id.startsWith(id))!;
  assert.ok(item('files').files!.every((f) => !f.into && f.path.startsWith('.github/')));
  assert.deepEqual(item('inside').files!.map((f) => [f.path, f.into]), [['maven-release-profile.xml', 'pom.xml']]);
  assert.match(item('maven-press').steps!.join(' '), /AUTO_PUBLISH to 'true' in maven-publish\.yml and in maven-setup-card-comment\.yml\./);
  assert.match(item('maven-press').why!, /only uploads/);
});

test('the environment is limited to the default branch, with its name when it is known', () => {
  for (const key of ['testNpm', 'testPypi', 'testMaven', 'testCrates']) {
    const g = B.fromTemplate(key), rule = (r: typeof repo | null = repo) => list(g, r).items.find((i) => /-branch:/.test(i.id))!;
    assert.match(rule().steps!.join(' '), /Deployment branches and tags, pick Selected branches and tags\..*Add deployment branch or tag rule.*Required reviewers/);
    assert.match(rule().why!, /Private repos need GitHub Pro, Team or Enterprise/);
    assert.equal(rule().fields![0]!.value, '');
    assert.ok(rule(null).fields![0]!.hint);
    g.nodes[0]!.props = { ...(g.nodes[0]!.props as object), defaultBranch: 'trunk' };
    assert.equal(rule().fields![0]!.value, 'trunk');
  }
  const go = list(B.fromTemplate('testGo')).items;
  assert.ok(!go.some((i) => /-(?:env|branch):/.test(i.id)) && /everyone with write access can push/.test(go.find((i) => i.id === 'go-access')!.why!));
});

test('without a repo the values are empty, with a hint', () => {
  const f = list(B.fromTemplate('npm'), null).items.find((i) => i.id.startsWith('npm-trust'))!.fields!;
  assert.deepEqual(f.map((x) => x.value), ['', '', 'npm-publish.yml', 'npm']);
  assert.ok(f[0]!.hint && f[1]!.hint);
});

test('secrets and variables typed into a command are listed', () => {
  const g = chain(['start'], ['checkout'], ['runCommand', { command: 'echo "${{ secrets.MY_KEY }}" "${{ vars.REGION }}" "${{ secrets.GITHUB_TOKEN }}"' }]);
  const { items, notes } = list(g);
  assert.deepEqual(items.map((i) => [i.id, i.fields?.map((f) => f.value)]), [['secrets:MY_KEY', ['MY_KEY']], ['vars:REGION', ['REGION']], ['files:' + B.compile(g).files[0]!.path, undefined]]);
  assert.equal(notes.length, 1);
});

test('names are found only in expressions, once', () => {
  assert.deepEqual(namesIn(yaml("a: ${{ secrets.A }} ${{ secrets.a || secrets['B_2'] }}\n# ${{ secrets.C }}\n  run: cat secrets.txt\n  x: ${{ my.secrets.D }}\n  if: secrets.E != ''\n  y: ${{ secrets.toString }}"), 'secrets'), ['A', 'B_2', 'E', 'toString']);
});

test('a block that is not joined asks for nothing', () => {
  const g = chain(['start'], ['checkout'], ['runTests']);
  g.nodes.push({ id: 'x', type: 'npmPublish', x: 900, y: 0, props: {} });
  assert.ok(!list(g).items.some((i) => i.id.startsWith('npm')));
});

test('ticks are kept for each repo', () => {
  const data = new Map<string, string>(), s = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
  assert.equal(saveTicks(s, 'Octo/lib', ['a']), true);
  saveTicks(s, '', ['b']);
  saveTicks(s, 'x/__proto__', ['c']);
  assert.deepEqual([readTicks(s, 'octo/LIB'), readTicks(s, ''), readTicks(s, 'x/__proto__'), readTicks(s, 'toString')], [['a'], ['b'], ['c'], []]);
  for (let i = 0; i < 40; i++) saveTicks(s, 'r/' + i, ['z']);
  assert.equal((JSON.parse(data.get(TICKS_KEY)!) as unknown[]).length, 30);
  for (const raw of ['{oops', '5', '[[1,2]]', '[["a",[5]]]']) { data.set(TICKS_KEY, raw); assert.deepEqual(readTicks(s, 'a'), []); }
  assert.equal(saveTicks(null, 'a', []), false);
});
