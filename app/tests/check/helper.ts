// Shared by the tests of the health check: actionlint, a fake lookup, and "press Fix".
import { execFileSync } from 'node:child_process';
import * as Y from 'yaml';
import { applyEdits, pinEdits } from '../../src/check/fixes.ts';
import { checkWorkflow } from '../../src/check/rules.ts';
import type { Finding, Report, RuleId } from '../../src/check/rules.ts';

export const SHA = '0123456789abcdef0123456789abcdef01234567';
export const check = (text: string): Report => checkWorkflow(Y, text);
export const of = (r: Report, rule: RuleId): Finding[] => r.findings.filter((f) => f.rule === rule);
export { Y };

export const lint = [process.env.ACTIONLINT, 'actionlint'].filter((x): x is string => !!x).find((c) => {
  try { execFileSync(c, ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}) ?? null;
if (!lint) console.log('SKIP actionlint: not found (set ACTIONLINT or put it on the PATH)');
// What actionlint says about a file, '' when nothing.
export function lintText(text: string): string {
  if (!lint) return '';
  try { execFileSync(lint, ['-no-color', '-oneline', '-shellcheck=', '-pyflakes=', '-'], { input: text, stdio: ['pipe', 'pipe', 'pipe'] }); return ''; }
  catch (e) { return String((e as { stdout?: Buffer }).stdout ?? e); }
}
export function press(text: string, f: Finding): string {
  if (!f.fix) throw new Error('no Fix for: ' + f.title);
  return applyEdits(text, f.fix.pin ? pinEdits(f.fix.pin, SHA) : f.fix.edits);
}
// Presses every Fix of a rule, one after another.
export function fixAll(text: string, rule: RuleId): string {
  let now = text;
  for (let i = 0; i < 50; i++) {
    const f = of(check(now), rule).find((x) => x.fix);
    if (!f) return now;
    now = press(now, f);
  }
  throw new Error('Fix never ends for ' + rule);
}
