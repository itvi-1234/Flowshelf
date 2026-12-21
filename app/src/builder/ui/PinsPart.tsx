// The versions of the actions of a block, in its settings, with a button to look them up again.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { lookups } from '../core/builder.ts';
import { readPins } from '../core/more-blocks.ts';
import type { GraphNode } from '../core/types.ts';
import type { BuilderStore } from './contract.ts';
import { createPins, reposOf } from './pins.ts';
import type { Pins } from './pins.ts';
import { useStore } from './useBuilder.ts';

// One for each store: the page has one store.
const made = new WeakMap<BuilderStore, Pins>();
function pinsFor(store: BuilderStore): Pins {
  let p = made.get(store);
  if (!p) made.set(store, p = createPins(lookups, store, (address, init) => fetch(address, init)));
  return p;
}

// Looks for missing versions while the page is open.
export function PinLoader() {
  const store = useStore();
  useEffect(() => pinsFor(store).start(), [store]);
  return null;
}

export function PinsPart({ node }: { node: GraphNode }) {
  const pins = pinsFor(useStore()), repos = reposOf(node, lookups), has = readPins((node.props as { pins?: unknown } | undefined)?.pins);
  const now = useSyncExternalStore(pins.subscribe, () => repos.map((r) => { const s = pins.get(r); return (s.loading ? '1' : '0') + s.error; }).join('\n'));
  const [asked, setAsked] = useState(false);
  if (!repos.length) return null;
  const states = now.split('\n').map((x) => ({ loading: x.startsWith('1'), error: x.slice(1) })), busy = states.some((s) => s.loading);
  const errors = [...new Set(states.map((s) => s.error).filter(Boolean))], missing = repos.some((r) => !has[r]);
  return (
    <div className="s-part" data-pins="">
      <h3 className="s-head">Versions of the actions</h3>
      <ul className="s-pins">
        {repos.map((r) => <li key={r}><span className="s-key">{r}</span>{' '}{has[r] ? <span title={'Commit ' + has[r].sha}>{has[r].ref} · {has[r].sha.slice(0, 7)}</span> : <span className="s-pins__no">{busy ? 'Looking it up…' : 'No version yet'}</span>}</li>)}
      </ul>
      <p className="s-help" role="status">{errors.length ? errors.join(' ') : busy ? 'Asking GitHub…' : asked && !missing ? 'These are the newest versions.' : missing ? 'The newest version is used.' : 'These were the newest versions when they were looked up. The file uses the commit, so they do not change by themselves.'}</p>
      <button type="button" className="s-btn s-btn--small s-btn--start" aria-disabled={busy || undefined} onClick={() => { if (!busy) void pins.again(repos).then(() => setAsked(true)); }}>{missing ? 'Look up' : 'Get the newest'}</button>
    </div>
  );
}
