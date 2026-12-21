// Reads the guide files from disk, in the shape loadBlocksData takes. The build and the Node
// tests use it. The app gets the same files from Vite (src/builder/core/builder.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { GuideFiles } from '../src/builder/core/blocks-data.ts';

// Every file in guides/<name>/, without hidden ones. root: the repository root.
export function readGuideFiles(root: string): GuideFiles {
  const files: Record<string, string> = {};
  const guides = path.join(root, 'guides');
  for (const dir of readdirSync(guides)) {
    if (!statSync(path.join(guides, dir)).isDirectory()) continue;
    for (const f of readdirSync(path.join(guides, dir))) {
      const at = path.join(guides, dir, f);
      if (!f.startsWith('.') && statSync(at).isFile()) files['guides/' + dir + '/' + f] = readFileSync(at, 'utf8');
    }
  }
  return files;
}
