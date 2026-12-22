import { useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import { url } from '../lib/url.ts';

// The page on disk is only a light frame. The builder needs the browser (saved blocks, sizes),
// so it loads after the page is up, and other pages never load it.
export function BuilderPage() {
  const [App, setApp] = useState<ComponentType | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let on = true;
    import('../builder/ui/BuilderApp.tsx').then((m) => { if (on) setApp(() => m.BuilderApp); }, () => { if (on) setFailed(true); });
    return () => { on = false; };
  }, []);
  if (App) return <App />;
  // Utility classes only: their styles are on every page, so the frame looks right before any script runs.
  return (
    <div className="fixed inset-0 z-20 flex flex-col bg-inset text-text">
      <header className="flex h-12 flex-none items-center border-b border-border bg-panel px-3.5">
        <a className="flex items-center gap-2 text-[15px] font-semibold tracking-[-.02em] text-text no-underline" href={url('')} aria-label="shipblocks home">
          <img className="size-6 light:hidden" src={url('assets/logo-dark.svg')} alt="" width="24" height="24" />
          <img className="hidden size-6 light:block" src={url('assets/logo-light.svg')} alt="" width="24" height="24" />
          <span className="max-[559px]:hidden">ship<span className="text-accent-text">blocks</span></span>
        </a>
      </header>
      <main id="main" className="flex min-h-0 flex-1">
        <h1 className="sr-only">Workflow builder</h1>
        <div className="w-[216px] flex-none border-r border-border bg-panel max-[899px]:hidden" />
        <div className="flex-1 p-6 text-sm text-muted">
          {/* What the builder does, in the page on disk: it shows until the builder is up, and search engines can read it. */}
          <div className="max-w-[60ch] space-y-2">
            <p>Join blocks on a canvas and get a GitHub Actions workflow file.</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Start from a template, or from a public repo on GitHub.</li>
              <li>Ready blocks publish to npm, PyPI, Maven Central, crates.io and Go.</li>
              <li>Play shows what GitHub does with your file and why. Nothing really runs.</li>
              <li>Copy the file, or download it.</li>
            </ul>
          </div>
          <noscript>
            The builder needs JavaScript. The <a className="text-accent-text underline" href={url('guides/npm.html')}>guides</a> work without it.
          </noscript>
          {failed ? <p role="alert">The builder did not load. Check your connection and reload the page.</p> : null}
        </div>
      </main>
    </div>
  );
}
