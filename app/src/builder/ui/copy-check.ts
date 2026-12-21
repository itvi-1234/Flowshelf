// What to tell the user before a file leaves the page. No DOM in here.
import type { CompileResult, OutFile, Problem } from '../core/types.ts';

// The problems that must be fixed before this file is used, the ones about a secret first. The files
// that go with the workflow are the same whatever the blocks are, so only the workflow has any.
export function copyProblems(result: CompileResult, file: OutFile | undefined): Problem[] {
  if (!file?.main) return [];
  const errors = result.problems.filter((p) => p.level === 'error');
  return [...errors.filter((p) => p.code === 'secret'), ...errors.filter((p) => p.code !== 'secret')];
}

export function copyTitle(problems: Problem[]): string {
  if (problems.some((p) => p.code === 'secret')) return 'This file may hold a secret';
  return problems.length === 1 ? '1 thing to fix first' : problems.length + ' things to fix first';
}
