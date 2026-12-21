import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Edge } from '../core/types.ts';
import { useActions } from './useBuilder.ts';

export interface MenuAt { edge: Edge; x: number; y: number }

// The small menu of a line. onClose(true): put the focus back on the canvas.
export function LineMenu({ at, onClose }: { at: MenuAt; onClose: (refocus: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null), item = useRef<HTMLButtonElement>(null);
  const actions = useActions();

  useLayoutEffect(() => {
    const el = box.current!, pad = 8;
    el.style.left = Math.max(pad, Math.min(at.x, window.innerWidth - el.offsetWidth - pad)) + 'px';
    el.style.top = Math.max(pad, Math.min(at.y, window.innerHeight - el.offsetHeight - pad)) + 'px';
    item.current!.focus({ preventScroll: true });
  }, [at]);

  useEffect(() => {
    const away = () => onClose(false);
    const press = (e: Event) => { if (!(e.target instanceof Node && box.current?.contains(e.target))) onClose(false); };
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('wheel', away, { capture: true, passive: true });
    window.addEventListener('resize', away);
    window.addEventListener('blur', away);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('wheel', away, true);
      window.removeEventListener('resize', away);
      window.removeEventListener('blur', away);
    };
  }, [onClose]);

  return (
    <div className="bmenu" role="menu" aria-label="Line" ref={box} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); onClose(true); }
      }}>
      <button className="bmenu__item" type="button" role="menuitem" ref={item}
        onClick={() => { onClose(true); actions.disconnect(at.edge.from, at.edge.to); }}>
        Remove line
      </button>
    </div>
  );
}
