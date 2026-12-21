// YAML text helpers for the workflow file the builder writes. No DOM, no data: plain
// functions on text, so they run in the browser, at build time and in Node tests.

// User text, made safe for YAML: characters YAML does not allow go (control characters,
// U+FFFE, U+FFFF and half of a surrogate pair), and the line breaks that YAML also counts
// (NEL, LS, PS) become plain new lines.
export function clean(s: unknown): string {
  return String(s == null ? '' : s)
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u0084\u0086-\u009f\ufffe\uffff]/g, '')
    .replace(/[\ud800-\udfff]+/g, (run) => {
      // Keep only whole pairs: a high half followed by a low half.
      let kept = '';
      for (let i = 0; i < run.length; i++) {
        if (run.charCodeAt(i) < 0xdc00 && run.charCodeAt(i + 1) >= 0xdc00) { kept += run.substr(i, 2); i++; }
      }
      return kept;
    });
}

// One line of text: new lines and tabs become one space, and the ends are trimmed.
export function oneLine(s: unknown): string { return clean(s).replace(/[\n\t]+/g, ' ').trim(); }

// A single-quoted YAML string: safe for any text on one line.
export function q(s: unknown): string { return "'" + oneLine(s).replace(/'/g, "''") + "'"; }

// Indent every line that is not empty by n spaces.
export function pad(text: string, n: number): string {
  const sp = ' '.repeat(n);
  return text.split('\n').map((l) => (l ? sp + l : '')).join('\n');
}

// A comma-separated list, without empty items.
export function list(s: unknown): string[] {
  return String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
}

export function flowList(items: string[]): string { return '[' + items.map(q).join(', ') + ']'; }

// Text with the spaces and tabs at the end of each line cut off. A loop, not a regex: a
// regex anchored at the end of a line is tried again at each space of a long run, which
// takes time that grows with the square of the run.
function trimLineEnds(text: string): string {
  return text.split('\n').map((l) => {
    let e = l.length;
    while (e > 0 && (l.charCodeAt(e - 1) === 32 || l.charCodeAt(e - 1) === 9)) e--;
    return l.slice(0, e);
  }).join('\n');
}

// Text without new lines at its start and end. A loop, for the same reason as above.
function trimNewLines(text: string): string {
  let a = 0, e = text.length;
  while (a < e && text.charCodeAt(a) === 10) a++;
  while (e > a && text.charCodeAt(e - 1) === 10) e--;
  return text.slice(a, e);
}

// run: as a literal block, for a key indented 2 spaces inside a step. An indentation
// indicator keeps a script whose first line starts with spaces.
export function runBlock(cmd: unknown): string {
  const text = trimNewLines(trimLineEnds(clean(cmd)));
  // text starts with the first line that is not empty. Other white space, such as a no-break
  // space, is text in YAML, so only spaces and tabs count as an indent.
  return 'run: |' + (/^[ \t]/.test(text) ? '2' : '') + '\n' + pad(text, 4);
}

// A job id: GitHub wants it to start with a letter or _.
export function slug(s: unknown): string {
  const id = String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'job';
  return /^[a-z_]/.test(id) ? id : 'job-' + id;
}

// A key YAML would read as true, false or null goes in quotes.
export function yamlKey(k: string): string { return /^(true|false|null|yes|no|on|off|y|n)$/i.test(k) ? q(k) : k; }

// An input value, for a key indented `ind` spaces in the step. One line: in single quotes, as
// it is. More lines: a | block (with an indent number when it starts with a space or tab). Text that
// a | block cannot hold as it is (2 or more new lines at the end, or U+FEFF): in double quotes.
export function yamlValue(v: unknown, ind: number): string {
  const s = clean(v);
  let trail = 0;
  while (trail < s.length && s.charAt(s.length - 1 - trail) === '\n') trail++;
  if (trail > 1 || s.indexOf('\ufeff') >= 0) {
    return '"' + s.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\ufeff/g, '\\uFEFF') + '"';
  }
  if (s.indexOf('\n') < 0) return "'" + s.replace(/'/g, "''") + "'";
  const body = s.slice(0, s.length - trail);
  let h = 0;
  while (h < body.length && /\s/.test(body.charAt(h))) h++;
  const head = body.slice(0, h);
  return '|' + (/[ \t]/.test(head) ? '2' : '') + (trail ? '' : '-') + '\n' + pad(body, ind + 2);
}
