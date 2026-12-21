// Graph order: lines in and out of each block, the order blocks run in, and loops.
// No DOM, no data. Maps and sets, not plain objects, so any block id works (also ids such as
// toString or __proto__).
import type { Graph, GraphNode } from './types.ts';

export interface GraphIndex {
  byId: Map<string, GraphNode>;
  ins: Map<string, string[]>;
  outs: Map<string, string[]>;
}

// A plain object with no prototype: every key is the object's own, also toString or
// __proto__, and keys keep the order a plain object gives them.
export function dict<T>(): Record<string, T> { return Object.create(null) as Record<string, T>; }

export function index(graph: Graph): GraphIndex {
  const byId = new Map<string, GraphNode>(), ins = new Map<string, string[]>(), outs = new Map<string, string[]>();
  for (const n of graph.nodes) { byId.set(n.id, n); ins.set(n.id, []); outs.set(n.id, []); }
  for (const e of graph.edges) {
    if (byId.get(e.from) && byId.get(e.to)) { outs.get(e.from)!.push(e.to); ins.get(e.to)!.push(e.from); }
  }
  return { byId, ins, outs };
}

export interface Order {
  order: string[];
  // Blocks left over: on a loop (cycle) or after one (after). rest is both, in graph order.
  rest: string[];
  cycle: string[];
  after: string[];
}

// Kahn's order over the blocks in `only` (all blocks when it is not given); lines from
// other blocks are not counted.
export function order(graph: Graph, ix: GraphIndex, only?: ReadonlySet<string>): Order {
  const ids = graph.nodes.map((n) => n.id).filter((id) => !only || only.has(id));
  const inSet = new Set(ids);
  const deg = new Map<string, number>(), queue: string[] = [], out: string[] = [], done = new Set<string>();
  for (const id of ids) {
    const d = ix.ins.get(id)!.filter((p) => inSet.has(p)).length;
    deg.set(id, d);
    if (!d) queue.push(id);
  }
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!;
    out.push(id);
    done.add(id);
    for (const t of ix.outs.get(id)!) {
      if (!inSet.has(t)) continue;
      const d = deg.get(t)! - 1;
      deg.set(t, d);
      if (d === 0) queue.push(t);
    }
  }
  const rest = ids.filter((id) => !done.has(id));
  const onLoop = loopMembers(rest, ix, inSet);
  return {
    order: out, rest,
    cycle: rest.filter((id) => onLoop.has(id)),
    after: rest.filter((id) => !onLoop.has(id)),
  };
}

// The blocks really on a loop: a group that all reach each other (more than one block),
// or a block with a line to itself (Tarjan's strongly connected components). With a stack
// of its own instead of calls, so a long loop cannot overflow the call stack.
function loopMembers(ids: string[], ix: GraphIndex, inSet: ReadonlySet<string>): Set<string> {
  const idx = new Map<string, number>(), low = new Map<string, number>(), onStack = new Set<string>();
  const stack: string[] = [], member = new Set<string>(), mine = new Set(ids);
  let n = 0;
  function enter(v: string, work: Array<{ v: string; i: number }>): void {
    idx.set(v, n); low.set(v, n); n++;
    stack.push(v); onStack.add(v);
    work.push({ v, i: 0 });
  }
  for (const root of ids) {
    if (idx.has(root)) continue;
    const work: Array<{ v: string; i: number }> = [];
    enter(root, work);
    while (work.length) {
      const top = work[work.length - 1]!, v = top.v, outs = ix.outs.get(v)!;
      if (top.i < outs.length) {
        const w = outs[top.i++]!;
        if (!mine.has(w) || !inSet.has(w)) continue;
        if (!idx.has(w)) enter(w, work);
        else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (low.get(v) === idx.get(v)) {
        const group: string[] = [];
        let w: string;
        do { w = stack.pop()!; onStack.delete(w); group.push(w); } while (w !== v);
        if (group.length > 1 || outs.indexOf(v) >= 0) for (const x of group) member.add(x);
      }
      const parent = work[work.length - 1];
      if (parent) low.set(parent.v, Math.min(low.get(parent.v)!, low.get(v)!));
    }
  }
  return member;
}

// Would an edge from -> to make a loop? True when `from` is reachable from `to`.
export function wouldLoop(graph: Graph, from: string, to: string): boolean {
  if (from === to) return true;
  const ix = index(graph), seen = new Set<string>(), stack = [to];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === from) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const t of ix.outs.get(id) || []) stack.push(t);
  }
  return false;
}
