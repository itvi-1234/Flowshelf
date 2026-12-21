// The player of the preview run: the frames, the place in them, and the clock. The store holds
// the frame that is shown, so the blocks, the lines and the file follow it.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { builder } from '../core/builder.ts';
import { NODE_H, NODE_W } from '../ui/store.ts';
import type { AppStore } from '../ui/store.ts';
import { useActions, useBuilder, useStore } from '../ui/useBuilder.ts';
import { eventIds, eventOf, readWorkflow } from './events.ts';
import type { EventId, PlayEvent } from './events.ts';
import { failBlocked, lineText, mainBranch, playBlocked, playFrames, PREVIEW_NOTE } from './plan.ts';
import type { PlayFrame } from './plan.ts';

// Time for one line, for each line more, and the limits. A long run gets shorter frames.
const FRAME_MS = 1600, LINE_MS = 700, MIN_MS = 900, MAX_MS = 3200, LONG_RUN = 25;

export interface Player {
  events: PlayEvent[];
  event: EventId;
  setEvent(id: EventId): void;
  blocked: string;
  noTests: string;
  fail: boolean;
  toggleFail(): void;
  // The run that is shown; no frames when there is none. at: the frame on screen.
  frames: PlayFrame[];
  at: number;
  playing: boolean;
  // No clock: the person asked for less motion, so they step.
  still: boolean;
  start(): void;
  stop(): void;
  pause(): void;
  resume(): void;
  step(by: 1 | -1): void;
  // Brings the running block into view, unless the person moved the canvas.
  show(): void;
}

const PlayerContext = createContext<Player | null>(null);
export function usePlayer(): Player {
  const p = useContext(PlayerContext);
  if (!p) throw new Error('usePlayer: no PlayerProvider above this component');
  return p;
}

function waitFor(frame: PlayFrame, frames: number): number {
  const ms = Math.min(MAX_MS, FRAME_MS + LINE_MS * Math.max(0, frame.lines.length - 1));
  return frames > LONG_RUN ? Math.max(MIN_MS, ms * (LONG_RUN / frames)) : ms;
}

// Moves the canvas as little as possible so that the running block is on screen.
function follow(store: AppStore, id: string): void {
  const c = document.querySelector<HTMLElement>('[data-canvas]'), { graph, view } = store.getState(), n = graph.nodes.find((x) => x.id === id);
  if (!c?.clientWidth || !n) return;
  const near = (at: number, size: number, room: number): number => {
    const pad = Math.min(28, Math.max(0, (room - size) / 2));
    return at < pad ? pad - at : at + size > room - pad ? room - pad - at - size : 0;
  };
  const dx = near(n.x * view.zoom + view.x, NODE_W * view.zoom, c.clientWidth), dy = near(n.y * view.zoom + view.y, NODE_H * view.zoom, c.clientHeight);
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) store.actions.setView({ x: view.x + dx, y: view.y + dy, zoom: view.zoom });
}

interface Run { frames: PlayFrame[]; playing: boolean; still: boolean }
const NONE: Run = { frames: [], playing: false, still: false };
let runs = 0;

export function PlayerProvider({ children }: { children: ReactNode }) {
  const store = useStore(), actions = useActions();
  const graph = useBuilder((s) => s.graph), result = useBuilder((s) => s.result), play = useBuilder((s) => s.play);
  const [picked, setPicked] = useState<EventId>('push');
  const [failTests, setFailTests] = useState(false);
  const [run, setRun] = useState<Run>(NONE);
  // The person moved the canvas during this run: leave it where it is.
  const free = useRef(false);

  // The place in the run comes from the store. When something else ended the run, such as a change
  // of the graph, no frame of it is there.
  const at = play ? run.frames.findIndex((f) => f === play) : -1, here = run.frames[at], live = !!here;
  const now = live ? run : NONE;

  const events = useMemo(() => {
    const w = readWorkflow(result), main = mainBranch(graph, builder);
    return eventIds(w).map((id) => eventOf(id, w, main));
  }, [graph, result]);
  // The dry run choice goes away with its box.
  const event = events.some((e) => e.id === picked) ? picked : 'hand';
  const blocked = playBlocked(result), noTests = failBlocked(graph, result), fail = failTests && !noTests;

  function stop(): void { setRun(NONE); actions.setPlay(null); }
  // aloud: read the new lines out. When it plays by itself only the start and the end are read.
  function go(by: 1 | -1, aloud: boolean): void {
    const frame = live ? now.frames[at + by] : undefined;
    if (!frame) return;
    if (aloud) actions.select(null);
    if (aloud || frame.done) setRun({ ...now, playing: false });
    actions.setPlay(frame);
    if (aloud) actions.announce(frame.lines.map(lineText).join(' '));
    else if (frame.done) actions.announce(frame.text + ' ' + PREVIEW_NOTE);
  }
  // The clock always moves the run that is on screen.
  const tick = useRef(go);
  useEffect(() => { tick.current = go; });
  const playing = now.playing;
  useEffect(() => {
    if (!playing || !here) return;
    const t = window.setTimeout(() => tick.current(1, false), waitFor(here, run.frames.length));
    return () => window.clearTimeout(t);
  }, [playing, here, run.frames.length]);

  // Keep the running block on screen, after the log took its place. At the end: the last one that ran.
  const first = live ? here.running[0] ?? run.frames[at - 1]?.running[0] : undefined;
  useEffect(() => {
    if (first === undefined || free.current) return;
    const f = requestAnimationFrame(() => requestAnimationFrame(() => { if (!free.current) follow(store, first); }));
    return () => cancelAnimationFrame(f);
  }, [first, here, store]);
  useEffect(() => {
    if (!live) return;
    const mine = (e: Event): void => { if (e.target instanceof Element && e.target.closest('[data-canvas], .bld__zoom')) free.current = true; };
    document.addEventListener('pointerdown', mine, true);
    document.addEventListener('wheel', mine, { capture: true, passive: true });
    return () => { document.removeEventListener('pointerdown', mine, true); document.removeEventListener('wheel', mine, true); };
  }, [live]);

  const player: Player = {
    events, event, blocked, noTests, fail,
    frames: now.frames, at: Math.max(0, at), playing, still: now.still,
    // The marks on the blocks belong to the other choice now.
    setEvent(id) { setPicked(id); if (play) stop(); },
    toggleFail() { setFailTests(!failTests); if (play) stop(); },
    start() {
      const id = ++runs, frames = playFrames(graph, result, { b: builder, event, failTests: fail }).map((f) => ({ ...f, run: id }));
      const one = frames[0];
      if (!one) return;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      free.current = false;
      // An open settings card would cover blocks, and the file shows the running lines.
      actions.select(null);
      setRun({ frames, playing: !still && !one.done, still });
      actions.setPlay(one);
      actions.announce((one.done ? '' : 'Preview started. ') + PREVIEW_NOTE + ' ' + (still || one.done ? one.lines.map(lineText).join(' ') : ''));
    },
    stop,
    pause() { if (live) setRun({ ...run, playing: false }); },
    resume() { if (live && !here.done) { actions.select(null); setRun({ ...run, playing: true }); } },
    step(by) { go(by, true); },
    show() { if (first !== undefined && !free.current) follow(store, first); },
  };
  return <PlayerContext value={player}>{children}</PlayerContext>;
}
