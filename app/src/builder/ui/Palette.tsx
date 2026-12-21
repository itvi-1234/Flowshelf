// The list of blocks. A click adds a block after the selected one; a drag puts it where it is
// dropped. The search also finds actions.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { BLOCKS, PALETTE } from '../core/builder.ts';
import type { BlockType } from '../core/types.ts';
import { PaletteActions } from '../actions/PaletteActions.tsx';
import { suggest } from '../actions/search.ts';
import { blockFits, settingFor } from './block-words.ts';
import { DRAG_TYPE } from './Canvas.tsx';
import { Icon } from './Icon.tsx';
import { iconOf } from './more-icons.ts';
import { Peek } from './Peek.tsx';
import { shortReason } from './reasons.ts';
import { useActions, useBuilder, useStore } from './useBuilder.ts';

const GROUPS_KEY = 'flowshelf-builder-groups';
function readGroups(): Record<string, boolean> {
  try {
    const x: unknown = JSON.parse(window.localStorage.getItem(GROUPS_KEY) ?? '{}');
    return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter((e): e is [string, boolean] => typeof e[1] === 'boolean')) : {};
  } catch { return {}; }
}
function keepGroup(was: Record<string, boolean>, title: string, open: boolean): Record<string, boolean> {
  const next = { ...was, [title]: open };
  try { window.localStorage.setItem(GROUPS_KEY, JSON.stringify(next)); } catch { /* only for this visit */ }
  return next;
}

// peeks: show a card with what a block does when the mouse or the keyboard focus is on it.
export function Palette({ peeks, onCollapse }: { peeks: boolean; onCollapse: (() => void) | null }) {
  const store = useStore(), actions = useActions();
  const graph = useBuilder((s) => s.graph), sel = useBuilder((s) => s.sel);
  const selId = sel && 'node' in sel ? sel.node : null;
  // With only Start on the canvas, the first block is joined to it.
  const alone = graph.nodes.length === 1 && graph.nodes[0]!.type === 'start';
  const [find, setFind] = useState('');
  const [peek, setPeek] = useState<{ type: BlockType; el: HTMLElement } | null>(null);
  const timer = useRef(0);
  // After a click the card stays closed until the mouse moves, so it does not cover the new block.
  const mute = useRef<{ x: number; y: number } | null>(null);
  const searchId = useId();

  // The groups the user opened or closed. The others are as PALETTE says.
  const [turned, setTurned] = useState(readGroups);

  const why = useMemo(() => {
    const m = new Map<BlockType, string>();
    for (const g of PALETTE) for (const t of g.items) m.set(t, store.addWhy(t, selId));
    return m;
  }, [store, graph, selId]);

  const hide = useCallback(() => { window.clearTimeout(timer.current); setPeek(null); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    document.addEventListener('keydown', key);
    window.addEventListener('resize', hide);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', hide);
    };
  }, [hide]);

  const words = find.trim().toLowerCase();
  const each = words.split(/\s+/), setting = words ? settingFor(each) : '';
  const groups = PALETTE.map((g) => ({
    title: g.title,
    // A search looks in all groups.
    open: !!words || (turned[g.title] ?? !g.closed),
    items: g.items.filter((t) => !words || blockFits(t, each)),
  })).filter((g) => g.items.length);

  // One letter fits too many actions.
  const found = words.length > 1 ? suggest(words, 5) : [];

  function hover(e: React.PointerEvent<HTMLButtonElement>, type: BlockType): void {
    if (e.pointerType !== 'mouse' || !peeks || e.buttons) return;
    if (mute.current) {
      if (Math.abs(e.clientX - mute.current.x) + Math.abs(e.clientY - mute.current.y) < 6) return;
      mute.current = null;
    }
    const el = e.currentTarget;
    if (peek?.el === el) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek({ type, el }), peek ? 0 : 150);
  }

  return (
    <aside className="bpal" aria-label="Blocks" data-palette="">
      <div className="bpal__top">
        <label className="bpal__search" htmlFor={searchId}>
          <Icon name="search" />
          <span className="sr-only">Search blocks and actions</span>
          <input id={searchId} type="search" placeholder="Search" autoComplete="off" spellCheck={false} value={find}
            onChange={(e) => { setFind(e.target.value); hide(); }}
            onKeyDown={(e) => { if (e.key === 'Escape' && find) { e.preventDefault(); setFind(''); } }} />
        </label>
        {onCollapse ? (
          <button className="bbtn bbtn--icon" type="button" aria-label="Hide the blocks list" title="Hide the blocks list" onClick={onCollapse}><Icon name="left" /></button>
        ) : null}
      </div>
      <div className="bpal__scroll" onScroll={hide}>
        {groups.map((g) => (
          <div className="bpal__group" key={g.title}>
            <h2 className="bpal__title">
              <button className="bpal__fold" type="button" aria-expanded={g.open} disabled={!!words} data-group={g.title} onClick={() => { hide(); setTurned((was) => keepGroup(was, g.title, !g.open)); }}>
                {g.title}{g.open ? null : <span className="bpal__n" aria-hidden="true">{g.items.length}</span>}<Icon name={g.open ? 'down' : 'right'} />
              </button>
            </h2>
            <ul className="bpal__list" hidden={!g.open}>
              {g.items.map((type) => {
                const b = BLOCKS[type], no = why.get(type) ?? '', short = shortReason(no, type);
                return (
                  <li key={type}>
                    <button className={'bpal__item' + (no ? ' is-blocked' : '')} type="button" draggable={!no} data-type={type}
                      aria-disabled={no ? true : undefined} title={no && !peeks ? no : undefined}
                      aria-describedby={peek?.type === type ? 'bpeek-about' : undefined}
                      aria-label={'Add ' + b.title + (selId ? ' right after the selected block' : alone && type !== 'start' ? ' right after Start' : '') + (no ? '. Not possible: ' + no : '')}
                      onClick={(e) => {
                        mute.current = { x: e.clientX, y: e.clientY };
                        hide();
                        actions.addNode(type, { after: selId });
                      }}
                      onDragStart={(e) => { hide(); e.dataTransfer.setData(DRAG_TYPE, type); e.dataTransfer.effectAllowed = 'copy'; }}
                      onPointerEnter={(e) => hover(e, type)} onPointerMove={(e) => hover(e, type)}
                      onPointerLeave={(e) => {
                        window.clearTimeout(timer.current);
                        // Keyboard focus keeps its card.
                        if (peek?.el === e.currentTarget && e.currentTarget !== document.activeElement) hide();
                      }}
                      onFocus={(e) => { if (peeks && e.currentTarget.matches(':focus-visible')) setPeek({ type, el: e.currentTarget }); }}
                      onBlur={hide}>
                      <Icon name={iconOf(type, b.icon)} />
                      <span className="bpal__name">{b.title}{short ? <span className="bpal__why">{short}</span> : null}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {setting ? <p className="bpal__none" data-setting="">{setting}</p> : null}
        {found.length ? <PaletteActions found={found} after={selId} why={why.get('useAction') ?? ''} /> : null}
        {groups.length || found.length || setting ? null : <p className="bpal__none">No block or action has that name.</p>}
      </div>
      {peek && peeks ? <Peek type={peek.type} anchor={peek.el} why={why.get(peek.type) ?? ''} after={selId} /> : null}
    </aside>
  );
}
