import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { cleanLog, MAX_LOG } from '../../src/errors/clean.ts';
import { maskSecrets } from '../../src/errors/secrets.ts';
import { explain } from '../../src/errors/explain.ts';
import type { Report } from '../../src/errors/explain.ts';
import { EXAMPLES } from '../../src/errors/examples.ts';
import { BLOCK_TITLES, RULES } from '../../src/errors/rules.ts';
import { makeBuilder } from '../core/guide-files.ts';
import { LOGS, PASSING } from './logs.ts';

const { BLOCKS } = makeBuilder();
const ids = (r: Report): string[] => r.causes.map((c) => c.rule.id);

test('every rule has a log, and each log fires only its own rule', () => {
  assert.deepEqual(Object.keys(LOGS).sort(), RULES.map((r) => r.id).sort());
  const wrong: string[] = [];
  for (const [id, logs] of Object.entries(LOGS)) for (const [n, log] of logs.entries()) {
    const got = ids(explain(log));
    if (got.join() !== id) wrong.push(`${id} #${n + 1}: ${got.join() || 'nothing'}`);
  }
  assert.deepEqual(wrong, []);
});

test('no rule fires on a run that worked', () => {
  for (const log of PASSING) assert.deepEqual({ ids: ids(explain(log)), kind: explain(log).kind }, { ids: [], kind: 'clean' }, log);
});

test('the rules are well formed', () => {
  assert.equal(new Set(RULES.map((r) => r.id)).size, RULES.length);
  for (const r of RULES) {
    for (const words of [...r.find, r.near ?? [], r.notNear ?? [], r.anywhere ?? [], r.nowhere ?? [], r.before ? [r.before.line, ...r.before.values] : []])
      for (const w of words) assert.equal(w, w.toLowerCase(), r.id);
    assert.ok(r.find.every((w) => w.length && w.every(Boolean)), r.id);
    assert.ok(r.steps.length >= 1 && r.steps.length <= 6, r.id);
    for (const href of [r.doc.href, r.source]) if (href) assert.match(href, /^https:\/\//, r.id);
    for (const t of [r.title, r.cause, ...r.steps]) assert.equal(t.split('`').length % 2, 1, 'open ` in ' + t);
    for (const id of r.insteadOf ?? []) assert.ok(RULES.some((x) => x.id === id), id);
    if (r.use && 'block' in r.use) assert.equal(BLOCK_TITLES[r.use.block], BLOCKS[r.use.block].title);
  }
});

test('the npm version of the same job counts', () => {
  const auth = 'npm error code ENEEDAUTH';
  assert.deepEqual(ids(explain(`npm: 10.9.2\nok\nnpm: 11.6.0\n${auth}`)), ['npm-need-auth']);
  assert.deepEqual(ids(explain(`npm: 11.6.0\nok\nnpm: 10.9.2\n${auth}`)), ['npm-too-old']);
  assert.deepEqual(ids(explain(`npm: 10.9.2\nRun npm install --global npm@latest\n${auth}`)), ['npm-need-auth']);
  assert.deepEqual(ids(explain(`${auth}\nnpm: 10.9.2`)), ['npm-need-auth']);
});

test('several errors: the first one in the log comes first', () => {
  const log = [LOGS['npm-lock-out-of-sync']![0], LOGS['gh-push-denied']![0], LOGS['npm-lock-out-of-sync']![0]].join('\n');
  assert.deepEqual(ids(explain(log)), ['npm-lock-out-of-sync', 'gh-push-denied']);
});

test('colours, time stamps, marks and the form of gh run view', () => {
  const log = 'publish\tRun npm\t2026-03-04T10:15:12.1204511Z \u001b[31m##[error]\u001b[0mboom\r\n2026-03-04T10:15:12Z ##[error]Second';
  const c = cleanLog(log);
  assert.deepEqual(c.lines.map((l) => l.trim()), ['boom', 'Second']);
  assert.deepEqual([...c.marked], [1, 1]);
});

test('an unknown log shows its first error lines', () => {
  const r = explain('Building\nerror: the frob is not grobbed\nmore\n##[error]Process completed with exit code 3.');
  assert.equal(r.kind, 'unknown');
  assert.deepEqual(r.errors.map((e) => [e.n, e.text]), [[2, 'error: the frob is not grobbed']]);
  assert.equal(explain('##[error]Process completed with exit code 3.').last.length, 1);
  assert.equal(explain(' \n ').kind, 'empty');
  assert.equal(explain('all good').kind, 'clean');
  assert.equal(explain('toString __proto__ constructor').kind, 'clean');
});

test('secrets are hidden, and normal text stays', () => {
  const mix = 'aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zA';
  for (const s of ['npm_' + mix, 'pypi-AgEIcHlwaS5vcmc' + mix, 'ghp_' + mix, 'github_pat_' + mix, 'cio' + mix, 'glpat-' + mix, 'https://bob:' + mix + '@example.com/x',
    '//registry.npmjs.org/:_authToken=' + mix, 'Authorization: Bearer ' + mix, 'password: ' + mix, 'MY_TOKEN=' + mix, mix + mix]) {
    const out = maskSecrets('before ' + s + ' after');
    assert.ok(!out.includes(mix), out);
    assert.ok(out.startsWith('before ') && out.includes('***'), out);
  }
  assert.equal(maskSecrets('password: hunter2'), 'password: ***');
  for (const s of ['npm error 404 Not Found - PUT https://registry.npmjs.org/@example%2fhello - Not found', 'commit 3f786850e387550fdab836ed7e6dc881de23001b',
    'Invalid API Token: malformed macaroon', 'Unable to get ACTIONS_ID_TOKEN_REQUEST_URL env variable', '/home/runner/work/hello/hello/.github/workflows/npm-publish.yml'])
    assert.equal(maskSecrets(s), s);
  const shown = explain(`_authToken=npm_${mix}\nnpm error code E401`).causes[0]!.shown;
  assert.ok(!shown.some((l) => l.text.includes(mix)));
});

test('the example logs are known', () => {
  assert.deepEqual(EXAMPLES.map((e) => ids(explain(e.text))), [['npm-too-old'], ['pypi-invalid-publisher'], ['gh-push-denied']]);
});

test('huge and strange logs are read quickly', () => {
  const time = (log: string): number => { const t = performance.now(); explain(log); return performance.now() - t; };
  const line = '2026-03-04T10:15:12.1204511Z \u001b[32mok\u001b[0m compiled src/deep/path/to/module.ts in 12 ms\n';
  const big = line.repeat(Math.ceil(5_000_000 / line.length));
  assert.deepEqual(ids(explain(big + 'npm error code EOTP')), ['npm-otp']);
  const took = {
    big: time(big), tokens: time('unable to resolve '.repeat(300_000)),
    hits: time('npm: 11.6.0\n' + 'npm error code eneedauth access token expired or revoked\n'.repeat(80_000)),
    hits2: time('npm: 11.6.0\n' + 'npm error code eneedauth\n'.repeat(180_000)),
    links: time(('npm error code e401 ' + '//a:'.repeat(900) + '\n').repeat(1300)), breaks: time('\n'.repeat(5_000_000)), oneLine: time('a'.repeat(5_000_000)),
  };
  for (const [k, ms] of Object.entries(took)) assert.ok(ms < 3000, `${k}: ${Math.round(ms)} ms`);
  if (process.env.SHOW_TIMES) console.log(took);
  const over = explain('npm error code EOTP\n' + 'x\n'.repeat(MAX_LOG / 2));
  assert.deepEqual([over.cut, ids(over)], [true, []]);
});
