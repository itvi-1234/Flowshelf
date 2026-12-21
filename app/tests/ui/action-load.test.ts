// Loading an action, with a fake GitHub.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { createLoads, fetchAction, LoadError } from '../../src/builder/ui/action-load.ts';
import type { FetchFn, SavedAction } from '../../src/builder/ui/action-load.ts';
import { parseActionRef } from '../../src/builder/core/action-meta.ts';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const YML = 'name: Cache\ndescription: Keeps files\ninputs:\n  path:\n    description: Files\n    required: true\noutputs:\n  cache-hit:\n    description: Found\nruns:\n  using: node24\n';
const NONE: SavedAction = { action: '', ref: '', sha: '', meta: null };
const LOADED: SavedAction = { action: 'actions/cache', ref: 'v4', sha: SHA, meta: { name: 'Cache', description: '', using: 'node24', inputs: {}, outputs: {} } };
const wait = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

type Answer = (url: string) => Response | Promise<Response>;
const good: Answer = (url) => new Response(url.includes('api.github.com') ? SHA + '\n' : YML);
function fake(answer: Answer): { fetch: FetchFn; calls: { url: string; init?: RequestInit }[] } {
  const calls: { url: string; init?: RequestInit }[] = [];
  return { calls, fetch: async (url, init) => { calls.push({ url, init }); return answer(url); } };
}
function setup(answer: Answer, saved: SavedAction = NONE, timeLimit?: number) {
  const box: Record<string, SavedAction> = { n7: saved };
  const net = fake(answer);
  const loads = createLoads({
    fetch: net.fetch, timeLimit, announce() {},
    saved: (id) => box[id] ?? null, save: (id, a) => { box[id] = a; },
  });
  return { box, loads, calls: net.calls };
}
async function errorOf(answer: Answer, text = 'actions/cache@v4', timeLimit?: number): Promise<LoadError> {
  try { await fetchAction(parseActionRef(text), { fetch: fake(answer).fetch, timeLimit }); } catch (e) {
    assert.ok(e instanceof LoadError);
    return e;
  }
  throw new Error('no error');
}

test('asks for the commit, then for action.yml at that commit', async () => {
  const net = fake(good);
  const got = await fetchAction(parseActionRef('actions/cache/save@v4'), { fetch: net.fetch });
  assert.deepEqual(net.calls.map((c) => c.url), [
    'https://api.github.com/repos/actions/cache/commits/v4',
    'https://raw.githubusercontent.com/actions/cache/' + SHA + '/save/action.yml',
  ]);
  assert.equal(new Headers(net.calls[0]!.init?.headers).get('accept'), 'application/vnd.github.sha');
  assert.equal(got.sha, SHA);
  assert.equal(got.ref, 'v4');
  assert.equal(got.meta.inputs.path?.required, true);
});

test('a full commit needs no lookup, and action.yaml is tried second', async () => {
  const net = fake((url) => url.endsWith('.yml') ? new Response('', { status: 404 }) : new Response(YML));
  const got = await fetchAction(parseActionRef('actions/cache@' + SHA.toUpperCase()), { fetch: net.fetch });
  assert.equal(net.calls.length, 2);
  assert.equal(got.ref, SHA);
  assert.equal(got.sha, SHA);
});

test('errors say what is wrong', async () => {
  const status = (code: number, headers: Record<string, string> = {}): Answer => () => new Response('x', { status: code, headers });
  assert.match((await errorOf(status(404))).message, /No such action or version/);
  assert.match((await errorOf(status(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }))).message, /60 lookups an hour.*after \d\d:\d\d/);
  assert.equal((await errorOf(status(429))).net, true);
  assert.match((await errorOf(status(403, { 'x-ratelimit-remaining': '57' }))).message, /does not allow access/);
  assert.match((await errorOf(status(500))).message, /error 500/);
  assert.match((await errorOf(() => new Response('hello'))).message, /cannot read/);
  assert.match((await errorOf((u) => u.includes('api.') ? new Response(SHA) : new Response('', { status: 404 }))).message, /no action\.yml/);
  assert.match((await errorOf((u) => new Response(u.includes('api.') ? SHA : 'a: [b'))).message, /Could not read action\.yml/);
  assert.equal((await errorOf(() => Promise.reject(new TypeError('offline')))).net, true);
});

test('the time limit also covers a body that never ends', async () => {
  const e = await errorOf(() => new Response(new ReadableStream({})), 'actions/cache@v4', 40);
  assert.equal(e.net, true);
});

test('a load saves the action and clears the typed text', async () => {
  const { box, loads } = setup(good);
  loads.type('n7', 'actions/cache@v4');
  const p = loads.load('n7');
  assert.equal(loads.get('n7').loading, 'actions/cache@v4');
  await p;
  assert.equal(box.n7?.sha, SHA);
  assert.deepEqual(loads.get('n7'), { draft: null, loading: '', error: '', badText: false, note: '' });
});

test('a failed load keeps the loaded action', async () => {
  for (const answer of [() => new Response('', { status: 404 }), () => Promise.reject(new TypeError('offline'))] as Answer[]) {
    const { box, loads } = setup(answer, LOADED);
    loads.type('n7', 'actions/cahce@v4');
    loads.leave('n7');
    await loads.load('n7');
    loads.leave('n7');
    assert.equal(box.n7, LOADED);
    assert.equal(loads.get('n7').draft, 'actions/cahce@v4');
    assert.ok(loads.get('n7').error);
  }
});

test('without a connection a typed action is kept, not pinned', async () => {
  const { box, loads } = setup(() => Promise.reject(new TypeError('offline')));
  loads.type('n7', 'actions/cache@v4');
  await loads.load('n7');
  assert.deepEqual(box.n7, { action: 'actions/cache', ref: 'v4', sha: '', meta: null });
  assert.match(loads.get('n7').error, /Could not reach/);
});

test('a second load takes over from the first one', async () => {
  const signals: AbortSignal[] = [];
  const box: Record<string, SavedAction> = { n7: NONE };
  const loads = createLoads({
    fetch: async (url, init) => { signals.push(init!.signal!); if (url.includes('/cache/')) await wait(40); return good(url); },
    announce() {}, saved: (id) => box[id] ?? null, save: (id, a) => { box[id] = a; },
  });
  loads.type('n7', 'actions/cache@v4');
  const first = loads.load('n7');
  loads.type('n7', 'actions/setup-node@v4');
  await Promise.all([first, loads.load('n7')]);
  await wait(50);
  assert.equal(signals[0]!.aborted, true);
  assert.equal(box.n7?.action, 'actions/setup-node');
  assert.equal(loads.get('n7').loading, '');
});

test('text typed while a load runs stays', async () => {
  const { box, loads } = setup(async (u) => { await wait(10); return good(u); });
  loads.type('n7', 'actions/cache@v4');
  const p = loads.load('n7');
  loads.type('n7', 'actions/setup');
  await p;
  assert.equal(box.n7?.action, 'actions/cache');
  assert.equal(loads.get('n7').draft, 'actions/setup');
});

test('a removed block stops its load and leaves nothing for the next block with its id', async () => {
  const { box, loads } = setup(async (u) => { await wait(20); return good(u); });
  loads.type('n7', 'actions/cache@v4');
  const p = loads.load('n7');
  loads.prune(() => false);
  await p;
  assert.equal(box.n7, NONE);
  assert.deepEqual(loads.get('n7'), { draft: null, loading: '', error: '', badText: false, note: '' });
});

test('leaving the field', () => {
  const { box, loads } = setup(good);
  loads.type('n7', 'not an action');
  loads.leave('n7');
  assert.equal(loads.get('n7').badText, true);
  assert.match(loads.get('n7').error, /Pick an action from the list/);
  loads.type('n7', 'actions/cache');
  loads.leave('n7');
  assert.deepEqual([loads.get('n7').draft, loads.get('n7').error, box.n7], ['actions/cache', '', NONE]);
  loads.type('n7', 'uses: actions/cache@v4');
  loads.leave('n7');
  assert.equal(box.n7?.action, 'actions/cache');
  loads.type('n7', '');
  loads.leave('n7');
  assert.equal(box.n7?.action, '');
});

// ---------- without a version ----------
// tags: what raw.githubusercontent.com has an action.yml for. release: the newest GitHub release.
function github(o: { versions?: string[]; tags?: string[]; release?: string }): Answer {
  return (url) => {
    const none = new Response('', { status: 404 });
    if (url.includes('data.jsdelivr.com')) return o.versions ? new Response(JSON.stringify({ versions: o.versions.map((version) => ({ version })) })) : none;
    if (url.endsWith('/releases/latest')) return o.release ? new Response(JSON.stringify({ tag_name: o.release })) : none;
    if (url.includes('api.github.com')) return new Response(SHA);
    const ref = url.split('/')[5]!;
    return url.endsWith('/action.yml') && [SHA, ...(o.tags ?? [])].includes(ref) ? new Response(YML) : none;
  };
}

test('an action without a version gets its newest one, with one counted GitHub call', async () => {
  const { box, loads, calls } = setup(github({ versions: ['6', '6.1.0', '7.0.0-beta.1', '6.0.0'], tags: ['v6.1.0'] }));
  loads.type('n7', 'actions/cache');
  await loads.load('n7');
  assert.equal(box.n7?.ref, 'v6.1.0');
  assert.equal(box.n7?.sha, SHA);
  assert.deepEqual(calls.filter((c) => c.url.includes('api.github.com')).map((c) => c.url), ['https://api.github.com/repos/actions/cache/commits/v6.1.0']);
  assert.equal(loads.get('n7').draft, null);
});

test('a picked version, also one whose tag has no v', async () => {
  const { box, loads } = setup(github({ versions: ['2.0.0', '1.0.0'], tags: ['1.0.0'] }), LOADED);
  await loads.pick('n7', 'actions/cache', '1.0.0');
  assert.equal(box.n7?.ref, '1.0.0');
  assert.deepEqual(await loads.versions('actions/cache'), ['2.0.0', '1.0.0']);
});

test('no usable version: the GitHub release, else the newest commit with a note', async () => {
  const a = setup(github({ versions: ['nightly'], tags: ['HEAD'], release: 'release-9' }));
  await a.loads.pick('n7', 'o/r');
  assert.equal(a.box.n7?.ref, 'release-9');
  assert.equal(a.loads.get('n7').note, '');
  const b = setup(github({ tags: ['HEAD'] }));
  await b.loads.pick('n7', 'o/r');
  assert.equal(b.box.n7?.ref, 'HEAD');
  assert.match(b.loads.get('n7').note, /no releases/);
  assert.deepEqual(Object.keys(b.box.n7!).sort(), ['action', 'meta', 'ref', 'sha']);
});

test('a pick that fails keeps the saved action and the picked name', async () => {
  for (const [answer, why] of [[github({}), /no public action/], [() => Promise.reject(new TypeError('offline')), /Could not reach/]] as [Answer, RegExp][]) {
    const { box, loads } = setup(answer, LOADED);
    await loads.pick('n7', 'o/r');
    assert.equal(box.n7, LOADED);
    assert.equal(loads.get('n7').draft, 'o/r');
    assert.match(loads.get('n7').error, why);
    const empty = setup(answer);
    await empty.loads.pick('n7', 'o/r');
    assert.equal(empty.box.n7, NONE);
  }
});

test('the same question is not asked twice', async () => {
  const { loads, calls } = setup(good);
  loads.type('n7', 'actions/cache@v4');
  await loads.load('n7');
  await loads.load('n7');
  assert.equal(calls.length, 2);
});
