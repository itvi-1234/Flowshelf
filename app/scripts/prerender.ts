// Writes one static HTML file per page into dist/, using dist/index.html from the client build
// as the template and the server build in .ssr/ to render each page. Run after both Vite builds.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fillTemplate } from '../src/html.ts';

type EntryServer = typeof import('../src/entry-server.tsx');

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const DIST = path.join(APP_DIR, 'dist');
const SSR_DIR = path.join(APP_DIR, '.ssr');
const entry = path.join(SSR_DIR, 'entry-server.js');

if (!existsSync(entry)) throw new Error('missing ' + entry + ': run the server build first');

const template = readFileSync(path.join(DIST, 'index.html'), 'utf8');
const mod = (await import(pathToFileURL(entry).href)) as EntryServer;

for (const route of mod.routes) {
  const out = path.join(DIST, route.file);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, fillTemplate(template, mod.render(mod.routePath(route))));
  console.log('pre-rendered dist/' + route.file);
}

const map = mod.sitemap();
if (map) {
  writeFileSync(path.join(DIST, 'sitemap.xml'), map);
  console.log('wrote dist/sitemap.xml');
} else {
  console.log('no SITE_URL: no sitemap, canonical links or link previews');
}

rmSync(SSR_DIR, { recursive: true, force: true });
