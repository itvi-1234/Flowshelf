import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { routes } from '../routes.ts';
import { url } from '../lib/url.ts';

export type SidebarLink = { id: string; label: string };

// A section is in view when its top has passed this line, in px from the top of the window.
const LINE = 120;

// The registries and, below the open one, the steps of its guide.
// Open on wide screens, a menu that opens on narrow ones.
export function Sidebar({ registry, steps }: { registry: string; steps: SidebarLink[] }) {
  const box = useRef<HTMLDetailsElement>(null);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wide = window.matchMedia('(min-width: 1100px)');
    const fit = () => {
      el.open = wide.matches;
    };
    fit();
    el.dataset.ready = '';
    wide.addEventListener('change', fit);
    return () => wide.removeEventListener('change', fit);
  }, []);

  useEffect(() => {
    let frame = 0;
    const mark = () => {
      frame = 0;
      let now = steps[0]?.id ?? null;
      for (const s of steps) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top <= LINE) now = s.id;
      }
      setActive(now);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(mark);
    };
    mark();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [steps]);

  function closeAfterClick(e: MouseEvent) {
    const link = e.target instanceof Element && e.target.closest('a');
    if (link && box.current && !window.matchMedia('(min-width: 1100px)').matches) box.current.open = false;
  }

  return (
    <details className="sidebar" open ref={box} onClick={closeAfterClick}>
      <summary>Menu</summary>
      <nav className="sidebar__inner" aria-label="Registries">
        <p className="sidebar__title">Registries</p>
        <ul>
          {routes.map((r) => {
            if (r.kind !== 'guide') return null;
            const here = r.registry === registry;
            return (
              <li key={r.id}>
                <a href={url(r.file)} className={here ? 'is-page' : undefined} aria-current={here ? 'page' : undefined}>
                  {r.name}
                </a>
                {here && (
                  <ol>
                    {steps.map((s) => (
                      <li key={s.id}>
                        <a href={'#' + s.id} className={s.id === active ? 'is-active' : undefined} aria-current={s.id === active ? 'location' : undefined}>
                          {s.label}
                        </a>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
    </details>
  );
}
