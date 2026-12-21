// What the files of a repo say. Pure: read-repo.ts gets the files, this reads them. Everything in
// here comes from a stranger's repo, so names are checked before they can go into a command.
import type { Crate, GoModule, MavenBuild } from './manifests.ts';
import { isTable, parseToml } from './toml.ts';
import type { TomlTable, TomlValue } from './toml.ts';

export type Lang = 'node' | 'python' | 'go' | 'java' | 'rust';
export type Pm = 'npm' | 'pnpm' | 'yarn' | 'bun';

// A name looked up on npm, PyPI or crates.io. here: on it, and it links to this repo. other: it links to
// another place. nolink: on it without a link. free: not there. unknown: no answer.
export interface OnRegistry { state: 'here' | 'other' | 'nolink' | 'free' | 'unknown'; version: string }
export const UNKNOWN: OnRegistry = Object.freeze({ state: 'unknown', version: '' });

export interface NodePackage {
  dir: string;
  name: string;
  version: string;
  isPrivate: boolean;
  // The script names to run, or ''.
  test: string;
  build: string;
  // Which of exports, bin, files and publishConfig it has.
  lib: string[];
  // The app framework it uses, or ''.
  app: string;
  // It has dependencies or devDependencies. The npm file then needs a package-lock.json.
  hasDeps: boolean;
  // The packages it needs to run: the npm file sorts by these.
  needs: string[];
  repoOk: boolean;
  // publishConfig sends it to another registry.
  otherRegistry: boolean;
  isPublic: boolean;
  engines: string;
  volta: string;
  pnpmRange: string;
  pm: { name: Pm; version: string } | null;
  npm: OnRegistry;
}
export interface PythonProject {
  dir: string;
  name: string;
  buildSystem: boolean;
  isPrivate: boolean;
  // It has a pyproject.toml. version: '' when that sets none, 'dynamic' when the build finds it.
  manifest: boolean;
  version: string;
  // The build tool that reads the version from git tags, and the one that builds compiled code, or ''.
  fromTags: string;
  compiled: string;
  readme: boolean;
  requires: string;
  // '' when no tests were found.
  test: 'pytest' | 'tox' | '';
  tool: 'uv' | 'poetry' | 'pip';
  // Where pytest is listed: an extra, a dependency group, or requirements files to install.
  extra: string;
  group: string;
  reqs: string[];
  listed: boolean;
  installable: boolean;
  pypi: OnRegistry;
}
export interface JavaProject { dir: string; tool: 'maven' | 'gradle'; wrapper: boolean; version: string }
export type LockKind = 'package-lock' | 'shrinkwrap' | 'pnpm' | 'yarn' | 'bun';
// info: the yarn kind ('1' or '2'), or the pnpm lockfile version.
export interface Lock { dir: string; kind: LockKind; info: string }

export interface RepoFacts {
  owner: string;
  repo: string;
  // '' when it is not known.
  branch: string;
  fork: boolean;
  node: NodePackage[];
  // Folders whose package.json is not valid JSON.
  broken: string[];
  locks: Lock[];
  yarnPath: boolean;
  nodeFiles: Array<{ dir: string; name: string; text: string }>;
  python: PythonProject[];
  pythonVersionFile: string;
  go: string[];
  java: JavaProject[];
  rust: string[];
  // What the registries of these languages publish from, with the rules of the guide files.
  crates: Crate[];
  maven: MavenBuild[];
  modules: GoModule[];
  // The newest version tag that jsDelivr knows, such as v1.4.0, or ''. Only asked for Go.
  goTag: string;
  // The paths of the pyproject.toml, Cargo.toml and pom.xml files that are not valid or that we cannot read.
  unclear: string[];
  // The names of the package files of which some were not read, such as Cargo.toml.
  unread: string[];
  // The workflow files there are now, and the ones that seem to publish to a registry, by its name.
  workflows: string[];
  publishers: Array<{ path: string; to: string }>;
  // Why the list of files may not be complete, or ''.
  partial: string;
  // GitHub did not give the whole list, so there can be workflows that we did not see.
  unlisted: boolean;
}

// The folders the guide scripts skip when they look for packages.
export const NPM_SKIP: ReadonlySet<string> = new Set(['node_modules', 'test', 'tests', '__tests__', 'fixtures', 'examples', 'example']);
export const PYPI_SKIP: ReadonlySet<string> = new Set(['test', 'tests', 'fixtures', 'examples', 'example', 'node_modules']);
const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/[a-z0-9._~-]+|[a-z0-9][a-z0-9._~-]*)$/;
const PY_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const FOLDER = /^[A-Za-z0-9._@+][A-Za-z0-9._@+-]*$/;
const SCRIPT = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,60}$/;

export function dirOf(path: string): string { const i = path.lastIndexOf('/'); return i < 0 ? '.' : path.slice(0, i); }
export function baseOf(path: string): string { return path.slice(path.lastIndexOf('/') + 1); }
// A folder whose name is safe as it is in a command.
export function safeDir(dir: string): boolean {
  return dir.length < 200 && (dir === '.' || dir.split('/').every((p) => FOLDER.test(p) && p !== '.' && p !== '..'));
}
export function skipped(dir: string, skip: ReadonlySet<string>): boolean { return dir.split('/').some((p) => skip.has(p)); }

// Folders that mostly hold packages for trying things out. The guide script does not skip them, so
// they are read too, but after the others.
const SAMPLE = /^(?:playgrounds?|templates?|template-.+|demos?|samples?|sandbox(?:es)?|e2e|bench(?:mark)?s?|fixture|__.+__|(?:.+[-_])?tests?|(?:test|examples?|fixtures?)[-_].+)$/i;
export function isSample(dir: string): boolean { return dir.split('/').some((p) => SAMPLE.test(p)); }

type Obj = Record<string, unknown>;
function isObj(x: unknown): x is Obj { return !!x && typeof x === 'object' && !Array.isArray(x); }
function get(o: unknown, key: string): unknown { return isObj(o) && Object.hasOwn(o, key) ? o[key] : undefined; }
function str(v: unknown): string { return typeof v === 'string' ? v : ''; }
function keys(v: unknown): string[] { return isObj(v) ? Object.keys(v) : []; }

// 'owner/repo' in small letters from a repository field or link, or ''.
export function repoIn(link: string): string {
  const m = /^(?:github:|(?:git\+)?(?:https?|ssh|git):\/\/(?:[^/@]*@)?(?:www\.)?github\.com[/:]|(?:[^/@]*@)?(?:www\.)?github\.com[/:])?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)/i.exec(link.trim().slice(0, 500));
  return m ? (m[1] + '/' + m[2]!.replace(/\.git$/i, '')).toLowerCase() : '';
}
export function repoLink(json: unknown): string {
  const r = get(json, 'repository');
  return typeof r === 'string' ? r : str(get(r, 'url'));
}

// ---------- package.json ----------
const APPS: ReadonlyArray<[string, string]> = [
  ['next', 'Next.js'], ['nuxt', 'Nuxt'], ['astro', 'Astro'], ['gatsby', 'Gatsby'], ['@sveltejs/kit', 'SvelteKit'], ['@remix-run/react', 'Remix'],
  ['react-scripts', 'Create React App'], ['@angular/core', 'Angular'], ['expo', 'Expo'], ['electron', 'Electron'], ['@vue/cli-service', 'Vue CLI'],
  ['@docusaurus/core', 'Docusaurus'], ['vitepress', 'VitePress'], ['vite', 'Vite'],
];
// Used when there is no script named test, in this order.
const TEST_NAMES = ['test', 'test:ci', 'test:unit', 'test:run', 'tests', 'unit'];

function readPm(json: unknown): NodePackage['pm'] {
  const dev = get(get(json, 'devEngines'), 'packageManager');
  const m = /^(npm|pnpm|yarn|bun)@([0-9][0-9A-Za-z.-]{0,40})(?:\+.*)?$/.exec(str(get(json, 'packageManager')));
  if (m) return { name: m[1] as Pm, version: m[2]! };
  const name = str(get(dev, 'name'));
  return name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun' ? { name, version: str(get(dev, 'version')) } : null;
}

// null: not a JSON object.
export function readPackage(dir: string, text: string, repo: string): NodePackage | null {
  let json: unknown;
  try { json = JSON.parse(text.replace(/^\ufeff/, '')); } catch { return null; }
  if (!isObj(json)) return null;
  const scripts = get(json, 'scripts');
  const real = (k: string): boolean => { const v = str(get(scripts, k)); return SCRIPT.test(k) && !!v.trim() && !/no tests? (?:specified|yet)/i.test(v); };
  const deps = ['dependencies', 'devDependencies'].flatMap((k) => keys(get(json, k)));
  const publish = get(json, 'publishConfig'), registry = str(get(publish, 'registry')), name = str(get(json, 'name'));
  const has = new Set(deps);
  const engines = get(json, 'engines');
  return {
    dir, name: name.length <= 214 && NPM_NAME.test(name) ? name : '', version: str(get(json, 'version')).slice(0, 64),
    isPrivate: get(json, 'private') === true,
    test: TEST_NAMES.find(real) ?? '', build: real('build') ? 'build' : '',
    lib: ['exports', 'bin', 'files', 'publishConfig'].filter((k) => { const v = get(json, k); return !!v && (typeof v !== 'object' || Object.keys(v).length > 0); }),
    app: APPS.find(([k]) => has.has(k))?.[1] ?? '',
    hasDeps: deps.length > 0,
    needs: ['dependencies', 'optionalDependencies', 'peerDependencies'].flatMap((k) => keys(get(json, k))),
    repoOk: repoIn(repoLink(json)) === repo.toLowerCase(),
    otherRegistry: !!registry && !/^https?:\/\/registry\.npmjs\.(?:org|com)\/?$/.test(registry),
    isPublic: str(get(publish, 'access')) === 'public',
    engines: str(get(engines, 'node')), volta: str(get(get(json, 'volta'), 'node')), pnpmRange: str(get(engines, 'pnpm')),
    pm: readPm(json), npm: UNKNOWN,
  };
}

// The starts of the folders that the workspace names: 'packages/' for packages/*, or '' for all.
// Only used to choose what to read first, so a pattern is not read to its end. null: no workspace.
export function workspaceStarts(packageJson: string, pnpmYaml: string): string[] | null {
  let json: unknown;
  try { json = JSON.parse(packageJson.replace(/^\ufeff/, '')); } catch { json = null; }
  const field = get(json, 'workspaces'), list = Array.isArray(field) ? field as unknown[] : get(field, 'packages');
  const all = (Array.isArray(list) ? list as unknown[] : []).filter((x): x is string => typeof x === 'string');
  let inside = false;
  for (const line of pnpmYaml.split('\n').slice(0, 2000)) {
    if (/^packages\s*:/.test(line)) { inside = true; continue; }
    if (/^[^\s#-]/.test(line)) inside = false;
    const item = inside ? /^\s*-\s*(?:"([^"]*)"|'([^']*)'|([^\s#]+))/.exec(line) : null;
    if (item) all.push(item[1] ?? item[2] ?? item[3]!);
  }
  const starts = all.filter((x) => !x.startsWith('!')).slice(0, 200).map((x) => {
    const p = x.replace(/^\.\//, ''), at = p.search(/[*?{[]/);
    return at < 0 ? p.replace(/\/*$/, '/') : p.slice(0, at);
  });
  return starts.length ? starts : null;
}

const LOCKS: ReadonlyMap<string, LockKind> = new Map<string, LockKind>([
  ['package-lock.json', 'package-lock'], ['npm-shrinkwrap.json', 'shrinkwrap'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'],
]);
export function lockKind(path: string): LockKind | undefined { return LOCKS.get(baseOf(path)); }
// head: the first part of the lock file.
export function readLock(path: string, head: string): Lock {
  const kind = lockKind(path)!;
  const info = kind === 'pnpm' ? /^lockfileVersion:\s*['"]?(\d+(?:\.\d+)?)/m.exec(head)?.[1] ?? '' : kind === 'yarn' && head ? (/^# yarn lockfile v1/m.test(head) ? '1' : '2') : '';
  return { dir: dirOf(path), kind, info };
}

// Where the packages of a folder are installed: the nearest folder above with a lock file.
export interface Install { dir: string; pm: Pm; version: string; locked: boolean; info: string }
export function installOf(f: RepoFacts, dir: string): Install {
  const field = (d: string): NodePackage['pm'] => f.node.find((p) => p.dir === d)?.pm ?? null;
  for (let d = dir; ; d = dirOf(d)) {
    const locks = f.locks.filter((l) => l.dir === d);
    if (locks.length) {
      const pm = field(d), of = (l: Lock): Pm => (l.kind === 'package-lock' || l.kind === 'shrinkwrap' ? 'npm' : l.kind);
      // Two lock files: packageManager says which one counts, else npm's own.
      const lock = locks.find((l) => of(l) === pm?.name) ?? (pm ? null : locks.find((l) => of(l) === 'npm') ?? locks[0]!);
      return { dir: d, pm: pm?.name ?? of(lock!), version: pm?.version ?? '', locked: !!lock, info: lock?.info ?? '' };
    }
    if (d === '.') break;
  }
  const pm = field(dir) ?? field('.');
  return { dir, pm: pm?.name ?? 'npm', version: pm?.version ?? '', locked: false, info: '' };
}

// ---------- pyproject.toml ----------
function sub(t: TomlTable | null, ...path: string[]): TomlTable | null {
  let at: TomlValue | undefined = t ?? undefined;
  for (const k of path) at = isTable(at) && Object.hasOwn(at, k) ? at[k] : undefined;
  return isTable(at) ? at : null;
}
function val(t: TomlTable | null, k: string): TomlValue | undefined { return t && Object.hasOwn(t, k) ? t[k] : undefined; }
function strings(v: TomlValue | undefined): string[] { return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; }
const isPytest = (x: string): boolean => /^pytest(?![A-Za-z0-9._-])/i.test(x.trim());
const EXTRA = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,60}[A-Za-z0-9])?$/;

// Build tools that take the version from git tags, and ones that build code for one kind of machine.
const TAG_TOOLS = /^(?:setuptools-scm|hatch-vcs|versioningit|poetry-dynamic-versioning|uv-dynamic-versioning|versioneer|flit-scm|setuptools-git-versioning|pbr)$/;
const COMPILERS = /^(?:maturin|setuptools-rust|scikit-build(?:-core)?|meson-python|cffi|cython|pybind11|nanobind|hatch-cython|py-build-cmake|mypy|numpy)$/;
const toolName = (x: string): string => (/^[A-Za-z0-9._-]+/.exec(x.trim())?.[0] ?? '').toLowerCase().replace(/[._]/g, '-');

// files: the texts read, by path. paths: every path of the repo.
export function readPython(dir: string, files: ReadonlyMap<string, string>, paths: readonly string[]): PythonProject | null {
  const at = (name: string): string => (dir === '.' ? name : dir + '/' + name);
  const all = new Set(paths), has = (name: string): boolean => all.has(at(name));
  const text = files.get(at('pyproject.toml')), toml = text === undefined ? null : parseToml(text);
  if (text !== undefined && !toml) return null;
  const project = sub(toml, 'project'), tool = sub(toml, 'tool'), poetry = sub(tool, 'poetry');
  const extras = sub(project, 'optional-dependencies') ?? {}, groups = sub(toml, 'dependency-groups') ?? {}, poetryGroups = sub(poetry, 'group') ?? {};
  const pick = (names: string[]): string => names.find((n) => EXTRA.test(n)) ?? '';
  const extra = pick(Object.keys(extras).filter((k) => strings(extras[k]).some(isPytest)));
  // A group can take in another one: { include-group = "test" }. The group that lists pytest is enough.
  const group = pick(Object.keys(groups).filter((k) => strings(groups[k]).some(isPytest)))
    || pick(Object.keys(poetryGroups).filter((k) => !!val(sub(poetryGroups, k, 'dependencies'), 'pytest')));
  const reqFiles = paths.filter((p) => dirOf(p) === dir && /^(?:requirements|test|dev)[A-Za-z0-9._-]*\.txt$/.test(baseOf(p)) && /requirements/.test(p));
  const testReqs = reqFiles.filter((p) => (files.get(p) ?? '').split('\n').some(isPytest));
  const ini = (files.get(at('tox.ini')) ?? '') + '\n' + (files.get(at('setup.cfg')) ?? '');
  const inside = dir === '.' ? '' : dir + '/';
  const testFiles = paths.some((p) => p.startsWith(inside) && /^(?:test_[^/]*|[^/]*_test|conftest)\.py$/.test(baseOf(p)));
  const listed = !!(extra || group || testReqs.length || val(sub(poetry, 'dev-dependencies'), 'pytest'));
  const usesPytest = listed || !!sub(tool, 'pytest') || has('pytest.ini') || /^\[(?:tool:)?pytest\]/m.test(ini);
  const setup = has('setup.py') || has('setup.cfg');
  const requires = str(val(project, 'requires-python')) || str(val(sub(poetry, 'dependencies'), 'python'));
  // Poetry's ^3.9 means below 4.
  const plain = requires.replace(/^\^\s*(\d+)/, '>=$1');
  if (!toml && !setup && !reqFiles.length) return null;
  const name = str(val(project, 'name'));
  const dynamic = strings(val(project, 'dynamic')), tools = strings(val(sub(toml, 'build-system'), 'requires')).map(toolName);
  const pdmTags = str(val(sub(tool, 'pdm', 'version'), 'source')) === 'scm' ? 'pdm' : '';
  return {
    dir, name: name.length <= 200 && PY_NAME.test(name) ? name : '',
    buildSystem: !!sub(toml, 'build-system'),
    isPrivate: strings(val(project, 'classifiers')).some((c) => c.startsWith('Private ::')),
    manifest: !!toml,
    version: str(val(project, 'version')).slice(0, 64) || (dynamic.includes('version') ? 'dynamic' : ''),
    fromTags: pdmTags || (tools.find((t) => TAG_TOOLS.test(t)) ?? ''),
    compiled: tools.find((t) => COMPILERS.test(t)) ?? (/\bext_modules\b|\bExtension\s*\(/.test(files.get(at('setup.py')) ?? '') ? 'setup.py' : ''),
    readme: !!val(project, 'readme') || !!val(poetry, 'readme') || dynamic.includes('readme'),
    requires: plain,
    test: usesPytest || testFiles ? 'pytest' : has('tox.ini') || !!sub(tool, 'tox') || has('tox.toml') ? 'tox' : '',
    tool: has('uv.lock') ? 'uv' : has('poetry.lock') ? 'poetry' : 'pip',
    extra, group, listed,
    // Only names, never a path with odd letters: these go into a command.
    // One place that lists pytest is enough.
    reqs: [...new Set([...reqFiles.filter((p) => baseOf(p) === 'requirements.txt' && !setup && !sub(toml, 'build-system')), ...(extra || group ? [] : testReqs)])].map(baseOf),
    installable: setup || !!sub(toml, 'build-system'),
    pypi: UNKNOWN,
  };
}

// The Java version a pom.xml or build.gradle asks for, or ''.
export function javaVersion(text: string): string {
  const m = /<(?:maven\.compiler\.release|java\.version|release|maven\.compiler\.target)>\s*(?:1\.)?(\d{1,2})\s*</.exec(text) ?? /JavaLanguageVersion\.of\((\d{1,2})\)/.exec(text);
  return m?.[1] ?? '';
}

// The registries a workflow file seems to publish to, by name. Only a hint for the user.
const PUBLISHES: ReadonlyArray<[string, RegExp]> = [
  ['npm', /\b(?:p?npm|yarn npm|lerna|npm stage)\s+(?:-[-\w]+ +)*publish\b|changesets\/action@|\bsemantic-release\b|\bchangeset publish\b/],
  ['PyPI', /pypa\/gh-action-pypi-publish@|\btwine upload\b|\b(?:uv|poetry|hatch|flit) publish\b/],
  ['crates.io', /\bcargo (?:\+\S+ )?(?:publish|release)\b|katyo\/publish-crates@|release-plz\/action@|rust-lang\/crates-io-auth-action@/],
  ['Maven Central', /central\.sonatype\.com|\bMAVEN_CENTRAL_\w+|\bpublishToMavenCentral\b|\bpublishAndReleaseToMavenCentral\b|\bpublishToSonatype\b/],
];
export function publishesTo(yaml: string): string[] {
  const code = yaml.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  return PUBLISHES.filter(([, re]) => re.test(code)).map(([name]) => name);
}
