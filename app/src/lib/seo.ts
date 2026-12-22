// What search engines and link previews read in the head of a page: the canonical link, the
// social card (Open Graph) and structured data (JSON-LD), and the sitemap. All of it needs the full
// address of the site, so without one (dev, tests) a page gets none of it.

import { escapeHtml } from '../html.ts';
import { routePath } from '../routes.ts';
import type { Route } from '../routes.ts';

export const SITE_NAME = 'shipblocks';
const BRAND = ' · ' + SITE_NAME;

// The picture of a link preview. scripts/site-plugin.ts copies it into the site.
export const SOCIAL_IMAGE = { path: 'assets/og.png', width: 1200, height: 630, alt: 'shipblocks: ready GitHub Actions for publishing packages to npm, PyPI, Maven Central, crates.io and Go.' };

// The name of a page without the site name: "Publish to npm from GitHub Actions".
export function pageName(route: Route): string {
  return route.title.endsWith(BRAND) ? route.title.slice(0, -BRAND.length) : route.title;
}

// site is the full address of the home page and ends with "/".
export function pageUrl(route: Route, site: string): string {
  return site + routePath(route);
}

type Json = { [key: string]: unknown };

export function structuredData(route: Route, site: string): Json {
  const url = pageUrl(route, site);
  const website: Json = { '@type': 'WebSite', '@id': site + '#website', url: site, name: SITE_NAME };
  const context = 'https://schema.org';
  if (route.kind === 'home') return { '@context': context, ...website, description: route.description, inLanguage: 'en' };
  if (route.kind === 'guide') {
    return {
      '@context': context,
      '@graph': [
        {
          '@type': 'TechArticle', '@id': url + '#article', headline: pageName(route), description: route.description,
          url, mainEntityOfPage: url, image: site + SOCIAL_IMAGE.path, inLanguage: 'en', isPartOf: website,
        },
        {
          '@type': 'BreadcrumbList', '@id': url + '#breadcrumb',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: SITE_NAME, item: site },
            { '@type': 'ListItem', position: 2, name: route.name ?? pageName(route), item: url },
          ],
        },
      ],
    };
  }
  return {
    '@context': context, '@type': 'WebApplication', '@id': url + '#app', name: pageName(route), url, description: route.description,
    applicationCategory: 'DeveloperApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript.', inLanguage: 'en', isPartOf: website,
  };
}

// JSON inside a script tag: "<" is written as \u003c, so the text can never close the tag.
export function jsonLd(data: Json): string {
  return '<script type="application/ld+json">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>';
}

export function seoHead(route: Route, site: string): string[] {
  if (!site) return [];
  const url = pageUrl(route, site), image = site + SOCIAL_IMAGE.path;
  const meta = (attr: 'property' | 'name', key: string, value: string) => `<meta ${attr}="${key}" content="${escapeHtml(value)}">`;
  return [
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    meta('property', 'og:type', route.kind === 'guide' ? 'article' : 'website'),
    meta('property', 'og:site_name', SITE_NAME),
    meta('property', 'og:title', pageName(route)),
    meta('property', 'og:description', route.description),
    meta('property', 'og:url', url),
    meta('property', 'og:image', image),
    meta('property', 'og:image:width', String(SOCIAL_IMAGE.width)),
    meta('property', 'og:image:height', String(SOCIAL_IMAGE.height)),
    meta('property', 'og:image:alt', SOCIAL_IMAGE.alt),
    meta('name', 'twitter:card', 'summary_large_image'),
    jsonLd(structuredData(route, site)),
  ];
}

export function sitemapXml(routes: readonly Route[], site: string): string {
  const urls = routes.map((r) => `  <url><loc>${escapeHtml(pageUrl(r, site))}</loc></url>`);
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n');
}
