// The versions of an action. The list comes from jsDelivr, which has no hourly limit; GitHub is
// asked only when that list has nothing to use. No DOM here: fetch is passed in.
import { rawUrls, refError } from '../core/action-meta.ts';
import type { ActionRef } from '../core/action-meta.ts';
import { LoadError, httpError } from './net.ts';
import type { FetchFn } from './net.ts';

export type RepoPath = Pick<ActionRef, 'owner' | 'repo' | 'sub'>;
// ref: the tag to load, or HEAD. noRelease: the action has no release, so HEAD is used.
export interface FoundRef { ref: string; noRelease: boolean }

// 6, 6.1 or 6.1.0. Anything after the numbers (6.1.0-beta, 1.0.0a0) is a test version.
const VERSION = /^\d{1,9}(\.\d{1,9}){0,2}$/;
const MAX_VERSIONS = 100;

// A part that is not there counts as lower: 6 is a tag that moves, 6.1.0 is one release.
function compare(x: string, y: string): number {
  const a = x.split('.'), b = y.split('.');
  for (let i = 0; i < 3; i++) {
    const d = Number(b[i] ?? -1) - Number(a[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

// The versions to choose from, newest first, without test versions. Moving tags such as 6 are left
// out when a full version of the same number is there.
export function stableVersions(all: readonly string[]): string[] {
  const good = [...new Set(all.filter((v) => VERSION.test(v)))];
  const longer = new Set<string>();
  for (const v of good) for (let i = v.lastIndexOf('.'); i > 0; i = v.lastIndexOf('.', i - 1)) longer.add(v.slice(0, i));
  return good.filter((v) => !longer.has(v)).sort(compare).slice(0, MAX_VERSIONS);
}

export function versionsUrl(r: Pick<RepoPath, 'owner' | 'repo'>): string {
  return 'https://data.jsdelivr.com/v1/packages/gh/' + encodeURIComponent(r.owner) + '/' + encodeURIComponent(r.repo);
}

// [] when the repo has no versions, or when they cannot be read.
export async function findVersions(r: Pick<RepoPath, 'owner' | 'repo'>, get: FetchFn): Promise<string[]> {
  const res = await get(versionsUrl(r));
  if (!res.ok) return [];
  const data: unknown = await res.json().catch(() => null);
  const list = data && typeof data === 'object' && 'versions' in data ? data.versions : null;
  if (!Array.isArray(list)) return [];
  return stableVersions(list.slice(0, 5000).map((v: unknown) => (v && typeof v === 'object' && 'version' in v ? String(v.version) : '')));
}

async function hasAction(r: RepoPath, ref: string, get: FetchFn): Promise<boolean> {
  for (const address of rawUrls(r, ref)) {
    const res = await get(address);
    if (res.ok) return true;
    if (res.status !== 404) throw httpError(res);
  }
  return false;
}

// The list has 6.1.0 for the tag v6.1.0 as well as for 6.1.0. The right tag has the action in it.
async function tagOf(r: RepoPath, version: string, get: FetchFn): Promise<string> {
  for (const tag of ['v' + version, version]) if (await hasAction(r, tag, get)) return tag;
  return '';
}

// The tag of a version from the list ('' for the newest one).
export async function findRef(r: RepoPath, version: string, get: FetchFn): Promise<FoundRef> {
  const want = version || (await findVersions(r, get).catch(() => []))[0] || '';
  if (want) {
    const tag = await tagOf(r, want, get);
    if (tag) return { ref: tag, noRelease: false };
    if (version) throw new LoadError('There is no action.yml in version ' + version + '.');
  } else if (!(await hasAction(r, 'HEAD', get))) {
    throw new LoadError('There is no public action with this name.');
  }
  const res = await get('https://api.github.com/repos/' + encodeURIComponent(r.owner) + '/' + encodeURIComponent(r.repo) + '/releases/latest');
  if (res.ok) {
    const data: unknown = await res.json().catch(() => null);
    const tag = data && typeof data === 'object' && 'tag_name' in data ? String(data.tag_name) : '';
    if (tag && !refError(tag)) return { ref: tag, noRelease: false };
  } else if (res.status !== 404) {
    throw httpError(res);
  }
  if (want) throw new LoadError('There is no action.yml in the newest version (' + want + '). Type owner/repo@version to use another one.');
  return { ref: 'HEAD', noRelease: true };
}
