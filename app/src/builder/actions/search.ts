// Finds actions by words: in the built-in list, or on GitHub. No DOM here.
import { parseActionRef } from '../core/action-meta.ts';
import { ACTION_LIST } from './action-list.ts';
import type { KnownAction } from './action-list.ts';
import { LoadError, httpError } from './net.ts';
import type { FetchFn } from './net.ts';

const MAX_TEXT = 100;
// Signs that are not seen and turn the letters after them around.
const TURNS = /[\u202a-\u202e\u2066-\u2069]/g;
const FILLER = new Set(['a', 'an', 'the', 'to', 'for', 'and', 'in', 'on', 'of', 'with', 'my', 'action', 'actions']);

function split(text: string): string[] { return text.toLowerCase().split(/[^\p{L}\p{N}.#+]+/u).filter(Boolean); }
// The words of a search. Small words count only when there is nothing else.
function wordsOf(text: string): string[] {
  const all = split(text.slice(0, MAX_TEXT)), real = all.filter((w) => !FILLER.has(w));
  return real.length ? real : all;
}

// The list's own entry for an action, if it has one. GitHub reads upper and lower case as the same.
const BY_NAME = new Map(ACTION_LIST.map((k) => [k.action.toLowerCase(), k]));
export function knownAction(action: string): KnownAction | undefined { return BY_NAME.get(action.toLowerCase()); }

interface Entry { item: KnownAction; path: string; owner: string[]; name: string[]; words: string[]; about: string[] }
const ENTRIES: readonly Entry[] = ACTION_LIST.map((item) => {
  const path = item.action.toLowerCase(), cut = path.indexOf('/');
  return { item, path, owner: split(path.slice(0, cut)), name: split(path.slice(cut + 1)), words: split(item.words), about: split(item.about) };
});

// Words that stand on their own in the list. One of them does not also mean longer words that only
// begin with it: java is not javascript. Its other forms do count, such as tests for test.
const WHOLE = new Set(ENTRIES.flatMap((e) => [...e.owner, ...e.name, ...e.words]));
const ENDING = /^(?:e?s|e?d|e?r|e?rs|ing)$/;
function starts(x: string, w: string): boolean { return x.startsWith(w) && (!WHOLE.has(w) || x === w || ENDING.test(x.slice(w.length))); }

// How well one word fits an entry. 0: not at all.
function fit(e: Entry, w: string): number {
  if (e.name.includes(w)) return 10;
  if (e.owner.includes(w)) return 8;
  if (e.name.some((x) => starts(x, w))) return 7;
  if (e.words.includes(w)) return 5;
  if (e.owner.some((x) => starts(x, w))) return 4;
  if (e.words.some((x) => starts(x, w))) return 3;
  if (w.length > 3 && !WHOLE.has(w) && e.name.some((x) => x.includes(w))) return 2;
  return w.length > 2 && e.about.some((x) => starts(x, w)) ? 1 : 0;
}

// The best fits first. Every word must fit. Equal ones keep the order of the list. No text: the
// first ones of the list.
export function suggest(text: string, limit: number): KnownAction[] {
  const typed = text.trim().toLowerCase();
  if (!typed) return ACTION_LIST.slice(0, limit);
  if (typed.includes('/')) {
    const path = typed.slice(0, MAX_TEXT).replace(/^https?:\/\/(www\.)?github\.com\//, '').split('@')[0]!;
    return ENTRIES.filter((e) => e.path.includes(path)).sort((x, y) => Number(y.path.startsWith(path)) - Number(x.path.startsWith(path))).slice(0, limit).map((e) => e.item);
  }
  const words = wordsOf(typed), whole = words.join(' ');
  const found: { item: KnownAction; score: number }[] = [];
  for (const e of ENTRIES) {
    const each = words.map((w) => fit(e, w));
    if (!each.length || each.includes(0)) continue;
    const name = e.name.filter((x) => !FILLER.has(x)).join(' ');
    found.push({ item: e.item, score: each.reduce((sum, n) => sum + n, 0) / each.length + (name === whole ? 10 : name.startsWith(whole) ? 1 : 0) +
      // The list has these words together, such as aws login.
      (words.length > 1 && (' ' + e.words.join(' ') + ' ').includes(' ' + whole + ' ') ? 5 : 0) });
  }
  return found.sort((x, y) => y.score - x.score).slice(0, limit).map((f) => f.item);
}

// 'owner/repo' when the text names an action without a version, else ''.
export function namedAction(text: string): string {
  const r = parseActionRef(text);
  return r.action && !r.ref ? r.action : '';
}

// ---------- GitHub ----------
export interface FoundAction { action: string; about: string; stars: number }

// The words that go to GitHub: no quotes or colons, so nothing in them is read as a filter.
export function searchWords(text: string): string { return wordsOf(text).join(' ').replace(/[#+.]/g, ' ').replace(/\s+/g, ' ').trim(); }
export function searchUrl(words: string): string {
  return 'https://api.github.com/search/repositories?per_page=30&q=' + encodeURIComponent(words + ' action in:name,description,topics topic:github-actions archived:false');
}

function searchError(res: Response, now: number): LoadError {
  if (res.status !== 403 && res.status !== 429) return res.status === 422 ? new LoadError('GitHub could not search for these words.') : httpError(res);
  const at = Number(res.headers.get('x-ratelimit-reset')) * 1000, wait = Math.ceil((at - now) / 1000);
  return new LoadError('GitHub allows 10 searches a minute without sign-in. Try again ' + (wait > 0 && wait <= 90 ? 'in ' + wait + ' seconds.' : 'in a minute.'));
}

// Repos GitHub finds for the words that really have an action at the top, most stars first.
export async function searchGitHub(text: string, o: { fetch: FetchFn; signal?: AbortSignal; now?: () => number }): Promise<FoundAction[]> {
  const words = searchWords(text);
  if (!words) throw new LoadError('Type a word to search for.');
  const res = await o.fetch(searchUrl(words), { signal: o.signal });
  if (!res.ok) throw searchError(res, (o.now ?? Date.now)());
  const data: unknown = await res.json().catch(() => null);
  const list = data && typeof data === 'object' && 'items' in data ? data.items : null;
  if (!Array.isArray(list)) throw new LoadError('GitHub sent an answer the builder cannot read. Try again.');
  const found: FoundAction[] = [];
  for (const x of list.slice(0, 30) as unknown[]) {
    if (!x || typeof x !== 'object' || !('full_name' in x) || typeof x.full_name !== 'string') continue;
    if ('archived' in x && x.archived === true) continue;
    const r = parseActionRef(x.full_name);
    if (!r.action || r.sub) continue;
    const about = 'description' in x && typeof x.description === 'string' ? x.description.replace(TURNS, '').replace(/\s+/g, ' ').trim() : '';
    const stars = 'stargazers_count' in x ? Number(x.stargazers_count) : 0;
    found.push({ action: r.action, about: about.length > 160 ? about.slice(0, 157).trimEnd() + '\u2026' : about, stars: Number.isFinite(stars) ? stars : 0 });
  }
  const real = await Promise.all(found.map(async (f) => {
    for (const file of ['action.yml', 'action.yaml']) {
      const at = await o.fetch('https://raw.githubusercontent.com/' + f.action + '/HEAD/' + file, { method: 'HEAD', signal: o.signal });
      if (at.ok) return true;
    }
    return false;
  }));
  return found.filter((_, i) => real[i]).sort((x, y) => y.stars - x.stars).slice(0, 10);
}

export function starText(n: number): string { return n < 1000 ? String(n) : (n / 1000).toFixed(n < 9950 ? 1 : 0).replace(/\.0$/, '') + 'k'; }

// A step id made from the action's name, not used by another block.
export function stepIdFor(action: string, used: readonly string[]): string {
  const last = (action.split('/').pop() ?? '').toLowerCase().replace(/^gh-action-|^action-|-action$/g, '').replace(/[^a-z0-9_-]+/g, '-').slice(0, 40);
  const base = /^[a-z_]/.test(last) && last !== 'action' ? last : 'action';
  const taken = new Set(used.map((u) => u.trim().toLowerCase()));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = base + '-' + n;
  return id;
}
