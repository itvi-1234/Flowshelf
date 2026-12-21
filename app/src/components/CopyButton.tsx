import { useEffect, useState } from 'react';
import { copyText } from '../lib/copy.ts';

type State = 'idle' | 'done' | 'failed';

const LABEL: Record<State, string> = { idle: 'Copy', done: 'Copied', failed: 'Press Ctrl+C' };
const SPOKEN: Record<State, string> = { idle: '', done: 'Code copied', failed: 'Copy failed. Select the code and copy it by hand.' };

// name tells screen readers what is copied: "Copy npm-publish.yml".
export function CopyButton({ text, name }: { text: string; name: string }) {
  // An object, so a second click shows the message again for the full time.
  const [result, setResult] = useState<{ state: State }>({ state: 'idle' });
  const { state } = result;

  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setResult({ state: 'idle' }), 1600);
    return () => clearTimeout(timer);
  }, [result, state]);

  return (
    <>
      <button
        className={'code__btn code__copy' + (state === 'done' ? ' is-done' : '')}
        type="button"
        onClick={async () => setResult({ state: (await copyText(text)) ? 'done' : 'failed' })}
      >
        <span className="label">{LABEL[state]}</span>
        <span className="visually-hidden"> {name}</span>
      </button>
      <span className="visually-hidden" aria-live="polite">
        {SPOKEN[state]}
      </span>
    </>
  );
}
