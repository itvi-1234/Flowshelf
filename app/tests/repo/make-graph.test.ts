// The blocks made for a repo: they have no errors, and their files pass actionlint ($ACTIONLINT or
// the PATH; without it that part is skipped and said so).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from '../harness.ts';
import { makeBuilder } from '../core/guide-files.ts';
import type { LoadedAction } from '../../src/builder/ui/action-load.ts';
import { firstParts, makeGraph, partsOf, wantsPnpm } from '../../src/builder/repo/make-graph.ts';
import type { ChoiceId } from '../../src/builder/repo/make-graph.ts';
import { readRepo } from '../../src/builder/repo/read-repo.ts';
import { fakeNet, pkg } from './fake.ts';
import type { Fake } from './fake.ts';

const B = makeBuilder();
const PNPM: LoadedAction = {
  action: 'pnpm/action-setup', ref: 'v1.0.0', sha: '0123456789abcdef0123456789abcdef01234567',
  meta: { name: 'Setup pnpm', description: '', using: 'node24', inputs: { version: { description: '', required: false, default: '', deprecated: '' }, run_install: { description: '', required: false, default: '', deprecated: '' } }, outputs: {} },
};
let said = false;
function lint(files: Array<{ path: string; text: string }>): string {
  const bin = process.env.ACTIONLINT || 'actionlint';
  try { execFileSync(bin, ['-version'], { stdio: 'ignore' }); } catch { if (!said) console.log('actionlint not found: the files are not linted'); said = true; return ''; }
  const dir = mkdtempSync(join(tmpdir(), 'shipblocks-repo-'));
  try {
    const paths = files.filter((f) => f.path.endsWith('.yml')).map((f) => { const p = join(dir, f.path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, f.text); return p; });
    try { execFileSync(bin, ['-no-color', '-oneline', ...paths], { cwd: dir, stdio: 'pipe' }); return ''; } catch (e) { return String((e as { stdout?: unknown }).stdout || e); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
async function make(f: Fake, choice: ChoiceId = 'tests', o: { parts?: string[]; pnpm?: LoadedAction | null; build?: boolean } = {}) {
  const facts = await readRepo({ owner: 'ann', repo: 'tool' }, { fetch: fakeNet(f).fetch, keep: new Map() }), parts = partsOf(facts);
  const made = makeGraph(B, facts, { choice, parts: o.parts ?? firstParts(parts), build: o.build ?? true, pnpm: o.pnpm ?? null }), r = B.compile(made.graph);
  assert.deepEqual(r.problems.filter((p) => p.level !== 'info'), []);
  assert.equal(lint(r.files), '');
  return { ...made, facts, parts, yaml: r.files[0]!.text, path: r.files[0]!.path, types: made.graph.nodes.map((n) => n.type).join(' '), r };
}
const NODE = { name: 'tool', version: '1.0.0', scripts: { test: 'x', build: 'y' }, devDependencies: { a: '1' } };

test('npm: the usual blocks, with the branch and the version', async () => {
  const m = await make({ files: { 'package.json': pkg({ ...NODE, engines: { node: '^22' } }), 'package-lock.json': '{}' }, branch: 'develop' });
  assert.equal(m.types, 'start checkout setupNode npmCi runCommand runTests');
  assert.match(m.yaml, /branches: \['develop'\]/);
  assert.match(m.yaml, /node-version: '22'/);
  assert.equal((await make({ files: { 'package.json': pkg(NODE), 'package-lock.json': '{}' } }, 'tests', { build: false })).types, 'start checkout setupNode npmCi runTests');
});
test('tests and npm, and only npm: the npm block comes last', async () => {
  const files = { 'package.json': pkg(NODE), 'package-lock.json': '{}' };
  assert.equal((await make({ files }, 'test-npmPublish')).types, 'start checkout setupNode npmCi runCommand runTests npmPublish');
  assert.equal((await make({ files }, 'npmPublish')).types, 'start npmPublish');
});
test('a file name that is taken gets a number', async () => {
  const m = await make({ files: { 'package.json': pkg(NODE), 'package-lock.json': '{}', '.github/workflows/test.yml': '', '.github/workflows/Test-2.yml': '' } });
  assert.equal(m.path, '.github/workflows/test-3.yml');
});
test('pnpm: its action, or commands when that is not loaded', async () => {
  const files = { 'package.json': pkg(NODE), 'pnpm-lock.yaml': "lockfileVersion: '6.0'\n" };
  const m = await make({ files }, 'tests', { pnpm: PNPM });
  assert.ok(wantsPnpm(m.facts, m.parts));
  assert.equal(m.types, 'start checkout setupNode useAction runCommand runTests');
  assert.match(m.yaml, /pnpm\/action-setup@0123456789abcdef0123456789abcdef01234567 # v1\.0\.0\n {8}with:\n {10}version: '8'\n {10}run_install: 'true'/);
  const named = await make({ files: { ...files, 'package.json': pkg({ ...NODE, packageManager: 'pnpm@9.1.0+sha512.abc' }) } }, 'tests', { pnpm: PNPM });
  assert.doesNotMatch(named.yaml, / version:/);
  assert.match((await make({ files })).yaml, /npm install --global 'pnpm@8'\n +pnpm install --frozen-lockfile[^]*pnpm test/);
});
test('yarn, bun and no lock file', async () => {
  const yaml = async (files: Record<string, string>, more = {}): Promise<string> => (await make({ files: { 'package.json': pkg({ ...NODE, ...more }), ...files } })).yaml;
  const one = await yaml({ 'yarn.lock': '# THIS IS\n# yarn lockfile v1\n' });
  assert.match(one, /yarn install --frozen-lockfile[^]*yarn run build[^]*yarn test/);
  assert.doesNotMatch(one, /corepack/);
  assert.match(await yaml({ 'yarn.lock': '__metadata:\n' }, { packageManager: 'yarn@4.5.0' }), /corepack enable\n +yarn install --immutable/);
  assert.doesNotMatch(await yaml({ 'yarn.lock': '__metadata:\n', '.yarnrc.yml': 'yarnPath: .yarn/x.cjs\n' }), /corepack/);
  assert.match(await yaml({ 'bun.lock': '' }), /bun install --frozen-lockfile[^]*bun run test/);
  assert.match(await yaml({}), /run: \|\n +npm install\n/);
});
test('folders: only the ones the user ticks', async () => {
  const f: Fake = { files: { 'package.json': pkg({ private: true, scripts: { build: 'b' } }), 'package-lock.json': '{}', 'packages/a/package.json': pkg(NODE), 'packages/b/package.json': pkg(NODE), 'site/package.json': pkg(NODE), 'site/yarn.lock': '# yarn lockfile v1' } };
  const m = await make(f, 'tests', { parts: ['node:packages/a', 'node:site'] });
  assert.match(m.yaml, /cd packages\/a\n +npm test/);
  assert.match(m.yaml, /cd site\n +yarn install --frozen-lockfile/);
  assert.match(m.yaml, /cd site\n +yarn test/);
  assert.doesNotMatch(m.yaml, /packages\/b/);
});
test('Python: pip, uv, poetry and tox', async () => {
  const yaml = async (files: Record<string, string>): Promise<string> => (await make({ files })).yaml;
  const base = '[build-system]\nrequires = []\n[project]\nname = "x"\nrequires-python = ">=3.9,<3.13"\n';
  assert.match(await yaml({ 'pyproject.toml': base + '[project.optional-dependencies]\ndev = ["ruff", "pytest>=8"]\n' }), /python-version: '3\.12'[^]*pip install -e '\.\[dev\]'\n[^]*python -m pytest/);
  assert.match(await yaml({ 'pyproject.toml': base, 'tests/test_x.py': '' }), /pip install -e \.\n +python -m pip install pytest/);
  assert.match(await yaml({ 'pyproject.toml': base + '[dependency-groups]\ntest = ["pytest"]\n', 'uv.lock': '' }), /uv sync --locked --group test\n[^]*uv run --no-sync pytest/);
  assert.match(await yaml({ 'pyproject.toml': '[tool.poetry.group.dev.dependencies]\npytest = "^8"\n', 'poetry.lock': '' }), /poetry install\n[^]*poetry run pytest/);
  assert.match(await yaml({ 'setup.py': '', 'tox.ini': '[tox]\nenvlist = py\n' }), /pip install tox\n[^]*python -m tox -e py/);
  assert.match(await yaml({ 'requirements.txt': 'flask\n', 'tests/test_x.py': '' }), /pip install -r requirements\.txt\n +python -m pip install pytest/);
});
test('Go, Java and Rust, and two languages side by side', async () => {
  assert.match((await make({ files: { 'go.mod': 'module x\n' } })).yaml, /go test \.\/\.\.\./);
  assert.match((await make({ files: { 'srv/go.mod': '' } })).yaml, /cd srv\n +go test/);
  assert.match((await make({ files: { 'pom.xml': '<release>25</release>', mvnw: '' }, runs: ['mvnw'] })).yaml, /java-version: '25'[^]*\.\/mvnw -B test/);
  assert.match((await make({ files: { 'build.gradle.kts': '' } })).yaml, /gradle test/);
  const rust = await make({ files: { 'Cargo.toml': '' } });
  assert.equal(rust.types, 'start checkout runTests');
  assert.match(rust.yaml, /cargo test/);
  assert.match((await make({ files: { 'rs/Cargo.toml': '' } })).yaml, /cd rs\n +cargo test/);
  const m = await make({ files: { 'package.json': pkg(NODE), 'package-lock.json': '{}', 'pyproject.toml': '[tool.pytest]\n' } }, 'test-npmPublish');
  // Two test jobs, and the npm block counts as one.
  assert.equal(m.r.jobs.length, 3);
});
test('a Rust workspace: the tests of all its crates run', async () => {
  const crate = (name: string, more = ''): string => '[package]\nname = "' + name + '"\nversion = "1.0.0"\ndescription = "x"\nlicense = "MIT"\n' + more;
  const files = { 'Cargo.toml': crate('tool', '[workspace]\nmembers = ["crates/*"]\n'), 'crates/a/Cargo.toml': crate('tool-a') };
  assert.match((await make({ files }, 'test-cratesPublish')).yaml, /run: \|\n +cargo test --workspace\n/);
  assert.match((await make({ files: { 'rs/Cargo.toml': files['Cargo.toml'], 'rs/crates/a/Cargo.toml': files['crates/a/Cargo.toml'] } })).yaml, /cd rs\n +cargo test --workspace\n/);
  assert.doesNotMatch((await make({ files: { 'Cargo.toml': crate('tool') } })).yaml, /--workspace/);
});
test('tests that are a plain command still count as tests', async () => {
  const m = await make({ files: { 'package.json': pkg({ name: 'tool', version: '1.0.0', scripts: { unit: 'x' } }), 'yarn.lock': '# yarn lockfile v1\n' } }, 'test-npmPublish');
  assert.equal(m.types, 'start checkout setupNode runCommand runCommand npmPublish');
  assert.equal((m.graph.nodes[4]!.props as { isTest?: boolean }).isTest, true);
  assert.match(m.yaml, /npm-build:[^]*?needs: \[?test/);
});
test('the default branch is kept in the Start block, and is in Branches', async () => {
  const start = async (branch: string) => (await make({ files: { 'go.mod': '' }, branch })).graph.nodes[0]!.props as { branches: string; defaultBranch: string };
  for (const b of ['trunk', 'release/1.x', 'entwicklung-ü', 'dev+1']) {
    const p = await start(b);
    assert.equal(p.defaultBranch, b);
    assert.equal(p.branches === b, b !== 'dev+1', b);
  }
});
test('an odd branch name stays out of the file', async () => {
  assert.match((await make({ files: { 'go.mod': '' }, branch: 'a,b*' })).yaml, /branches: \['main', 'master'\]/);
});
test('every publish block: alone with the names of its guide, and after the tests', async () => {
  const files: Record<string, string> = {
    'package.json': pkg(NODE), 'package-lock.json': '{}', 'go.mod': 'module github.com/ann/tool\n', 'pom.xml': '<project/>', 'Cargo.toml': '',
    'pyproject.toml': '[project]\nname = "tool"\nversion = "1"\n[tool.pytest]\n',
  };
  for (const r of Object.values(B.PUBLISH)) {
    const alone = await make({ files }, r.type);
    assert.equal(alone.types, 'start ' + r.type);
    assert.equal(alone.path, '.github/workflows/' + r.workflow);
    assert.equal(/^name: '?([^'\n]+)/.exec(alone.yaml)![1], r.title);
    assert.ok(alone.yaml.includes("paths: ['" + r.pushPaths.join("', '") + "']"), r.type);
    const m = await make({ files }, `test-${r.type}`);
    assert.ok(m.types.endsWith(' ' + r.type) && m.types.split(' ').filter((t) => t === 'runTests').length === 5, m.types);
    assert.doesNotMatch(m.yaml, /^    paths:/m);
  }
  assert.doesNotMatch((await make({ files: { ...files, 'pyproject.toml': '[project]\nname = "tool"\ndynamic = ["version"]\n' } }, 'pypiPublish')).yaml, /^    paths:/m);
});
