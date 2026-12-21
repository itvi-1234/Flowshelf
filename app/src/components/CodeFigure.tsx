import type { HTMLAttributes } from 'react';
import { useMemo } from 'react';
import { highlightLines, markIndent } from '../lib/highlight.ts';
import { CopyButton } from './CopyButton.tsx';

export type CodeFigureProps = {
  // Text in the bar above the code: a path or a short name.
  label: string;
  // What the copy button copies, for screen readers.
  name: string;
  lang: string;
  code: string;
  // URL of the same file for download.
  download?: string;
  // Line numbers and an own scroll box, for whole files.
  file?: boolean;
};

export function CodeFigure({ label, name, lang, code, download, file, className, ...rest }: CodeFigureProps & HTMLAttributes<HTMLElement>) {
  const text = code.replace(/\n+$/, '');
  const html = useMemo(() => highlightLines(text, lang).map((l) => `<span class="ln">${markIndent(l)}</span>`).join('\n'), [text, lang]);
  const cls = ['code', file ? 'code--tall' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <figure className={cls} data-lang={lang} data-lines={file ? '' : undefined} {...rest}>
      <figcaption className="code__bar">
        <span className="code__file">{label}</span>
        <span className="code__actions">
          {download && (
            <a className="code__btn" href={download} download>
              Download
            </a>
          )}
          <CopyButton text={text} name={name} />
        </span>
      </figcaption>
      <pre tabIndex={0}>
        <code dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </figure>
  );
}
