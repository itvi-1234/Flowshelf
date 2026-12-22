import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { App } from './App.tsx';
import { loadPage } from './pages/load.ts';
import { routeForPath, routes } from './routes.ts';
import { escapeHtml } from './html.ts';
import type { PageComponent } from './pages/load.ts';
import type { Rendered } from './html.ts';
import { THEME_HEAD_SCRIPT } from './lib/theme.ts';
import { url } from './lib/url.ts';
import { seoHead, sitemapXml } from './lib/seo.ts';
import { SITE_URL } from './lib/site.ts';
// The font file for Latin text. The page asks for it at once, so text shows in its own font sooner.
import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';

export { routes, routePath } from './routes.ts';

// render() is not async, so every page is loaded up front. A page that does not load fails only
// when it is rendered: in dev the other pages keep working.
type Loaded = { Page: PageComponent } | { error: unknown };
const pages = new Map<string, Loaded>();
await Promise.all(
  routes.map(async (r) => {
    try {
      pages.set(r.id, { Page: await loadPage(r) });
    } catch (error) {
      pages.set(r.id, { error });
    }
  }),
);

// path is the page path below the base: "", "builder.html", "guides/npm.html".
export function render(path: string): Rendered {
  const route = routeForPath(path);
  if (!route) throw new Error('no page for path ' + JSON.stringify(path));
  const loaded = pages.get(route.id);
  if (!loaded) throw new Error('no page for route ' + route.id);
  if ('error' in loaded) throw loaded.error;
  const { Page } = loaded;
  const html = renderToString(
    <StrictMode>
      <App route={route} Page={Page} />
    </StrictMode>,
  );
  const head = [
    `<script>${THEME_HEAD_SCRIPT}</script>`,
    `<title>${escapeHtml(route.title)}</title>`,
    `<meta name="description" content="${escapeHtml(route.description)}">`,
    `<link rel="icon" href="${escapeHtml(url('assets/favicon.svg'))}" type="image/svg+xml">`,
    `<link rel="preload" href="${escapeHtml(interLatin)}" as="font" type="font/woff2" crossorigin>`,
    ...seoHead(route, SITE_URL),
  ].join('\n');
  return { html, head, routeId: route.id };
}

// The sitemap of all pages, or '' when the build has no SITE_URL.
export function sitemap(): string {
  return SITE_URL ? sitemapXml(routes, SITE_URL) : '';
}
