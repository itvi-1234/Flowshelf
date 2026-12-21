// Presses the Fix buttons: one, or all the safe ones. Looking up a commit is passed in.
import { applyEdits, changedLines, clash, LookupError, pinEdits } from './fixes.ts';
import type { Edit, Fix, Pin } from './fixes.ts';
import type { Yaml } from './parse.ts';
import { checkWorkflow } from './rules.ts';

export type Lookup = (pin: Pick<Pin, 'owner' | 'repo' | 'ref'>) => Promise<string>;
const ROUNDS = 40, AT_ONCE = 6;

function whyOf(e: unknown): string { return e instanceof LookupError ? e.message : 'Something went wrong. Try again.'; }

// lines: where the new text is different.
export async function fixOne(text: string, fix: Fix, lookup: Lookup): Promise<{ text: string; lines: number[] } | { why: string }> {
  try {
    const edits = fix.pin ? pinEdits(fix.pin, await lookup(fix.pin)) : fix.edits;
    return { text: applyEdits(text, edits), lines: changedLines(text, edits) };
  } catch (e) { return { why: whyOf(e) }; }
}

export interface AllFixed { text: string; done: number; left: string[] }
// Some fixes change the same place, so it checks again after each round. left: why some were not done.
export async function fixSafe(Y: Yaml, raw: string, lookup: Lookup): Promise<AllFixed> {
  const failed = new Set<string>(), left = new Set<string>();
  let text = raw, done = 0, noNet = false;
  const keyOf = (p: Pin): string => (p.owner + '/' + p.repo).toLowerCase() + '@' + p.ref;
  for (let round = 0; round < ROUNDS; round++) {
    const fixes = checkWorkflow(Y, text).findings.flatMap((f) => (f.fix?.safe && !(f.fix.pin && (noNet || failed.has(keyOf(f.fix.pin)))) ? [f.fix] : []));
    if (!fixes.length) break;
    // Each action once, a few at a time.
    const pins = [...new Map(fixes.flatMap((f) => (f.pin ? [[keyOf(f.pin), f.pin] as const] : [])))], shas = new Map<string, string>();
    for (let i = 0; i < pins.length && !noNet; i += AT_ONCE) {
      await Promise.all(pins.slice(i, i + AT_ONCE).map(async ([key, pin]) => {
        try { shas.set(key, await lookup(pin)); } catch (e) {
          failed.add(key);
          left.add(whyOf(e));
          if (e instanceof LookupError && e.stop) noNet = true;
        }
      }));
    }
    const edits: Edit[] = [];
    for (const f of fixes) {
      const sha = f.pin ? shas.get(keyOf(f.pin)) : '';
      if (sha === undefined) continue;
      const mine = f.pin ? pinEdits(f.pin, sha) : f.edits;
      if (mine.some((a) => edits.some((b) => clash(a, b)))) continue;
      edits.push(...mine);
      done++;
    }
    if (edits.length) text = applyEdits(text, edits);
  }
  return { text, done, left: [...left] };
}
