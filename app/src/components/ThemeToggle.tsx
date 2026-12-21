import { useEffect, useState } from 'react';
import type { Theme } from '../lib/theme.ts';
import { applyTheme, readTheme, savedTheme } from '../lib/theme.ts';

// The server does not know the theme, so the first render uses a neutral label.
// After hydration the label follows the theme the head script picked.
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    const now = readTheme();
    applyTheme(now, false);
    setTheme(now);

    // Follow the system setting while the user has not picked a theme.
    const mq = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => {
      if (savedTheme() || new URLSearchParams(location.search).get('theme')) return;
      const next: Theme = e.matches ? 'light' : 'dark';
      applyTheme(next, false);
      setTheme(next);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const label = theme === null ? 'Switch theme' : theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme';

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={label}
      onClick={() => {
        const next: Theme = readTheme() === 'light' ? 'dark' : 'light';
        applyTheme(next, true);
        setTheme(next);
      }}
    >
      <svg className="i-moon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1Z" />
      </svg>
      <svg className="i-sun" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true" focusable="false">
        <circle cx="8" cy="8" r="2.8" />
        <path d="M8 1.5v1.4M8 13.1v1.4M1.5 8h1.4M13.1 8h1.4M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" />
      </svg>
    </button>
  );
}
