// Reading a pasted repo name or link.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { onRepoName, parseRepo, readRepoName, saveRepoName } from '../../src/lib/repo.ts';

const show = (t: string): string => { const r = parseRepo(t); return r ? r.owner + '/' + r.repo : ''; };

test('names and links of a repo', () => {
  for (const t of ['ann/tool', ' ann/tool ', 'ann/tool/', 'https://github.com/ann/tool', 'http://www.github.com/ann/tool/', 'github.com/ann/tool.git', 'https://github.com/ann/tool/tree/main/src?tab=x#readme',
    'git@github.com:ann/tool.git', 'ssh://git@github.com/ann/tool.git', 'git+https://github.com/ann/tool.git', 'https://GitHub.com/ann/tool']) assert.equal(show(t), 'ann/tool', t);
  assert.equal(show('ann/next.js'), 'ann/next.js');
});
test('anything else is null', () => {
  for (const t of ['', 'ann', 'ann/', 'a/b/c', 'https://gitlab.com/ann/tool', 'https://github.com/ann', 'https://github.com/orgs/ann', 'https://github.com/settings/tokens', 'https://evil.com/github.com/a/b', 'https://github.com.evil.com/a/b',
    'ann/..', '../x', '-ann/tool', 'ann/to ol', 'ann/t<b>', 'ann/${{x}}', 'x'.repeat(3000) + '/a']) assert.equal(parseRepo(t), null, t);
});
test('the saved name works without a browser, and tells who listens', () => {
  const heard: string[] = [];
  const stop = onRepoName((n) => heard.push(n));
  saveRepoName('https://github.com/ann/tool');
  assert.equal(readRepoName(), 'ann/tool');
  saveRepoName('ann/tool');
  saveRepoName('not a repo');
  assert.equal(readRepoName(), '');
  stop();
  saveRepoName('ann/other');
  assert.deepEqual(heard, ['ann/tool', '']);
  saveRepoName('');
});
