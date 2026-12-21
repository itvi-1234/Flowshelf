// Loads an action from GitHub: its newest version when none is given, the commit that version
// points to, then the action.yml at that commit. No DOM and no store here: fetch and what to do
// with the answer are passed in.
import { SHA_ACCEPT, isSha, parseActionRef, parseActionYaml, rawUrls, shaUrl } from '../core/action-meta.ts';
import type { ActionRef } from '../core/action-meta.ts';
import type { ActionMetaInfo, ActionProps } from '../core/types.ts';
import { LoadError, httpError, remember } from '../actions/net.ts';
import type { FetchFn } from '../actions/net.ts';
import { findRef, findVersions } from '../actions/versions.ts';

export { LoadError } from '../actions/net.ts';
export type { FetchFn } from '../actions/net.ts';
export type LoadedAction = Pick<ActionProps, 'action' | 'ref' | 'sha'> & { meta: ActionMetaInfo };
export type SavedAction = Pick<ActionProps, 'action' | 'ref' | 'sha' | 'meta'>;

export const TIME_LIMIT = 20000;
const NET_TEXT = 'Could not reach GitHub. Check your connection.';
const EMPTY_TEXT = 'Type an action first, like actions/cache.';
const WORDS_TEXT = 'Pick an action from the list, or type owner/repo.';
const NO_RELEASE = 'This action has no releases, so the newest commit of its default branch is used.';

async function findSha(r: ActionRef, get: FetchFn): Promise<string> {
  const pinned = r.ref.toLowerCase();
  if (isSha(pinned)) return pinned;
  const res = await get(shaUrl(r), { headers: { Accept: SHA_ACCEPT } });
  if (!res.ok) throw httpError(res);
  const sha = (await res.text()).trim().toLowerCase();
  if (!isSha(sha)) throw new LoadError('GitHub sent an answer the builder cannot read. Try again.');
  return sha;
}

async function readMeta(r: ActionRef, sha: string, get: FetchFn): Promise<ActionMetaInfo> {
  for (const address of rawUrls(r, sha)) {
    const res = await get(address);
    if (res.status === 404) continue;
    if (!res.ok) throw httpError(res);
    const text = await res.text();
    try {
      return parseActionYaml(text);
    } catch (e) {
      throw new LoadError('Could not read ' + address.split('/').pop() + ': ' + (e instanceof Error ? e.message : 'it is not valid.'));
    }
  }
  throw new LoadError('This repo has no action.yml here.');
}

// Runs work with one time limit for all of it, also reading the answers. Rejects with a
// LoadError, or with the reason of signal when that is aborted.
interface NetOptions { fetch: FetchFn; signal?: AbortSignal; timeLimit?: number }
function limited<T>(o: NetOptions, work: (get: FetchFn) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  const outer = o.signal;
  return new Promise<T>((resolve, reject) => {
    // Rejects by itself, so a request that ignores the signal cannot hold the load up.
    const stop = (why: unknown): void => { end(); ctl.abort(); reject(why); };
    const onAbort = (): void => stop(outer?.reason);
    const timer = setTimeout(() => stop(new LoadError(NET_TEXT, true)), o.timeLimit ?? TIME_LIMIT);
    const end = (): void => { clearTimeout(timer); outer?.removeEventListener('abort', onAbort); };
    if (outer?.aborted) { onAbort(); return; }
    outer?.addEventListener('abort', onAbort);

    const get: FetchFn = (address, init) => o.fetch(address, { ...init, signal: ctl.signal });
    work(get).then(
      (got) => { end(); resolve(got); },
      (e: unknown) => { end(); reject(e instanceof LoadError ? e : new LoadError(NET_TEXT, true)); },
    );
  });
}

// The commit and action.yml of a parsed action. Without a ref in r: of the version asked for (as in
// the list of versions), or of the newest one. noRelease: there was no version to use.
export function fetchAction(r: ActionRef, o: NetOptions & { version?: string }): Promise<LoadedAction & { noRelease: boolean }> {
  return limited(o, async (get) => {
    const found = r.ref ? { ref: r.ref, noRelease: false } : await findRef(r, o.version ?? '', get);
    const at = { ...r, ref: found.ref };
    const sha = await findSha(at, get);
    const meta = await readMeta(at, sha, get);
    return { action: r.action, ref: isSha(at.ref.toLowerCase()) ? sha : at.ref, sha, meta, noRelease: found.noRelease };
  });
}

// ---------- the state of the Action field, per block ----------
export interface LoadState {
  // Text in the field that is not in the settings yet, or null.
  draft: string | null;
  // The action being loaded, or ''.
  loading: string;
  error: string;
  // The error is about the text itself, not about GitHub.
  badText: boolean;
  // Something to know about the loaded action, or ''.
  note: string;
}
const IDLE: LoadState = Object.freeze({ draft: null, loading: '', error: '', badText: false, note: '' });

export interface LoadsDeps {
  fetch: FetchFn;
  // The saved action of a block, or null when the block is gone.
  saved(id: string): SavedAction | null;
  save(id: string, action: SavedAction): void;
  announce(text: string): void;
  timeLimit?: number;
}
export interface Loads {
  get(id: string): LoadState;
  subscribe(fn: () => void): () => void;
  type(id: string, text: string): void;
  // The field lost focus: keep its text when no loaded action would be lost.
  leave(id: string): void;
  // Loads the typed action, else the saved one. Without a version: the newest one.
  load(id: string): Promise<void>;
  // Loads this action (owner/repo or owner/repo/folder). version: one from versions(), or '' for the newest.
  pick(id: string, action: string, version?: string): Promise<void>;
  // The versions of an action, newest first, without test versions. Rejects with a LoadError.
  versions(action: string): Promise<string[]>;
  // Stops the load of a block and forgets its state.
  drop(id: string): void;
  // Drops every block that keep() does not want.
  prune(keep: (id: string) => boolean): void;
}

export function actionText(a: { action: string; ref: string }): string {
  return a.action ? a.action + (a.ref ? '@' + a.ref : '') : '';
}
function unloaded(r: ActionRef): SavedAction {
  const sha = r.ref.toLowerCase();
  return isSha(sha) ? { action: r.action, ref: sha, sha, meta: null } : { action: r.action, ref: r.ref, sha: '', meta: null };
}

// What is wrong with the text. A missing version is fine: the newest one is used then.
function textError(text: string, r: ActionRef): string {
  if (!text) return EMPTY_TEXT;
  if (r.action && !r.ref) return '';
  return r.error && !text.includes('/') ? WORDS_TEXT : r.error;
}

export function createLoads(deps: LoadsDeps): Loads {
  const net = remember(deps.fetch);
  const states = new Map<string, LoadState>();
  const running = new Map<string, AbortController>();
  const subs = new Set<() => void>();
  const tell = (): void => { for (const fn of [...subs]) fn(); };
  const get = (id: string): LoadState => states.get(id) ?? IDLE;
  const set = (id: string, patch: Partial<LoadState>): void => { states.set(id, { ...get(id), ...patch }); tell(); };
  const forget = (id: string): boolean => {
    running.get(id)?.abort();
    running.delete(id);
    return states.delete(id);
  };
  const same = (a: SavedAction, b: SavedAction): boolean => a.action === b.action && a.ref === b.ref;

  // typed: the draft this load is for. It is cleared when the load works.
  async function start(id: string, r: ActionRef, typed: string | null, version: string): Promise<void> {
    const name = r.action + (r.ref || version ? '@' + (r.ref || version) : '');
    if (get(id).loading === name) return;
    running.get(id)?.abort();
    const ctl = new AbortController();
    running.set(id, ctl);
    set(id, { loading: name, error: '', badText: false, note: '' });
    deps.announce('Loading ' + r.action + '\u2026');
    // Text typed while this loads stays in the field.
    const done = (): Partial<LoadState> => ({ loading: '', draft: get(id).draft === typed ? null : get(id).draft });
    try {
      const { noRelease, ...got } = await fetchAction(r, { fetch: net, signal: ctl.signal, timeLimit: deps.timeLimit, version });
      if (running.get(id) !== ctl) return;
      running.delete(id);
      deps.save(id, got);
      set(id, { ...done(), note: noRelease ? NO_RELEASE : '' });
      deps.announce('Loaded ' + (got.meta.name || got.action) + '. Pinned to ' + got.sha.slice(0, 7) + '.' + (noRelease ? ' ' + NO_RELEASE : ''));
    } catch (e) {
      if (running.get(id) !== ctl) return;
      running.delete(id);
      const off = !(e instanceof LoadError) || e.net, error = e instanceof LoadError ? e.message : NET_TEXT;
      const now = deps.saved(id);
      // Without an answer an action can still be typed by hand, but never over a loaded one.
      if (off && r.ref && now && !now.meta && !now.sha) {
        deps.save(id, unloaded(r));
        set(id, { ...done(), error });
      } else {
        set(id, { loading: '', error });
      }
      deps.announce(error);
    }
  }

  return {
    get,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    type(id, text) { set(id, { draft: text, error: '', badText: false, note: '' }); },

    leave(id) {
      const s = get(id), saved = deps.saved(id);
      if (s.draft === null || s.loading || s.error || !saved) return;
      const text = s.draft.trim();
      if (!text) {
        // An empty field gives up on the new text. It clears an action that was never loaded.
        if (!saved.meta && saved.action) deps.save(id, { action: '', ref: '', sha: '', meta: null });
        set(id, { draft: null });
        return;
      }
      const r = parseActionRef(text);
      const bad = textError(text, r);
      if (bad) { set(id, { error: bad, badText: true }); return; }
      // No version yet: the newest one is found when it loads.
      if (!r.ref) return;
      const next = unloaded(r);
      if (same(next, saved)) { set(id, { draft: null }); return; }
      if (saved.meta) return;
      deps.save(id, next);
      set(id, { draft: null });
    },

    async load(id) {
      const saved = deps.saved(id);
      if (!saved) return;
      const typed = get(id).draft, text = (typed ?? actionText(saved)).trim();
      const r = parseActionRef(text), bad = textError(text, r);
      if (bad) {
        set(id, { error: bad, badText: true });
        deps.announce(bad);
        return;
      }
      await start(id, r, typed, '');
    },

    async pick(id, action, version = '') {
      const saved = deps.saved(id), r = parseActionRef(action);
      if (!saved || !r.action) return;
      // The name shows in the field while it loads, and stays there when that fails.
      const typed = action === saved.action ? null : action;
      set(id, { draft: typed });
      await start(id, { ...r, ref: '' }, typed, version);
    },

    versions(action) {
      return limited({ fetch: net, timeLimit: deps.timeLimit }, (get2) => findVersions(parseActionRef(action), get2));
    },

    drop(id) { if (forget(id)) tell(); },
    prune(keep) {
      const gone = [...states.keys()].filter((id) => !keep(id));
      for (const id of gone) forget(id);
      if (gone.length) tell();
    },
  };
}
