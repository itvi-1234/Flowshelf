// A small question before something replaces the user's blocks.
import { useEffect, useRef } from 'react';
import { useActions, useBuilder } from './useBuilder.ts';

export function AskBar() {
  const ask = useBuilder((s) => s.ask), actions = useActions();
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!ask) return;
    const back = document.activeElement;
    // Pressing Enter twice must not throw the blocks away.
    no.current?.focus();
    return () => { if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true }); };
  }, [ask]);
  if (!ask) return null;
  return (
    <div className="bask" role="alertdialog" aria-labelledby="bask-text" data-ask=""
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); actions.ask(null); } }}>
      <p id="bask-text">{ask.text}</p>
      <button className="bbtn bbtn--primary" type="button" data-ask-ok="" onClick={() => { actions.ask(null); ask.onOk(); }}>{ask.ok}</button>
      <button className="bbtn" type="button" ref={no} data-ask-cancel="" onClick={() => actions.ask(null)}>Cancel</button>
    </div>
  );
}
