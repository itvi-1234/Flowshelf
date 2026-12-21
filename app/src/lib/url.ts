// Links must work when the site is served from a sub-path, such as /Shipblocks/ on GitHub Pages.
// Vite sets BASE_URL from the "base" option (env BASE_PATH at build time). It always ends with "/".

export const BASE: string = import.meta.env?.BASE_URL ?? '/';

// url('builder.html') -> '/Shipblocks/builder.html'; url('') -> '/Shipblocks/'.
export function url(path: string): string {
  return BASE + path.replace(/^\/+/, '');
}
