// The blocks of more-blocks.ts: every one alone and with others, and what is in the file.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { test } from '../harness.ts';
import { actionsIn, HUB, isMore, MORE_GROUPS, MORE_TYPES as TYPES, PACKAGE_JSON, TYPED_TAG, VERSION_FILE } from '../../src/builder/core/more-blocks.ts';
import type { MoreType } from '../../src/builder/core/types.ts';
import { MORE_PATHS } from '../../src/builder/ui/more-icons.ts';
import { B, bad, build, flow, graph, job, lintAll, main, NODE, SHA, texts } from './more-helper.ts';
import type { Item } from './more-helper.ts';

const MORE_TYPES = Object.keys(TYPES) as MoreType[];
const PR: Item = ['start', { onPR: true }], built: Item[] = [...NODE, ['runCommand', { command: 'npm run build' }], ['saveFiles']];
const AWS = { role: 'arn:aws:iam::123456789012:role/deploy', region: 'eu-west-1' };
// Every block in a workflow that needs nothing more.
const ALONE: Record<MoreType, Item[]> = {
  checkCode: [PR, ...NODE, ['checkCode']],
  matrix: [PR, ['matrix', { onWindows: true, onMac: true }], ...NODE, ['runTests']],
  services: [PR, ['services'], ['services', { service: 'Redis' }], ['services', { service: 'MySQL', envName: 'MYSQL_URL' }], ...NODE, ['runTests']],
  depReview: [PR, ['depReview']],
  codeScan: [PR, ['codeScan']],
  saveFiles: [PR, ...built],
  getFiles: [PR, ...built, ['checkout', {}, 'saveFiles'], ['getFiles'], ['runCommand', { command: 'ls' }], ['checkout', {}, 'saveFiles'], ['runCommand', { command: 'ls' }]],
  cache: [PR, ['checkout'], ['setupNode'], ['cache'], ['npmCi'], ['runTests']],
  githubRelease: [['start', { onTag: true }], ...NODE, ['runTests'], ['githubRelease']],
  releasePr: [PR, ['releasePr']],
  attest: [PR, ...built, ['attest', { sbom: true }]],
  buildImage: [PR, ['buildImage', { latest: true }]],
  scanImage: [PR, ['buildImage'], ['scanImage']],
  signImage: [PR, ['buildImage'], ['scanImage'], ['signImage']],
  deployPages: [PR, ...built, ['deployPages']],
  cloudLogin: [PR, ['cloudLogin', { ...AWS, jobEnvironment: 'production' }], ['runCommand', { command: 'aws s3 ls' }]],
  dependabot: [PR, ...NODE, ['runTests'], ['dependabot']],
  notify: [['start', { onSchedule: true }], ...NODE, ['runTests'], ['notify']],
};
const more: Item[][] = [
  [PR, ['checkout'], ['matrix', { matrixLang: 'python', versions: '3.12, 3.13' }], ['setupPython'], ['runTests', { language: 'python' }], ['pypiPublish']],
  [PR, ...NODE, ['checkCode'], ['checkCode', { check: 'types' }], ['runTests'], ['npmPublish'], ['notify', { tell: 'Slack' }]],
  [PR, ...built, ['githubRelease', { tagFrom: PACKAGE_JSON, attach: 'dist', draft: true }]],
  [PR, ['githubRelease', { tagFrom: VERSION_FILE }]], [PR, ['githubRelease', { tagFrom: TYPED_TAG, tag: "it's" }]],
  [PR, ['releasePr', { storedAs: 'MY_TOKEN', releaseType: 'node' }]],
  [PR, ['buildImage', { registry: HUB, imageName: 'me/app', dockerfile: 'docker/Dockerfile' }], ['scanImage'], ['signImage']],
  [PR, ['cloudLogin', { cloud: 'Google Cloud', provider: 'projects/1/x', account: 'a@b.c' }], ['runCommand', { command: 'gcloud info' }]],
  [PR, ['cloudLogin', { cloud: 'Azure', clientId: 'a', tenantId: 'b', subscription: 'c' }], ['runCommand', { command: 'az account show' }]],
  [PR, ['matrix', { matrixLang: 'none', onWindows: true }], ['checkout'], ['runCommand', { command: 'make' }], ['saveFiles'], ['getFiles', {}, 'saveFiles']],
  ...['go', 'actions', 'rust'].map((scanLang): Item[] => [PR, ['codeScan', { scanLang }]]),
  ...['python', 'go', 'java', 'rust'].flatMap((language) => ['lint', 'format', 'types'].map((check): Item[] => [PR, ['checkout'], ...(language === 'rust' ? [] : [['setup' + language[0]!.toUpperCase() + language.slice(1)] as Item]), ['checkCode', { language, check }]])),
];

test('every new block passes actionlint, alone and with others, and has no problem to fix', () => {
  assert.deepEqual(Object.keys(ALONE).sort(), [...MORE_TYPES].sort());
  const all = [...Object.values(ALONE), ...more].map((l) => build(...l));
  for (const r of all) assert.deepEqual(bad(r), []);
  assert.equal(lintAll(all), '');
  for (const r of all) for (const j of Object.values(flow(r).jobs)) if (j.steps) assert.ok(j.steps.length && j['timeout-minutes'], main(r));
});
test('every new block has a title, a short text and an icon of its own, and is in the list once', () => {
  const listed = B.PALETTE.flatMap((g) => g.items).filter(isMore);
  assert.deepEqual([...listed].sort(), [...MORE_TYPES].sort());
  assert.ok(MORE_GROUPS.every((g) => g.closed));
  for (const t of MORE_TYPES) { const b = B.BLOCKS[t]; assert.ok(b.title.length <= 30 && b.about.length > 30, t); assert.ok(Object.hasOwn(MORE_PATHS, b.icon), t + ' ' + b.icon); }
});
test('each job has only the permissions it needs, and no job keeps the token after the checkout', () => {
  const p = (l: Item[], node: string): Record<string, string> => job(build(...l), node).permissions, read = { contents: 'read' };
  assert.deepEqual(p(ALONE.checkCode, 'checkCode'), read);
  assert.deepEqual(p(ALONE.depReview, 'depReview'), read);
  assert.deepEqual(p(ALONE.codeScan, 'codeScan'), { ...read, actions: 'read', 'security-events': 'write' });
  assert.deepEqual(p(ALONE.githubRelease, 'githubRelease'), { contents: 'write' });
  assert.deepEqual(p(ALONE.releasePr, 'releasePr'), { contents: 'write', issues: 'write', 'pull-requests': 'write' });
  assert.deepEqual(p(ALONE.attest, 'attest'), { ...read, attestations: 'write', 'id-token': 'write' });
  assert.deepEqual(p(ALONE.signImage, 'buildImage'), { ...read, packages: 'write' });
  assert.deepEqual(p(ALONE.signImage, 'scanImage'), { ...read, packages: 'read' });
  assert.deepEqual(p(ALONE.signImage, 'signImage'), { ...read, 'id-token': 'write', packages: 'write' });
  assert.deepEqual(p(more[6]!, 'scanImage'), read);
  assert.deepEqual(p(ALONE.deployPages, 'deployPages'), { ...read, 'id-token': 'write', pages: 'write' });
  assert.deepEqual(p(ALONE.cloudLogin, 'cloudLogin'), { ...read, 'id-token': 'write' });
  assert.deepEqual(p(ALONE.notify, 'notify'), { ...read, issues: 'write' });
  assert.deepEqual(p(more[1]!, 'notify'), read);
  for (const l of [...Object.values(ALONE), ...more]) for (const j of Object.values(flow(build(...l)).jobs)) for (const s of j.steps ?? []) if (s.uses?.startsWith('actions/checkout@')) assert.equal(s.with?.['persist-credentials'], false);
});
test('no secret and no outside text is inside a command, and jobs with a secret do not run on pull requests', () => {
  for (const l of [...Object.values(ALONE), ...more]) {
    const r = build(...l);
    for (const [id, j] of Object.entries(flow(r).jobs)) {
      if (!j.steps || /^(npm|pypi)-/.test(id)) continue;
      for (const s of j.steps) assert.doesNotMatch(s.run ?? '', /\$\{\{/, id);
      if (/secrets\./.test(JSON.stringify(j.steps)) || Object.values(j.permissions).includes('write')) {
        if (j.steps.some((s) => s.uses?.includes('codeql'))) continue;
        assert.match(j.if ?? '', /pull_request|default_branch|ref_type/, id);
      }
    }
  }
});

test('every action is used by its commit, and one without a version is an error', () => {
  for (const l of [...Object.values(ALONE), ...more]) for (const m of main(build(...l)).matchAll(/^\s+(?:- )?uses: (.*)$/gm)) assert.match(m[1]!, /@[0-9a-f]{40} # v/);
  const r = B.compile(graph(ALONE.buildImage, false));
  assert.ok(bad(r).some((t) => t.startsWith('error: No version yet of docker/login-action, docker/setup-buildx-action, docker/build-push-action.')), bad(r).join());
  assert.match(main(r), /uses: docker\/build-push-action # The newest version/);
});
test('a wrong or strange saved version is not written', () => {
  for (const pin of [{ ref: 'v1', sha: 'abc' }, { ref: 'v1\n  run: x', sha: SHA }, { ref: 'v1', sha: SHA + '\n' }, 'x', null]) {
    const g = graph(ALONE.depReview, false);
    g.nodes[1]!.props = { pins: { 'actions/dependency-review-action': pin } };
    assert.ok(bad(B.compile(g)).some((t) => t.includes('No version yet')), JSON.stringify(pin));
  }
});
test('the inputs a block uses that a newer version does not have are a warning', () => {
  const g = graph(ALONE.depReview);
  g.nodes[1]!.props = { pins: { 'actions/dependency-review-action': { ref: 'v9', sha: SHA, gone: ['fail-on-severity'] } } };
  assert.ok(bad(B.compile(g)).some((t) => /warn: .* v9 has no input named fail-on-severity/.test(t)));
});
test('no version of an action is written in the code of the blocks', () => {
  for (const f of ['more-blocks', 'more-checks', 'job-extra', 'dependabot']) {
    const text = readFileSync(new URL('../../src/builder/core/' + f + '.ts', import.meta.url), 'utf8');
    assert.ok(!/(?<!owner\/)\b(?!owner\/)[\w-]+\/[\w-]+@|\b[0-9a-f]{40}\b/.test(text), f);
  }
  for (const u of B.lookups(graph(ALONE.buildImage).nodes[1]!)) assert.match(u.action, /^docker\//);
  assert.deepEqual(actionsIn('- name: x\n  uses: a/b/c@x # v1\n  with:\n    one: 1\n    two: |\n      three: 3\n  env:\n    four: 4\n'), [{ action: 'a/b/c', inputs: ['one', 'two'] }]);
});

test('a matrix gives its versions to the set-up block, and a publish block waits for all of it', () => {
  const r = build(PR, ['matrix', { onWindows: true }], ...NODE, ['runTests'], ['npmPublish']), j = job(r, 'runTests');
  assert.deepEqual(j.strategy, { 'fail-fast': true, matrix: { system: ['ubuntu-24.04', 'windows-2025'], node: ['22', '24'] } });
  assert.equal(j['runs-on'], '${{ matrix.system }}');
  assert.deepEqual(j.defaults, { run: { shell: 'bash' } });
  assert.equal(j.steps.find((s) => s.uses?.startsWith('actions/setup-node'))!.with!['node-version'], '${{ matrix.node }}');
  assert.ok(Object.values(flow(r).jobs).slice(1).some((x) => [x.needs].flat().includes('test')));
  assert.equal(r.sums!.setupNode, 'Each version of the list');
  assert.deepEqual(r.types.npmPublish!.missing, []);
});
test('files of a matrix job have a name for each run, and are taken together', () => {
  const r = build(PR, ['matrix'], ...built, ['githubRelease', { tagFrom: PACKAGE_JSON, attach: 'dist' }]), text = main(r);
  assert.match(text, /name: 'dist-\$\{\{ strategy\.job-index \}\}'/);
  assert.match(text, /pattern: 'dist-\*'/);
  assert.equal(lintAll([r]), '');
});
test('a database starts next to the job, and its address is a variable of the job', () => {
  const j = job(build(...ALONE.services), 'runTests');
  assert.deepEqual(Object.keys(j.services!), ['postgres', 'redis', 'mysql']);
  assert.deepEqual(Object.keys(j.env!), ['DATABASE_URL', 'REDIS_URL', 'MYSQL_URL']);
  for (const s of Object.values(j.services!)) assert.match(s.options, /--health-cmd "/);
  const own = build(PR, ['services', { jobEnv: { DATABASE_URL: 'mine' } }], ...NODE, ['runTests']);
  assert.deepEqual(job(own, 'services').env, { DATABASE_URL: 'mine' });
});
test('an image is scanned and signed by its digest, also with another job between', () => {
  const r = build(PR, ['buildImage'], ['scanImage'], ['signImage']), ref = '${{ needs.build-image.outputs.name }}@${{ needs.build-image.outputs.digest }}';
  assert.equal(job(r, 'scanImage').steps.at(-1)!.with!.image, ref);
  assert.deepEqual(job(r, 'signImage').steps.at(-1)!.env, { IMAGE: ref });
  assert.deepEqual([...job(r, 'signImage').needs!].sort(), ['build-image', 'scan-image']);
  assert.doesNotMatch(main(r), /latest/);
});
test('blocks that share no job always start their own, also after a chain', () => {
  const r = build(PR, ...NODE, ['runTests'], ['codeScan'], ['checkout'], ['runCommand', { command: 'make' }]);
  assert.equal(new Set(Object.values(r.jobOf).map((j) => j.n)).size, 3);
  const c = build(PR, ...NODE, ['cloudLogin', AWS], ['runCommand', { command: 'x' }]);
  assert.equal(c.jobOf.cloudLogin!.label, 'Deploy');
  assert.equal(c.jobOf.runCommand!.n, c.jobOf.cloudLogin!.n);
  assert.notEqual(c.jobOf.npmCi!.n, c.jobOf.cloudLogin!.n);
});
test('publishing waits for a check, unless the user says it does not have to', () => {
  const list = (waits: boolean): Item[] => [PR, ...NODE, ['checkCode', { waits }], ['checkout', {}, 'start'], ['setupNode'], ['npmCi'], ['runTests'], ['npmPublish']];
  assert.ok(bad(build(...list(true))).some((t) => /^error: .*must come after the checks/.test(t)), bad(build(...list(true))).join('\n'));
  assert.deepEqual(bad(build(...list(false))), []);
  const g = graph([PR, ...NODE, ['runTests'], ['checkCode'], ['npmPublish']]);
  assert.deepEqual(B.compile(g).types.npmPublish!.needs, ['tested', 'checked']);
});

test('the Dependabot file has the actions and the languages of the workflow', () => {
  const file = (l: Item[]): string => build(...l).files.find((f) => f.path === '.github/dependabot.yml')!.text;
  const kinds = (l: Item[]): string[] => (parse(file(l)) as { version: number; updates: Array<{ 'package-ecosystem': string }> }).updates.map((u) => u['package-ecosystem']);
  assert.deepEqual(kinds(ALONE.dependabot), ['github-actions', 'npm']);
  assert.deepEqual(kinds([PR, ['checkout'], ['setupGo'], ['runTests', { language: 'go' }], ['buildImage'], ['dependabot']]), ['github-actions', 'gomod', 'docker']);
  assert.deepEqual(kinds([PR, ...NODE, ['runTests'], ['dependabot', { packages: false }]]), ['github-actions']);
  const g = graph(ALONE.dependabot), r = B.compile(g);
  assert.deepEqual(r.jobs, ['Test']);
  assert.equal(B.blockCode(g, 'dependabot', r)!.file, 'dependabot.yml');
  assert.match(B.canAdd(g, 'dependabot', 'start'), /only one/);
  assert.match(B.canConnect(g, 'runTests', 'dependabot'), /needs no line/);
});
test('the code of every block can be shown, before and after it is added', () => {
  for (const [type, l] of Object.entries(ALONE)) {
    const g = graph(l), r = B.compile(g);
    assert.ok(B.blockCode(g, type, r)?.code, type);
    assert.ok(B.previewCode(type, B.newProps(graph([PR]), type, 'start'))?.code, type + ' preview');
  }
});
test('a new block starts with settings that fit the blocks above it', () => {
  const g = graph([PR, ['checkout'], ['setupGo']]);
  assert.equal(B.newProps(g, 'checkCode', 'setupGo').language, 'go');
  assert.deepEqual(B.newProps(g, 'matrix', 'setupGo'), { matrixLang: 'go', versions: 'oldstable, stable' });
  assert.equal(B.newProps(g, 'cache', 'setupGo').cacheFor, 'go');
  assert.equal(B.newProps(graph([PR, ...NODE, ['saveFiles', { artifact: 'site' }]]), 'deployPages', 'saveFiles').artifact, 'site');
});

test('settings that cannot work are said', () => {
  const says = (re: RegExp, ...l: Item[]): void => { const r = texts(build(...l)); assert.ok(r.some((t) => re.test(t)), re + '\n' + r.join('\n')); };
  says(/error: No block in this job sets up node/, PR, ['matrix'], ['checkout'], ['runCommand', { command: 'x' }]);
  says(/error: This job has two Run on many versions/, PR, ['matrix'], ['matrix'], ...NODE);
  says(/error: This makes 300 runs/, PR, ['matrix', { versions: Array.from({ length: 300 }, (_, i) => i).join(',') }], ...NODE);
  says(/error: A database runs only on Linux/, PR, ['matrix', { onMac: true }], ['services'], ...NODE, ['runTests']);
  says(/error: This job has no steps/, PR, ['services']);
  says(/error: Two databases of this job use the name DATABASE_URL/, PR, ['services'], ['services', { service: 'MySQL' }], ...NODE);
  says(/warn: Put it above the block that installs/, PR, ...NODE, ['cache'], ['runTests']);
  says(/warn: The files of this job are released/, PR, ['checkout'], ['cache'], ['runCommand', { command: 'make' }], ['saveFiles'], ['attest']);
  says(/error: Another Save files block/, PR, ['checkout'], ['saveFiles'], ['saveFiles', { artifact: 'DIST' }]);
  says(/error: No Save files block above it has the name "x"/, PR, ['checkout'], ['saveFiles'], ['attest', { artifact: 'x' }]);
  says(/warn: This saves everything/, PR, ['checkout'], ['saveFiles', { path: '.' }]);
  says(/error: Keep for how many days/, PR, ['checkout'], ['saveFiles', { days: '91' }]);
  says(/warn: It works only on pull requests/, ['start'], ['depReview']);
  says(/warn: It runs only for a pushed tag/, ['start'], ['githubRelease']);
  says(/error: Type the name of the tag/, PR, ['githubRelease', { tagFrom: TYPED_TAG }]);
  says(/warn: Release pull request makes the GitHub release too/, ['start', { onTag: true }], ['githubRelease'], ['releasePr']);
  says(/info: It needs a repo setting: .*create and approve pull requests/, PR, ['releasePr']);
  says(/info: It needs a repo setting: .*Pages/, ...ALONE.deployPages);
  says(/error: Write only the name of the secret/, PR, ['releasePr', { storedAs: 'ghp_abc-def' }]);
  says(/error: Image name: Docker Hub needs one/, PR, ['buildImage', { registry: HUB }]);
  says(/error: Needs an image in a registry\. Add Build and push image above it\.$/, PR, ['scanImage']);
  says(/error: Fill in the role and the region/, PR, ['cloudLogin'], ['runCommand', { command: 'x' }]);
  says(/error: Put it below the blocks it must watch/, PR, ['notify']);
  says(/warn: It does not wait for Run tests/, PR, ...NODE, ['runTests'], ['buildImage', {}, 'start']);
  says(/warn: It never runs/, ['start', { onPush: false, onManual: false, onPR: true }], ['buildImage']);
  says(/warn: Run only if: this block runs only when all blocks above it passed/, PR, ...NODE, ['runTests'], ['buildImage', { jobIf: 'always()' }]);
});
