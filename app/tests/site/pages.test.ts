import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { highlightLines } from '../../src/lib/highlight.ts';
import { PAGES } from '../../src/pages/load.ts';
import { REGISTRIES, routePath, routes } from '../../src/routes.ts';
import { render } from '../../src/entry-server.tsx';
import { REPO_DIR, staticFiles } from '../../scripts/site-plugin.ts';

const unescape = (html: string) =>
  html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

describe('pages', () => {
  test('every route has a page', () => {
    expect(Object.keys(PAGES).sort()).toEqual(routes.map((r) => r.id).sort());
  });

  test.each(REGISTRIES)('the %s guide shows every file of its folder, unchanged', (reg) => {
    const route = routes.find((r) => r.registry === reg);
    if (!route) throw new Error('no route for ' + reg);
    const { html } = render(routePath(route));
    const shown = [...html.matchAll(/<pre[^>]*><code>([\s\S]*?)<\/code><\/pre>/g)].map((m) => unescape(m[1]));
    const files = staticFiles().filter((f) => f.fileName.startsWith(`guides/${reg}/`));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(html, f.fileName).toContain(`href="/${f.fileName}"`);
      expect(shown.includes(readFileSync(path.resolve(REPO_DIR, f.source), 'utf8').trimEnd()), f.fileName).toBe(true);
    }
  });

  test.each(REGISTRIES)('the menu of the %s guide links only to places on the page', (reg) => {
    const { html } = render(`guides/${reg}.html`);
    const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    const links = [...html.matchAll(/ href="#([^"]+)"/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(3);
    for (const l of links) expect(ids).toContain(l);
  });
});

describe('highlightLines', () => {
  test('never changes or leaks the text', () => {
    const text = 'a: "<b>" # <i>\nrun: |\n  echo "<x>" && y\n  # note\nn: 5\n- uses: a/b@' + 'a'.repeat(40) + '\nif: ${{ a < b }}';
    for (const lang of ['yaml', 'js', 'sh', 'text']) {
      const lines = highlightLines(text, lang);
      expect(lines.map(unescape).join('\n')).toBe(text);
      expect(lines.join('')).not.toMatch(/<(?!\/?span)/);
    }
  });

  test('marks the parts of a YAML line', () => {
    expect(highlightLines('- on: true # x', 'yaml')).toEqual(['<span class="p">- </span><span class="k">on</span><span class="p">:</span><span class="n"> true </span><span class="c"># x</span>']);
    expect(highlightLines("fetch('https://x.y'); // hi", 'js')).toEqual(["fetch('https://x.y'); <span class=\"c\">// hi</span>"]);
  });
});

describe('guides', () => {
  test.each(['npm', 'pypi', 'maven', 'crates'])('the %s guide limits its environment to the default branch, and merges last', (reg) => {
    const text = unescape(render(`guides/${reg}.html`).html);
    expect(text).toMatch(/Deployment branches and tags, pick Selected branches and tags.*Add deployment branch or tag rule.*Add rule.*Required reviewers/);
    expect(text).toMatch(/Private ones need GitHub Pro, Team or Enterprise/);
    expect(text).toMatch(/Merge it after step 2/);
    expect(text.indexOf('Merge the pull request from step 1')).toBeGreaterThan(text.indexOf('Deployment branches and tags'));
  });

  test('the Go guide has no environment and says what protects a release', () => {
    const text = unescape(render('guides/go.html').html);
    expect(text).toMatch(/Everyone with write access to the repository can push a tag/);
    expect(text).not.toMatch(/Deployment branches/);
  });
});
