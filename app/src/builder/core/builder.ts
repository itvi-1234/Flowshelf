// The builder made from the guide files, for the app. Vite puts the text of each guide file
// into the bundle at build time, so the pages never fetch them and never hold a copy of
// their own. A guide file without the shape the builder expects stops the build with an
// error: scripts/site-plugin.ts reads the same files with loadBlocksData when a build starts.
//
// Node tests cannot run this file (import.meta.glob is a Vite feature): they make a builder
// with createBuilder(loadBlocksData(files)) from files read by scripts/guide-files.ts.
import { loadBlocksData } from './blocks-data.ts';
import { createBuilder } from './compile.ts';

// Paths as Vite gives them ('../../../../guides/npm/x.yml'), from this folder to the repo root.
const UP = '../../../../';
const raw = import.meta.glob('../../../../guides/*/*', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

const files: Record<string, string> = {};
for (const [path, text] of Object.entries(raw)) {
  if (!path.startsWith(UP)) throw new Error('blocks-data: unexpected guide path ' + path);
  files[path.slice(UP.length)] = text;
}

export const DATA = loadBlocksData(files);
export const builder = createBuilder(DATA);

export const {
  BLOCKS, PALETTE, TEMPLATES, TEMPLATE_GROUPS, TYPES, PUBLISH, NPM_ONE, STEP_X, STEP_Y,
  isPublish, publishOf, publishOnce,
  known, compile, canConnect, wouldLoop, canAdd, insertAfter, insertTakesOver,
  defaults, props, migrate, suggestLang, newProps, reasonParts, io,
  fromTemplate, layout, index,
  blockCode, previewCode, freeSpot, countsAsTest, manualBy, lookups,
} = builder;
export { PERMISSION_SCOPES } from './permissions.ts';
