// The card beside the blocks list: what a block does, and the code a click on it adds.
import { useLayoutEffect, useMemo, useRef } from 'react';
import { BLOCKS, known, newProps, previewCode, publishOf, reasonParts } from '../core/builder.ts';
import type { BlockType } from '../core/types.ts';
import { CodeBox } from './CodeBox.tsx';
import { Icon } from './Icon.tsx';
import { iconOf } from './more-icons.ts';
import { useBuilder } from './useBuilder.ts';

const PAD = 8;

function about(type: BlockType): string {
  const text = publishOf(type)?.short ?? BLOCKS[type].about;
  if (text.length <= 90) return text;
  const m = /^(.*?[.:])(\s|$)/.exec(text);
  return (m ? m[1]! : text).replace(/:$/, '.');
}
function shared(a: DOMRect, x: number, y: number, w: number, h: number): number {
  return Math.max(0, Math.min(a.right, x + w) - Math.max(a.left, x)) * Math.max(0, Math.min(a.bottom, y + h) - Math.max(a.top, y));
}

export function Peek({ type, anchor, why, after }: { type: BlockType; anchor: HTMLElement; why: string; after: string | null }) {
  const graph = useBuilder((s) => s.graph), box = useRef<HTMLDivElement>(null), b = BLOCKS[type];
  const code = useMemo(() => {
    // The Start on the canvas gives the file name, so the card names the same file as the YAML.
    const start = graph.nodes.find((n) => known(n.type) && BLOCKS[n.type].kind === 'start');
    return previewCode(type, newProps(graph, type, after), start?.props);
  }, [graph, type, after]);
  let reason = why;
  if (why) {
    // The reason without the block's own name in front: the card already shows it.
    const parts = reasonParts(why);
    if (parts.block === b.title && !parts.split) reason = parts.text;
  }

  // Beside the list, near the item, where it covers the fewest blocks. Covering the selected
  // block counts most.
  useLayoutEffect(() => {
    const el = box.current!, list = anchor.closest('.bpal')!.getBoundingClientRect(), it = anchor.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight, low = Math.max(PAD, window.innerHeight - PAD - h);
    const clamp = (y: number) => Math.min(low, Math.max(PAD, y));
    const picked = document.querySelector('.bnode.is-selected')?.getBoundingClientRect();
    const blocks = [...document.querySelectorAll('.bnode')].map((n) => ({ r: n.getBoundingClientRect(), much: n.matches('.is-selected') ? 1e6 : 1 }));
    const xs = [list.right + 10], ys = [it.top - 6, it.top + it.height / 2 - h / 2, it.bottom - h + 6];
    if (picked) {
      if (picked.right + 10 + w < window.innerWidth) xs.push(picked.right + 10);
      ys.push(picked.bottom + 10, picked.top - h - 10);
    }
    let best = { x: xs[0]!, y: clamp(ys[0]!), cost: Infinity };
    for (const x of xs) {
      for (const y of ys.map(clamp)) {
        const cost = blocks.reduce((sum, o) => sum + o.much * shared(o.r, x, y, w, h), 0);
        if (cost < best.cost) best = { x, y, cost };
      }
    }
    el.style.left = best.x + 'px';
    el.style.top = best.y + 'px';
  }, [anchor, code, why]);

  // Fewer lines on a low screen.
  const maxLines = Math.max(3, Math.min(14, Math.floor((window.innerHeight - 260) / 19)));
  return (
    <div className="bpeek" role="tooltip" ref={box}>
      <div className="bpeek__head"><Icon name={iconOf(type, b.icon)} /><span className="bpeek__title">{b.title}</span>{b.guide ? <span className="bpal__tag">From the guide</span> : null}</div>
      <p className="bpeek__about" id="bpeek-about">{about(type)}</p>
      {reason ? <p className="bpeek__why">Cannot add: {reason}</p> : null}
      {code?.code ? <CodeBox code={code.code} lang={code.lang} file={code.file} maxLines={maxLines} /> : null}
      {code?.code && code.note ? <p className="bpeek__note">{code.note}</p> : null}
    </div>
  );
}
