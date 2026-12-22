import { describe, expect, test } from 'vitest';
import { routes } from '../../src/routes.ts';
import { jsonLd, pageName, pageUrl, seoHead, sitemapXml, structuredData } from '../../src/lib/seo.ts';

const SITE = 'https://example.github.io/Shipblocks/';
const byId = (id: string) => routes.find((r) => r.id === id)!;

describe('seo head', () => {
  test('nothing without a site address', () => {
    expect(seoHead(byId('home'), '')).toEqual([]);
  });

  test('every page has its own canonical link and a link preview', () => {
    const canon = new Set<string>();
    for (const r of routes) {
      const head = seoHead(r, SITE).join('\n');
      const href = head.match(/<link rel="canonical" href="([^"]+)">/)?.[1];
      expect(href).toBe(pageUrl(r, SITE));
      canon.add(href!);
      expect(head).toContain(`<meta property="og:image" content="${SITE}assets/og.png">`);
      expect(head).toContain('<meta name="twitter:card" content="summary_large_image">');
      expect(head).toContain('<script type="application/ld+json">');
    }
    expect(canon.size).toBe(routes.length);
  });

  test('the page name leaves out the site name', () => {
    for (const r of routes) {
      expect(pageName(r)).not.toMatch(/shipblocks$/);
      expect(r.title).toMatch(/GitHub Actions/);
    }
  });

  test('structured data has the right type per page', () => {
    expect(structuredData(byId('home'), SITE)['@type']).toBe('WebSite');
    expect(structuredData(byId('builder'), SITE)['@type']).toBe('WebApplication');
    const guide = routes.find((r) => r.kind === 'guide')!;
    const graph = structuredData(guide, SITE)['@graph'] as { '@type': string }[];
    expect(graph.map((g) => g['@type'])).toEqual(['TechArticle', 'BreadcrumbList']);
  });

  test('JSON in a script tag can not close the tag', () => {
    const out = jsonLd({ name: '</script><b>' });
    expect(out).not.toContain('</script><b>');
    expect(JSON.parse(out.replace(/^<script[^>]*>|<\/script>$/g, ''))).toEqual({ name: '</script><b>' });
  });
});

describe('sitemap', () => {
  test('lists every page once', () => {
    const xml = sitemapXml(routes, SITE);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(routes.map((r) => pageUrl(r, SITE)));
    expect(locs).toContain(SITE);
  });
});
