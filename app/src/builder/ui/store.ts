// The state of the builder page and every change of it. No DOM in here: the canvas tells its
// size with setSize(), and hears what to focus or read out with listen().
import type { Builder, CompileResult, Edge, Graph, GraphNode } from '../core/compile.ts';
import { withoutPins } from '../core/more-blocks.ts';
import type { BuilderActions, BuilderState, BuilderStore, Selection, View } from './contract.ts';

// The keys in the browser's storage keep the first name of the site, so saved blocks are not lost.
export const STORE_KEY = 'flowshelf-builder-v1';
// A saved graph that could not be read in full is copied here before anything replaces it.
export const BACKUP_KEY = STORE_KEY + '-backup';
export const NODE_W = 208, NODE_H = 92, GRID = 8;
export const MIN_ZOOM = 0.4, MAX_ZOOM = 1.25;
// The dots stick out PORT_OUT px above and below a block. Between two blocks, one under the
// other, leave room for both dots and a bit of line.
const PORT_OUT = 7, MIN_GAP = 2 * PORT_OUT + GRID;
// Saved with the graph. Graphs from before it may use an older block size.
const LAYOUT = 2;
const FIRST_TEMPLATE = 'testNpm';
// How many changes undo keeps. Changes of one setting that come this fast after each other, such as
// typing, are one step.
const MAX_STEPS = 100, SAME_STEP = 1000;

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

// say: read a text out. focus: put the keyboard focus on a block (null: on the canvas).
// show is true when the block must also be seen, for example after a click on a problem.
export type StoreEvent = { kind: 'say'; text: string } | { kind: 'focus'; id: string | null; show: boolean };

// The size of the canvas on screen. cover and low: how much of its right side and of its bottom the
// open settings card covers.
export interface CanvasSize { w: number; h: number; cover: number; low?: number }

export interface AppStore extends BuilderStore {
  setSize(size: CanvasSize): void;
  listen(fn: (e: StoreEvent) => void): () => void;
  // Why a block of this type cannot be added (after block `after`, if given). '' when it can.
  addWhy(type: string, after?: string | null): string;
}

export function snap(v: number): number { return Math.round(v / GRID) * GRID; }
export function clampZoom(z: number): number { return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)); }
export function sameSel(a: Selection, b: Selection): boolean {
  if (!a || !b) return a === b;
  if ('node' in a) return 'node' in b && a.node === b.node;
  return 'edge' in b && a.edge.from === b.edge.from && a.edge.to === b.edge.to;
}
// 'A', 'A and B', 'A, B and C'.
function andList(xs: string[]): string {
  return xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1] : xs[0] || '';
}
function isObj(x: unknown): x is Record<string, unknown> { return !!x && typeof x === 'object' && !Array.isArray(x); }
function overlaps(a: GraphNode, b: GraphNode): boolean { return Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H; }
// Two blocks are too close: they cover each other, or the dots between them touch.
function tooClose(a: GraphNode, b: GraphNode): boolean {
  return Math.abs(a.x - b.x) < NODE_W + 2 * GRID && Math.abs(a.y - b.y) < NODE_H + MIN_GAP;
}
function looksCramped(g: Graph): boolean {
  return g.nodes.some((m, i) => g.nodes.some((o, k) => k > i && Math.abs(o.x - m.x) < NODE_W && Math.abs(o.y - m.y) < NODE_H + MIN_GAP));
}
// Blocks may be moved here, so the blocks of the graph in the state are never changed in place.
function copy(g: Graph): Graph { return { nodes: g.nodes.map((n) => ({ ...n })), edges: g.edges.slice() }; }

export function createStore(B: Builder, storage: StorageLike | null): AppStore {
  const subs = new Set<() => void>(), ears = new Set<(e: StoreEvent) => void>();
  let size: CanvasSize = { w: 0, h: 0, cover: 0 };
  // The view the page made itself to show every block. While it is still in use, a new canvas size
  // makes it again; a view the user made stays.
  let auto: View | null = null;
  let toastId = 0;
  // The highest block number used so far. An id is never used twice while the page is open, so
  // nothing kept for a removed block can show up on a new one.
  let lastId = 0;
  // Undo and redo. A graph in the state is never changed in place, so the old ones are kept as they
  // are. dx, dy: how far the change moved every block (see keepInside). all: it replaced all blocks.
  interface Step { graph: Graph; dx: number; dy: number; all: boolean }
  const past: Step[] = [], future: Step[] = [];
  let last = { key: '', at: 0 }, shift = { x: 0, y: 0 };

  // ---------- saving ----------
  function save(graph: Graph): boolean {
    if (!storage) return false;
    try {
      storage.setItem(STORE_KEY, JSON.stringify({ layout: LAYOUT, nodes: graph.nodes, edges: graph.edges }));
      return true;
    } catch { return false; }
  }

  function noteIds(nodes: GraphNode[]): void {
    for (const n of nodes) { const m = /^n(\d{1,9})$/.exec(n.id); if (m) lastId = Math.max(lastId, +m[1]!); }
  }
  function newId(): string { return 'n' + ++lastId; }
  function template(key: string): Graph {
    const g = B.fromTemplate(key), ids = new Map(g.nodes.map((n) => [n.id, newId()]));
    return {
      nodes: g.nodes.map((n) => ({ ...n, id: ids.get(n.id)! })),
      edges: g.edges.map((e) => ({ from: ids.get(e.from)!, to: ids.get(e.to)! })),
    };
  }

  // The saved graph. lost: something in it could not be used.
  function read(raw: string): { graph: Graph | null; lost: boolean } {
    let data: unknown;
    try { data = JSON.parse(raw); } catch { return { graph: null, lost: true }; }
    if (!isObj(data) || !Array.isArray(data.nodes)) return { graph: null, lost: true };
    const nodes: GraphNode[] = [], edges: Edge[] = [], seen = new Set<string>();
    let lost = false;
    const place = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, n) : 0; };
    for (const n of data.nodes as unknown[]) {
      if (!isObj(n) || typeof n.id !== 'string' || !B.known(n.type) || seen.has(n.id)) { lost = true; continue; }
      seen.add(n.id);
      nodes.push({ id: n.id, type: n.type, x: place(n.x), y: place(n.y), props: isObj(n.props) ? n.props : {} });
    }
    for (const e of (Array.isArray(data.edges) ? data.edges : []) as unknown[]) {
      if (!isObj(e) || typeof e.from !== 'string' || typeof e.to !== 'string') continue;
      const { from, to } = e;
      if (!seen.has(from) || !seen.has(to) || edges.some((o) => o.from === from && o.to === to)) continue;
      edges.push({ from, to });
    }
    if (!nodes.length) return { graph: null, lost };
    let graph: Graph = B.migrate({ nodes, edges });
    if (data.layout !== LAYOUT) {
      // From an older builder with smaller blocks: line them up once when they are too close now.
      if (looksCramped(graph)) graph = B.layout(graph);
    } else {
      // Move only the blocks that cover an earlier one.
      const placed: GraphNode[] = [];
      for (const n of graph.nodes) { if (placed.some((o) => overlaps(o, n))) makeRoom(graph, n); placed.push(n); }
    }
    return { graph, lost };
  }

  function first(): BuilderState {
    let raw: string | null = null, graph: Graph | null = null, result: CompileResult | null = null, lost = false;
    try { raw = storage ? storage.getItem(STORE_KEY) : null; } catch { raw = null; }
    if (raw) {
      try {
        ({ graph, lost } = read(raw));
        if (graph) result = B.compile(graph);
      } catch { graph = null; lost = true; }
    }
    let text = '', kept = true;
    if (lost) {
      try { storage!.setItem(BACKUP_KEY, raw!); } catch { kept = false; }
      text = (graph ? 'Some saved blocks could not be read, so they are not shown.' : 'Your saved blocks could not be read, so this is a new flow.') +
        (kept ? ' A copy of the old save stays in this browser.' : '');
    }
    if (graph) noteIds(graph.nodes);
    else graph = template(FIRST_TEMPLATE);
    result ??= B.compile(graph);
    return {
      graph, result, sel: null, view: { x: 0, y: 0, zoom: 1 }, file: result.files[0]?.path ?? '',
      // Without a copy of the old save, wait for the user's first change before replacing it.
      saved: kept ? save(graph) : false,
      toast: text ? { id: ++toastId, text } : null, ask: null, play: null, canUndo: false, canRedo: false,
    };
  }

  // ---------- state ----------
  let state = first();
  function set(patch: Partial<BuilderState>): void {
    state = { ...state, ...patch };
    for (const fn of [...subs]) fn();
  }
  function tell(e: StoreEvent): void { for (const fn of [...ears]) fn(e); }
  function say(text: string): void { if (text) tell({ kind: 'say', text }); }
  function node(id: string, g: Graph = state.graph): GraphNode | undefined { return g.nodes.find((n) => n.id === id); }
  function title(n: GraphNode | undefined): string { return n && B.known(n.type) ? B.BLOCKS[n.type].title : 'Block'; }
  function toast(text: string): void { set({ toast: { id: ++toastId, text } }); say(text); }

  // Keeps the graph of now, before a new one takes its place. key: changes with the same key that
  // come fast after each other are one step.
  function remember(key = '', all = false): void {
    const now = Date.now(), before = past[past.length - 1];
    if (key && before && key === last.key && now - last.at < SAME_STEP) { before.dx += shift.x; before.dy += shift.y; }
    else past.push({ graph: state.graph, dx: shift.x, dy: shift.y, all });
    if (past.length > MAX_STEPS) past.shift();
    future.length = 0;
    shift = { x: 0, y: 0 };
    last = { key, at: now };
  }
  // by: -1 undo, 1 redo.
  function travel(by: -1 | 1): void {
    const step = (by < 0 ? past : future).pop();
    if (!step) { say(by < 0 ? 'Nothing to undo.' : 'Nothing to redo.'); return; }
    const was = state.graph, { graph } = step, dx = step.dx * by, dy = step.dy * by, v = state.view, sel = state.sel;
    (by < 0 ? future : past).push({ ...step, graph: was });
    last = { key: '', at: 0 };
    const keep = !!sel && ('node' in sel ? !!node(sel.node, graph) : graph.edges.some((e) => e.from === sel.edge.from && e.to === sel.edge.to));
    let view: View;
    if (step.all) view = auto = whole(graph, keep && cardOpen());
    else {
      view = { x: v.x - dx * v.zoom, y: v.y - dy * v.zoom, zoom: v.zoom };
      // Bring the first block that changed into view.
      const n = graph.nodes.find((o) => { const old = node(o.id, was); return !old || old.x + dx !== o.x || old.y + dy !== o.y || old.props !== o.props; });
      if (n) view = reveal(n, view);
    }
    apply(graph, { view, sel: keep ? sel : null, ...(step.all ? { file: '' } : {}), ask: null });
    say(by < 0 ? 'Undone.' : 'Done again.');
    // The settings or the block that had the focus may be gone.
    if (sel && !keep) tell({ kind: 'focus', id: null, show: false });
  }

  // A change of what the workflow does: compile again and save.
  function commit(graph: Graph, patch: Partial<BuilderState> = {}, key = '', all = false): void {
    remember(key, all);
    apply(graph, patch);
  }
  function apply(graph: Graph, patch: Partial<BuilderState>): void {
    const result = B.compile(graph), files = result.files;
    // The open file stays open, also when it got a new name.
    let file = patch.file ?? state.file;
    if (!files.some((f) => f.path === file)) {
      const was = state.result.files.findIndex((f) => f.path === file);
      file = (files[was] ?? files[0])?.path ?? '';
    }
    set({ graph, result, saved: save(graph), play: null, canUndo: past.length > 0, canRedo: future.length > 0, ...patch, file });
  }
  // A change of places only: the files stay as they are.
  function moved(graph: Graph, patch: Partial<BuilderState> = {}, key = ''): void {
    remember(key);
    set({ graph, saved: save(graph), play: null, canUndo: true, canRedo: false, ...patch });
  }

  // ---------- places ----------
  // Move block n to the nearest free spot in its row, on either side.
  function makeRoom(g: Graph, n: GraphNode): void { const s = B.freeSpot(g, n.x, n.y, n.id); n.x = s.x; n.y = s.y; }
  // Saved places stay at 0 or more: when a block went below 0, every block shifts by the same
  // amount and the view goes the other way, so nothing moves on screen.
  function keepInside(g: Graph, view: View): { graph: Graph; view: View } {
    let minX = 0, minY = 0;
    for (const n of g.nodes) { minX = Math.min(minX, n.x); minY = Math.min(minY, n.y); }
    if (!minX && !minY) return { graph: g, view };
    shift = { x: -minX, y: -minY };
    return {
      graph: { nodes: g.nodes.map((n) => ({ ...n, x: n.x - minX, y: n.y - minY })), edges: g.edges },
      view: { x: view.x + minX * view.zoom, y: view.y + minY * view.zoom, zoom: view.zoom },
    };
  }
  // The part of the canvas the settings card leaves free, when it leaves enough.
  function freeWidth(card: boolean): number { return card && size.w - size.cover > NODE_W + 80 ? size.w - size.cover : size.w; }
  // The view that has block n on screen, moved as little as possible.
  function reveal(n: GraphNode, view: View): View {
    if (!size.w) return view;
    const low = size.low ?? 0, pad = 24, w = freeWidth(true), h = size.h - low > NODE_H + 48 ? size.h - low : size.h, z = view.zoom;
    const x0 = n.x * z + view.x, y0 = n.y * z + view.y, x1 = x0 + NODE_W * z, y1 = y0 + NODE_H * z;
    let { x, y } = view;
    if (x0 < pad) x += pad - x0; else if (x1 > w - pad) x -= Math.min(x1 - (w - pad), x0 - pad);
    if (y0 < pad) y += pad - y0; else if (y1 > h - pad) y -= Math.min(y1 - (h - pad), y0 - pad);
    return x === view.x && y === view.y ? view : { x, y, zoom: z };
  }
  function cardOpen(): boolean { return !!state.sel && 'node' in state.sel; }
  // The view with every block in it: zoomed out as needed (never in past 100%), in the middle.
  function whole(g: Graph, card = false): View {
    const w = freeWidth(card), h = size.h;
    if (!g.nodes.length || !w || !h) return { x: 0, y: 0, zoom: 1 };
    const xs = g.nodes.map((n) => n.x), ys = g.nodes.map((n) => n.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs) + NODE_W, y1 = Math.max(...ys) + NODE_H;
    const zoom = Math.max(MIN_ZOOM, Math.min(1, (w - 48) / (x1 - x0), (h - 48) / (y1 - y0)));
    return { zoom, x: Math.max(24, (w - (x1 - x0) * zoom) / 2) - x0 * zoom, y: Math.max(24, (h - (y1 - y0) * zoom) / 2) - y0 * zoom };
  }
  // A free spot for a block that goes after nothing: the first row in view with room in view,
  // else the nearest spot in the top row.
  function openSpot(g: Graph): { x: number; y: number } {
    const { x, y, zoom } = state.view;
    const left = snap(Math.max(0, -x / zoom + 40)), right = Math.max(left, (freeWidth(true) - x) / zoom - NODE_W);
    const top = snap(Math.max(0, -y / zoom + 40));
    for (let row = 0; row < 40; row++) {
      const cy = top + row * B.STEP_Y;
      const tries = [left, ...g.nodes.map((o) => o.x + B.STEP_X)].filter((cx) => cx >= left && cx <= right).sort((a, b) => a - b);
      for (const cx of tries) { const s = B.freeSpot(g, cx, cy); if (s.x === cx) return s; }
    }
    return B.freeSpot(g, left, top);
  }

  // ---------- adding ----------
  function addWhy(type: string, after?: string | null): string {
    if (!B.known(type)) return 'There is no such block.';
    const kind = B.BLOCKS[type].kind;
    if (kind === 'start' && state.graph.nodes.some((n) => n.type === type)) return 'There is already a Start block.';
    const once = B.publishOnce(state.graph, type);
    if (once) return once;
    if (!after || kind === 'start' || !node(after)) return '';
    return B.canAdd(state.graph, type, after, B.newProps(state.graph, type, after)) || '';
  }

  function addNode(type: string, opts: { at?: { x: number; y: number }; after?: string | null } = {}): string {
    // With only Start on the canvas, a new block is joined to it. When something must come before the
    // block, its message then says what to add.
    const lone = !opts.after && !opts.at && state.graph.nodes.length === 1 ? state.graph.nodes[0]! : undefined;
    const from = opts.after ? node(opts.after) : lone?.type === 'start' ? lone : undefined;
    const into = !!from && B.known(type) && B.BLOCKS[type].kind !== 'start' && B.BLOCKS[type].kind !== 'file';
    const why = addWhy(type, opts.after ? from?.id : null);
    if (why) {
      const full = (into ? 'Cannot add it after ' + title(from) + '. ' : '') + why;
      toast(full);
      return full;
    }
    const n: GraphNode = { id: newId(), type, x: 0, y: 0, props: B.newProps(state.graph, type, from?.id) };
    let graph = copy(state.graph), view = state.view;
    if (into) {
      const old = new Set(graph.nodes.map((o) => o.id));
      n.x = from.x; n.y = from.y + B.STEP_Y;
      graph = B.insertAfter(graph, n, from.id);
      // When the new block took over the lines of the selected block, the blocks below move down a row.
      const below = new Set<string>(), stack = graph.edges.filter((e) => e.from === n.id).map((e) => e.to);
      while (stack.length) {
        const id = stack.pop()!;
        if (below.has(id) || id === from.id || id === n.id) continue;
        below.add(id);
        for (const e of graph.edges) if (e.from === id) stack.push(e.to);
      }
      const placed = [n];
      for (const o of graph.nodes) if (below.has(o.id)) { o.y += B.STEP_Y; placed.push(o); }
      if (below.size) { n.x = from.x; n.y = from.y + B.STEP_Y; }
      // A new branch goes to the nearest free spot beside any block already there.
      else makeRoom(graph, n);
      // Blocks in the way of the moved ones step aside.
      for (const o of graph.nodes) {
        if (old.has(o.id) && !below.has(o.id) && placed.some((m) => tooClose(m, o))) makeRoom(graph, o);
      }
    } else {
      const spot = opts.at ? { x: snap(opts.at.x), y: snap(opts.at.y) } : openSpot(graph);
      n.x = spot.x; n.y = spot.y;
      graph.nodes.push(n);
      ({ graph, view } = keepInside(graph, view));
    }
    commit(graph, { sel: { node: n.id }, view: reveal(node(n.id, graph)!, view) });
    say('Added ' + title(n) + (into ? ' after ' + title(from) : '') + '.');
    tell({ kind: 'focus', id: n.id, show: true });
    return '';
  }

  // ---------- removing and joining ----------
  function removeNode(id: string): void {
    const n = node(id);
    if (!n) return;
    const was = state.graph, jobOf = state.result.jobOf, big = B.known(n.type) && B.BLOCKS[n.type].kind === 'jobs';
    // A line from the block to itself does not count.
    const ins = was.edges.filter((e) => e.to === id && e.from !== id), outs = was.edges.filter((e) => e.from === id && e.to !== id);
    const graph: Graph = { nodes: was.nodes.filter((o) => o.id !== id), edges: was.edges.filter((e) => e.from !== id && e.to !== id) };
    // A block in the middle (one line in or one line out): the blocks above it now lead to the
    // blocks below it, so the chain and its jobs stay as they were. Where the two were in
    // different jobs (or the block was a big block), a line is made only when it adds no error.
    const made: string[] = [];
    let left = 0;
    if (ins.length && outs.length && (ins.length === 1 || outs.length === 1)) {
      for (const i of ins) {
        for (const o of outs) {
          if (graph.edges.some((e) => e.from === i.from && e.to === o.to) || B.wouldLoop(graph, i.from, o.to)) continue;
          const a = jobOf[i.from], b = jobOf[o.to];
          if ((big || !a || !b || a.n !== b.n) && B.canConnect(graph, i.from, o.to)) { left++; continue; }
          graph.edges.push({ from: i.from, to: o.to });
          made.push(i.from);
        }
      }
    }
    commit(graph, { sel: null });
    const name = (x: string): string => title(node(x)), froms = [...new Set(made)].map(name);
    let joined = !made.length ? '' : outs.length === 1 ? name(outs[0]!.to) + ' now runs after ' + andList(froms) + '.'
      : (left ? 'Some blocks below it' : 'The blocks below it') + ' now run after ' + andList(froms) + '.';
    const lost = [...new Set(outs.map((o) => o.to).filter((x) => jobOf[x] && !state.result.jobOf[x]))];
    if (lost.length) joined += (joined ? ' ' : '') + (lost.length === 1 ? name(lost[0]!) + ' is not joined now.' : 'Some blocks below it are not joined now.');
    say('Removed ' + title(n) + '.' + (joined && ' ' + joined));
    tell({ kind: 'focus', id: null, show: false });
  }

  function connect(from: string, to: string): string {
    const why = B.canConnect(state.graph, from, to);
    if (why) { toast(why); return why; }
    commit({ nodes: state.graph.nodes, edges: state.graph.edges.concat([{ from, to }]) });
    say(title(node(to)) + ' now runs after ' + title(node(from)) + '.');
    return '';
  }

  function disconnect(from: string, to: string): void {
    const edges = state.graph.edges.filter((e) => !(e.from === from && e.to === to));
    if (edges.length === state.graph.edges.length) return;
    commit({ nodes: state.graph.nodes, edges }, sameSel(state.sel, { edge: { from, to } }) ? { sel: null } : {});
    say('Line removed.');
  }

  function replaceAll(graph: Graph, sel: Selection): void {
    auto = whole(graph, !!sel);
    commit(graph, { sel, view: auto, file: '', ask: null }, '', true);
  }

  const actions: BuilderActions = {
    addNode, removeNode, connect, disconnect, toast,
    moveNode(id, x, y) {
      const n = node(id);
      if (!n || (n.x === x && n.y === y)) return;
      moved(...inside({ nodes: state.graph.nodes.map((o) => (o === n ? { ...n, x, y } : o)), edges: state.graph.edges }), 'move ' + id);
    },
    setProps(id, patch) {
      if (!node(id)) return;
      commit({
        nodes: state.graph.nodes.map((o) => (o.id === id ? { ...o, props: { ...(isObj(o.props) ? o.props : {}), ...patch } } : o)),
        edges: state.graph.edges,
        // A tick is a step of its own.
      }, {}, Object.values(patch).some((v) => typeof v === 'boolean') ? '' : 'set ' + id + ' ' + Object.keys(patch).join(' '));
    },
    setPins(pins) {
      const nodes = state.graph.nodes.map((n) => (Object.hasOwn(pins, n.id) ? { ...n, props: { ...(isObj(n.props) ? n.props : {}), pins: pins[n.id] } } : n));
      apply({ nodes, edges: state.graph.edges }, {});
    },
    undo() { travel(-1); },
    redo() { travel(1); },
    select(sel) { if (!sameSel(sel, state.sel)) set({ sel }); },
    setView(view) { set({ view: { x: view.x, y: view.y, zoom: clampZoom(view.zoom) } }); },
    fit() { auto = whole(state.graph, cardOpen()); set({ view: auto }); },
    goTo(id) {
      const n = node(id);
      if (!n) return;
      set({ sel: { node: id }, view: reveal(n, state.view) });
      tell({ kind: 'focus', id, show: true });
    },
    reveal(id) {
      const n = node(id), view = n && reveal(n, state.view);
      if (view && view !== state.view) set({ view });
    },
    setFile(path) { if (state.result.files.some((f) => f.path === path)) set({ file: path }); },
    loadTemplate(key) {
      const t = B.TEMPLATES[key];
      if (!t) return;
      replaceAll(template(key), null);
      say('Loaded ' + t.title + '.');
    },
    loadGraph(given, text) {
      // The same checks as for a saved graph: it can come from a link or a pasted file.
      const { graph: g, lost } = read(JSON.stringify({ ...given, layout: LAYOUT }));
      if (!g) { toast('These blocks could not be read.'); return; }
      const ids = new Map(g.nodes.map((n) => [n.id, newId()]));
      replaceAll({
        // A version from somebody else is not used: it is looked up again.
        nodes: g.nodes.map((n) => ({ ...n, id: ids.get(n.id)!, props: withoutPins(n.props) })),
        edges: g.edges.map((e) => ({ from: ids.get(e.from)!, to: ids.get(e.to)! })),
      }, null);
      toast(text + (lost ? ' Some blocks could not be read, so they are not shown.' : ''));
    },
    clear() {
      const n: GraphNode = { id: newId(), type: 'start', x: 40, y: 40, props: {} };
      replaceAll({ nodes: [n], edges: [] }, null);
      say('Started again.');
    },
    tidy() {
      const graph = B.layout(copy(state.graph));
      auto = whole(graph, cardOpen());
      moved(graph, { view: auto });
      say('Blocks lined up.');
    },
    hideToast() { if (state.toast) set({ toast: null }); },
    announce: say,
    ask(ask) { set({ ask }); if (ask) say(ask.text); },
    setPlay(play) { if (play !== state.play) set({ play }); },
  };
  function inside(g: Graph): [Graph, Partial<BuilderState>] {
    const { graph, view } = keepInside(g, state.view);
    return [graph, view === state.view ? {} : { view }];
  }

  return {
    getState: () => state,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    actions, addWhy,
    setSize(next) {
      const isFirst = !size.w && next.w > 0, resized = next.w !== size.w || next.h !== size.h;
      size = next;
      if (isFirst || (resized && state.view === auto)) { auto = whole(state.graph, cardOpen()); set({ view: auto }); }
    },
    listen(fn) { ears.add(fn); return () => { ears.delete(fn); }; },
  };
}
