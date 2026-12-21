// The health check page: the workflow on the left, its problems on the right.
import { useEffect, useRef, useState } from 'react';
import type { ClipboardEvent } from 'react';
import { copyText } from '../lib/copy.ts';
import { url } from '../lib/url.ts';
import { fixOne, fixSafe } from './apply.ts';
import { createLookup } from './fixes.ts';
import { getFile, isLink, readLink } from './link.ts';
import { loadYaml, readWorkflow, tidy } from './parse.ts';
import type { Yaml } from './parse.ts';
import { checkWorkflow, RULES } from './rules.ts';
import type { Finding, Report, Severity } from './rules.ts';
import type { Blocks } from './to-graph.ts';
import '../styles/check.css';

const LEVEL: Readonly<Record<Severity, string>> = { high: 'High', medium: 'Medium', low: 'Low' };
const LINE_H = 24, SHOWN = 60, KEEP = 50, BIG = 50_000;
const EXAMPLE = `name: Release
on:
  push:
    branches: [main]
  issues:
    types: [opened]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@main
      - run: npm ci
      - run: npm test

  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@main
      - run: echo "New issue - \${{ github.event.issue.title }}"
      - run: npm publish
        env:
          NODE_AUTH_TOKEN: \${{ secrets.NPM_TOKEN }}
`;

const net = (address: string, init?: RequestInit): Promise<Response> => fetch(address, init);
// Kept for the visit, so the same action is looked up once.
const lookup = createLookup(net);
const some = (n: number, one: string, more: string): string => n + ' ' + (n === 1 ? one : more);

interface Opened extends Blocks { href: string }

export function CheckApp() {
  const [text, setText] = useState(''), [past, setPast] = useState<string[]>([]);
  const [yaml, setYaml] = useState<Yaml | null>(null), [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(''), [said, setSaid] = useState<{ text: string; bad?: boolean }>({ text: '' });
  const [opened, setOpened] = useState<Opened | null>(null);
  const box = useRef<HTMLTextAreaElement>(null), gutter = useRef<HTMLDivElement>(null), results = useRef<HTMLHeadingElement>(null);
  // The text now, for answers that come later. typed: the last change came from the keyboard.
  const now = useRef(''), typed = useRef(false), soon = useRef(false), file = useRef('');
  const link = isLink(text), fresh = report?.text === text && !link ? report : null, shown = link || !text.trim() ? null : report;

  // Changes by a button are one step for Undo; so is all typing between two of them.
  const change = (next: string, byHand = false): void => {
    if (next === now.current) return;
    const before = now.current;
    if (!byHand || !typed.current) setPast((p) => [...p.slice(-KEEP + 1), before]);
    typed.current = byHand;
    soon.current = !byHand;
    now.current = next;
    setText(next);
    setOpened(null);
    if (byHand) setSaid({ text: '' });
  };
  const undo = (): void => {
    const last = past.at(-1);
    if (last === undefined) return;
    setPast(past.slice(0, -1));
    typed.current = false;
    soon.current = true;
    now.current = last;
    setText(last);
    setOpened(null);
    setSaid({ text: 'Undone.' });
  };

  const has = !!text.trim();
  useEffect(() => {
    if (!has || yaml) return;
    let on = true;
    loadYaml().then((y) => { if (on) setYaml(() => y); }, () => { if (on) setSaid({ text: 'The checker could not be loaded. Reload the page.', bad: true }); });
    return () => { on = false; };
  }, [has, yaml]);
  useEffect(() => {
    if (!yaml || !text.trim() || isLink(text)) { setReport(null); return; }
    const timer = setTimeout(() => setReport(checkWorkflow(yaml, text)), soon.current ? 0 : text.length > BIG ? 700 : 250);
    return () => clearTimeout(timer);
  }, [yaml, text]);
  // A pressed Fix button goes away: keep the keyboard near.
  useEffect(() => { if (report && document.activeElement === document.body && soon.current) results.current?.focus({ preventScroll: true }); }, [report]);

  // The buttons are off while one of them works, and a button that is off loses the focus.
  const pressed = useRef<Element | null>(null);
  const start = (what: string): void => { pressed.current = document.activeElement; setBusy(what); };
  useEffect(() => {
    const el = pressed.current;
    if (busy || !el) return;
    pressed.current = null;
    if (el instanceof HTMLButtonElement && el.isConnected && document.activeElement === document.body) el.focus({ preventScroll: true });
  }, [busy]);

  const get = async (from: string): Promise<void> => {
    const at = readLink(from);
    if ('why' in at) { setSaid({ text: at.why, bad: true }); return; }
    start('get');
    setSaid({ text: 'Getting the file ...' });
    const got = await getFile(at, net);
    setBusy('');
    if (now.current !== from) return;
    if ('why' in got) { setSaid({ text: got.why, bad: true }); return; }
    file.current = at.name;
    change(tidy(got.text));
    setSaid({ text: 'Got ' + at.name + '.' });
    box.current?.setSelectionRange(0, 0);
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const all = e.clipboardData.getData('text'), t = all.trim(), el = e.currentTarget;
    // Browsers take seconds to paste a big text into a box: put it there ourselves.
    if (all.length > BIG && el.selectionStart === 0 && el.selectionEnd === el.value.length) { e.preventDefault(); change(tidy(all)); setSaid({ text: '' }); return; }
    // A link on its own, in an empty box or in the place of all of its text.
    if (!isLink(t) || el.value.slice(0, el.selectionStart).trim() || el.value.slice(el.selectionEnd).trim()) return;
    e.preventDefault();
    change(t, true);
    void get(t);
  };

  const goTo = (from: number, to: number, line: number): void => {
    const el = box.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(from, Math.min(to, from + 5000));
    el.scrollTop = Math.max(0, (line - 1) * LINE_H - el.clientHeight / 3);
    el.scrollLeft = 0;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight - 80) el.scrollIntoView({ block: 'start' });
  };

  const press = async (f: Finding): Promise<void> => {
    if (!f.fix || busy) return;
    const before = now.current;
    start(f.key);
    setSaid({ text: f.fix.pin ? 'Looking up the commit ...' : '' });
    const r = await fixOne(before, f.fix, lookup);
    setBusy('');
    if ('why' in r) { setSaid({ text: r.why, bad: true }); return; }
    if (now.current !== before) { setSaid({ text: 'The text changed in the meantime. Press Fix again.', bad: true }); return; }
    change(r.text);
    setSaid({ text: 'Changed ' + (r.lines.length > 1 ? 'lines ' : 'line ') + r.lines.slice(0, 5).join(', ') + (r.lines.length > 5 ? ' and more' : '') + '.' + (f.fix.note ? ' ' + f.fix.note : '') });
  };
  const pressAll = async (): Promise<void> => {
    if (!yaml || busy) return;
    const before = now.current;
    start('all');
    setSaid({ text: 'Fixing ...' });
    const r = await fixSafe(yaml, before, lookup);
    setBusy('');
    if (now.current !== before) { setSaid({ text: 'The text changed in the meantime. Press the button again.', bad: true }); return; }
    change(r.text);
    setSaid({ text: (r.done ? some(r.done, 'problem', 'problems') + ' fixed.' : 'Nothing was changed.') + (r.left.length ? ' ' + r.left.slice(0, 3).join(' ') : ''), bad: r.left.length > 0 });
  };
  const copy = async (): Promise<void> => { setSaid(await copyText(now.current) ? { text: 'Copied.' } : { text: 'Copy failed. Select the text and copy it by hand.', bad: true }); };
  const example = (): void => { file.current = ''; change(EXAMPLE); setSaid({ text: '' }); };

  const openBlocks = async (): Promise<void> => {
    if (!yaml || busy) return;
    const before = now.current;
    start('blocks');
    try {
      const [{ builder }, { toBlocks }, share] = await Promise.all([import('../builder/core/builder.ts'), import('./to-graph.ts'), import('../builder/share/share-link.ts')]);
      const made = toBlocks(yaml, readWorkflow(yaml, before), builder, file.current), packed = made.graph ? await share.encodeFlow(made.graph) : '';
      if (now.current === before) setOpened({ ...made, href: packed && share.flowUrl(packed) });
    } catch { setSaid({ text: 'The builder could not be loaded. Reload the page.', bad: true }); }
    setBusy('');
  };

  // The most serious problem of each line: the list has those first.
  const marks = new Map<number, Severity>();
  for (const f of fresh?.findings ?? []) if (!marks.has(f.line)) marks.set(f.line, f.severity);
  const lines = text.split('\n').length, safe = fresh?.findings.filter((f) => f.fix?.safe).length ?? 0;
  return (
    <div className="wrap ck">
      <header className="ck__head">
        <h1>Check a workflow</h1>
        <p className="lead">Paste a GitHub Actions file and see what is risky in it. The text stays in your browser. Only names of actions go to GitHub, when you press Fix.</p>
      </header>
      <div className="ck__grid">
        <section className="ck__left" aria-label="Your workflow">
          <div className="ck__bar">
            <label htmlFor="ck-text">Your workflow</label>
            <div className="ck__tools">
              {has ? <button type="button" className="ck-btn" onClick={() => void copy()}>Copy</button> : <button type="button" className="ck-btn" onClick={example}>Show an example</button>}
              <button type="button" className="ck-btn" disabled={!past.length || !!busy} onClick={undo}>Undo</button>
            </div>
          </div>
          <div className="ck__edit">
            <div className="ck__nums" aria-hidden="true">
              <div ref={gutter}>
                {[...marks].map(([line, level]) => <i key={line} className={'ck__mark ck__mark--' + level} style={{ top: (line - 1) * LINE_H }} />)}
                <pre>{Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
              </div>
            </div>
            <textarea id="ck-text" ref={box} value={text} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off"
              placeholder={'Paste the text of a file from .github/workflows,\nor a link to it on github.com.'}
              onChange={(e) => change(tidy(e.target.value), true)} onPaste={onPaste}
              onScroll={(e) => { if (gutter.current) gutter.current.style.transform = 'translateY(' + -e.currentTarget.scrollTop + 'px)'; }} />
          </div>
        </section>

        <section className="ck__right" aria-label="Result">
          <p className={'ck__said' + (said.bad ? ' is-bad' : '')} role="status">{said.text}</p>
          {link ? <button type="button" className="ck-btn ck-btn--main" disabled={!!busy} onClick={() => void get(text)}>Get this file</button>
            : shown ? (
              <>
                <h2 ref={results} tabIndex={-1}>{title(shown)}</h2>
                {shown.unreadable && !shown.tooBig ? <p className="ck__small">The other checks run when the file can be read.</p> : null}
                {!shown.unreadable ? (
                  <div className="ck__do">
                    {safe ? <button type="button" className="ck-btn ck-btn--main" disabled={!!busy} onClick={() => void pressAll()}>Fix all safe ones ({safe})</button> : null}
                    <button type="button" className="ck-btn" disabled={!!busy || !fresh} aria-expanded={!!opened} onClick={() => (opened ? setOpened(null) : void openBlocks())}>Open as blocks</button>
                  </div>
                ) : null}
                {opened ? <OpenedPanel opened={opened} goTo={(line) => { const at = lineAt(text, line); goTo(at.from, at.to, line); }} /> : null}
                <Findings key={shown.unreadable ? 'no' : 'yes'} report={shown} busy={busy} stale={!fresh} goTo={goTo} press={(f) => void press(f)} />
                {!shown.unreadable && !shown.findings.length ? <p className="ck__small">That does not mean the file is safe. These checks look for known mistakes, and only in this file.</p> : null}
                {shown.unsure.length ? (
                  <div className="ck__unsure">
                    <h3>Look at this yourself</h3>
                    <ul>{shown.unsure.slice(0, 20).map((u) => <li key={u}>{u}</li>)}</ul>
                    {shown.unsure.length > 20 ? <p>And {shown.unsure.length - 20} more.</p> : null}
                  </div>
                ) : null}
                {shown.notes.map((n) => <p key={n} className="ck__small">{n}</p>)}
                <Looked open={!shown.findings.length} />
              </>
            ) : has && !said.bad ? <p className="ck__small">Checking ...</p> : <Looked open />}
        </section>
      </div>
    </div>
  );
}

function title(r: Report): string {
  if (r.unreadable) return r.tooBig ? 'This file is too big to check here' : 'This file cannot be read';
  const n = r.findings.length + r.more;
  return n ? some(n, 'problem', 'problems') + ' found' : r.unsure.length ? 'No problem found, but not everything could be checked' : 'No problem found by these ' + RULES.length + ' checks';
}
function lineAt(text: string, line: number): { from: number; to: number } {
  let from = 0;
  for (let i = 1; i < line; i++) { const at = text.indexOf('\n', from); if (at < 0) break; from = at + 1; }
  const to = text.indexOf('\n', from);
  return { from, to: to < 0 ? text.length : to };
}

function Findings({ report, busy, stale, goTo, press }: { report: Report; busy: string; stale: boolean; goTo: (from: number, to: number, line: number) => void; press: (f: Finding) => void }) {
  const [all, setAll] = useState(false), list = all ? report.findings : report.findings.slice(0, SHOWN), hidden = report.findings.length - list.length;
  if (!report.findings.length) return null;
  return (
    <>
      <ul className="ck__list" role="list">
        {list.map((f) => (
          <li key={f.key} className={'ck-item ck-item--' + f.severity}>
            <div className="ck-item__top">
              <span className={'ck-tag ck-tag--' + f.severity}>{LEVEL[f.severity]}</span>
              <button type="button" className="ck-line" onClick={() => goTo(f.from, f.to, f.line)} disabled={stale}>Line {f.line}</button>
            </div>
            <h3>{f.title}</h3>
            <p>{f.why}</p>
            {f.how ? <p className="ck-item__how">{f.how}{f.guide ? <> <a href={url(f.guide)} target="_blank" rel="noopener">See the guide<span className="visually-hidden"> (new tab)</span></a>.</> : null}</p> : null}
            {f.fix?.note ? <p className="ck-item__note">{f.fix.note}</p> : null}
            {f.fix ? (
              <button type="button" className="ck-btn ck-item__fix" disabled={!!busy || stale} aria-label={'Fix line ' + f.line + ': ' + f.fix.label} onClick={() => press(f)}>
                {busy === f.key ? 'Fixing ...' : 'Fix: ' + f.fix.label.charAt(0).toLowerCase() + f.fix.label.slice(1)}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {hidden ? <button type="button" className="ck-btn" onClick={() => setAll(true)}>Show {hidden} more</button> : null}
      {report.more ? <p className="ck__small">{some(report.more, 'more problem is', 'more problems are')} not in this list. Fix some first.</p> : null}
    </>
  );
}

function Looked({ open }: { open: boolean }) {
  return (
    <details className="ck__looked" open={open}>
      <summary>What is looked at ({RULES.length} checks)</summary>
      <ul>{RULES.map((r) => <li key={r.id}>{r.looks}</li>)}</ul>
      <p>This is not a full audit. The page reads only this file. It does not look inside the actions, your scripts or the settings of your repo.</p>
    </details>
  );
}

function OpenedPanel({ opened, goTo }: { opened: Opened; goTo: (line: number) => void }) {
  const { graph, lost, changes, href } = opened;
  return (
    <div className="ck__open">
      <h3>{!lost.length ? 'The whole file fits in blocks' : graph ? 'Not everything fits in blocks' : 'This file does not fit in blocks'}</h3>
      {lost.length ? (
        <>
          <p>The builder cannot hold:</p>
          <ul>{lost.slice(0, 100).map((l) => <li key={l.text}>{l.text} <button type="button" className="ck-line" onClick={() => goTo(l.line)}>Line {l.line}</button></li>)}</ul>
          {lost.length > 100 ? <p>And {lost.length - 100} more.</p> : null}
        </>
      ) : null}
      {graph && changes.length ? <><p>A little different in the blocks:</p><ul>{changes.map((c) => <li key={c}>{c}</li>)}</ul></> : null}
      {href ? <a className="ck-btn ck-btn--main" href={href} target="_blank" rel="noopener">{lost.length ? 'Open the parts that fit' : 'Open in the builder'}<span className="visually-hidden"> (new tab)</span></a>
        : graph ? <p>The blocks are too big for a link.</p> : null}
    </div>
  );
}
