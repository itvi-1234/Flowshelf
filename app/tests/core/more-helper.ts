// Shared by the tests of the blocks in more-blocks.ts: graphs as short lists, versions of actions
// without the network, and actionlint.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import type { CompileResult, Graph, GraphNode } from '../../src/builder/core/compile.ts';
import { repoOf } from '../../src/builder/core/more-blocks.ts';
import { makeBuilder } from './guide-files.ts';

export const B = makeBuilder();
export const SHA = '0123456789abcdef0123456789abcdef01234567';
export type Item = [type: string, props?: Record<string, unknown>, after?: string | string[]];
export interface Job {
  name?: string; needs?: string[]; if?: string; 'runs-on': string; 'timeout-minutes': number; environment?: string | { name: string; url: string };
  permissions: Record<string, string>; env?: Record<string, string>; outputs?: Record<string, string>; defaults?: unknown; concurrency?: Record<string, unknown>;
  strategy?: { 'fail-fast': boolean; matrix: Record<string, string[]> }; services?: Record<string, { image: string; env?: Record<string, string>; ports: string[]; options: string }>;
  steps: Array<{ name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, string | boolean | number> }>;
}
export interface Flow { on: Record<string, unknown>; jobs: Record<string, Job> }

// Gives every action that no guide file pins a version, as the page does after its lookup.
export function pin(node: GraphNode): GraphNode {
  const pins = Object.fromEntries(B.lookups(node).map((u) => [repoOf(u.action), { ref: 'v9.9.9', sha: SHA }]));
  return { ...node, props: { ...(node.props as object), ...(Object.keys(pins).length ? { pins } : {}) } };
}
// Blocks one after another. A block's id is its type, with a number when there are more. The third
// part of an item says after which blocks it comes, instead of the one before it.
export function graph(list: Item[], pinned = true): Graph {
  const nodes: GraphNode[] = [], edges: Graph['edges'] = [];
  for (const [type, props = {}, after] of list) {
    const same = nodes.filter((n) => n.type === type).length, id = type + (same ? same + 1 : ''), node: GraphNode = { id, type, x: 0, y: 0, props };
    if (nodes.length && type !== 'dependabot') for (const from of after === undefined ? [nodes[nodes.length - 1]!.id] : [after].flat()) edges.push({ from, to: id });
    nodes.push(pinned ? pin(node) : node);
  }
  return { nodes, edges };
}
export const NODE: Item[] = [['checkout'], ['setupNode'], ['npmCi']];
export const build = (...list: Item[]): CompileResult => B.compile(graph(list));
export const main = (r: CompileResult): string => r.files.find((f) => f.main)!.text;
export const flow = (r: CompileResult): Flow => parse(main(r)) as Flow;
export const job = (r: CompileResult, node: string): Job => Object.values(flow(r).jobs).find((j) => j.name === r.jobOf[node]!.label)!;
export const texts = (r: CompileResult): string[] => r.problems.map((p) => p.level + ': ' + p.text);
export const bad = (r: CompileResult): string[] => texts(r).filter((t) => !t.startsWith('info: '));

const lint = [process.env.ACTIONLINT, 'actionlint'].filter((x): x is string => !!x).find((c) => {
  try { execFileSync(c, ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}) ?? null;
if (!lint) console.log('SKIP actionlint: not found (set ACTIONLINT or put it on the PATH)');
// What actionlint says about the workflows, '' when nothing.
export function lintAll(results: CompileResult[]): string {
  if (!lint) return '';
  const dir = mkdtempSync(join(tmpdir(), 'shipblocks-more-'));
  try {
    const paths = results.flatMap((r, i) => r.files.filter((f) => f.path.startsWith('.github/workflows/')).map((f) => {
      const p = join(dir, String(i), f.path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.text);
      return p;
    }));
    try { execFileSync(lint, ['-no-color', '-oneline', ...paths], { cwd: dir, stdio: 'pipe', maxBuffer: 1 << 26 }); return ''; }
    catch (e) { return String((e as { stdout?: unknown }).stdout || e); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
