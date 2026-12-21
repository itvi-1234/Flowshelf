/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { REPO_DIR, sitePlugin } from './scripts/site-plugin.ts';

// BASE_PATH is the sub-path the site is served from, for example /Shipblocks/ on GitHub Pages.
function basePath(): string {
  const raw = process.env.BASE_PATH?.trim() || '/';
  return '/' + raw.replace(/^\/+|\/+$/g, '') + (raw.replace(/\//g, '') ? '/' : '');
}

export default defineConfig({
  base: basePath(),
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
