// PyPI, Maven Central, crates.io and Go: when the guide file would fail in a repo, and what is said first.
import assert from 'node:assert/strict';
import { test } from '../harness.ts';
import { makeBuilder } from '../core/guide-files.ts';
import { readRepo } from '../../src/builder/repo/read-repo.ts';
import { suggest } from '../../src/builder/repo/suggest.ts';
import type { Choice } from '../../src/builder/repo/suggest.ts';
import { fakeNet, pkg } from './fake.ts';
import type { Fake } from './fake.ts';

const { PUBLISH } = makeBuilder();
async function advise(f: Fake) {
  const a = suggest(await readRepo({ owner: 'ann', repo: 'tool' }, { fetch: fakeNet(f).fetch, keep: new Map(), crateGap: 0 }), PUBLISH);
  const by = (id: string): Choice => { const c = a.choices.find((x) => x.id === id); assert.ok(c, id + ' in ' + a.choices.map((x) => x.id).join()); return c; };
  return { a, by, ids: a.choices.map((c) => c.id).join(' ') };
}
const offOf = (id: string) => async (files: Record<string, string>, more: Partial<Fake> = {}): Promise<string> => (await advise({ files, ...more })).by(id).off;
const notesOf = (id: string) => async (files: Record<string, string>, more: Partial<Fake> = {}): Promise<string> => { const c = (await advise({ files, ...more })).by(id); assert.equal(c.off, ''); return c.notes.join('\n'); };

const PY = '[build-system]\nrequires = ["hatchling"]\n[project]\nname = "Tool"\nversion = "1.0.0"\nreadme = "README.md"\n';
test('PyPI: the choices, and why one is suggested', async () => {
  const files = { 'pyproject.toml': PY, 'tests/test_a.py': '' };
  const fresh = await advise({ files });
  assert.equal(fresh.ids, 'tests pypiPublish test-pypiPublish');
  assert.ok(fresh.a.choices.every((c) => !c.suggested && !c.off));
  assert.match(fresh.by('pypiPublish').notes.join('\n'), /Tool is not on PyPI yet\. Add a pending publisher/);
  const mine = await advise({ files, pypi: { Tool: { version: '1.0.0', url: 'https://github.com/ann/tool/issues' } } });
  assert.equal(mine.ids, 'test-pypiPublish pypiPublish tests');
  assert.equal(mine.by('test-pypiPublish').suggested, 'this project is already on PyPI.');
  assert.match((await advise({ files, pypi: { Tool: { version: '1', url: 'https://github.com/bob/tool' } } })).by('pypiPublish').warn, /taken on PyPI/);
  assert.equal((await advise({ files: { 'pyproject.toml': PY } })).ids, 'pypiPublish tests');
});
test('PyPI: another workflow that publishes is a warning', async () => {
  const { by } = await advise({ files: { 'pyproject.toml': PY, '.github/workflows/up.yml': 'jobs:\n  a:\n    steps:\n      - run: twine upload dist/*\n' }, pypi: { Tool: { version: '1', url: 'https://github.com/ann/tool' } } });
  assert.match(by('pypiPublish').warn, /up\.yml seems to publish to PyPI already/);
  assert.equal(by('pypiPublish').suggested, '');
});
test('PyPI: what the file stops on', async () => {
  const off = offOf('pypiPublish'), p = 'pyproject.toml';
  assert.match(await off({ [p]: '[build-system]\nrequires = []\n' }), /no name under \[project\]/);
  assert.match(await off({ 'setup.py': 'setup()' }), /only a setup\.py/);
  assert.match(await off({ [p]: PY + 'classifiers = ["Private :: Do Not Upload"]\n' }), /Private/);
  assert.match(await off({ [p]: '[project\n' }), /could not read pyproject\.toml/);
  assert.match(await off({ [p]: PY.replace('version = "1.0.0"\n', '') }), /no version/);
  assert.match(await off({ 'a/pyproject.toml': PY, 'b/pyproject.toml': PY.replace('Tool', 'tool') }), /Two folders have a project named tool/);
  assert.match(await off({ [p]: PY.replace('"hatchling"', '"hatchling", "hatch_vcs>=0.4"').replace('version = "1.0.0"', 'dynamic = ["version"]') }), /git tags \(hatch-vcs\)/);
  assert.equal(await off({ [p]: PY.replace('"hatchling"', '"setuptools", "setuptools_scm"') }), '');
  assert.match(await off({ [p]: PY.replace('hatchling', 'maturin>=1,<2') }), /compiled code \(maturin\)/);
  assert.match(await off({ [p]: PY, 'setup.py': 'setup(ext_modules=[Extension("a", ["a.c"])])' }), /compiled code \(setup\.py\)/);
  assert.match(await off({ [p]: PY.replace('readme', 'x') }), /no readme/);
  assert.equal(await off({ [p]: PY }), '');
});
test('PyPI: notes', async () => {
  const notes = notesOf('pypiPublish');
  assert.match(await notes({ 'a/pyproject.toml': PY, 'b/pyproject.toml': PY.replace('Tool', 'b') }), /every pyproject\.toml with a name under \[project\]: Tool and b\..*Private :: Do Not Upload/);
  assert.match(await notes({ 'pyproject.toml': PY.replace(/^\[build-system\]\n.*\n/, '') }), /no \[build-system\]/);
  assert.match(await notes({ 'pyproject.toml': PY.replace('version = "1.0.0"', 'dynamic = ["version"]') }), /runs on every push/);
});

const POM = (more = '', head = '<groupId>io.github.ann</groupId><artifactId>tool</artifactId><version>1.2.0</version>'): string => '<?xml version="1.0"?>\n<!-- <x> -->\n<project xmlns="http://maven.apache.org/POM/4.0.0">' + head + more + '</project>';
const FULL = '<name>Tool</name><description>d</description><url>u</url><licenses><license><name>MIT</name></license></licenses><developers><developer><id>ann</id></developer></developers><scm><url>u</url><connection>c</connection><developerConnection>c</developerConnection></scm>';
const PROFILE = PUBLISH.mavenPublish.files.find((f) => f.into)!.text;
test('Maven Central: what the file stops on', async () => {
  const off = offOf('mavenPublish');
  assert.match(await off({ 'build.gradle': '' }), /uses Gradle/);
  assert.match(await off({ 'pom.xml': '<project><a></project>' }), /could not read pom\.xml/);
  assert.match(await off({ 'pom.xml': POM('<properties><maven.compiler.release>99</maven.compiler.release></properties>') }), /Java 99, and our file builds with Java \d+/);
  assert.match(await off({ 'pom.xml': POM('<properties><maven.compiler.target>1.6</maven.compiler.target></properties>') }), /Java 6\./);
  assert.match(await off({ 'pom.xml': POM('', '<groupId>g</groupId><artifactId>a</artifactId><version>${revision}</version>') }), /cannot read the groupId/);
  assert.equal(await off({ 'pom.xml': POM('<properties><revision>1.0</revision></properties>', '<groupId>g</groupId><artifactId>a</artifactId><version>${revision}</version>') }), '');
});
test('Maven Central: what to do first, and never "publishes"', async () => {
  const notes = notesOf('mavenPublish');
  assert.match(await notes({ 'pom.xml': POM() }), /release profile inside pom\.xml first[^]*io\.github\.ann/);
  assert.match((await advise({ files: { 'pom.xml': POM() } })).by('mavenPublish').warn, /name, description, url, license, developer, scm url, scm connection, scm developerConnection\. The file stops until you add them/);
  const ready = await advise({ files: { 'pom.xml': POM(FULL + PROFILE) } });
  assert.equal(ready.by('test-mavenPublish').suggested, 'pom.xml already has the release profile.');
  assert.doesNotMatch(ready.by('mavenPublish').notes.join('\n'), /profile/);
  assert.equal(ready.by('mavenPublish').warn, '');
  assert.match(ready.by('mavenPublish').text, /uploads.*until you press Publish/);
  assert.match(await notes({ 'pom.xml': POM().replace('1.2.0', '1.3.0-SNAPSHOT') }), /skips SNAPSHOT/);
  assert.match(await notes({ 'pom.xml': POM('<profiles><profile><id>release</id></profile></profiles>') }), /already has a profile named release/);
  const mods = '<modules><module>a</module><module>b</module></modules>', child = (name: string, parent: string): string => POM('<name>x</name>', '<parent><groupId>io.github.ann</groupId><artifactId>' + parent + '</artifactId><version>1.2.0</version></parent><artifactId>' + name + '</artifactId>');
  const multi = await notes({ 'pom.xml': POM(mods + FULL + PROFILE), 'a/pom.xml': child('a', 'tool'), 'b/pom.xml': child('b', 'other'), 'examples/pom.xml': POM() });
  assert.match(multi, /b\/pom\.xml does not have the top pom\.xml as the parent/);
  assert.doesNotMatch(multi, /examples|a\/pom\.xml/);
});

const CARGO = '[package]\nname = "tool"\nversion = "1.0.0"\ndescription = "d"\nlicense = "MIT"\n';
test('crates.io: what the file stops on', async () => {
  const off = offOf('cratesPublish'), c = 'Cargo.toml';
  assert.match(await off({ [c]: CARGO + 'publish = false\n' }), /publish = false/);
  assert.match(await off({ [c]: CARGO + 'publish = ["mine"]\n' }), /publish = false/);
  assert.match(await off({ [c]: CARGO.replace('description', 'x') }), /has no description\. crates\.io refuses a crate without it/);
  assert.match(await off({ [c]: '[package]\nname = "a"\nversion = "1.0.0"\n' }), /no description and no license.*without them/);
  assert.match(await off({ [c]: CARGO + '[dependencies]\nb = { path = "b" }\n' }), /uses b without a version/);
  assert.match(await off({ [c]: CARGO + "[target.'cfg(unix)'.build-dependencies]\nb = { git = 'https://x' }\n" }), /uses b without a version/);
  assert.equal(await off({ [c]: CARGO + '[dev-dependencies]\nb = { path = "b" }\n' }), '');
  assert.match(await off({ [c]: 'x' }), /could not read Cargo\.toml/);
  assert.match(await off({ 'a/Cargo.toml': CARGO, 'b/Cargo.toml': CARGO }), /Two folders have a crate named tool/);
  assert.match(await off({ 'a/Cargo.toml': CARGO + 'x.y = 1\n[dependencies]\nb = { path = "../b", version = "1" }\n', 'b/Cargo.toml': CARGO.replace('tool', 'b') + '[dependencies]\nz = { path = "../a", version = "1", package = "tool" }\n' }), /circle/);
});
test('crates.io: a workspace, its shared fields, and what is left out', async () => {
  const member = (name: string, more = ''): string => '[package]\nname = "' + name + '"\nversion.workspace = true\ndescription = "d"\nlicense = { workspace = true }\npublish.workspace = true\n' + more;
  const files = {
    'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n[workspace.package]\nversion = "2.0.0"\nlicense = "MIT"\n[workspace.dependencies]\ncore = { path = "crates/core", version = "2" }\nloose = { path = "crates/loose" }\n',
    'crates/core/Cargo.toml': member('core'), 'crates/core/src/lib.rs': '', 'crates/cli/Cargo.toml': member('cli', '[dependencies]\ncore.workspace = true\n'), 'examples/x/Cargo.toml': 'broken',
  };
  const { by, a } = await advise({ files });
  assert.equal(by('cratesPublish').off, '');
  assert.match(by('cratesPublish').notes[0]!, /every crate without publish = false: cli and core\./);
  assert.match(by('test-cratesPublish').suggested, /maybe a library, core/);
  assert.match(a.found.join('\n'), /2 Rust crates: cli and core/);
  assert.match(by('cratesPublish').notes.join('\n'), /cli and core are not on crates\.io yet\. The first release needs a token/);
  assert.match((await advise({ files: { ...files, 'crates/cli/Cargo.toml': member('cli', '[dependencies]\nloose.workspace = true\n') } })).by('cratesPublish').off, /crates\/cli\/Cargo\.toml uses loose/);
});

test('crates.io: a crate that is there already', async () => {
  const files = { 'Cargo.toml': CARGO }, tool = (c: { name?: string; version: string; repository?: string }) => advise({ files, crates: { tool: c } });
  const mine = await tool({ version: '1.2.0', repository: 'https://github.com/ann/tool' });
  assert.equal(mine.by('test-cratesPublish').suggested, 'this crate is already on crates.io.');
  assert.match(mine.by('cratesPublish').notes.join('\n'), /needs a trusted publisher[^]*older version than crates\.io/);
  assert.doesNotMatch(mine.by('cratesPublish').notes.join('\n'), /not on crates/);
  const other = (await tool({ version: '1.0.0', repository: 'https://github.com/bob/tool' })).by('cratesPublish');
  assert.match(other.warn, /tool is taken on crates\.io/);
  assert.equal(other.suggested, '');
  assert.match((await tool({ version: '1.0.0' })).by('cratesPublish').notes.join('\n'), /without a link to a repo/);
  assert.match((await tool({ name: 'Tool', version: '1.0.0' })).by('cratesPublish').off, /already has a crate named Tool, and sees tool as the same name/);
  // Only a few are looked up, one after another. The others are named as not checked.
  const many = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'g', 'h'].map((n) => [n + '/Cargo.toml', CARGO.replace('tool', n)]));
  assert.match((await advise({ files: many })).by('cratesPublish').notes.join('\n'), /could not check g and h on crates\.io/);
});

const GO = 'module github.com/ann/tool // x\n\ngo 1.24\n';
test('Go: what the file stops on', async () => {
  const off = offOf('goPublish'), m = 'go.mod';
  assert.match(await off({ [m]: 'go 1.24\n' }), /no module line/);
  assert.match(await off({ [m]: 'module github.com/bob/tool\n' }, { fork: true }), /address of this module is github\.com\/ann\/tool.*fork/);
  assert.match(await off({ [m]: GO, VERSION: '1.2.0\n' }), /no v in front.*v1\.2\.0/);
  assert.match(await off({ [m]: GO, VERSION: 'latest' }), /must hold one version/);
  assert.match(await off({ [m]: GO, VERSION: 'v2.0.0' }), /must end with \/v2/);
  assert.match(await off({ [m]: 'module github.com/ann/tool/v2\n', VERSION: 'v1.0.0' }), /must say v2\.0\.0 or higher/);
  assert.match(await off({ 'sub/go.mod': 'module example.com/other\n' }), /must end with \/sub/);
  for (const ok of [{ [m]: GO }, { [m]: 'module example.com/tool/v3\n', VERSION: 'v3.1.0-rc.1' }, { 'v2/go.mod': 'module github.com/ann/tool/v2\n', 'v2/VERSION': 'v2.0.0' }, { 'a/b/go.mod': 'module github.com/Ann/tool/a/b\n' }] as Record<string, string>[]) assert.equal(await off(ok), '', JSON.stringify(ok));
});
test('Go: notes, and the last tag', async () => {
  const notes = notesOf('goPublish'), tags: Partial<Fake> = { answer: (u) => (u.startsWith('https://data.jsdelivr.com/') ? new Response(JSON.stringify({ versions: [{ version: '1.9.0' }, { version: '1.10.2' }, { version: '2.0.0-rc.1' }] })) : null) };
  assert.match(await notes({ 'go.mod': GO }, tags), /named VERSION next to go\.mod, with one line such as v1\.10\.3\.[^]*newest version tag we know is v1\.10\.2\. Write a higher one[^]*never be changed/);
  assert.match(await notes({ 'go.mod': GO }), /such as v0\.1\.0\./);
  assert.match(await notes({ 'go.mod': 'module example.com/tool/v3\n' }, tags), /such as v3\.0\.0\./);
  assert.match(await notes({ 'go.mod': GO, 'sub/go.mod': 'module x\n', 'testdata/go.mod': '' }), /Not possible for sub\/go\.mod/);
  assert.match(await notes({ 'go.mod': GO + 'replace a/b => ../b\n', VERSION: 'v1.0.0', 'sub/go.mod': GO }), /only the modules with a VERSION file: github\.com\/ann\/tool\.[^]*replace line/);
  const ready = await advise({ files: { 'go.mod': GO, VERSION: 'v1.0.0' } });
  assert.equal(ready.by('test-goPublish').suggested, 'there is a VERSION file next to go.mod.');
});
test('two registries: one workflow for each, and only one is suggested', async () => {
  const { a, ids } = await advise({
    files: { 'package.json': pkg({ name: 'tool', version: '1.0.0', exports: './x', repository: 'ann/tool' }), 'pyproject.toml': PY, 'tests/test_a.py': '' },
    pypi: { Tool: { version: '1.0.0', url: 'https://github.com/ann/tool' } },
  });
  assert.equal(ids, 'test-pypiPublish pypiPublish tests npmPublish test-npmPublish');
  assert.equal(a.choices.filter((c) => c.suggested).length, 1);
  // The package.json of one folder does not say what the repo is.
  const mixed = await advise({ files: { 'bot/package.json': pkg({ private: true }), 'pyproject.toml': PY, 'tests/test_a.py': '' } });
  assert.ok(mixed.a.choices.every((c) => !c.suggested));
  assert.match(a.notes.join('\n'), /publish to npm and PyPI\. One workflow holds one publish block, so make a workflow for each/);
});
