// The blocks of more-blocks.ts as an attacker sees them: which jobs GitHub runs after a failed
// test, on a pull request or at a set time, what a second run replaces, and where a secret can go.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from '../harness.ts';
import { evaluate } from '../../src/builder/play/conditions.ts';
import type { CompileResult } from '../../src/builder/core/types.ts';
import { HUB, PACKAGE_JSON, TYPED_TAG, VERSION_FILE } from '../../src/builder/core/more-blocks.ts';
import { decodeFlow, encodeFlow } from '../../src/builder/share/share-link.ts';
import { B, bad, build, flow, graph, job, lintAll, main, NODE, pin, texts } from './more-helper.ts';
import type { Flow, Item } from './more-helper.ts';

const ALL: Item = ['start', { onPR: true, onTag: true, onSchedule: true }], TEST: Item[] = [...NODE, ['runTests']];
const BUILT: Item[] = [...TEST, ['runCommand', { command: 'make' }], ['saveFiles']];
const AWS = { role: 'arn:aws:iam::123456789012:role/deploy', region: 'eu-west-1' };
const DEPLOY: Item = ['runCommand', { command: 'x', uses: 'none' }];
const says = (r: CompileResult, re: RegExp): void => assert.ok(texts(r).some((t) => re.test(t)), re + '\n' + texts(r).join('\n'));
const silent = (r: CompileResult, re: RegExp): void => assert.ok(!texts(r).some((t) => re.test(t)), re + '\n' + texts(r).join('\n'));

// ---------- the jobs that run ----------
const EVENTS = {
  pr: ['pull_request', 'refs/pull/1/merge', 'branch'], push: ['push', 'refs/heads/main', 'branch'], other: ['push', 'refs/heads/x', 'branch'],
  tag: ['push', 'refs/tags/v1', 'tag'], hand: ['workflow_dispatch', 'refs/heads/main', 'branch'], timed: ['schedule', 'refs/heads/main', 'branch'],
} as const;
type Ev = keyof typeof EVENTS;
type State = 'passed' | 'failed' | 'skipped';
// Like GitHub: a job without a status call in its if: runs only when every job above it passed.
function run(f: Flow, ev: Ev, failing = ''): Record<string, State> {
  const out: Record<string, State> = {}, above: Record<string, string[]> = {}, [name, ref, type] = EVENTS[ev];
  for (const [id, j] of Object.entries(f.jobs)) {
    const ups = above[id] = [...new Set([j.needs ?? []].flat().flatMap((n) => [n, ...above[n]!]))], ok = ups.every((n) => out[n] === 'passed');
    const cond = j.if ?? 'success()', asks = /\b(?:always|failure|cancelled|success)\s*\(/i.test(cond);
    const known: Record<string, string | boolean> = {
      'github.event_name': name, 'github.ref': ref, 'github.ref_type': type, 'github.event.repository.default_branch': 'main',
      'always()': true, 'cancelled()': false, 'success()': ok, 'failure()': ups.some((x) => out[x] === 'failed'),
    };
    const v = evaluate(cond, (n) => known[n] ?? null);
    assert.notEqual(typeof v, 'symbol', cond);
    out[id] = v && (asks || ok) ? (id === failing ? 'failed' : 'passed') : 'skipped';
  }
  return out;
}
const SHIPS: Array<[Item, ...Item[]]> = [
  [['githubRelease', {}]], [['githubRelease', { tagFrom: VERSION_FILE }]], [['releasePr', {}]], [['attest', {}]], [['buildImage', {}]], [['deployPages', {}]], [['cloudLogin', AWS], DEPLOY],
];
test('no condition of a user lets a block ship after a failed test or on a pull request', () => {
  const IFS = ['always()', 'ALWAYS ()', 'failure()', '!cancelled()', '!success()', 'success() || true', "github.event_name == 'push' || always()", "vars.X == ') || (' || always()", 'success() && (true) || (always())', "true || github.event_name == 'pull_request'"];
  const all: CompileResult[] = [];
  for (const [first, ...rest] of SHIPS) for (const jobIf of ['', ...IFS]) {
    const r = build(ALL, ...BUILT, [first[0], { ...first[1], jobIf }], ...rest), f = flow(r), id = Object.keys(f.jobs)[1]!, what = first[0] + ' ' + jobIf;
    for (const ev of Object.keys(EVENTS) as Ev[]) assert.equal(run(f, ev, 'test')[id], 'skipped', what + ' ' + ev);
    assert.equal(run(f, 'pr')[id], 'skipped', what);
    assert.ok((['push', 'tag'] as const).some((ev) => run(f, ev)[id] === 'passed') || /^(?:failure|!success)/.test(jobIf), what);
    all.push(r);
  }
  assert.equal(lintAll(all).split('\n').filter((l) => l && !l.includes('constant expression')).join('\n'), '');
});
test('a condition that closes a bracket too early is an error', () => {
  // The last one is nested deeper than the builder reads. GitHub does not count brackets as depth.
  for (const jobIf of ['true) || (true', "always()) || ('a' == 'a'", 'success() && (true)) || (always()', '(true', '('.repeat(101) + 'true' + ')'.repeat(102) + ' || (true']) {
    const r = build(ALL, ...TEST, ['buildImage', { jobIf }]);
    assert.ok(bad(r).some((t) => t.startsWith('error: Run only if: a bracket is missing')), jobIf);
    // Alone GitHub cannot read it. In brackets it could be a condition that is always true.
    assert.equal(job(r, 'buildImage').if, jobIf);
  }
  silent(build(ALL, ...TEST, ['buildImage', { jobIf: "vars.A == ') || (' || (vars.B == 'it''s (')" }]), /bracket/);
});
test('${{ }} in a condition is an error, and does not make it always true', () => {
  for (const jobIf of ['${{ success() }} || true', "${{ github.event_name == 'push' }} && ${{ always() }}", '${{ always() }} ']) {
    const r = build(ALL, ...BUILT, ['cloudLogin', { ...AWS, jobIf }], DEPLOY), f = flow(r), id = r.jobOf['cloudLogin']!.label.toLowerCase();
    assert.ok(!/[$}]/.test(f.jobs[id]!.if!), f.jobs[id]!.if);
    for (const ev of Object.keys(EVENTS) as Ev[]) assert.equal(run(f, ev, 'test')[id], 'skipped', jobIf + ' ' + ev);
    assert.equal(run(f, 'pr')[id], 'skipped');
    assert.equal(run(f, 'push')[id], 'passed');
  }
});
test('the words about always() come only for a real call', () => {
  const said = /^warn: Run only if: this block runs only when all blocks above it passed/;
  for (const jobIf of ['!(success())', '! success ()', "format('{0}', always())"]) says(build(['start'], ['buildImage', { jobIf }]), said);
  for (const jobIf of ["vars.X == 'always()'", 'success() && vars.X']) silent(build(['start'], ['buildImage', { jobIf }]), said);
});
test('success() is added only when the condition needs it, and only once', () => {
  const cond = (jobIf: string): string => job(build(['start'], ['buildImage', { jobIf }]), 'buildImage').if!, noPR = " && (github.event_name != 'pull_request')";
  assert.equal(cond("vars.A == '1'"), "(vars.A == '1')" + noPR);
  assert.equal(cond('always()'), '(success() && (always()))' + noPR);
  assert.equal(cond('success() && (always())'), '(success() && (always()))' + noPR);
  assert.equal(cond('success() && (true) || (always())'), '(success() && (success() && (true) || (always())))' + noPR);
  says(build(['start'], ['buildImage', { jobIf: 'always()' }]), /^warn: Run only if: this block runs only when all blocks above it passed/);
  // A message about a failure still goes out after one.
  const f = flow(build(ALL, ...TEST, ['notify', { jobIf: "github.ref == 'refs/heads/main'" }]));
  assert.equal(run(f, 'push', 'test')['tell-about-a-failure'], 'passed');
  assert.equal(run(f, 'pr', 'test')['tell-about-a-failure'], 'skipped');
});
test('a block that ships beside the tests says that it does not wait for them', () => {
  const files: Item[] = [['checkout', {}, 'start'], ['runCommand', { command: 'make' }], ['saveFiles']];
  for (const [first, ...rest] of SHIPS) {
    const wants = first[0] === 'attest' || first[0] === 'deployPages';
    says(build(ALL, ...TEST, ...(wants ? [...files, first] : [[first[0], first[1], 'start'] as Item]), ...rest), /^warn: It does not wait for Run tests/);
    silent(build(ALL, ...(wants ? BUILT : TEST), first, ...rest), /does not wait for/);
  }
});
test('a block that can never run is said', () => {
  const never = /^warn: It never runs: it needs a pushed tag, and a block above it runs only on your default branch/;
  says(build(['start'], ...TEST, ['npmPublish'], ['githubRelease']), never);
  silent(build(['start'], ...TEST, ['npmPublish'], ['githubRelease', { tagFrom: PACKAGE_JSON }]), /never runs/);
  says(build(ALL, ['releasePr'], ['githubRelease']), never);
  says(build(ALL, ['githubRelease'], ['releasePr']), /^warn: It never runs: it needs your default branch/);
  says(build(ALL, ...TEST, ['notify'], ['checkout'], DEPLOY), /^warn: The blocks below it never run/);
});
test('a set time, many versions and many branches do not deploy without a word', () => {
  says(build(ALL, ['buildImage']), /^info: It runs at the set time too/);
  says(build(ALL, ['cloudLogin', AWS], DEPLOY), /^info: It runs at the set time too/);
  for (const jobIf of ["github.event_name != 'schedule'", "github.event_name == 'push'", "github.ref_type == 'tag'", "startsWith(github.ref, 'refs/tags/')"]) silent(build(ALL, ['cloudLogin', { ...AWS, jobIf }], DEPLOY), /set time/);
  says(build(ALL, ['cloudLogin', { ...AWS, jobIf: "github.ref == 'refs/heads/main'" }], DEPLOY), /set time/);
  says(build(ALL, ['cloudLogin', AWS], ['matrix', { matrixLang: 'none', onWindows: true }], DEPLOY), /^warn: This job has Run on many versions, so it deploys once for each version/);
  silent(build(ALL, ['matrix'], ...TEST, ['cloudLogin', AWS], DEPLOY), /deploys once for each/);
  says(build(ALL, ['cloudLogin', AWS], ['setupNode'], ['npmCi'], ['runTests']), /^warn: The tests in this job can use the cloud sign-in/);
  says(build(ALL, ['cloudLogin', AWS], ['cache'], DEPLOY), /^warn: This job signs in to a cloud\. Take the cache out/);
  const wide: Item = ['start', { branches: 'main, release/**' }];
  says(build(wide, ['cloudLogin', AWS], DEPLOY), /^warn: It runs for every branch in Start, also the ones of "release\/\*\*"/);
  silent(build(wide, ['cloudLogin', { ...AWS, jobIf: "github.ref == 'refs/heads/main'" }], DEPLOY), /every branch in Start/);
  silent(build(['start'], ['cloudLogin', AWS], DEPLOY), /every branch in Start/);
});

// ---------- images ----------
test('the name of an image reaches the jobs that scan and sign it: no part of it is a secret', () => {
  const r = build(['start'], ['buildImage', { registry: HUB, imageName: 'me/app' }], ['scanImage'], ['signImage']);
  assert.deepEqual([...new Set(main(r).match(/(?:vars|secrets)\.\w+/g))], ['vars.DOCKERHUB_USERNAME', 'secrets.DOCKERHUB_TOKEN']);
  says(build(['start'], ['buildImage', { registry: HUB, imageName: '${{ secrets.NAME }}/app' }]), /^error: Image name: do not use a secret in it/);
});
test('two images never share a name, and latest that moves too early is said', () => {
  const two = (a: Record<string, unknown>, b: Record<string, unknown>): CompileResult => build(['start'], ['buildImage', a], ['buildImage', b, 'start']);
  says(two({}, { context: 'web' }), /^error: Another block builds an image with the same name/);
  says(two({ imageName: 'me/app' }, { imageName: 'Me/App' }), /^error: Another block builds/);
  says(two({}, { imageName: '${{github.repository}}' }), /^error: Another block builds/);
  silent(two({ imageName: 'me/app' }, { imageName: 'me/app', registry: HUB }), /Another block builds/);
  says(build(['start'], ['buildImage', { latest: true }], ['scanImage']), /^warn: latest moves before Scan the image/);
  silent(build(['start'], ...TEST, ['buildImage', { latest: true }]), /latest moves before/);
});

// ---------- files ----------
test('the files of a matrix job are never mixed with other files', () => {
  const start: Item[] = [['checkout'], ['matrix', { matrixLang: 'none', onMac: true }], ['runCommand', { command: 'make', uses: 'none' }]], many: Item[] = [...start, ['saveFiles', { artifact: 'npm' }]];
  says(build(ALL, ...many, ['checkout', {}, 'start'], ['saveFiles', { artifact: 'NPM-docs' }]), /^error: The files of this job are saved as npm-0/);
  silent(build(ALL, ...many, ['checkout', {}, 'start'], ['saveFiles', { artifact: 'docs' }]), /would be mixed/);
  says(build(['start'], ...many, ['npmPublish']), /^error: .*The name "npm-packages" starts the same/);
  says(build(ALL, ...start, ['saveFiles', { artifact: 'a[1]' }]), /^error: .*many times, leave out/);
  says(build(ALL, ...many, ['githubRelease', { tagFrom: PACKAGE_JSON, attach: 'npm' }]), /^info: .*a release takes each name only once/);
});
test('a release that does not wait for the signing of its files is a warning', () => {
  const list = (after: string): Item[] => [ALL, ...BUILT, ['attest'], ['githubRelease', { attach: 'dist' }, after]];
  says(build(...list('saveFiles')), /^warn: Make a GitHub release has the same files and does not wait/);
  assert.deepEqual(bad(build(...list('attest'))), []);
  // Signing after the release is too late.
  says(build(ALL, ...BUILT, ['githubRelease', { attach: 'dist' }], ['attest']), /^warn: Make a GitHub release has the same files and does not wait/);
});
test('a secret is not put where people can read it', () => {
  says(build(ALL, ['githubRelease', { tagFrom: TYPED_TAG, tag: 'v${{ secrets.X }}' }]), /^error: Tag name: do not use a secret/);
  says(build(ALL, ['checkout'], ['cache', { cacheFor: 'my own', cachePath: 'x', cacheKey: '${{ secrets.X }}' }], DEPLOY), /^error: Key: do not use a secret/);
  const env = (type: string, jobIf: string): CompileResult => build(ALL, [type, { ...(type === 'cloudLogin' ? AWS : {}), jobIf, jobEnv: { T: '${{ secrets.X }}' } }], DEPLOY);
  says(env('checkout', "!(github.event_name != 'pull_request')"), /also runs on pull requests/);
  for (const jobIf of ["github.event_name == 'push' || github.event_name == 'schedule'", "github.ref == 'refs/heads/main'", "github.ref_type == 'tag'", "startsWith(github.ref, 'refs/tags/v')",
    "!(github.event_name == 'pull_request')", "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)"]) silent(env('checkout', jobIf), /also runs on pull requests/);
  for (const jobIf of ['', 'vars.X', "(github.event_name != 'pull_request') == false", "github.event_name == 'push' || vars.X", "startsWith(github.ref, 'refs/pull/')"]) says(env('checkout', jobIf), /also runs on pull requests/);
  const hidden = "${{ format('{0}', secrets.X) }}";
  says(build(ALL, ['checkout', { jobEnv: { T: hidden } }], DEPLOY), /also runs on pull requests/);
  says(build(ALL, ['buildImage', { imageName: hidden }]), /^error: Image name: do not use a secret/);
  // This block never runs on a pull request.
  silent(env('cloudLogin', ''), /also runs on pull requests/);
});
test('two blocks never deploy to the same Pages site', () => {
  says(build(ALL, ...BUILT, ['deployPages'], ['deployPages', {}, 'saveFiles']), /^error: A repo has one Pages site/);
});

// ---------- the scripts, with programs that only write down what they are asked ----------
interface Ran { code: number; calls: string[]; out: string }
function bash(script: string, stubs: Record<string, string>, env: Record<string, string>, files: Record<string, string> = {}): Ran {
  const dir = mkdtempSync(join(tmpdir(), 'shipblocks-run-')), log = join(dir, 'log'), output = join(dir, 'output');
  try {
    mkdirSync(join(dir, 'bin'));
    mkdirSync(join(dir, 'work/release-files'), { recursive: true });
    writeFileSync(log, '');
    writeFileSync(output, '');
    for (const [name, body] of Object.entries(stubs)) {
      writeFileSync(join(dir, 'bin', name), '#!/bin/bash\nprintf \'%s \' "$@" >> "$LOG"; echo >> "$LOG"\n' + body + '\n');
      chmodSync(join(dir, 'bin', name), 0o755);
    }
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'work', name), text);
    let code = 0, said = '';
    try { said = execFileSync('bash', ['-e', '-c', script], { cwd: join(dir, 'work'), env: { PATH: join(dir, 'bin') + ':' + process.env.PATH, LOG: log, GITHUB_OUTPUT: output, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { const x = e as { status: number; stdout: string }; code = x.status; said = x.stdout; }
    return { code, out: said + readFileSync(output, 'utf8'), calls: readFileSync(log, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const scriptOf = (r: CompileResult, node: string, name: RegExp): string => job(r, node).steps.find((s) => name.test(s.name ?? ''))!.run!;
test('a second run never changes a release, and files never go to a tag of another commit', () => {
  const script = scriptOf(build(ALL, ...BUILT, ['githubRelease', { tagFrom: VERSION_FILE, attach: 'dist' }]), 'githubRelease', /Make the release/);
  // there: what GitHub says about the release. tag: the commit of the tag, '' when there is none, 'down' when GitHub does not answer.
  const gh = `case "$1 $2" in
    'release view') if [[ "$*" == *assets* ]]; then echo "$SENT"; exit; fi; [ -n "$THERE" ] || { echo 'release not found' >&2; exit 1; }; echo "$THERE" ;;
    'api '*) [ "$TAG_AT" != down ] || { echo 'error connecting to api.github.com' >&2; exit 1; }
      case "$2" in */git/matching-refs/*) echo refs/tags/v1.2.3-beta; [ -z "$TAG_AT" ] || echo refs/tags/v1.2.3 ;; *) [ "$TAG_AT" != half ] || exit 1; echo "$TAG_AT" ;; esac ;;
  esac`;
  const go = (there: string, tag: string, text = script, sent = '1'): [number, string[], string] => {
    const x = bash(text, { gh }, { GITHUB_SHA: 'aaa', GH_REPO: 'o/r', THERE: there, TAG_AT: tag, SENT: sent }, { VERSION: '1.2.3\n', 'release-files/a b.zip': 'x' });
    return [x.code, x.calls.filter((c) => c.startsWith('release create')), x.out];
  };
  assert.deepEqual(go('', '').slice(0, 2), [0, ['release create v1.2.3 --title v1.2.3 --generate-notes --target aaa release-files/a b.zip']]);
  assert.equal(go('', 'aaa')[1].length, 1);
  assert.deepEqual(go('', 'bbb').slice(0, 2), [1, []]);
  assert.match(go('', 'bbb')[2], /The tag v1\.2\.3 is already there, on another commit/);
  // No answer is not the same as no tag.
  assert.deepEqual(go('', 'down').slice(0, 2), [1, []]);
  assert.deepEqual(go('', 'half').slice(0, 2), [1, []]);
  assert.deepEqual(go('false', 'bbb').slice(0, 2), [0, []]);
  assert.deepEqual(go('true', '').slice(0, 2), [1, []]);
  // gh keeps a draft that did not get all its files.
  const draft = scriptOf(build(ALL, ...BUILT, ['githubRelease', { tagFrom: VERSION_FILE, attach: 'dist', draft: true }]), 'githubRelease', /Make the release/);
  assert.equal(go('', '', draft)[1].length, 1);
  assert.deepEqual(go('true', '', draft).slice(0, 2), [0, []]);
  assert.deepEqual(go('true', '', draft, '0').slice(0, 2), [1, []]);
  assert.deepEqual(go('false', '', draft, '0').slice(0, 2), [0, []]);
});
test('a version of an image is not replaced, and the text of a tag is no command', () => {
  const r = build(ALL, ['buildImage', { imageName: 'Me/App', latest: true }]), names = scriptOf(r, 'buildImage', /Pick the name/), steps = job(r, 'buildImage').steps, guard = steps.find((s) => s.name === 'Do not replace a version')!;
  const pick = (ref: string, type: string): string => bash(names, {}, { REGISTRY: 'ghcr.io', IMAGE: 'Me/App', DEFAULT_BRANCH: 'main', GITHUB_SHA: 'aaa', GITHUB_REF: ref, GITHUB_REF_TYPE: type, GITHUB_REF_NAME: ref.replace(/^refs\/\w+\//, '') }).out;
  assert.equal(pick('refs/heads/main', 'branch'), 'name=ghcr.io/me/app\ntags=ghcr.io/me/app:sha-aaa,ghcr.io/me/app:latest\n');
  assert.equal(pick('refs/heads/x', 'branch'), 'name=ghcr.io/me/app\ntags=ghcr.io/me/app:sha-aaa\n');
  assert.equal(pick('refs/tags/v1,$(id)', 'tag'), 'version=ghcr.io/me/app:v1---id-\nname=ghcr.io/me/app\ntags=ghcr.io/me/app:sha-aaa,ghcr.io/me/app:v1---id-\n');
  assert.equal(guard.if, "github.ref_type == 'tag'");
  assert.equal(guard.env!.VERSION, '${{ steps.name.outputs.version }}');
  const order = steps.map((s) => s.name);
  assert.ok(order.indexOf('Sign in to ghcr.io') < order.indexOf(guard.name) && order.indexOf(guard.name) < order.indexOf('Build and push'));
  const answer = (code: number, said: string): number => bash(guard.run!, { docker: 'echo "$SAID" >&2; exit ' + code }, { VERSION: 'x:v1', SAID: said }).code;
  assert.equal(answer(0, ''), 1);
  // The words of docker buildx for an image that is not there, or that this job may not read.
  for (const said of ['ERROR: ghcr.io/me/app:v1: not found', 'ERROR: failed to authorize: failed to fetch oauth token: unexpected status from GET request to https://ghcr.io/token: 403 Forbidden',
    'ERROR: pull access denied, repository does not exist or may require authorization: server message: insufficient_scope: authorization failed']) assert.equal(answer(1, said), 0, said);
  for (const said of ['', 'ERROR: failed to do request: Head "https://ghcr.io/v2/me/not-found/manifests/v1": dial tcp: lookup ghcr.io: no such host', 'ERROR: unexpected status from HEAD request to https://ghcr.io/v2/me/app/manifests/v1: 503 Service Unavailable',
    'ERROR: toomanyrequests: You have reached your pull rate limit', 'tls: failed to verify certificate: x509: certificate signed by unknown authority']) assert.equal(answer(1, said), 1, said);
});
test('the Go format check fails when gofmt has something to say, also about a file it cannot read', () => {
  const script = scriptOf(build(ALL, ['checkout'], ['setupGo'], ['checkCode', { language: 'go', check: 'format' }]), 'checkCode', /Check format/);
  assert.equal(bash(script, { gofmt: '' }, {}).code, 0);
  assert.equal(bash(script, { gofmt: 'echo diff' }, {}).code, 1);
  assert.equal(bash(script, { gofmt: 'echo broken >&2; exit 2' }, {}).code, 1);
});

// ---------- graphs from before ----------
test('a shared link or a draft with settings the blocks no longer have still opens', async () => {
  const old = graph([ALL, ...TEST, ['buildImage', { registry: HUB, imageName: 'me/app', hubUser: 'DOCKERHUB_USERNAME', username: 'me', storedAs: 'DOCKERHUB_TOKEN' }], ['scanImage'], ['signImage', { gone: [1] }]], false);
  const opened = await decodeFlow(await encodeFlow(old));
  assert.ok(opened);
  for (const g of [opened, structuredClone(old)]) {
    const text = main(B.compile(B.migrate({ ...g, nodes: g.nodes.map(pin) })));
    assert.match(text, /username: \$\{\{ vars\.DOCKERHUB_USERNAME \}\}/);
    assert.ok(!text.includes('secrets.DOCKERHUB_USERNAME'));
  }
});
test('settings of a wrong kind do not stop the page', () => {
  for (const [type, b] of Object.entries(B.BLOCKS)) for (const v of [null, 1, true, 'x', '', {}, []]) {
    const props = Object.fromEntries([...b.fields.map((f) => f.key), 'jobIf', 'jobEnv', 'jobEnvironment', 'pins'].map((k) => [k, v]));
    assert.doesNotThrow(() => B.compile(B.migrate({ nodes: [{ id: 'a', type: 'start', x: 0, y: 0, props: {} }, { id: 'b', type, x: 0, y: 0, props }], edges: [{ from: 'a', to: 'b' }] })), type + ' ' + JSON.stringify(v));
  }
});
