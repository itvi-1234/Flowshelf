import type { ReactNode } from 'react';

const ICONS = {
  pullRequest: (
    <>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M6 8.5v7M18 15.5V10a3 3 0 0 0-3-3h-4M13 4.5 10.5 7 13 9.5" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="4" width="18" height="15" rx="3" />
      <path d="M7 9h10M7 13h6" />
    </>
  ),
  merge: (
    <>
      <circle cx="6" cy="5" r="2.5" />
      <circle cx="6" cy="19" r="2.5" />
      <circle cx="18" cy="12" r="2.5" />
      <path d="M6 7.5v9M6 7.5c0 4 4 4.5 9.5 4.5" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="12" r="3.5" />
      <path d="M11.5 12H21M17 12v3M20 12v3" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  package: <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5" />,
  tag: (
    <>
      <path d="M3.5 4.5v6.3l9.7 9.7 7.3-7.3-9.7-9.7H4.5a1 1 0 0 0-1 1z" />
      <circle cx="8" cy="8" r="1.5" />
    </>
  ),
  button: (
    <>
      <rect x="3" y="7" width="18" height="10" rx="3" />
      <path d="M9 12h6" />
    </>
  ),
};

export type FlowNode = { icon: keyof typeof ICONS; who: 'You' | 'CI'; title: string; note: ReactNode };
export type FlowBranch = { title: string; nodes: FlowNode[] };

function Node({ icon, who, title, note }: FlowNode) {
  return (
    <li className={who === 'You' ? 'fnode fnode--you' : 'fnode'}>
      <svg className="fnode__icon" viewBox="0 0 24 24" aria-hidden="true">
        {ICONS[icon]}
      </svg>
      <span className="fnode__text">
        <b>{title}</b>
        <small>{note}</small>
      </span>
      <span className="fnode__who">{who}</span>
    </li>
  );
}

// The last part of every guide: what happens from the pull request to the published package.
export function ReleaseFlow({ start, branches = [], end }: { start: FlowNode[]; branches?: FlowBranch[]; end: FlowNode }) {
  return (
    <section className="step step--flow" id="flow" aria-labelledby="flow-h">
      <div className="step__num" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="14" height="14">
          <path d="M12 4v16M6 14l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <h2 id="flow-h">How a release goes</h2>
      <figure className={branches.length ? 'flow' : 'flow flow--single'}>
        <div className="flow__tile">
          <ol className="flow__trunk">
            {start.map((n) => (
              <Node key={n.title} {...n} />
            ))}
          </ol>
          {branches.length > 0 && (
            <div className="flow__fork">
              {branches.map((b) => (
                <ol key={b.title} className="flow__branch" aria-label={b.title}>
                  <li className="fnode fnode--tag">{b.title}</li>
                  {b.nodes.map((n) => (
                    <Node key={n.title} {...n} />
                  ))}
                </ol>
              ))}
            </div>
          )}
          <ol className="flow__end">
            <Node {...end} />
          </ol>
        </div>
      </figure>
    </section>
  );
}
