import type { Route } from '../routes.ts';
import { url } from '../lib/url.ts';
import { GitHubLink } from './GitHubLink.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import { Wordmark } from './Wordmark.tsx';

type NavLink = { label: string; path: string; active: (r: Route) => boolean };

const NAV: NavLink[] = [
  { label: 'Guides', path: 'guides/npm.html', active: (r) => r.kind === 'guide' },
  { label: 'Builder', path: 'builder.html', active: (r) => r.kind === 'builder' },
  { label: 'Check', path: 'check.html', active: (r) => r.id === 'check' },
  { label: 'Errors', path: 'errors.html', active: (r) => r.id === 'errors' },
];

export function Header({ route }: { route: Route }) {
  return (
    <header className="topbar">
      <div className="wrap topbar__inner">
        <Wordmark />
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => {
            const active = n.active(route);
            return (
              <a key={n.path} href={url(n.path)} className={active ? 'is-current' : undefined} aria-current={active ? 'page' : undefined}>
                {n.label}
              </a>
            );
          })}
        </nav>
        <div className="topbar__end">
          <GitHubLink />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
