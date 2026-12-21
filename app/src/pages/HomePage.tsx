import type { CSSProperties } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Diagram } from '../components/Diagram.tsx';
import type { DiagramName } from '../components/diagrams.ts';
import { Frame } from '../components/Frame.tsx';
import { url } from '../lib/url.ts';

type Card = { registry: DiagramName; title: string; text: string };

const CARDS: Card[] = [
  { registry: 'npm', title: 'Publish to npm', text: 'Copy four files, add one token for first releases, merge.' },
  { registry: 'pypi', title: 'Publish to PyPI', text: 'Copy four files, add a trusted publisher, merge. No token.' },
  { registry: 'maven', title: 'Publish to Maven Central', text: 'Copy the files, add four secrets, merge. CI signs and uploads.' },
  { registry: 'crates', title: 'Publish to crates.io', text: 'Copy four files, add one token for first releases, merge.' },
  { registry: 'go', title: 'Publish Go modules', text: 'Copy four files, add a VERSION file, merge. CI tags it.' },
];

const TOOLS = [
  { path: 'builder.html#start=repo', title: 'Start from a repo', text: 'Paste a GitHub link. Get blocks that fit your project.', go: 'Open the builder' },
  { path: 'check.html', title: 'Check a workflow', text: 'Paste your file. See what is risky and fix it.', go: 'Check a file' },
  { path: 'errors.html', title: 'Explain an error', text: 'Paste the log of a failed run. See what went wrong.', go: 'Paste a log' },
];

// The cards fade in one after another when the grid comes into view.
function Cards() {
  const grid = useRef<HTMLUListElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    if (!grid.current) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          watch.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    watch.observe(grid.current);
    return () => watch.disconnect();
  }, []);

  return (
    <ul className={seen ? 'cards cards--5 is-in' : 'cards cards--5'} role="list" ref={grid}>
      {CARDS.map((c, i) => (
        <li key={c.registry}>
          <a className="card" href={url(`guides/${c.registry}.html`)} style={{ '--i': i } as CSSProperties}>
            <Diagram name={c.registry} />
            <div className="card__body">
              <h3 className="card__title">{c.title}</h3>
              <p className="card__q">{c.text}</p>
              <p className="card__meta">Get the files &rarr;</p>
            </div>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function HomePage() {
  return (
    <div className="wrap home-top">
      <Frame>
        <div className="hero">
          <p className="eyebrow">CI guides for package registries</p>
          <h1>
            <span>Publish from CI.</span> <span>Copy, merge, done.</span>
          </h1>
          <p className="lead">Ready GitHub Actions files for releasing packages, plus only the clicks you need. npm, PyPI and crates.io use trusted publishing, so a normal release needs no token.</p>
        </div>
        <section className="cards-area" aria-labelledby="registries">
          <div className="grid-head">
            <h2 id="registries">Registries</h2>
            <p>{CARDS.length} available</p>
          </div>
          <Cards />
        </section>
        <section className="cards-area" aria-labelledby="tools">
          <div className="grid-head">
            <h2 id="tools">Tools</h2>
            <p>No sign-in</p>
          </div>
          <ul className="cards cards--3 is-in" role="list">
            {TOOLS.map((t) => (
              <li key={t.path}>
                <a className="card" href={url(t.path)}>
                  <div className="card__body">
                    <h3 className="card__title">{t.title}</h3>
                    <p className="card__q">{t.text}</p>
                    <p className="card__meta">{t.go} &rarr;</p>
                  </div>
                </a>
              </li>
            ))}
          </ul>
        </section>
      </Frame>
    </div>
  );
}
