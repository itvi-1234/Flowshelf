// Small parts the share menu and the checklist both use.
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import { copyText } from '../../lib/copy.ts';
import { onRepoName, parseRepo, readRepoName, saveRepoName } from '../../lib/repo.ts';
import type { Repo } from '../../lib/repo.ts';

type Done = 'idle' | 'done' | 'failed';

// name: what is copied, for screen readers. ask: a question to put before it, which runs go on a yes.
export function Copy({ text, name, label = 'Copy', main, ask = (go) => go() }: { text: string; name: string; label?: string; main?: boolean; ask?: (go: () => void) => void }) {
  const [state, setState] = useState<{ is: Done }>({ is: 'idle' });
  useEffect(() => {
    if (state.is === 'idle') return;
    const t = setTimeout(() => setState({ is: 'idle' }), 1800);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <>
      <button className={'s-btn ' + (main ? 's-btn--main' : 's-btn--small') + (state.is === 'done' && !main ? ' is-done' : '')} type="button" disabled={!text}
        onClick={() => ask(() => { void copyText(text).then((ok) => setState({ is: ok ? 'done' : 'failed' })); })}>
        {state.is === 'done' ? 'Copied' : state.is === 'failed' ? 'Could not copy' : label}<span className="sr-only"> {name}</span>
      </button>
      <span className="sr-only" aria-live="polite">{state.is === 'done' ? name + ' copied' : state.is === 'failed' ? 'Could not copy ' + name : ''}</span>
    </>
  );
}

// 'owner/repo' as saved in this browser. '' when it is not known.
export function useRepoName(): string {
  return useSyncExternalStore(onRepoName, readRepoName, () => '');
}

// Asks for the repo once. The name is saved as soon as it can be read. onBad: the text is not a
// repo now, so nothing made from the saved name may be shown as if it were.
export function RepoField({ help, onBad }: { help: string; onBad: (bad: boolean) => void }) {
  const saved = useRepoName(), [text, setText] = useState(saved), id = useId();
  // The name was changed somewhere else, for example in another tab.
  useEffect(() => { setText((t) => (nameOf(parseRepo(t)) === saved ? t : saved || t)); }, [saved]);
  const bad = !!text.trim() && !parseRepo(text);
  useEffect(() => { onBad(bad); return () => onBad(false); }, [bad, onBad]);
  return (
    <div className="sh-field">
      <label htmlFor={id}>Your GitHub repo</label>
      <input id={id} type="text" value={text} placeholder="owner/repo" autoComplete="off" autoCapitalize="off" spellCheck={false} data-share-repo=""
        aria-invalid={bad} aria-describedby={id + '-h'}
        onChange={(e) => {
          setText(e.target.value);
          const r = parseRepo(e.target.value);
          if (r || !e.target.value.trim()) saveRepoName(nameOf(r));
        }} />
      <p id={id + '-h'} className={bad ? 'sh-bad' : 'sh-help'}>{bad ? 'Type it like owner/repo, or paste the GitHub link.' : help}</p>
    </div>
  );
}
export function nameOf(r: Repo | null): string { return r ? r.owner + '/' + r.repo : ''; }
