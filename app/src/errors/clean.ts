// Makes a pasted CI log readable: no colours, no time stamps, no runner marks. Pure.

// Only the end of a bigger log is read: that is where a failed run stops.
export const MAX_LOG = 20_000_000;
// A line longer than this is cut (a minified file printed by a tool, for example).
const MAX_LINE = 4000;

export interface CleanLog {
  // The lines without colours, time stamps and marks.
  lines: string[];
  // The same lines in lower case, for searching.
  lower: string[];
  // 1 for a line that cannot be the cause: a script the runner only prints, a warning, or a test that passed.
  skip: Uint8Array;
  // 1 for a line that GitHub marked as an error.
  marked: Uint8Array;
  // true when the start of the log was left out.
  cut: boolean;
}

const COLOUR = /\u001b?\[[0-9;]{0,20}m/g;
const OTHER_ESCAPES = /\u001b\[[0-9;?]{0,20}[A-Za-z]/g;
const TIME = /^\uFEFF?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z ?/;
const MARK = /^##\[(?:error|warning|notice|debug|command|section)\]|^::(?:error|warning|notice)(?: [^:]{0,300})?::/;
const WARNING = /^(?:##\[(?:warning|notice|debug)\]|::(?:warning|notice)|npm warn |warning: |\[warning\] )/;
// Test tools print the name of each test that passed, and a name can quote an error.
const PASSED = /^\s*(?:[✓✔√✅]|ok \d|pass(?:ed)?[ :]|--- pass: |\[ +ok +\]|test .{1,300} \.\.\. ok$)|::\S.{0,300} passed(?: +\[ *\d{1,3}%\])?$/;

function cleanLine(raw: string): string {
  let l = raw.length > MAX_LINE ? raw.slice(0, MAX_LINE) : raw;
  if (l.includes('\r')) l = l.replace(/\r/g, ' ').trimEnd();
  // "gh run view --log" puts the job and the step before each line.
  const tab = l.indexOf('\t');
  if (tab > 0) {
    const second = l.indexOf('\t', tab + 1);
    if (second > 0 && TIME.test(l.slice(second + 1, second + 40))) l = l.slice(second + 1);
  }
  l = l.replace(TIME, '');
  if (l.includes('[')) l = l.replace(COLOUR, '');
  if (l.includes('\u001b')) l = l.replace(OTHER_ESCAPES, '');
  return l;
}

export function cleanLog(text: string): CleanLog {
  const cut = text.length > MAX_LOG;
  const raw = (cut ? text.slice(-MAX_LOG) : text).split('\n');
  const lines = new Array<string>(raw.length);
  const lower = new Array<string>(raw.length);
  const skip = new Uint8Array(raw.length);
  const marked = new Uint8Array(raw.length);
  // The line where the printed script of a step starts.
  let script = -1;
  for (let i = 0; i < raw.length; i++) {
    const l = cleanLine(raw[i]!);
    const low = l.toLowerCase();
    if (low.startsWith('##[group]run ')) script = i;
    else if (low.startsWith('##[endgroup]')) {
      if (script >= 0) skip.fill(1, script, i + 1);
      script = -1;
    }
    // A log copied from the web page has no group marks, so a script line that would print an error is left out by its form.
    if (WARNING.test(low) || PASSED.test(low) || (low.includes('::error') && /\becho\b/.test(low))) skip[i] = 1;
    if (low.startsWith('##[error]') || low.startsWith('::error')) marked[i] = 1;
    lines[i] = l.replace(MARK, '');
    // Older npm versions write "npm ERR!" for "npm error".
    lower[i] = low.replace(MARK, '').replace(/^npm err!/, 'npm error');
  }
  return { lines, lower, skip, marked, cut };
}
