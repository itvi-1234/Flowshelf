// The user's GitHub repo: reads a pasted name or link, and keeps the name in this browser, so
// the user types it once.
export interface Repo { owner: string; repo: string }

const KEY = 'flowshelf-repo';
const MAX = 2000;
// GitHub's own rules: an owner has letters, digits and single dashes; a repo also . and _.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
// First parts of github.com addresses that are pages of GitHub, not an owner.
const PAGES = new Set(['about', 'apps', 'collections', 'contact', 'enterprise', 'explore', 'features', 'issues', 'login', 'marketplace', 'new', 'notifications', 'orgs', 'pricing', 'pulls', 'search', 'security', 'settings', 'signup', 'site', 'sponsors', 'stars', 'topics', 'trending', 'users']);

// 'owner/repo', or any github.com link or git address of a repo. null when it is neither.
export function parseRepo(text: string): Repo | null {
  let t = text.trim();
  if (!t || t.length > MAX || /\s/.test(t)) return null;
  // A link has the host first. Without a host it must be exactly owner/repo.
  const host = /^(?:git\+)?(?:(?:https?|ssh|git):\/\/)?(?:[^/@:]*@)?(?:www\.)?github\.com(?::\d+\/|[/:])/i.exec(t);
  if (host) t = t.slice(host[0].length).split(/[?#]/)[0]!;
  const parts = t.split('/').filter((p, i, all) => p !== '' || i < all.length - 1);
  if (host ? parts.length < 2 : parts.length !== 2) return null;
  const owner = parts[0]!, repo = parts[1]!.replace(/\.git$/i, '');
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === '.' || repo === '..') return null;
  if (host && PAGES.has(owner.toLowerCase())) return null;
  return { owner, repo };
}

// ---------- the saved name ----------
const subs = new Set<(name: string) => void>();
// Used when the browser does not let the page save anything.
let memory = '';

function clean(name: string | null): string {
  const r = name ? parseRepo(name) : null;
  return r ? r.owner + '/' + r.repo : '';
}

// 'owner/repo', or '' when it is not known. Not for the first render: it reads browser storage.
export function readRepoName(): string {
  try { return clean(window.localStorage.getItem(KEY)) || memory; } catch { return memory; }
}

// Keeps the name. Anything that is not a repo name clears it.
export function saveRepoName(name: string): void {
  const next = clean(name);
  if (next === readRepoName()) return;
  memory = next;
  try {
    if (next) window.localStorage.setItem(KEY, next);
    else window.localStorage.removeItem(KEY);
  } catch { /* only for this visit */ }
  for (const fn of [...subs]) fn(next);
}

// Calls fn with the new name when it changes, also from another tab. Returns the way to stop.
export function onRepoName(fn: (name: string) => void): () => void {
  const other = (e: StorageEvent): void => { if (e.key === KEY || e.key === null) fn(readRepoName()); };
  subs.add(fn);
  if (typeof window !== 'undefined') window.addEventListener('storage', other);
  return () => {
    subs.delete(fn);
    if (typeof window !== 'undefined') window.removeEventListener('storage', other);
  };
}
