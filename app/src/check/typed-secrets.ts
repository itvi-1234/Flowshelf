// Finds tokens and passwords that are written out in a workflow file. It gives the place and what
// it looks like, never the text itself.
import { KEY, OPEN_KEY, TYPED_FLAG, TYPED_HEADER, TYPED_IN_RUN, TYPED_SHORT, TYPED_USER, secretHints, shortIsPassword } from '../builder/core/secrets.ts';
import type { Workflow } from './parse.ts';
import type { Node } from 'yaml';

// sure: it has the shape of a known kind of token.
export interface Typed { from: number; to: number; what: string; sure: boolean }

const PIECE = /[^\s"'`,;=(){}<>|&]{16,3000}/g;
const PRIVATE_KEY = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----(?:\\n|\s){1,80}[A-Za-z0-9+/=:, -]{40}/g;
// Known tokens in the documents of others, and texts to fill in.
const SAMPLE = /example|sample|dummy|fake|placeholder|change.?me|your|x{4}|(.)\1{5}|\.\.\.|\*\*\*/i;
// Passwords of a database that lives only as long as the job.
const PLAIN = /test|postgres|mysql|maria|mongo|redis|root|admin|password|passwd|secret|default|guest|local|demo|ci[-_]|runner/i;
const HASH = /^(?:sha\d+[:-].*|[0-9a-f]{40}|[0-9a-f]{64})$/i;
// The kind of token a piece of text has the shape of, or ''.
function shapeOf(piece: string): string {
  const what = secretHints({ nodes: [{ id: 'a', type: 'runCommand', x: 0, y: 0, props: { v: piece } }], edges: [] })[0]?.what ?? '';
  return /^a password or token$/.test(what) ? '' : what;
}
// One word that looks made up by a machine or a careful person: letters with digits or signs.
function looksReal(v: string): boolean {
  return /^[^\s$]{8,200}$/.test(v) && /[A-Za-z]/.test(v) && /\d|[!#%^&*+?@]/.test(v) && !SAMPLE.test(v) && !PLAIN.test(v) && !HASH.test(v) && !/^[a-z]+:\/\/|^\.{0,2}\/|^v?\d+\.\d|<|\{\{/i.test(v);
}

export function typedSecrets(wf: Workflow): Typed[] {
  const out: Typed[] = [];
  const add = (t: Typed): void => { out.push(t); };
  for (const m of wf.text.matchAll(PRIVATE_KEY)) add({ from: m.index, to: m.index + 27, what: 'a private key', sure: true });
  for (const m of wf.text.matchAll(PIECE)) {
    const what = shapeOf(m[0]);
    if (!what || what === 'a private key' || SAMPLE.test(m[0])) continue;
    if (what === 'a password in an address') {
      const p = /:\/\/[^\s/:@]+:([^\s/@]+)@([^\s/:]+)/.exec(m[0]);
      // A name without a dot is another container of the job.
      if (!p || PLAIN.test(p[1]!) || /^[\d.]+$/.test(p[2]!) || !p[2]!.includes('.')) continue;
    }
    add({ from: m.index, to: m.index + m[0].length, what, sure: true });
  }
  const known = out.map((t) => [t.from, t.to] as const).sort((a, b) => a[0] - b[0]);
  const taken = (from: number, to: number): boolean => {
    let lo = 0, hi = known.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (known[mid]![1] <= from) lo = mid + 1; else hi = mid; }
    return lo < known.length && known[lo]![0] < to;
  };
  // Values of a service container are for this run only, and the steps use them again.
  const short = new Set<string>(), maps: (Node | null | undefined)[] = [wf.get(wf.root, 'env')?.value];
  const box = (node: Node | null | undefined): void => {
    for (const e of wf.entries(wf.get(node, 'env')?.value)) short.add(wf.textOf(e.value)?.value ?? '');
    maps.push(wf.get(node, 'credentials')?.value);
  };
  for (const j of wf.jobs) {
    box(wf.get(j.map, 'container')?.value);
    for (const s of wf.entries(wf.get(j.map, 'services')?.value)) box(s.value);
    maps.push(wf.get(j.map, 'env')?.value, wf.get(j.map, 'with')?.value, wf.get(j.map, 'secrets')?.value);
    for (const s of j.steps) maps.push(wf.get(s.map, 'env')?.value, wf.get(s.map, 'with')?.value);
  }
  const named = (key: string, v: string): boolean => KEY.test(key) && !OPEN_KEY.test(key) && looksReal(v) && !short.has(v);
  for (const e of maps.flatMap((m) => wf.entries(m))) {
    const t = wf.textOf(e.value);
    if (t && named(e.key, t.value) && !taken(t.from, t.to)) add({ from: t.from, to: t.to, what: e.key, sure: false });
  }
  for (const t of wf.jobs.flatMap((j) => j.steps).map((s) => s.run)) {
    if (!t) continue;
    for (const m of wf.text.slice(t.from, t.to).matchAll(TYPED_IN_RUN)) {
      const from = t.from + m.index + m[0].lastIndexOf(m[3]!), to = from + m[3]!.length;
      if (named(m[1]!, m[3]!) && !taken(from, to)) add({ from, to, what: m[1]!, sure: false });
    }
    const text = wf.text.slice(t.from, t.to), had = new Set(out.map((x) => x.from));
    const put = (m: RegExpMatchArray, value: string, what: string): void => {
      const from = t.from + m.index! + m[0].lastIndexOf(value), to = from + value.length;
      if (looksReal(value) && !short.has(value) && !had.has(from) && !taken(from, to)) { had.add(from); add({ from, to, what, sure: false }); }
    };
    for (const m of text.matchAll(TYPED_FLAG)) if (KEY.test(m[1] ?? m[2]!) || m[2] === '_auth') put(m, m[4]!, m[1] ? '--' + m[1] : m[2]!);
    for (const m of text.matchAll(TYPED_SHORT)) if (shortIsPassword(m[0])) put(m, m[2]!, '-p');
    for (const m of text.matchAll(TYPED_USER)) put(m, m[2]!, 'the password behind -u');
    for (const m of text.matchAll(TYPED_HEADER)) put(m, m[2]!, 'the Authorization header');
  }
  return out;
}
