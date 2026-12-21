// The versions of the actions in the blocks of more-blocks.ts. They are looked up on GitHub when a
// block needs one, in the same way as Use an action does it, and kept in the block. Each action is
// then used by its commit. No DOM in here.
import { parseActionRef } from '../core/action-meta.ts';
import type { Builder } from '../core/compile.ts';
import { readPins, repoOf } from '../core/more-blocks.ts';
import type { GraphNode, Pin } from '../core/types.ts';
import { LoadError, remember } from '../actions/net.ts';
import type { FetchFn } from '../actions/net.ts';
import { fetchAction } from './action-load.ts';
import type { BuilderStore } from './contract.ts';

export interface PinState { loading: boolean; error: string }
const IDLE: PinState = Object.freeze({ loading: false, error: '' });

export interface Pins {
  // repo: 'owner/repo'.
  get(repo: string): PinState;
  subscribe(fn: () => void): () => void;
  // Looks for missing versions now and after every change. Returns a function that stops it.
  start(): () => void;
  // Looks these up again: after an error, or to get the newest version.
  again(repos: string[]): Promise<void>;
}

const pinsOf = (n: GraphNode): Record<string, Pin> => readPins((n.props as { pins?: unknown } | undefined)?.pins);
export function reposOf(n: GraphNode, lookups: Builder['lookups']): string[] { return [...new Set(lookups(n).map((u) => repoOf(u.action)))]; }

export function createPins(lookups: Builder['lookups'], store: BuilderStore, fetcher: FetchFn, timeLimit?: number): Pins {
  let net = remember(fetcher);
  const states = new Map<string, PinState>(), subs = new Set<() => void>();
  const get = (repo: string): PinState => states.get(repo) ?? IDLE;
  const set = (repo: string, s: PinState): void => { states.set(repo, s); for (const fn of [...subs]) fn(); };

  // all: also the blocks that have a version already.
  async function load(repo: string, all: boolean): Promise<void> {
    if (get(repo).loading) return;
    set(repo, { loading: true, error: '' });
    try {
      // Only what a block asks for now. More than one action can live in a repo, such as init and analyze.
      const nodes = (): GraphNode[] => store.getState().graph.nodes;
      const actions = [...new Set(nodes().flatMap((n) => lookups(n).map((u) => u.action)).filter((a) => repoOf(a) === repo))];
      const known = new Map<string, Set<string>>();
      let ref = '', sha = '';
      for (const a of actions) {
        const got = await fetchAction({ ...parseActionRef(a), ref: sha }, { fetch: net, timeLimit });
        if (got.noRelease) throw new LoadError(repo + ' has no release to use.');
        if (!sha) ({ ref, sha } = got);
        known.set(a, new Set(Object.keys(got.meta.inputs)));
      }
      const next: Record<string, Record<string, Pin>> = {};
      for (const n of nodes()) {
        const used = lookups(n).filter((u) => known.has(u.action)), has = pinsOf(n);
        if (!used.length || (!all && has[repo])) continue;
        const gone = [...new Set(used.flatMap((u) => u.inputs.filter((k) => !known.get(u.action)!.has(k))))];
        next[n.id] = { ...has, [repo]: { ref, sha, ...(gone.length ? { gone } : {}) } };
      }
      states.set(repo, IDLE);
      if (sha && Object.keys(next).length) store.actions.setPins(next);
      set(repo, IDLE);
    } catch (e) {
      const error = e instanceof LoadError ? e.message : 'Could not reach GitHub. Check your connection.';
      set(repo, { loading: false, error });
      store.actions.announce('No version of ' + repo + '. ' + error);
    }
  }
  function look(): void {
    const want = new Set(store.getState().graph.nodes.flatMap((n) => { const has = pinsOf(n); return reposOf(n, lookups).filter((r) => !has[r]); }));
    // After an error it waits for the user: more tries would only use up the lookups GitHub allows in an hour.
    for (const r of want) if (!get(r).loading && !get(r).error) void load(r, false);
  }

  return {
    get,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    start() {
      let graph = store.getState().graph;
      look();
      return store.subscribe(() => { const now = store.getState().graph; if (now !== graph) { graph = now; look(); } });
    },
    async again(repos) { net = remember(fetcher); await Promise.all(repos.map((r) => load(r, true))); },
  };
}
