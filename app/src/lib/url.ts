// Links must work when the site is served from a sub-path, such as /shipblocks/ on GitHub Pages.
// Vite sets BASE_URL from the "base" option (env BASE_PATH at build time). It always ends with "/".

export const BASE: string = import.meta.env?.BASE_URL ?? '/';

// url('builder.html') -> '/shipblocks/builder.html'; url('') -> '/shipblocks/'.
export function url(path: string): string {
  return BASE + path.replace(/^\/+/, '');
}
