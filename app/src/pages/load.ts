// Each page is its own chunk, so a page does not carry the code of the others.
import type { ComponentType } from 'react';
import type { Route } from '../routes.ts';

export type PageComponent = ComponentType;

// Route id -> its page.
export const PAGES: Record<string, () => Promise<PageComponent>> = {
  home: async () => (await import('./HomePage.tsx')).HomePage,
  builder: async () => (await import('./BuilderPage.tsx')).BuilderPage,
  check: async () => (await import('./CheckPage.tsx')).CheckPage,
  errors: async () => (await import('./ErrorsPage.tsx')).ErrorsPage,
  'guide-npm': async () => (await import('./guides/NpmGuide.tsx')).NpmGuide,
  'guide-pypi': async () => (await import('./guides/PypiGuide.tsx')).PypiGuide,
  'guide-maven': async () => (await import('./guides/MavenGuide.tsx')).MavenGuide,
  'guide-crates': async () => (await import('./guides/CratesGuide.tsx')).CratesGuide,
  'guide-go': async () => (await import('./guides/GoGuide.tsx')).GoGuide,
};

export async function loadPage(route: Route): Promise<PageComponent> {
  const load = PAGES[route.id];
  if (!load) throw new Error('src/pages/load.ts has no page for ' + route.id);
  return load();
}
