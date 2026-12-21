// The question before the blocks of a share link replace the user's own. It shows every command and
// action of the link, as somebody else may have written them.
import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import { BLOCKS, isPublish, known, props } from '../core/builder.ts';
import { Icon } from '../ui/Icon.tsx';
import { onShared, readShared } from './open-shared.ts';
import type { SharedLink } from './open-shared.ts';
import { secretHints, sharedFlow } from './share-link.ts';
import type { Filled } from './share-link.ts';
import type { GraphNode } from '../core/types.ts';
import '../../styles/share.css';

function titleOf(type: string): string { return known(type) ? BLOCKS[type].title : ''; }

function fill(n: GraphNode): Filled | null {
  if (!known(n.type)) return null;
  const p = props(n);
  return { props: { ...p }, step: BLOCKS[n.type].step?.(p) ?? '' };
}

export function SharedDialog() {
  const link = useSyncExternalStore(onShared, readShared, () => null);
  return link ? <Question link={link} /> : null;
}

function Question({ link }: { link: SharedLink }) {
  const box = useRef<HTMLDialogElement>(null), no = useRef<HTMLButtonElement>(null), id = useId();
  const { parts, hidden } = useMemo(() => sharedFlow(link.graph, titleOf, fill), [link]), hints = useMemo(() => secretHints(link.graph), [link]);
  const lost = parts.filter((p) => !p.known).length, blocks = link.graph.nodes.filter((n) => n.type !== 'start').length;
  useEffect(() => {
    const back = document.activeElement, dialog = box.current;
    if (dialog && !dialog.open) dialog.showModal();
    no.current?.focus();
    return () => { dialog?.close(); if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true }); };
  }, []);
  return (
    <dialog className="sh-dialog" ref={box} aria-labelledby={id} data-shared="" onCancel={(e) => { e.preventDefault(); link.cancel(); }}>
      <div className="sh-dialog__in">
        <header className="sh-dialog__top">
          <div>
            <h2 className="s-title" id={id}>Open this shared workflow?</h2>
            <p className="sh-help">{blocks === 1 ? '1 block' : blocks + ' blocks'}. Somebody else may have written it. Nothing runs here.</p>
          </div>
          <button className="s-icon" type="button" aria-label="Close" title="Close" onClick={link.cancel}><Icon name="close" /></button>
        </header>
        <div className="sh-dialog__body" tabIndex={0} role="group" aria-label="What is in the link">
          {hints.length ? (
            <p className="sh-warn" role="note" data-shared-secret="">
              <strong>This looks like a secret.</strong> {hints.map((h) => (parts.find((p) => p.id === h.node)?.title ?? 'A block') + ' holds what looks like ' + h.what + '.').join(' ')} Everyone with the link can read it. If it is real, tell the person who made the link to replace it.
            </p>
          ) : null}
          {hidden ? <p className="sh-warn" role="note"><strong>Careful: hidden signs.</strong> They can make a command look different from what runs. They are shown here as {'<U+...>'}.</p> : null}
          {lost ? <p className="sh-warn" role="note">{lost === 1 ? '1 block is' : lost + ' blocks are'} not known here and will be left out.</p> : null}
          <p>Read each command and action before you use the file.</p>
          <ol className="sh-items">
            {parts.map((p, i) => (
              <li className="sh-item" key={p.id} data-shared-block={link.graph.nodes[i]!.type}>
                <strong>{p.title}{p.known ? '' : ' (left out)'}</strong>
                {isPublish(link.graph.nodes[i]!.type) ? <p className="sh-help">Its jobs come from our guide, not from the link.</p> : null}
                {p.lines.length ? (
                  <dl className="sh-values sh-values--shared">
                    {p.lines.map(([name, text], k) => <div key={k}><dt>{name}</dt><dd><code>{text}</code></dd></div>)}
                  </dl>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
        <footer className="sh-dialog__foot">
          <p className="sh-help">Opening it replaces your blocks.</p>
          <button className="bbtn" type="button" data-shared-cancel="" ref={no} onClick={link.cancel}>Cancel</button>
          <button className="bbtn bbtn--primary" type="button" data-shared-open="" onClick={link.open}>Open it</button>
        </footer>
      </div>
    </dialog>
  );
}
