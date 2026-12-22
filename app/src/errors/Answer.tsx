// What the page says about a log.
import type { ReactNode } from 'react';
import type { Cause, Report, ShownLine } from './explain.ts';
import { BLOCK_TITLES, GUIDE_NAMES } from './rules.ts';
import type { Rule, Use } from './rules.ts';
import { url } from '../lib/url.ts';

// Our own texts: the parts between ` marks are code.
export function Text({ children }: { children: string }) {
  return children.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

function Lines({ lines, label }: { lines: ShownLine[]; label: string }) {
  return (
    <pre className="err__lines" tabIndex={0} role="group" aria-label={label}>
      <code>
        {lines.map((l) => (
          <span className={l.hit ? 'err__line is-hit' : 'err__line'} key={l.n}>
            <span className="err__n" aria-hidden="true">{l.n}</span>
            <span>{l.text || ' '}</span>
          </span>
        ))}
      </code>
    </pre>
  );
}

// A new tab, so the log on this page is not lost.
function Out({ href, main, children }: { href: string; main?: boolean; children: ReactNode }) {
  return <a className={main ? 'err__use' : undefined} href={href} target="_blank" rel="noreferrer">{children}<span className="visually-hidden"> (new tab)</span></a>;
}

function UseLink({ use }: { use: Use }) {
  if ('guide' in use) return <Out main href={url(`guides/${use.guide}.html#${use.at}`)}>Open our {GUIDE_NAMES[use.guide]} guide</Out>;
  if ('page' in use) return <Out main href={url('check.html')}>Check your workflow file</Out>;
  return <Out main href={url('builder.html')}>Open the builder: block “{BLOCK_TITLES[use.block] ?? use.block}”</Out>;
}

function Fix({ rule, shown, line }: { rule: Rule; shown: ShownLine[]; line: number }) {
  return (
    <>
      <Lines lines={shown} label={`Log around line ${line}`} />
      <p><Text>{rule.cause}</Text></p>
      <p className="err__sub">How to fix it</p>
      <ol>
        {rule.steps.map((s) => <li key={s}><Text>{s}</Text></li>)}
      </ol>
      <p className="err__links">
        {rule.use && <UseLink use={rule.use} />}
        <Out href={rule.doc.href}>{rule.doc.label}</Out>
        {rule.source && rule.source !== rule.doc.href && <Out href={rule.source}>Where this message comes from</Out>}
      </p>
    </>
  );
}

function More({ id, title, note, causes }: { id: string; title: string; note: string; causes: Cause[] }) {
  if (!causes.length) return null;
  return (
    <section className="err__also" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <p>{note}</p>
      {causes.map((c) => (
        <details key={c.rule.id}>
          <summary><span><Text>{c.rule.title}</Text></span> <small>{c.rule.area}, line {c.line}</small></summary>
          <div className="err__more"><Fix {...c} /></div>
        </details>
      ))}
    </section>
  );
}

function Known({ report: { causes, noFailure } }: { report: Report }) {
  const [first, ...rest] = causes;
  if (!first) return null;
  // Problems from the same list do not go away with the first one.
  const same = rest.filter((c) => c.rule.list && c.rule.list === first.rule.list);
  const later = rest.filter((c) => !same.includes(c));
  return (
    <>
      {noFailure && <p className="err__maybe"><strong>We see no failed step in this log.</strong> If the run worked, you do not need to fix this.</p>}
      <article className="err__card is-error">
        <p className="err__area">{first.rule.area}, line {first.line}</p>
        <h2><Text>{first.rule.title}</Text></h2>
        <Fix {...first} />
      </article>
      <More id="err-same" title="Fix these too" note="They do not go away when you fix the first one. Fix all of them before you upload again." causes={same} />
      <More id="err-also" title="Also seen" note="These come later in the log. Some may go away when you fix the first one." causes={later} />
      <p className="err__small">We compare the log with a list of known messages. The first one we know is at the top. We cannot see your repository or your settings.</p>
    </>
  );
}

function NotKnown({ report }: { report: Report }) {
  const { errors, errorCount, last } = report;
  return (
    <article className="err__card">
      <h2>We do not know this error</h2>
      <p>None of our known messages is in this log.</p>
      {errors.length > 0 && (
        <>
          <p>{errorCount > errors.length ? `These are the first ${errors.length} of ${errorCount} lines that look like errors.` : 'These lines look like errors.'} Start with the first one.</p>
          <Lines lines={errors} label="Lines that look like errors" />
        </>
      )}
      {last.length > 0 && (
        <>
          <p>These are the last lines before the step stopped. They often say why.</p>
          <Lines lines={last} label="The last lines before the step stopped" />
        </>
      )}
      <p>If this does not help, look at the lines just before in the full log.</p>
      <p className="err__links"><Out href={url('check.html')}>Check your workflow file</Out></p>
    </article>
  );
}

function spoken(r: Report | null): string {
  if (!r || r.kind === 'empty') return '';
  if (r.kind === 'known') return 'Found: ' + r.causes[0]!.rule.title.replaceAll('`', '') + (r.causes.length > 1 ? `. ${r.causes.length - 1} more below.` : '');
  return r.kind === 'unknown' ? 'We do not know this error.' : 'We found no error in this log.';
}

export function Answer({ report, reading }: { report: Report | null; reading: boolean }) {
  // The answer to an older text must not stand next to a new one.
  if (reading) return <div className="err__card err__empty" role="status"><h2>Reading the log…</h2></div>;
  const kind = report?.kind ?? 'empty';
  return (
    <>
      <p className="visually-hidden" role="status">{spoken(report)}</p>
      {kind === 'empty' && (
        <div className="err__card err__empty">
          <h2>The answer shows here</h2>
          <p>We know common errors of npm, PyPI, crates.io, Maven Central, Go and GitHub Actions.</p>
        </div>
      )}
      {report?.kind === 'known' && <Known report={report} />}
      {report?.kind === 'unknown' && <NotKnown report={report} />}
      {kind === 'clean' && (
        <div className="err__card">
          <h2>We found no error in this log</h2>
          <p>That does not mean the run was good. Check that you copied the log of the failed job, with its last lines.</p>
        </div>
      )}
      {report?.cut && <p className="err__small">The log is very big. We read only the last 20 MB.</p>}
      {(kind === 'known' || kind === 'unknown') && <p className="err__small">We hide what looks like a token, a password or a private key in the lines above. That can miss some, so check before you share them.</p>}
    </>
  );
}
