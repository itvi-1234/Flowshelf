// The builder: a full screen app. Blocks on the left, the canvas in the middle, the files on the
// right. On a narrow screen these are three tabs.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { builder } from '../core/builder.ts';
import { createStore } from './store.ts';
import type { AppStore, StorageLike } from './store.ts';
import { BuilderContext, useBuilder, useStore } from './useBuilder.ts';
import { PlayLog } from '../play/PlayLog.tsx';
import { PlayerProvider } from '../play/player.tsx';
import { RepoStart } from '../repo/RepoStart.tsx';
import { openSharedFlow } from '../share/open-shared.ts';
import { AskBar } from './AskBar.tsx';
import { Canvas, ZoomBar } from './Canvas.tsx';
import { Icon } from './Icon.tsx';
import { PinLoader } from './PinsPart.tsx';
import { Palette } from './Palette.tsx';
import { ProblemsBar } from './ProblemsBar.tsx';
import { SettingsCard } from './SettingsCard.tsx';
import { Toast } from './Toast.tsx';
import { TopBar, UndoButtons } from './TopBar.tsx';
import { YamlPanel } from './YamlPanel.tsx';
import '../../styles/builder.css';
import '../../styles/builder-side.css';
import '../../styles/more-blocks.css';
import '../../styles/play.css';

const PALETTE_KEY = 'flowshelf-builder-blocks';
const TABS = [['blocks', 'Blocks'], ['canvas', 'Canvas'], ['yaml', 'YAML']] as const;
type Tab = (typeof TABS)[number][0];

// Reading window.localStorage itself can fail when the browser blocks it.
function browserStorage(): StorageLike | null { try { return window.localStorage; } catch { return null; } }
// One store for the page: it reads and saves the user's blocks.
let made: AppStore | null = null;
function theStore(): AppStore { return (made ??= createStore(builder, browserStorage())); }

function useMedia(query: string): boolean {
  return useSyncExternalStore((fn) => {
    const m = window.matchMedia(query);
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  }, () => window.matchMedia(query).matches);
}

export function BuilderApp() {
  return <BuilderContext value={theStore()}><PlayerProvider><Page /></PlayerProvider></BuilderContext>;
}

function Page() {
  const store = useStore(), narrow = useMedia('(max-width: 899px)');
  const problems = useBuilder((s) => s.result.problems.filter((p) => p.level === 'error').length);
  const [tab, setTab] = useState<Tab>('canvas');
  const [hidden, setHidden] = useState(() => { try { return browserStorage()?.getItem(PALETTE_KEY) === 'hidden'; } catch { return false; } });
  const tabs = useRef<HTMLDivElement>(null);
  const showPalette = (show: boolean) => {
    setHidden(!show);
    try { browserStorage()?.setItem(PALETTE_KEY, show ? 'shown' : 'hidden'); } catch { /* only for this visit */ }
  };
  // A new block, or a problem's block: show the canvas.
  useEffect(() => store.listen((e) => { if (e.kind === 'focus' && e.show) setTab('canvas'); }), [store]);

  // A preview run shows on the blocks: on a narrow screen, open the canvas when Play is pressed.
  const run = useBuilder((s) => s.play?.run ?? 0);
  useEffect(() => { if (run) setTab('canvas'); }, [run]);

  // Undo and redo by keyboard. In a text field the keys belong to the browser.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase(), redo = (k === 'z' && e.shiftKey) || (k === 'y' && !e.shiftKey);
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented || (k !== 'z' && !redo)) return;
      if (e.target instanceof Element && e.target.closest('input:not([type="checkbox"]), textarea, [contenteditable], dialog, [data-ask]')) return;
      e.preventDefault();
      if (redo) store.actions.redo(); else store.actions.undo();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [store]);

  // A link can open the page with shared blocks (#flow=...) or with the repo dialog (#start=repo).
  useEffect(() => openSharedFlow(store), [store]);
  const [repo, setRepo] = useState(false);
  useEffect(() => {
    const read = (): void => {
      if (location.hash !== '#start=repo') return;
      history.replaceState(history.state, '', location.pathname + location.search);
      setRepo(true);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  return (
    <div className="bld" data-builder="" data-tab={tab}>
      <a className="skip-link" href="#main">Skip to content</a>
      <TopBar onRepo={() => setRepo(true)} narrow={narrow} />
      {narrow ? (
        <div className="btabs">
          <div className="btabs__list" role="tablist" aria-label="Parts of the builder" ref={tabs}
            onKeyDown={(e) => {
              const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
              if (!by) return;
              e.preventDefault();
              const i = (TABS.findIndex(([k]) => k === tab) + by + TABS.length) % TABS.length;
              setTab(TABS[i]![0]);
              tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i]?.focus();
            }}>
            {TABS.map(([key, label]) => (
              <button key={key} className="btabs__tab" type="button" role="tab" id={'btab-' + key} aria-controls={'bpart-' + key} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)}>
                {label}{key === 'canvas' && problems ? <span className="btabs__n">{problems}<span className="sr-only"> to fix</span></span> : null}
              </button>
            ))}
          </div>
          <UndoButtons />
        </div>
      ) : null}
      <main className="bld__row" id="main" tabIndex={-1}>
        <h1 className="sr-only">Workflow builder</h1>
        <div className="bld__part bld__part--blocks" id="bpart-blocks" role={narrow ? 'tabpanel' : undefined} aria-labelledby={narrow ? 'btab-blocks' : undefined}>
          {hidden && !narrow ? (
            <button className="bbtn bbtn--icon bpal__open" type="button" aria-label="Show the blocks list" title="Show the blocks list" onClick={() => showPalette(true)}><Icon name="right" /></button>
          ) : <Palette peeks={!narrow} onCollapse={narrow ? null : () => showPalette(false)} />}
        </div>
        <div className="bld__part bld__part--canvas" id="bpart-canvas" role={narrow ? 'tabpanel' : undefined} aria-labelledby={narrow ? 'btab-canvas' : undefined}>
          <section className="bld__stage" aria-label="Canvas">
            <Canvas card={!narrow} />
            <SettingsCard />
          </section>
          <PlayLog />
          <div className="bld__foot"><ProblemsBar /><ZoomBar /></div>
        </div>
        <div className="bld__part bld__part--yaml" id="bpart-yaml" role={narrow ? 'tabpanel' : undefined} aria-labelledby={narrow ? 'btab-yaml' : undefined}>
          <YamlPanel />
        </div>
      </main>
      <PinLoader />
      <AskBar />
      <Toast />
      {repo ? <RepoStart onClose={() => setRepo(false)} /> : null}
    </div>
  );
}
