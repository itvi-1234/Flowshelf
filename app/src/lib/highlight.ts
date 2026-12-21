// Colours code for display. Every function returns safe HTML, one string per line.
// Classes: k key, s string, n number, c comment, x expression, h commit hash, p punctuation.

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function span(cls: string, html: string): string {
  return html ? `<span class="${cls}">${html}</span>` : '';
}

// Splits a line into [code, comment]. A # starts a comment at the line start or
// after a space, and only outside quotes.
function splitComment(line: string): [string, string] {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return [line.slice(0, i), line.slice(i)];
  }
  return [line, ''];
}

// Colours a YAML value: expressions, hashes, strings, numbers and booleans.
function yamlValue(value: string): string {
  const re = /(\$\{\{.*?\}\})|(@[0-9a-f]{40}\b)|("(?:[^"\\]|\\.)*"|'[^']*')/g;
  let out = '';
  let last = 0;
  for (const m of value.matchAll(re)) {
    out += esc(value.slice(last, m.index));
    if (m[1]) out += span('x', esc(m[1]));
    else if (m[2]) out += '@' + span('h', m[2].slice(1));
    else out += span('s', esc(m[3]).replace(/\$\{\{.*?\}\}/g, (x) => '</span>' + span('x', x) + '<span class="s">'));
    last = m.index + m[0].length;
  }
  const rest = value.slice(last);
  if (!out && /^\s*(true|false|null|~|-?\d+(\.\d+)?)\s*$/.test(rest)) return span('n', esc(rest));
  return out + esc(rest);
}

function highlightYaml(lines: string[]): string[] {
  // Indent of the key that opened a | or > block, or -1 outside one.
  let block = -1;
  return lines.map((raw) => {
    const indent = raw.length - raw.trimStart().length;
    if (block >= 0) {
      if (raw.trim() === '' || indent > block) return /^\s*#/.test(raw) ? span('c', esc(raw)) : esc(raw);
      block = -1;
    }
    const [code, comment] = splitComment(raw);
    let html: string;
    const pair = code.match(/^(\s*)(- )?([A-Za-z0-9_.\-/]+|"[^"]*"|'[^']*')(\s*:)(?=\s|$)(.*)$/);
    if (pair) {
      html = pair[1] + span('p', pair[2] ?? '') + span('k', esc(pair[3])) + span('p', pair[4]);
      if (/^\s*[|>][-+]?\s*$/.test(pair[5])) {
        html += span('p', esc(pair[5]));
        block = indent;
      } else html += yamlValue(pair[5]);
    } else {
      const item = code.match(/^(\s*)(- )(.*)$/);
      html = item ? item[1] + span('p', item[2]) + yamlValue(item[3]) : yamlValue(code);
    }
    return html + span('c', esc(comment));
  });
}

function shellLine(raw: string): string {
  const [code, comment] = splitComment(raw);
  return esc(code) + span('c', esc(comment));
}

// Only // comments are coloured. A // inside quotes or after a : (a URL) is not a comment.
function jsLine(raw: string): string {
  let quote: string | null = null;
  for (let i = 0; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '/' && (i === 0 || /\s/.test(raw[i - 1]))) return esc(raw.slice(0, i)) + span('c', esc(raw.slice(i)));
  }
  return esc(raw);
}

// lang: "yaml" (or "yml"), "js" (or "mjs"). Anything else gets # comments only.
export function highlightLines(text: string, lang: string): string[] {
  const lines = text.split('\n');
  if (lang === 'yaml' || lang === 'yml') return highlightYaml(lines);
  if (lang === 'js' || lang === 'mjs') return lines.map(jsLine);
  return lines.map(shellLine);
}

// Puts the spaces at the start of a highlighted line, and the dash of a list item, in their own
// boxes, so CSS can give them the right width.
export function markIndent(html: string): string {
  return html
    .replace(/^( *)((?:<span class="p">)?-(?:<\/span>)?) /, '$1<span class="code-dash">$2 </span>')
    .replace(/^((?:<span class="[a-z]">)?)( +)/, '$1<span class="code-indent">$2</span>');
}
