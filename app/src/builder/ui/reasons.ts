// Short words for the page. No DOM in here.
import { BLOCKS, TYPES, io, known, publishOf } from '../core/builder.ts';
import type { BlockType, CompileResult, Graph, GraphNode, TypeName } from '../core/types.ts';

// Why a block of this type cannot be added, in a few words that fit in the blocks list. Empty:
// the list shows the block dim, without words. The whole reason shows in the card beside the list,
// and in a message after a click.
export function shortReason(why: string, type: BlockType): string {
  if (!why) return '';
  if (/loop/i.test(why)) return 'Fix the loop first';
  if (/already a Start/.test(why)) return 'Already on the canvas';
  // It is true for every publish block at once: the same line under each of them is only noise.
  if (/^Use one /.test(why)) return '';
  if (/already a Dependabot/.test(why)) return 'Already on the canvas';
  if (/must come after the checks/.test(why)) return publishOf(type) ? 'Must come after the checks' : 'Must go before publishing';
  if (/must come after the tests/.test(why)) return publishOf(type) ? 'Must come after the tests' : 'Must go before publishing';
  if (/before all other blocks/.test(why)) return 'Must come after the last block';
  if (/twice: this block below/.test(why)) return 'Already further down';
  if (/A block above already gives/.test(why)) return 'Already above';
  if (/would split/.test(why)) return 'Would split the job';
  // The first block to add.
  const first = /\bAdd (.+?)(?:, then .*)? above it/.exec(why)?.[1];
  return first ? 'First add ' + first : why;
}

// The block that starts the job of block `id`: the settings of the job are on it.
export function headOf(result: CompileResult, nodes: readonly GraphNode[], id: string): GraphNode | undefined {
  const job = result.jobOf[id];
  return job && nodes.find((n) => result.heads[n.id] && result.jobOf[n.id]?.n === job.n);
}

// The names of the blocks above that give `type` to block `id`. Tests count from any job above, all
// else only from the same job.
export function giversOf(graph: Graph, result: CompileResult, id: string, type: TypeName): string[] {
  const names = new Set<string>(), seen = new Set([id]), todo = [id];
  for (let at = todo.shift(); at !== undefined; at = todo.shift()) {
    for (const e of graph.edges) {
      const n = e.to === at && !seen.has(e.from) ? graph.nodes.find((o) => o.id === e.from) : undefined;
      if (!n) continue;
      seen.add(n.id);
      todo.push(n.id);
      if (known(n.type) && io(n).gives.includes(type) && (TYPES[type].gate || result.jobOf[n.id]?.n === result.jobOf[id]?.n)) names.add(BLOCKS[n.type].title);
    }
  }
  return [...names];
}
