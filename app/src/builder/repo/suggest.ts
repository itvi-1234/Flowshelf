// From what a repo says to the choices the user gets. Pure. It never picks one: a package.json is
// also in apps that never go to npm. The repo only sorts the choices and gives the reason.
import type { RegistryData } from '../core/blocks-data.ts';
import type { PublishType } from '../core/types.ts';
import { installOf } from './facts.ts';
import type { RepoFacts } from './facts.ts';
import { partsOf, plainBranch } from './make-graph.ts';
import type { ChoiceId } from './make-graph.ts';
import { folder, names, npmPackages, wayOf } from './ways.ts';

export interface Link { page: string; text: string }
export interface Choice {
  id: ChoiceId;
  title: string;
  text: string;
  // The reason after the word Suggested, or ''.
  suggested: string;
  // Why it cannot be picked, or ''.
  off: string;
  // Said before the user picks it, or ''.
  warn: string;
  // Things to know or do first, shown once it is picked.
  notes: string[];
  link: Link | null;
}
export interface Advice { found: string[]; notes: string[]; choices: Choice[] }

export type Registries = Readonly<Record<PublishType, RegistryData>>;

export function suggest(f: RepoFacts, registries: Registries): Advice {
  const parts = partsOf(f), found: string[] = [], notes: string[] = [];
  const tests = parts.some((p) => p.test), ready = parts.length > 0;
  const testChoice: Choice = {
    id: 'tests', title: tests || !ready ? 'Only run tests' : 'Only check the build', suggested: '', link: null, warn: '', notes: [],
    text: tests || !ready ? 'Runs your tests on pushes and pull requests.' : 'We found no tests, so this checks that the build works.',
    off: ready ? '' : 'We found no tests and no build command.',
  };

  // ---------- one or two choices for each registry the repo has files for ----------
  const ways = Object.values(registries).flatMap((r) => { const way = wayOf(f, r); return way ? [{ r, way }] : []; }), can = ways.filter((x) => !x.way.off);
  // One is suggested: a registry that has it already comes before a guess. None when a workflow that
  // we did not see could publish already.
  const best = f.unlisted ? undefined : can.find((x) => x.way.sure) ?? can.find((x) => x.way.why);
  const choices: Choice[] = [testChoice];
  for (const { r, way } of ways) {
    const { off, warn } = way, why = best?.r === r ? way.why : '';
    const link: Link = { page: r.guide, text: 'Open the ' + r.name + ' guide' };
    const both = !off && tests;
    choices.push({ id: r.type, title: r.title, text: way.text, suggested: both ? '' : why, off, warn, notes: way.notes, link });
    if (both) choices.push({ id: `test-${r.type}`, title: 'Test, then ' + r.title.charAt(0).toLowerCase() + r.title.slice(1), text: 'Runs your tests first. ' + way.text, suggested: why, off, warn, notes: way.notes, link });
  }
  // With more than one registry, the reason of one does not speak for the repo.
  if (!best && ready) testChoice.suggested = (ways.length === 1 ? ways[0]!.way.tests : '') || (ways.find((x) => x.way.already)?.way.already ?? '');
  if (can.length > 1) {
    notes.push('This repo can publish to ' + names(can.map((x) => x.r.name)) + '. One workflow holds one publish block, so make a workflow for each. Choose one now, copy its files to your repo, then start from the repo again for the next one.');
  }

  // ---------- what we found ----------
  const say = (all: string[], one: string, many: string): void => { if (all.length) found.push((all.length > 1 ? all.length + ' ' + many : one) + ': ' + names(all)); };
  if (f.branch) found.push('Default branch: ' + f.branch);
  if (f.node.length) {
    const i = installOf(f, f.node[0]!.dir), how = i.pm + (i.locked ? '' : ' (no lock file)');
    const open = npmPackages(f).map((p) => p.name), named = [...new Set(f.node.filter((p) => p.name).map((p) => p.name))];
    if (open.length) say(open, 'npm package', 'npm packages without "private": true');
    else if (named.length) say(named, 'Package', 'packages');
    else found.push('package.json in ' + folder(f.node[0]!.dir));
    found.push('Installs with ' + how);
  }
  if (f.python.length) { const named = f.python.filter((p) => p.name).map((p) => p.name); if (named.length) say(named, 'Python project', 'Python projects'); else found.push('Python files'); }
  if (f.modules.length) say(f.modules.map((m) => m.path || folder(m.dir)), 'Go module', 'Go modules');
  if (f.java.length) say(f.java.map((p) => (p.tool === 'maven' ? 'Maven' : 'Gradle') + ' in ' + folder(p.dir)), 'Java project', 'Java projects');
  const crates = f.crates.map((c) => c.name).filter(Boolean);
  if (crates.length) say(crates, 'Rust crate', 'Rust crates'); else if (f.rust.length) say(f.rust.map(folder), 'Rust project', 'Rust projects');
  if (f.workflows.length) say(f.workflows.map((w) => w.slice(w.lastIndexOf('/') + 1)), 'Workflow already there', 'workflows already there');
  if (f.partial) notes.push(f.partial);
  if (f.unlisted && can.length) notes.push('We may not see all workflows of this repo. If one of them publishes already, do not add a second one.');
  if (!f.branch) notes.push('We do not know the default branch, so check it in the Start block.');
  else if (!plainBranch(f.branch)) notes.push('The Branches field cannot hold the name of your default branch, ' + f.branch + '. Without it, a push does not start the workflow. Write it into the file by hand.');

  // The suggested one first, then the others as they are, then the ones that cannot be picked. With
  // a suggested registry, its choices come before the tests.
  const group = (c: Choice): number => (c.off ? 3 : c.suggested ? 0 : best && c.link?.page === best.r.guide ? 1 : 2);
  const at = new Map(choices.map((c, i) => [c, i]));
  choices.sort((a, b) => group(a) - group(b) || at.get(a)! - at.get(b)!);
  return { found, notes, choices };
}
