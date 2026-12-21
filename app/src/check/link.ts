// A link to a workflow file on GitHub, and getting that file. The network is passed in.
import { MAX_TEXT } from './parse.ts';
import type { FetchFn } from './fixes.ts';

const PART = /^[A-Za-z0-9._-]{1,100}$/;

// One line that starts like a link to GitHub, and nothing else.
export function isLink(text: string): boolean {
  const t = text.trim();
  return t.length < 2000 && !/\s/.test(t) && /^(?:https?:\/\/)?(?:www\.)?(?:github\.com|raw\.githubusercontent\.com)\//i.test(t);
}

export interface FileLink { address: string; name: string }
// The address of the plain file, or why there is none.
export function readLink(text: string): FileLink | { why: string } {
  const m = /^(?:https?:\/\/)?(?:www\.)?(github\.com|raw\.githubusercontent\.com)\/([^?#]*)/i.exec(text.trim());
  const why = 'Use a link to one workflow file, such as github.com/owner/repo/blob/main/.github/workflows/test.yml.';
  let parts: string[];
  try { parts = (m?.[2] ?? '').split('/').filter(Boolean).map(decodeURIComponent); } catch { return { why }; }
  const [owner = '', repo = '', kind = ''] = parts;
  if (!m || !PART.test(owner) || !PART.test(repo)) return { why };
  let rest: string[];
  if (m[1]!.toLowerCase() !== 'github.com') rest = parts.slice(2);
  else if (/^(?:blob|raw|edit)$/.test(kind)) rest = parts.slice(3);
  // The page of a workflow under Actions. HEAD is the default branch.
  else if (kind === 'actions' && parts[3] === 'workflows' && parts.length === 5) rest = ['HEAD', '.github', 'workflows', parts[4]!];
  else return { why };
  const name = rest.at(-1) ?? '';
  if (rest.length < 2 || !/\.ya?ml$/i.test(name) || [owner, repo, ...rest].some((p) => p === '.' || p === '..' || p.includes('/'))) return { why };
  return { address: 'https://raw.githubusercontent.com/' + [owner, repo, ...rest].map(encodeURIComponent).join('/'), name };
}

export async function getFile(link: FileLink, get: FetchFn, timeLimit = 15000): Promise<{ text: string } | { why: string }> {
  let res: Response, text: string;
  try {
    res = await get(link.address, { signal: AbortSignal.timeout(timeLimit) });
    if (Number(res.headers.get('content-length')) > MAX_TEXT * 4) return { why: 'This file is too big to check here.' };
    text = await res.text();
  } catch { return { why: 'Could not reach GitHub. Check your connection and try again.' }; }
  if (res.status === 404) return { why: 'GitHub has no public file at this link. If the repo is private, paste the text of the file.' };
  if (res.status === 429) return { why: 'GitHub is busy. Try again in a few minutes, or paste the text of the file.' };
  if (!res.ok) return { why: 'GitHub had a problem (error ' + res.status + '). Try again.' };
  if (text.length > MAX_TEXT) return { why: 'This file is too big to check here.' };
  return { text };
}
