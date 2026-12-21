// Hides tokens, passwords and private keys in the log lines that the page shows again. Pure.
const HIDDEN = '***';
const HAS_DIGIT = /\d/;

// ---------- one line ----------
// A name in ${...} says where the value comes from. It is no secret, and it helps.
const REF = String.raw`(?!["']?\$\{)`;
const QUOTED = String.raw`"[^"]{0,2000}"?|'[^']{0,2000}'?`;
// Names and passwords inside a link.
const LINK_LOGIN = /(\/\/)(?:[^\s/@:]{0,200}:[^\s/@]{1,500}|[^\s/@:]{16,500})@/g;
const TOKENS = /\b(?:npm_[A-Za-z0-9]{20,}|pypi-Ag[\w-]{12,}|pypi-[\w-]{40,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_\w{12,}|glpat-[\w-]{12,}|cio[A-Za-z0-9]{28,}|sk-[\w-]{20,}|xox[a-z]-[\w-]{10,}|A(?:KIA|SIA)[A-Z0-9]{12,}|AIza[\w-]{20,}|eyJ[\w.-]{12,})/g;
// A private key that was packed into one word with base64.
const PACKED_KEY = /LS0tLS1CRUdJTi[A-Za-z0-9+/=]{10,}/g;
const AUTHORIZATION = /(\bauthorization["']? ?[=:] ?["']?(?:(?:basic|bearer|token|digest|negotiate) +)?)[^"']+/gi;
// A cookie can log in like a password. Its name stays.
const COOKIE = /(\bcookie["']? ?[:=] ?["']?)([^\s=;"']{1,200}=)[^"'\n]*/gi;
const AUTH_HEADER = /\b(bearer|basic|token) +([A-Za-z0-9+/=._~-]{12,})/gi;
const XML = new RegExp(String.raw`(<([\w.:-]{0,60}(?:password|passphrase|secret|token|privatekey|api[_-]?key))>)${REF}[^<]+`, 'gi');
// A passphrase has spaces, so all that comes after its name is hidden. The same for a password that stands alone in a line, as in a list of variables.
const PHRASE = new RegExp(String.raw`((?:_passphrase["']? ?[=:]|\bpassphrase["']?(?: ?:| =)) ?)${REF}(?:${QUOTED}|\S.*)`, 'gi');
const PASSWORD_LINE = new RegExp(String.raw`^(\s*(?:export +|set +)?\w{0,80}(?:password|passwd|passphrase) ?[=:] ?)${REF}(?:${QUOTED}|\S.*)`, 'i');
const PASSWORD = new RegExp(String.raw`((?:_auth|_authtoken|_password|password|passwd|passphrase|client_secret)["']? ?[=:] ?)${REF}(?:${QUOTED}|[^\s"'&,;<]{3,})`, 'gi');
const KEY_VALUE = new RegExp(String.raw`((?:secret|token|api[_-]?key|access[_-]?key)["']? ?([=:]) ?["']?)${REF}([^\s"'&,;<]{3,})`, 'gi');
// --password VALUE, --token VALUE
const LONG_FLAG = new RegExp(String.raw`((?:^|\s)--?(?:[\w-]{1,40}-)?(?:password|passwd|passphrase|token|secret|api-?key) +)(?!--)${REF}(?:${QUOTED}|[^\s"']+)`, 'gi');
// -p means many things, so it counts only for tools where it is the password.
const SHORT_FLAG_TOOL = /\b(?:twine|login|sshpass)\b/i;
const SHORT_FLAG = new RegExp(String.raw`(\s-p(?: +|=)?)${REF}(?:${QUOTED}|[^\s"']+)`, 'g');
const CURL_USER = /(\bcurl\b.{0,2000}?\s(?:-u|--user)[ =]?["']?[^\s:"']{0,200}:)[^\s"']+/gi;
const LONG_WORD = /[A-Za-z0-9+/=_-]{32,}/g;
const NOT_SECRET = /^(?:true|false|null|none|read|write|undefined|empty|\*+)$/i;

// A long mix of small letters, capitals and digits. Hashes of commits (hex) and file paths stay readable.
function randomLooking(word: string): boolean {
  return /[a-z]/.test(word) && /[A-Z]/.test(word) && (word.match(/\d/g)?.length ?? 0) >= 3 && (word.match(/[/_-]/g)?.length ?? 0) <= word.length / 12;
}

// A full line of a key file: 60 or more letters and digits in one piece. A hash (hex) is none.
function keyText(word: string): boolean {
  return word.length >= 60 && /^[A-Za-z0-9+/]+={0,2}$/.test(word) && /[A-Z]/.test(word) && HAS_DIGIT.test(word) && !/^[\dA-F]+$/i.test(word)
    && (word.match(/\//g)?.length ?? 0) <= word.length / 8;
}

function isLogin(value: string): boolean {
  try { return atob(value).includes(':'); } catch { return false; }
}

// Hides what looks like a token or a password in one line.
export function maskSecrets(line: string): string {
  let l = line
    .replace(LINK_LOGIN, `$1${HIDDEN}@`)
    .replace(TOKENS, HIDDEN)
    .replace(PACKED_KEY, HIDDEN)
    .replace(AUTHORIZATION, `$1${HIDDEN}`)
    .replace(COOKIE, `$1$2${HIDDEN}`)
    // A plain word after "token" is part of a sentence ("invalid token: malformed"), so it stays.
    .replace(AUTH_HEADER, (all: string, key: string, value: string) => (HAS_DIGIT.test(value) || value.length > 24 || (/^basic$/i.test(key) && isLogin(value)) ? `${key} ${HIDDEN}` : all))
    .replace(XML, `$1${HIDDEN}`)
    .replace(PASSWORD_LINE, `$1${HIDDEN}`)
    .replace(PHRASE, `$1${HIDDEN}`)
    .replace(PASSWORD, `$1${HIDDEN}`)
    .replace(KEY_VALUE, (all: string, key: string, sign: string, value: string) =>
      (!NOT_SECRET.test(value) && (sign === '=' || (value.length >= 6 && HAS_DIGIT.test(value)) || value.length > 24) ? key + HIDDEN : all))
    .replace(LONG_FLAG, `$1${HIDDEN}`)
    .replace(CURL_USER, `$1${HIDDEN}`);
  if (SHORT_FLAG_TOOL.test(l)) l = l.replace(SHORT_FLAG, `$1${HIDDEN}`);
  return l.replace(LONG_WORD, (w) => (randomLooking(w) || keyText(w) ? HIDDEN : w));
}

// ---------- private keys, which have many lines ----------
const KEY = String.raw`[A-Z0-9 ]{0,60}PRIVATE KEY(?: BLOCK)?(?: ?-{1,5})?`;
const KEY_MARK = new RegExp(String.raw`-{3,5} ?(BEGIN|END) ${KEY}`, 'gi');
// No key is longer than this. An END mark after more lines belongs to another key.
const MAX_KEY_LINES = 2000;
const KEY_HEADER = /^(?:version|comment|hash|charset|messageid|proc-type|dek-info): /i;
const ONE_WORD = /^[A-Za-z0-9+/=]+$/;

function keyLine(line: string): boolean {
  const l = line.trim();
  return !l || ONE_WORD.test(l) || KEY_HEADER.test(l) || (l.match(LONG_WORD)?.some((w) => randomLooking(w) || keyText(w)) ?? false);
}

export interface KeyLines {
  // 1 for a line that is inside a private key.
  inside: Uint8Array;
  // Lines that have a BEGIN or END mark, with the key text next to it hidden.
  marks: Map<number, string>;
}

// Finds the lines of private keys. Also of a key that is cut off at its start or its end.
export function findKeys(lines: readonly string[]): KeyLines {
  const inside = new Uint8Array(lines.length);
  const marks = new Map<number, string>();
  // The line of a BEGIN mark that has no END yet, or -1.
  let open = -1;
  // Hides what looks like a key after a BEGIN with no END, up to "end".
  const down = (from: number, end: number) => { for (let k = from + 1; k < end && keyLine(lines[k]!); k++) inside[k] = 1; };
  let before = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.includes('---')) continue;
    let out = '';
    let at = 0;
    let isIn = open >= 0;
    let seen = false;
    for (const m of line.matchAll(KEY_MARK)) {
      const begin = m[1]!.toUpperCase() === 'BEGIN';
      const text = line.slice(at, m.index);
      if (!begin) {
        if (open >= 0 && i - open <= MAX_KEY_LINES) inside.fill(1, open + 1, i);
        else if (!seen) {
          if (open >= 0) down(open, i);
          for (let k = i - 1; k > before && k >= i - MAX_KEY_LINES && keyLine(lines[k]!); k--) inside[k] = 1;
        }
      } else if (open >= 0) down(open, i);
      out += (!begin || isIn) && text.trim() ? HIDDEN : text;
      out += m[0];
      at = m.index + m[0].length;
      seen = true;
      isIn = begin;
      open = begin ? i : -1;
    }
    if (!seen) continue;
    const rest = line.slice(at);
    marks.set(i, out + (isIn && rest.trim() ? ' ' + HIDDEN : rest));
    before = i;
  }
  if (open >= 0) down(open, lines.length);
  return { inside, marks };
}

// The text of line i with all secrets hidden.
export function safeLine(lines: readonly string[], keys: KeyLines, i: number): string {
  if (keys.inside[i]) return HIDDEN;
  const line = keys.marks.get(i) ?? lines[i]!;
  // The short last lines of a key that has no BEGIN and no END in the log.
  if (ONE_WORD.test(line.trim())) {
    for (let k = i - 1; k >= 0 && k >= i - 2; k--) {
      const l = lines[k]!.trim();
      if (!ONE_WORD.test(l)) break;
      if (keyText(l)) return HIDDEN;
    }
  }
  return maskSecrets(line);
}
