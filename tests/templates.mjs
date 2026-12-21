// Every builder template must compile with no errors or warnings, and its workflow
// files must pass actionlint. actionlint comes from $ACTIONLINT or the PATH; without
// it, the lint step is skipped and said so.
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const site = join(dirname(fileURLToPath(import.meta.url)), '..');
globalThis.window = globalThis;
require(join(site, 'assets/builder/blocks-data.js'));
require(join(site, 'assets/builder/action-meta.js'));
const B = require(join(site, 'assets/builder/compile.js'));

function findActionlint() {
  const cands = [process.env.ACTIONLINT, 'actionlint'].filter(Boolean);
  for (const c of cands) { try { execFileSync(c, ['-version'], { stdio: 'ignore' }); return c; } catch (e) {} }
  return null;
}
const lint = findActionlint();
let fails = 0;
for (const key of Object.keys(B.TEMPLATES)) {
  const r = B.compile(B.fromTemplate(key));
  const bad = r.problems.filter((p) => p.level !== 'info');
  if (bad.length) { fails++; console.log('FAIL ' + key + ': ' + bad.map((p) => p.text).join(' | ')); continue; }
  if (lint) {
    const dir = mkdtempSync(join(tmpdir(), 'flowshelf-tpl-'));
    try {
      const ymls = r.files.filter((f) => f.lang === 'yaml').map((f) => {
        const p = join(dir, f.path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, f.text); return p;
      });
      execFileSync(lint, ['-no-color', ...ymls], { cwd: dir, stdio: 'pipe' });
    } catch (e) {
      fails++; console.log('FAIL ' + key + ' (actionlint):\n' + String(e.stdout || e.message)); continue;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  console.log('PASS ' + key);
}
if (!lint) console.log('SKIP actionlint: not found (set ACTIONLINT or put it on the PATH)');
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
