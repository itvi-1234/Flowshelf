// More blocks: checks, files between jobs, releases, images, deploys and upkeep. Data and text
// only. How they group into jobs is in compile.ts, the lines at the top of a job are in
// job-extra.ts, and the checks are in more-checks.ts.
//
// No versions are written here. An action that a guide file pins has that version. The others are
// looked up on GitHub when the block is added (ui/pins.ts), and are kept in the block as pins.
import { isSha, refError } from './action-meta.ts';
import type { AnyProps, BlockDef, GraphNode, Lang, MoreType, Pin, StepInfo, TypeName } from './types.ts';
import { oneLine, pad, q, runBlock, yamlValue } from './yaml.ts';

export const MORE_TYPES: Readonly<Record<MoreType, true>> = {
  checkCode: true, matrix: true, services: true, depReview: true, codeScan: true, saveFiles: true, getFiles: true, cache: true,
  githubRelease: true, releasePr: true, attest: true, buildImage: true, scanImage: true, signImage: true,
  deployPages: true, cloudLogin: true, notify: true, dependabot: true,
};
export function isMore(type: unknown): type is MoreType { return typeof type === 'string' && Object.hasOwn(MORE_TYPES, type); }

// The groups of the blocks list that these blocks add. They are closed until the user opens them.
export const MORE_GROUPS: ReadonlyArray<{ title: string; items: MoreType[]; closed: true }> = [
  { title: 'Checks', items: ['checkCode', 'matrix', 'services', 'depReview', 'codeScan'], closed: true },
  { title: 'Files', items: ['saveFiles', 'getFiles', 'cache'], closed: true },
  { title: 'Release', items: ['githubRelease', 'releasePr', 'attest'], closed: true },
  { title: 'Images', items: ['buildImage', 'scanImage', 'signImage'], closed: true },
  { title: 'Deploy and care', items: ['deployPages', 'cloudLogin', 'dependabot', 'notify'], closed: true },
];

// ---------- actions and their versions ----------
export function repoOf(action: string): string { return action.split('/').slice(0, 2).join('/'); }
// Pins from a saved graph or a link, without anything that is not one.
export function readPins(v: unknown): Record<string, Pin> {
  const out: Record<string, Pin> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [repo, x] of Object.entries(v as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9-]{1,39}\/[\w.-]{1,100}$/.test(repo) || !x || typeof x !== 'object') continue;
    const { ref, sha, gone } = x as { ref?: unknown; sha?: unknown; gone?: unknown };
    if (typeof ref !== 'string' || typeof sha !== 'string' || !isSha(sha) || refError(ref)) continue;
    const names = Array.isArray(gone) ? gone.filter((g): g is string => typeof g === 'string' && /^[\w-]{1,100}$/.test(g)) : [];
    out[repo] = { ref, sha, ...(names.length ? { gone: names } : {}) };
  }
  return out;
}

// The actions in the YAML of a block, with the inputs it sets.
export interface ActionUse { action: string; inputs: string[] }
export function actionsIn(yaml: string): ActionUse[] {
  const out: ActionUse[] = [];
  let now: ActionUse | null = null, inWith = false;
  for (const line of yaml.split('\n')) {
    const uses = /^ {2}uses: ([\w.-]+\/[\w./-]+)/.exec(line);
    if (uses) { now = { action: uses[1]!, inputs: [] }; out.push(now); inWith = false; continue; }
    if (/^ {0,2}\S/.test(line)) { inWith = line === '  with:'; if (line.startsWith('- ')) now = null; continue; }
    const key = inWith && now ? /^ {4}([\w-]+):/.exec(line) : null;
    if (key) now!.inputs.push(key[1]!);
  }
  return out;
}

// ---------- the text of steps ----------
// Lines of a step under '- name:'. with and env: [name, value as YAML].
type Pairs = ReadonlyArray<readonly [string, string]>;
interface StepParts { id?: string; cond?: string; uses?: string; with?: Pairs; env?: Pairs; run?: string }
function step(name: string, s: StepParts): string {
  const out = ['- name: ' + q(name)], map = (key: string, list?: Pairs): void => { if (list?.length) out.push('  ' + key + ':', ...list.map(([k, v]) => '    ' + k + ': ' + v)); };
  if (s.id) out.push('  id: ' + s.id);
  if (s.cond) out.push('  if: ' + s.cond);
  if (s.uses) out.push('  ' + s.uses);
  map('with', s.with);
  map('env', s.env);
  if (s.run) out.push('  ' + runBlock(s.run));
  return out.join('\n');
}
const text = (v: unknown): string => q(oneLine(v));
const steps = (...list: Array<string | false>): string => list.filter(Boolean).join('\n\n');

// ---------- the tables ----------
type Check = 'lint' | 'format' | 'types';
export const CHECKS: Readonly<Record<Lang, Readonly<Record<Check, string>>>> = {
  node: { lint: 'npm run lint', format: 'npx --no -- prettier --check .', types: 'npx --no -- tsc --noEmit' },
  // Ruff is not in the job: pipx, which is on GitHub's machines, gets it.
  python: { lint: 'pipx run ruff check .', format: 'pipx run ruff format --check .', types: 'python -m mypy .' },
  java: { lint: 'mvn -B checkstyle:check', format: 'mvn -B spotless:check', types: 'mvn -B compile' },
  // gofmt ends well also when it finds something, so its output is checked. The errors count too.
  go: { lint: 'go vet ./...', format: 'test -z "$(gofmt -d . 2>&1 | tee /dev/stderr)"', types: 'go build ./...' },
  // Clippy is not on GitHub's machines.
  rust: { lint: 'rustup component add clippy\ncargo clippy -- -D warnings', format: 'cargo fmt --check', types: 'cargo check' },
};
const CHECK_NAMES: Readonly<Record<string, string>> = { lint: 'Lint', format: 'Check format', types: 'Check types' };
export function checkCmd(p: AnyProps): string {
  return oneLine(p.command) ? p.command! : (CHECKS[p.language as Lang] ?? CHECKS.node)[p.check as Check] ?? CHECKS.node.lint;
}

// What each kind of cache keeps, and the files that say when it is out of date. any: the folder
// is the same on Linux, Windows and macOS.
export const CACHES: Readonly<Record<string, { paths: string; files: string; any: boolean }>> = {
  npm: { paths: '~/.npm', files: "'**/package-lock.json'", any: false },
  pip: { paths: '~/.cache/pip', files: "'**/requirements*.txt', '**/pyproject.toml'", any: false },
  maven: { paths: '~/.m2/repository', files: "'**/pom.xml'", any: true },
  gradle: { paths: '~/.gradle/caches\n~/.gradle/wrapper', files: "'**/*.gradle*', '**/gradle-wrapper.properties'", any: true },
  go: { paths: '~/.cache/go-build\n~/go/pkg/mod', files: "'**/go.sum'", any: false },
  cargo: { paths: '~/.cargo/registry/index\n~/.cargo/registry/cache\n~/.cargo/git/db\ntarget', files: "'**/Cargo.lock'", any: true },
};
const CACHE_OF: Readonly<Record<Lang, string>> = { node: 'npm', python: 'pip', java: 'maven', go: 'go', rust: 'cargo' };
const OWN = 'my own';

const SCAN_OF: Readonly<Record<Lang, string>> = { node: 'javascript-typescript', python: 'python', java: 'java-kotlin', go: 'go', rust: 'rust' };

export interface ServiceInfo { id: string; image: string; port: number; health: string; env: Pairs; urlName: string; url: string }
// The databases for tests. The passwords are not secret: the database is empty, lives in the job and is gone after it.
export function serviceOf(p: AnyProps): ServiceInfo {
  if (p.service === 'MySQL') {
    // 127.0.0.1 and not localhost: MySQL answers there only when it is fully started.
    return { id: 'mysql', image: 'mysql:' + oneLine(p.mysqlVersion), port: 3306, health: 'mysqladmin ping -h 127.0.0.1', env: [['MYSQL_ROOT_PASSWORD', 'mysql'], ['MYSQL_DATABASE', 'test']], urlName: 'DATABASE_URL', url: 'mysql://root:mysql@127.0.0.1:3306/test' };
  }
  if (p.service === 'Redis') return { id: 'redis', image: 'redis:' + oneLine(p.redisVersion), port: 6379, health: 'redis-cli ping', env: [], urlName: 'REDIS_URL', url: 'redis://localhost:6379' };
  return { id: 'postgres', image: 'postgres:' + oneLine(p.pgVersion), port: 5432, health: 'pg_isready', env: [['POSTGRES_PASSWORD', 'postgres'], ['POSTGRES_DB', 'test']], urlName: 'DATABASE_URL', url: 'postgres://postgres:postgres@localhost:5432/test' };
}
export function serviceVersion(p: AnyProps): string { return oneLine(p.service === 'MySQL' ? p.mysqlVersion : p.service === 'Redis' ? p.redisVersion : p.pgVersion); }
export function urlName(p: AnyProps): string { return oneLine(p.envName) || serviceOf(p).urlName; }

export const MATRIX_KEY: Readonly<Record<string, string>> = { node: 'node', python: 'python', java: 'java', go: 'go' };
export function versionsOf(p: AnyProps): string[] {
  return p.matrixLang === 'none' ? [] : [...new Set(oneLine(p.versions).split(',').map((v) => v.trim()).filter(Boolean))];
}
export const LINUX = 'ubuntu-24.04', WINDOWS = 'windows-2025', MAC = 'macos-15';
// The systems of a matrix, or [] for only Linux.
export function systemsOf(p: AnyProps): string[] { return p.onWindows || p.onMac ? [LINUX, ...(p.onWindows ? [WINDOWS] : []), ...(p.onMac ? [MAC] : [])] : []; }

export const PUSHED_TAG = 'the pushed tag', TYPED_TAG = 'a tag I type', PACKAGE_JSON = 'version in package.json', VERSION_FILE = 'the VERSION file';
export const GHCR = 'ghcr.io', HUB = 'docker.io';
export const SLACK = 'Slack', ISSUE = 'a GitHub issue';
// The Docker Hub sign-in. The name is a variable and not a secret: GitHub empties every job output
// that has the text of a secret in it, and the name of the image starts with the user name.
// https://docs.github.com/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idoutputs
export const HUB_USER = 'DOCKERHUB_USERNAME', HUB_TOKEN = 'DOCKERHUB_TOKEN';

const ARTIFACT = 'dist';
const artifactField = (help: string): BlockDef['fields'][number] => ({ key: 'artifact', label: 'Name of the saved files', type: 'text', def: ARTIFACT, help });
const RUN_URL = '${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}';
const GH: Pairs = [['GH_TOKEN', '${{ github.token }}'], ['GH_REPO', '${{ github.repository }}']];

// pinned: the version a guide file uses for an action, as 'owner/repo@<sha> # <tag>'.
export function moreBlocks(pinned: (action: string) => string | undefined): Record<MoreType, BlockDef> {
  function uses(p: AnyProps, action: string): string {
    const guide = pinned(action), pin = p.pins?.[repoOf(action)];
    if (guide) return 'uses: ' + guide;
    return 'uses: ' + action + (pin ? '@' + pin.sha + ' # ' + pin.ref : ' # The newest version is looked up when you add the block.');
  }
  const checkout = (p: AnyProps): string => step('Check out', { uses: uses(p, 'actions/checkout'), with: [['persist-credentials', 'false']] });
  // Files saved by a matrix job have a number at the end of their name, and each one gets a folder.
  const download = (p: AnyProps, name: unknown, to: string, x?: StepInfo): string => step('Get the files', {
    uses: uses(p, 'actions/download-artifact'), with: [x?.many ? ['pattern', q(oneLine(name) + '-*')] : ['name', text(name)], ['path', q(to)]],
  });
  const login = (p: AnyProps, registry: string): string => step('Sign in to ' + registry, {
    uses: uses(p, 'docker/login-action'),
    with: registry === GHCR
      ? [['registry', q(GHCR)], ['username', '${{ github.actor }}'], ['password', '${{ github.token }}']]
      : [['username', '${{ vars.' + HUB_USER + ' }}'], ['password', '${{ secrets.' + HUB_TOKEN + ' }}']],
  });
  const packages = (registry: string | undefined, access: 'read' | 'write'): Record<string, 'read' | 'write'> => (registry === HUB ? {} : { packages: access });

  return {
    checkCode: {
      kind: 'step', title: 'Check code', icon: 'lint', job: 'Check code',
      about: 'Runs one check of your code: lint, format or types. The job fails when the check does.',
      fields: [
        { key: 'language', label: 'Language', type: 'select', def: 'node', options: ['node', 'python', 'java', 'go', 'rust'], help: 'It must be set up above this block. Rust needs no setup.' },
        { key: 'check', label: 'Check', type: 'select', def: 'lint', options: ['lint', 'format', 'types'], help: 'lint finds mistakes and bad style. format checks spaces and line breaks. types checks types, or that the code compiles.' },
        { key: 'command', label: 'Command', type: 'area', def: '', help: 'Empty runs the usual one. Your project must have the tool: for example a lint script in package.json.' },
        { key: 'waits', label: 'Publishing waits for this check', type: 'check', def: true },
      ],
      needsCode: true,
      io(p) {
        const l = p.language, tools: TypeName[] = l === 'rust' ? [] : l === 'node' ? ['node', 'deps'] : [l!];
        return { needs: (['code'] as TypeName[]).concat(tools), gives: p.waits ? ['checked'] : [] };
      },
      summary(p) { return oneLine(checkCmd(p)); },
      step(p) { return step(CHECK_NAMES[p.check!] ?? 'Check code', { run: checkCmd(p) }); },
    },
    matrix: {
      kind: 'step', title: 'Run on many versions', icon: 'grid',
      about: 'Runs its whole job once for each version and system you pick. A block after the job waits for all of them.',
      fields: [
        { key: 'matrixLang', label: 'Versions of', type: 'select', def: 'node', options: ['node', 'python', 'java', 'go', 'none'], help: 'The set-up block of this language in the same job gets each version.' },
        { key: 'versions', label: 'Versions', type: 'text', def: '22, 24', help: 'Comma-separated.', only: { key: 'matrixLang', is: ['node', 'python', 'java', 'go'] } },
        { key: 'onWindows', label: 'Also on Windows', type: 'check', def: false },
        { key: 'onMac', label: 'Also on macOS', type: 'check', def: false },
        { key: 'stopEarly', label: 'Stop the others when one fails', type: 'check', def: true },
      ],
      io() { return { needs: [], gives: [] }; },
      summary(p) {
        const v = versionsOf(p), s = systemsOf(p);
        return [v.length ? p.matrixLang + ' ' + v.join(', ') : '', s.length ? s.length + ' systems' : ''].filter(Boolean).join(' · ') || 'nothing picked';
      },
      doesWork() { return false; },
      step() { return ''; },
    },
    services: {
      kind: 'step', title: 'Database for tests', icon: 'db',
      about: 'Starts an empty Postgres, MySQL or Redis next to the job. The steps begin when it is ready.',
      fields: [
        { key: 'service', label: 'Database', type: 'select', def: 'Postgres', options: ['Postgres', 'MySQL', 'Redis'] },
        { key: 'pgVersion', label: 'Version', type: 'text', def: '18', only: { key: 'service', is: ['Postgres'] } },
        { key: 'mysqlVersion', label: 'Version', type: 'text', def: '8.4', only: { key: 'service', is: ['MySQL'] } },
        { key: 'redisVersion', label: 'Version', type: 'text', def: '8', only: { key: 'service', is: ['Redis'] } },
        { key: 'envName', label: 'Name of the variable with its address', type: 'text', def: '', help: 'Your tests read the address from it. Empty means DATABASE_URL, or REDIS_URL for Redis.' },
      ],
      io() { return { needs: [], gives: [] }; },
      summary(p) { return p.service + ' ' + serviceVersion(p); },
      doesWork() { return false; },
      step() { return ''; },
    },
    depReview: {
      kind: 'step', title: 'Check new packages', icon: 'shield', solo: true, job: 'Check new packages',
      about: 'On a pull request, stops new packages that have a known security problem.',
      fields: [{ key: 'severity', label: 'Fail from', type: 'select', def: 'high', options: ['low', 'moderate', 'high', 'critical'], help: 'Problems of this level and above stop the job.' }],
      needsCode: true,
      io() { return { needs: [], gives: [] }; },
      summary(p) { return 'fails from ' + p.severity; },
      // The step has the if: line and not the job: a skipped job would skip every job after it.
      step(p) {
        return steps(checkout(p), step('Check new packages', { cond: "github.event_name == 'pull_request'", uses: uses(p, 'actions/dependency-review-action'), with: [['fail-on-severity', text(p.severity)]] }));
      },
    },
    codeScan: {
      kind: 'step', title: 'Scan code', icon: 'scan', solo: true, job: 'Scan code', minutes: 60,
      about: 'Looks for security mistakes in your code with CodeQL. The results show in the Security tab of the repo. It does not stop the run when it finds one.',
      fields: [{ key: 'scanLang', label: 'Language', type: 'select', def: 'javascript-typescript', options: ['javascript-typescript', 'python', 'go', 'java-kotlin', 'csharp', 'ruby', 'rust', 'c-cpp', 'actions'], help: 'One language. Add another block for a second one. actions checks your workflow files.' }],
      needsCode: true,
      perms() { return { 'security-events': 'write', actions: 'read' }; },
      io() { return { needs: [], gives: [] }; },
      summary(p) { return 'CodeQL, ' + p.scanLang; },
      step(p) {
        return steps(checkout(p),
          step('Start CodeQL', { uses: uses(p, 'github/codeql-action/init'), with: [['languages', text(p.scanLang)], ['build-mode', p.scanLang === 'go' ? "'autobuild'" : "'none'"]] }),
          step('Scan the code', { uses: uses(p, 'github/codeql-action/analyze'), with: [['category', q('/language:' + oneLine(p.scanLang))]] }));
      },
    },
    saveFiles: {
      kind: 'step', title: 'Save files', icon: 'save',
      about: 'Saves files of this job on GitHub, so a later job can use them. A new job starts with none of your files.',
      fields: [
        { key: 'artifact', label: 'Name', type: 'text', def: ARTIFACT, help: 'Later blocks ask for the files by this name.' },
        { key: 'path', label: 'Files or folder', type: 'area', def: 'dist/', help: 'One on each line. Anyone who can read your repo can download them, so save no secrets.' },
        { key: 'days', label: 'Keep for how many days', type: 'text', def: '7', help: 'From 1 to 90.' },
      ],
      needsCode: true,
      io() { return { needs: ['code'], gives: ['files'] }; },
      summary(p) { return oneLine(p.artifact); },
      step(p, x) {
        return step('Save files', {
          uses: uses(p, 'actions/upload-artifact'),
          with: [['name', q(oneLine(p.artifact) + (x?.inMatrix ? '-${{ strategy.job-index }}' : ''))], ['path', yamlValue(p.path, 4)], ['if-no-files-found', 'error'], ['retention-days', q(oneLine(p.days))]],
        });
      },
    },
    getFiles: {
      kind: 'step', title: 'Get files', icon: 'load',
      about: 'Gets files that Save files kept in a job above.',
      fields: [artifactField('The name in the Save files block.'), { key: 'path', label: 'Put them in this folder', type: 'text', def: 'dist' }],
      io() { return { needs: ['files'], gives: [] }; },
      doesWork() { return false; },
      summary(p) { return oneLine(p.artifact); },
      step(p, x) { return download(p, p.artifact, oneLine(p.path) || '.', x); },
    },
    cache: {
      kind: 'step', title: 'Cache', icon: 'cache',
      about: 'Keeps downloaded packages for the next run, so it is faster. Put it above the step that installs them.',
      fields: [
        { key: 'cacheFor', label: 'Packages of', type: 'select', def: 'npm', options: [...Object.keys(CACHES), OWN] },
        { key: 'cachePath', label: 'Folders', type: 'area', def: '', help: 'One on each line. Keep no secrets in them.', only: { key: 'cacheFor', is: [OWN] } },
        { key: 'cacheKey', label: 'Key', type: 'text', def: '', help: "A new key makes a new cache, for example ${{ runner.os }}-${{ hashFiles('**/my.lock') }}.", only: { key: 'cacheFor', is: [OWN] } },
      ],
      io() { return { needs: ['code'], gives: [] }; },
      doesWork() { return false; },
      summary(p) { return p.cacheFor!; },
      step(p) {
        const c = CACHES[p.cacheFor!], start = '${{ runner.os }}-' + p.cacheFor + '-';
        return step('Cache packages', {
          uses: uses(p, 'actions/cache'),
          with: c ? [['path', yamlValue(c.paths, 4)], ['key', start + '${{ hashFiles(' + c.files + ') }}'], ['restore-keys', start]] : [['path', yamlValue(p.cachePath, 4)], ['key', text(p.cacheKey)]],
        });
      },
    },
    githubRelease: {
      kind: 'step', title: 'Make a GitHub release', icon: 'tag', solo: true, ships: true, job: 'GitHub release',
      about: 'Makes a release page with notes from your pull requests. When the release is already there, it changes nothing.',
      fields: [
        { key: 'tagFrom', label: 'Tag', type: 'select', def: PUSHED_TAG, options: [PUSHED_TAG, PACKAGE_JSON, VERSION_FILE, TYPED_TAG], help: 'A version from a file gets a v in front. GitHub makes the tag when it is not there.' },
        { key: 'tag', label: 'Tag name', type: 'text', def: '', only: { key: 'tagFrom', is: [TYPED_TAG] } },
        { key: 'attach', label: 'Add these saved files', type: 'text', def: '', help: 'The name in a Save files block above. Empty adds none.' },
        { key: 'draft', label: 'Only a draft, I publish it myself', type: 'check', def: false },
      ],
      needsCode: true,
      perms() { return { contents: 'write' }; },
      cond(p) { return p.tagFrom === PUSHED_TAG ? 'tag' : 'main'; },
      io(p) { return { needs: oneLine(p.attach) ? ['files'] : [], gives: [] }; },
      summary(p) { return p.tagFrom === TYPED_TAG ? oneLine(p.tag) || 'no tag yet' : p.tagFrom!; },
      step(p, x) {
        const file = p.tagFrom === PACKAGE_JSON || p.tagFrom === VERSION_FILE, files = !!oneLine(p.attach);
        const tag: Pairs = file ? [] : [['TAG', p.tagFrom === TYPED_TAG ? text(p.tag) : '${{ github.ref_name }}']];
        const run = [
          ...(p.tagFrom === PACKAGE_JSON ? ['TAG="v$(jq -er .version package.json)"'] : []),
          ...(p.tagFrom === VERSION_FILE ? ['TAG="v$(head -n 1 VERSION | tr -d \'[:space:]\')"', 'if [ "$TAG" = v ]; then echo "::error::The VERSION file is empty."; exit 1; fi'] : []),
          'draft=$(gh release view "$TAG" --json isDraft --jq .isDraft 2> /dev/null || true)',
          ...(p.draft ? [
            // gh keeps a draft when it could not send all its files.
            ...(files ? ['if [ "$draft" = true ] && [ "$(gh release view "$TAG" --json assets --jq \'.assets | length\')" != "$(find release-files -type f | wc -l)" ]; then',
              '  echo "::error::The draft release $TAG does not have the same number of files as this run. Delete it, then run this again."', '  exit 1', 'fi'] : []),
            'if [ -n "$draft" ]; then'] : ['if [ "$draft" = true ]; then',
            '  echo "::error::There is a draft release $TAG. Publish it or delete it, then run this again."', '  exit 1', 'elif [ "$draft" = false ]; then']),
          '  echo "The release $TAG is already there. Nothing changed."', '  exit 0', 'fi',
          // The files are of this commit, so they do not go to a tag of another one.
          ...(files && p.tagFrom !== PUSHED_TAG ? ['# This stops when GitHub does not answer.', 'tags=$(gh api "repos/$GH_REPO/git/matching-refs/tags/$TAG" --jq \'.[].ref\')',
            'if grep -qxF "refs/tags/$TAG" <<< "$tags"; then', '  at=$(gh api "repos/$GH_REPO/commits/tags/$TAG" --jq .sha)', '  if [ "$at" != "$GITHUB_SHA" ]; then',
            '    echo "::error::The tag $TAG is already there, on another commit. Pick a new version."', '    exit 1', '  fi', 'fi'] : []),
          'args=(--title "$TAG" --generate-notes' + (p.draft ? ' --draft' : '') + (p.tagFrom === PUSHED_TAG ? ' --verify-tag)' : ' --target "$GITHUB_SHA")'),
          '# A tag with a - in it, such as v2.0.0-beta.1, is a test version.',
          'case "$TAG" in *-*) args+=(--prerelease) ;; esac',
          ...(files ? ["while IFS= read -r -d '' file; do args+=(\"$file\"); done < <(find release-files -type f -print0)"] : []),
          'gh release create "$TAG" "${args[@]}"',
        ];
        return steps(file && checkout(p), files && download(p, p.attach, 'release-files', x), step('Make the release', { env: [...GH, ...tag], run: run.join('\n') }));
      },
    },
    releasePr: {
      kind: 'step', title: 'Release pull request', icon: 'merge', solo: true, job: 'Release pull request',
      about: 'Keeps one pull request with the next version and the changelog, made from your commit messages. Merge it, and it makes the tag and the GitHub release. For commits like "fix: ..." and "feat: ...".',
      fields: [
        { key: 'releaseType', label: 'Kind of project', type: 'select', def: 'simple', options: ['simple', 'node', 'python', 'java', 'maven', 'go', 'rust', 'ruby', 'php', 'helm', 'terraform-module'], help: 'It says which file holds the version. simple uses version.txt.' },
        { key: 'storedAs', label: 'Name of the secret with your own token', type: 'text', def: '', help: 'Optional. Only the name, never the token. Without it, checks do not start on the pull request.' },
      ],
      needsCode: true,
      perms() { return { contents: 'write', issues: 'write', 'pull-requests': 'write' }; },
      cond() { return 'main'; },
      io() { return { needs: [], gives: [] }; },
      summary(p) { return p.releaseType!; },
      step(p) {
        return step('Open or update the release pull request', {
          uses: uses(p, 'googleapis/release-please-action'),
          with: [['release-type', text(p.releaseType)], ...(oneLine(p.storedAs) ? [['token', '${{ secrets.' + secretName(p.storedAs) + ' }}'] as const] : [])],
        });
      },
    },
    attest: {
      kind: 'step', title: 'Sign saved files', icon: 'seal', solo: true, job: 'Sign files',
      about: 'Signs a record that says which repo, commit and workflow made your files. People check it with gh attestation verify.',
      fields: [artifactField('The name in the Save files block. Every file in it is signed.'), { key: 'sbom', label: 'Also sign a list of the packages in your code (SBOM)', type: 'check', def: false }],
      needsCode: true,
      perms() { return { 'id-token': 'write', attestations: 'write' }; },
      cond() { return 'noPR'; },
      io() { return { needs: ['files'], gives: [] }; },
      summary(p) { return oneLine(p.artifact) + (p.sbom ? ' + SBOM' : ''); },
      step(p, x) {
        const subject = ['subject-path', "'signed-files/**'"] as const;
        return steps(
          !!p.sbom && checkout(p),
          !!p.sbom && step('List the packages', { uses: uses(p, 'anchore/sbom-action'), with: [['path', "'.'"], ['format', 'spdx-json'], ['output-file', 'sbom.spdx.json'], ['upload-artifact', 'false'], ['upload-release-assets', 'false']] }),
          download(p, p.artifact, 'signed-files', x),
          step('Sign where the files come from', { uses: uses(p, 'actions/attest'), with: [subject] }),
          !!p.sbom && step('Sign the list of packages', { uses: uses(p, 'actions/attest'), with: [subject, ['sbom-path', 'sbom.spdx.json']] }));
      },
    },
    buildImage: {
      kind: 'step', title: 'Build and push image', icon: 'image', solo: true, ships: true, job: 'Build image', minutes: 45,
      about: 'Builds a container image from your Dockerfile and pushes it. The tag is the commit. On a pushed Git tag the image gets that tag too, and the job stops when the registry has it already.',
      fields: [
        { key: 'registry', label: 'Registry', type: 'select', def: GHCR, options: [GHCR, HUB], help: 'ghcr.io is GitHub\u2019s own and needs no secret. docker.io is Docker Hub.' },
        { key: 'imageName', label: 'Image name', type: 'text', def: '', help: 'Like owner/name. Empty uses the name of your repo.' },
        { key: 'context', label: 'Folder to build', type: 'text', def: '.' },
        { key: 'dockerfile', label: 'Dockerfile', type: 'text', def: '', help: 'Empty uses the Dockerfile in that folder. Copy no secrets into the image: everyone who can pull it can read them.' },
        { key: 'latest', label: 'Also move the tag latest, on your default branch', type: 'check', def: false, help: 'latest is always the last image that was built. Running an old commit again moves it back.' },
      ],
      needsCode: true,
      perms(p) { return packages(p.registry, 'write'); },
      cond() { return 'noPR'; },
      outputs: { name: '${{ steps.name.outputs.name }}', digest: '${{ steps.build.outputs.digest }}' },
      io() { return { needs: [], gives: ['image'] }; },
      summary(p) { return p.registry + (oneLine(p.imageName) ? '/' + oneLine(p.imageName) : ''); },
      step(p) {
        const run = [
          '# Image names have only small letters.', 'name="$REGISTRY/${IMAGE,,}"', 'tags="$name:sha-$GITHUB_SHA"',
          '# On a pushed tag the image gets that tag too.',
          'if [ "$GITHUB_REF_TYPE" = tag ]; then', '  version="$name:${GITHUB_REF_NAME//[^A-Za-z0-9_.-]/-}"', '  tags="$tags,$version"', '  echo "version=$version" >> "$GITHUB_OUTPUT"', 'fi',
          ...(p.latest ? ['if [ "$GITHUB_REF" = "refs/heads/$DEFAULT_BRANCH" ]; then tags="$tags,$name:latest"; fi'] : []),
          'echo "name=$name" >> "$GITHUB_OUTPUT"', 'echo "tags=$tags" >> "$GITHUB_OUTPUT"',
        ];
        return steps(checkout(p),
          step('Pick the name and tags', {
            id: 'name', env: [['REGISTRY', q(p.registry)], ['IMAGE', oneLine(p.imageName) ? text(p.imageName) : '${{ github.repository }}'], ...(p.latest ? [['DEFAULT_BRANCH', '${{ github.event.repository.default_branch }}'] as const] : [])], run: run.join('\n'),
          }),
          login(p, p.registry!),
          // No cache in a job that publishes.
          step('Set up Docker Buildx', { uses: uses(p, 'docker/setup-buildx-action'), with: [['cache-binary', 'false']] }),
          step('Do not replace a version', {
            cond: "github.ref_type == 'tag'", env: [['VERSION', '${{ steps.name.outputs.version }}']],
            // denied: there is no such image yet, or this job may not use it, and then the push fails too.
            run: ['if answer=$(docker buildx imagetools inspect "$VERSION" 2>&1); then', '  echo "::error::$VERSION is already there. Use a new Git tag. To run only the jobs that failed, use Re-run failed jobs."', '  exit 1', 'fi',
              'case "$answer" in', '  *": not found"* | *": 403 Forbidden"* | *"pull access denied"*) echo "$VERSION is not there yet." ;;',
              '  *)', '    echo "$answer"', '    echo "::error::The registry did not say if $VERSION is there, so nothing was built. Run this job again."', '    exit 1', '    ;;', 'esac'].join('\n'),
          }),
          step('Build and push', {
            id: 'build', uses: uses(p, 'docker/build-push-action'),
            with: [['context', q(oneLine(p.context) || '.')], ...(oneLine(p.dockerfile) ? [['file', text(p.dockerfile)] as const] : []), ['push', 'true'], ['tags', '${{ steps.name.outputs.tags }}'],
              ['labels', '|\n' + pad('org.opencontainers.image.source=${{ github.server_url }}/${{ github.repository }}\norg.opencontainers.image.revision=${{ github.sha }}', 6)]],
          }));
      },
    },
    scanImage: {
      kind: 'step', title: 'Scan the image', icon: 'scan', solo: true, job: 'Scan image',
      about: 'Looks for known security problems in the image built above. The job fails when it finds one that has a fix.',
      fields: [{ key: 'cutoff', label: 'Fail from', type: 'select', def: 'high', options: ['low', 'medium', 'high', 'critical'], help: 'Problems of this level and above stop the job.' }],
      needsCode: true,
      perms(p) { return packages(p.registry, 'read'); },
      cond() { return 'noPR'; },
      io() { return { needs: ['image'], gives: ['checked'] }; },
      summary(p) { return 'fails from ' + p.cutoff; },
      step(p, x) {
        return steps(login(p, x?.image?.registry ?? GHCR), step('Scan the image', {
          uses: uses(p, 'anchore/scan-action'),
          with: [['image', x?.image?.ref ?? "''"], ['severity-cutoff', text(p.cutoff)], ['only-fixed', 'true'], ['output-format', 'table']],
        }));
      },
    },
    signImage: {
      kind: 'step', title: 'Sign the image', icon: 'seal', solo: true, ships: true, job: 'Sign image',
      about: 'Signs the exact image built above with cosign, without a key you must keep. The name of the workflow goes in a public log.',
      fields: [],
      needsCode: true,
      perms(p) { return { ...packages(p.registry, 'write'), 'id-token': 'write' }; },
      cond() { return 'noPR'; },
      io() { return { needs: ['image'], gives: [] }; },
      summary() { return 'cosign, by digest'; },
      step(p, x) {
        return steps(login(p, x?.image?.registry ?? GHCR), step('Install cosign', { uses: uses(p, 'sigstore/cosign-installer') }),
          step('Sign the image', { env: [['IMAGE', x?.image?.ref ?? "''"]], run: 'cosign sign --yes "$IMAGE"' }));
      },
    },
    deployPages: {
      kind: 'step', title: 'Deploy to GitHub Pages', icon: 'globe', solo: true, ships: true, job: 'Deploy to Pages',
      about: 'Puts a saved folder on GitHub Pages. Its first page must be index.html.',
      fields: [artifactField('The name in the Save files block. Save the built site there, not your whole repo.')],
      needsCode: true,
      perms() { return { pages: 'write', 'id-token': 'write' }; },
      cond() { return 'main'; },
      io() { return { needs: ['files'], gives: [] }; },
      summary(p) { return oneLine(p.artifact); },
      step(p, x) {
        const name = 'github-pages-${{ github.run_attempt }}';
        return steps(download(p, p.artifact, 'site', x),
          step('Check the folder', { run: 'if [ ! -f site/index.html ]; then\n  echo "::error::There is no index.html at the top of the saved files. Check the folder in Save files."\n  exit 1\nfi' }),
          // The number of the try is in the name: a second try finds only its own files.
          step('Pack the site', { uses: uses(p, 'actions/upload-pages-artifact'), with: [['name', name], ['path', 'site']] }),
          step('Deploy', { id: 'deployment', uses: uses(p, 'actions/deploy-pages'), with: [['artifact_name', name]] }));
      },
    },
    cloudLogin: {
      kind: 'step', title: 'Sign in to a cloud', icon: 'cloud', opens: true, job: 'Deploy',
      about: 'Starts a new job with your code, signed in to AWS, Google Cloud or Azure without a stored key. Put your deploy commands after it.',
      fields: [
        { key: 'cloud', label: 'Cloud', type: 'select', def: 'AWS', options: ['AWS', 'Google Cloud', 'Azure'] },
        { key: 'role', label: 'Role to use (ARN)', type: 'text', def: '', help: 'Like arn:aws:iam::123456789012:role/deploy. It is not a secret.', only: { key: 'cloud', is: ['AWS'] } },
        { key: 'region', label: 'Region', type: 'text', def: '', help: 'Like eu-west-1.', only: { key: 'cloud', is: ['AWS'] } },
        { key: 'provider', label: 'Workload identity provider', type: 'text', def: '', help: 'Like projects/123/locations/global/workloadIdentityPools/github/providers/my-repo.', only: { key: 'cloud', is: ['Google Cloud'] } },
        { key: 'account', label: 'Service account', type: 'text', def: '', help: 'Like deploy@my-project.iam.gserviceaccount.com.', only: { key: 'cloud', is: ['Google Cloud'] } },
        { key: 'clientId', label: 'Client id', type: 'text', def: '', only: { key: 'cloud', is: ['Azure'] } },
        { key: 'tenantId', label: 'Tenant id', type: 'text', def: '', only: { key: 'cloud', is: ['Azure'] } },
        { key: 'subscription', label: 'Subscription id', type: 'text', def: '', help: 'These ids are not secrets.', only: { key: 'cloud', is: ['Azure'] } },
      ],
      doesWork() { return false; },
      perms() { return { 'id-token': 'write' }; },
      cond() { return 'noPR'; },
      io() { return { needs: [], gives: ['code', 'cloud'] }; },
      summary(p) { return p.cloud!; },
      step(p) {
        const [action, inputs]: [string, Pairs] = p.cloud === 'Azure' ? ['azure/login', [['client-id', text(p.clientId)], ['tenant-id', text(p.tenantId)], ['subscription-id', text(p.subscription)]]]
          : p.cloud === 'Google Cloud' ? ['google-github-actions/auth', [['workload_identity_provider', text(p.provider)], ['service_account', text(p.account)]]]
            : ['aws-actions/configure-aws-credentials', [['role-to-assume', text(p.role)], ['aws-region', text(p.region)]]];
        // The code first: a checkout after it would delete the file with the Google sign-in.
        return steps(checkout(p), step('Sign in to ' + p.cloud, { uses: uses(p, action), with: inputs }));
      },
    },
    notify: {
      kind: 'step', title: 'Tell me when it fails', icon: 'bell', solo: true, job: 'Tell about a failure',
      about: 'Sends a message when a block above it failed. Put it last. It stays silent on pull requests.',
      fields: [
        { key: 'tell', label: 'Where', type: 'select', def: ISSUE, options: [ISSUE, SLACK], help: 'The issue needs no secret. While it is open, new failures become comments on it.' },
        { key: 'storedAs', label: 'Name of the secret with the Slack webhook', type: 'text', def: 'SLACK_WEBHOOK_URL', help: 'Only the name. Save the address of the webhook as a secret on GitHub.', only: { key: 'tell', is: [SLACK] } },
      ],
      needsCode: true,
      perms(p): Record<string, 'read' | 'write'> { return p.tell === SLACK ? {} : { issues: 'write' }; },
      cond() { return 'failure'; },
      io() { return { needs: [], gives: [] }; },
      summary(p) { return p.tell!; },
      step(p) {
        if (p.tell === SLACK) {
          return step('Send a message to Slack', {
            uses: uses(p, 'slackapi/slack-github-action'),
            with: [['errors', 'true'], ['webhook', '${{ secrets.' + secretName(p.storedAs) + ' }}'], ['webhook-type', 'incoming-webhook'],
              ['payload', '|\n' + pad('text: "A run failed in ${{ github.repository }}: ' + RUN_URL + '"', 6)]],
          });
        }
        return step('Open an issue', {
          env: [...GH, ['TITLE', "${{ format('The workflow {0} failed', github.workflow) }}"], ['RUN_URL', RUN_URL]],
          run: ['number=$(gh issue list --state open --limit 200 --json number,title --jq \'map(select(.title == env.TITLE))[0].number // empty\')',
            'if [ -n "$number" ]; then', '  gh issue comment "$number" --body "It failed again: $RUN_URL"', 'else', '  gh issue create --title "$TITLE" --body "The run: $RUN_URL"', 'fi'].join('\n'),
        });
      },
    },
    dependabot: {
      kind: 'file', title: 'Dependabot file', icon: 'refresh',
      about: 'A file that asks GitHub to open pull requests with new versions of your actions and packages. It is not part of the run, so it is joined to nothing.',
      fields: [
        { key: 'interval', label: 'How often', type: 'select', def: 'weekly', options: ['daily', 'weekly', 'monthly'] },
        { key: 'packages', label: 'Also update the packages of the languages in this workflow', type: 'check', def: true },
        { key: 'grouped', label: 'Put all updates of one kind in one pull request', type: 'check', def: true },
      ],
      io() { return { needs: [], gives: [] }; },
      summary(p) { return p.interval!; },
    },
  };
}

// Settings without the versions that were looked up.
export function withoutPins(props: GraphNode['props']): GraphNode['props'] {
  if (!props || typeof props !== 'object' || !('pins' in props)) return props;
  const { pins: _, ...rest } = props as Record<string, unknown>;
  return rest;
}

// A name for ${{ secrets.NAME }}. A wrong one is an error in more-checks.ts, and is not written.
export function secretOk(name: unknown): boolean { return /^(?!GITHUB_)[A-Z_][A-Z0-9_]{0,99}$/i.test(oneLine(name)); }
function secretName(name: unknown): string { return secretOk(name) ? oneLine(name) : 'NAME'; }

// The settings a new block starts with. lang: the language of its job. saved: the name of the
// Save files block above it, or ''.
export function moreNewProps(type: MoreType, lang: Lang, saved: string): Record<string, unknown> {
  const setup = Object.hasOwn(MATRIX_KEY, lang) ? lang : 'none';
  const VERSIONS: Readonly<Record<string, string>> = { node: '22, 24', python: '3.12, 3.13', java: '21, 25', go: 'oldstable, stable' };
  switch (type) {
    case 'checkCode': return { language: lang };
    case 'matrix': return { matrixLang: setup, ...(VERSIONS[setup] ? { versions: VERSIONS[setup] } : { onWindows: true }) };
    case 'cache': return { cacheFor: CACHE_OF[lang] };
    case 'codeScan': return { scanLang: SCAN_OF[lang] };
    case 'getFiles': case 'attest': case 'deployPages': return saved ? { artifact: saved } : {};
    default: return {};
  }
}
