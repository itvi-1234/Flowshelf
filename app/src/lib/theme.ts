// Light and dark theme. The choice is kept in localStorage and shown as data-theme on <html>.

export type Theme = 'light' | 'dark';

export const THEME_KEY = 'tp-theme';

// Runs in <head> before the page paints, so there is no flash of the wrong theme.
// Order: ?theme= in the URL (not saved), then the saved choice, then the system setting.
export const THEME_HEAD_SCRIPT = `(function () {
  var d = document.documentElement, q = null, saved = null;
  try { q = new URLSearchParams(location.search).get('theme'); } catch (e) {}
  try { saved = localStorage.getItem(${JSON.stringify(THEME_KEY)}); } catch (e) {}
  d.dataset.theme = q === 'light' || q === 'dark' ? q
    : saved === 'light' || saved === 'dark' ? saved
    : window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  d.classList.add('js');
})();`;

export function readTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function savedTheme(): Theme | null {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export function applyTheme(theme: Theme, save: boolean): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (save) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Private mode: keep the choice for this page only.
    }
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg-page').trim());
}
