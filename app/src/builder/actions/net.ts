// What every lookup on GitHub shares: errors in plain words, and answers kept for a while so the
// same question is not asked twice. No DOM here: fetch is passed in.

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

// A failed lookup, with a message for the user. net: GitHub gave no answer (no connection, or the
// limit is reached), so nothing is known about the action itself.
export class LoadError extends Error {
  net: boolean;
  constructor(message: string, net = false) {
    super(message);
    this.name = 'LoadError';
    this.net = net;
  }
}

function two(n: number): string { return String(n).padStart(2, '0'); }

export function httpError(res: Response): LoadError {
  const left = res.headers.get('x-ratelimit-remaining');
  if (res.status === 429 || (res.status === 403 && left === '0')) {
    if (left === null) return new LoadError('GitHub is busy. Try again in a few minutes.', true);
    const at = Number(res.headers.get('x-ratelimit-reset'));
    const d = new Date(at * 1000);
    const when = at > 0 ? 'Try again after ' + two(d.getHours()) + ':' + two(d.getMinutes()) + '.' : 'Try again later.';
    return new LoadError('GitHub allows 60 lookups an hour without sign-in. ' + when, true);
  }
  if (res.status === 403) return new LoadError('GitHub does not allow access to this repo.');
  if (res.status === 404 || res.status === 422) return new LoadError('No such action or version.');
  return new LoadError('GitHub had a problem (error ' + res.status + '). Try again.');
}

const KEEP_MS = 10 * 60 * 1000, KEEP_MAX = 150, KEEP_TEXT = 1000000;

// The same fetch, but a good answer is kept for ten minutes. Errors are never kept.
export function remember(get: FetchFn, now: () => number = Date.now): FetchFn {
  const kept = new Map<string, { text: string; at: number }>();
  return async (url, init) => {
    const key = (new Headers(init?.headers).get('accept') ?? '') + ' ' + url;
    const old = kept.get(key);
    if (old && now() - old.at < KEEP_MS) return new Response(old.text);
    kept.delete(key);
    const res = await get(url, init);
    if (res.status !== 200) return res;
    const text = await res.text();
    if (text.length <= KEEP_TEXT) {
      kept.set(key, { text, at: now() });
      if (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value!);
    }
    return new Response(text);
  };
}
