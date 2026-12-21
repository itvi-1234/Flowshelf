// From the files of a repo to the choices, their order and their reasons.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '../harness.ts';
import { makeBuilder, ROOT } from '../core/guide-files.ts';
import { isSample, NPM_SKIP, PYPI_SKIP, workspaceStarts } from '../../src/builder/repo/facts.ts';
import { readRepo, ReadError } from '../../src/builder/repo/read-repo.ts';
import { CRATES_SKIP, GO_SKIP, MAVEN_SKIP } from '../../src/builder/repo/manifests.ts';
import { suggest as suggestFor } from '../../src/builder/repo/suggest.ts';
import type { RepoFacts } from '../../src/builder/repo/facts.ts';
import type { Advice, Choice } from '../../src/builder/repo/suggest.ts';
import { fakeNet, pkg } from './fake.ts';
import type { Fake } from './fake.ts';

const { PUBLISH } = makeBuilder();
const suggest = (f: RepoFacts): Advice => suggestFor(f, PUBLISH);
const ME = { owner: 'ann', repo: 'tool' }, LINK = 'git+https://github.com/ann/tool.git';
const LIB = { name: 'tool', version: '1.2.0', exports: './index.js', scripts: { test: 'node --test' }, repository: LINK };
const read = (f: Fake) => readRepo(ME, { fetch: fakeNet(f).fetch, keep: new Map() });
async function advise(f: Fake) {
  const a = suggest(await read(f));
  const by = (id: string): Choice => { const c = a.choices.find((x) => x.id === id); assert.ok(c, id); return c; };
  return { a, by, ids: a.choices.map((c) => c.id).join(' ') };
}

test('"private": true turns npm off, with the reason', async () => {
  const { by, ids, a } = await advise({ files: { 'package.json': pkg({ name: 'site', version: '1.0.0', private: true, scripts: { test: 'vitest' }, exports: './x.js' }) } });
  assert.equal(ids, 'tests npmPublish');
  assert.match(by('npmPublish').off, /"private": true/);
  assert.match(by('tests').suggested, /private/);
  assert.equal(a.choices.filter((c) => c.suggested).length, 1);
});
test('on npm with a link to this repo: publishing is suggested', async () => {
  const f: Fake = { files: { 'package.json': pkg({ ...LIB, exports: undefined }) }, npm: { tool: { version: '1.1.0', repository: { url: 'git+ssh://git@github.com/Ann/Tool.git' } } } };
  const { by, ids } = await advise(f);
  assert.equal(ids, 'test-npmPublish npmPublish tests');
  assert.equal(by('test-npmPublish').suggested, 'this package is already on npm.');
  assert.deepEqual(by('npmPublish').notes, []);
  const bare = await advise({ ...f, files: { 'package.json': pkg({ ...LIB, scripts: {}, exports: undefined }) } });
  assert.equal(bare.ids, 'npmPublish tests');
  assert.equal(bare.by('npmPublish').suggested, 'this package is already on npm.');
  assert.match(bare.by('tests').off, /no tests/);
});
test('the same name on npm for another repo: a warning, not suggested', async () => {
  const { a, by } = await advise({ files: { 'package.json': pkg(LIB) }, npm: { tool: { version: '9.0.0', repository: 'someone/tool' } }, fork: true });
  assert.match(by('npmPublish').warn, /taken on npm.*fork/);
  assert.ok(a.choices.every((c) => !c.suggested && !c.off));
});
test('on npm without a link: we cannot tell', async () => {
  const { by } = await advise({ files: { 'package.json': pkg({ ...LIB, exports: undefined }) }, npm: { tool: { version: '9.0.0' } } });
  assert.match(by('npmPublish').notes.join(), /cannot tell/);
  assert.equal(by('test-npmPublish').suggested, '');
});
test('exports, bin, files or publishConfig: maybe a library', async () => {
  for (const key of ['exports', 'bin', 'files', 'publishConfig']) {
    const value = key === 'files' ? ['dist'] : key === 'publishConfig' ? { access: 'public' } : './x.js';
    const { by } = await advise({ files: { 'package.json': pkg({ ...LIB, exports: undefined, [key]: value }) } });
    assert.match(by('test-npmPublish').suggested, new RegExp('maybe a library.*' + key));
  }
});
test('an app without library signs: only tests is suggested', async () => {
  for (const app of ['next', 'vite', 'astro']) {
    const { by, ids } = await advise({ files: { 'package.json': pkg({ name: 'web', version: '0.1.0', devDependencies: { [app]: '1' }, scripts: { test: 'x' } }), 'package-lock.json': '{}' } });
    assert.match(by('tests').suggested, /website or an app/);
    assert.ok(ids.startsWith('tests ') && !by('npmPublish').off);
  }
});
test('nothing to go on: nothing is suggested', async () => {
  const { a } = await advise({ files: { 'package.json': pkg({ name: 'x', version: '1.0.0', scripts: { test: 'x' } }) } });
  assert.ok(a.choices.every((c) => !c.suggested));
});
test('the npm file cannot work with pnpm, yarn or no lock file', async () => {
  const deps = { ...LIB, devDependencies: { a: '1' } };
  assert.match((await advise({ files: { 'package.json': pkg(deps), 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" } })).by('npmPublish').off, /npm ci.*uses pnpm/);
  assert.match((await advise({ files: { 'package.json': pkg(deps), 'yarn.lock': '# yarn lockfile v1\n' } })).by('npmPublish').off, /uses yarn/);
  assert.match((await advise({ files: { 'package.json': pkg(deps) } })).by('npmPublish').off, /needs a package-lock\.json/);
  assert.equal((await advise({ files: { 'package.json': pkg(deps), 'package-lock.json': '{}' } })).by('npmPublish').off, '');
  // Without dependencies the file does not install anything.
  assert.equal((await advise({ files: { 'package.json': pkg(LIB), 'pnpm-lock.yaml': '' } })).by('npmPublish').off, '');
});
test('other things the npm file stops on', async () => {
  const off = async (files: Record<string, string>, npm?: Fake['npm']) => (await advise({ files, npm })).by('npmPublish').off;
  assert.match(await off({ 'package.json': pkg({ scripts: { test: 'x' } }) }), /no name/);
  assert.match(await off({ 'package.json': '{' }), /not valid JSON/);
  assert.match(await off({ 'a/package.json': pkg(LIB), 'b/package.json': pkg(LIB) }), /Two folders/);
  assert.match(await off({ 'a/package.json': pkg({ name: 'a', version: '1.0.0', peerDependencies: { b: '1' } }), 'b/package.json': pkg({ name: 'b', version: '1.0.0', peerDependencies: { a: '1' } }) }), /circle/);
  assert.match(await off({ 'package.json': pkg({ ...LIB, publishConfig: { registry: 'https://npm.pkg.github.com' } }) }), /another registry/);
  assert.match(await off({ 'package.json': pkg({ ...LIB, version: '0.0.0-development' }) }, { tool: { version: '14.0.0', repository: 'ann/tool' } }), /another tool sets the version/);
});
test('several packages: the same ones as the npm guide file', async () => {
  const p = (name: string, more = {}): string => pkg({ name, version: '1.0.0', repository: LINK, files: ['x'], ...more });
  const { a, by } = await advise({
    files: { 'package.json': pkg({ private: true, name: 'root', scripts: { test: 'x' } }), 'packages/a/package.json': p('@t/a'), 'packages/b/package.json': p('b'), 'examples/c/package.json': p('c'), 'packages/a/test/package.json': p('d'), 'docs/package.json': p('docs', { private: true }) },
    npm: { b: { version: '1.0.0', repository: 'https://github.com/ann/tool/tree/main/packages/b' } },
  });
  assert.equal(by('test-npmPublish').suggested, 'b is already on npm.');
  assert.match(by('npmPublish').notes.join('\n'), /every package without "private": true: @t\/a and b\./);
  assert.match(by('npmPublish').notes.join('\n'), /"access": "public".*@t\/a/);
  assert.match(a.found.join('\n'), /2 npm packages without "private": true: @t\/a and b/);
  const script = readFileSync(join(ROOT, 'guides/npm/npm-packages.mjs'), 'utf8'), py = readFileSync(join(ROOT, 'guides/pypi/pypi-packages.py'), 'utf8');
  const skip = (text: string, re: RegExp): string[] => [...re.exec(text)![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!).sort();
  assert.deepEqual([...NPM_SKIP].sort(), skip(script, /SKIP_FOLDERS = new Set\(\[([^\]]+)\]/));
  assert.deepEqual([...PYPI_SKIP].sort(), skip(py, /SKIP_FOLDERS = \{([^}]+)\}/));
  for (const [set, path] of [[CRATES_SKIP, 'crates/crates-packages.py'], [MAVEN_SKIP, 'maven/maven-packages.py']] as const) assert.deepEqual([...set].sort(), skip(readFileSync(join(ROOT, 'guides', path), 'utf8'), /SKIP_FOLDERS = \{([^}]+)\}/));
  const goScript = readFileSync(join(ROOT, 'guides/go/go-modules.py'), 'utf8');
  assert.deepEqual([...goScript.matchAll(/"(\w+)" in folder\.split/g)].map((m) => m[1]!).sort(), [...GO_SKIP].sort());
});
test('workflows that are there already are named', async () => {
  const { a, by } = await advise({ files: { 'package.json': pkg(LIB), '.github/workflows/out.yml': 'jobs:\n  a:\n    steps:\n      - run: npm publish --access public\n', '.github/workflows/ci.yml': '# npm publish\n' } });
  assert.match(a.found.join('\n'), /2 workflows already there: ci\.yml and out\.yml/);
  // Said before the choice, and publishing is not what we suggest then.
  assert.match(by('npmPublish').warn, /^out\.yml seems to publish to npm already\. Do not keep two files that publish\./);
  assert.equal(by('tests').suggested, 'out.yml seems to publish to npm already.');
  assert.deepEqual(a.choices.filter((c) => c.suggested).map((c) => c.id), ['tests']);
  assert.equal(a.choices[0]!.id, 'tests');
});

test('the npm block builds with another Node.js version than the repo asks for: it is said', async () => {
  const notes = async (more: object, files: Record<string, string> = {}): Promise<string> => (await advise({ files: { 'package.json': pkg({ ...LIB, ...more }), ...files } })).by('test-npmPublish').notes.join('\n');
  const has = /node-version: '(\d+)'/.exec(PUBLISH.npmPublish.jobs[0]!.body)![1]!;
  assert.match(await notes({ engines: { node: '>=' + (+has + 2) } }), new RegExp('asks for Node\\.js ' + (+has + 2) + ' .*builds and packs with Node\\.js ' + has));
  assert.match(await notes({}, { '.nvmrc': 'v18.2.0' }), /asks for Node\.js 18\.2\.0 \(from \.nvmrc\)/);
  for (const node of ['>=18', '^' + has]) assert.doesNotMatch(await notes({ engines: { node } }), /asks for Node/);
  assert.doesNotMatch(await notes({}, { '.nvmrc': 'lts/*' }), /asks for Node/);
});
test('a default branch that the Branches field cannot hold is named', async () => {
  const { a } = await advise({ files: { 'package.json': pkg(LIB) }, branch: 'a,b*' });
  assert.match(a.notes.join('\n'), /cannot hold the name of your default branch, a,b\*/);
});

// ---------- reading ----------
const failed = async (f: Fake): Promise<ReadError> => { try { await read(f); } catch (e) { assert.ok(e instanceof ReadError); return e; } throw new Error('it was read'); };
const LIMIT = (): Response => new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' } });

test('at most two calls to api.github.com, and none the second time', async () => {
  const net = fakeNet({ files: { 'package.json': pkg(LIB) } }), keep = new Map();
  await readRepo(ME, { fetch: net.fetch, keep });
  assert.equal(net.calls.filter((u) => u.includes('api.github.com')).length, 2);
  const n = net.calls.length;
  await readRepo({ owner: 'ANN', repo: 'tool' }, { fetch: net.fetch, keep });
  assert.equal(net.calls.length, n);
});
test('not found, empty, offline and too slow', async () => {
  assert.equal((await failed({ files: {}, answer: () => new Response('', { status: 404 }) })).kind, 'missing');
  assert.equal((await failed({ files: {}, answer: (u) => (u.includes('/git/trees/') ? new Response('', { status: 409 }) : null) })).kind, 'empty');
  assert.equal((await failed({ files: {}, answer: () => { throw new TypeError('Failed to fetch'); } })).kind, 'offline');
  await assert.rejects(readRepo(ME, { fetch: () => new Promise<Response>(() => {}), keep: new Map(), timeLimit: 20 }), /took too long/);
});
test('the limit is reached: the usual files are still read, and it says when to try again', async () => {
  const answer = (u: string): Response | null => (u.includes('api.github.com') ? LIMIT() : null);
  const f = await read({ files: { 'package.json': pkg(LIB), '.nvmrc': '22' }, answer });
  assert.equal(f.branch, '');
  assert.match(f.partial, /60 lookups an hour.*after \d\d:\d\d/);
  assert.equal(f.node[0]!.name, 'tool');
  // A workflow that nobody saw could publish already.
  const open = suggest(await read({ files: { 'package.json': pkg(LIB), 'package-lock.json': '{}' }, answer }));
  assert.ok(open.choices.some((c) => c.id === 'npmPublish' && !c.off) && open.choices.every((c) => !c.suggested));
  assert.match(open.notes.join('\n'), /may not see all workflows/);
  const hidden = suggest(await read({ files: { 'package.json': pkg({ private: true, scripts: { test: 'x' } }) }, answer })).choices;
  assert.match(hidden.find((c) => c.id === 'npmPublish')!.off, /cannot tell/);
  assert.ok(hidden.every((c) => !c.suggested));
  const e = await failed({ files: {}, answer });
  assert.equal(e.kind, 'limit');
  assert.match(e.message, /after \d\d:\d\d/);
});
test('more package.json files than we read: it says so, and does not say there are none', async () => {
  const files: Record<string, string> = { 'package.json': pkg({ private: true, scripts: { test: 'x' } }) };
  for (let i = 0; i < 450; i++) files['e2e/p' + i + '/package.json'] = pkg({ private: true });
  const { a, by } = await advise({ files });
  assert.match(a.notes.join(), /451 package\.json files\. We read the first 400/);
  assert.match(by('npmPublish').off, /cannot tell/);
});
test('a big repo: the packages of the workspace come first, the others get only the time that is left', async () => {
  const lib = (name: string, more = {}): string => pkg({ name, version: '1.0.0', ...more }), files: Record<string, string> = {
    'package.json': pkg({ private: true, name: 'root', scripts: { test: 'x' } }), 'pnpm-workspace.yaml': "packages:\n  # all\n  - 'packages/*'\n  - playground/**\n  - '!packages/old'\ncatalog:\n  - other/*\n",
    'other/z/package.json': lib('z'), 'packages/a/__tests__/b/package.json': lib('skipped'), 'packages/template-x/package.json': lib('tx', { private: true }),
  };
  for (let i = 0; i < 30; i++) files['packages/p' + i + '/package.json'] = lib('p' + i);
  for (let i = 0; i < 60; i++) files['playground/t' + i + '/package.json'] = lib('t' + i, { private: i > 0 });
  const go = async (extraTime?: number) => {
    const net = fakeNet({ files }), keep = new Map();
    const f = await readRepo(ME, { fetch: net.fetch, keep, extraTime });
    return { f, a: suggest(f), kept: keep.size, order: net.calls.filter((u) => u.endsWith('/package.json')).map((u) => u.split('/HEAD/')[1]!), asked: net.calls.filter((u) => u.includes('registry.npmjs.org')).length };
  };
  const all = await go();
  assert.equal(all.f.partial, '');
  assert.equal(all.kept, 1);
  assert.equal(all.f.node.length, 93);
  assert.equal(all.asked, 20);
  // The guide script publishes this one too, so it stays in the list.
  assert.ok(all.f.node.some((p) => p.name === 't0' && !p.isPrivate) && !all.f.node.some((p) => p.name === 'skipped'));
  assert.equal(all.order[0], 'package.json');
  assert.ok(all.order.slice(1, 31).every((p) => /^packages\/p/.test(p)), all.order.slice(0, 33).join());
  const cut = await go(0);
  assert.equal(cut.f.node.length, 71);
  assert.equal(cut.kept, 0);
  assert.match(cut.a.choices.find((c) => c.id === 'npmPublish')!.notes.join('\n'), /It publishes every package.*We did not read every package\.json, so there can be more\./);
  assert.doesNotMatch(all.a.choices.find((c) => c.id === 'npmPublish')!.notes.join('\n'), /did not read/);
  assert.match(cut.a.notes.join(), /93 package\.json files\. We ran out of time for 22 of them.*there can be more packages/);
});
test('where the packages of a workspace are', () => {
  assert.deepEqual(workspaceStarts('{"workspaces":["packages/*","./tools","!x"]}', ''), ['packages/', 'tools/']);
  assert.deepEqual(workspaceStarts('{"workspaces":{"packages":["a/**"]}}', ''), ['a/']);
  assert.deepEqual(workspaceStarts('{', 'packages:\n- "**"\nx: 1\n  - no\n'), ['']);
  assert.equal(workspaceStarts('{"workspaces":7}', 'onlyBuilt:\n  - a\n'), null);
  for (const d of ['playground/x', 'packages/template-vue', 'a/fixture', 'e2e', 'x/my-tests']) assert.ok(isSample(d), d);
  for (const d of ['.', 'packages/latest', 'contest', 'packages/tester', 'packages/template']) assert.equal(isSample(d), d === 'packages/template', d);
});
test('hostile files do no harm', async () => {
  const f = await read({
    files: {
      'package.json': '{"name":"../../x","version":"1.0.0","__proto__":{"private":true},"scripts":{"test":"x","build":""},"constructor":1}', 'toString/package.json': 'null', 'big/package.json': '"' + 'x'.repeat(700000) + '"',
      'a b/package.json': pkg(LIB), '${{ github.token }}/package.json': pkg(LIB), '$(id)/go.mod': '', '-x/pyproject.toml': '[project]\nname = "x"\n',
    },
  });
  assert.deepEqual(f.node.map((p) => [p.dir, p.name, p.isPrivate, p.build]), [['.', '', false, '']]);
  assert.deepEqual(f.broken, ['toString']);
  assert.deepEqual([f.go, f.python], [[], []]);
  assert.match(f.partial, /could not be read/);
});
