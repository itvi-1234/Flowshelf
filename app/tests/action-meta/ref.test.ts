// parseActionRef and the URL helpers: every form a user can type or paste.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { parseActionRef, refError, isSha, rawUrls, shaUrl, SHA_ACCEPT } from '../../src/builder/core/action-meta.ts';
import type { ActionRef } from '../../src/builder/core/action-meta.ts';

const SHA = '0123456789abcdef0123456789abcdef01234567';

function ok(text: string, want: Partial<ActionRef>): void {
  const r = parseActionRef(text);
  assert.equal(r.error, '', 'no error for ' + JSON.stringify(text));
  for (const [k, v] of Object.entries(want)) assert.equal(r[k as keyof ActionRef], v, k + ' of ' + JSON.stringify(text));
}
function bad(text: string, msg: RegExp, want: Partial<ActionRef> = {}): void {
  const r = parseActionRef(text);
  assert.match(r.error, msg, 'error for ' + JSON.stringify(text));
  for (const [k, v] of Object.entries(want)) assert.equal(r[k as keyof ActionRef], v, k + ' of ' + JSON.stringify(text));
}

test('owner/repo@version', () => {
  ok('actions/cache@v4', { action: 'actions/cache', owner: 'actions', repo: 'cache', sub: '', ref: 'v4' });
  ok('actions/cache/restore@v4.2.0', { action: 'actions/cache/restore', sub: 'restore', ref: 'v4.2.0' });
  ok('a/b/c/d@release/v1', { action: 'a/b/c/d', sub: 'c/d', ref: 'release/v1' });
  ok('actions/cache@' + SHA, { ref: SHA });
  ok('Some_Org/my.repo@v1+build', { owner: 'Some_Org', repo: 'my.repo', ref: 'v1+build' });
  ok('  actions/cache@v4  ', { action: 'actions/cache', ref: 'v4' });
});

test('a pasted uses: line', () => {
  ok('uses: actions/cache@v4', { action: 'actions/cache', ref: 'v4' });
  ok('- uses: actions/cache@v4 # v4.1.0', { action: 'actions/cache', ref: 'v4' });
  ok('-uses:actions/cache@v4', { action: 'actions/cache', ref: 'v4' });
  ok("uses: 'actions/cache@v4'", { action: 'actions/cache', ref: 'v4' });
  ok('"actions/cache@v4"', { action: 'actions/cache', ref: 'v4' });
  ok('actions/cache@v4\t# note', { ref: 'v4' });
});

test('owner/repo/action.yml names the folder', () => {
  ok('actions/cache/action.yml@v4', { action: 'actions/cache', sub: '', ref: 'v4' });
  ok('actions/cache/restore/ACTION.YAML@v4', { action: 'actions/cache/restore', sub: 'restore' });
});

test('things that are not owner/repo@version', () => {
  bad('', /^Add an action/);
  bad('   ', /^Add an action/);
  bad('actions/cache', /^Add a version after @/, { action: 'actions/cache' });
  bad('actions/cache@', /^Add a version after @/);
  bad('cache@v4', /^Use owner\/repo@version/);
  bad('-bad/cache@v4', /^Use owner\/repo@version/);
  bad('a/b/../c@v4', /^Use owner\/repo@version/);
  bad('a//b@v4', /^Use owner\/repo@version/);
  bad('./local', /^Actions from a folder/);
  bad('../up/one', /^Actions from a folder/);
  bad('/abs', /^Actions from a folder/);
  bad('docker://alpine:3', /^Docker images/);
  bad('${{ matrix.action }}', /cannot use \$\{\{ \}\}/);
  bad('actions/${{ x }}@v4', /cannot use \$\{\{ \}\}/);
  bad('o/r/.github/workflows/ci.yml@main', /workflow file/);
  bad('https://gitlab.com/a/b@v1', /^Use owner\/repo@version/);
});

test('bad versions', () => {
  for (const ref of ['a..b', 'x.lock', 'x.lock/y', 'v4/', 'v4.', '-x', '+x', '.x', 'a b', 'a//b', 'a/.b', 'x'.repeat(201), 'v4~1', 'v4^']) {
    bad('actions/cache@' + ref, /^The version after @ is not/);
  }
  ok('actions/cache@' + 'x'.repeat(200), { ref: 'x'.repeat(200) });
});

test('github.com links copied from a browser', () => {
  bad('https://github.com/actions/cache', /^This link has no version/, { action: 'actions/cache', owner: 'actions', repo: 'cache' });
  bad('https://github.com/actions/cache/', /^This link has no version/);
  ok('https://github.com/actions/cache@v4', { action: 'actions/cache', ref: 'v4' });
  ok('http://www.github.com/actions/cache@v4', { action: 'actions/cache', ref: 'v4' });
  ok('github.com/actions/cache@v4', { action: 'actions/cache', ref: 'v4' });
  ok('HTTPS://GitHub.com/actions/cache@v4', { action: 'actions/cache', ref: 'v4' });
  ok('uses: https://github.com/actions/cache@v4', { action: 'actions/cache', ref: 'v4' });
  // tree: a folder at a tag or branch
  ok('https://github.com/actions/cache/tree/v4', { action: 'actions/cache', sub: '', ref: 'v4' });
  ok('https://github.com/actions/cache/tree/v4/', { action: 'actions/cache', ref: 'v4' });
  ok('https://github.com/actions/cache/tree/main/restore', { action: 'actions/cache/restore', sub: 'restore', ref: 'main' });
  ok('https://github.com/actions/cache/tree/main@v4', { action: 'actions/cache', ref: 'v4' });
  ok('https://github.com/actions/cache/tree/' + SHA + '/save', { action: 'actions/cache/save', ref: SHA });
  // blob: the action.yml file
  ok('https://github.com/actions/cache/blob/main/action.yml', { action: 'actions/cache', sub: '', ref: 'main' });
  ok('https://github.com/actions/cache/blob/v4/restore/action.yaml', { action: 'actions/cache/restore', ref: 'v4' });
  ok('https://github.com/actions/cache/blob/v4/action.yml#L10', { action: 'actions/cache', ref: 'v4' });
  ok('https://github.com/actions/cache/blob/v4/action.yml?plain=1', { action: 'actions/cache', ref: 'v4' });
  bad('https://github.com/actions/cache/blob/main/README.md', /points to a file that is not action\.yml/);
  bad('https://github.com/actions/cache/blob/main', /does not point to an action/);
  bad('https://github.com/o/r/blob/main/.github/workflows/ci.yml', /workflow file/);
  // the ref written in full
  ok('https://github.com/actions/cache/tree/refs/tags/v4', { action: 'actions/cache', ref: 'v4' });
  ok('https://github.com/actions/cache/tree/refs/heads/main/restore', { action: 'actions/cache/restore', ref: 'main', sub: 'restore' });
  ok('https://github.com/actions/cache/blob/refs/heads/main/action.yml', { action: 'actions/cache', ref: 'main' });
  bad('https://github.com/actions/cache/blob/refs/heads/main', /does not point to an action/);
  bad('https://github.com/actions/cache/tree/refs/heads', /does not point to an action/);
  bad('https://github.com/actions/cache/tree/refs/pull/12/merge', /does not point to an action/);
  // releases and commits
  bad('https://github.com/a/b/releases/tag/pkg@1.0.0', /^The version after @ is not/);
  ok('https://github.com/actions/cache/releases/tag/v4.2.0', { action: 'actions/cache', ref: 'v4.2.0' });
  ok('https://github.com/o/r/releases/tag/release/v1', { action: 'o/r', ref: 'release/v1' });
  ok('https://github.com/actions/cache/commit/' + SHA, { action: 'actions/cache', ref: SHA });
  bad('https://github.com/actions/cache/releases', /does not point to an action/);
  bad('https://github.com/actions/cache/releases/tag', /does not point to an action/);
  bad('https://github.com/actions/cache/releases/tag//v1', /does not point to an action/);
  bad('https://github.com/actions/cache/commit/' + SHA + '/x', /does not point to an action/);
  // the marketplace page does not name the repo
  bad('https://github.com/marketplace/actions/cache', /^Marketplace links do not name the repo/);
  bad('github.com/marketplace/actions/cache@v4', /^Marketplace links do not name the repo/);
  // anything else
  bad('https://github.com/', /does not point to an action/);
  bad('https://github.com/actions', /does not point to an action/);
  bad('https://github.com/actions/cache/pulls', /does not point to an action/);
  bad('https://github.com/actions/cache/issues/12', /does not point to an action/);
  bad('https://github.com/actions/cache/tree', /does not point to an action/);
  bad('https://github.com/actions/cache/restore@v4', /does not point to an action/);
  bad('https://github.com//cache@v4', /does not point to an action/);
  // the version in a link is checked like a typed one
  bad('https://github.com/actions/cache/tree/a..b', /^The version after @ is not/);
});

test('refError and isSha', () => {
  assert.equal(refError('v4'), '');
  assert.match(refError(''), /^Add a version/);
  assert.equal(isSha(SHA), true);
  assert.equal(isSha(SHA.toUpperCase()), false);
  assert.equal(isSha(SHA.slice(1)), false);
  assert.equal(isSha(null), false);
  assert.equal(isSha(42), false);
});

test('rawUrls and shaUrl', () => {
  const r = parseActionRef('actions/cache/restore@v4');
  assert.deepEqual(rawUrls(r, SHA), [
    'https://raw.githubusercontent.com/actions/cache/' + SHA + '/restore/action.yml',
    'https://raw.githubusercontent.com/actions/cache/' + SHA + '/restore/action.yaml'
  ]);
  assert.deepEqual(rawUrls(parseActionRef('actions/cache@v4'), 'v4'), [
    'https://raw.githubusercontent.com/actions/cache/v4/action.yml',
    'https://raw.githubusercontent.com/actions/cache/v4/action.yaml'
  ]);
  assert.equal(shaUrl(r), 'https://api.github.com/repos/actions/cache/commits/v4');
  assert.equal(shaUrl(parseActionRef('o/r@release/v1')), 'https://api.github.com/repos/o/r/commits/release/v1');
  assert.equal(shaUrl(parseActionRef('o/r@v1+b')), 'https://api.github.com/repos/o/r/commits/v1%2Bb');
  assert.throws(() => rawUrls(r, ''), /Load needs/);
  assert.throws(() => rawUrls(r, 'a b'), /Load needs/);
  assert.throws(() => rawUrls(null, SHA), /Load needs/);
  assert.throws(() => shaUrl({ owner: 'a', repo: 'b', ref: '' }), /Load needs/);
  assert.throws(() => shaUrl(undefined), /Load needs/);
  assert.equal(SHA_ACCEPT, 'application/vnd.github.sha');
});

test('odd input types never throw', () => {
  for (const x of [null, undefined, 5, {}, [], true]) assert.equal(typeof parseActionRef(x).error, 'string');
});
