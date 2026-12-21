// The canvas: move blocks, join them, pan and zoom. While something is dragged only the parts
// that move are changed on the page; the store hears of it once, at the end.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { BLOCKS, canConnect, known, manualBy } from '../core/builder.ts';
import type { Edge } from '../core/types.ts';
import { GRID, NODE_H, NODE_W, clampZoom, snap } from './store.ts';
import { useActions, useBuilder, useStore } from './useBuilder.ts';
import { Edges, edgePath } from './Edges.tsx';
import { LineMenu } from './LineMenu.tsx';
import type { MenuAt } from './LineMenu.tsx';
import { NodeCard } from './NodeCard.tsx';
import { focusSettings } from './Fields.tsx';

export const DRAG_TYPE = 'text/x-shipblocks-block';
// What the open settings card takes: the right side of the canvas, or on a narrow screen (where it
// is a sheet at the bottom) this part of the screen height.
const CARD_W = 356, SHEET_H = 0.62;

interface Point { x: number; y: number }
interface Drag { pointer: number; start: Point; moved: boolean }
type AnyDrag = Drag & ({ kind: 'move'; id: string; orig: Point; at: Point } | { kind: 'pan'; orig: Point } | { kind: 'link'; from: string } | { kind: 'none' });
// A line that starts at a block: drawn with the mouse, or waiting for a click on the other block.
interface Link { from: string; waiting: boolean }

function idAt(x: number, y: number): string | null {
  return document.elementFromPoint(x, y)?.closest('.bnode')?.getAttribute('data-id') ?? null;
}

// card: the settings open as a card at the right, not as a sheet at the bottom.
export function Canvas({ card }: { card: boolean }) {
  const store = useStore(), actions = useActions();
  const graph = useBuilder((s) => s.graph), result = useBuilder((s) => s.result);
  const sel = useBuilder((s) => s.sel), play = useBuilder((s) => s.play);
  const canvas = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null), temp = useRef<SVGPathElement>(null);
  const drag = useRef<AnyDrag | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [rawLink, setLink] = useState<Link | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [fonts, setFonts] = useState(0);
  // The block a line starts at may have been removed.
  const link = rawLink && graph.nodes.some((n) => n.id === rawLink.from) ? rawLink : null;

  // ---------- size and view ----------
  useLayoutEffect(() => {
    const el = canvas.current!;
    const measure = () => {
      if (!el.clientWidth) return;
      const low = card ? 0 : Math.max(0, el.getBoundingClientRect().bottom - window.innerHeight * (1 - SHEET_H));
      store.setSize({ w: el.clientWidth, h: el.clientHeight, cover: card ? CARD_W : 0, low });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [store, card]);

  useLayoutEffect(() => {
    let last: unknown = null;
    const draw = () => {
      const v = store.getState().view;
      if (v === last) return;
      last = v;
      world.current!.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.zoom})`;
      const el = canvas.current!, step = 2 * GRID * v.zoom;
      el.style.backgroundPosition = `${v.x}px ${v.y}px`;
      el.style.backgroundSize = `${step}px ${step}px`;
    };
    draw();
    return store.subscribe(draw);
  }, [store]);

  // The wheel moves the canvas. A pinch on a trackpad, or Ctrl and the wheel, zooms.
  useEffect(() => {
    const el = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = store.getState().view, unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect(), zoom = clampZoom(v.zoom * Math.exp((-e.deltaY * unit) / 300));
        const cx = e.clientX - r.left, cy = e.clientY - r.top;
        actions.setView({ zoom, x: cx - ((cx - v.x) * zoom) / v.zoom, y: cy - ((cy - v.y) * zoom) / v.zoom });
      } else {
        const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX, dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
        actions.setView({ zoom: v.zoom, x: v.x - dx * unit, y: v.y - dy * unit });
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [store, actions]);

  useEffect(() => {
    let on = true;
    void document.fonts?.ready.then(() => { if (on) setFonts(1); });
    return () => { on = false; };
  }, []);

  // ---------- focus ----------
  useEffect(() => store.listen((e) => {
    if (e.kind !== 'focus') return;
    requestAnimationFrame(() => {
      const el = canvas.current;
      const to = e.id === null ? el : el?.querySelector<HTMLElement>(`.bnode[data-id="${CSS.escape(e.id)}"]`);
      to?.focus({ preventScroll: true });
    });
  }), [store]);

  // ---------- lines ----------
  const from = link?.from ?? null;
  // While a line is drawn: which blocks it can join.
  const drops = useMemo(() => {
    const m = new Map<string, 'can' | 'no'>();
    if (from) for (const n of graph.nodes) if (n.id !== from) m.set(n.id, canConnect(graph, from, n.id) ? 'no' : 'can');
    return m;
  }, [graph, from]);

  const endLink = useCallback(() => {
    setLink(null);
    setOver(null);
    temp.current?.removeAttribute('d');
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // A block or a line that has the focus took the key.
      if (e.defaultPrevented) return;
      if (e.key === 'Escape' && link) { endLink(); actions.announce('Cancelled.'); return; }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const s = store.getState().sel, at = document.activeElement;
      if (!s || !('edge' in s) || (at && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return;
      e.preventDefault();
      actions.disconnect(s.edge.from, s.edge.to);
      canvas.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [store, actions, link, endLink]);

  const closeMenu = useCallback((refocus: boolean) => {
    setMenu(null);
    if (refocus) canvas.current?.focus({ preventScroll: true });
  }, []);
  const openMenu = useCallback((edge: Edge, at: Point | null) => {
    endLink();
    if (!at) {
      const s = store.getState(), a = s.graph.nodes.find((n) => n.id === edge.from), b = s.graph.nodes.find((n) => n.id === edge.to);
      if (!a || !b) return;
      const r = canvas.current!.getBoundingClientRect(), v = s.view;
      at = { x: r.left + v.x + ((a.x + b.x + NODE_W) / 2) * v.zoom, y: r.top + v.y + ((a.y + NODE_H + b.y) / 2) * v.zoom };
    }
    setMenu({ edge, ...at });
  }, [store, endLink]);

  // ---------- pointer ----------
  function worldPoint(x: number, y: number): Point {
    const r = canvas.current!.getBoundingClientRect(), v = store.getState().view;
    return { x: (x - r.left - v.x) / v.zoom, y: (y - r.top - v.y) / v.zoom };
  }
  function cardOf(id: string): HTMLElement | null {
    return world.current!.querySelector<HTMLElement>(`.bnode[data-id="${CSS.escape(id)}"]`);
  }
  // Draw block id at a place, with its lines, without a change of the graph.
  function drawAt(id: string, at: Point): void {
    const el = cardOf(id);
    if (!el) return;
    el.style.left = at.x + 'px';
    el.style.top = at.y + 'px';
    const places = new Map<string, Point>(graph.nodes.map((n) => [n.id, n]));
    places.set(id, at);
    for (const g of world.current!.querySelectorAll<SVGGElement>('.bedge')) {
      const a = g.dataset.from!, b = g.dataset.to!, pa = places.get(a), pb = places.get(b);
      if ((a !== id && b !== id) || !pa || !pb) continue;
      const d = edgePath(pa, pb);
      for (const path of g.children) path.setAttribute('d', d);
    }
  }

  function down(e: ReactPointerEvent<HTMLDivElement>): void {
    if (e.button !== 0 || drag.current || !(e.target instanceof Element)) return;
    // The remove button on a block: no drag; its click removes the block.
    if (e.target.closest('.bnode__x')) return;
    const base = { pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, moved: false };
    const id = e.target.closest('.bnode')?.getAttribute('data-id') ?? null;
    const port = e.target.closest('.bport')?.getAttribute('data-port');
    if (id && link?.waiting) {
      // Waiting for the other block: this click joins it. The same block again cancels.
      e.preventDefault();
      endLink();
      if (id === link.from) actions.announce('Cancelled.');
      else actions.connect(link.from, id);
      return;
    }
    if (link) { endLink(); actions.announce('Cancelled.'); }
    if (id && port) {
      e.preventDefault();
      if (port === 'out') {
        drag.current = { ...base, kind: 'link', from: id };
        setLink({ from: id, waiting: false });
      } else drag.current = { ...base, kind: 'none' };
    } else if (id) {
      e.preventDefault();
      const n = graph.nodes.find((o) => o.id === id);
      if (!n) return;
      drag.current = { ...base, kind: 'move', id, orig: { x: n.x, y: n.y }, at: { x: n.x, y: n.y } };
      actions.select({ node: id });
      cardOf(id)?.focus({ preventScroll: true });
    } else {
      const v = store.getState().view;
      drag.current = { ...base, kind: 'pan', orig: { x: v.x, y: v.y } };
    }
    canvas.current!.setPointerCapture(e.pointerId);
  }

  function move(e: ReactPointerEvent<HTMLDivElement>): void {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const dx = e.clientX - d.start.x, dy = e.clientY - d.start.y, begins = !d.moved && Math.abs(dx) + Math.abs(dy) > 3;
    if (begins) d.moved = true;
    if (!d.moved) return;
    const { zoom } = store.getState().view;
    if (d.kind === 'move') {
      if (begins) setDragId(d.id);
      // No limit here: a block may go left of or above the first one.
      const at = { x: snap(d.orig.x + dx / zoom), y: snap(d.orig.y + dy / zoom) };
      if (at.x === d.at.x && at.y === d.at.y) return;
      d.at = at;
      drawAt(d.id, at);
    } else if (d.kind === 'pan') {
      if (begins) setPanning(true);
      actions.setView({ x: d.orig.x + dx, y: d.orig.y + dy, zoom });
    } else if (d.kind === 'link') {
      const a = graph.nodes.find((n) => n.id === d.from), p = worldPoint(e.clientX, e.clientY);
      if (a) temp.current?.setAttribute('d', edgePath(a, { x: p.x - NODE_W / 2, y: p.y }));
      const id = idAt(e.clientX, e.clientY);
      setOver(id && drops.get(id) === 'can' ? id : null);
    }
  }

  function up(e: ReactPointerEvent<HTMLDivElement>): void {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    setDragId(null);
    setPanning(false);
    if (d.kind === 'move' && d.moved) {
      // Back to the place React knows, then the real change.
      drawAt(d.id, d.orig);
      actions.moveNode(d.id, d.at.x, d.at.y);
    } else if (d.kind === 'move') {
      // The settings card may have opened over the block: move the view so it can be seen.
      actions.goTo(d.id);
    } else if (d.kind === 'pan' && !d.moved) {
      actions.select(null);
    } else if (d.kind === 'link') {
      const id = d.moved ? idAt(e.clientX, e.clientY) : null;
      endLink();
      if (id && id !== d.from) actions.connect(d.from, id);
      else if (!d.moved) {
        // A click on a bottom dot: the next block you click runs after this one.
        setLink({ from: d.from, waiting: true });
        const n = graph.nodes.find((o) => o.id === d.from);
        actions.announce('Now click the block that should run after ' + (n && known(n.type) ? BLOCKS[n.type].title : 'it') + '. Esc cancels.');
      }
    }
  }

  function cancel(e: ReactPointerEvent<HTMLDivElement>): void {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    setDragId(null);
    setPanning(false);
    if (d.kind === 'move') drawAt(d.id, d.orig);
    endLink();
  }

  function keyDown(e: React.KeyboardEvent): void {
    if (!(e.target instanceof Element) || !e.target.matches('.bnode')) return;
    const n = graph.nodes.find((o) => o.id === (e.target as Element).getAttribute('data-id'));
    if (!n || drag.current) return;
    const step = e.shiftKey ? 48 : 16;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) { e.preventDefault(); actions.moveNode(n.id, n.x + by[0]!, n.y + by[1]!); actions.reveal(n.id); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); actions.removeNode(n.id); }
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (link) return;
      actions.select({ node: n.id });
      actions.reveal(n.id);
      focusSettings();
    } else if (e.key === 'Escape' && sel && !link) { e.preventDefault(); actions.select(null); }
  }

  const bad = useMemo(() => {
    const m = new Map<string | null, 'error' | 'warn'>();
    for (const p of result.problems) if (p.level === 'error' || (p.level === 'warn' && !m.has(p.node))) m.set(p.node, p.level);
    return m;
  }, [result]);
  const picked = sel && 'node' in sel ? sel.node : null;
  // A publish block adds the button to run by hand, also when Start does not ask for it.
  const sums = useBuilder((s) => s.result.sums);
  const byHand = useMemo(() => !!manualBy(graph), [graph]);
  return (
    <>
      <div className={'bld__canvas' + (panning ? ' is-panning' : '')} data-canvas="" tabIndex={-1} ref={canvas}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onKeyDown={keyDown}
        // The browser scrolls to a block off screen when Tab reaches it. Move the view instead.
        onScroll={(e) => { e.currentTarget.scrollTop = 0; e.currentTarget.scrollLeft = 0; }}
        onFocus={(e) => { const id = e.target.matches('.bnode:focus-visible') && e.target.getAttribute('data-id'); if (id && !drag.current) actions.reveal(id); }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
        onDrop={(e) => {
          const type = e.dataTransfer.getData(DRAG_TYPE);
          if (!known(type)) return;
          e.preventDefault();
          const p = worldPoint(e.clientX, e.clientY);
          actions.addNode(type, { at: { x: p.x - NODE_W / 2, y: p.y - 20 } });
        }}>
        <div className="bld__world" data-world="" ref={world}>
          <Edges temp={temp} onMenu={openMenu} />
          <div className="bld__nodes" data-nodes="">
            {graph.nodes.map((n) => (
              <NodeCard key={n.id} node={n} job={result.jobOf[n.id]} types={result.types[n.id]} bad={bad.get(n.id)}
                selected={picked === n.id} dragging={dragId === n.id} linking={from === n.id} drop={drops.get(n.id) ?? null}
                over={over === n.id} play={play?.status[n.id]} fonts={fonts} sum={sums?.[n.id]} byHand={byHand && n.type === 'start'} />
            ))}
          </div>
        </div>
      </div>
      {menu ? <LineMenu at={menu} onClose={closeMenu} /> : null}
    </>
  );
}

export function ZoomBar() {
  const store = useStore(), actions = useActions(), zoom = useBuilder((s) => s.view.zoom);
  // Zoom around the middle of the canvas.
  const by = (f: number) => {
    const el = document.querySelector<HTMLElement>('[data-canvas]'), v = store.getState().view, z = clampZoom(v.zoom * f);
    const cx = (el?.clientWidth ?? 0) / 2, cy = (el?.clientHeight ?? 0) / 2;
    actions.setView({ zoom: z, x: cx - ((cx - v.x) * z) / v.zoom, y: cy - ((cy - v.y) * z) / v.zoom });
  };
  return (
    <div className="bld__zoom" role="group" aria-label="Zoom">
      <button className="bbtn bbtn--quiet" type="button" data-zoom="out" aria-label="Zoom out" onClick={() => by(1 / 1.2)}>&minus;</button>
      <span className="bld__pct">{Math.round(zoom * 100)}%</span>
      <button className="bbtn bbtn--quiet" type="button" data-zoom="in" aria-label="Zoom in" onClick={() => by(1.2)}>+</button>
      <button className="bbtn bbtn--quiet" type="button" data-fit="" onClick={() => actions.fit()}>Show all</button>
    </div>
  );
}
