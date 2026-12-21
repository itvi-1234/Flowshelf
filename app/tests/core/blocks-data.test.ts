// The builder's data from the guide files: run with npm test, or
// `node tests/core/blocks-data.test.ts`.
// 1. It reads the real guide files without an error, with the shape the blocks use.
// 2. A guide file that changes shape stops it with an error that names the file and the thing.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadBlocksData } from '../../src/builder/core/blocks-data.ts';
import { isPublish, REGISTRIES } from '../../src/builder/core/registries.ts';
import { readGuideFiles } from '../../scripts/guide-files.ts';
import { test } from '../harness.ts';
import { ROOT } from './guide-files.ts';

const files = readGuideFiles(ROOT);
const data = loadBlocksData(files);

test('every action the small blocks use is pinned to a commit', () => {
  for (const a of ['actions/checkout', 'actions/setup-node', 'actions/setup-python', 'actions/setup-java', 'actions/setup-go']) {
    assert.match(data.actions[a] ?? '', new RegExp('^' + a + '@[0-9a-f]{40} # \\S+$'));
  }
});
const R = data.registries;
test('every registry: the jobs, the inputs, the header and the extra files', () => {
  assert.deepEqual(Object.keys(R), REGISTRIES.map((r) => r.type));
  for (const spec of REGISTRIES) {
    const r = R[spec.type], cards = [`.github/workflows/${r.id}-setup-card.yml`, `.github/workflows/${r.id}-setup-card-comment.yml`];
    assert.ok(isPublish(spec.type));
    assert.deepEqual(r.jobs.map((j) => j.id), spec.jobs.map((j) => r.id + '-' + j.id));
    assert.ok(r.dispatchInputs.startsWith('dry_run:') && /^packages:/m.test(r.dispatchInputs), r.id);
    assert.ok(r.header.every((l) => l.startsWith('#')) && !r.header.some((l) => /Put this file at|workflow file name/.test(l)), r.id);
    assert.deepEqual(r.files.filter((f) => !f.into).map((f) => f.path), ['.github/scripts/' + r.script, ...cards]);
    assert.equal(r.source, `guides/${r.id}/${r.workflow}`);
  }
  assert.ok(!isPublish('runTests') && !isPublish('toString') && !isPublish(undefined));
});
test('every registry: what the guides say about names, secrets, environments and paths', () => {
  const of = <T>(f: (r: typeof R.npmPublish) => T): T[] => Object.values(R).map(f);
  assert.deepEqual(of((r) => r.environment), ['npm', 'pypi', 'maven-central', 'crates-io', '']);
  assert.deepEqual(of((r) => r.secrets), [['NPM_STAGE_TOKEN'], [], ['MAVEN_CENTRAL_USERNAME', 'MAVEN_CENTRAL_PASSWORD', 'MAVEN_GPG_KEY', 'MAVEN_GPG_PASSPHRASE'], ['CRATES_IO_TOKEN'], []]);
  assert.deepEqual(of((r) => r.trusted), [true, true, false, true, false]);
  assert.deepEqual(of((r) => r.pushPaths), [['**/package.json'], ['**/pyproject.toml'], ['**/pom.xml'], ['**/Cargo.toml'], ['**/VERSION']]);
  assert.deepEqual(of((r) => r.lastGoodRun), [false, false, true, false, false]);
  assert.deepEqual(R.mavenPublish.files.filter((f) => f.into).map((f) => [f.path, f.into, f.lang]), [['maven-release-profile.xml', 'pom.xml', 'xml']]);
});
test('the setup heading of each guide page is there', () => {
  for (const r of Object.values(R)) {
    const page = join(ROOT, 'app/src/pages/guides', r.id.charAt(0).toUpperCase() + r.id.slice(1) + 'Guide.tsx');
    assert.ok(existsSync(page) && readFileSync(page, 'utf8').includes(`<Step id="${r.setup}"`), r.id);
  }
});
test('Windows line ends read the same', () => {
  const crlf: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) crlf[k] = v.replace(/\n/g, '\r\n');
  assert.deepEqual(loadBlocksData(crlf), data);
});

// Each change must stop loadBlocksData with an error naming the file.
function breaks(name: string, path: string, change: (t: string) => string, want: RegExp): void {
  test('stops when ' + name, () => {
    const copy: Record<string, string> = { ...files, [path]: change(files[path]!) };
    assert.throws(() => loadBlocksData(copy), want);
  });
}
const pub = 'guides/npm/npm-publish.yml', NPM_COMMENT = 'guides/npm/npm-setup-card-comment.yml';
breaks('a guide pins one action to two versions', 'guides/pypi/pypi-publish.yml',
  (t) => t + '\n      - uses: actions/checkout@' + '0'.repeat(40) + ' # v0\n', /actions\/checkout is pinned to two different versions/);
breaks('a top-level key is added', pub, (t) => t + '\nenv:\n  A: b\n', /top-level keys are/);
breaks('on: gets another trigger', pub, (t) => t.replace(/^on:\n/m, 'on:\n  pull_request:\n'), /on: has/);
breaks('top-level permissions change', pub, (t) => t.replace(/^permissions:\n  contents: read$/m, 'permissions:\n  contents: write'), /top-level permissions changed/);
breaks('concurrency cancels runs', pub, (t) => t.replace('cancel-in-progress: false', 'cancel-in-progress: true'), /concurrency changed/);
breaks('on.push paths is not one line', pub, (t) => t.replace(/^(    paths:) \[.*\]$/m, '$1\n      - x'), /one-line list/);
breaks('the job names change', pub, (t) => t.replace(/^  publish:$/m, '  release:'), /expected the jobs build and publish/);
breaks('the publish job has no environment', pub, (t) => t.replace(/^    environment:.*$/m, ''), /no environment/);
breaks('the file-name comment lines change', pub, (t) => t.replace('# Put this file at', '# Place this file at'), /Put this file at/);
breaks('the setup card names the workflow twice', NPM_COMMENT, (t) => t + '\n# PUBLISH_WORKFLOW: npm-publish.yml\n', /expected one 'PUBLISH_WORKFLOW/);
// The same for the guide of every registry. The error starts with the name of the file.
for (const r of Object.values(data.registries)) {
  const dir = 'guides/' + r.id + '/', src = r.source, from = src.replace(/[.]/g, '\\.') + ': ', last = REGISTRIES.find((x) => x.type === r.type)!.jobs[1]!.id;
  const stops = (name: string, change: (t: string) => string, want: string): void => breaks(r.id + ': ' + name, src, (t) => {
    const next = change(t);
    assert.notEqual(next, t);
    return next;
  }, new RegExp(from + want));
  stops('a top-level key is added', (t) => t.replace(/^permissions:/m, 'defaults:\n  run:\n    shell: bash\npermissions:'), 'top-level keys are .*defaults');
  stops('on: gets another trigger', (t) => t.replace(/^on:\n/m, 'on:\n  release:\n'), 'on: has');
  stops('the last job has another name', (t) => t.replace(new RegExp('^  ' + last + ':$', 'm'), '  release:'), 'expected the jobs build and ' + last);
  stops('a third job is there', (t) => t + '\n  more:\n    name: More\n', 'expected the jobs');
  stops('concurrency gets another key', (t) => t.replace(/^  cancel-in-progress: false$/m, '$&\n  queue: max'), 'concurrency has .*queue');
  stops('another branch publishes', (t) => t.replace('branches: [main, master]', 'branches: [main, master, stable]'), 'on\\.push\\.branches changed');
  stops('a job is named in brackets', (t) => t.replace(/\bneeds\.build\./, "needs['build']."), 'the job ' + last + " has 'needs\\['");
  stops('a secret is named in brackets', (t) => t + "\n      # x\n        env:\n          A: ${{ secrets['A'] }}\n", 'the job ' + last + " has 'secrets\\['");
  stops('the paths go away', (t) => t.replace(/^    paths:.*\n/m, ''), 'on\\.push has');
  stops('the first job waits for another', (t) => t.replace(/^    name: Build/m, '    needs: x\n    name: Build'), 'the job build must have a name: and no needs:');
  stops('the first comment names another file', (t) => t.replace('workflows/' + r.workflow, 'workflows/other.yml'), "the 'Put this file at");
  stops('its file name is in the jobs too', (t) => t + '\n      # ' + r.workflow + '\n', 'its own file name is in more places');
  if (r.environment) stops('no job has an environment', (t) => t.replace(/^    environment:.*\n/m, ''), 'the ' + last + ' job has no environment');
  if (r.trusted) stops('the environment has another name in one place', (t) => t.replace(/^    environment:.*$/m, '    environment: other'), 'PUBLISH_ENVIRONMENT is');
  if (r.trusted) stops('the job cannot use trusted publishing', (t) => t.replace(/^      id-token: write\n/m, ''), "'id-token: write'");
  else stops('the job can use trusted publishing', (t) => t.replace(/^    permissions:\n/m, '    environment: x\n    permissions:\n      id-token: write\n'), "'id-token: write'");
  for (const f of [r.workflow, r.script, r.id + '-setup-card.yml', r.id + '-setup-card-comment.yml', ...r.files.filter((x) => x.into).map((x) => x.path)]) {
    test('stops when ' + dir + f + ' is missing', () => {
      const copy: Record<string, string> = { ...files };
      delete copy[dir + f];
      assert.throws(() => loadBlocksData(copy), new RegExp(dir + f + ': file not found'));
    });
  }
  breaks(r.id + ': the comment workflow names the workflow once more', dir + r.id + '-setup-card-comment.yml',
    (t) => t + '\n# PUBLISH_WORKFLOW: ' + r.workflow + '\n', new RegExp(dir + r.id + "-setup-card-comment.yml: expected (one|no) 'PUBLISH_WORKFLOW"));
  test('stops when ' + dir + ' has a file the builder does not know', () => {
    assert.throws(() => loadBlocksData({ ...files, [dir + 'new.yml']: 'name: x\n' }), new RegExp(dir + 'new.yml: the builder does not know this file'));
  });
}
const mvn = 'guides/maven/maven-publish.yml';
breaks('maven: a value of env: is used by no job', mvn, (t) => t.replace(/^env:\n/m, "env:\n  UNUSED: 'x'\n"), /maven-publish\.yml: no job uses UNUSED from env:/);
breaks('maven: a value of env: takes more lines', mvn, (t) => t.replace(/^env:\n/m, 'env:\n  LONG: |\n    a\n'), /maven-publish\.yml: env: has the line/);
breaks('maven: a job has an env: of its own', mvn, (t) => t.replace(/^    steps:$/m, '    env:\n      A: b\n    steps:'), /maven-publish\.yml: the job build has an env: of its own/);
breaks('maven: env: goes away', mvn, (t) => t.replace(/^env:\n(?:  .*\n)+/m, ''), /maven-publish\.yml: top-level keys are/);
breaks('maven: the comment workflow has another AUTO_PUBLISH', 'guides/maven/maven-setup-card-comment.yml',
  (t) => t.replace("AUTO_PUBLISH: 'false'", "AUTO_PUBLISH: 'true'"), /maven-setup-card-comment\.yml: AUTO_PUBLISH is 'true', but it is 'false' in maven-publish\.yml/);
breaks('maven: a secret is in env: of the workflow', mvn, (t) => t.replace(/^  JAVA_VERSION: .*$/m, '  JAVA_VERSION: ${{ secrets.JAVA }}'), /maven-publish\.yml: the build job has no environment/);
breaks('maven: the last good run is found in another way', mvn, (t) => t.replace('status=success', 'status=completed'), /maven-publish\.yml: 'actions: read' and 'status=success'/);
test('stops when no guide pins a needed action', () => {
  const copy: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) copy[k] = v.split('actions/setup-go@').join('actions/setup-gox@');
  assert.throws(() => loadBlocksData(copy), /no guide uses actions\/setup-go/);
});
