// Opens the blocks of a share link (builder.html#flow=...) when the user says yes. The question is
// SharedDialog.tsx: this file reads the link and tells the dialog what is in it.
import type { Graph } from '../core/types.ts';
import type { BuilderStore } from '../ui/contract.ts';
import { decodeFlow, flowInHash } from './share-link.ts';

export interface SharedLink { graph: Graph; open(): void; cancel(): void }
let waiting: SharedLink | null = null;
const subs = new Set<() => void>();
function setWaiting(next: SharedLink | null): void { waiting = next; for (const fn of [...subs]) fn(); }
// The link that waits for an answer, or null.
export function readShared(): SharedLink | null { return waiting; }
export function onShared(fn: () => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; }

// Call it in an effect once the builder is up. It also hears a link pasted into the same tab.
// Returns the way to stop.
export function openSharedFlow(store: BuilderStore): () => void {
  let on = true;
  const clean = (text: string): void => {
    // Keep a newer link that came in between.
    if (flowInHash(location.hash) === text) history.replaceState(history.state, '', location.pathname + location.search);
  };
  const read = async (): Promise<void> => {
    const text = flowInHash(location.hash);
    if (!text) {
      if (location.hash === '#flow=') { clean(''); store.actions.toast('This share link is empty.'); }
      return;
    }
    const graph = await decodeFlow(text);
    if (!on || flowInHash(location.hash) !== text) return;
    if (!graph) {
      clean(text);
      store.actions.toast('This share link could not be read. A part of it is missing or changed. Ask for it again.');
      return;
    }
    // The link stays in the address until the user answers, so a reload asks again.
    const done = (): void => { setWaiting(null); clean(text); };
    setWaiting({
      graph, cancel: done,
      open: () => { done(); store.actions.loadGraph(graph, 'Opened the shared workflow. Read its commands before you use the file.'); },
    });
  };
  const changed = (): void => { void read(); };
  window.addEventListener('hashchange', changed);
  changed();
  return () => { on = false; setWaiting(null); window.removeEventListener('hashchange', changed); };
}
