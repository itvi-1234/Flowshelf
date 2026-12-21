// Node tests: make a builder from the guide files on disk.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readGuideFiles } from '../../scripts/guide-files.ts';
import { loadBlocksData } from '../../src/builder/core/blocks-data.ts';
import type { BlocksData } from '../../src/builder/core/blocks-data.ts';
import { createBuilder } from '../../src/builder/core/compile.ts';

// The repository root: app/tests/core -> ../../..
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function loadData(root: string = ROOT): BlocksData { return loadBlocksData(readGuideFiles(root)); }
export function makeBuilder(root: string = ROOT) { return createBuilder(loadData(root)); }
