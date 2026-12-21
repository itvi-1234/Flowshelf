// Turns what a repo says, and what the user picked, into blocks. Pure: the builder and the loaded
// pnpm action are passed in.
import type { createBuilder } from '../core/compile.ts';
import { isPublish } from '../core/registries.ts';
import type { ActionProps, Edge, Graph, GraphNode, PublishType, TypeName } from '../core/types.ts';
import type { LoadedAction } from '../ui/action-load.ts';
import { installOf } from './facts.ts';
import type { Install, JavaProject, Lang, NodePackage, PythonProject, RepoFacts } from './facts.ts';
import { nodeForRange, nodeFromFile, pythonForRange, pythonFromFile } from './versions.ts';
import type { Picked } from './versions.ts';

export type Builder = Pick<ReturnType<typeof createBuilder>, 'TEMPLATES' | 'PUBLISH' | 'defaults' | 'layout' | 'migrate'>;
// Only tests, only a publish block, or tests and then a publish block.
export type ChoiceId = 'tests' | PublishType | `test-${PublishType}`;
export function choiceOf(id: ChoiceId): { tests: boolean; publish: PublishType | null } {
  const type = id.replace(/^test-/, '');
  return { tests: type !== id || id === 'tests', publish: isPublish(type) ? type : null };
}
// One folder of the repo that has something to run. test and build: the commands, or ''.
export interface Part { id: string; lang: Lang; dir: string; name: string; test: string; build: string }

const LANG_ORDER: readonly Lang[] = ['node', 'python', 'go', 'java', 'rust'];
export const LANG_TITLE: Readonly<Record<Lang, string>> = { node: 'Node.js', python: 'Python', go: 'Go', java: 'Java', rust: 'Rust' };

function script(pm: Install['pm'], name: string): string { return name === 'test' && pm !== 'bun' ? pm + ' test' : pm + ' run ' + name; }
// A command that runs in a folder. Each step starts in the top folder.
function inDir(dir: string, command: string): string { return dir === '.' ? command : 'cd ' + dir + '\n' + command; }

function pytest(p: PythonProject): string {
  if (p.test === 'tox') return 'python -m tox -e py';
  if (p.tool === 'uv') return 'uv run --no-sync ' + (p.listed ? '' : '--with pytest ') + 'pytest';
  return p.tool === 'poetry' ? 'poetry run pytest' : 'python -m pytest';
}
function java(p: JavaProject): string {
  return p.tool === 'maven' ? (p.wrapper ? './mvnw' : 'mvn') + ' -B test' : (p.wrapper ? './gradlew' : 'gradle') + ' test';
}

// The folders with something to test or build, the top folder first.
export function partsOf(f: RepoFacts): Part[] {
  const out: Part[] = [];
  const add = (lang: Lang, dir: string, name: string, test: string, build = ''): void => { if (test || build) out.push({ id: lang + ':' + dir, lang, dir, name, test, build }); };
  for (const p of f.node) { const pm = installOf(f, p.dir).pm; add('node', p.dir, p.name, p.test && script(pm, p.test), p.build && script(pm, p.build)); }
  for (const p of f.python) add('python', p.dir, p.name, p.test && pytest(p));
  for (const d of f.go) add('go', d, '', 'go test ./...');
  for (const p of f.java) add('java', p.dir, '', java(p));
  // In a folder with a crate of its own, cargo test leaves the other crates of the workspace out.
  const many = (d: string): boolean => f.unread.includes('Cargo.toml') || f.crates.filter((c) => d === '.' || c.dir === d || c.dir.startsWith(d + '/')).length > 1;
  for (const d of f.rust) add('rust', d, '', 'cargo test' + (many(d) ? ' --workspace' : ''));
  return out;
}

// The parts that are ticked at first: the top folder of each language with tests, else the first
// folder with tests, else the first with a build.
export function firstParts(parts: readonly Part[]): string[] {
  const top = parts.filter((p) => p.dir === '.' && p.test);
  const one = parts.find((p) => p.test) ?? parts.find((p) => p.dir === '.') ?? parts[0];
  return (top.length ? top : one ? [one] : []).map((p) => p.id);
}

// ---------- versions ----------
export function nodeVersion(f: RepoFacts, pkg: NodePackage | undefined, usual: string): Picked {
  const dirs = [...new Set([pkg?.dir ?? '.', '.'])];
  for (const d of dirs) {
    for (const x of f.nodeFiles) { const v = x.dir === d ? nodeFromFile(x.text) : ''; if (v) return { version: v, why: 'from ' + x.name }; }
  }
  for (const p of [pkg, f.node.find((o) => o.dir === '.')]) {
    if (!p) continue;
    if (/^\d{1,3}(\.\d{1,3}){0,2}$/.test(p.volta)) return { version: p.volta, why: 'from volta in package.json' };
    const v = p.engines.trim() ? nodeForRange(p.engines, usual) : '';
    if (v) return { version: v, why: 'fits ' + p.engines.trim().slice(0, 40) + ' in package.json' };
  }
  return { version: usual, why: 'the usual one, the repo does not say' };
}
export function pythonVersion(f: RepoFacts, p: PythonProject | undefined, usual: string): Picked {
  const file = pythonFromFile(f.pythonVersionFile);
  if (file) return { version: file, why: 'from .python-version' };
  const v = p?.requires ? pythonForRange(p.requires, usual) : '';
  return v ? { version: v, why: 'fits ' + p!.requires.slice(0, 40) + ' in pyproject.toml' } : { version: usual, why: 'the newest one, the repo does not say' };
}

// ---------- installing ----------
// Used when package.json does not name a pnpm version: a lock file has only a format number, and
// each pnpm major writes its own (LOCKFILE_VERSION in the source of pnpm: 9.0 in 9 and 10, 6.0 in
// 8, 5.4 in 7). No address gives the whole list, so it is here.
const PNPM_BY_LOCK: ReadonlyArray<[number, string]> = [[9, '10'], [6, '8'], [5.3, '7']];
function pnpmVersion(i: Install, range: string): string {
  if (/^[\d.^~<>= x|-]{1,40}$/.test(range) && /\d/.test(range)) return range.trim();
  const n = parseFloat(i.info);
  return PNPM_BY_LOCK.find(([from]) => n >= from)?.[1] ?? 'latest';
}
function installCommand(f: RepoFacts, i: Install, pnpmRange: string): string {
  const lines: string[] = [];
  if (i.pm === 'npm') lines.push(i.locked ? 'npm ci' : 'npm install');
  // Quotes: a range such as ^10 or >=9 means something else to the shell.
  if (i.pm === 'pnpm') lines.push("npm install --global 'pnpm@" + (/^[\w.-]+$/.test(i.version) ? i.version : pnpmVersion(i, pnpmRange)) + "'", 'pnpm install' + (i.locked ? ' --frozen-lockfile' : ' --no-frozen-lockfile'));
  if (i.pm === 'yarn') {
    const one = i.version ? /^[01]\./.test(i.version) : i.info !== '2';
    // The runner already has yarn 1. A newer one comes from corepack, or from the repo (yarnPath).
    if (!one && !(f.yarnPath && i.dir === '.')) lines.push('npm install --global corepack', 'corepack enable', ...(i.version ? [] : ['corepack prepare yarn@stable --activate']));
    lines.push(one ? 'yarn install' + (i.locked ? ' --frozen-lockfile' : '') : 'yarn install' + (i.locked ? ' --immutable' : ' --no-immutable'));
  }
  if (i.pm === 'bun') lines.push('npm install --global bun', 'bun install' + (i.locked ? ' --frozen-lockfile' : ''));
  return inDir(i.dir, lines.join('\n'));
}
function pythonInstall(p: PythonProject): string {
  const lines: string[] = [], pip = 'python -m pip install ';
  if (p.tool === 'uv') lines.push(pip + 'uv', 'uv sync --locked' + (p.extra ? ' --extra ' + p.extra : p.group && p.group !== 'dev' ? ' --group ' + p.group : ''));
  else if (p.tool === 'poetry') lines.push(pip + 'poetry', 'poetry install' + (p.extra ? ' --extras ' + p.extra : ''), ...(p.listed || p.test === 'tox' ? [] : ['poetry run python -m pip install pytest']));
  else {
    if (p.group && !p.extra) lines.push(pip + '--upgrade pip');
    if (p.installable && p.test !== 'tox') lines.push(pip + (p.extra ? "-e '.[" + p.extra + "]'" : '-e .'));
    for (const r of p.reqs) lines.push(pip + '-r ' + r);
    if (p.group && !p.extra) lines.push(pip + '--group ' + p.group);
    if (p.test === 'pytest' && !p.listed) lines.push(pip + 'pytest');
  }
  if (p.test === 'tox') lines.push(pip + 'tox');
  return inDir(p.dir, lines.join('\n'));
}

// Is the pnpm action of use here? Then load it before makeGraph.
export function wantsPnpm(f: RepoFacts, picked: readonly Part[]): boolean {
  return picked.some((p) => { const i = p.lang === 'node' ? installOf(f, p.dir) : null; return i?.pm === 'pnpm' && i.dir === '.'; });
}

export interface MadeOptions { choice: ChoiceId; parts: readonly string[]; build: boolean; pnpm: LoadedAction | null }
export interface Made { graph: Graph; fileName: string; versions: string[] }

// A branch name that can stand in the Start block as it is: no comma, no pattern signs, no quotes.
export function plainBranch(name: string): boolean { return /^[\p{L}\p{N}._/@#%&=;()-]{1,200}$/u.test(name); }

export function makeGraph(B: Builder, f: RepoFacts, o: MadeOptions): Made {
  const nodes: GraphNode[] = [], edges: Edge[] = [], versions: string[] = [];
  const add = (type: string, props: object, after: string[]): string => {
    const id = 'n' + (nodes.length + 1);
    nodes.push({ id, type, x: 0, y: 0, props: { ...props } });
    for (const from of after) edges.push({ from, to: id });
    return id;
  };
  const usual = (type: string): string => B.defaults(type).version ?? '';

  // ---------- Start ----------
  const { tests, publish } = choiceOf(o.choice), r = publish && B.PUBLISH[publish];
  // The settings of the template with the same end. Only a publish block: the names of the guide,
  // and the files it looks at. A version outside of pyproject.toml changes without that file.
  const anyFile = publish === 'pypiPublish' && f.python.some((p) => p.name && !p.isPrivate && p.version === 'dynamic');
  const from = !r ? B.TEMPLATES.test!.nodes[0]![1] ?? {}
    : !tests ? { workflowName: r.title, fileName: r.workflow, paths: anyFile ? '' : r.pushPaths.join(', ') }
      : Object.values(B.TEMPLATES).find((t) => t.nodes.length > 2 && t.nodes.at(-1)![0] === publish)?.nodes[0]![1] ?? { workflowName: r.title, fileName: r.workflow, onPR: true };
  const wanted = String(from.fileName), taken = new Set(f.workflows.map((w) => w.slice(w.lastIndexOf('/') + 1).toLowerCase()));
  let fileName = wanted;
  for (let i = 2; taken.has(fileName.toLowerCase()); i++) fileName = wanted.replace(/(\.ya?ml)$/, '-' + i + '$1');
  const start = add('start', { ...from, fileName, onManual: true, ...(plainBranch(f.branch) ? { branches: f.branch } : {}), ...(f.branch ? { defaultBranch: f.branch } : {}) }, []);

  // ---------- tests, one chain per language ----------
  const picked = !tests ? [] : partsOf(f).filter((p) => o.parts.includes(p.id));
  const langs = LANG_ORDER.filter((l) => picked.some((p) => p.lang === l)), ends: string[] = [];
  for (const lang of langs) {
    const mine = picked.filter((p) => p.lang === lang);
    let last = add('checkout', { jobName: langs.length > 1 ? LANG_TITLE[lang] + ' tests' : mine.some((p) => p.test) ? 'Test' : 'Build' }, [start]);
    const then = (type: string, props: object): void => { last = add(type, props, [last]); };
    const command = (name: string, text: string, uses: string, isTest = false): void => then('runCommand', { name, command: text, uses, ...(isTest ? { isTest } : {}) });
    const where = (p: { dir: string }): string => (p.dir === '.' ? '' : ' in ' + p.dir);

    if (lang === 'node') {
      const first = f.node.find((p) => p.dir === mine[0]!.dir), v = nodeVersion(f, first, usual('setupNode'));
      versions.push('Node.js ' + v.version + ' (' + v.why + ')');
      then('setupNode', { version: v.version });
      // deps: a block gives installed packages, so Run tests can follow it. Other installs are
      // plain commands, which the builder cannot look into, so their tests are commands marked as tests.
      let deps = false;
      const installs: Install[] = [];
      for (const p of mine) { const i = installOf(f, p.dir); if (!installs.some((x) => x.dir === i.dir)) installs.push(i); }
      for (const i of installs) {
        const range = f.node.find((p) => p.dir === i.dir)?.pnpmRange ?? '';
        if (i.pm === 'npm' && i.dir === '.' && i.locked) { then('npmCi', {}); deps = true; }
        else if (i.pm === 'pnpm' && i.dir === '.' && i.locked && o.pnpm) {
          const own = f.node.find((p) => p.dir === '.')?.pm;
          const settings: ActionProps = {
            ...o.pnpm, with: { ...(own?.name === 'pnpm' && own.version ? {} : { version: pnpmVersion(i, range) }), run_install: 'true' },
            stepId: '', stepName: 'Install packages with pnpm', needs: ['code', 'node'] satisfies TypeName[], gives: ['deps'] satisfies TypeName[],
          };
          then('useAction', settings);
          deps = true;
        } else command('Install packages' + where(i), installCommand(f, i, range), 'node');
      }
      // One build for all the parts installed together, when their top folder has one.
      if (o.build) {
        const built = new Set<string>();
        for (const p of mine) {
          const i = installOf(f, p.dir), top = f.node.find((x) => x.dir === i.dir && x.build), dir = top ? top.dir : p.dir;
          const text = top ? script(i.pm, top.build) : p.build;
          if (!text || built.has(dir)) continue;
          built.add(dir);
          command('Build' + where({ dir }), inDir(dir, text), deps ? 'deps' : 'node');
        }
      }
      for (const p of mine) {
        if (!p.test) continue;
        if (deps) then('runTests', { language: 'node', command: p.dir === '.' && p.test === 'npm test' ? '' : inDir(p.dir, p.test) });
        else command('Run tests' + where(p), inDir(p.dir, p.test), 'node', true);
      }
    }
    if (lang === 'python') {
      const v = pythonVersion(f, f.python.find((p) => p.dir === mine[0]!.dir), usual('setupPython'));
      versions.push('Python ' + v.version + ' (' + v.why + ')');
      then('setupPython', { version: v.version });
      for (const p of mine) {
        const project = f.python.find((x) => x.dir === p.dir)!;
        command('Install packages' + where(p), pythonInstall(project), 'python');
        then('runTests', { language: 'python', command: inDir(p.dir, p.test) });
      }
    }
    if (lang === 'go') {
      then('setupGo', {});
      for (const p of mine) then('runTests', { language: 'go', command: p.dir === '.' ? '' : inDir(p.dir, p.test) });
    }
    if (lang === 'java') {
      const want = Math.max(0, ...f.java.filter((j) => mine.some((p) => p.dir === j.dir)).map((j) => +j.version || 0));
      then('setupJava', want > +usual('setupJava') ? { version: String(want) } : {});
      for (const p of mine) then('runTests', { language: 'java', command: inDir(p.dir, p.test) });
    }
    if (lang === 'rust') for (const p of mine) then('runTests', { language: 'rust', command: p.dir === '.' && p.test === 'cargo test' ? '' : inDir(p.dir, p.test) });
    ends.push(last);
  }
  if (publish) add(publish, {}, ends.length ? ends : [start]);
  return { graph: B.migrate(B.layout({ nodes, edges })), fileName, versions };
}
