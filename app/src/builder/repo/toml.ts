// Reads the TOML of a pyproject.toml: tables, dotted keys, text, lists and inline tables. Numbers,
// dates and the like stay as their text. The file is untrusted: tables have no prototype, so a key
// such as __proto__ is only a key, and nesting has a limit.
export type TomlValue = string | boolean | TomlValue[] | TomlTable;
export interface TomlTable { [key: string]: TomlValue }

export function isTable(v: unknown): v is TomlTable { return !!v && typeof v === 'object' && !Array.isArray(v); }
function table(): TomlTable { return Object.create(null) as TomlTable; }
const MAX_DEPTH = 40;
const ESC: ReadonlyMap<string, string> = new Map([['b', '\b'], ['t', '\t'], ['n', '\n'], ['f', '\f'], ['r', '\r'], ['e', '\x1b'], ['"', '"'], ['\\', '\\']]);

// null when the text is not TOML this can read.
export function parseToml(text: string): TomlTable | null {
  const s = text.replace(/^\ufeff/, '').replace(/\r\n/g, '\n');
  let i = 0;
  const bad = (): never => { throw new Error('toml'); };
  const blanks = (lines: boolean): void => {
    for (;;) {
      const c = s[i];
      if (c === ' ' || c === '\t' || (lines && c === '\n')) i++;
      else if (c === '#') { const e = s.indexOf('\n', i); i = e < 0 ? s.length : e; if (!lines) return; }
      else return;
    }
  };
  const endLine = (): void => { blanks(false); if (i < s.length && s[i] !== '\n') bad(); i++; };

  function quoted(): string {
    const mark = s[i]!, long = s.startsWith(mark.repeat(3), i);
    i += long ? 3 : 1;
    if (long && s[i] === '\n') i++;
    let out = '';
    for (;;) {
      if (i >= s.length) bad();
      const c = s[i]!;
      if (long ? s.startsWith(mark.repeat(3), i) : c === mark) {
        i += long ? 3 : 1;
        // Up to two quotes may stand right before the closing three.
        while (long && s[i] === mark) { out += mark; i++; }
        return out;
      }
      if (c === '\n' && !long) bad();
      if (c !== '\\' || mark === "'") { out += c; i++; continue; }
      const e = s[++i] ?? '';
      if (ESC.has(e)) { out += ESC.get(e)!; i++; continue; }
      const size = e === 'u' ? 4 : e === 'U' ? 8 : e === 'x' ? 2 : 0;
      if (size) {
        const n = parseInt(s.slice(i + 1, i + 1 + size), 16);
        if (!(n >= 0 && n <= 0x10ffff)) bad();
        out += String.fromCodePoint(n);
        i += 1 + size;
      } else if (long && /\s/.test(e)) { while (i < s.length && /\s/.test(s[i]!)) i++; } else bad();
    }
  }
  function key(): string[] {
    const parts: string[] = [];
    for (;;) {
      blanks(false);
      if (s[i] === '"' || s[i] === "'") parts.push(quoted());
      else {
        const from = i;
        while (i < s.length && /[A-Za-z0-9_-]/.test(s[i]!)) i++;
        if (i === from) bad();
        parts.push(s.slice(from, i));
      }
      blanks(false);
      if (s[i] !== '.') return parts;
      i++;
    }
  }
  function value(depth: number): TomlValue {
    if (depth > MAX_DEPTH) bad();
    const c = s[i];
    if (c === '"' || c === "'") return quoted();
    if (c === '[') {
      const out: TomlValue[] = [];
      i++;
      for (;;) {
        blanks(true);
        if (s[i] === ']') { i++; return out; }
        out.push(value(depth + 1));
        blanks(true);
        if (s[i] === ',') i++; else if (s[i] !== ']') bad();
      }
    }
    if (c === '{') {
      const out = table();
      i++;
      for (;;) {
        blanks(true);
        if (s[i] === '}') { i++; return out; }
        const k = key();
        if (s[i++] !== '=') bad();
        blanks(false);
        put(out, k, value(depth + 1));
        blanks(true);
        if (s[i] === ',') i++; else if (s[i] !== '}') bad();
      }
    }
    const from = i;
    while (i < s.length && !/[\s,\]}#]/.test(s[i]!)) i++;
    if (i === from) bad();
    const word = s.slice(from, i);
    return word === 'true' ? true : word === 'false' ? false : word;
  }
  // The table at a path, made when it is not there. In a list of tables: the last one.
  function open(from: TomlTable, path: string[]): TomlTable {
    let t = from;
    if (path.length > MAX_DEPTH) bad();
    for (const k of path) {
      let next: TomlValue | undefined = k in t ? t[k] : (t[k] = table());
      if (Array.isArray(next)) next = next[next.length - 1];
      if (!isTable(next)) return bad();
      t = next;
    }
    return t;
  }
  function put(into: TomlTable, path: string[], v: TomlValue): void {
    const t = open(into, path.slice(0, -1)), k = path[path.length - 1]!;
    if (k in t) bad();
    t[k] = v;
  }

  try {
    const root = table();
    let at = root;
    for (;;) {
      blanks(true);
      if (i >= s.length) return root;
      if (s[i] !== '[') {
        const k = key();
        if (s[i++] !== '=') bad();
        blanks(false);
        put(at, k, value(0));
        endLine();
        continue;
      }
      const many = s[i + 1] === '[';
      i += many ? 2 : 1;
      const path = key();
      if (!s.startsWith(many ? ']]' : ']', i)) bad();
      i += many ? 2 : 1;
      endLine();
      if (many) {
        const t = open(root, path.slice(0, -1)), k = path[path.length - 1]!;
        const list = k in t ? t[k] : (t[k] = []);
        if (!Array.isArray(list)) return bad();
        at = table();
        list.push(at);
      } else at = open(root, path);
    }
  } catch { return null; }
}
