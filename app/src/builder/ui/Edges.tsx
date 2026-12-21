// The lines between blocks, and the dashed line while a new one is drawn.
import { memo } from 'react';
import type { RefObject } from 'react';
import { BLOCKS, known } from '../core/builder.ts';
import type { Edge, GraphNode } from '../core/types.ts';
import { focusCanvas } from './Fields.tsx';
import { NODE_H, NODE_W } from './store.ts';
import { useActions, useBuilder } from './useBuilder.ts';

interface Point { x: number; y: number }

// From the bottom middle of block a to the top middle of block b (their top left corners).
export function edgePath(a: Point, b: Point): string {
  const x1 = a.x + NODE_W / 2, y1 = a.y + NODE_H, x2 = b.x + NODE_W / 2, y2 = b.y;
  const dy = Math.max(30, Math.abs(y2 - y1) / 2);
  return `M${x1} ${y1} C${x1} ${y1 + dy} ${x2} ${y2 - dy} ${x2} ${y2}`;
}
function name(n: GraphNode): string { return known(n.type) ? BLOCKS[n.type].title : 'Block'; }

// onMenu: open the menu of a line at a point of the screen, or in its middle when there is none.
export function Edges({ temp, onMenu }: { temp: RefObject<SVGPathElement | null>; onMenu: (edge: Edge, at: Point | null) => void }) {
  const graph = useBuilder((s) => s.graph), sel = useBuilder((s) => s.sel), play = useBuilder((s) => s.play);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const picked = sel && 'edge' in sel ? sel.edge : null;
  return (
    <svg className="bld__edges" data-edges="" focusable="false">
      {graph.edges.map((e) => {
        const a = byId.get(e.from), b = byId.get(e.to);
        if (!a || !b) return null;
        return (
          <Line key={e.from + '>' + e.to} edge={e} d={edgePath(a, b)} label={name(b) + ' runs after ' + name(a)}
            selected={picked?.from === e.from && picked.to === e.to} running={play?.status[e.to] === 'run'} onMenu={onMenu} />
        );
      })}
      <path className="bedge__temp" ref={temp} />
    </svg>
  );
}

interface LineProps { edge: Edge; d: string; label: string; selected: boolean; running: boolean; onMenu: (edge: Edge, at: Point | null) => void }
const Line = memo(function Line({ edge, d, label, selected, running, onMenu }: LineProps) {
  const actions = useActions();
  return (
    <g className={'bedge' + (selected ? ' is-selected' : '') + (running ? ' is-play-run' : '')} data-from={edge.from} data-to={edge.to}>
      <path className="bedge__hit" d={d} tabIndex={0} role="button" aria-haspopup="menu" aria-label={label + '. Enter opens its menu, Delete removes the line.'}
        onPointerDown={(e) => { e.stopPropagation(); actions.select({ edge }); }}
        onKeyDown={(e) => {
          if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault();
            actions.disconnect(edge.from, edge.to);
            focusCanvas();
            return;
          }
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          actions.select({ edge });
          onMenu(edge, null);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          actions.select({ edge });
          // The menu key has no mouse button: open in the middle of the line.
          onMenu(edge, e.button === 2 || e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : null);
        }}>
        <title>Right-click to remove this line</title>
      </path>
      <path className="bedge__line" d={d} />
    </g>
  );
});
