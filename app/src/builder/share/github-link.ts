// The link that opens GitHub's page for a new file, filled in. GitHub does not write about the
// value part in its docs, so the page also copies the file: the user can paste it.
import type { Repo } from '../../lib/repo.ts';
import type { OutFile } from '../core/types.ts';

// GitHub answered addresses up to about 6000 characters and refused longer ones (tried on
// 2026-12-21, logged out). Stay below that.
export const MAX_URL = 5500;

export interface NewFileLink {
  href: string;
  // The file's text is in the address. When it is not, the user pastes it.
  filled: boolean;
}

// The parts of a branch name git allows. '' when it is fine, else the reason.
export function branchWhy(branch: string): string {
  if (!branch) return 'Type the branch, for example main.';
  if (branch.length > 200) return 'This branch name is too long.';
  if (/[\s~^:?*[\]\\\x00-\x1f\x7f]|\.\.|\/\/|@\{|^[/.-]|[/.]$/.test(branch)) return 'This is not a branch name.';
  return '';
}

function part(text: string): string { return text.split('/').map(encodeURIComponent).join('/'); }

export function newFileLink(repo: Repo, branch: string, file: Pick<OutFile, 'path' | 'text'>): NewFileLink {
  const base = 'https://github.com/' + encodeURIComponent(repo.owner) + '/' + encodeURIComponent(repo.repo) + '/new/' + part(branch) + '?filename=' + part(file.path);
  // Every letter takes at least one place: no need to encode a file that cannot fit.
  if (file.text.length <= MAX_URL) {
    try {
      const href = base + '&value=' + encodeURIComponent(file.text);
      if (href.length <= MAX_URL) return { href, filled: true };
    } catch { /* half of an emoji: it cannot be in an address */ }
  }
  return { href: base, filled: false };
}

// Files a workflow needs come before the workflow itself, so it finds them when it first runs. A
// text that goes inside another file is not a new file, so it is left out.
export function inOrder(files: OutFile[]): OutFile[] {
  return [...files.filter((f) => !f.main && !f.into), ...files.filter((f) => f.main)];
}

export type BranchAnswer = { branch: string } | { why: string };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Asks GitHub for the default branch. GitHub answers every address of the new file page with its
// login page when logged out, also for a branch that is not there, so HEAD cannot be checked.
export async function defaultBranch(repo: Repo, get: Fetch, now: () => number = Date.now): Promise<BranchAnswer> {
  let res: Response;
  try {
    res = await get('https://api.github.com/repos/' + repo.owner + '/' + repo.repo, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10_000) });
  } catch { return { why: 'GitHub did not answer. Type the branch.' }; }
  if (res.status === 404) return { why: 'GitHub shows no public repo with this name. If it is private, type the branch.' };
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000, mins = Math.ceil((reset - now()) / 60_000);
    const when = res.headers.get('x-ratelimit-remaining') === '0' && mins > 0 && mins <= 60 ? ' Try again in ' + mins + (mins === 1 ? ' minute' : ' minutes') + ', or type the branch.' : ' Type the branch.';
    return { why: 'GitHub does not take more questions from you now.' + when };
  }
  try {
    const data: unknown = res.ok ? await res.json() : null;
    const branch = data && typeof data === 'object' ? (data as { default_branch?: unknown }).default_branch : '';
    if (typeof branch === 'string' && !branchWhy(branch)) return { branch };
  } catch { /* not the answer we know */ }
  return { why: 'GitHub did not say which branch is the default. Type it.' };
}
