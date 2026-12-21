import assert from 'node:assert/strict';
import { makeBuilder } from '../core/guide-files.ts';
import { test } from '../harness.ts';
import { BACKUP_KEY, NODE_H, NODE_W, STORE_KEY, createStore } from '../../src/builder/ui/store.ts';
import type { StorageLike, StoreEvent } from '../../src/builder/ui/store.ts';

const B = makeBuilder();
function memory(start: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...start };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
}
function open(saved?: unknown) {
  const mem = memory(saved === undefined ? {} : { [STORE_KEY]: typeof saved === 'string' ? saved : JSON.stringify(saved) });
  const store = createStore(B, mem), said: string[] = [];
  store.listen((e: StoreEvent) => { if (e.kind === 'say') said.push(e.text); });
  store.setSize({ w: 1000, h: 800, cover: 0 });
  const s = () => store.getState();
  const id = (type: string, nth = 0) => s().graph.nodes.filter((n) => n.type === type)[nth]!.id;
  const lines = () => s().graph.edges.map((e) => s().graph.nodes.find((n) => n.id === e.from)!.type + '>' + s().graph.nodes.find((n) => n.id === e.to)!.type).sort();
  return { mem, store, said, s, id, lines, a: store.actions };
}
function noneCover(nodes: Array<{ x: number; y: number }>): boolean {
  return nodes.every((a, i) => nodes.every((b, k) => k <= i || Math.abs(a.x - b.x) >= NODE_W || Math.abs(a.y - b.y) >= NODE_H));
}
const at = (id: string, type: string, x: number, y: number, props: unknown = {}) => ({ id, type, x, y, props });

test('starts with the test and publish flow, valid and saved', () => {
  const { s, mem } = open();
  assert.equal(s().graph.nodes.length, 6);
  assert.deepEqual(s().result.problems.filter((p) => p.level === 'error'), []);
  assert.equal(s().saved, true);
  assert.equal(JSON.parse(mem.data[STORE_KEY]!).layout, 2);
  assert.equal(s().file, s().result.files[0]!.path);
});

test('a saved graph comes back as it was', () => {
  const one = open();
  one.a.moveNode(one.id('checkout'), 400, 200);
  one.a.setProps(one.id('runTests'), { command: 'npm run check' });
  const two = open(one.mem.data[STORE_KEY]!);
  assert.deepEqual(two.s().graph, one.s().graph);
  assert.equal(two.s().toast, null);
  assert.ok(two.s().result.files[0]!.text.includes('npm run check'));
});

test('a broken save, or one with unknown blocks, is told about and kept as a copy', () => {
  for (const raw of ['{oops', '[]', '{"nodes":5}', JSON.stringify({ nodes: [at('n1', 'start', 40, 40), at('n2', 'later', 40, 200)], edges: [] })]) {
    const { s, mem } = open(raw);
    assert.ok(s().toast?.text.includes('could not be read'), raw);
    assert.equal(mem.data[BACKUP_KEY], raw);
    assert.ok(s().graph.nodes.length > 0);
  }
});

test('when the copy cannot be made, the old save stays until the first change', () => {
  const mem = memory({ [STORE_KEY]: '{oops' });
  const store = createStore(B, { getItem: mem.getItem, setItem: (k, v) => { if (k === BACKUP_KEY) throw new Error('full'); mem.setItem(k, v); } });
  assert.equal(mem.data[STORE_KEY], '{oops');
  assert.equal(store.getState().saved, false);
});

test('works with no storage', () => {
  const store = createStore(B, null);
  assert.equal(store.actions.addNode('checkout'), '');
  assert.equal(store.getState().saved, false);
});

test('a block added after another one takes over its lines and moves the rest down', () => {
  const { s, a, id, lines } = open();
  const ci = id('npmCi'), before = s().graph.nodes.find((n) => n.type === 'runTests')!.y;
  assert.equal(a.addNode('runCommand', { after: ci }), '');
  assert.ok(lines().includes('npmCi>runCommand') && lines().includes('runCommand>runTests') && !lines().includes('npmCi>runTests'));
  assert.equal(s().graph.nodes.find((n) => n.type === 'runTests')!.y, before + B.STEP_Y);
  assert.ok(noneCover(s().graph.nodes));
  assert.deepEqual(s().sel, { node: id('runCommand') });
});

test('a second branch lands beside the first one', () => {
  const { s, a, id } = open();
  a.loadTemplate('matrix');
  assert.equal(a.addNode('checkout', { after: id('start') }), '');
  assert.ok(noneCover(s().graph.nodes));
});

test('a block added with nothing selected uses the first row with room in view', () => {
  const { s, a, store } = open({ layout: 2, nodes: [at('n1', 'start', 440, 0), at('n2', 'checkout', 440, 600)], edges: [] });
  store.setSize({ w: 700, h: 800, cover: 0 });
  a.setView({ x: -312, y: 40, zoom: 1 });
  a.addNode('npmCi');
  const n = s().graph.nodes[2]!;
  assert.deepEqual([n.x, n.y], [688, 0]);
});

test('refusals say why and change nothing', () => {
  const { s, a, id } = open();
  const graph = s().graph;
  assert.match(a.addNode('start'), /already a Start/);
  assert.match(a.addNode('npmPublish'), /one Publish to npm/);
  assert.match(a.connect(id('runTests'), id('checkout')), /loop/);
  assert.match(a.connect(id('checkout'), id('start')), /before Start/);
  assert.equal(s().graph, graph);
  assert.ok(s().toast);
});

test('a second publish block is refused, also a loose one and one of another registry', () => {
  for (const one of Object.values(B.PUBLISH)) {
    const { s, a } = open({ layout: 2, nodes: [at('n1', 'start', 40, 40)], edges: [] });
    // The first one is not joined to anything.
    assert.equal(a.addNode(one.type), '');
    for (const two of Object.values(B.PUBLISH)) {
      const why = B.publishOnce(s().graph, two.type);
      assert.ok(why);
      assert.equal(a.addNode(two.type), why);
      assert.equal(a.addNode(two.type, { at: { x: 600, y: 600 } }), why);
      assert.equal(s().toast!.text, why);
    }
    assert.equal(s().graph.nodes.length, 2);
  }
});

test('removing a block in the middle joins the lines again, and its id is not used again', () => {
  const { s, a, id, lines, said } = open();
  const gone = id('npmCi');
  a.removeNode(gone);
  assert.ok(lines().includes('setupNode>runTests'));
  assert.match(said.join(' '), /Removed .* now runs after/);
  a.addNode('npmCi', { after: id('setupNode') });
  const last = id('npmCi');
  assert.notEqual(last, gone);
  a.removeNode(last);
  a.addNode('runCommand');
  assert.notEqual(id('runCommand'), last);
  const ids = new Set(s().graph.nodes.map((n) => n.id));
  a.loadTemplate('test');
  assert.ok(s().graph.nodes.every((n) => !ids.has(n.id)));
});

test('connect and disconnect', () => {
  const { s, a, id, lines } = open();
  const x = id('npmCi'), y = id('runTests');
  a.select({ edge: { from: x, to: y } });
  a.disconnect(x, y);
  assert.equal(s().sel, null);
  assert.ok(!lines().includes('npmCi>runTests'));
  assert.equal(a.connect(x, y), '');
  assert.ok(lines().includes('npmCi>runTests'));
});

test('a block may go left of the first one: saved places stay at 0 or more and nothing jumps', () => {
  const { s, a, id } = open();
  const c = id('checkout'), st = id('start');
  const screen = (n: string) => { const o = s().graph.nodes.find((q) => q.id === n)!, v = s().view; return [o.x * v.zoom + v.x, o.y * v.zoom + v.y]; };
  const was = screen(st), result = s().result;
  a.moveNode(c, -200, 40);
  assert.ok(s().graph.nodes.every((n) => n.x >= 0 && n.y >= 0));
  assert.deepEqual(screen(st), was);
  assert.equal(s().result, result, 'a move does not compile again');
});

test('the open file stays open when it gets a new name', () => {
  const { s, a, id } = open();
  a.setFile(s().result.files.at(-1)!.path);
  const other = s().file;
  a.setProps(id('start'), { fileName: 'other.yml' });
  assert.equal(s().file, other);
  a.setFile(s().result.files[0]!.path);
  a.setProps(id('start'), { fileName: 'third.yml' });
  assert.ok(s().file.endsWith('third.yml'));
});

test('a change ends the preview run; selecting does not', () => {
  const { s, a, id } = open();
  a.setPlay({ status: {}, done: false, text: '' });
  a.select({ node: id('start') });
  assert.ok(s().play);
  a.setProps(id('start'), { onPR: false });
  assert.equal(s().play, null);
});

test('blocks of the state are never changed in place', () => {
  const { s, a, id } = open();
  const was = s().graph, text = JSON.stringify(was);
  a.addNode('runCommand', { after: id('checkout') });
  a.tidy();
  a.moveNode(id('start'), -40, -40);
  a.removeNode(id('checkout'));
  a.clear();
  assert.equal(JSON.stringify(was), text);
  assert.equal(s().graph.nodes.length, 1);
});

test('with only Start on the canvas, a click in the list joins the block to it', () => {
  const { s, a } = open();
  for (const [type, joined] of [['pypiPublish', true], ['checkout', true], ['npmCi', true], ['runCommand', true]] as const) {
    a.clear();
    assert.equal(a.addNode(type), '');
    assert.equal(s().graph.edges.length, joined ? 1 : 0, type);
    assert.equal(s().graph.nodes.length, 2);
  }
  a.clear();
  a.addNode('goPublish', { at: { x: 400, y: 400 } });
  assert.equal(s().graph.edges.length, 0, 'a block dropped on the canvas stays where it is');
});

test('undo and redo go over blocks, lines, settings, places and whole new graphs', () => {
  const { s, a, id } = open();
  const graphs = [s().graph], keep = (): void => { graphs.push(s().graph); };
  assert.deepEqual([s().canUndo, s().canRedo], [false, false]);
  a.addNode('runCommand', { after: id('runTests') }); keep();
  a.setProps(id('start'), { onPR: false }); keep();
  a.disconnect(id('checkout'), id('setupNode')); keep();
  a.moveNode(id('checkout'), 600, 200); keep();
  a.removeNode(id('runCommand')); keep();
  a.tidy(); keep();
  a.loadTemplate('matrix'); keep();
  a.clear(); keep();
  a.loadGraph({ nodes: [at('a', 'start', 0, 0)], edges: [] }, 'Opened.'); keep();
  for (let i = graphs.length - 1; i > 0; i--) { assert.equal(s().graph, graphs[i]); assert.equal(s().canUndo, true); a.undo(); }
  assert.equal(s().graph, graphs[0]);
  assert.deepEqual([s().canUndo, s().canRedo], [false, true]);
  assert.deepEqual(s().result, B.compile(graphs[0]!));
  a.undo();
  assert.equal(s().graph, graphs[0]);
  for (let i = 1; i < graphs.length; i++) { a.redo(); assert.equal(s().graph, graphs[i]); }
  assert.equal(s().canRedo, false);
});

test('undo is saved, and a new change ends redo', () => {
  const { s, a, id, mem } = open();
  a.setProps(id('runTests'), { command: 'npm run check' });
  a.undo();
  assert.ok(!mem.data[STORE_KEY]!.includes('npm run check'));
  a.setProps(id('start'), { onPR: false });
  assert.equal(s().canRedo, false);
  a.redo();
  assert.ok(!s().result.files[0]!.text.includes('npm run check'));
});

test('typing in one field is one step; another field, or a tick, is a step of its own', () => {
  const { s, a, id } = open(), first = s().graph;
  for (const command of ['n', 'np', 'npm']) a.setProps(id('runTests'), { command });
  a.setProps(id('start'), { workflowName: 'Checks' });
  a.setProps(id('start'), { onPR: true });
  a.setProps(id('start'), { onPR: false });
  const prop = (type: string, key: string) => (s().graph.nodes.find((n) => n.type === type)!.props as Record<string, unknown>)[key];
  a.undo(); a.undo();
  assert.equal(prop('start', 'workflowName'), 'Checks');
  a.undo();
  assert.notEqual(prop('start', 'workflowName'), 'Checks');
  assert.equal(prop('runTests', 'command'), 'npm');
  a.undo();
  assert.equal(s().graph, first);
});

test('undo keeps the blocks where they are on screen, and drops a selection that is gone', () => {
  const { s, a, id } = open();
  const c = id('checkout'), st = id('start');
  const screen = (n: string) => { const o = s().graph.nodes.find((q) => q.id === n)!, v = s().view; return [o.x * v.zoom + v.x, o.y * v.zoom + v.y].map(Math.round); };
  const was = screen(st);
  a.moveNode(c, -40, 40);
  a.undo();
  assert.deepEqual(screen(st), was);
  a.redo();
  assert.deepEqual(screen(st), was);
  a.addNode('runCommand', { after: id('npmCi') });
  assert.deepEqual(s().sel, { node: id('runCommand') });
  a.undo();
  assert.equal(s().sel, null);
  a.select({ node: c });
  a.setProps(c, { jobName: 'x' });
  a.undo();
  assert.deepEqual(s().sel, { node: c }, 'a block that is still there stays selected');
});

test('reveal moves the view and selects nothing', () => {
  const { s, a, id } = open();
  a.setView({ x: -5000, y: -5000, zoom: 1 });
  a.reveal(id('start'));
  assert.equal(s().sel, null);
  assert.ok(s().view.x > -5000);
});
