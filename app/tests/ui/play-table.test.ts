// Which event starts a workflow, and which npm jobs then run: a table made by hand from
// docs.github.com ("Workflow syntax", "Events that trigger workflows", "Evaluate expressions").
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { makeBuilder } from '../core/guide-files.ts';
import { eventOf, jobRuns, readWorkflow, startsOn } from '../../src/builder/play/events.ts';
import type { EventId, Workflow } from '../../src/builder/play/events.ts';

const wf = (more: Partial<Workflow>): Workflow => ({ branches: null, tags: null, paths: [], pr: false, hand: false, dry: false, jobs: [], on: { from: 0, to: 1 }, ...more });
const start = (w: Workflow, target: string, id: EventId = 'push'): ReturnType<typeof startsOn> => startsOn({ ...eventOf(id, w, 'main'), target }, w);

test('pushes: branches, tags and paths', () => {
  type Row = [branches: string[] | null, tags: string[] | null, paths: string[], kind: 'push' | 'tag', target: string, want: boolean | null];
  const rows: Row[] = [
    [['main'], null, [], 'push', 'main', true],
    [['main'], null, [], 'push', 'maintenance', false],
    [['main'], null, [], 'push', 'Main', false],
    [['main'], null, [], 'push', 'dev', false],
    [['main', 'dev'], null, [], 'push', 'dev', true],
    [['*'], null, [], 'push', 'dev', true],
    [['*'], null, [], 'push', 'feature/a', false],
    [['**'], null, [], 'push', 'feature/a', true],
    [['feature/*'], null, [], 'push', 'feature/a', true],
    [['feature/*'], null, [], 'push', 'feature/a/b', false],
    [['feature/**'], null, [], 'push', 'feature/a/b', true],
    [['releases/**-alpha'], null, [], 'push', 'releases/beta/3-alpha', true],
    [['releases/**', '!releases/**-alpha'], null, [], 'push', 'releases/10', true],
    [['releases/**', '!releases/**-alpha'], null, [], 'push', 'releases/10-alpha', false],
    [['releases/**', '!releases/**-alpha', 'releases/1-alpha'], null, [], 'push', 'releases/1-alpha', true],
    [['!releases/**-alpha', 'releases/**'], null, [], 'push', 'releases/10-alpha', true],
    [['!dev'], null, [], 'push', 'main', null],
    [['v[12].[0-9]+.[0-9]+'], null, [], 'push', 'v1.10.1', true],
    [['v[12].[0-9]+.[0-9]+'], null, [], 'push', 'v3.0.0', false],
    [['octocat?'], null, [], 'push', 'octoca', true],
    // Only one of the two kinds is named: the other kind does not start it.
    [['main'], null, [], 'tag', 'v1.0.0', false],
    [null, ['v*'], [], 'push', 'main', false],
    [null, ['v*'], [], 'tag', 'v1.0.0', true],
    [null, ['v*'], [], 'tag', '1.0.0', false],
    [null, ['v*'], [], 'tag', 'v1/x', false],
    [null, ['v1.*', '!v1.0.0'], [], 'tag', 'v1.0.0', false],
    [['main'], ['v*'], [], 'push', 'main', true],
    [['main'], ['v*'], [], 'tag', 'v2', true],
    [['main'], null, ['src/**'], 'push', 'main', true],
    [['main'], null, ['src/**'], 'push', 'dev', false],
    [['main'], null, ['!docs/**'], 'push', 'main', null],
    // Paths are not looked at for tags.
    [['main'], ['v*'], ['src/**'], 'tag', 'v1', true],
    [['main'], ['v*'], ['!docs/**'], 'tag', 'v1', true],
  ];
  for (const [branches, tags, paths, kind, target, want] of rows) {
    assert.equal(start(wf({ branches, tags, paths }), target, kind).starts, want, JSON.stringify([branches, tags, paths, kind, target]));
  }
});

test('pull requests and runs by hand need their own trigger', () => {
  const rows: [Partial<Workflow>, EventId, boolean][] = [
    [{ pr: true }, 'pr', true], [{ branches: ['**'] }, 'pr', false], [{ pr: true }, 'push', false], [{ pr: true }, 'tag', false],
    [{ hand: true }, 'hand', true], [{ branches: ['main'] }, 'hand', false], [{ hand: true, dry: true }, 'handDry', true], [{ hand: true }, 'push', false],
  ];
  for (const [w, id, want] of rows) assert.equal(startsOn(eventOf(id, wf(w), 'main'), wf(w)).starts, want, JSON.stringify([w, id]));
  assert.match(start(wf({ pr: true }), '', 'pr').why, /opened, opened again or gets new commits.*merge conflict/);
});

test('the paths line names the files that start it, and apart from them the ones left out', () => {
  const why = (paths: string[]): string => start(wf({ branches: ['main'], paths }), 'main').why;
  assert.match(why(['src/**', 'a.json']), /one of these files: src\/\*\*, a\.json\. If you did not, nothing runs/);
  assert.match(why(['src/**', '!src/docs/**']), /files: src\/\*\* \(but not src\/docs\/\*\*\)\./);
  assert.match(why(['!docs/**', 'src/**']), /files: src\/\*\*\. /);
  assert.match(why(['src/**', '!src/docs/**', 'src/docs/a']), /files: src\/\*\*, src\/docs\/a \(but not src\/docs\/\*\*; a later line in the list wins/);
});

test('the jobs of Publish to npm for each event', () => {
  const B = makeBuilder(), w = readWorkflow(B.compile(B.fromTemplate('npm')))!, cond = (id: string) => w.jobs.find((j) => (j.name === id))!;
  const build = cond('Build and check'), publish = cond('Publish');
  // The branch the event is on, then: does build run, does publish run.
  const rows: [EventId, string, boolean, boolean][] = [
    ['push', 'main', true, true], ['branch', 'main', false, true], ['tag', 'main', false, true], ['hand', 'main', true, true],
    ['handDry', 'main', true, false], ['push', 'trunk', true, true], ['pr', 'main', false, true],
  ];
  for (const [id, main, a, b] of rows) {
    const e = eventOf(id, w, main);
    assert.deepEqual([jobRuns(build, e, main).runs, jobRuns(publish, e, main).runs], [a, b], id + ' ' + main);
  }
  // Publish says yes on its own there, but build is skipped, and GitHub then skips the job that needs it.
  assert.deepEqual(publish.needs, [build.id]);
});
