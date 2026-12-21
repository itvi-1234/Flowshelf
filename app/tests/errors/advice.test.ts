// The advice of the error page against the docs of each registry and tool.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { explain } from '../../src/errors/explain.ts';
import { RULES } from '../../src/errors/rules.ts';

const says = (id: string): string => { const r = RULES.find((x) => x.id === id)!; return [r.cause, ...r.steps].join('\n'); };
const ids = (log: string): string[] => explain(log).causes.map((c) => c.rule.id);

test('what the docs ask for is in the steps', () => {
  const want: [string, RegExp, RegExp?][] = [
    // The newest npm does not run on every Node.js 22, npm 11 does.
    ['npm-too-old', /22\.14[^\n]*npm@11`/, /npm@latest/],
    ['npm-need-auth', /runner of GitHub[^]*file name of the caller[^]*2 days[^]*--loglevel silly/, /does not say/],
    ['pypi-invalid-publisher', /none is set there, any is fine/, /empty in both/],
    ['pypi-name-mismatch', /delete that empty project, add a new pending publisher/],
    ['maven-401', /expired/],
    ['maven-gpg-passphrase', /maven-gpg-plugin 3\.2 or newer/],
    ['crates-rate', /no time, wait a day/],
    ['crates-trusted-publisher', /If an environment is set there/],
    ['gh-cache-lock', /package-manager-cache: false/],
    ['gh-action-file', /`\$\/`/],
    ['gh-environment', /merge to the branch[^]*Only if[^]*Add deployment branch or tag rule[^]*Be careful/],
    ['npm-2fa-token', /February 28, 2027/, /January/],
    ['npm-need-auth', /`issue_comment`/],
    ['crates-dirty', /`\.gitignore` does not help there/, /Commit them, or add/],
    ['gh-tag-protected', /cannot make a tag[^]*bypass list/, /open a pull request/],
    ['go-not-public', /GOPRIVATE/, /persist-credentials/],
    ['go-no-login', /GOPRIVATE/, /persist-credentials/],
  ];
  for (const [id, yes, no] of want) { assert.match(says(id), yes, id); if (no) assert.doesNotMatch(says(id), no, id); }
});

test('a pending publisher that is refused for another reason is not explained as "already there"', () => {
  assert.deepEqual(ids('* `invalid-pending-publisher`: valid token, but project already exists'), ['pypi-pending-publisher']);
  assert.deepEqual(ids('* `invalid-pending-publisher`: valid token, but the organization is not active'), []);
});

test('the crates.io limit of versions in a day has no time in its message', () => {
  assert.deepEqual(ids('error: failed to publish\nthe remote server responded with an error (status 429 Too Many Requests): You have published too many versions of this crate in the last 24 hours'), ['crates-rate']);
});

test('all problems of one Maven Central check are found', () => {
  const r = explain(["Deployment 1b2c failed validation:", "  - Namespace 'com.example' is not allowed", '  - Missing signature for file: a.jar', '  - Developers information is missing'].join('\n'));
  assert.deepEqual(r.causes.map((c) => [c.rule.id, c.rule.list]), [['maven-namespace', 'central'], ['maven-signature-missing', 'central'], ['maven-pom', 'central']]);
});

test('a hit in a log without a failed step is told as unsure', () => {
  const log = '##[group]Run npm test\n##[endgroup]\nconsole.log Resource not accessible by integration\n';
  assert.equal(explain(log + '+ @example/hello@1.4.0').noFailure, true);
  assert.equal(explain(log + '##[error]Process completed with exit code 1.').noFailure, false);
  assert.equal(explain('gpg: signing failed: Bad passphrase').noFailure, false);
});

test('an unknown log shows the lines before the step stopped', () => {
  const r = explain('##[group]Run x\nshell: bash\n##[endgroup]\nmaking it\n\nthe frob is too small\n##[error]Process completed with exit code 2.\nafter');
  assert.deepEqual([r.kind, r.errors.length, r.last.map((l) => [l.text, l.hit])], ['unknown', 0, [['making it', false], ['the frob is too small', false], ['Process completed with exit code 2.', true]]]);
});
