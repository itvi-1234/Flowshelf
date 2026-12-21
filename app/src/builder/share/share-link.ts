// The share link: every block in the part of the address after #, which browsers never send to a
// server. The text is '<version><how>.<sum>.<data>'. version: 2. how: z (compressed) or p (plain).
// sum: a checksum of all the rest, so a link with a wrong letter is refused. Version 1 has none
// and can still be read. data: base64url of the JSON
//   [ [[type, x, y, settings], ...], [[from, to], ...] ]
// where from and to are places in the first list. Block ids are left out: the store gives new ones.
import { url } from '../../lib/url.ts';
import { withoutPins } from '../core/more-blocks.ts';
import type { Edge, Graph, GraphNode } from '../core/types.ts';

const VERSION = '2';
// A link holds text from somebody else, so each size has a limit, also after unpacking.
export const MAX_LINK = 60_000;
export const MAX_JSON = 400_000;
export const MAX_NODES = 200;
const MAX_EDGES = 1000, MAX_DEPTH = 8, MAX_VALUES = 20_000, MAX_PLACE = 100_000;

export function flowUrl(encoded: string): string { return url('builder.html') + '#flow=' + encoded; }

// The text after #flow=, or '' when the address holds no shared blocks.
export function flowInHash(hash: string): string {
  const m = /^#flow=/.exec(hash);
  return m ? hash.slice(m[0].length) : '';
}

// ---------- base64url ----------
function toBase64(bytes: Uint8Array): string {
  let s = '';
  // In parts: a call takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}
function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

// ---------- checksum ----------
// CRC-32: it always changes when one letter does, and nearly always for any other damage.
function sumOf(text: string): string {
  let crc = ~0;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) & 0xff;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (~crc >>> 0).toString(36).padStart(7, '0');
}
function join(how: 'z' | 'p', data: string): string { return VERSION + how + '.' + sumOf(how + data) + '.' + data; }

// ---------- packing ----------
// Runs the bytes through and stops with an error when more than max come out.
async function pipe(bytes: Uint8Array<ArrayBuffer>, through: ReadableWritablePair<Uint8Array, BufferSource>, max: number): Promise<Uint8Array> {
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { void reader.cancel().catch(() => {}); throw new Error('too big'); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// '' when the graph is too big for a link.
export async function encodeFlow(graph: Graph): Promise<string> {
  const at = new Map(graph.nodes.map((n, i) => [n.id, i]));
  const edges = graph.edges.filter((e) => at.has(e.from) && at.has(e.to)).map((e) => [at.get(e.from), at.get(e.to)]);
  if (graph.nodes.length > MAX_NODES || edges.length > MAX_EDGES) return '';
  const json = JSON.stringify([graph.nodes.map((n) => [n.type, Math.round(n.x), Math.round(n.y), withoutPins(n.props) ?? {}]), edges]);
  const bytes = new TextEncoder().encode(json);
  if (bytes.length > MAX_JSON) return '';
  let text: string;
  try {
    text = join('z', toBase64(await pipe(bytes, new CompressionStream('deflate-raw'), MAX_JSON * 2)));
  } catch {
    // An older browser without compression.
    text = join('p', toBase64(bytes));
  }
  return text.length > MAX_LINK ? '' : text;
}

// ---------- reading ----------
function isObj(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }
function isPlace(x: unknown): x is number { return typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= MAX_PLACE; }

// null for anything that is not a link made by encodeFlow. The settings can still say anything:
// the store and compile() check them like a saved graph.
export async function decodeFlow(text: string): Promise<Graph | null> {
  if (typeof text !== 'string' || text.length > MAX_LINK) return null;
  const m = /^(?:1([zp])|2([zp])\.([a-z0-9]{7}))\.([A-Za-z0-9_-]+)$/.exec(text);
  if (!m) return null;
  const how = m[1] ?? m[2]!, data = m[4]!;
  if (m[3] !== undefined && m[3] !== sumOf(how + data)) return null;
  try {
    const packed = fromBase64(data);
    const bytes = how === 'z' ? await pipe(packed, new DecompressionStream('deflate-raw'), MAX_JSON) : packed;
    return readGraph(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch { return null; }
}

function readGraph(data: unknown): Graph | null {
  if (!Array.isArray(data) || data.length !== 2) return null;
  const [ns, es] = data as unknown[];
  if (!Array.isArray(ns) || !Array.isArray(es) || !ns.length || ns.length > MAX_NODES || es.length > MAX_EDGES) return null;
  let left = MAX_VALUES;
  // Not nested too deep, and not too many values.
  const small = (v: unknown, depth: number): boolean => {
    if (--left < 0 || depth > MAX_DEPTH) return false;
    return !v || typeof v !== 'object' || Object.values(v).every((x) => small(x, depth + 1));
  };
  const nodes: GraphNode[] = [], edges: Edge[] = [], seen = new Set<string>();
  for (const n of ns as unknown[]) {
    if (!Array.isArray(n) || n.length !== 4) return null;
    const [type, x, y, props] = n as unknown[];
    if (typeof type !== 'string' || !/^[A-Za-z]{1,40}$/.test(type) || !isPlace(x) || !isPlace(y) || !isObj(props) || !small(props, 0)) return null;
    nodes.push({ id: 'n' + (nodes.length + 1), type, x, y, props });
  }
  const isIndex = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < nodes.length;
  for (const e of es as unknown[]) {
    if (!Array.isArray(e) || e.length !== 2) return null;
    const [from, to] = e as unknown[];
    if (!isIndex(from) || !isIndex(to) || seen.has(from + '>' + to)) return null;
    seen.add(from + '>' + to);
    edges.push({ from: nodes[from]!.id, to: nodes[to]!.id });
  }
  return { nodes, edges };
}

export { secretHints } from '../core/secrets.ts';
export type { SecretHint } from '../core/secrets.ts';

// ---------- what a link holds ----------
// Signs that are not seen, or that turn the letters after them around: a command can look
// different from what runs.
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
function visible(text: string): string { return text.replace(HIDDEN, (c) => '<U+' + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0') + '>'); }

// One block of a link as text. lines: what was typed or picked in it, as [name, text].
export interface SharedPart { id: string; title: string; known: boolean; lines: Array<[string, string]> }
export interface SharedFlow { parts: SharedPart[]; hidden: boolean }
// The names of the settings that need a better word than their own. The others keep theirs.
const WORDS: Readonly<Record<string, string>> = {
  command: 'runs', uses: 'needs', with: 'input', isTest: 'is a test', jobName: 'job name', jobPermissions: 'permission', stepName: 'step name', stepId: 'step id',
  workflowName: 'workflow name', fileName: 'file name', onPush: 'on push', onTag: 'on tags', onPR: 'on pull requests', onManual: 'by hand', defaultBranch: 'default branch',
  onSchedule: 'at a set time', cron: 'time', jobEnvironment: 'environment', jobIf: 'runs only if', jobEnv: 'variable', storedAs: 'secret',
};

// The uses: and run: of one step.
function stepLines(step: string): Array<[string, string]> {
  const uses = /^[ -]*uses: *(.+)$/m.exec(step)?.[1], run = /^( *)(?:- )?run: *(?:\|[-+]?\n([^]*)|(.+))/m.exec(step);
  const out: Array<[string, string]> = uses ? [['uses', uses]] : [];
  if (run) out.push(['runs', (run[3] ?? run[2]!).split('\n').map((l) => l.trim()).join('\n').trim()]);
  return out;
}

// Everything in the blocks of a link, for the user to read before they open it. titleOf gives '' for
// a block this builder does not know: the store leaves those out. fill: what a known block does with
// the settings that the link leaves out: all its settings, and the YAML of its step.
export interface Filled { props: Record<string, unknown>; step: string }
export function sharedFlow(graph: Graph, titleOf: (type: string) => string, fill: (n: GraphNode) => Filled | null = () => null): SharedFlow {
  let hidden = false;
  const show = (v: string): string => { const t = visible(v); if (t !== v) hidden = true; return t; };
  const parts = graph.nodes.map((n): SharedPart => {
    const title = titleOf(n.type), full = title ? fill(n) : null, p = { ...full?.props, ...(isObj(n.props) ? n.props : {}) }, lines: Array<[string, string]> = [];
    const add = (name: string, v: unknown): void => {
      if (isObj(v)) { for (const k of Object.keys(v)) add(name + ' ' + k, v[k]); return; }
      const text = Array.isArray(v) ? v.map(String).join(', ') : v === null || v === undefined ? '' : v === true ? 'yes' : String(v);
      if (text.trim()) lines.push([show(name), show(text)]);
    };
    const action = typeof p.action === 'string' ? p.action.trim() : '';
    if (action) add('uses', action + '@' + String(p.sha || p.ref || '?') + (p.sha && p.ref ? ' (the link says ' + String(p.ref) + ')' : ''));
    else if (full && !(typeof p.command === 'string' && p.command.trim())) for (const [name, text] of stepLines(full.step)) add(name, text);
    // The usual tags and branches mean nothing while their tick is off. Text from the link always shows.
    const off = (k: string): boolean => !(isObj(n.props) && Object.hasOwn(n.props, k)) && ((k === 'tags' && !p.onTag) || (k === 'branches' && !p.onPush));
    for (const k of Object.keys(p)) {
      if (off(k)) continue;
      // What an action.yml says does not run. A tick that is off does nothing.
      if (k === 'meta' || k === 'pins' || p[k] === false || (action && /^(?:action|sha|ref)$/.test(k))) continue;
      add(Object.hasOwn(WORDS, k) ? WORDS[k]! : k, p[k]);
    }
    return { id: n.id, title: title || show(n.type), known: !!title, lines };
  });
  return { parts, hidden };
}
