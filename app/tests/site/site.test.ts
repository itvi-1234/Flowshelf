import { describe, expect, test } from 'vitest';
import { REGISTRIES, routeForPath, routePath, routes } from '../../src/routes.ts';
import { fillTemplate, HEAD_MARK, ROOT_MARK } from '../../src/html.ts';
import { staticFiles } from '../../scripts/site-plugin.ts';

describe('routes', () => {
  test('keep the page URLs', () => {
    expect(routes.map((r) => r.file).sort()).toEqual(
      ['builder.html', 'check.html', 'errors.html', 'index.html', ...REGISTRIES.map((r) => `guides/${r}.html`)].sort(),
    );
  });

  test('every route is found from its own path', () => {
    for (const r of routes) expect(routeForPath(routePath(r))).toBe(r);
    expect(routeForPath('/index.html')?.id).toBe('home');
    expect(routeForPath('builder.html?theme=light')?.id).toBe('builder');
    expect(routeForPath('nope.html')).toBeUndefined();
  });
});

describe('static files', () => {
  test('favicon, logos and every guide folder are copied', () => {
    const names = staticFiles().map((f) => f.fileName);
    expect(names).toContain('assets/favicon.svg');
    expect(names).toContain('assets/og.png');
    for (const reg of REGISTRIES) expect(names.some((n) => n.startsWith(`guides/${reg}/`))).toBe(true);
  });
});

describe('fillTemplate', () => {
  const template = `<head>${HEAD_MARK}</head><body>${ROOT_MARK}</body>`;

  test('puts head, html and route id in place', () => {
    const out = fillTemplate(template, { head: '<title>t</title>', html: '<p>$& $1</p>', routeId: 'home' });
    expect(out).toBe('<head><title>t</title></head><body><div id="root" data-route="home"><p>$& $1</p></div></body>');
  });

  test('fails when a mark is missing', () => {
    expect(() => fillTemplate('<head></head>', { head: '', html: '', routeId: 'home' })).toThrow();
  });
});
