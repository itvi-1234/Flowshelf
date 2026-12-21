// The log of the preview run, under the canvas. While a run plays there is only a slim bar: the
// current line and the buttons to pause and step. Every line is recorded. A click on the bar opens
// the log: one line for each thing that happens, with the reason.
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useActions } from '../ui/useBuilder.ts';
import { PREVIEW_NOTE } from './plan.ts';
import type { LineKind, PlayLine } from './plan.ts';
import { usePlayer } from './player.tsx';

// Each kind has its own sign, so it never depends on colour alone. The text says the same.
const SIGN: Record<LineKind, string> = {
  info: 'M8 7v4M8 4.6v.1', run: 'M5.5 4v8l6-4z', ok: 'M4 8.5 7 11.5 12.5 5', wait: 'M3.5 8v.1M8 8v.1M12.5 8v.1',
  skip: 'M4 8h8', fail: 'm4.5 4.5 7 7m0-7-7 7', end: 'M5 13V3.5h7l-2 2.75L12 9H5',
};
const ART = { back: 'M11.5 3.5 6 8l5.5 4.5zM4 3.5v9', next: 'M4.5 3.5 10 8l-5.5 4.5zM12 3.5v9', pause: 'M5.5 3.5v9M10.5 3.5v9', play: 'M5 3v10l8-5z', fold: 'm4 6 4 4 4-4', close: 'm4 4 8 8m0-8-8 8' };

function Tool({ art, label, off, onClick }: { art: keyof typeof ART; label: string; off?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={'plog__btn is-' + art} aria-label={label} title={label} aria-disabled={off || undefined} onClick={() => { if (!off) onClick(); }}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d={ART[art]} /></svg>
    </button>
  );
}

export function PlayLog() {
  const p = usePlayer(), actions = useActions();
  const [shut, setShut] = useState(true);
  const list = useRef<HTMLOListElement>(null);
  const here = p.frames[p.at], many = p.frames.length > 1;

  // The newest lines are in view.
  useEffect(() => {
    const box = list.current, first = box?.querySelector<HTMLElement>('.is-new');
    if (!box || !first) return;
    const last = box.lastElementChild as HTMLElement, low = last.offsetTop + last.offsetHeight + 8 - box.clientHeight;
    box.scrollTop = Math.min(first.offsetTop - 4, Math.max(0, low));
  }, [here, shut]);
  // The open log takes some room from the canvas: the running block stays in view.
  const show = p.show;
  useEffect(() => { show(); }, [shut]);
  if (!here) return null;

  const failed = Object.values(here.status).includes('fail'), off = Object.values(here.status).every((s) => s === 'skip');
  const tone = !here.done ? 'run' : failed ? 'fail' : off ? 'skip' : 'ok';
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !shut) {
      e.preventDefault();
      setShut(true);
      e.currentTarget.querySelector<HTMLElement>('.plog__now')?.focus();
      return;
    }
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by || e.altKey || e.ctrlKey || e.metaKey || !many) return;
    e.preventDefault();
    p.step(by as 1 | -1);
  };
  const go = (node: string): void => { p.pause(); actions.goTo(node); };
  return (
    <section className={'plog is-' + tone + (here.done ? ' is-done' : '')} aria-label="Preview log" data-play-log="" onKeyDown={onKey}>
      <div className="plog__top">
        {many ? (
          <div className="plog__tools" role="group" aria-label="Preview steps">
            <Tool art="back" label="One step back (left arrow)" off={p.at === 0} onClick={() => p.step(-1)} />
            {p.still ? null : <Tool art={p.playing ? 'pause' : 'play'} label={p.playing ? 'Pause' : 'Go on'} off={here.done} onClick={p.playing ? p.pause : p.resume} />}
            <Tool art="next" label="One step forward (right arrow)" off={here.done} onClick={() => p.step(1)} />
          </div>
        ) : null}
        <button type="button" className={'plog__now' + (shut ? ' is-shut' : '')} aria-expanded={!shut} title={shut ? 'Open the log' : 'Close the log'} onClick={() => setShut(!shut)}>
          <span className="plog__tag">Preview</span><b>{here.text}</b><span className="plog__note">{PREVIEW_NOTE}</span>
          <span className="plog__open">{shut ? 'Open log' : 'Close log'}<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d={ART.fold} /></svg></span>
        </button>
        {many ? <span className="plog__n">{p.at + 1}<span aria-hidden="true">/</span><span className="sr-only"> of </span>{p.frames.length}</span> : null}
        <Tool art="close" label="Clear the preview" onClick={() => { p.stop(); document.querySelector<HTMLElement>('[data-play]')?.focus(); }} />
      </div>
      {shut ? null : (
        <ol className="plog__list" ref={list} tabIndex={-1}>
          {p.frames.slice(0, p.at + 1).map((f, i) => f.lines.map((line, k) => (
            <li key={i + '.' + k} className={'plog__line is-' + line.kind + (i === p.at ? ' is-new' : '')} aria-current={i === p.at && k === 0 ? 'step' : undefined}><Line line={line} onGo={go} /></li>
          )))}
        </ol>
      )}
    </section>
  );
}

function Line({ line, onGo }: { line: PlayLine; onGo: (node: string) => void }) {
  const body = (
    <>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d={SIGN[line.kind]} /></svg>
      <span>{line.parts.map((x, i) => (typeof x === 'string' ? x : <code key={i}>{x.code}</code>))}</span>
    </>
  );
  const { node } = line;
  return node === null ? <div className="plog__item">{body}</div> : <button type="button" className="plog__item" title="Show this block" onClick={() => onGo(node)}>{body}</button>;
}
