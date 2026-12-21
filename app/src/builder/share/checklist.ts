// What the user must set outside the workflow file, made from the blocks and the files. The steps
// for each registry are in setup.ts.
import type { Repo } from '../../lib/repo.ts';
import { url } from '../../lib/url.ts';
import type { RegistryData } from '../core/blocks-data.ts';
import type { CompileResult, Graph, OutFile, PublishType } from '../core/types.ts';
import { inOrder } from './github-link.ts';
import { moreItems } from './more-items.ts';
import { insideSteps, setupOf } from './setup.ts';

// One thing to fill in. value '' means the page does not know it yet: hint says what goes there.
export interface CheckField { label: string; value: string; hint?: string }
export interface CheckLink { label: string; href: string }
export interface CheckItem {
  // Changes when the values change, so an old tick does not stay on a new value.
  id: string;
  title: string;
  // When or why, in one or two sentences.
  why?: string;
  steps?: string[];
  fields?: CheckField[];
  // Files to add to the repo, each with a Copy button.
  files?: OutFile[];
  links?: CheckLink[];
  // Done after the workflow is merged.
  after?: true;
}
export interface Checklist {
  items: CheckItem[];
  // Things the page cannot check, said in plain words.
  notes: string[];
}

// Lines of a YAML file without the lines that are only a comment.
function codeLines(text: string): string[] { return text.split('\n').filter((l) => !/^\s*#/.test(l)); }

// The names in secrets.NAME, secrets['NAME'] (or vars), in the order they are found.
export function namesIn(files: OutFile[], of: 'secrets' | 'vars'): string[] {
  const re = new RegExp('(?<![\\w.-])' + of + "(?:\\.([A-Za-z_][\\w-]{0,200})|\\[\\s{0,9}'([A-Za-z_][\\w-]{0,200})'\\s{0,9}\\])", 'gi');
  const found = new Map<string, string>();
  for (const f of files) {
    if (f.lang !== 'yaml') continue;
    for (const line of codeLines(f.text)) {
      // Only inside an expression: ${{ }} or if:.
      if (!line.includes('${{') && !/^\s*(?:- )?if:/.test(line)) continue;
      for (const m of line.matchAll(re)) {
        const name = (m[1] ?? m[2]!);
        // GitHub reads these names without looking at upper and lower case, and gives GITHUB_TOKEN itself.
        if (name.toUpperCase() !== 'GITHUB_TOKEN' && !found.has(name.toUpperCase())) found.set(name.toUpperCase(), name);
      }
    }
  }
  return [...found.values()];
}

export type Registries = Readonly<Record<PublishType, RegistryData>>;

export function makeChecklist(graph: Graph, result: CompileResult, repo: Repo | null, registries: Registries): Checklist {
  const { files } = result, main = files.find((f) => f.main), items: CheckItem[] = [], notes: string[] = [];
  if (!main) return { items, notes };
  const used = graph.nodes.filter((n) => Object.hasOwn(result.jobOf, n.id));
  const r = Object.values(registries).find((x) => used.some((n) => n.type === x.type)) ?? null;
  const page = repo ? 'https://github.com/' + repo.owner + '/' + repo.repo : '';
  // The secrets of the block are kept in its environment: setup.ts tells about them.
  const secrets = namesIn(files, 'secrets').filter((s) => !r?.secrets.includes(s)), vars = namesIn(files, 'vars');

  const start = graph.nodes.find((n) => n.type === 'start')?.props, said = start && typeof start === 'object' ? (start as { defaultBranch?: unknown }).defaultBranch : '';
  const setup = r ? setupOf({ r, repo, page, fileName: main.path.split('/').pop()!, branch: typeof said === 'string' ? said : '' }) : [];
  items.push(...setup.filter((i) => !i.after));
  for (const f of files.filter((x) => x.into)) {
    items.push({ id: 'inside:' + f.path, title: 'Put this inside your ' + f.into, why: 'It is not a file of its own. Without it the workflow stops.', steps: insideSteps(f.into!), files: [f] });
  }

  if (secrets.length) {
    items.push({
      id: 'secrets:' + secrets.join(','), title: secrets.length === 1 ? 'Add the secret on GitHub' : 'Add the secrets on GitHub',
      why: 'The files read ' + (secrets.length === 1 ? 'this name' : 'these names') + '. A secret that is missing is empty in the run.',
      steps: ['In your repo: Settings, then Secrets and variables, then Actions, then New repository secret.', 'Copy the name, paste your value, click Add secret.'],
      fields: secrets.map((s) => ({ label: 'Name', value: s })),
      links: page ? [{ label: 'Open the secrets of ' + repo!.repo, href: page + '/settings/secrets/actions' }] : [],
    });
  }
  if (vars.length) {
    items.push({
      id: 'vars:' + vars.join(','), title: vars.length === 1 ? 'Add the variable on GitHub' : 'Add the variables on GitHub',
      why: 'The files read ' + (vars.length === 1 ? 'this name' : 'these names') + '. A variable that is missing is empty in the run.',
      steps: ['In your repo: Settings, then Secrets and variables, then Actions, then the Variables tab, then New repository variable.', 'Copy the name, type your value, click Add variable.'],
      fields: vars.map((s) => ({ label: 'Name', value: s })),
      links: page ? [{ label: 'Open the variables of ' + repo!.repo, href: page + '/settings/variables/actions' }] : [],
    });
  }

  items.push(...moreItems(used, page));

  // The merge comes last: the workflow can run at once, and it needs what is set above.
  const all = inOrder(files);
  if (items.length || all.length > 1) {
    items.push({
      id: 'files:' + all.map((f) => f.path).join(','), title: all.length > 1 ? 'Add the files and merge them' : 'Add the file and merge it',
      why: (items.length ? 'Do this after the steps above: the workflow can run as soon as it is on your default branch.' : 'Merge them into your default branch.') + (all.length > 1 ? ' Merge all ' + all.length + ' files together, the workflow needs the others.' : ''),
      files: all, links: r ? [{ label: 'Open our ' + r.name + ' guide', href: url(r.guide) }] : [],
    });
  }
  items.push(...setup.filter((i) => i.after));

  if (used.some((n) => n.type === 'useAction')) notes.push('We cannot tell what the actions you added need. Read their pages.');
  if (used.some((n) => n.type === 'runCommand')) notes.push('We cannot tell what your own commands need.');
  return { items, notes };
}

// ---------- ticks, kept in this browser for each repo ----------
export type TickStorage = Pick<Storage, 'getItem' | 'setItem'>;
export const TICKS_KEY = 'flowshelf-checklist-v1';
const MAX_REPOS = 30, MAX_TICKS = 40;

// [repo, ids] pairs, the newest first. A list and not an object, so a repo can have any name.
function readAll(storage: TickStorage | null): Array<[string, string[]]> {
  try {
    const data: unknown = JSON.parse(storage?.getItem(TICKS_KEY) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data.filter((x): x is [string, string[]] => Array.isArray(x) && typeof x[0] === 'string' && Array.isArray(x[1]) && x[1].every((i: unknown) => typeof i === 'string')).slice(0, MAX_REPOS);
  } catch { return []; }
}
// repo: 'owner/repo', or '' when it is not known.
export function readTicks(storage: TickStorage | null, repo: string): string[] {
  return readAll(storage).find(([r]) => r === repo.toLowerCase())?.[1] ?? [];
}
// Returns false when the browser does not keep it.
export function saveTicks(storage: TickStorage | null, repo: string, ids: string[]): boolean {
  if (!storage) return false;
  const key = repo.toLowerCase(), rest = readAll(storage).filter(([r]) => r !== key);
  try { storage.setItem(TICKS_KEY, JSON.stringify([[key, ids.slice(-MAX_TICKS)], ...rest].slice(0, MAX_REPOS))); return true; } catch { return false; }
}
