import type { ClipboardEvent, DragEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Answer, Text } from '../errors/Answer.tsx';
import { MAX_LOG } from '../errors/clean.ts';
import { EXAMPLES } from '../errors/examples.ts';
import { explain } from '../errors/explain.ts';
import { RULES } from '../errors/rules.ts';
import type { Report } from '../errors/explain.ts';
import '../styles/errors.css';

// A text box gets slow with a bigger text, so the box then shows only the end of the log.
const MAX_IN_BOX = 200_000;
// Bigger files are not read at all.
const MAX_FILE = 100_000_000;

const size = (n: number): string => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1000)) + ' KB');

// The errors this page knows, by registry. The list is in the page on disk, so search engines can read it.
const AREAS = [...new Set(RULES.map((r) => r.area))];
const KNOWN = AREAS.map((area) => ({ area, rules: RULES.filter((r) => r.area === area) }));

function Known() {
  return (
    <section className="err__known" aria-labelledby="err-known">
      <h2 id="err-known">Errors this page knows</h2>
      <p>{RULES.length} errors of publish runs on GitHub Actions, each with its cause and how to fix it.</p>
      {KNOWN.map((k) => (
        <details key={k.area}>
          <summary>{k.area} ({k.rules.length})</summary>
          <ul>{k.rules.map((r) => <li key={r.id}><Text>{r.title}</Text></li>)}</ul>
        </details>
      ))}
    </section>
  );
}

export function ErrorsPage() {
  const box = useRef<HTMLTextAreaElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  // Counts the texts that came in, so a slow file does not write over a newer text.
  const turn = useRef(0);
  const [report, setReport] = useState<Report | null>(null);
  const [reading, setReading] = useState(false);
  // How the log came in, when the box does not show all of it, or could not be read.
  const [note, setNote] = useState('');

  useEffect(() => () => clearTimeout(timer.current), []);

  function read(text: string, jump: boolean) {
    clearTimeout(timer.current);
    setReport(text.trim() ? explain(text) : null);
    setReading(false);
    // On a small screen the answer is below the box, out of sight.
    if (jump) requestAnimationFrame(() => {
      const top = answer.current?.getBoundingClientRect().top ?? 0;
      if (top > window.innerHeight * 0.75) answer.current?.scrollIntoView({ block: 'start' });
    });
  }

  function put(text: string) {
    turn.current++;
    clearTimeout(timer.current);
    const big = text.length > MAX_IN_BOX;
    if (box.current) {
      box.current.value = big ? text.slice(text.indexOf('\n', text.length - MAX_IN_BOX) + 1) : text;
      box.current.scrollTop = box.current.scrollHeight;
    }
    setNote(big ? `This log is big (${size(text.length)}). The box shows only its end.${text.length > MAX_LOG ? '' : ' We read all of it.'}` : '');
    if (!big) return read(text, true);
    // A big log takes a moment. The page shows first that it reads.
    setReading(true);
    timer.current = window.setTimeout(() => read(text, true), 50);
  }

  function typed() {
    turn.current++;
    clearTimeout(timer.current);
    setReading(!!box.current?.value.trim());
    timer.current = window.setTimeout(() => { setNote(''); read(box.current?.value ?? '', false); }, 300);
  }

  function pasted(e: ClipboardEvent<HTMLTextAreaElement>) {
    const text = e.clipboardData.getData('text');
    const el = e.currentTarget;
    const all = el.selectionStart === 0 && el.selectionEnd === el.value.length;
    // A small paste into other text is left to the browser, so undo works.
    if (!text || (!all && text.length <= MAX_IN_BOX)) return;
    e.preventDefault();
    put(text);
  }

  async function open(file: File | undefined) {
    if (!file) return;
    if (/\.(?:zip|gz)$/i.test(file.name)) return setNote('This is an archive. Unpack it first, then open the text file of the failed job.');
    if (file.size > MAX_FILE) return setNote(`This file is too big (${size(file.size)}). Copy only the end of the log.`);
    clearTimeout(timer.current);
    const mine = ++turn.current;
    setNote('');
    setReading(true);
    try {
      const text = await file.text();
      if (mine === turn.current) put(text);
    } catch {
      if (mine !== turn.current) return;
      setReading(false);
      setNote('Your browser could not read this file.');
    }
  }

  function dropped(e: DragEvent) {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    void open(e.dataTransfer.files[0]);
  }

  function clear() {
    turn.current++;
    clearTimeout(timer.current);
    setReading(false);
    if (box.current) box.current.value = '';
    setNote('');
    setReport(null);
    box.current?.focus();
  }

  return (
    <div className="wrap err">
      <header className="err__head">
        <h1>Explain a publish error</h1>
        <p className="lead">Paste the log of a failed GitHub Actions run. You see what went wrong and how to fix it.</p>
      </header>
      <div className="err__cols">
        <section className="err__in" aria-label="Your log" onDragOver={(e) => e.preventDefault()} onDrop={dropped}>
          <div className="err__bar">
            <label htmlFor="err-log">Log</label>
            <span className="err__actions">
              <label className="err__btn err__file">
                Open a file
                <input type="file" accept=".txt,.log,text/plain" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
              <button className="err__btn" type="button" onClick={clear}>Clear</button>
            </span>
          </div>
          <textarea
            id="err-log" ref={box} className="err__box" wrap="off" spellCheck={false} autoComplete="off" autoCapitalize="off" autoCorrect="off"
            placeholder="Paste the log here" aria-describedby="err-private" onChange={typed} onPaste={pasted}
          />
          {note && <p className="err__note" role="status">{note}</p>}
          <p className="err__private" id="err-private">The log stays in your browser. We do not send it or save it.</p>
          <div className="err__try">
            <span id="err-try">Try an example:</span>
            <ul role="list" aria-labelledby="err-try">
              {EXAMPLES.map((x) => (
                <li key={x.id}><button className="err__btn" type="button" onClick={() => put(x.text)}>{x.label}</button></li>
              ))}
            </ul>
          </div>
          <details className="err__how">
            <summary>Where is my log?</summary>
            <ol>
              <li>On GitHub open your repository, then <strong>Actions</strong>, then the failed run.</li>
              <li>Open the job with the red cross.</li>
              <li>Open the menu with the gear and choose <strong>View raw logs</strong>.</li>
              <li>Select all, copy, and paste it here.</li>
            </ol>
          </details>
        </section>
        <div className="err__out" ref={answer}>
          <Answer report={report} reading={reading} />
        </div>
      </div>
      <Known />
    </div>
  );
}
