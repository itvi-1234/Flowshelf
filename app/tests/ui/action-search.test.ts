// Finding actions by words, and the order of versions.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { ACTION_LIST } from '../../src/builder/actions/action-list.ts';
import { parseActionRef } from '../../src/builder/core/action-meta.ts';
import { namedAction, searchGitHub, searchUrl, searchWords, starText, stepIdFor, suggest } from '../../src/builder/actions/search.ts';
import { stableVersions } from '../../src/builder/actions/versions.ts';
import { LoadError } from '../../src/builder/actions/net.ts';

const names = (text: string, n = 8): string[] => suggest(text, n).map((k) => k.action);

test('the list: good names, no doubles, no versions', () => {
  assert.equal(new Set(ACTION_LIST.map((k) => k.action.toLowerCase())).size, ACTION_LIST.length);
  for (const k of ACTION_LIST) {
    assert.equal(parseActionRef(k.action + '@v1').error, '', k.action);
    assert.ok(k.about.endsWith('.') && k.about.length < 90, k.about);
    assert.doesNotMatch(k.action + k.words, /@|[0-9a-f]{40}/);
  }
});

test('common words find the expected action first', () => {
  const first: [string, string][] = [
    ['docker', 'docker/build-push-action'], ['cache', 'actions/cache'], ['setup python', 'actions/setup-python'], ['python', 'actions/setup-python'],
    ['upload', 'actions/upload-artifact'], ['slack', 'slackapi/slack-github-action'], ['pypi', 'pypa/gh-action-pypi-publish'], ['node', 'actions/setup-node'],
    ['docker login', 'docker/login-action'], ['aws', 'aws-actions/configure-aws-credentials'], ['terraform', 'hashicorp/setup-terraform'],
    ['coverage', 'codecov/codecov-action'], ['github release', 'softprops/action-gh-release'], ['Checkout', 'actions/checkout'], ['.net', 'actions/setup-dotnet'],
  ];
  for (const [words, action] of first) assert.equal(names(words)[0], action, words + ': ' + names(words).join(', '));
});

test('a whole word does not find longer words that only begin with it', () => {
  const java = names('java', 20);
  assert.equal(java[0], 'actions/setup-java');
  for (const no of ['actions/github-script', 'actions/setup-node', 'oven-sh/setup-bun', 'denoland/setup-deno', 'reviewdog/action-eslint']) assert.ok(!java.includes(no), no);
  assert.ok(!names('go', 20).some((x) => x.startsWith('google')));
  // Half a word still finds it, and so do other forms of a word.
  assert.ok(names('javas', 20).includes('actions/github-script'));
  assert.ok(names('goog', 20).includes('google-github-actions/auth'));
  assert.ok(names('test', 40).includes('ReactiveCircus/android-emulator-runner'));
  assert.ok(names('publish', 40).includes('pypa/gh-action-pypi-publish'));
});

test('signing in to a cloud comes before the tools that need it', () => {
  assert.equal(names('aws login')[0], 'aws-actions/configure-aws-credentials');
  assert.equal(names('aws credentials')[0], 'aws-actions/configure-aws-credentials');
  assert.equal(names('ecr login')[0], 'aws-actions/amazon-ecr-login');
  assert.equal(names('azure login')[0], 'Azure/login');
  assert.equal(names('gcp login')[0], 'google-github-actions/auth');
});

test('part words, paths and links', () => {
  assert.ok(names('dock').includes('docker/build-push-action'));
  assert.equal(names('actions/ca')[0], 'actions/cache');
  assert.equal(names('https://github.com/docker/login-action')[0], 'docker/login-action');
  assert.deepEqual(names('zzqqx'), []);
  assert.deepEqual(names('ftp'), []);
  assert.deepEqual(names('docker zzqqx'), []);
  assert.equal(names('', 4).length, 4);
  for (const odd of ['toString', '__proto__', '((((', 'a'.repeat(100000), '\u0000', '/', '@']) assert.ok(Array.isArray(suggest(odd, 5)));
});

test('a name without a version', () => {
  assert.equal(namedAction('o/r'), 'o/r');
  assert.equal(namedAction('https://github.com/actions/cache'), 'actions/cache');
  assert.equal(namedAction('o/r@v1'), '');
  assert.equal(namedAction('docker'), '');
});

test('versions: newest first, no test versions, no moving tags', () => {
  assert.deepEqual(stableVersions(['1', '2', '10', '2.9.0', '10.0.1', '10.0.0', '10.1.0-rc.1', '1.0.0a0', 'bundle-1', '2.10.0', '1.5']), ['10.0.1', '10.0.0', '2.10.0', '2.9.0', '1.5']);
  assert.deepEqual(stableVersions(['1']), ['1']);
  assert.deepEqual(stableVersions(['3', '3.24', '3.23', '1.0.2']), ['3.24', '3.23', '1.0.2']);
  assert.deepEqual(stableVersions(['', 'main']), []);
});

test('GitHub search: only words are sent', () => {
  assert.equal(searchWords('Docker "x" user:evil, topic:y'), 'docker x user evil topic y');
  assert.equal(new URL(searchUrl('ftp')).searchParams.get('q'), 'ftp action in:name,description,topics topic:github-actions archived:false');
});

test('GitHub search: real actions, most stars first', async () => {
  const items = [
    { full_name: 'o/small', stargazers_count: 5, description: 'Small\n one', archived: false },
    { full_name: 'o/big', stargazers_count: 5000, description: null, archived: false },
    { full_name: 'o/app', stargazers_count: 9000, description: 'Not an action', archived: false },
    { full_name: 'o/old', stargazers_count: 9000, archived: true },
    { full_name: '../../x', stargazers_count: 1 }, null, { full_name: 7 },
  ];
  const found = await searchGitHub('thing', { fetch: async (url) => {
    if (url.includes('api.github.com')) return new Response(JSON.stringify({ items }));
    return new Response(null, { status: url.includes('/o/app/') || (url.includes('/o/big/') && url.endsWith('.yml')) ? 404 : 200 });
  } });
  assert.deepEqual(found, [{ action: 'o/big', about: '', stars: 5000 }, { action: 'o/small', about: 'Small one', stars: 5 }]);
});

test('GitHub search: the limit in plain words', async () => {
  const limit = async (reset: string): Promise<string> => {
    try {
      await searchGitHub('thing', { now: () => 1000000, fetch: async () => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } }) });
    } catch (e) { assert.ok(e instanceof LoadError); return e.message; }
    return '';
  };
  assert.match(await limit('1030'), /10 searches a minute.*in 30 seconds/);
  assert.match(await limit('x'), /in a minute/);
});

test('small helpers', () => {
  assert.deepEqual([7, 999, 1000, 5450, 12345].map(starText), ['7', '999', '1k', '5.5k', '12k']);
  assert.equal(stepIdFor('actions/cache', []), 'cache');
  assert.equal(stepIdFor('actions/cache', ['Cache', 'cache-2']), 'cache-3');
  assert.equal(stepIdFor('docker/build-push-action', []), 'build-push');
  assert.equal(stepIdFor('changesets/action', []), 'action');
  assert.equal(stepIdFor('o/1.2', []), 'action');
});
