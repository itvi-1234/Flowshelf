// A short message over the canvas, and the text for screen readers.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useActions, useBuilder, useStore } from './useBuilder.ts';

const EDGE = 12;

export function Toast() {
  const store = useStore(), actions = useActions(), toast = useBuilder((s) => s.toast);
  const box = useRef<HTMLButtonElement>(null), timer = useRef(0);
  const [said, setSaid] = useState('');

  // Emptied first, so the same text is read out again.
  useEffect(() => {
    let wait = 0;
    const stop = store.listen((e) => {
      if (e.kind !== 'say') return;
      setSaid('');
      window.clearTimeout(wait);
      wait = window.setTimeout(() => setSaid(e.text), 30);
    });
    return () => { stop(); window.clearTimeout(wait); };
  }, [store]);

  function hideIn(ms: number): void {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      // While the mouse or the keyboard focus is on it, it stays.
      if (!box.current?.matches(':hover, :focus')) actions.hideToast();
    }, ms);
  }

  // At the bottom left of the canvas, or the top left, or narrower: never over the selected
  // block, and over as few other blocks as it can.
  function place(): void {
    const el = box.current!, stage = document.querySelector('[data-canvas]')?.getBoundingClientRect();
    const shown = stage && stage.width ? stage : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const blocks = [...document.querySelectorAll('.bnode')].map((n) => ({ r: n.getBoundingClientRect(), much: n.matches('.is-selected') ? 1e6 : 1 }));
    const wide = Math.min(560, shown.width - 2 * EDGE), slim = Math.min(300, wide);
    let best = { cost: Infinity, x: 0, y: 0, max: wide };
    for (const max of [wide, slim]) {
      el.style.maxWidth = max + 'px';
      const w = el.offsetWidth, h = el.offsetHeight;
      for (const y of [shown.bottom - EDGE - h, shown.top + EDGE]) {
        const x = shown.left + EDGE;
        const cost = blocks.reduce((sum, { r, much }) => sum + much * Math.max(0, Math.min(r.right, x + w) - Math.max(r.left, x)) *
          Math.max(0, Math.min(r.bottom, y + h) - Math.max(r.top, y)), 0);
        if (cost < best.cost) best = { cost, x, y, max };
      }
    }
    el.style.maxWidth = best.max + 'px';
    el.style.left = best.x + 'px';
    el.style.top = best.y + 'px';
  }
  useLayoutEffect(() => {
    if (!toast) return;
    place();
    // The preview log takes room from the canvas: the message must not cover it.
    const canvas = document.querySelector('[data-canvas]');
    if (!canvas) return;
    const watch = new ResizeObserver(place);
    watch.observe(canvas);
    return () => watch.disconnect();
  }, [toast]);

  useEffect(() => {
    // Longer texts stay longer.
    if (toast) hideIn(Math.min(9000, Math.max(3000, 1500 + toast.text.length * 45)));
    return () => window.clearTimeout(timer.current);
  }, [toast]);

  return (
    <>
      <button className="bld__toast" type="button" data-toast="" ref={box} hidden={!toast} title="Close"
        onMouseEnter={() => window.clearTimeout(timer.current)} onMouseLeave={() => hideIn(1500)}
        onFocus={() => window.clearTimeout(timer.current)} onBlur={() => hideIn(1500)}
        onClick={() => actions.hideToast()}>
        {toast?.text}
      </button>
      <p className="sr-only" role="status" data-status="">{said}</p>
    </>
  );
}
