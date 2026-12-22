// Vite plugin for the site:
// - start (build, dev and test): stops with an error when a guide file no longer has the shape
//   the builder's blocks expect.
// - build: adds the favicon, the logos, the link preview picture and the guide workflow files to dist/ at their old URLs
//   (assets/<file>, guides/<registry>/<file>), so links and downloads keep working.
// - dev: serves those same files, and renders each page on the server like the real build does.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin, ResolvedConfig } from 'vite';
import { loadBlocksData } from '../src/builder/core/blocks-data.ts';
import { REGISTRIES, routeForPath } from '../src/routes.ts';
import { fillTemplate } from '../src/html.ts';
import type { Rendered } from '../src/html.ts';
import { readGuideFiles } from './guide-files.ts';

export const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
export const REPO_DIR = path.resolve(APP_DIR, '..');

// og.png is the picture of a link preview (src/lib/seo.ts).
const ASSET_FILES = ['favicon.svg', 'logo-dark.svg', 'logo-light.svg', 'og.png'];

export type StaticFile = { fileName: string; source: string };

// Every file to copy: output path in dist/ -> absolute source path. Fails loudly if something is missing.
export function staticFiles(repo: string = REPO_DIR): StaticFile[] {
  const out: StaticFile[] = [];
  for (const name of ASSET_FILES) {
    const source = path.join(repo, 'assets', name);
    if (!existsSync(source)) throw new Error('missing ' + source);
    out.push({ fileName: 'assets/' + name, source });
  }
  const guidesDir = path.join(repo, 'guides');
  const dirs = readdirSync(guidesDir).filter((d) => statSync(path.join(guidesDir, d)).isDirectory());
  for (const d of dirs) {
    if (!REGISTRIES.includes(d)) throw new Error(`guides/${d}/ has no page in src/routes.ts`);
  }
  for (const reg of REGISTRIES) {
    const dir = path.join(guidesDir, reg);
    if (!existsSync(dir)) throw new Error(`src/routes.ts lists "${reg}" but guides/${reg}/ does not exist`);
    const files = readdirSync(dir).filter((f) => statSync(path.join(dir, f)).isFile());
    if (files.length === 0) throw new Error(`guides/${reg}/ is empty`);
    for (const f of files.sort()) out.push({ fileName: `guides/${reg}/${f}`, source: path.join(dir, f) });
  }
  return out;
}

const TYPES: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.html': 'text/html; charset=utf-8' };

function contentType(file: string): string {
  return TYPES[path.extname(file)] ?? 'text/plain; charset=utf-8';
}

type EntryServer = { render: (path: string) => Rendered };

export function sitePlugin(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'shipblocks-site',
    configResolved(c) {
      config = c;
    },
    buildStart() {
      loadBlocksData(readGuideFiles(REPO_DIR));
    },
    generateBundle() {
      if (config.build.ssr) return;
      for (const f of staticFiles()) {
        this.emitFile({ type: 'asset', fileName: f.fileName, source: readFileSync(f.source) });
      }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const base = server.config.base;
        const raw = (req.url ?? '').split(/[?#]/)[0];
        if (!raw.startsWith(base) && raw + '/' !== base) return next();
        let rel: string;
        try {
          rel = decodeURIComponent(raw.slice(base.length));
        } catch {
          return next();
        }
        const file = staticFiles().find((f) => f.fileName === rel);
        if (file) {
          res.setHeader('Content-Type', contentType(file.fileName));
          res.end(readFileSync(file.source));
          return;
        }
        const route = routeForPath(rel);
        if (!route) return next();
        try {
          const template = await server.transformIndexHtml(req.originalUrl ?? raw, readFileSync(path.join(APP_DIR, 'index.html'), 'utf8'));
          const mod = (await server.ssrLoadModule('/src/entry-server.tsx')) as EntryServer;
          res.setHeader('Content-Type', TYPES['.html']);
          res.end(fillTemplate(template, mod.render(rel)));
        } catch (e) {
          if (e instanceof Error) server.ssrFixStacktrace(e);
          next(e);
        }
      });
    },
  };
}
