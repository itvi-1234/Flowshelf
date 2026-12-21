// What each registry's guide file will do in a repo: what it publishes, why it would fail, and
// what to know first. The rules are the ones of the scripts and workflows in guides/. A reason to
// switch a choice off is only given for something the repo says, never for a guess.
import type { RegistryData } from '../core/blocks-data.ts';
import type { PublishType } from '../core/types.ts';
import { installOf } from './facts.ts';
import type { NodePackage, OnRegistry, RepoFacts } from './facts.ts';
import { goProblem, majorIn } from './manifests.ts';
import { nodeVersion } from './make-graph.ts';
import { isLower } from './versions.ts';

export interface Way {
  // What starts a release, in one sentence.
  text: string;
  // The names it would publish.
  names: string[];
  off: string;
  warn: string;
  notes: string[];
  // Why this is likely what the user wants, or ''. sure: the registry says it is theirs.
  why: string;
  sure: boolean;
  // When it is not: why only tests are likely, or ''.
  tests: string;
  // Another workflow of the repo seems to publish to it, in one short sentence, or ''.
  already: string;
}

const SHOWN = 5;
// 'a, b and 3 more'.
export function names(all: readonly string[]): string {
  if (all.length <= SHOWN) return all.length > 1 ? all.slice(0, -1).join(', ') + ' and ' + all[all.length - 1] : all[0] ?? '';
  return all.slice(0, SHOWN).join(', ') + ' and ' + (all.length - SHOWN) + ' more';
}
export function folder(dir: string): string { return dir === '.' ? 'the top folder' : dir; }
function file(dir: string, name: string): string { return dir === '.' ? name : dir + '/' + name; }
const are = (all: readonly unknown[]): string => (all.length > 1 ? ' are' : ' is');

// ---------- the same for every registry ----------
// The names in a circle of needs, or []. The guide files stop on one.
function circle(all: ReadonlyArray<{ name: string; needs: readonly string[] }>): string[] {
  const byName = new Map(all.map((p) => [p.name, p])), done = new Set<string>();
  const walk = (name: string, path: string[]): string[] => {
    if (done.has(name)) return [];
    const at = path.indexOf(name);
    if (at >= 0) return path.slice(at);
    for (const d of byName.get(name)!.needs) { const c = byName.has(d) ? walk(d, path.concat(name)) : []; if (c.length) return c; }
    done.add(name);
    return [];
  };
  for (const p of all) { const c = walk(p.name, []); if (c.length) return c; }
  return [];
}
// The first name that two folders have, or ''.
function twice(all: ReadonlyArray<{ name: string }>, same: (name: string) => string = (n) => n): string {
  const seen = new Set<string>();
  for (const p of all) { const k = same(p.name); if (seen.has(k)) return p.name; seen.add(k); }
  return '';
}
function stopsTwice(what: string, name: string, r: RegistryData): string { return 'Two folders have a ' + what + ' named ' + name + '. The ' + r.name + ' file stops on that.'; }
function stopsLoop(what: string, loop: string[], r: RegistryData): string { return 'These ' + what + ' need each other in a circle: ' + names(loop) + '. The ' + r.name + ' file stops on that.'; }
// Some files of this name were not read, so there can be more to publish than we know.
function more(f: RepoFacts, manifest: string): string { return f.unread.includes(manifest) ? ' We did not read every ' + manifest + ', so there can be more.' : ''; }
function unclear(f: RepoFacts, manifest: string, r: RegistryData): string {
  const bad = f.unclear.find((p) => p === manifest || p.endsWith('/' + manifest));
  return bad ? 'We could not read ' + bad + ', so we cannot tell. The ' + r.name + ' file stops when that file is not valid.' : '';
}
function others(f: RepoFacts, r: RegistryData): string {
  const all = f.publishers.filter((p) => p.to === r.name).map((p) => p.path.slice(p.path.lastIndexOf('/') + 1));
  return all.length ? names(all) + ' seem' + (all.length > 1 ? '' : 's') + ' to publish to ' + r.name + ' already.' : '';
}
// The names that are on the registry and link to another repo.
function taken(f: RepoFacts, all: string[], r: RegistryData): string {
  return all.length ? 'The name ' + names(all) + ' is taken on ' + r.name + ': it links to another repo. Only its owners can publish it.' + (f.fork ? ' This repo is a fork.' : '') : '';
}
function lookedUp(all: ReadonlyArray<{ name: string; on: OnRegistry }>, r: RegistryData): string[] {
  const out: string[] = [], of = (s: OnRegistry['state']): string[] => all.filter((p) => p.on.state === s).map((p) => p.name);
  const nolink = of('nolink'), unknown = of('unknown');
  if (nolink.length) out.push(names(nolink) + are(nolink) + ' on ' + r.name + ', but without a link to a repo. We cannot tell if it is yours.');
  if (unknown.length) out.push('We could not check ' + names(unknown) + ' on ' + r.name + '.');
  return out;
}
const NONE: Omit<Way, 'text' | 'names' | 'off'> = { warn: '', notes: [], why: '', sure: false, tests: '', already: '' };

// ---------- npm ----------
// The packages the npm file publishes: every package.json with a name and a version, and no "private": true.
export function npmPackages(f: RepoFacts): NodePackage[] { return f.node.filter((p) => !p.isPrivate && p.name && p.version); }

function npmOff(f: RepoFacts, r: RegistryData): string {
  const all = npmPackages(f);
  if (!all.length) {
    if (f.broken.length && !f.node.length) return file(f.broken[0]!, 'package.json') + ' is not valid JSON.';
    if (f.unread.includes('package.json')) return 'We saw no package that can go to npm, but we did not see all files, so we cannot tell.';
    const priv = f.node.filter((p) => p.isPrivate);
    if (priv.length) return f.node.length === 1 ? 'package.json says "private": true, so npm refuses to publish it.' : 'No package here can go to npm: they say "private": true, or have no name or version.';
    return 'package.json has no name or no version. npm needs both.';
  }
  if (f.broken.length) return file(f.broken[0]!, 'package.json') + ' is not valid JSON, so the npm file would stop with an error.';
  const same = twice(all), loop = circle(all);
  if (same) return stopsTwice('package', same, r);
  if (loop.length) return stopsLoop('packages', loop, r);
  const away = all.filter((p) => p.otherRegistry);
  if (away.length) return names(away.map((p) => p.name)) + (away.length > 1 ? ' go' : ' goes') + ' to another registry (publishConfig in package.json). The npm file is only for npmjs.com.';
  // The version another tool writes at release time.
  const unset = all.filter((p) => /^0\.0\.0(?:-|$)/.test(p.version) && p.npm.version && isLower(p.version, p.npm.version));
  if (unset.length) return 'package.json of ' + unset[0]!.name + ' says ' + unset[0]!.version + ', and npm has ' + unset[0]!.npm.version + '. It looks like another tool sets the version here. The npm file reads it from package.json, so it would publish the wrong one.';
  const locked = (dir: string): boolean => f.locks.some((l) => l.dir === dir && (l.kind === 'package-lock' || (l.kind === 'shrinkwrap' && dir !== '.')));
  if (!locked('.')) {
    const stuck = all.find((p) => p.hasDeps && !(p.dir !== '.' && locked(p.dir)));
    if (stuck) {
      const { pm } = installOf(f, stuck.dir);
      return pm === 'npm' ? 'Our npm file runs npm ci, and that needs a package-lock.json. This repo has none for ' + folder(stuck.dir) + '. Run npm install, commit the file, then try again.'
        : 'Our npm file runs npm ci. This repo uses ' + pm + ' and has no package-lock.json, so the file would stop with an error.';
    }
  }
  return '';
}
function npmNotes(f: RepoFacts, r: RegistryData): string[] {
  const all = npmPackages(f), rest = more(f, 'package.json'), out: string[] = [];
  if (all.length > 1 || rest) out.push('It publishes every package without "private": true: ' + names(all.map((p) => p.name)) + '.' + rest + ' Set "private": true in one to leave it out.');
  out.push(...lookedUp(all.map((p) => ({ name: p.name, on: p.npm })), r));
  const fresh = all.filter((p) => p.npm.state === 'free');
  if (fresh.length) out.push(names(fresh.map((p) => p.name)) + are(fresh) + ' not on npm yet. The first release needs a token and your approval on npmjs.com. The guide shows how.');
  const closed = fresh.filter((p) => p.name.startsWith('@') && !p.isPublic);
  if (closed.length) out.push('Add "publishConfig": { "access": "public" } to package.json of ' + names(closed.map((p) => p.name)) + '. Without it, npm makes a new @scope package private.');
  const old = all.filter((p) => p.npm.state === 'here' && isLower(p.version, p.npm.version));
  if (old.length) out.push('package.json of ' + names(old.map((p) => p.name)) + ' has an older version than npm. Raise it before you publish.');
  const link = all.filter((p) => !p.repoOk && p.npm.state !== 'other');
  // The Node.js version the file builds with, and the one the repo asks for.
  const has = /^ *node-version: *'?(\d+)/m.exec(r.jobs[0]!.body)?.[1], wants = has ? nodeVersion(f, all[0], has) : null;
  if (has && wants && /^\d/.test(wants.version) && parseInt(wants.version, 10) !== +has) {
    out.push('Your repo asks for Node.js ' + wants.version + ' (' + wants.why + '). The npm block builds and packs with Node.js ' + has + '. To use one version, change node-version in the npm jobs of the file.');
  }
  if (link.length) out.push('Set repository.url to https://github.com/' + f.owner + '/' + f.repo + ' in package.json of ' + names(link.map((p) => p.name)) + '. npm checks it.');
  return out;
}
function npm(f: RepoFacts, r: RegistryData): Way | null {
  if (!f.node.length && !f.broken.length) return null;
  const off = npmOff(f, r), all = npmPackages(f), way = { ...NONE, text: 'Publishes a new version when you raise it in package.json.', names: all.map((p) => p.name), off };
  if (off) return { ...way, tests: all.length ? 'the npm file cannot work here yet.' : !f.unread.includes('package.json') && f.node.some((p) => p.isPrivate) ? 'package.json says this is private.' : '' };
  // Suggested only when nothing says the name belongs to somebody else.
  const here = all.filter((p) => p.npm.state === 'here'), lib = all.filter((p) => p.lib.length && p.npm.state !== 'other'), app = f.node.find((p) => p.app);
  return {
    ...way, warn: taken(f, all.filter((p) => p.npm.state === 'other').map((p) => p.name), r), notes: npmNotes(f, r), sure: here.length > 0,
    why: here.length ? (all.length === 1 ? 'this package' : here[0]!.name) + ' is already on npm.' : lib.length ? 'maybe a library, package.json has ' + names(lib[0]!.lib) + '.' : '',
    tests: app && !all.some((p) => p.lib.length) ? 'this looks like a website or an app (' + app.app + ').' : '',
  };
}

// ---------- PyPI ----------
function pypi(f: RepoFacts, r: RegistryData): Way | null {
  const at = (dir: string): string => file(dir, 'pyproject.toml'), broken = unclear(f, 'pyproject.toml', r);
  const projects = f.python.filter((p) => p.buildSystem || p.name || p.installable);
  if (!projects.length && !broken) return null;
  const all = projects.filter((p) => p.name && !p.isPrivate);
  const noVersion = all.find((p) => !p.version), same = twice(all, (n) => n.toLowerCase().replace(/[-_.]+/g, '-'));
  // With a version in pyproject.toml, such a tool only picks the files.
  const tags = all.find((p) => p.version === 'dynamic' && p.fromTags), built = all.find((p) => p.compiled), bare = all.find((p) => !p.readme);
  const off = broken ? broken
    : !all.length ? (projects.some((p) => p.isPrivate) ? 'pyproject.toml has a "Private ::" classifier, so PyPI refuses it.'
      : f.unread.includes('pyproject.toml') ? 'We saw no project that can go to PyPI, but we did not see all files, so we cannot tell.'
        : projects.some((p) => p.manifest) ? 'pyproject.toml has no name under [project]. The PyPI file reads it there.' : 'This project has only a setup.py or setup.cfg. The PyPI file needs a pyproject.toml with a name under [project].')
      : noVersion ? at(noVersion.dir) + ' has no version under [project]. The PyPI file stops on that.'
        : same ? stopsTwice('project', same, r)
          : tags ? 'The version of ' + tags.name + ' comes from git tags (' + tags.fromTags + '). The PyPI file gets your code without the tags, so the version would be wrong.'
            : built ? built.name + ' builds compiled code (' + built.compiled + '). The PyPI file is only for pure Python packages.'
              : bare ? at(bare.dir) + ' has no readme under [project]. The PyPI file stops on a package without a description. Add readme = "README.md", then try again.' : '';
  const way = { ...NONE, text: 'Publishes a new version when you raise it.', names: all.map((p) => p.name), off };
  if (off) return way;
  const rest = more(f, 'pyproject.toml'), notes: string[] = [];
  if (all.length > 1 || rest) notes.push('It publishes every pyproject.toml with a name under [project]: ' + names(all.map((p) => p.name)) + '.' + rest + ' Give one the classifier "Private :: Do Not Upload" to leave it out.');
  notes.push(...lookedUp(all.map((p) => ({ name: p.name, on: p.pypi })), r));
  const fresh = all.filter((p) => p.pypi.state === 'free'), plain = all.filter((p) => !p.buildSystem), old = all.filter((p) => p.pypi.state === 'here' && isLower(p.version, p.pypi.version));
  if (fresh.length) notes.push(names(fresh.map((p) => p.name)) + are(fresh) + ' not on PyPI yet. Add a pending publisher on pypi.org before the first release. ' + (fresh.length > 1 ? 'One new project per run. ' : '') + 'The setup checklist shows how.');
  if (plain.length) notes.push(at(plain[0]!.dir) + ' has no [build-system], so the build uses setuptools. Check that python -m build works on your computer.');
  if (old.length) notes.push('pyproject.toml of ' + names(old.map((p) => p.name)) + ' has an older version than PyPI. Raise it before you publish.');
  if (all.some((p) => p.version === 'dynamic')) notes.push('The version is not in pyproject.toml, so the file runs on every push to your branch, not only when pyproject.toml changes.');
  const here = all.filter((p) => p.pypi.state === 'here');
  return { ...way, warn: taken(f, all.filter((p) => p.pypi.state === 'other').map((p) => p.name), r), notes, sure: here.length > 0, why: here.length ? (all.length === 1 ? 'this project' : here[0]!.name) + ' is already on PyPI.' : '' };
}

// ---------- Maven Central ----------
function maven(f: RepoFacts, r: RegistryData): Way | null {
  const broken = unclear(f, 'pom.xml', r);
  if (!f.maven.length && !f.java.length && !broken) return null;
  // With the release profile in some builds, the file takes only those.
  const ready = f.maven.filter((b) => b.release), all = ready.length ? ready : f.maven;
  // The Java version the file builds with.
  const has = +(/^ *JAVA_VERSION: *'?(\d+)/m.exec(r.jobs[0]!.body)?.[1] ?? 0);
  const wants = Math.max(0, ...f.java.filter((j) => j.tool === 'maven').map((j) => +j.version || 0));
  const odd = all.find((b) => b.unclear);
  const off = broken ? broken
    : !all.length ? (f.unread.includes('pom.xml') ? 'We saw no pom.xml, but we did not see all files, so we cannot tell.' : f.java.some((j) => j.tool === 'gradle') ? 'This project uses Gradle. The Maven file runs mvn, so it needs a pom.xml.' : 'We found no pom.xml that the Maven file would publish.')
      // From version 20 on, the Java compiler does not take 7 and older.
      : has >= 20 && wants && wants < 8 ? 'pom.xml asks for Java ' + wants + '. Our file builds with Java ' + has + ', which cannot make that any more.'
      : has && wants > has ? 'pom.xml asks for Java ' + wants + ', and our file builds with Java ' + has + '. Copy the file from the guide and change JAVA_VERSION in it.'
        : odd && (ready.length || all.length === 1) ? 'We cannot read the groupId, artifactId or version of ' + odd.unclear + ' (a ${name} without a value). The Maven file stops on that.' : '';
  const way = { ...NONE, text: 'Signs and uploads a new version when you raise it in pom.xml. It waits on central.sonatype.com until you press Publish.', names: all.map((b) => b.group + ':' + b.artifact), off };
  if (off) return way;
  const notes: string[] = [], pom = (b: { dir: string }): string => file(b.dir, 'pom.xml'), rest = more(f, 'pom.xml');
  if (!ready.length) notes.push('Put the release profile inside ' + (all.length === 1 ? pom(all[0]!) : 'the pom.xml of each build you publish: ' + names(all.map(pom))) + ' first. Without it the file stops. It is in the files of the block.');
  else if (all.length > 1 || rest) notes.push('It uploads every build with the release profile: ' + names(all.map(pom)) + '.' + rest);
  const named = all.filter((b) => !b.release && b.named);
  if (named.length) notes.push(pom(named[0]!) + ' already has a profile named release. Put the plugins of ours into it: two profiles cannot have the same name.');
  const shot = all.filter((b) => b.version.endsWith('-SNAPSHOT'));
  if (shot.length) notes.push('The version in ' + pom(shot[0]!) + ' is ' + shot[0]!.version + '. The file skips SNAPSHOT versions: write one without it to release.');
  const lacks = [...new Set(all.flatMap((b) => b.missing))];
  const apart = all.flatMap((b) => b.apart);
  if (apart.length) notes.push(names(apart) + ' ' + (apart.length > 1 ? 'do' : 'does') + ' not have the top pom.xml as the parent, so the release profile must be there too.');
  notes.push('We cannot look on Maven Central from here. The start of the groupId must be yours there: ' + names([...new Set(all.map((b) => b.group))]) + '.');
  const warn = lacks.length ? 'Maven Central asks for these in each pom.xml, and some are not there: ' + lacks.join(', ') + '. The file stops until you add them.' : '';
  return { ...way, warn, notes, sure: ready.length > 0, why: ready.length ? 'pom.xml already has the release profile.' : '' };
}

// ---------- crates.io ----------
function crates(f: RepoFacts, r: RegistryData): Way | null {
  const broken = unclear(f, 'Cargo.toml', r);
  if (!f.crates.length && !f.rust.length && !broken) return null;
  const all = f.crates.filter((c) => c.open && c.name), at = (c: { dir: string }): string => file(c.dir, 'Cargo.toml');
  const same = twice(all), loop = circle(all), loose = all.find((c) => c.unversioned.length), alike = all.find((c) => c.known && c.known !== c.name), bare = all.find((c) => !c.described || !c.licensed);
  const off = broken ? broken
    : !all.length ? (f.unread.includes('Cargo.toml') ? 'We saw no crate that can go to crates.io, but we did not see all files, so we cannot tell.' : 'No crate here can go to crates.io: they have publish = false, or no version.')
      : same ? stopsTwice('crate', same, r)
        : loop.length ? stopsLoop('crates', loop, r)
          : alike ? 'crates.io already has a crate named ' + alike.known + ', and sees ' + alike.name + ' as the same name. The crates.io file stops on that.'
          : loose ? at(loose) + ' uses ' + names(loose.unversioned) + ' without a version. crates.io needs a version for each dependency.'
            : bare ? at(bare) + ' has no ' + (bare.described ? 'license' : bare.licensed ? 'description' : 'description and no license') + '. crates.io refuses a crate without ' + (bare.described || bare.licensed ? 'it' : 'them') + '.' : '';
  const way = { ...NONE, text: 'Publishes a new version when you raise it in Cargo.toml.', names: all.map((c) => c.name), off };
  if (off) return way;
  const rest = more(f, 'Cargo.toml'), notes: string[] = [], lib = all.find((c) => c.lib);
  if (all.length > 1 || rest) notes.push('It publishes every crate without publish = false: ' + names(all.map((c) => c.name)) + '.' + rest + ' Set publish = false in one to leave it out.');
  const on = (s: OnRegistry['state']) => all.filter((c) => c.on.state === s), here = on('here'), fresh = on('free'), old = here.filter((c) => isLower(c.version, c.on.version));
  notes.push(...lookedUp(all, r));
  if (fresh.length) notes.push(names(fresh.map((c) => c.name)) + are(fresh) + ' not on crates.io yet. The first release needs a token. The setup checklist shows how.');
  if (fresh.length < all.length) notes.push('A crate that is on crates.io already needs a trusted publisher there. The setup checklist shows how.');
  if (old.length) notes.push('Cargo.toml of ' + names(old.map((c) => c.name)) + ' has an older version than crates.io. Raise it before you publish.');
  const warn = taken(f, on('other').map((c) => c.name), r);
  if (here.length) return { ...way, warn, notes, sure: true, why: (all.length === 1 ? 'this crate' : here[0]!.name) + ' is already on crates.io.' };
  return { ...way, warn, notes, why: lib && lib.on.state !== 'other' ? 'maybe a library, ' + lib.name + ' has a src/lib.rs, a description and a license.' : '' };
}

// ---------- Go ----------
function go(f: RepoFacts, r: RegistryData): Way | null {
  if (!f.modules.length) return null;
  const repo = f.owner + '/' + f.repo, ready = f.modules.filter((m) => m.version !== null), problem = (m: RepoFacts['modules'][number]): string => goProblem(m, repo);
  const at = (m: { dir: string }): string => file(m.dir, 'go.mod'), good = f.modules.filter((m) => !problem(m));
  const paths = ready.map((m) => ({ name: m.path })), same = twice(paths), bad = ready.map(problem).find(Boolean) ?? (ready.length || good.length ? '' : problem(f.modules[0]!));
  const off = bad ? bad + (f.fork && /address of this module/.test(bad) ? ' This repo is a fork.' : '') : same ? stopsTwice('module', same, r) : '';
  const way = { ...NONE, text: 'Tags a new version when you raise it in the VERSION file, and asks the Go proxy to fetch it.', names: (ready.length ? ready : good).map((m) => m.path), off };
  if (off) return way;
  const notes: string[] = [], rest = more(f, 'go.mod'), top = good.find((m) => m.dir === '.'), major = Math.max(majorIn(top?.path ?? ''), 1);
  if (!ready.length) {
    // One more than the newest tag, when it can stand in the go.mod of the top folder.
    const last = top && good.length === 1 ? /^v(\d+)\.(\d+)\.(\d+)$/.exec(f.goTag) : null;
    const next = last && Math.max(+last[1]!, 1) === major ? 'v' + last[1] + '.' + last[2] + '.' + (+last[3]! + 1) : major > 1 ? 'v' + major + '.0.0' : 'v0.1.0';
    notes.push('Add a file named VERSION next to ' + (good.length === 1 ? at(good[0]!) : 'the go.mod of each module you publish') + ', with one line such as ' + next + '. Without one the file stops.' + rest);
    const cannot = f.modules.filter((m) => !good.includes(m));
    if (cannot.length) notes.push('Not possible for ' + names(cannot.map(at)) + ': ' + problem(cannot[0]!));
  } else if (f.modules.length > 1 || rest) notes.push('It tags only the modules with a VERSION file: ' + names(ready.map((m) => m.path)) + '.' + rest);
  // A tag in front of the newest one is not a new version.
  if (top && f.goTag) notes.push('The newest version tag we know is ' + f.goTag + '. ' + (top.version ? 'VERSION says ' + top.version + '.' : 'Write a higher one in VERSION.'));
  const swaps = (ready.length ? ready : good).filter((m) => m.replaces);
  if (swaps.length) notes.push(at(swaps[0]!) + ' has a replace line that points to a folder. Go ignores it for the people who use your module.');
  notes.push('A version on the Go proxy can never be changed or taken back.');
  return { ...way, notes, sure: ready.length > 0, why: ready.length ? 'there is a VERSION file next to ' + at(ready[0]!) + '.' : '' };
}

const WAYS: Readonly<Record<PublishType, (f: RepoFacts, r: RegistryData) => Way | null>> = { npmPublish: npm, pypiPublish: pypi, mavenPublish: maven, cratesPublish: crates, goPublish: go };
// null: the repo has nothing for this registry.
export function wayOf(f: RepoFacts, r: RegistryData): Way | null {
  const way = WAYS[r.type](f, r), already = others(f, r);
  if (!way || !already) return way;
  // A second file that publishes is not what the user wants: only tests are likely.
  return way.off ? { ...way, already, tests: already } : { ...way, already, tests: already, why: '', sure: false, warn: [already + ' Do not keep two files that publish.', way.warn].filter(Boolean).join(' ') };
}
