// Actions that match the search in the blocks list. A click or a drag adds a Use an action block
// that is already set to the action.
import { useRef } from 'react';
import { DRAG_TYPE } from '../ui/Canvas.tsx';
import { Icon } from '../ui/Icon.tsx';
import { useStore } from '../ui/useBuilder.ts';
import type { KnownAction } from './action-list.ts';
import { askPick } from './picks.ts';
import '../../styles/actions.css';

export function PaletteActions({ found, after, why }: { found: KnownAction[]; after: string | null; why: string }) {
  const store = useStore();
  // The blocks that were there when a drag started.
  const before = useRef<Set<string> | null>(null);
  const ids = (): Set<string> => new Set(store.getState().graph.nodes.map((n) => n.id));
  // The new block is the selected one.
  const setNew = (old: Set<string>, action: string): void => {
    const { sel, graph } = store.getState(), id = sel && 'node' in sel ? sel.node : '';
    if (id && !old.has(id) && graph.nodes.some((n) => n.id === id && n.type === 'useAction')) askPick(id, action);
  };
  return (
    <div className="bpal__group">
      <h2 className="bpal__title">Actions</h2>
      <ul className="bpal__list">
        {found.map((k) => (
          <li key={k.action}>
            <button className={'bpal__item act-item' + (why ? ' is-blocked' : '')} type="button" draggable={!why} data-action={k.action}
              aria-disabled={why ? true : undefined} title={why || undefined}
              aria-label={'Add the action ' + k.action + (after ? ' right after the selected block' : '') + '. ' + k.about + (why ? ' Not possible: ' + why : '')}
              onClick={() => { const old = ids(); if (!store.actions.addNode('useAction', { after })) setNew(old, k.action); }}
              onDragStart={(e) => { before.current = ids(); e.dataTransfer.setData(DRAG_TYPE, 'useAction'); e.dataTransfer.effectAllowed = 'copy'; }}
              // The canvas has added the block by now, when it was dropped there.
              onDragEnd={() => { const old = before.current; before.current = null; if (old) setNew(old, k.action); }}>
              <Icon name="plug" />
              <span className="bpal__name">{k.action}<span className="act-item__about">{k.about}</span></span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
