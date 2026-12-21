import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { Diagram } from '../components/Diagram.tsx';
import type { DiagramName } from '../components/diagrams.ts';
import { Frame } from '../components/Frame.tsx';
import { Sidebar } from '../components/Sidebar.tsx';
import type { SidebarLink } from '../components/Sidebar.tsx';
import { url } from '../lib/url.ts';

export type Source = { href: string; label: string };

type GuidePageProps = {
  registry: DiagramName;
  // The name of the registry in the line above the title.
  name: string;
  title: string;
  lead: string;
  // Links to the steps, in order. Keep the array outside the component.
  steps: SidebarLink[];
  sources: Source[];
  // Date the guide was last checked against the registry's docs, YYYY-MM-DD.
  checked: string;
  children: ReactNode;
};

// What every guide page has around its steps.
export function GuidePage({ registry, name, title, lead, steps, sources, checked, children }: GuidePageProps) {
  return (
    <div className="wrap shell">
      <Sidebar registry={registry} steps={steps} />
      <div className="shell__main">
        <div className="guide-top">
          <Frame>
            <div className="guide-head">
              <div>
                <p className="eyebrow crumbs">
                  <a href={url('#registries')}>Registries</a> / {name}
                </p>
                <h1>{title}</h1>
                <p className="lead">{lead}</p>
              </div>
              <Diagram name={registry} />
            </div>
          </Frame>
        </div>
        <div className="layout">
          <article className="content">
            <div className="steps steps--page">{children}</div>
            <p>
              Did the run fail? <a href={url('errors.html')}>Paste its log</a> to see why.
            </p>
            <p className="sources-line" id="sources">
              Sources:{' '}
              {sources.map((s, i) => (
                <Fragment key={s.href}>
                  {i > 0 && ' · '}
                  <a href={s.href}>{s.label}</a>
                </Fragment>
              ))}
            </p>
            <p className="checked">Last checked: {checked}</p>
          </article>
        </div>
      </div>
    </div>
  );
}
