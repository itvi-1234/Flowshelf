// The question before a file with a problem is copied, downloaded or opened somewhere else. It
// names the problem. Going on anyway is possible, but it is not the main choice.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { BLOCKS, known } from '../core/builder.ts';
import type { OutFile } from '../core/types.ts';
import { copyProblems, copyTitle } from './copy-check.ts';
import { useActions, useBuilder, useStore } from './useBuilder.ts';

const SHOWN = 4;

export interface BeforeCopy {
  // Runs go(false) at once when the file has no problem. Else it asks, and runs go(true) in the
  // click on "<word> anyway", so the clipboard and a new tab still work. word: 'Copy', 'Open', ...
  ask(file: OutFile | undefined, word: string, go: (anyway: boolean) => void): void;
  // Put this inside the part that asks, so a menu around it stays open.
  dialog: ReactNode;
}

export function useBeforeCopy(): BeforeCopy {
  const store = useStore();
  const [open, setOpen] = useState<{ file: OutFile; word: string; go: (anyway: boolean) => void } | null>(null);
  const ask = useCallback<BeforeCopy['ask']>((file, word, go) => {
    if (file && copyProblems(store.getState().result, file).length) setOpen({ file, word, go });
    else go(false);
  }, [store]);
  return { ask, dialog: open ? <CopyDialog file={open.file} word={open.word} go={() => open.go(true)} onClose={() => setOpen(null)} /> : null };
}

function CopyDialog({ file, word, go, onClose }: { file: OutFile; word: string; go: () => void; onClose: () => void }) {
  const actions = useActions(), result = useBuilder((s) => s.result), nodes = useBuilder((s) => s.graph.nodes);
  const box = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = box.current; if (d && !d.open) d.showModal(); }, []);
  const problems = copyProblems(result, file), first = problems.find((p) => nodes.some((n) => n.id === p.node))?.node ?? null;
  const close = (): void => box.current?.close();
  return (
    <dialog className="bcopy" ref={box} aria-labelledby={id} aria-describedby={id + '-list'} data-before-copy="" onClose={onClose}
      // The keys and clicks in here are not for the parts around it.
      onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="bcopy__in">
        <h2 className="s-title" id={id}>{copyTitle(problems)}</h2>
        <ul className="bcopy__list" id={id + '-list'}>
          {problems.slice(0, SHOWN).map((p, i) => {
            const n = nodes.find((x) => x.id === p.node);
            return <li key={i}>{n ? <b>{known(n.type) ? BLOCKS[n.type].title : 'Unknown block'}: </b> : null}{p.text}</li>;
          })}
          {problems.length > SHOWN ? <li>And {problems.length - SHOWN} more.</li> : null}
        </ul>
        <div className="bcopy__row">
          <button className="s-btn s-btn--main" type="button" autoFocus data-copy-fix="" onClick={() => { close(); if (first !== null) actions.goTo(first); }}>{first === null ? 'Go back' : 'Show me'}</button>
          <button className="s-link bcopy__go" type="button" data-copy-anyway="" onClick={() => { close(); go(); }}>{word} anyway</button>
        </div>
      </div>
    </dialog>
  );
}
