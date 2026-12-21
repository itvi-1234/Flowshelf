import { useMemo } from 'react';
import { highlightLines, markIndent } from '../../lib/highlight.ts';

export interface CodeBoxProps {
  code: string;
  lang: string;
  // Show at most this many lines, then say how many more there are.
  maxLines?: number;
  // The file name above the code.
  file?: string;
  // What a screen reader calls the code. With it, the code can be focused and scrolled by keyboard.
  label?: string;
}

export function CodeBox({ code, lang, maxLines, file, label }: CodeBoxProps) {
  const { html, more } = useMemo(() => {
    const all = highlightLines(code.replace(/\n+$/, ''), lang);
    // One line more is shown as it is: "+ 1 more line" would take the same room.
    const cut = maxLines && all.length > maxLines + 1 ? all.slice(0, maxLines) : all;
    return { html: cut.map((l) => '<span class="ln">' + markIndent(l) + '</span>').join('\n'), more: all.length - cut.length };
  }, [code, lang, maxLines]);
  return (
    <div className="bcode" data-lang={lang}>
      {file ? <p className="bcode__file">{file}</p> : null}
      <pre tabIndex={label ? 0 : undefined} role={label ? 'region' : undefined} aria-label={label}>
        <code dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
      {more ? <p className="bcode__more">+ {more} more lines</p> : null}
    </div>
  );
}
