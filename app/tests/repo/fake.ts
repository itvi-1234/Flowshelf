// A made-up GitHub, npm, PyPI and crates.io for the tests.
import type { FetchFn } from '../../src/builder/repo/read-repo.ts';

export interface Fake {
  files: Record<string, string>;
  // Files that can be run, such as mvnw.
  runs?: string[];
  branch?: string;
  fork?: boolean;
  truncated?: boolean;
  npm?: Record<string, { version: string; repository?: unknown }>;
  pypi?: Record<string, { version: string; url?: string }>;
  crates?: Record<string, { name?: string; version: string; repository?: string }>;
  // An answer of our own for an address, before the usual ones.
  answer?: (url: string) => Response | null;
}
const json = (o: unknown): Response => new Response(JSON.stringify(o));
const none = (): Response => new Response('not found', { status: 404 });

export function fakeNet(f: Fake): { fetch: FetchFn; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async fetch(url) {
      calls.push(url);
      const own = f.answer?.(url);
      if (own) return own;
      const u = new URL(url), at = u.pathname.split('/').slice(1).map(decodeURIComponent);
      if (u.host === 'api.github.com') {
        if (u.pathname.includes('/git/trees/')) return json({ truncated: f.truncated ?? false, tree: Object.keys(f.files).map((path) => ({ path, type: 'blob', mode: f.runs?.includes(path) ? '100755' : '100644' })) });
        return json({ full_name: at[1] + '/' + at[2], default_branch: f.branch ?? 'main', fork: f.fork ?? false });
      }
      if (u.host === 'raw.githubusercontent.com') { const t = f.files[at.slice(3).join('/')]; return t === undefined ? none() : new Response(t); }
      if (u.host === 'registry.npmjs.org') { const p = f.npm?.[at.slice(0, -1).join('/')]; return p ? json(p) : none(); }
      if (u.host === 'pypi.org') { const p = f.pypi?.[at[1]!]; return p ? json({ info: { version: p.version, project_urls: { Source: p.url ?? null } } }) : none(); }
      if (u.host === 'crates.io') { const c = f.crates?.[at[3]!]; return c ? json({ crate: { name: c.name ?? at[3], max_stable_version: c.version, repository: c.repository ?? null } }) : none(); }
      return none();
    },
  };
}
export const pkg = (o: object): string => JSON.stringify(o);
