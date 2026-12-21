// The shapes the parts of the builder page share. Types only: nothing here runs.
import type { CompileResult, Edge, Graph, Pin, Span } from '../core/types.ts';

export type Selection = { node: string } | { edge: Edge } | null;
export interface View { x: number; y: number; zoom: number }

// Where a block is while a preview run plays. part: a big block that ran only some of its jobs.
export type PlayStatus = 'wait' | 'run' | 'ok' | 'part' | 'fail' | 'skip';
export interface PlayState {
  status: Record<string, PlayStatus>;
  done: boolean;
  text: string;
  // Another number for each press of Play.
  run?: number;
  // The lines of the file that run now, the newest block first.
  marks?: Span[];
}

// A small question shown before something replaces the user's blocks.
export interface Ask { text: string; ok: string; onOk: () => void }

export interface BuilderState {
  graph: Graph;
  // compile(graph), made again after every change of the graph.
  result: CompileResult;
  sel: Selection;
  view: View;
  // The path of the open file in result.files.
  file: string;
  saved: boolean;
  // id changes with every toast, so the same text can be shown twice.
  toast: { id: number; text: string } | null;
  ask: Ask | null;
  // null when no preview run is shown. Any change of the graph sets it to null.
  play: PlayState | null;
  // Is there a change to undo, or one to bring back?
  canUndo: boolean;
  canRedo: boolean;
}

// Actions that can be refused return '' when done, else the reason (also shown as a toast).
export interface BuilderActions {
  // at: a point on the canvas. after: the block it goes after.
  addNode(type: string, opts?: { at?: { x: number; y: number }; after?: string | null }): string;
  removeNode(id: string): void;
  moveNode(id: string, x: number, y: number): void;
  connect(from: string, to: string): string;
  disconnect(from: string, to: string): void;
  // Changes some settings of a block. Keys that are not given stay as they are.
  setProps(id: string, patch: Record<string, unknown>): void;
  // Keeps the versions of actions that were looked up: block id -> all its versions. Not a step of undo.
  setPins(pins: Record<string, Record<string, Pin>>): void;
  select(sel: Selection): void;
  setView(view: View): void;
  // Shows the whole graph.
  fit(): void;
  // Selects a block and moves the canvas so it can be seen.
  goTo(id: string): void;
  // Moves the canvas so a block can be seen. It does not select it.
  reveal(id: string): void;
  setFile(path: string): void;
  loadTemplate(key: string): void;
  // Replaces all blocks with a graph made elsewhere (a repo, a pasted file, a share link).
  // The caller asks the user first. text: what the toast says.
  loadGraph(graph: Graph, text: string): void;
  clear(): void;
  tidy(): void;
  // One step back or forward over blocks, lines, places, settings and whole new graphs.
  undo(): void;
  redo(): void;
  toast(text: string): void;
  hideToast(): void;
  // Says a message to screen readers only.
  announce(text: string): void;
  ask(ask: Ask | null): void;
  setPlay(play: PlayState | null): void;
}

export interface BuilderStore {
  getState(): BuilderState;
  subscribe(fn: () => void): () => void;
  actions: BuilderActions;
}
