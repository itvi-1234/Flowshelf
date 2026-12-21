// Reads the files a registry publishes from: Cargo.toml, pom.xml, go.mod with VERSION. Pure. It
// follows the rules of the scripts in guides/, so the choices fit what those scripts will do. The
// files come from a stranger's repo: names are checked before they are shown or used.
import { UNKNOWN } from './facts.ts';
import type { OnRegistry } from './facts.ts';
import { isTable, parseToml } from './toml.ts';
import type { TomlTable, TomlValue } from './toml.ts';

type Files = ReadonlyMap<string, string>;
// The folders each script leaves out.
export const CRATES_SKIP: ReadonlySet<string> = new Set(['target', 'test', 'tests', 'fixtures', 'examples', 'example', 'vendor']);
export const MAVEN_SKIP: ReadonlySet<string> = new Set(['test', 'tests', 'fixtures', 'examples', 'example', 'src', 'target', 'node_modules']);
export const GO_SKIP: ReadonlySet<string> = new Set(['testdata', 'vendor']);

function dirOf(path: string): string { const i = path.lastIndexOf('/'); return i < 0 ? '.' : path.slice(0, i); }
function at(dir: string, name: string): string { return dir === '.' ? name : dir + '/' + name; }
// 'a/b' and '../c' give 'a/c'. '' when it leaves the repo.
function join(dir: string, path: string): string {
  const out: string[] = [];
  for (const p of (dir + '/' + path).split('/')) {
    if (!p || p === '.') continue;
    if (p !== '..') out.push(p); else if (!out.pop()) return '';
  }
  return out.join('/') || '.';
}
const text = (v: TomlValue | undefined): string => (typeof v === 'string' ? v : '');
function sub(t: TomlTable | undefined, ...path: string[]): TomlTable | undefined {
  let v: TomlValue | undefined = t;
  for (const k of path) v = isTable(v) ? v[k] : undefined;
  return isTable(v) ? v : undefined;
}

// ---------- Cargo.toml ----------
export interface Crate {
  dir: string;
  name: string;
  version: string;
  // It may go to crates.io: no publish = false, and it has a version.
  open: boolean;
  described: boolean;
  licensed: boolean;
  // It has a src/lib.rs.
  lib: boolean;
  // The dependencies (not for tests) in a folder of the repo, by name.
  needs: string[];
  // The dependencies with a path or git and no version. Cargo does not package a crate with one.
  unversioned: string[];
  on: OnRegistry;
  // The crate crates.io has with this name. It sees - and _, and upper and lower case, as the same.
  known: string;
}
const CRATE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
export function isCrate(name: string): boolean { return CRATE.test(name); }

// broken: the files that could not be read.
export function readCrates(files: Files, manifests: readonly string[], paths: ReadonlySet<string>): { crates: Crate[]; broken: string[] } {
  const read = new Map<string, TomlTable>(), broken: string[] = [], crates: Crate[] = [];
  for (const path of manifests) {
    const t = files.has(path) ? parseToml(files.get(path)!) : null;
    if (t) read.set(dirOf(path), t); else if (files.has(path)) broken.push(path);
  }
  for (const [dir, toml] of read) {
    const pkg = sub(toml, 'package');
    if (!pkg) continue;
    const named = text(pkg.workspace);
    let root = named ? sub(read.get(join(dir, named)), 'workspace') : undefined;
    for (let d = dir; !root; d = dirOf(d)) { root = sub(read.get(d), 'workspace'); if (d === '.') break; }
    // The value, or the one of the workspace when it says workspace = true.
    const field = (k: string): TomlValue | undefined => (isTable(pkg[k]) && pkg[k].workspace === true ? sub(root, 'package')?.[k] : pkg[k]);
    const publish = field('publish'), name = text(pkg.name), version = text(field('version')), needs = new Set<string>(), unversioned = new Set<string>();
    for (const from of [toml, ...Object.values(sub(toml, 'target') ?? {}).filter(isTable)]) {
      for (const kind of ['dependencies', 'build-dependencies']) {
        for (const [key, value] of Object.entries(sub(from, kind) ?? {})) {
          const dep = isTable(value) && value.workspace === true ? sub(root, 'dependencies')?.[key] : value;
          if (!isTable(dep)) continue;
          const real = text(dep.package) || key;
          if (text(dep.path)) needs.add(real);
          if ((text(dep.path) || text(dep.git)) && !text(dep.version)) unversioned.add(real);
        }
      }
    }
    crates.push({
      dir, name: CRATE.test(name) ? name : '', version: version.slice(0, 64),
      open: !!version && (publish === undefined || publish === true || (Array.isArray(publish) && publish.includes('crates-io'))),
      described: !!text(field('description')).trim(), licensed: !!(text(field('license')) || text(field('license-file'))),
      lib: paths.has(at(dir, 'src/lib.rs')) || !!sub(toml, 'lib'),
      needs: [...needs], unversioned: [...unversioned].filter((n) => CRATE.test(n)), on: UNKNOWN, known: '',
    });
  }
  return { crates, broken };
}

// ---------- pom.xml ----------
interface Xml { tag: string; text: string; kids: Xml[] }
const NAMED: ReadonlyMap<string, string> = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', "'"]]);
const MAX_DEPTH = 200;
// Only the tags and their text. null when it is not XML this can read.
function parseXml(s: string): Xml | null {
  const top: Xml = { tag: '', text: '', kids: [] }, open: Xml[] = [top];
  let i = 0;
  const jump = (end: string): boolean => { const e = s.indexOf(end, i); i = e + end.length; return e >= 0; };
  while (i < s.length) {
    const next = s.indexOf('<', i), last = open[open.length - 1]!;
    last.text += s.slice(i, next < 0 ? s.length : next).replace(/&(\w{1,6});/g, (all, n: string) => NAMED.get(n) ?? all);
    if (next < 0) break;
    i = next;
    if (s.startsWith('<!--', i)) { if (!jump('-->')) return null; continue; }
    if (s.startsWith('<![CDATA[', i)) { const from = i + 9; if (!jump(']]>')) return null; last.text += s.slice(from, i - 3); continue; }
    if (s[i + 1] === '?' || s[i + 1] === '!') { if (!jump('>')) return null; continue; }
    const from = i + 1;
    if (!jump('>')) return null;
    const body = s.slice(from, i - 1), tag = /^\/?(?:[\w.-]+:)?([\w.-]+)/.exec(body)?.[1];
    if (!tag) return null;
    if (body[0] === '/') { if (open.length < 2 || open.pop()!.tag !== tag) return null; continue; }
    const node: Xml = { tag, text: '', kids: [] };
    last.kids.push(node);
    if (!body.endsWith('/')) open.push(node);
    if (open.length > MAX_DEPTH) return null;
  }
  return open.length === 1 && top.kids.length === 1 ? top.kids[0]! : null;
}
function kid(x: Xml | undefined, ...path: string[]): Xml | undefined { let n = x; for (const p of path) n = n?.kids.find((k) => k.tag === p); return n; }
function word(x: Xml | undefined, ...path: string[]): string { return kid(x, ...path)?.text.trim() ?? ''; }

interface Pom {
  file: string; dir: string; group: string; artifact: string; version: string;
  parent: { group: string; artifact: string; version: string; path: string } | null;
  modules: string[]; props: Array<[string, string]>;
  // It has the release profile of the guide. named: a profile with that name, but another one.
  release: boolean; named: boolean;
  name: string;
  // The other parts Maven Central asks for: null when it is not there, false when it is empty.
  parts: ReadonlyMap<string, boolean | null>;
}
// One build: a pom.xml that is no module of another one, with its modules.
export interface MavenBuild {
  dir: string;
  group: string; artifact: string; version: string;
  release: boolean;
  named: boolean;
  // The group, artifact or version of a pom.xml in it still has a ${name}, or is not there.
  unclear: string;
  // What Maven Central asks for and some pom.xml of the build does not have.
  missing: string[];
  // The pom.xml files of the modules that do not have the first one as their parent, or the parent of it.
  apart: string[];
}

function readPom(file: string, source: string): Pom | null {
  const x = parseXml(source.replace(/^\ufeff/, ''));
  if (x?.tag !== 'project') return null;
  const parent = kid(x, 'parent'), profiles = (kid(x, 'profiles')?.kids ?? []).filter((p) => p.tag === 'profile' && word(p, 'id') === 'release');
  const release = profiles.some((p) => (kid(p, 'build', 'plugins')?.kids ?? []).some((g) => word(g, 'artifactId') === 'central-publishing-maven-plugin'));
  const part = (...path: string[]): boolean | null => (kid(x, ...path) ? !!word(x, ...path) : null);
  return {
    file, dir: dirOf(file), group: word(x, 'groupId'), artifact: word(x, 'artifactId'), version: word(x, 'version'),
    parent: parent ? { group: word(parent, 'groupId'), artifact: word(parent, 'artifactId'), version: word(parent, 'version'), path: kid(parent, 'relativePath') ? word(parent, 'relativePath') : '../pom.xml' } : null,
    modules: (kid(x, 'modules')?.kids ?? []).filter((m) => m.tag === 'module' && m.text.trim()).map((m) => m.text.trim()),
    props: x.kids.filter((k) => k.tag === 'properties').flatMap((k) => k.kids.map((p): [string, string] => [p.tag, p.text.trim()])),
    release, named: !release && profiles.length > 0, name: word(x, 'name'),
    parts: new Map([
      ['description', part('description')], ['url', part('url')],
      ['license', kid(x, 'licenses') ? !!word(x, 'licenses', 'license', 'name') : null],
      ['developer', kid(x, 'developers') ? kid(x, 'developers')!.kids.some((d) => d.kids.some((c) => c.text.trim())) : null],
      ['scm url', part('scm', 'url')], ['scm connection', part('scm', 'connection')], ['scm developerConnection', part('scm', 'developerConnection')],
    ]),
  };
}

export function readMaven(files: Files, manifests: readonly string[]): { builds: MavenBuild[]; broken: string[] } {
  const poms = new Map<string, Pom>(), broken: string[] = [];
  for (const path of manifests) {
    const p = files.has(path) ? readPom(path, files.get(path)!) : null;
    if (p) poms.set(path, p); else if (files.has(path)) broken.push(path);
  }
  const parentOf = (p: Pom): Pom | undefined => {
    const up = p.parent;
    if (!up) return undefined;
    const rel = join(p.dir, up.path || '.');
    for (const c of [rel, at(rel || '.', 'pom.xml')]) { const got = rel ? poms.get(c) : undefined; if (got && got.artifact === up.artifact) return got; }
    return [...poms.values()].find((o) => o.artifact === up.artifact && (o.group || o.parent?.group) === up.group);
  };
  const chain = (p: Pom): Pom[] => { const out: Pom[] = []; for (let n: Pom | undefined = p; n && !out.includes(n); n = parentOf(n)) out.push(n); return out; };
  const modules = (p: Pom, seen = new Set<Pom>()): Pom[] => {
    if (seen.has(p)) return [];
    seen.add(p);
    return [p, ...p.modules.flatMap((m) => { const path = join(p.dir, m), to = poms.get(path.endsWith('.xml') ? path : at(path || '.', 'pom.xml')); return to && path ? modules(to, seen) : []; })];
  };
  const about = (p: Pom) => {
    const up = chain(p), last = up[up.length - 1]!, group = p.group || p.parent?.group || '', version = p.version || p.parent?.version || '';
    // A parent outside of the repo can set what is not here.
    const outside = !!last.parent;
    const props = new Map<string, string>(up.toReversed().flatMap((x) => x.props));
    for (const [k, v] of [['groupId', group], ['version', version]] as const) { props.set('project.' + k, v); props.set('pom.' + k, v); }
    props.set('project.artifactId', p.artifact).set('project.parent.version', p.parent?.version ?? '').set('project.parent.groupId', p.parent?.group ?? '');
    const fill = (v: string): string => { let s = v.slice(0, 300); for (let i = 0; i < 10 && s.length < 1000; i++) s = s.replace(/\$\{([^}]+)\}/g, (all, k: string) => props.get(k) ?? all); return s; };
    const missing = p.name ? [] : ['name'];
    for (const k of p.parts.keys()) { const v = up.map((x) => x.parts.get(k)).find((x) => x !== null) ?? null; if (v === false || (v === null && !outside)) missing.push(k); }
    return { coordinates: [group, p.artifact, version].map(fill), missing, release: up.some((x) => x.release) };
  };
  const inside = new Set([...poms.values()].flatMap((p) => modules(p).slice(1)));
  const builds = [...poms.values()].filter((p) => !inside.has(p)).map((p): MavenBuild => {
    const all = modules(p), said = new Map(all.map((m) => [m, about(m)])), [group, artifact, version] = said.get(p)!.coordinates as [string, string, string];
    return {
      dir: p.dir, group, artifact, version, release: said.get(p)!.release, named: chain(p).some((x) => x.named),
      unclear: all.find((m) => said.get(m)!.coordinates.some((c) => !c || c.includes('${')))?.file ?? '',
      missing: [...new Set(all.flatMap((m) => said.get(m)!.missing))],
      apart: all.filter((m) => m !== p && !chain(m).includes(p) && !said.get(m)!.release).map((m) => m.file),
    };
  });
  return { builds, broken };
}

// ---------- go.mod ----------
export interface GoModule {
  dir: string;
  // The path after module, or ''.
  path: string;
  // The text of the VERSION file next to it. null: there is none.
  version: string | null;
  // Its go.mod replaces another module with a folder.
  replaces: boolean;
}
const IDENT = '(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)';
const GO_VERSION = new RegExp('^v(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-' + IDENT + '(?:\\.' + IDENT + ')*)?$');
export function readModules(files: Files, manifests: readonly string[]): GoModule[] {
  return manifests.filter((p) => files.has(p)).map((p) => {
    const dir = dirOf(p), mod = files.get(p)!;
    return {
      dir, path: (/^\s*module\s+["`]?([^\s"`]+)["`]?\s*(?:\/\/.*)?$/m.exec(mod)?.[1] ?? '').slice(0, 300),
      version: files.get(at(dir, 'VERSION'))?.trim().slice(0, 64) ?? null, replaces: /=>\s*["`]?\.{1,2}\//.test(mod),
    };
  });
}
// The number after /v at the end of a module path, or 0.
export function majorIn(path: string): number { return +(/\/v([0-9]+)$/.exec(path)?.[1] ?? 0); }
// Why the Go file would refuse to tag this module, or ''. repo: 'owner/repo'. Without a VERSION
// file only the path is checked.
export function goProblem(m: GoModule, repo: string): string {
  const mod = at(m.dir, 'go.mod'), file = at(m.dir, 'VERSION');
  if (!m.path) return mod + ' has no module line.';
  const major = majorIn(m.path);
  if (m.version !== null) {
    const v = GO_VERSION.exec(m.version);
    if (!v) return file + (/^\d+\.\d+\.\d+/.test(m.version) ? ' has no v in front of the version. Go needs it, such as v' + m.version.split('\n')[0]! + '.' : ' must hold one version such as v1.2.0.');
    const n = +v[1]!;
    if (!m.path.startsWith('gopkg.in/')) {
      if (n >= 2 && major !== n) return file + ' says ' + m.version + ', so the module path in ' + mod + ' must end with /v' + n + '.';
      if (n < 2 && major >= 2) return 'The module path in ' + mod + ' ends with /v' + major + ', so ' + file + ' must say v' + major + '.0.0 or higher.';
    }
  }
  // The folder in front of the tag: without a /v2 that is also at the end of the module path.
  const end = 'v' + major;
  let prefix = m.dir === '.' ? '' : m.dir;
  if (major && (prefix === end || prefix.endsWith('/' + end))) prefix = prefix.slice(0, -end.length).replace(/\/$/, '');
  const base = major >= 2 ? m.path.slice(0, m.path.lastIndexOf('/')) : m.path, want = 'github.com/' + repo + (prefix ? '/' + prefix : '');
  if (base.toLowerCase().startsWith('github.com/') && base.toLowerCase() !== want.toLowerCase()) return mod + ' says ' + m.path + ', but the address of this module is ' + want + '. Go would not find it.';
  if (prefix && !base.endsWith('/' + prefix)) return 'The module path ' + m.path + ' must end with /' + prefix + ', the folder it is in.';
  return '';
}
