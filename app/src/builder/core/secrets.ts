// Finds settings of a block that look like a token or a password. It says what they look like,
// never the text itself.
import type { Graph } from './types.ts';

// How deep a setting may nest. A link holds nothing deeper.
const MAX_DEPTH = 8;
function isObj(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }

// The shapes of well known tokens. Nothing here can prove that a text is not a secret.
const SHAPES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bgh[pousr]_[A-Za-z0-9]{20,255}|\bgithub_pat_[A-Za-z0-9_]{20,255}/, 'a GitHub token'],
  [/\bnpm_[A-Za-z0-9]{30,255}/, 'an npm token'],
  [/\bpypi-[A-Za-z0-9_-]{30,255}/, 'a PyPI token'],
  [/\bglpat-[A-Za-z0-9_-]{16,255}/, 'a GitLab token'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, 'an AWS key'],
  [/\bAIza[A-Za-z0-9_-]{30,255}/, 'a Google key'],
  [/\bxox[abeoprs]-[A-Za-z0-9-]{10,255}/, 'a Slack token'],
  [/\bdckr_[a-z]{2,5}_[A-Za-z0-9_-]{16,255}/, 'a Docker token'],
  [/\bsk-[A-Za-z0-9_-]{20,255}|\bsk_live_[A-Za-z0-9]{16,255}/, 'an API key'],
  [/\bcio[A-Za-z0-9]{32}\b/, 'a crates.io token'],
  [/\beyJ[A-Za-z0-9_-]{10,2000}\.[A-Za-z0-9_-]{10,2000}/, 'a login token'],
  [/-----BEGIN [A-Z ]{0,30}PRIVATE KEY/, 'a private key'],
];
const ADDRESS = /:\/\/[^\s/:@]{1,100}:([^\s/@${]{3,200})@([^\s/:"']{0,200})/g;

// ---------- values behind a name, a flag or a program that takes a password ----------
// The names of settings that hold a secret: npm-token, DB_PASSWORD, but not token_format.
export const KEY = /(?:^|[_-])(?:password|passwd|passphrase|pwd|secret|token|authtoken|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|auth[_-]?key)$|(?:password|passwd|passphrase|apikey|authtoken)$/i;
// These go to the browser of every visitor, or are for tests.
export const OPEN_KEY = /(?:^|_)(?:PUBLIC|VITE|TEST|MOCK|FAKE|DUMMY|EXAMPLE)_|publishable/i;
// NAME=value and --name=value.
export const TYPED_IN_RUN = /(?<![\w$-])(?:--)?([A-Za-z_][\w-]{0,60})=(["']?)([^\s"'`$\\;|&(){}<>]{8,200})\2(?![\w$])/g;

// The same with a space: --password VALUE, npm config set ...:_authToken VALUE.
export const TYPED_FLAG = /(?<![\w$-])(?:--([a-z][\w-]{0,60})|[^\s"'=]{0,200}:(_auth(?:Token)?|_password))["']?[ \t]+(["']?)(?!\w+=\w)([^\s"'`$\\;|&(){}<>=-][^\s"'`$\\;|&(){}<>]{7,200})\3(?![\w$])/g;
// The short flags of programs that take a password there, name:password behind -u of curl, and a login header.
export const TYPED_SHORT = /\b(?:twine|docker|podman|helm|az|sshpass|oc|mysql|nuget|cargo)\b[^\n;|&]{0,300}?\s-p[ \t]*(["']?)([^\s"'`$\\;|&(){}<>]{8,200})\1(?![\w$])/g;
export const TYPED_USER = /\bcurl\b[^\n;|]{0,300}?\s(?:-u|--user)[ \t]+(["']?)[^\s"'`$:]{1,100}:([^\s"'`$\\;|&(){}<>]{8,200})\1(?![\w$])/g;
export const TYPED_HEADER = /\bauthorization:[ \t]*(?:bearer|basic|token)[ \t]+()([^\s"'`$\\;|&(){}<>]{12,300})(?![\w$])/gi;
// Is the -p that TYPED_SHORT found a password? docker run -p is a port.
export function shortIsPassword(found: string): boolean { return !/^(?:docker|podman|helm|az|oc)\b/.test(found) || /^\w+\s+(?:registry\s+)?login\b/.test(found); }
// name: value and name = value, also in JSON.
const PAIR = /(?<![\w$-])([A-Za-z_][\w-]{0,60})["']?\s{0,3}[=:]\s{0,3}["']?([^\s"'`$\\;|&(){}<>]{8,200})/g;
const LOGIN = /\bcargo\s+login\s+(["']?)([^\s"'`$\\;|&(){}<>-][^\s"'`$\\;|&(){}<>]{7,200})\1/g;

// The words that everybody uses for a database in a test, and texts to fill in.
const PLAIN = /^(?:postgres|password|passwd|required|optional|changeme|disabled|localhost|example|default|secret|admin|root|test|guest|token)\d{0,4}$|your|change.?me|x{4}|\.\.\.|\*\*\*/i;
// A place where the value is, not the value: a path, an address, process.env.TOKEN.
const PLACE = /^[a-z]+:\/\/|^\.{0,2}\/|^v?\d+\.\d|^(?:process\.|os\.|env\.|github\.|secrets\.|vars\.|inputs\.|steps\.|needs\.)/i;
function plain(v: string): boolean { return PLAIN.test(v) || PLACE.test(v); }
// One word that looks made up by a machine or a careful person: letters with digits or signs.
function looksTyped(v: string): boolean { return /[A-Za-z]/.test(v) && /\d|[!#%^&*+?@]/.test(v) && !plain(v); }

function typedIn(text: string): string {
  for (const m of text.matchAll(ADDRESS)) {
    // A name without a dot is another container of the job, or this machine.
    if (m[2]!.includes('.') && !/^[\d.]+$/.test(m[2]!) && !plain(m[1]!)) return 'a password in an address';
  }
  const any = (re: RegExp, value: number, fits: (m: RegExpExecArray) => boolean = () => true): boolean => {
    for (const m of text.matchAll(re)) if (looksTyped(m[value]!) && fits(m)) return true;
    return false;
  };
  const named = (m: RegExpExecArray): boolean => KEY.test(m[1]!) && !OPEN_KEY.test(m[1]!);
  return any(PAIR, 2, named) || any(TYPED_FLAG, 4, (m) => KEY.test(m[1] ?? m[2]!) || m[2] === '_auth') || any(TYPED_SHORT, 2, (m) => shortIsPassword(m[0]))
    || any(TYPED_USER, 2) || any(TYPED_HEADER, 2) || any(LOGIN, 2) ? 'a password or token' : '';
}

export interface SecretHint { node: string; what: string }

// The blocks with a setting that looks like a secret, and what it looks like (never the text itself).
export function secretHints(graph: Graph): SecretHint[] {
  const out: SecretHint[] = [];
  for (const n of graph.nodes) {
    let what = '';
    const look = (v: unknown, key: string, depth: number): void => {
      if (what || depth > MAX_DEPTH) return;
      if (typeof v === 'string') {
        what = SHAPES.find(([re]) => re.test(v))?.[1] ?? typedIn(v);
        // An input named like a secret, filled with one word.
        if (!what && KEY.test(key) && !OPEN_KEY.test(key) && /^[^\s$]{8,}$/.test(v) && !plain(v)) what = 'a password or token';
      } else if (isObj(v)) {
        // What an action.yml says is public, not typed by the user.
        for (const k of Object.keys(v)) if (!(depth === 0 && k === 'meta')) look(v[k], k, depth + 1);
      }
    };
    look(n.props, '', 0);
    if (what) out.push({ node: n.id, what });
  }
  return out;
}
