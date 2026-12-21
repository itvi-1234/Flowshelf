// Play with the new blocks: conditions of jobs, a failure, a set time, and the words of each block.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { lineText, playFrames } from '../../src/builder/play/plan.ts';
import { eventIds, readWorkflow } from '../../src/builder/play/events.ts';
import type { EventId } from '../../src/builder/play/events.ts';
import { makeChecklist } from '../../src/builder/share/checklist.ts';
import { B, graph, NODE } from '../core/more-helper.ts';
import type { Item } from '../core/more-helper.ts';

function play(event: EventId, l: Item[], failTests = false): { status: Record<string, string>; log: string } {
  const g = graph(l), f = playFrames(g, B.compile(g), { b: B, event, failTests });
  assert.ok(f.length, JSON.stringify(B.compile(g).problems));
  return { status: f.at(-1)!.status, log: f.flatMap((x) => x.lines).map(lineText).join('\n') };
}
const ALL: Item = ['start', { onPR: true, onTag: true, onSchedule: true }];

test('an image is built on a push and not on a pull request', () => {
  const l: Item[] = [ALL, ...NODE, ['runTests'], ['buildImage'], ['scanImage']];
  const push = play('push', l), pr = play('pr', l);
  assert.equal(push.status.scanImage, 'ok');
  assert.match(push.log, /build the image and push it to ghcr\.io/);
  assert.deepEqual([pr.status.runTests, pr.status.buildImage, pr.status.scanImage], ['ok', 'skip', 'skip']);
  assert.match(pr.log, /The job Build image is skipped, because it does not run on pull requests\./);
});
test('a release for a pushed tag, and one for the default branch', () => {
  const tag: Item[] = [ALL, ['githubRelease']], main: Item[] = [ALL, ['githubRelease', { tagFrom: 'version in package.json' }]];
  assert.equal(play('tag', tag).status.githubRelease, 'ok');
  assert.match(play('push', tag).log, /it runs only on a pushed tag/);
  assert.equal(play('push', main).status.githubRelease, 'ok');
  assert.match(play('tag', main).log, /it runs only on your default branch, main/);
  assert.equal(play('schedule', main).status.githubRelease, 'ok');
});
test('the message is sent only when a block above it failed, also far above it', () => {
  const l: Item[] = [ALL, ...NODE, ['runTests'], ['codeScan'], ['notify']];
  assert.match(play('push', l).log, /Tell about a failure is skipped, because nothing above it failed/);
  const bad = play('push', l, true);
  assert.deepEqual([bad.status.runTests, bad.status.codeScan, bad.status.notify], ['fail', 'skip', 'ok']);
  assert.match(bad.log, /open an issue/);
  assert.equal(play('pr', l, true).status.notify, 'skip');
  // Its condition leaves pull requests out: both runs name that reason.
  for (const f of [true, false]) assert.match(play('pr', l, f).log, /The job Tell about a failure is skipped, because it does not run on pull requests\./);
});
test('the set time can be picked only when it is in the file', () => {
  const ids = (l: Item[]): EventId[] => eventIds(readWorkflow(B.compile(graph(l))));
  assert.ok(ids([ALL, ['codeScan']]).includes('schedule'));
  assert.ok(!ids([['start'], ['codeScan']]).includes('schedule'));
  assert.match(play('schedule', [ALL, ['codeScan']]).log, /GitHub starts it on your default branch/);
});
test('a matrix says how often the job runs, and an if: that cannot be read is not guessed', () => {
  assert.match(play('push', [ALL, ['matrix', { onMac: true }], ...NODE, ['runTests']]).log, /run this whole job 4 times at the same time, once for each of node 22, 24 on Linux, macOS/);
  assert.match(play('push', [ALL, ['checkout', { jobIf: "vars.X == '1'" }], ['runCommand', { command: 'x' }]]).log, /Cannot tell if the job Build runs/);
});
test('the setup list has the steps that the new blocks need', () => {
  const ids = (...l: Item[]): string[] => { const g = graph(l); return makeChecklist(g, B.compile(g), null, B.PUBLISH).items.map((i) => i.id); };
  const site = ids(ALL, ...NODE, ['saveFiles'], ['deployPages', { jobEnvironment: 'site' }]);
  assert.ok(site.includes('pages-source') && site.includes('environments:site'));
  assert.ok(ids(ALL, ['releasePr']).includes('release-pr'));
  const hub = ids(ALL, ['buildImage', { registry: 'docker.io', imageName: 'a/b' }]);
  assert.ok(hub.includes('docker-hub') && hub.includes('secrets:DOCKERHUB_TOKEN') && hub.includes('vars:DOCKERHUB_USERNAME'));
  assert.ok(ids(ALL, ['codeScan'], ['notify', { tell: 'Slack' }]).includes('secrets:SLACK_WEBHOOK_URL'));
  assert.ok(ids(ALL, ['cloudLogin', { role: 'r', region: 'x' }], ['runCommand', { command: 'x' }]).includes('cloud:AWS'));
});
