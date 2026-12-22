// The full address of the home page, such as https://itvi-1234.github.io/Shipblocks/, from the env
// SITE_URL at build time (vite.config.ts). Empty when it is not set, as in dev and in the tests.
// Not for code that also runs outside Vite: import.meta.env is there only in Vite.
export const SITE_URL: string = String(import.meta.env.SITE_URL ?? '');

// The repo of the site on GitHub, from "repository" in package.json (vite.config.ts).
export const REPO_URL: string = String(import.meta.env.REPO_URL ?? '');
