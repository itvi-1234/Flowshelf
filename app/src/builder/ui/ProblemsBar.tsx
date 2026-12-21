// A small bar under the canvas: is the file ready, and if not, what to fix.
import { useEffect, useId, useRef, useState } from 'react';
import { BLOCKS, known } from '../core/builder.ts';
import type { Level, Problem } from '../core/types.ts';
import { Glyph } from './Fields.tsx';
import { useActions, useBuilder } from './useBuilder.ts';

const LABEL: Record<Level, string> = { error: 'Fix', warn: 'Check', info: 'Note' };
const count = (list: Problem[], level: Level): number => list.filter((p) => p.level === level).length;

export function ProblemsBar() {
  const actions = useActions();
  const n = useBuilder((s) => s.result.files.filter((f) => !f.into).length);
  const list = useBuilder((s) => s.result.problems), nodes = useBuilder((s) => s.graph.nodes);
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLElement>(null), head = useRef<HTMLButtonElement>(null);
  const errors = count(list, 'error'), warns = count(list, 'warn'), notes = count(list, 'info');

  // Read out only a change in the number of errors, once the user stops for a moment.
  const said = useRef(errors);
  useEffect(() => {
    if (said.current === errors) return;
    const t = setTimeout(() => {
      said.current = errors;
      actions.announce(errors ? errors + (errors > 1 ? ' things' : ' thing') + ' to fix in the file.' : 'Nothing to fix now.');
    }, 600);
    return () => clearTimeout(t);
  }, [errors, actions]);

  useEffect(() => { if (!list.length) setOpen(false); }, [list.length]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event): void => { if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  const text = errors ? errors + (errors > 1 ? ' things to fix' : ' thing to fix') + ' before you use this file'
    : warns ? warns + (warns > 1 ? ' things' : ' thing') + ' to check before you use this file'
      : n > 1 ? 'The ' + n + ' files are ready to copy' : 'The file is ready to copy';
  const more = !errors && !warns && notes ? notes + (notes > 1 ? ' notes' : ' note') : '';
  const state = errors ? 'is-error' : warns ? 'is-warn' : 'is-ok';
  if (!list.length) return <section className="p-bar" aria-label="Problems" data-problems><p className={'p-head ' + state}>{text}</p></section>;
  return (
    <section className="p-bar" aria-label="Problems" data-problems ref={box}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); head.current?.focus(); } }}>
      {open ? (
        <ul className="p-list" id={id}>
          {list.map((p, i) => {
            const at = p.node === null ? undefined : nodes.find((x) => x.id === p.node);
            const body = (
              <>
                <span className={'p-level p-level--' + p.level}>{LABEL[p.level]}</span>
                <span>{at ? <b>{known(at.type) ? BLOCKS[at.type].title : 'Unknown block'}: </b> : null}{p.text}</span>
              </>
            );
            return (
              <li key={i}>
                {at ? <button type="button" className="p-item" onClick={() => { setOpen(false); actions.goTo(at.id); }}>{body}</button> : <div className="p-item">{body}</div>}
              </li>
            );
          })}
        </ul>
      ) : null}
      <button type="button" className={'p-head ' + state} ref={head} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {text}{more ? <span className="p-more">{more}</span> : null}
        <Glyph name="right" />
      </button>
    </section>
  );
}
