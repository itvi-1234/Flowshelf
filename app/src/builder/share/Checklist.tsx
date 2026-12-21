// The setup checklist: what to set on GitHub and on the registry for the workflow on the canvas.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { parseRepo } from '../../lib/repo.ts';
import { PUBLISH } from '../core/builder.ts';
import { useBeforeCopy } from '../ui/before-copy.tsx';
import type { BeforeCopy } from '../ui/before-copy.tsx';
import { Icon } from '../ui/Icon.tsx';
import { useBuilder } from '../ui/useBuilder.ts';
import { makeChecklist, readTicks, saveTicks } from './checklist.ts';
import type { CheckItem, TickStorage } from './checklist.ts';
import { Copy, RepoField, useRepoName } from './parts.tsx';
import '../../styles/share.css';

function storage(): TickStorage | null { try { return window.localStorage; } catch { return null; } }

export function Checklist({ onClose }: { onClose: () => void }) {
  const graph = useBuilder((s) => s.graph), result = useBuilder((s) => s.result), saved = useRepoName();
  const [bad, setBad] = useState(false), name = bad ? '' : saved;
  const box = useRef<HTMLDialogElement>(null), id = useId(), before = useBeforeCopy();
  const { items, notes } = useMemo(() => makeChecklist(graph, result, parseRepo(name), PUBLISH), [graph, result, name]);
  const [ticks, setTicks] = useState<{ name: string; ids: string[] }>(() => ({ name, ids: readTicks(storage(), name) }));
  const ids = ticks.name === name ? ticks.ids : readTicks(storage(), name);
  const done = items.filter((i) => ids.includes(i.id)).length;
  useEffect(() => { const d = box.current; if (d && !d.open) d.showModal(); }, []);
  const tick = (item: string, on: boolean) => {
    const next = ids.filter((x) => x !== item).concat(on ? [item] : []);
    saveTicks(storage(), name, next);
    setTicks({ name, ids: next });
  };
  return (
    <dialog className="sh-dialog" ref={box} aria-labelledby={id} data-checklist="" onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) box.current?.close(); }}>
      <div className="sh-dialog__in">
        <header className="sh-dialog__top">
          <div>
            <h2 className="s-title" id={id}>Setup checklist</h2>
            {items.length ? <p className="sh-help" aria-live="polite">{done} of {items.length} done. The ticks are yours: we cannot see your settings.</p> : null}
          </div>
          <button className="s-icon" type="button" aria-label="Close" title="Close" onClick={() => box.current?.close()}><Icon name="close" /></button>
        </header>
        <div className="sh-dialog__body">
          {!result.files.length ? <p>There is no file yet. Fix the problems of your blocks first.</p>
            : !items.length ? <p data-checklist-none=""><strong>{notes.length ? 'We found nothing to set up.' : 'Nothing to set up.'}</strong> The file names no secrets and needs no other files. Just add it to your repo.</p>
              : <RepoField help="Fills in the values below. The ticks are kept in this browser for each repo." onBad={setBad} />}
          {items.length ? (
            <ol className="sh-items">
              {items.map((item) => <Item key={item.id} item={item} ask={before.ask} done={ids.includes(item.id)} onTick={(on) => tick(item.id, on)} />)}
            </ol>
          ) : null}
          {notes.length ? <ul className="sh-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
        </div>
      </div>
      {before.dialog}
    </dialog>
  );
}

function Item({ item, ask, done, onTick }: { item: CheckItem; ask: BeforeCopy['ask']; done: boolean; onTick: (on: boolean) => void }) {
  const id = useId();
  return (
    <li className={'sh-item' + (done ? ' is-done' : '')} data-check={item.id.split(':')[0]}>
      <label className="sh-item__head" htmlFor={id}>
        <input id={id} type="checkbox" checked={done} onChange={(e) => onTick(e.target.checked)} />
        <span>{item.title}</span>
      </label>
      <div className="sh-item__body">
        {item.why ? <p>{item.why}</p> : null}
        {item.steps ? <ol className="sh-steps">{item.steps.map((s) => <li key={s}>{s}</li>)}</ol> : null}
        {item.fields?.length ? (
          <dl className="sh-values">
            {item.fields.map((f) => (
              <div key={f.label + f.value}>
                <dt>{f.label}</dt>
                <dd>{f.value ? <><code>{f.value}</code><Copy text={f.value} name={f.label} /></> : null}{f.hint ? <span className="sh-help">{f.hint}</span> : null}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {item.files ? <ul className="sh-files">{item.files.map((f) => <li key={f.path}><code>{f.path}</code><Copy text={f.text} name={f.path} ask={(go) => ask(f, 'Copy', go)} /></li>)}</ul> : null}
        {item.links?.length ? <p className="sh-links">{item.links.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</p> : null}
      </div>
    </li>
  );
}
