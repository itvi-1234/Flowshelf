// The versions of actions in the new blocks: looked up once, kept in the block, and never taken
// from a link. No network: fetch is a fake.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { decodeFlow, encodeFlow } from '../../src/builder/share/share-link.ts';
import { createPins } from '../../src/builder/ui/pins.ts';
import type { GraphNode, Pin } from '../../src/builder/core/types.ts';
import { createStore } from '../../src/builder/ui/store.ts';
import { makeBuilder } from '../core/guide-files.ts';

const B = makeBuilder(), SHA = 'a'.repeat(40), OLD = 'b'.repeat(40);
const pinsOf = (n: GraphNode): Record<string, Pin> => (n.props as { pins?: Record<string, Pin> }).pins ?? {};
const wait = async (): Promise<void> => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0)); };

function setup(o: { fail?: boolean; input?: string } = {}) {
  const store = createStore(B, null), asked: string[] = [], net = { fail: o.fail ?? false, sha: SHA, version: '4.0.0' };
  const fake = async (input: unknown): Promise<Response> => {
    const url = String(input);
    asked.push(url);
    if (net.fail) return new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    if (url.startsWith('https://data.jsdelivr.com/')) return new Response(JSON.stringify({ versions: [{ version: net.version }] }));
    if (url.startsWith('https://api.github.com/')) return new Response(net.sha);
    return new Response('name: X\ndescription: x\ninputs:\n  ' + (o.input ?? 'fail-on-severity') + ':\n    description: d\nruns:\n  using: node24\n  main: x.js\n');
  };
  store.actions.clear();
  const pins = createPins(B.lookups, store, fake as typeof fetch), stop = pins.start();
  const node = (type: string): GraphNode => store.getState().graph.nodes.find((n) => n.type === type)!;
  return { store, pins, stop, asked, net, node };
}

test('a new block gets the newest version by its commit, and that is no step of undo', async () => {
  const { store, node, stop, asked } = setup();
  store.actions.addNode('depReview', { after: store.getState().graph.nodes[0]!.id });
  assert.ok(store.getState().result.problems.some((p) => /No version yet/.test(p.text)));
  await wait();
  assert.deepEqual(pinsOf(node('depReview')), { 'actions/dependency-review-action': { ref: 'v4.0.0', sha: SHA } });
  assert.ok(!store.getState().result.problems.some((p) => /No version yet/.test(p.text)));
  assert.match(store.getState().result.files[0]!.text, new RegExp('dependency-review-action@' + SHA + ' # v4\\.0\\.0'));
  const calls = asked.length;
  store.actions.setProps(node('depReview').id, { severity: 'low' });
  await wait();
  assert.equal(asked.length, calls);
  store.actions.undo(); store.actions.undo();
  assert.equal(node('depReview'), undefined);
  stop();
});
test('an input that the new version does not have is kept for the warning', async () => {
  const { store, node, stop } = setup({ input: 'other' });
  store.actions.addNode('depReview', { after: store.getState().graph.nodes[0]!.id });
  await wait();
  assert.deepEqual(pinsOf(node('depReview'))['actions/dependency-review-action']!.gone, ['fail-on-severity']);
  assert.ok(store.getState().result.problems.some((p) => /has no input named fail-on-severity/.test(p.text)));
  stop();
});
test('after an error it asks again only when the user wants it', async () => {
  const { store, node, stop, pins, asked, net } = setup({ fail: true }), repo = 'actions/dependency-review-action';
  store.actions.addNode('depReview', { after: store.getState().graph.nodes[0]!.id });
  await wait();
  assert.ok(pins.get(repo).error);
  assert.ok(store.getState().result.problems.some((p) => p.level === 'error' && /No version yet/.test(p.text)));
  const calls = asked.length;
  store.actions.setProps(node('depReview').id, { severity: 'low' });
  await wait();
  assert.equal(asked.length, calls);
  net.fail = false;
  await pins.again([repo]);
  assert.equal(pins.get(repo).error, '');
  assert.equal(pinsOf(node('depReview'))[repo]!.sha, SHA);
  Object.assign(net, { sha: OLD, version: '5.0.0' });
  await pins.again([repo]);
  assert.deepEqual(pinsOf(node('depReview'))[repo], { ref: 'v5.0.0', sha: OLD });
  stop();
});
test('a link holds no versions, and versions in a link are not used', async () => {
  const pins = { 'actions/dependency-review-action': { ref: 'v1', sha: OLD } };
  const g = { nodes: [{ id: 'a', type: 'start', x: 0, y: 0, props: {} }, { id: 'b', type: 'depReview', x: 0, y: 200, props: { severity: 'low', pins } }], edges: [{ from: 'a', to: 'b' }] };
  assert.deepEqual((await decodeFlow(await encodeFlow(g)))!.nodes[1]!.props, { severity: 'low' });
  const { store, node, stop } = setup();
  store.actions.loadGraph(g, 'Loaded.');
  assert.deepEqual(pinsOf(node('depReview')), {});
  await wait();
  assert.equal(pinsOf(node('depReview'))['actions/dependency-review-action']!.sha, SHA);
  stop();
});
test('the Dependabot file is put beside the others, without a line, also when a block is selected', () => {
  const { store, node, stop } = setup();
  store.actions.addNode('dependabot', { after: store.getState().graph.nodes[0]!.id });
  assert.ok(node('dependabot'));
  assert.deepEqual(store.getState().graph.edges, []);
  assert.match(store.actions.addNode('dependabot'), /only one/);
  stop();
});
