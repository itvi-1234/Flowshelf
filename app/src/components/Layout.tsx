import type { ReactNode } from 'react';
import type { Route } from '../routes.ts';
import { Header } from './Header.tsx';
import { Wordmark } from './Wordmark.tsx';

// The frame of the home and guide pages. The builder page has its own.
export function Layout({ route, children }: { route: Route; children: ReactNode }) {
  return (
    <div className="site">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header route={route} />
      <main id="main">{children}</main>
      <footer className="footer">
        <div className="wrap footer__inner">
          <Wordmark />
          <p>
            Ready CI files for publishing packages.
            {route.kind === 'guide' && (
              <>
                {' '}
                Tab design from <a href="https://rareui.com">Rare UI</a>.
              </>
            )}
          </p>
        </div>
      </footer>
    </div>
  );
}
