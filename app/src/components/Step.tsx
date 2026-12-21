import type { ReactNode } from 'react';

// One numbered step of a guide. The id is the anchor the sidebar links to.
export function Step({ id, num, title, children }: { id: string; num: number; title: string; children: ReactNode }) {
  return (
    <section className="step" id={id} aria-labelledby={id + '-h'}>
      <div className="step__num" aria-hidden="true">
        {num}
      </div>
      <h2 id={id + '-h'}>
        <span className="visually-hidden">Step {num}: </span>
        {title}
      </h2>
      {children}
    </section>
  );
}
