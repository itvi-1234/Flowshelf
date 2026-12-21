import assert from 'node:assert/strict';
import { makeBuilder } from '../core/guide-files.ts';
import { test } from '../harness.ts';
import { MAX_URL, branchWhy, defaultBranch, inOrder, newFileLink } from '../../src/builder/share/github-link.ts';

const B = makeBuilder(), repo = { owner: 'octo', repo: 'my.lib' };

test('the link holds the path and the text', () => {
  const text = 'name: "A & B" # 50%\non: [push]\n+ é \u{1F680}', { href, filled } = newFileLink(repo, 'release/v1', { path: '.github/workflows/test.yml', text });
  const u = new URL(href);
  assert.equal(filled, true);
  assert.equal(u.origin + u.pathname, 'https://github.com/octo/my.lib/new/release/v1');
  assert.equal(u.searchParams.get('filename'), '.github/workflows/test.yml');
  assert.equal(u.searchParams.get('value'), text);
  assert.equal([...u.searchParams].length, 2);
});

test('no link is longer than the limit, and a long file goes without its text', () => {
  for (const key of Object.keys(B.TEMPLATES)) {
    for (const f of B.compile(B.fromTemplate(key)).files) {
      const l = newFileLink(repo, 'main', f);
      assert.ok(l.href.length <= MAX_URL);
      assert.equal(new URL(l.href).searchParams.has('value'), l.filled);
      assert.equal(l.filled, encodeURIComponent(f.text).length < MAX_URL - 100, f.path);
    }
  }
  const base = newFileLink(repo, 'main', { path: 'a', text: '' }).href.length;
  assert.equal(newFileLink(repo, 'main', { path: 'a', text: 'x'.repeat(MAX_URL - base) }).filled, true);
  assert.equal(newFileLink(repo, 'main', { path: 'a', text: 'x'.repeat(MAX_URL - base + 1) }).filled, false);
  assert.equal(newFileLink(repo, 'main', { path: 'a', text: '\n'.repeat(3000) }).filled, false);
  assert.equal(newFileLink(repo, 'main', { path: 'a', text: '\ud800' }).filled, false);
});

test('the workflow comes after the files it needs', () => {
  const files = inOrder(B.compile(B.fromTemplate('npm')).files);
  assert.equal(files.length, 4);
  assert.deepEqual(files.map((f) => !!f.main), [false, false, false, true]);
});

test('branch names', () => {
  for (const b of ['main', 'release/v1.x', 'feat#1', 'HEAD']) assert.equal(branchWhy(b), '');
  for (const b of ['', 'a b', 'a..b', '/a', 'a/', 'a?b', '../x', 'a\\b', 'x'.repeat(201)]) assert.notEqual(branchWhy(b), '', b);
});

test('the default branch, and plain words when GitHub does not tell it', async () => {
  const ask = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    defaultBranch(repo, async (u) => { assert.equal(u, 'https://api.github.com/repos/octo/my.lib'); return new Response(JSON.stringify(body), { status, headers }); }, () => 1_000_000);
  assert.deepEqual(await ask(200, { default_branch: 'trunk' }), { branch: 'trunk' });
  for (const body of [{}, null, [], { default_branch: 5 }, { default_branch: '../../login' }]) assert.ok('why' in await ask(200, body));
  assert.match(JSON.stringify(await ask(404, {})), /no public repo/);
  assert.match(JSON.stringify(await ask(403, {}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1300' })), /Try again in 5 minutes/);
  assert.doesNotMatch(JSON.stringify(await ask(429, {})), /Try again/);
  assert.match(JSON.stringify(await defaultBranch(repo, () => Promise.reject(new Error('off')))), /did not answer/);
});
