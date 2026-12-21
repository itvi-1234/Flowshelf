// Finds the known errors in a log. Pure: the page gives it the text and shows the answer.
import { cleanLog } from './clean.ts';
import type { CleanLog } from './clean.ts';
import { RULES } from './rules.ts';
import type { Rule } from './rules.ts';
import { findKeys, safeLine } from './secrets.ts';
import type { KeyLines } from './secrets.ts';

export interface ShownLine { n: number; text: string; hit: boolean }
export interface Cause { rule: Rule; line: number; shown: ShownLine[] }
export interface Report {
  kind: 'empty' | 'known' | 'unknown' | 'clean';
  // The known errors, in the order of the log. The first one is most likely the cause.
  causes: Cause[];
  // Lines that look like errors, when no rule knows the log.
  errors: ShownLine[];
  // How many such lines the log has in all.
  errorCount: number;
  // The last lines before the step stopped, when no rule knows the log.
  last: ShownLine[];
  // true for the log of whole steps where nothing says that a step failed.
  noFailure: boolean;
  lineCount: number;
  cut: boolean;
}

// Lines around a hit where the words of "near" and "notNear" are looked for.
const AROUND = 12;
// A phrase that is in the log this often without a match is given up.
const MAX_TRIES = 3000;
const MAX_SHOWN = 400;
const MAX_ERRORS = 8;
// Lines shown before the line that says that a step stopped.
const MAX_LAST = 6;

function show(log: CleanLog, keys: KeyLines, i: number, hit: boolean): ShownLine {
  const text = safeLine(log.lines, keys, i);
  return { n: i + 1, text: text.length > MAX_SHOWN ? text.slice(0, MAX_SHOWN) + ' …' : text, hit };
}

function around(log: CleanLog, i: number, words: string[]): boolean {
  const end = Math.min(log.lower.length, i + AROUND + 1);
  for (let k = Math.max(0, i - AROUND); k < end; k++) if (words.some((w) => log.lower[k]!.includes(w))) return true;
  return false;
}

// The whole log as one text, and where each line starts in it.
interface Index { text: string; starts: number[] }

function lineAt(starts: number[], pos: number): number {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= pos) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// Where the lines start that begin with this word.
function startsOf(text: string, word: string): number[] {
  const at: number[] = [];
  for (let pos = text.indexOf('\n' + word); pos >= 0; pos = text.indexOf('\n' + word, pos + 1)) at.push(pos);
  return at;
}

// The first line where the rule fits, or -1.
function findRule(rule: Rule, log: CleanLog, index: Index): number {
  const { text, starts } = index;
  if (rule.anywhere && !rule.anywhere.some((w) => text.includes(w))) return -1;
  if (rule.nowhere?.some((w) => text.includes(w))) return -1;
  const { before } = rule;
  const said = before ? startsOf(text, before.line) : [];
  // The last such line before the hit counts: each job of a log has its own.
  const fits = (start: number): boolean => {
    if (!before) return true;
    const pos = said[lineAt(said, start)];
    return pos !== undefined && pos < start && before.values.some((v) => text.startsWith(v, pos + 1 + before.line.length));
  };
  let best = -1;
  for (const words of rule.find) {
    // The longest words are the rarest, so they are looked for first.
    const key = words.reduce((a, b) => (b.length > a.length ? b : a));
    let pos = text.indexOf(key);
    for (let tries = 0; pos >= 0 && tries < MAX_TRIES; tries++) {
      const i = lineAt(starts, pos);
      if (best >= 0 && i >= best) break;
      const low = log.lower[i]!;
      if (!log.skip[i] && words.every((w) => low.includes(w))
        && (!rule.near || around(log, i, rule.near)) && !(rule.notNear && around(log, i, rule.notNear)) && fits(starts[i]!)) {
        best = i;
        break;
      }
      pos = i + 1 < starts.length ? text.indexOf(key, starts[i + 1]) : -1;
    }
  }
  return best;
}

const ERROR_START = /^\s*(?:error\b|fatal\b|failure\b|failed\b|panic:|traceback \(|exception\b|unhandled |npm error|e {3}|\[error\]|\[fatal\]|✖|✗|× )/;
// Said after every failed command, so it does not say what went wrong.
const LAST_WORDS = /process completed with exit code [1-9]\d*/;

function errorLines(log: CleanLog, keys: KeyLines): Pick<Report, 'errors' | 'errorCount' | 'last'> {
  const found: number[] = [];
  // The first line that says that a step stopped.
  let stop = -1;
  let count = 0;
  for (let i = 0; i < log.lower.length; i++) {
    if (log.skip[i]) continue;
    const low = log.lower[i]!;
    if (LAST_WORDS.test(low)) { if (stop < 0) stop = i; continue; }
    if (log.marked[i] || ERROR_START.test(low) || /\b(?:error|failed): /.test(low.slice(0, 200))) {
      count++;
      if (found.length < MAX_ERRORS) found.push(i);
    }
  }
  const last: ShownLine[] = stop < 0 ? [] : [show(log, keys, stop, true)];
  // Not further than the start of the step.
  for (let i = stop - 1; i >= 0 && last.length <= MAX_LAST && !log.skip[i] && !log.lower[i]!.startsWith('##[endgroup]'); i--) if (log.lines[i]!.trim()) last.unshift(show(log, keys, i, false));
  return { errors: found.map((i) => show(log, keys, i, false)), errorCount: count, last };
}

// GitHub marks the error of a failed step. Without the starts of steps, the text is only a part of a log and says nothing.
function noFailure(log: CleanLog): boolean {
  return log.lower.some((l) => l.startsWith('##[group]run ')) && !log.marked.includes(1) && !log.lower.some((l) => LAST_WORDS.test(l) || ERROR_START.test(l));
}

export function explain(text: string, rules: readonly Rule[] = RULES): Report {
  const none = { causes: [], errors: [], errorCount: 0, last: [], noFailure: false };
  if (!text.trim()) return { kind: 'empty', ...none, lineCount: 0, cut: false };
  const log = cleanLog(text);
  const starts = new Array<number>(log.lower.length);
  // Each line has a line break before it, so the start of a line can be looked for.
  let at = 0;
  for (let i = 0; i < starts.length; i++) { starts[i] = at; at += log.lower[i]!.length + 1; }
  const index: Index = { text: '\n' + log.lower.join('\n'), starts };

  const hits = rules.map((rule) => ({ rule, i: findRule(rule, log, index) })).filter((h) => h.i >= 0);
  const keys = findKeys(log.lines);
  const causes: Cause[] = [];
  for (const { rule, i } of hits) {
    if (hits.some((h) => h.i === i && h.rule.insteadOf?.includes(rule.id))) continue;
    const shown: ShownLine[] = [];
    for (let k = Math.max(0, i - 2); k <= Math.min(log.lines.length - 1, i + 3); k++) if (log.lines[k]!.trim()) shown.push(show(log, keys, k, k === i));
    causes.push({ rule, line: i + 1, shown });
  }
  causes.sort((a, b) => a.line - b.line);
  const base = { lineCount: log.lines.length, cut: log.cut };
  if (causes.length) return { kind: 'known', ...none, causes, noFailure: noFailure(log), ...base };
  const found = errorLines(log, keys);
  return { kind: found.errors.length || found.last.length ? 'unknown' : 'clean', ...none, ...found, ...base };
}
