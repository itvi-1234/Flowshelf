// The files the blocks make, beside the canvas. The lines of the selected block are marked.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { highlightLines, markIndent } from '../../lib/highlight.ts';
import type { OutFile, Span } from '../core/types.ts';
import { CopyButton } from './ActionFields.tsx';
import { useBeforeCopy } from './before-copy.tsx';
import { SetupButton } from './SetupButton.tsx';
import type { BuilderState } from './contract.ts';
import { Glyph } from './Fields.tsx';
import { useActions, useBuilder } from './useBuilder.ts';

const SIZE_KEY = 'flowshelf-builder-yaml';
const MIN_W = 280, MAX_W = 900, STEP = 24;

// At most a bit over half of the window, and 400px stay for the canvas beside the blocks list (216px).
const REST_W = 616;
function maxWidth(): number { return Math.max(MIN_W, Math.min(MAX_W, Math.round(window.innerWidth * 0.55), window.innerWidth - REST_W)); }
// Wider on a wide window, so most lines fit.
function startWidth(): number { return Math.max(420, Math.min(680, Math.round(window.innerWidth * 0.36))); }
function fitWidth(w: number): number { return Math.round(Math.min(maxWidth(), Math.max(MIN_W, w))); }

interface Size { w: number; open: boolean }
function readSize(): Size | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SIZE_KEY) ?? 'null');
    if (!v || typeof v !== 'object') return null;
    const w = 'w' in v && typeof v.w === 'number' && Number.isFinite(v.w) ? v.w : startWidth();
    return { w: fitWidth(w), open: !('open' in v) || v.open !== false };
  } catch { return null; }
}
function saveSize(s: Size): void {
  try { localStorage.setItem(SIZE_KEY, JSON.stringify(s)); } catch { /* No storage: the size is not remembered. */ }
}

const baseName = (path: string): string => path.split('/').pop() ?? path;
// The lines that run now in a preview. A block the user selects wins over it.
const pickMarks = (s: BuilderState): Span[] | undefined => s.play && !s.play.done && !s.sel ? s.play.marks : undefined;
const pickSel = (s: BuilderState): string => s.sel && 'node' in s.sel ? s.sel.node : '';
const tabId = (path: string): string => 'yaml-tab-' + path.replace(/[^A-Za-z0-9_-]/g, '-');

export function YamlPanel() {
  const actions = useActions(), { ask, dialog } = useBeforeCopy();
  const result = useBuilder((s) => s.result), chosen = useBuilder((s) => s.file), sel = useBuilder(pickSel);
  const files = result.files;
  const file = files.find((f) => f.path === chosen) ?? files.find((f) => f.main) ?? files[0];
  // Text for a file the user already has, such as pom.xml.
  const into = file?.into, what = into ? 'the text for your ' + into : 'the file';
  const marks = useBuilder(pickMarks), run = useBuilder((s) => s.play?.run ?? 0);
  const spans = sel ? result.spans[sel] : marks;
  // The run in which the user scrolled or picked a file: the panel stays there until the next Play.
  const [free, setFree] = useState(0);
  const following = !!marks && free !== run;

  const [size, setSize] = useState<Size>(() => ({ w: startWidth(), open: true }));
  const [dragging, setDragging] = useState(false);
  const [limit, setLimit] = useState(MAX_W);
  useEffect(() => {
    const s = readSize();
    if (s) setSize(s);
    const fit = (): void => { setLimit(maxWidth()); setSize((now) => { const w = fitWidth(now.w); return w === now.w ? now : { ...now, w }; }); };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const change = (next: Size): void => { setSize(next); saveSize(next); };

  // Selecting a block opens the file that holds its lines, once: another tab can still be chosen.
  const home = spans?.find((x) => x.file === file?.path)?.file ?? spans?.[0]?.file ?? '';
  const homeNow = useRef(home);
  homeNow.current = home;
  const joined = home !== '';
  useEffect(() => { if (homeNow.current && (sel || following)) actions.setFile(homeNow.current); }, [sel, joined, marks, following, actions]);

  const onTabKey = (e: KeyboardEvent): void => {
    const i = files.findIndex((f) => f === file), last = files.length - 1;
    const to = e.key === 'ArrowRight' ? (i === last ? 0 : i + 1) : e.key === 'ArrowLeft' ? (i ? i - 1 : last) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    const next = files[to];
    if (!next) return;
    e.preventDefault();
    setFree(run);
    actions.setFile(next.path);
    document.getElementById(tabId(next.path))?.focus();
  };

  const grab = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    const bar = e.currentTarget, x = e.clientX, w = size.w;
    let now = size;
    e.preventDefault();
    bar.focus({ preventScroll: true });
    bar.setPointerCapture(e.pointerId);
    setDragging(true);
    const move = (ev: globalThis.PointerEvent): void => { now = { open: true, w: fitWidth(w + x - ev.clientX) }; setSize(now); };
    const end = (): void => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('lostpointercapture', end);
      setDragging(false);
      saveSize(now);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('lostpointercapture', end);
  };
  const onBarKey = (e: KeyboardEvent): void => {
    const w = e.key === 'ArrowLeft' ? size.w + STEP : e.key === 'ArrowRight' ? size.w - STEP : e.key === 'Home' ? MIN_W : e.key === 'End' ? MAX_W : 0;
    if (!w) return;
    e.preventDefault();
    change({ ...size, w: fitWidth(w) });
  };

  const download = (f: OutFile): void => {
    const address = URL.createObjectURL(new Blob([f.text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = address;
    a.download = baseName(f.path);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(address), 1000);
  };

  return (
    <section className={'y-panel' + (size.open ? '' : ' is-closed') + (dragging ? ' is-dragging' : '')} style={{ '--y-w': size.w + 'px' } as CSSProperties} aria-label="Files" data-yaml>
      <div className="y-grip" role="separator" aria-orientation="vertical" aria-label="Width of the files panel" tabIndex={0}
        aria-valuemin={MIN_W} aria-valuemax={limit} aria-valuenow={size.w}
        onPointerDown={grab} onKeyDown={onBarKey} onDoubleClick={() => change({ ...size, w: fitWidth(startWidth()) })} />
      <div className="y-bar">
        <button type="button" className="s-icon s-icon--plain y-fold" aria-expanded={size.open} aria-label={size.open ? 'Hide the files' : 'Show the files'} title={size.open ? 'Hide' : 'Show the files'}
          onClick={() => change({ ...size, open: !size.open })}><Glyph name={size.open ? 'right' : 'left'} /></button>
        <span className="y-side" aria-hidden="true">YAML</span>
        <span className="y-path" title={file?.path}>{into ? 'Text for your ' + into : file ? file.path : 'No file yet'}</span>
        <SetupButton className="s-btn s-btn--small" />
        <CopyButton text={file?.text ?? ''} label={'Copy ' + what} disabled={!file} ask={(go) => ask(file, 'Copy', go)} next={into && 'Put it inside your ' + into + '.'} />
        <button type="button" className="s-btn s-btn--small" disabled={!file} aria-label={'Download ' + what} title={into && 'Download ' + what} onClick={() => { if (file) ask(file, 'Download', () => download(file)); }}><Glyph name="download" /><span className="y-word">Download</span></button>
        {dialog}
      </div>
      {files.length > 1 ? (
        <div className="y-tabs" role="tablist" aria-label="Files" onKeyDown={onTabKey}>
          {files.map((f) => (
            <button key={f.path} type="button" role="tab" id={tabId(f.path)} title={f.path} aria-selected={f === file} aria-controls="yaml-code" tabIndex={f === file ? 0 : -1}
              onClick={() => { setFree(run); actions.setFile(f.path); }}>{baseName(f.path)}{f.into ? <>{' '}<span className="y-into">in {f.into}</span></> : null}</button>
          ))}
        </div>
      ) : null}
      {into ? <p className="y-note" id="yaml-note">Do not add this as a file. Put the text inside your <b>{into}</b>. Its first lines say where.</p> : null}
      {file ? <Code file={file} sel={sel} spans={spans} running={!!marks} follow={!marks || following} onScroll={() => { if (marks) setFree(run); }} /> : <p className="y-none">Join blocks to Start to make a file.</p>}
    </section>
  );
}

interface CodeProps { file: OutFile; sel: string; spans: Span[] | undefined; running: boolean; follow: boolean; onScroll: () => void }
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];
function Code({ file, sel, spans, running, follow, onScroll }: CodeProps) {
  const lines = useMemo(() => highlightLines(file.text.replace(/\n$/, ''), file.lang), [file.text, file.lang]);
  const here = spans?.filter((s) => s.file === file.path) ?? [];
  const marked = here.length > 0;
  // The first range is the one to show.
  const step = running ? spans : null;
  const box = useRef<HTMLPreElement>(null);

  // The marked lines come into view when another block is selected, not while the user types.
  useEffect(() => {
    const pre = box.current;
    if (!pre) return;
    const show = (): void => {
      const all = pre.querySelectorAll<HTMLElement>('.y-line'), last = running ? here[0]! : here.reduce((a, b) => (b.to > a.to ? b : a));
      const from = all[running ? here[0]!.from : Math.min(...here.map((s) => s.from))], to = all[last.to - 1];
      if (!from || !to || !pre.clientHeight) return;
      const zero = pre.getBoundingClientRect().top - pre.scrollTop;
      const top = from.getBoundingClientRect().top - zero, bottom = to.getBoundingClientRect().bottom - zero;
      if (top >= pre.scrollTop && bottom <= pre.scrollTop + pre.clientHeight) return;
      // In the middle when it fits, else from its first line.
      pre.scrollTo({ top: Math.max(0, Math.min(top - 24, (top + bottom - pre.clientHeight) / 2)) });
    };
    if (!marked || !follow) return;
    show();
    // Again when the panel was hidden and shows now.
    let hidden = !pre.clientHeight;
    const watch = new ResizeObserver(() => { if (hidden && pre.clientHeight) show(); hidden = !pre.clientHeight; });
    watch.observe(pre);
    return () => watch.disconnect();
  }, [sel, file.path, marked, step, follow]);
  // Another file starts at its top.
  useEffect(() => { if (!marked) box.current?.scrollTo({ top: 0, left: 0 }); }, [file.path]);

  return (
    <pre className="y-code" id="yaml-code" ref={box} tabIndex={0} aria-label={file.into ? 'Text for your ' + file.into : file.path} aria-describedby={file.into ? 'yaml-note' : undefined} data-lang={file.lang}
      onWheel={onScroll} onTouchMove={onScroll} onPointerDown={onScroll} onKeyDown={(e) => { if (SCROLL_KEYS.includes(e.key)) onScroll(); }}>
      <code style={{ '--y-n': String(lines.length).length + 'ch' } as CSSProperties}>
        {lines.map((html, i) => <Line key={i} html={html} mark={!here.some((s) => i >= s.from && i < s.to) ? '' : running ? ' is-marked is-running' : ' is-marked'} />)}
      </code>
    </pre>
  );
}
// The new line is inside the line's own box, so copied text keeps its lines.
const Line = memo(function Line({ html, mark }: { html: string; mark: string }) {
  // A long line goes on below, a bit more to the right than it starts.
  const indent = Math.min(16, /^(?:<[^>]*>)?( *)/.exec(html)![1]!.length);
  const long = /\S{40,}/.test(html.replace(/<[^>]*>/g, ''));
  return <span className={'y-line' + (long ? ' is-long' : '') + mark} style={{ '--y-i': indent } as CSSProperties} dangerouslySetInnerHTML={{ __html: markIndent(html) + '\n' }} />;
});
