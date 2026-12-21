// Reads a few files of a public GitHub repo, without sign-in. At most two calls go to
// api.github.com (60 an hour for each user): the repo and its list of files. The files themselves
// come from raw.githubusercontent.com, which has no counted limit. When the calls are used up, it
// looks only for the usual files in the top folder. fetch is passed in, so tests need no network.
import type { Repo } from '../../lib/repo.ts';
import { fetchAction } from '../ui/action-load.ts';
import type { FetchFn, LoadedAction } from '../ui/action-load.ts';
import { parseActionRef } from '../core/action-meta.ts';
import {
  baseOf, dirOf, isSample, javaVersion, lockKind, NPM_SKIP, publishesTo, PYPI_SKIP, readLock, readPackage, readPython, repoIn, repoLink, safeDir, skipped, UNKNOWN, workspaceStarts,
} from './facts.ts';
import type { NodePackage, OnRegistry, RepoFacts } from './facts.ts';
import { CRATES_SKIP, GO_SKIP, isCrate, MAVEN_SKIP, readCrates, readMaven, readModules } from './manifests.ts';
import { isLower } from './versions.ts';

export type { FetchFn } from '../ui/action-load.ts';
export type ReadProblem = 'missing' | 'empty' | 'limit' | 'offline' | 'busy';
export class ReadError extends Error {
  kind: ReadProblem;
  constructor(kind: ReadProblem, message: string) { super(message); this.name = 'ReadError'; this.kind = kind; }
}

const API = 'https://api.github.com/repos/';
const RAW = 'https://raw.githubusercontent.com/';
const TIME_LIMIT = 45000;
const AT_ONCE = 40;
// With more package.json files than MANY, the ones of the workspace are read first. The first
// AT_ONCE of the others are always read, and more of them until EXTRA_TIME, in ms from the start.
const MANY = 40, EXTRA_TIME = 4200;
// The most of each kind of file that is read, and how big a file may be.
const MAX_PACKAGES = 400, MAX_PYTHON = 20, MAX_OTHERS = 150, MAX_WORKFLOWS = 15, MAX_LOCKS = 12, MAX_LOOKUPS = 20, MAX_DIRS = 20;
// crates.io asks for at most one question a second, so only a few crates are looked up,
// and no new one after EXTRA_TIME.
const MAX_CRATES = 5, CRATE_GAP = 1000;
const MAX_FILE = 600_000, MAX_LIST = 16_000_000, MAX_REGISTRY = 8_000_000, LOCK_HEAD = 600;

const ROOT_FILES = [
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', '.yarnrc.yml', '.nvmrc', '.node-version',
  'pyproject.toml', 'setup.py', 'setup.cfg', 'tox.ini', 'pytest.ini', 'conftest.py', 'requirements.txt', 'uv.lock', 'poetry.lock', '.python-version', 'go.mod', 'VERSION', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Cargo.toml',
];

// The text of an answer, up to max characters. cut: give the first part of a longer one; else a
// longer one gives null.
async function readText(res: Response, max: number, cut = false): Promise<string | null> {
  const body = res.body?.getReader();
  if (!body) return '';
  const decode = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await body.read();
    if (done) return out + decode.decode();
    out += decode.decode(value, { stream: true });
    if (out.length > max) { void body.cancel().catch(() => {}); return cut ? out.slice(0, max) : null; }
  }
}
async function readJson(res: Response, max: number): Promise<unknown> {
  const text = await readText(res, max);
  if (text === null) return undefined;
  try { return JSON.parse(text) as unknown; } catch { return undefined; }
}
function get(o: unknown, key: string): unknown { return !!o && typeof o === 'object' && Object.hasOwn(o, key) ? (o as Record<string, unknown>)[key] : undefined; }

// Runs fn on every item, some at the same time. go: may it start one more?
async function each<T>(items: readonly T[], fn: (item: T) => Promise<void>, go: () => boolean = () => true): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => { while (next < items.length && go()) await fn(items[next++]!); }));
}

// '11:40' when GitHub says when the limit starts again, else ''.
function resetTime(res: Response): string {
  const at = Number(res.headers.get('x-ratelimit-reset'));
  if (!(at > 0)) return '';
  const d = new Date(at * 1000);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
const isLimit = (res: Response): boolean => res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')));

function byDepth(a: string, b: string): number { return a.split('/').length - b.split('/').length || (a < b ? -1 : a > b ? 1 : 0); }

interface Listing { paths: string[]; runs: Set<string>; partial: string }

async function read(r: Repo, get_: FetchFn, step: (text: string) => void, extraTime: number, crateGap: number): Promise<RepoFacts> {
  const began = performance.now();
  let { owner, repo } = r, branch = '', fork = false, limited = '';
  const raw = (path: string): string => RAW + owner + '/' + repo + '/HEAD/' + path.split('/').map(encodeURIComponent).join('/');
  const missing = (): ReadError => new ReadError('missing', 'GitHub has no public repo ' + r.owner + '/' + r.repo + '. Check the name. A private repo cannot be read here.');

  // ---------- the repo and its files ----------
  step('Looking for the repo');
  // Both at once: the list of a big repo takes GitHub a second or more.
  const [about, tree] = await Promise.all([get_(API + owner + '/' + repo), get_(API + owner + '/' + repo + '/git/trees/HEAD?recursive=1')]);
  if (isLimit(about)) limited = resetTime(about) || 'later';
  else if (about.status === 404 || about.status === 451) throw missing();
  else if (!about.ok) throw new ReadError('busy', 'GitHub had a problem (error ' + about.status + '). Try again.');
  else {
    const info = await readJson(about, MAX_FILE), full = get(info, 'full_name'), b = get(info, 'default_branch');
    // A renamed repo answers with its new name.
    const now = typeof full === 'string' ? /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/.exec(full) : null;
    if (now) { owner = now[1]!; repo = now[2]!; }
    if (typeof b === 'string') branch = b;
    fork = get(info, 'fork') === true;
  }

  const files = new Map<string, string>();
  let list: Listing | null = null;
  if (isLimit(tree)) limited ||= resetTime(tree) || 'later';
  else if (tree.status === 409 || tree.status === 404) throw new ReadError('empty', 'This repo has no files yet.');
  else if (tree.ok) {
    step('Reading the list of files');
    const json = await readJson(tree, MAX_LIST), items = get(json, 'tree');
    if (Array.isArray(items)) {
      list = { paths: [], runs: new Set(), partial: get(json, 'truncated') === true ? 'This repo is very big, so GitHub gave only a part of its list of files.' : '' };
      for (const x of items as unknown[]) {
        const path = get(x, 'path');
        if (get(x, 'type') !== 'blob' || typeof path !== 'string') continue;
        list.paths.push(path);
        if (get(x, 'mode') === '100755') list.runs.add(path);
      }
    }
  }
  if (!list || list.partial) {
    step('Looking for the usual files');
    const partial = list?.partial || (limited
      ? 'GitHub allows 60 lookups an hour without sign-in, and they are used up. So we looked only at the top folder. Try again ' + (limited === 'later' ? 'later' : 'after ' + limited) + ' to see all of it.'
      : 'GitHub did not give the list of files, so we looked only at the top folder.');
    const known = new Set(list?.paths ?? []);
    await each(ROOT_FILES.filter((p) => !known.has(p)), async (p) => {
      const res = await get_(raw(p));
      if (!res.ok) { void res.body?.cancel().catch(() => {}); return; }
      const text = await readText(res, lockKind(p) || p === 'uv.lock' || p === 'poetry.lock' ? LOCK_HEAD : MAX_FILE, true);
      known.add(p);
      files.set(p, text ?? '');
    });
    list = { paths: [...known], runs: list?.runs ?? new Set(), partial };
    if (!list.paths.length) {
      if (limited) throw new ReadError('limit', 'GitHub allows 60 lookups an hour without sign-in, and they are used up. The usual files are not in the top folder of ' + owner + '/' + repo + ', or there is no such public repo. Try again ' + (limited === 'later' ? 'later.' : 'after ' + limited + '.'));
      throw new ReadError('busy', 'GitHub did not give the list of files. Try again.');
    }
  }

  // ---------- which files to read ----------
  const paths = list.paths.filter((p) => safeDir(dirOf(p))).sort(byDepth);
  let { partial } = list;
  const unread = new Set<string>(partial ? ['package.json', 'pyproject.toml', 'Cargo.toml', 'pom.xml', 'go.mod'] : []);
  const named = (name: string, skip: ReadonlySet<string>): string[] => paths.filter((p) => baseOf(p) === name && !skipped(dirOf(p), skip));
  const some = (all: string[], max: number, what: string): string[] => {
    if (all.length > max) unread.add(what);
    if (all.length > max && !partial) partial = 'This repo has ' + all.length + ' ' + what + ' files. We read the first ' + max + '.';
    return all.slice(0, max);
  };
  const total = named('package.json', NPM_SKIP).length, packages = some(named('package.json', NPM_SKIP), MAX_PACKAGES, 'package.json');
  const projects = some(named('pyproject.toml', PYPI_SKIP), MAX_PYTHON, 'pyproject.toml');
  const pyDirs = [...new Set(projects.map(dirOf).concat(paths.some((p) => /^(?:setup\.py|setup\.cfg|requirements[A-Za-z0-9._-]*\.txt)$/.test(p)) ? ['.'] : []))];
  const locks = paths.filter((p) => lockKind(p) && !skipped(dirOf(p), NPM_SKIP)).slice(0, MAX_LOCKS);
  const nodeFiles = paths.filter((p) => /^(?:\.nvmrc|\.node-version)$/.test(baseOf(p)) && !skipped(dirOf(p), NPM_SKIP)).slice(0, MAX_LOCKS);
  const workflows = paths.filter((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p));
  const javaFiles = paths.filter((p) => /^(?:pom\.xml|build\.gradle(?:\.kts)?)$/.test(baseOf(p)) && !skipped(dirOf(p), PYPI_SKIP));
  // Only the top one of folders inside each other: it builds the others too.
  const tops = (all: string[]): string[] => { const dirs = [...new Set(all.map(dirOf))]; return dirs.filter((d) => !dirs.some((o) => o !== d && (o === '.' || d.startsWith(o + '/')))).slice(0, MAX_DIRS); };
  const javaDirs = tops(javaFiles);
  const javaMain = javaDirs.map((d) => javaFiles.find((p) => dirOf(p) === d)!);
  const crates = some(named('Cargo.toml', CRATES_SKIP), MAX_OTHERS, 'Cargo.toml'), poms = some(named('pom.xml', MAVEN_SKIP), MAX_OTHERS, 'pom.xml');
  const goMods = some(named('go.mod', GO_SKIP), MAX_OTHERS, 'go.mod'), all = new Set(paths);
  const beside = (of: string[], name: string): string[] => of.map((p) => (dirOf(p) === '.' ? name : dirOf(p) + '/' + name)).filter((p) => all.has(p));
  const pyExtra = pyDirs.flatMap((d) => paths.filter((p) => dirOf(p) === d && /^(?:tox\.ini|setup\.cfg|(?:requirements|test|dev)[A-Za-z0-9._-]*\.txt)$/.test(baseOf(p))).slice(0, 8));
  const wanted = new Set([
    ...packages, ...projects, ...locks.filter((p) => /pnpm|yarn/.test(baseOf(p))), ...nodeFiles, ...workflows.slice(0, MAX_WORKFLOWS), ...javaMain, ...pyExtra,
    ...crates, ...poms, ...goMods, ...beside(goMods, 'VERSION'), ...beside(projects, 'setup.py'),
    ...paths.filter((p) => p === '.yarnrc.yml' || p === '.python-version'),
  ]);
  step('Reading ' + wanted.size + ' files');
  const asked = new Set<string>();
  const readAll = (list: Iterable<string>, go?: () => boolean): Promise<void> => each([...list].filter((p) => !files.has(p) && !asked.has(p)), async (p) => {
    asked.add(p);
    const res = await get_(raw(p));
    if (!res.ok) { void res.body?.cancel().catch(() => {}); return; }
    const text = await readText(res, lockKind(p) ? LOCK_HEAD : MAX_FILE, !!lockKind(p));
    if (text !== null) files.set(p, text);
  }, go);
  const later = new Set<string>(), manifests = new Set(packages);
  const rest = readAll([...wanted].filter((p) => !manifests.has(p)));
  if (packages.length > MANY) {
    await Promise.all([rest, readAll(['package.json', 'pnpm-workspace.yaml'].filter((p) => paths.includes(p)))]);
    const starts = workspaceStarts(files.get('package.json') ?? '', files.get('pnpm-workspace.yaml') ?? '');
    for (const p of packages) if (p !== 'package.json' && (isSample(dirOf(p)) || (starts && !starts.some((s) => p.startsWith(s))))) later.add(p);
  }
  await Promise.all([rest, readAll(packages.filter((p) => !later.has(p)))]);

  // ---------- the registries ----------
  const names = [owner + '/' + repo, r.owner + '/' + r.repo].map((x) => x.toLowerCase());
  const points = (link: string): boolean => names.includes(repoIn(link));
  const ask = async (address: string, links: (json: unknown) => string[], version: (json: unknown) => unknown): Promise<OnRegistry> => {
    try {
      const res = await get_(address);
      if (res.status === 404) return { state: 'free', version: '' };
      const json = res.ok ? await readJson(res, MAX_REGISTRY) : undefined;
      if (json === undefined) return UNKNOWN;
      const found = links(json).filter(repoIn), v = version(json);
      return { state: found.some(points) ? 'here' : found.length ? 'other' : 'nolink', version: typeof v === 'string' ? v.slice(0, 64) : '' };
    } catch { return UNKNOWN; }
  };
  const python = pyDirs.map((d) => readPython(d, files, paths)).filter((p) => p !== null);
  const onPypi = python.filter((p) => p.name && !p.isPrivate);
  const askPypi = (): Promise<void> => each(onPypi.slice(0, MAX_LOOKUPS), async (p) => {
    p.pypi = await ask('https://pypi.org/pypi/' + encodeURIComponent(p.name) + '/json', (j) => {
      const info = get(j, 'info'), urls = get(info, 'project_urls');
      const all = (urls && typeof urls === 'object' ? Object.values(urls) : []).concat([get(info, 'home_page')]);
      return all.filter((x): x is string => typeof x === 'string' && /github\.com/i.test(x));
    }, (j) => get(get(j, 'info'), 'version'));
  });
  const rust = readCrates(files, crates, all), forCrates = rust.crates.filter((c) => c.open && c.name).slice(0, MAX_CRATES);
  const askCrates = async (): Promise<void> => {
    for (const [i, c] of forCrates.entries()) {
      if (i && performance.now() - began > extraTime) return;
      const gap = new Promise((r) => setTimeout(r, i < forCrates.length - 1 ? crateGap : 0));
      // include= leaves out the long list of versions.
      c.on = await ask('https://crates.io/api/v1/crates/' + c.name + '?include=', (j) => {
        const known = get(get(j, 'crate'), 'name'), link = get(get(j, 'crate'), 'repository');
        if (typeof known === 'string' && isCrate(known)) c.known = known;
        return typeof link === 'string' ? [link] : [];
      }, (j) => get(get(j, 'crate'), 'max_stable_version') ?? get(get(j, 'crate'), 'max_version'));
      await gap;
    }
  };
  // Asking the Go proxy would make it save a module it does not know yet, so this asks for the tags.
  let goTag = '';
  const askTags = async (): Promise<void> => {
    try {
      const res = await get_('https://data.jsdelivr.com/v1/packages/gh/' + owner + '/' + repo), list = res.ok ? get(await readJson(res, MAX_REGISTRY), 'versions') : null;
      for (const v of Array.isArray(list) ? list as unknown[] : []) {
        const t = get(v, 'version');
        if (typeof t === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(t) && (!goTag || isLower(goTag, t))) goTag = t;
      }
    } catch { /* the hint about the last tag is left out */ }
  };
  const parsed = new Map<string, NodePackage | null>();
  let lookups = 0, more = 0;
  // Reads what these files say, and asks npm about the packages that can go there.
  const look = (list: Iterable<string>, also: string): Promise<void> => {
    const open: NodePackage[] = [];
    for (const p of list) {
      const text = files.get(p);
      if (text === undefined || parsed.has(p)) continue;
      const pkg = readPackage(dirOf(p), text, owner + '/' + repo);
      parsed.set(p, pkg);
      if (pkg && !pkg.isPrivate && pkg.name && pkg.version && lookups < MAX_LOOKUPS) { lookups++; open.push(pkg); }
    }
    if (open.length) step('Asking npm' + also);
    return each(open, async (p) => { p.npm = await ask('https://registry.npmjs.org/' + p.name.replace('/', '%2F') + '/latest', (j) => [repoLink(j)], (j) => get(j, 'version')); });
  };
  if (onPypi.length || forCrates.length) step('Asking ' + (onPypi.length ? 'PyPI' : 'crates.io'));
  await Promise.all([goMods.includes('go.mod') ? askTags() : null, askPypi(), askCrates(), look(packages.filter((p) => !later.has(p)), later.size ? ', and reading ' + later.size + ' more files' : onPypi.length ? ' and PyPI' : ''), readAll(later, () => more++ < AT_ONCE || performance.now() - began < extraTime)]);
  await look(packages, '');
  const late = packages.filter((p) => !asked.has(p) && !files.has(p)).length, left = late && late + total - packages.length;
  if (left && !list.partial) partial = 'This repo has ' + total + ' package.json files. We ran out of time for ' + left + ' of them. The npm file looks at them too, so there can be more packages than we show. Try again to see more.';
  const missed = [...packages, ...projects, ...crates, ...poms, ...goMods].filter((p) => !files.has(p));
  for (const p of missed) unread.add(baseOf(p));
  if (missed.length && !partial) partial = 'Some files could not be read.';

  // ---------- what they say ----------
  const node: NodePackage[] = [], broken: string[] = [];
  for (const p of packages) {
    const pkg = parsed.get(p);
    if (pkg) node.push(pkg); else if (pkg === null) broken.push(dirOf(p));
  }

  const java = readMaven(files, poms);

  return {
    owner, repo, branch, fork, node, broken, partial, unlisted: !!list.partial, python, workflows,
    crates: rust.crates, maven: java.builds, modules: readModules(files, goMods), goTag: goTag && 'v' + goTag, unread: [...unread],
    unclear: [...projects.filter((p) => files.has(p) && !python.some((o) => o.dir === dirOf(p))), ...rust.broken, ...java.broken],
    locks: locks.map((p) => readLock(p, files.get(p) ?? '')),
    yarnPath: /^yarnPath:/m.test(files.get('.yarnrc.yml') ?? ''),
    nodeFiles: nodeFiles.filter((p) => files.has(p)).map((p) => ({ dir: dirOf(p), name: baseOf(p), text: files.get(p)!.slice(0, 1000) })),
    pythonVersionFile: (files.get('.python-version') ?? '').slice(0, 1000),
    go: tops(paths.filter((p) => baseOf(p) === 'go.mod' && !skipped(dirOf(p), PYPI_SKIP))),
    java: javaMain.map((p) => {
      const dir = dirOf(p), tool = baseOf(p) === 'pom.xml' ? 'maven' as const : 'gradle' as const, wrapper = tool === 'maven' ? 'mvnw' : 'gradlew';
      return { dir, tool, wrapper: list.runs.has(dir === '.' ? wrapper : dir + '/' + wrapper), version: javaVersion(files.get(p) ?? '') };
    }),
    rust: tops(paths.filter((p) => baseOf(p) === 'Cargo.toml' && !skipped(dirOf(p), PYPI_SKIP))),
    publishers: workflows.flatMap((path) => publishesTo(files.get(path) ?? '').map((to) => ({ path, to }))),
  };
}

// One read, with a time limit over all of it. Rejects with a ReadError, or with the reason of signal.
function limited<T>(run: (get: FetchFn) => Promise<T>, o: { fetch: FetchFn; signal?: AbortSignal; timeLimit?: number }): Promise<T> {
  const ctl = new AbortController(), outer = o.signal;
  return new Promise<T>((resolve, reject) => {
    const off = (why: unknown): void => { clearTimeout(timer); outer?.removeEventListener('abort', onAbort); ctl.abort(); reject(why); };
    const onAbort = (): void => off(outer?.reason);
    const timer = setTimeout(() => off(new ReadError('offline', 'GitHub took too long to answer. Check your connection and try again.')), o.timeLimit ?? TIME_LIMIT);
    if (outer?.aborted) { onAbort(); return; }
    outer?.addEventListener('abort', onAbort);
    run((address, init) => o.fetch(address, { ...init, signal: ctl.signal })).then(
      (v) => { clearTimeout(timer); outer?.removeEventListener('abort', onAbort); resolve(v); },
      (e: unknown) => off(e instanceof ReadError ? e : new ReadError('offline', 'Could not reach GitHub. Check your connection and try again.')),
    );
  });
}

// Answers are kept until the page is closed, so asking again uses no lookups. One cut short by the
// limit or by time is not kept.
const kept = new Map<string, RepoFacts>();
export async function readRepo(r: Repo, o: { fetch: FetchFn; signal?: AbortSignal; timeLimit?: number; step?: (text: string) => void; keep?: Map<string, RepoFacts>; extraTime?: number; crateGap?: number }): Promise<RepoFacts> {
  const keep = o.keep ?? kept, key = (r.owner + '/' + r.repo).toLowerCase(), had = keep.get(key);
  if (had) return had;
  const facts = await limited((get_) => read(r, get_, o.step ?? (() => {}), o.extraTime ?? EXTRA_TIME, o.crateGap ?? CRATE_GAP), o);
  if (facts.branch && !/lookups|out of time/.test(facts.partial)) keep.set(key, facts);
  return facts;
}

// ---------- the pnpm action ----------
const PNPM = 'pnpm/action-setup';
let pnpm: LoadedAction | null = null;
// pnpm's own action at its newest version, pinned to a commit. null when it cannot be loaded.
export async function loadPnpm(fetch: FetchFn, signal?: AbortSignal): Promise<LoadedAction | null> {
  if (pnpm) return pnpm;
  try {
    const versions = await limited(async (get_) => readJson(await get_('https://data.jsdelivr.com/v1/packages/gh/' + PNPM), MAX_FILE), { fetch, signal });
    const all = get(versions, 'versions');
    const names = (Array.isArray(all) ? all as unknown[] : []).map((v) => get(v, 'version')).filter((v): v is string => typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v));
    const newest = names.sort((a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!; })[0];
    if (!newest) return null;
    const got = await fetchAction(parseActionRef(PNPM + '@v' + newest), { fetch, signal });
    // The blocks count on this input.
    return Object.hasOwn(got.meta.inputs, 'run_install') ? (pnpm = got) : null;
  } catch { return null; }
}
