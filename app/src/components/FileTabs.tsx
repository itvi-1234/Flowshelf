import type { KeyboardEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { url } from '../lib/url.ts';
import { CodeFigure } from './CodeFigure.tsx';

export type GuideFile = {
  // Used in the ids: tab-<id> and panel-<id>.
  id: string;
  // Text of the tab. The name of the file when left out.
  tab?: string;
  // Path below guides/, for the download link.
  source: string;
  // Where the file goes in the user's repository.
  label: string;
  lang: string;
  code: string;
};

const GAP = 14;

// One tab per file. Arrow keys, Home and End move between tabs.
export function FileTabs({ files }: { files: GuideFile[] }) {
  const [open, setOpen] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  // On a narrow screen the bar scrolls sideways: keep the selected tab in view.
  useEffect(() => {
    const box = list.current;
    const tab = box?.querySelector('[aria-selected="true"]');
    if (!box || !tab || box.scrollWidth <= box.clientWidth) return;
    const t = tab.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (t.left < b.left + GAP) box.scrollLeft -= b.left + GAP - t.left;
    else if (t.right > b.right - 2 * GAP) box.scrollLeft += t.right - (b.right - 2 * GAP);
  }, [open]);

  function onKeyDown(e: KeyboardEvent, i: number) {
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: files.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const to = (next + files.length) % files.length;
    setOpen(to);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus({ preventScroll: true });
  }

  const name = (f: GuideFile) => f.tab ?? f.source.slice(f.source.lastIndexOf('/') + 1);

  return (
    <div className="filetabs">
      <div className="filetabs__list" role="tablist" aria-label="Files" ref={list}>
        <div className="goo" aria-hidden="true">
          {files.map((f, i) => (
            <span key={f.id} className={'goo__part' + (i === open ? ' is-on' : '')} data-label={name(f)} />
          ))}
        </div>
        {files.map((f, i) => (
          <button
            key={f.id}
            className="filetabs__tab"
            type="button"
            role="tab"
            id={'tab-' + f.id}
            aria-controls={'panel-' + f.id}
            aria-selected={i === open}
            tabIndex={i === open ? 0 : -1}
            onClick={() => setOpen(i)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {name(f)}
          </button>
        ))}
      </div>
      {/* Blurs the shapes and then sharpens the edge again, so shapes close to each other melt together. */}
      <svg className="filetabs__defs" aria-hidden="true" focusable="false">
        <filter id="filetabs-goo" x="-5%" y="-25%" width="110%" height="150%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="4" result="blur" />
          <feColorMatrix in="blur" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" result="goo" />
          <feMerge>
            <feMergeNode in="goo" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </svg>
      {files.map((f, i) => (
        <CodeFigure
          key={f.id}
          className={i === open ? 'is-open' : undefined}
          role="tabpanel"
          id={'panel-' + f.id}
          aria-labelledby={'tab-' + f.id}
          label={f.label}
          name={name(f)}
          lang={f.lang}
          code={f.code}
          download={url('guides/' + f.source)}
          file
        />
      ))}
    </div>
  );
}
