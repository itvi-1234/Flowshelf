// The words and rules behind the settings, the blocks list and the question before a copy.
import assert from 'node:assert/strict';
import { makeBuilder } from '../core/guide-files.ts';
import { test } from '../harness.ts';
import { ACTION_LIST } from '../../src/builder/actions/action-list.ts';
import { PERMISSION_SCOPES } from '../../src/builder/core/permissions.ts';
import type { ActionMetaInfo, ActionProps, Graph } from '../../src/builder/core/types.ts';
import { changeAction } from '../../src/builder/ui/action-change.ts';
import { copyProblems, copyTitle } from '../../src/builder/ui/copy-check.ts';
import { giversOf, headOf, shortReason } from '../../src/builder/ui/reasons.ts';
import { createStore } from '../../src/builder/ui/store.ts';

const B = makeBuilder();
const SHA = 'a'.repeat(40);
const meta = (outputs: string[] = []): ActionMetaInfo => ({ name: 'Made up', description: '', using: 'node24', inputs: {}, outputs: Object.fromEntries(outputs.map((k) => [k, { description: '' }])) });
const block = (p: Partial<ActionProps>): ActionProps => ({ action: '', ref: '', sha: '', meta: null, with: {}, stepId: '', stepName: '', needs: [], gives: [], ...p });
const next = (action: string, ref = 'v2', outputs: string[] = []) => ({ action, ref, sha: SHA, meta: meta(outputs) });

test('another action does not get the inputs of the old one', () => {
  const token = { 'github-token': '${{ secrets.MY_PAT }}' };
  const was = block({ action: 'actions/github-script', ref: 'v1', sha: SHA, meta: meta(), with: token });
  const other = changeAction(was, next('actions/download-artifact'), []);
  assert.deepEqual(other.patch.with, {});
  assert.equal(other.cleared, 'actions/github-script');
  // Another folder of the same repo is another action.
  assert.deepEqual(changeAction({ ...was, action: 'a/b/x' }, next('a/b/y'), []).patch.with, {});
  // Also when the old action was only typed, or the field was made empty.
  assert.deepEqual(changeAction({ ...was, meta: null, sha: '' }, next('o/r'), []).patch.with, {});
  assert.deepEqual(changeAction({ ...was, meta: null }, { action: '', ref: '', sha: '', meta: null }, []).patch.with, {});
});

test('another version keeps the inputs, and so does the first action of a block', () => {
  const was = block({ action: 'actions/cache', ref: 'v1', sha: SHA, meta: meta(), with: { path: 'x' } });
  for (const to of ['actions/cache', 'Actions/Cache']) {
    const { patch, cleared } = changeAction(was, next(to), []);
    assert.equal(cleared, '');
    assert.ok(!('with' in patch));
  }
  assert.ok(!('with' in changeAction(block({ with: { path: 'x' } }), next('actions/cache'), []).patch));
  assert.equal(changeAction({ ...was, with: {} }, next('o/r'), []).cleared, '', 'nothing to take out: nothing to say');
});

test('a step id is made for an action with outputs; a typed one stays', () => {
  assert.equal(changeAction(block({}), next('actions/cache', 'v1', ['hit']), ['cache']).patch.stepId, 'cache-2');
  assert.equal(changeAction(block({}), next('actions/cache'), []).patch.stepId, '');
  assert.ok(!('stepId' in changeAction(block({ stepId: 'mine' }), next('actions/cache', 'v1', ['hit']), []).patch));
  const made = block({ action: 'actions/cache', meta: meta(['hit']), stepId: 'cache' });
  assert.equal(changeAction(made, next('o/upload', 'v1', ['url']), []).patch.stepId, 'upload');
  assert.ok(!('stepId' in changeAction(made, next('actions/cache', 'v3', ['hit']), []).patch));
});

test('a change of the action is one step for undo', () => {
  const s = createStore(B, null);
  s.actions.clear();
  s.actions.addNode('useAction');
  const id = s.getState().graph.nodes[1]!.id, props = () => B.props(s.getState().graph.nodes[1]!) as ActionProps;
  s.actions.setProps(id, { action: 'a/b', ref: 'v1', sha: SHA, meta: meta(), with: { token: '${{ secrets.X }}' } });
  const was = props(), { patch } = changeAction(was, next('c/d'), []);
  s.actions.setProps(id, { ...patch });
  assert.deepEqual(props().with, {});
  s.actions.undo();
  assert.deepEqual(props(), was);
});

test('a copy asks first only when the workflow has something to fix, secrets first', () => {
  const ok = B.compile(B.fromTemplate('testNpm'));
  for (const f of ok.files) assert.deepEqual(copyProblems(ok, f), []);
  const bare: Graph = { nodes: [{ id: 'n1', type: 'start', x: 0, y: 0, props: {} }], edges: [] };
  const empty = B.compile(bare), main = empty.files.find((f) => f.main);
  assert.equal(copyProblems(empty, main).length, 1);
  assert.equal(copyTitle(copyProblems(empty, main)), '1 thing to fix first');
  assert.deepEqual(copyProblems(empty, undefined), []);
  const list = copyProblems({ ...ok, problems: [{ level: 'error', text: 'a', node: null }, { level: 'warn', text: 'b', node: null }, { level: 'error', text: 'c', node: null, code: 'secret' }] }, ok.files.find((f) => f.main));
  assert.deepEqual(list.map((p) => p.text), ['c', 'a']);
  assert.match(copyTitle(list), /secret/);
});

test('a token in a command stops a copy, and the question does not show it', () => {
  const g = B.fromTemplate('testNpm'), token = 'npm_' + 'x1'.repeat(18), t = g.nodes.find((n) => n.type === 'runTests')!;
  t.props = { language: 'node', command: 'NODE_AUTH_TOKEN=' + token + ' npm test' };
  const r = B.compile(g), list = copyProblems(r, r.files.find((f) => f.main));
  assert.equal(list[0]?.code, 'secret');
  assert.equal(list[0]?.node, t.id);
  assert.ok(!JSON.stringify(list).includes(token));
});

test('a publish block beside a test stops a copy', () => {
  const g = B.fromTemplate('matrix'), tests = g.nodes.filter((n) => n.type === 'runTests');
  g.nodes.push({ id: 'pub', type: 'npmPublish', x: 0, y: 0, props: {} });
  g.edges.push({ from: tests[0]!.id, to: 'pub' });
  const r = B.compile(g);
  assert.ok(copyProblems(r, r.files.find((f) => f.main)).some((p) => p.code === 'publish-order'));
});

test('every reason in the blocks list has few words', () => {
  const s = createStore(B, null), long = new Set<string>();
  for (const key of Object.keys(B.TEMPLATES)) {
    s.actions.loadTemplate(key);
    for (const n of s.getState().graph.nodes) {
      for (const type of B.PALETTE.flatMap((g) => g.items)) {
        const why = s.addWhy(type, n.id), short = shortReason(why, type);
        assert.equal(!!short, !!why && !why.startsWith('Use one '));
        if (short.length > 34) long.add(short);
      }
    }
  }
  assert.deepEqual([...long], []);
  assert.equal(shortReason('Run tests: Needs Node.js and installed npm packages. Add Set up Node.js, then Install npm packages above it.', 'runTests'), 'First add Set up Node.js');
  const late = 'Run tests: Publish to npm must come after the tests. Add it below Run tests instead.';
  assert.equal(shortReason(late, 'npmPublish'), 'Must come after the tests');
  assert.equal(shortReason(late, 'runTests'), 'Must go before publishing');
});

test('the head of a job holds its permissions', () => {
  const g = B.fromTemplate('testNpm'), r = B.compile(g), id = (type: string) => g.nodes.find((n) => n.type === type)!.id;
  assert.equal(headOf(r, g.nodes, id('runTests'))?.type, 'checkout');
  assert.equal(headOf(r, g.nodes, 'gone'), undefined);
  assert.equal(headOf(r, g.nodes, id('start')), undefined);
});

test('a need names the block that gives it', () => {
  const g = B.fromTemplate('testNpm'), find = (type: string) => g.nodes.find((n) => n.type === type)!;
  const names = (type: string, need: 'code' | 'tested'): string[] => giversOf(g, B.compile(g), find(type).id, need);
  const publish = find('npmPublish'), tests = find('runTests');
  assert.deepEqual(names('runTests', 'code'), ['Check out code']);
  assert.deepEqual(names('npmPublish', 'tested'), ['Run tests']);
  // Code does not go from one job to the next.
  assert.deepEqual(giversOf(g, B.compile(g), publish.id, 'code'), []);
  Object.assign(tests, { type: 'runCommand', props: { command: 'npm test' } });
  assert.deepEqual(names('npmPublish', 'tested'), ['Run a command']);
});

test('the needs in the list are permissions that GitHub has', () => {
  const some = ACTION_LIST.filter((k) => k.needs);
  assert.ok(some.length > 25);
  for (const k of some) for (const [scope, value] of Object.entries(k.needs!)) assert.ok(PERMISSION_SCOPES[scope]?.includes(value), k.action + ' ' + scope);
  assert.deepEqual(ACTION_LIST.find((k) => k.action === 'softprops/action-gh-release')!.needs, { contents: 'write' });
});
