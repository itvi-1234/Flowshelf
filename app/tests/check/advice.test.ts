// The advice of the health check against GitHub's own docs, with files written for this test.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { check, lintText, of, press, SHA } from './helper.ts';
import type { RuleId } from '../../src/check/rules.ts';

const CO = 'actions/checkout@' + SHA;
const file = (on: string, jobs: string): string => 'on:\n' + on + 'permissions: {}\njobs:\n' + jobs;
const job = (steps: string, more = '', id = 'a'): string => '  ' + id + ':\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n' + more + '    steps:\n' + steps;
const count = (text: string, rule: RuleId): number => of(check(text), rule).length;
const get = (ref: string, more = ''): string => '      - uses: ' + CO + '\n        with:\n          ref: ' + ref + '\n' + more + '      - run: npm test\n';
const PRT = '  pull_request_target:\n', HEAD = '${{ github.event.pull_request.head.sha }}';
const iff = (text: string): string => '    if: ' + text + '\n';

test('pull request code: which refs bring in the code of a stranger', () => {
  const cases: [string, string, number][] = [
    [PRT, get(HEAD), 1],
    [PRT, get('refs/pull/${{ github.event.number }}/merge'), 1],
    [PRT, get('${{ github.event.pull_request.merge_commit_sha }}'), 1],
    [PRT, get('${{ github.head_ref }}', '          repository: ${{ github.event.pull_request.head.repo.full_name }}\n'), 1],
    // A branch name is looked up in your own repo.
    [PRT, get('${{ github.head_ref }}'), 0],
    [PRT, get('${{ github.event.pull_request.base.sha }}'), 0],
    [PRT, '      - run: git checkout -b fix-${{ github.event.number }}\n', 0],
    [PRT, '      - run: |\n          git fetch origin pull/${{ github.event.number }}/head\n          npm ci\n', 1],
    ['  issue_comment:\n', get('refs/pull/${{ github.event.issue.number }}/head'), 1],
    ['  issue_comment:\n', '      - run: gh pr checkout 1 && npm ci\n', 1],
    ['  issue_comment:\n', '      - uses: ' + CO + '\n      - run: npm test\n', 0],
    ['  workflow_run:\n    workflows: [ci]\n', get('${{ github.event.workflow_run.head_sha }}'), 1],
    ['  workflow_run:\n    workflows: [ci]\n', get('${{ github.event.workflow_run.head_branch }}'), 0],
    ['  pull_request:\n', get(HEAD), 0],
  ];
  for (const [on, steps, want] of cases) assert.equal(count(file(on, job(steps)), 'pull-request-code'), want, on + steps);
});

test('pull request code: an if: counts only when it really keeps a stranger out', () => {
  const cases: [string, string, number][] = [
    [PRT, 'github.event.pull_request.head.repo.full_name == github.repository', 0],
    [PRT, 'github.event.pull_request.head.repo.full_name != github.repository', 1],
    [PRT, 'github.event.pull_request.head.repo.fork', 1],
    [PRT, "${{ !github.event.pull_request.head.repo.fork }}", 0],
    [PRT, "github.event_name == 'push'", 0],
    [PRT, "github.event_name == 'push' || github.event_name == 'pull_request_target'", 1],
    [PRT, "github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository", 0],
    [PRT, "github.event.pull_request.user.login == 'dependabot[bot]'", 0],
    // The name of your own repo says nothing about who made the pull request.
    [PRT, "github.repository == 'me/tool'", 1],
    [PRT, "github.repository_owner == 'me' && github.event.action != 'closed'", 1],
    [PRT, "github.repository_id == 1234", 1],
    [PRT, "github.repository == 'me/tool' && github.event.pull_request.head.repo.full_name == github.repository", 0],
    [PRT, "github.event.pull_request.head.repo.full_name == 'me/tool'", 0],
    [PRT, "github.event.pull_request.head.repo.owner.login == 'me'", 0],
    [PRT, "|\n      github.event.pull_request.draft == false &&\n      github.event.pull_request.head.repo.fork == false", 0],
    [PRT, "contains(github.event.pull_request.labels.*.name, 'safe')", 1],
    ['  workflow_run:\n    workflows: [ci]\n', "github.event.workflow_run.event == 'push'", 0],
    ['  workflow_run:\n    workflows: [ci]\n', "github.event.workflow_run.conclusion == 'success'", 1],
    ['  issue_comment:\n', "github.event.comment.author_association == 'OWNER'", 0],
    ['  issue_comment:\n', "startsWith(github.event.comment.body, '/test')", 1],
  ];
  for (const [on, cond, want] of cases) {
    const steps = get(on.includes('workflow_run') ? '${{ github.event.workflow_run.head_sha }}' : 'refs/pull/1/head');
    assert.equal(count(file(on, job(steps, iff(cond))), 'pull-request-code'), want, cond);
  }
  // A job that waits for a job that never runs for a stranger.
  const gate = job('      - run: echo ok\n', iff('${{ !github.event.pull_request.head.repo.fork }}'), 'gate');
  assert.equal(count(file(PRT, gate + job(get(HEAD), '    needs: gate\n')), 'pull-request-code'), 0);
  assert.equal(count(file(PRT, gate + job(get(HEAD), '    needs: gate\n    if: always()\n')), 'pull-request-code'), 1);
  const asked = of(check(file('  issue_comment:\n', job(get('refs/pull/1/head'), iff("contains(fromJSON('[\"OWNER\"]'), github.event.comment.author_association)")))), 'pull-request-code')[0]!;
  assert.equal(asked.severity, 'medium');
  assert.match(asked.why, /new code can still come in/);
});

test('checkout does not stop a comment from bringing in code', () => {
  const at = (on: string, v: string): string => of(check(file(on, job(get('refs/pull/1/head').replace(CO, 'actions/checkout@' + v)))), 'pull-request-code')[0]!.severity;
  assert.equal(at(PRT, 'v7'), 'medium');
  assert.equal(at('  issue_comment:\n', 'v7'), 'high');
});

test('notes say what the page cannot see', () => {
  const has = (text: string, what: RegExp): boolean => check(text).notes.some((n) => what.test(n));
  assert.ok(has(file(PRT, job('      - uses: a/b@v1\n')), /blocks pull_request_target by default in public repos/));
  assert.ok(!has(file('  push:\n', job('      - run: echo\n')), /pull_request_target/));
  assert.ok(has(file('  push:\n', job('      - uses: a/b@v1\n')), /actions\.lock/));
  assert.ok(!has(file('  push:\n', job('      - uses: a/b@' + SHA + '\n')), /actions\.lock/));
});

test('a commit message in a script: after a merge it runs with secrets', () => {
  const why = (on: string, x: string): string => of(check(file(on, job('      - run: echo "${{ ' + x + ' }}"\n'))), 'untrusted-text')[0]!.why;
  assert.match(why('  push:\n', 'github.event.head_commit.message'), /After a merge/);
  assert.match(why('  pull_request:\n', 'github.event.pull_request.title'), /harm is smaller/);
  assert.doesNotMatch(why(PRT, 'github.event.pull_request.title'), /smaller|After a merge/);
});

test('publishing that goes on after a failed test', () => {
  const tests = job('      - run: npm test\n', '', 't'), pub = '      - run: npm publish\n';
  const two = (cond: string): string => file('  push:\n', tests + job(pub, '    needs: t\n' + (cond ? iff(cond) : '')));
  const cases: [string, number][] = [
    ['', 0], ['always()', 1], ['${{ !cancelled() }}', 1], ['failure()', 1], ['${{ !failure() && !cancelled() }}', 0],
    ["always() && needs.t.result == 'success'", 0], ["github.ref == 'refs/heads/main'", 0],
  ];
  for (const [cond, want] of cases) {
    const got = of(check(two(cond)), 'publish-order');
    assert.equal(got.length, want, cond);
    if (want) { assert.match(got[0]!.title, /also runs when the tests fail/); assert.equal(check(two(cond)).text.slice(got[0]!.from).startsWith('if:'), true); }
  }
  const one = (cond: string): string => file('  push:\n', job('      - id: t\n        run: npm test\n' + pub + '        if: ' + cond + '\n'));
  assert.equal(count(one('always()'), 'publish-order'), 1);
  assert.equal(count(one("always() && steps.t.outcome == 'success'"), 'publish-order'), 0);
  // A job in the middle that goes on anyway.
  const mid = (cond: string): string => file('  push:\n', tests + job('      - run: echo\n', '    needs: t\n    if: ' + cond + '\n', 'b') + job(pub, '    needs: b\n'));
  assert.equal(count(mid('always()'), 'publish-order'), 1);
  assert.equal(count(mid('github.ref_name'), 'publish-order'), 0);
});

test('two publish runs: tags need a group without the ref, so there is no button', () => {
  const run = (on: string) => of(check(file(on, job('      - run: npm publish\n'))), 'concurrency')[0]!;
  for (const on of ["  push:\n    tags: ['v*']\n", '  release:\n    types: [published]\n']) {
    assert.equal(run(on).fix, null);
    assert.match(run(on).how!, /same name for every tag, and queue: max/);
  }
  assert.match(run('  workflow_dispatch:\n').why, /two runs start close together/);
  const text = file('  push:\n    branches: [main]\n', job('      - run: npm publish\n')), f = of(check(text), 'concurrency')[0]!;
  assert.equal(lintText(press(text, f)), '');
});

test('filters that GitHub does not take', () => {
  const bad = (on: string): number => of(check(file(on, job('      - run: echo\n'))), 'broken').length;
  assert.equal(bad('  push:\n    branches: [main]\n    branches-ignore: [x]\n'), 1);
  assert.equal(bad("  pull_request:\n    paths: [a]\n    paths-ignore: [b]\n"), 1);
  assert.equal(bad("  push:\n    paths: ['!docs/**']\n"), 1);
  assert.equal(bad("  push:\n    paths: ['**', '!docs/**']\n    branches: [main]\n    tags-ignore: [x]\n"), 0);
  // Branches, and no tags.
  assert.equal(bad("  push:\n    branches: ['**']\n    tags: ['!**']\n"), 0);
  assert.equal(bad("  push:\n    branches: main\n    tags: ['!**']\n"), 0);
  assert.equal(bad("  push:\n    tags: ['!**']\n"), 1);
  assert.equal(bad("  push:\n    branches: ['!a']\n    tags: ['!**']\n"), 2);
  assert.equal(bad("  push:\n    branches: [main]\n    paths: ['!docs/**']\n"), 1);
});

test('a stored token: where trusted publishing does not work is said', () => {
  const how = (on: string, runs: string, steps: string): string => of(check(file(on, job(steps).replace('ubuntu-latest', runs))), 'long-lived-token')[0]!.how!;
  const npm = '      - run: npm publish\n        env:\n          NODE_AUTH_TOKEN: ${{ secrets.T }}\n', py = '      - run: twine upload dist/*\n        env:\n          TWINE_PASSWORD: ${{ secrets.T }}\n';
  assert.match(how('  push:\n', '[self-hosted, linux]', npm), /only from GitHub/);
  assert.doesNotMatch(how('  push:\n', 'ubuntu-latest', npm), /only from GitHub/);
  assert.match(how('  workflow_call:\n', 'ubuntu-latest', py), /another workflow calls/);
});

test('a long if: stays fast', () => {
  const t = Date.now();
  check(file(PRT, job(get(HEAD), iff('${{ ' + 'needs.a.x || !'.repeat(20000) + 'always() }}'))));
  assert.ok(Date.now() - t < 1500);
});
