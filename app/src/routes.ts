// Every page of the site. "file" is the path of the HTML file in dist/,
// so the URLs stay the same as before: index.html, builder.html, guides/<reg>.html.

export type RouteKind = 'home' | 'builder' | 'guide' | 'tool';

export type Route = {
  id: string;
  kind: RouteKind;
  file: string;
  title: string;
  description: string;
  // Guides only: the folder in guides/, and the name of the registry in menus.
  registry?: string;
  name?: string;
};

type Guide = { registry: string; name: string; title: string; description: string };

// The guide workflow files live in ../guides/<registry>/ next to the app.
const GUIDES: Guide[] = [
  { registry: 'npm', name: 'npm', title: 'Publish to npm', description: 'Ready GitHub Actions files that publish npm packages: copy four files, add one token for first releases, merge.' },
  { registry: 'pypi', name: 'PyPI', title: 'Publish to PyPI', description: 'Ready GitHub Actions files that publish Python packages to PyPI: copy four files, add a trusted publisher, merge.' },
  { registry: 'maven', name: 'Maven Central', title: 'Publish to Maven Central', description: 'Ready GitHub Actions files that publish Maven builds to Maven Central: copy the files, add four secrets, merge.' },
  { registry: 'crates', name: 'crates.io', title: 'Publish to crates.io', description: 'Ready GitHub Actions files that publish Rust crates to crates.io: copy four files, add one token for first releases, merge.' },
  { registry: 'go', name: 'Go modules', title: 'Publish Go modules', description: 'Ready GitHub Actions files that publish Go modules: copy four files, add a VERSION file, merge.' },
];

export const REGISTRIES: string[] = GUIDES.map((g) => g.registry);

export const routes: Route[] = [
  {
    id: 'home',
    kind: 'home',
    file: 'index.html',
    title: 'shipblocks: CI guides for publishing packages',
    description: 'Ready CI files for publishing packages to npm, PyPI, Maven Central, crates.io and Go, with trusted publishing wherever the registry supports it.',
  },
  {
    id: 'builder',
    kind: 'builder',
    file: 'builder.html',
    title: 'Workflow builder · shipblocks',
    description: 'Join blocks on a canvas and get a GitHub Actions workflow, with ready blocks that publish to npm, PyPI, Maven Central, crates.io and Go.',
  },
  {
    id: 'check',
    kind: 'tool',
    file: 'check.html',
    title: 'Check a workflow · shipblocks',
    description: 'Paste a GitHub Actions workflow and see what is risky in it, with a fix for each problem. Nothing you paste leaves your browser.',
  },
  {
    id: 'errors',
    kind: 'tool',
    file: 'errors.html',
    title: 'Explain a publish error · shipblocks',
    description: 'Paste the log of a failed publish run and see what went wrong and how to fix it. The log stays in your browser.',
  },
  ...GUIDES.map((g): Route => ({
    id: 'guide-' + g.registry,
    kind: 'guide',
    file: 'guides/' + g.registry + '.html',
    title: g.title + ' · shipblocks',
    description: g.description,
    registry: g.registry,
    name: g.name,
  })),
];

export function routeById(id: string): Route | undefined {
  return routes.find((r) => r.id === id);
}

// The page path under the base path. The home page is the base itself.
export function routePath(route: Route): string {
  return route.file === 'index.html' ? '' : route.file;
}

// Find the route for a path below the base, such as "", "index.html" or "guides/npm.html".
export function routeForPath(path: string): Route | undefined {
  const clean = path.replace(/^\/+/, '').split(/[?#]/)[0];
  const file = clean === '' || clean.endsWith('/') ? clean + 'index.html' : clean;
  return routes.find((r) => r.file === file);
}
