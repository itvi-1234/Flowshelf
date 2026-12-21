// The settings of a job (environment, Run only if, variables) and the schedule of Start.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { cronIssue } from '../../src/builder/core/cron.ts';
import { plainIf } from '../../src/builder/core/job-extra.ts';
import { B, bad, build, flow, graph, job, lintAll, main, NODE, texts } from './more-helper.ts';

const run = ['runCommand', { command: 'make' }] as [string, Record<string, unknown>];

test('environment, if and variables are written at the job, in quotes where YAML needs them', () => {
  const r = build(['start'], ['checkout', { jobEnvironment: 'production: eu', jobIf: "github.ref == 'refs/heads/main'", jobEnv: { NODE_ENV: 'a: b #c', on: 'x\ny', TOKEN: '${{ secrets.DEPLOY }}' } }], run);
  assert.deepEqual(bad(r), []);
  const j = job(r, 'checkout');
  assert.equal(j.environment, 'production: eu');
  assert.equal(j.if, "github.ref == 'refs/heads/main'");
  assert.deepEqual(j.env, { NODE_ENV: 'a: b #c', on: 'x\ny', TOKEN: '${{ secrets.DEPLOY }}' });
  assert.equal(lintAll([r]), '');
});
test('without settings the file is the same as with empty ones', () => {
  assert.equal(main(build(['start'], ['checkout', { jobEnvironment: '', jobIf: ' ', jobEnv: {} }], run)), main(build(['start'], ['checkout'], run)));
});
test('the settings of a block that does not start its job are not used, and it says so', () => {
  const r = build(['start'], ['checkout'], ['runCommand', { command: 'make', jobEnvironment: 'x' }]);
  assert.doesNotMatch(main(r), /environment/);
  assert.ok(texts(r).some((t) => /^info: Its job settings are not used/.test(t)));
});
test('Use an action keeps its job settings', () => {
  const g = graph([['start'], ['useAction', { action: 'actions/cache', ref: 'v4', sha: '0'.repeat(40), jobEnvironment: 'prod', jobIf: "github.event_name == 'push'", jobEnv: { A: 'b' } }]]);
  for (const x of [g, B.migrate(structuredClone(g))]) { const j = Object.values(flow(B.compile(x)).jobs)[0]!; assert.deepEqual([j.environment, j.if, j.env], ['prod', "github.event_name == 'push'", { A: 'b' }]); }
});
test('wrong settings are errors, and a secret in a job for pull requests is a warning', () => {
  const say = (p: Record<string, unknown>, start = {}): string => bad(build(['start', start], ['checkout', p], run)).join('\n');
  assert.match(say({ jobEnv: { '1X': 'a' } }), /error: Variable 1X: a name can use/);
  assert.match(say({ jobEnv: { GITHUB_X: 'a' } }), /GitHub keeps this name/);
  assert.match(say({ jobEnv: { A: '${{ runner.os }}' } }), /error: Variable A/);
  assert.match(say({ jobEnv: { A: "${{ hashFiles('x') }}" } }), /only in a step/);
  assert.match(say({ jobEnvironment: '${{ secrets.X }}' }), /error: Environment/);
  assert.match(say({ jobIf: "x ${{ github.ref == 'a' }}" }), /always true/);
  assert.match(say({ jobIf: 'secrets.X' }), /error: Run only if/);
  const env = { TOKEN: '${{ secrets.X }}' };
  assert.match(say({ jobEnv: env }, { onPR: true }), /warn: Variable TOKEN: this job also runs on pull requests/);
  assert.equal(say({ jobEnv: env }), '');
  assert.equal(say({ jobEnv: env, jobIf: "github.event_name != 'pull_request'" }, { onPR: true }), '');
  assert.match(say({ jobEnv: env, jobIf: "github.event_name != 'pull_request' || true" }, { onPR: true }), /also runs on pull requests/);
});
test('the ${{ }} around a condition may be there', () => {
  assert.equal(plainIf("${{ github.ref == 'a' }}"), "github.ref == 'a'");
  assert.equal(job(build(['start'], ['checkout', { jobIf: "${{ github.event_name == 'push' }}" }], run), 'checkout').if, "github.event_name == 'push'");
});
test('the condition of a block and the one of the user must both be true', () => {
  const r = build(['start'], ['buildImage', { jobIf: "vars.A == '1' || vars.B == '1'" }]);
  assert.equal(job(r, 'buildImage').if, "(vars.A == '1' || vars.B == '1') && (github.event_name != 'pull_request')");
});

test('a schedule is written in the file, and never together with a publish block', () => {
  const r = build(['start', { onSchedule: true, cron: '5 4 * * 1-5' }], ...NODE, ['runTests']);
  assert.deepEqual(flow(r).on.schedule, [{ cron: '5 4 * * 1-5' }]);
  assert.equal(lintAll([r]), '');
  assert.ok(bad(build(['start', { onSchedule: true }], ...NODE, ['runTests'], ['npmPublish'])).some((t) => /^error: Do not mix a schedule with Publish to npm/.test(t)));
  assert.doesNotMatch(main(build(['start', { cron: 'x' }], ...NODE, ['runTests'])), /schedule/);
  assert.ok(!bad(build(['start', { onPush: false, onManual: false, onSchedule: true }], ...NODE, ['runTests'])).length);
});
test('cron times', () => {
  for (const x of ['17 3 * * 1', '*/5 * * * *', '0 0 1 JAN MON', '0,30 8-18/2 * * 1-5', '0 */6 * * *']) assert.equal(cronIssue(x).text, '', x);
  for (const x of ['', '* * * *', '60 * * * *', '0 24 * * *', '0 0 0 * *', '0 0 * 13 *', '0 0 * * 7', '@daily', '5-1 * * * *', '*/0 * * * *', "0 0 * * '"]) { const i = cronIssue(x); assert.ok(i.text && !i.soft, x); }
  for (const x of ['* * * * *', '*/3 * * * *', '1,59 * * * *']) assert.ok(cronIssue(x).soft, x);
});
