/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { REPO_DIR, sitePlugin } from './scripts/site-plugin.ts';

// BASE_PATH is the sub-path the site is served from, for example /Shipblocks/ on GitHub Pages.
function basePath(): string {
  const raw = process.env.BASE_PATH?.trim() || '/';
  return '/' + raw.replace(/^\/+|\/+$/g, '') + (raw.replace(/\//g, '') ? '/' : '');
}

// SITE_URL is the full address of the home page, for canonical links, link previews and the sitemap,
// such as https://itvi-1234.github.io/Shipblocks/. Its path must be the base path. Without it the
// pages get none of these (dev, tests).
function siteUrl(base: string): string {
  const raw = process.env.SITE_URL?.trim();
  if (!raw) return '';
  const u = new URL(raw.endsWith('/') ? raw : raw + '/');
  if (u.search || u.hash) throw new Error('SITE_URL must be a plain address: ' + raw);
  if (u.pathname !== base) throw new Error(`SITE_URL ${raw} must end with the base path ${base}`);
  return u.href;
}

// The repo the site links to, from "repository" in package.json.
function repoUrl(): string {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { repository?: string | { url?: string } };
  const raw = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url ?? '';
  const u = new URL(raw.replace(/^git\+/, '').replace(/\.git$/, ''));
  if (u.protocol !== 'https:') throw new Error('repository in package.json must be an https address: ' + raw);
  return u.href.replace(/\/$/, '');
}

const base = basePath();

export default defineConfig({
  base,
  define: {
    'import.meta.env.SITE_URL': JSON.stringify(siteUrl(base)),
    'import.meta.env.REPO_URL': JSON.stringify(repoUrl()),
  },
  // Each page is its own HTML file: unknown paths get a 404, not the home page.
  appType: 'mpa',
  plugins: [react(), tailwindcss(), sitePlugin()],
  // The app reads the guide files in ../guides, outside this folder.
  // The browser tests write pictures and Chrome profiles there, and each one would reload the page.
  server: { fs: { allow: [REPO_DIR] }, watch: { ignored: ['**/tests/browser/**'] } },
  build: { outDir: 'dist', emptyOutDir: true },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Some tests check how long a call takes, so test files run one after another.
    fileParallelism: false,
    // The core tests compile very big graphs and run actionlint on hundreds of files.
    testTimeout: 60000,
  },
});
