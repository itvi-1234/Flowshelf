import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { url } from '../../lib/url.ts';
import { ThemeToggle } from '../../components/ThemeToggle.tsx';
import { GitHubLink } from '../../components/GitHubLink.tsx';
import { TEMPLATES, TEMPLATE_GROUPS } from '../core/builder.ts';
import { PlayControls } from '../play/PlayControls.tsx';
import { ShareMenu } from '../share/ShareMenu.tsx';
import { Icon } from './Icon.tsx';
import { useActions, useBuilder, useStore } from './useBuilder.ts';

// On a narrow screen these are beside the tabs: the bar has no room for them.
export function UndoButtons() {
  const actions = useActions(), canUndo = useBuilder((s) => s.canUndo), canRedo = useBuilder((s) => s.canRedo);
  // aria-disabled, not disabled: the button keeps the focus after the last step.
  return (
    <>
      <button className="bbtn bbtn--icon" type="button" data-undo="" aria-label="Undo" title="Undo (Ctrl+Z)" aria-disabled={!canUndo} onClick={() => { if (canUndo) actions.undo(); }}><Icon name="undo" /></button>
      <button className="bbtn bbtn--icon" type="button" data-redo="" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" aria-disabled={!canRedo} onClick={() => { if (canRedo) actions.redo(); }}><Icon name="redo" /></button>
    </>
  );
}

export function TopBar({ onRepo, narrow }: { onRepo: () => void; narrow: boolean }) {
  const store = useStore(), actions = useActions(), saved = useBuilder((s) => s.saved);
  // With only a Start block on the canvas there is nothing to lose: no question.
  const sure = (text: string, ok: string, onOk: () => void) => {
    if (store.getState().graph.nodes.some((n) => n.type !== 'start')) actions.ask({ text, ok, onOk });
    else onOk();
  };
  return (
    <header className="btop">
      <a className="btop__brand" href={url('')} aria-label="shipblocks home">
        <img className="light:hidden" src={url('assets/logo-dark.svg')} alt="" width="24" height="24" />
        <img className="hidden light:block" src={url('assets/logo-light.svg')} alt="" width="24" height="24" />
        <span className="btop__word">ship<b>blocks</b></span>
      </a>
      <span className={'btop__saved' + (saved ? '' : ' is-off')} title={saved ? 'Your blocks are saved in this browser.' : 'This browser does not let the page save your blocks.'}>
        {saved ? 'Saved' : 'Not saved'}
      </span>
      <div className="btop__tools">
        {narrow ? null : <UndoButtons />}
        <Popup label="Templates" name="templates">
          {(close) => (
            <>
              {/* Small screens have no room for the button in the bar. */}
              <div className="btop__small">
                <button className="bpop__item" type="button" data-open-repo="menu" onClick={() => { close(); onRepo(); }}>
                  <span className="bpop__name">From a repo</span>
                  <span className="bpop__desc">Paste a GitHub link and get blocks that fit it.</span>
                </button>
              </div>
              {TEMPLATE_GROUPS.map((g) => (
                <section className="bpop__group" key={g.title} aria-label={g.title}>
                  <h2 className="bpal__title">{g.title}</h2>
                  <ul className="bpop__list">
                    {g.items.map(({ key, name, icon }) => {
                      const t = TEMPLATES[key]!;
                      return (
                        <li key={key}>
                          <button className={'bpop__item' + (icon ? ' is-short' : '')} type="button" data-template={key} title={icon ? t.desc : undefined} aria-label={icon ? t.title : undefined}
                            onClick={() => { close(); sure('This replaces your blocks. Undo brings them back.', 'Load', () => actions.loadTemplate(key)); }}>
                            {icon ? <Icon name={icon} /> : null}
                            <span className="bpop__name">{name}</span>
                            {icon ? null : <span className="bpop__desc">{t.desc}</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </>
          )}
        </Popup>
        <button className="bbtn bbtn--quiet btop__repo" type="button" data-open-repo="" title="Paste a GitHub link and get blocks that fit it" onClick={onRepo}><Icon name="repo" /><span className="btop__lbl">From a repo</span></button>
        <button className="bbtn bbtn--quiet" type="button" data-tidy="" title="Put the blocks in neat rows" onClick={() => actions.tidy()}><Icon name="align" /><span className="btop__lbl">Line up</span></button>
        <button className="bbtn bbtn--quiet" type="button" data-clear="" title="Remove every block" onClick={() => sure('This removes every block. Undo brings them back.', 'Start again', () => actions.clear())}><Icon name="restart" /><span className="btop__lbl">Start again</span></button>
      </div>
      <div className="btop__play"><PlayControls /></div>
      <div className="btop__end">
        <ShareMenu />
        <GitHubLink />
        <Popup label="Help" name="help" icon="help" right>
          {() => (
            <ul className="bpop__help">
              <li>Click a block to select it. Its settings open beside it.</li>
              <li>With a block selected, click a block in the list: it goes in right after the selected one. A dim block cannot go there: the list says why.</li>
              <li>To join two blocks, drag from the bottom dot of one to the other.</li>
              <li>To remove a block, click its × or press Delete. To remove a line, right-click it.</li>
              <li>Undo takes back your last change (Ctrl+Z). Ctrl+Shift+Z does it again.</li>
              <li>By keyboard: Tab goes from block to block, Enter opens the settings, Esc goes back to the block.</li>
              <li>Blocks in one chain make one job. Where lines split or meet, a new job starts. The colour shows the job.</li>
              <li>Play shows what GitHub does with your file and why. Pick what happens beside it, such as a push or a pull request. Nothing really runs.</li>
              <li>Drag the empty canvas to move it. Ctrl and the mouse wheel zoom.</li>
            </ul>
          )}
        </Popup>
        <a className="btop__link" href={url('guides/npm.html')}>Guides</a>
        <ThemeToggle />
      </div>
    </header>
  );
}

// A button that opens a small box under it. Esc, a click outside or leaving it closes the box.
function Popup({ label, name, icon, right, children }: { label: string; name: string; icon?: string; right?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), id = useId();
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => { if (!(e.target instanceof Node && box.current?.contains(e.target))) setOpen(false); };
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, [open]);
  const close = () => { setOpen(false); btn.current?.focus(); };
  return (
    <div className="bpop" ref={box}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); close(); } }}>
      <button className={'bbtn bbtn--quiet' + (icon ? ' bbtn--icon' : '')} type="button" ref={btn} data-popup={name} aria-label={icon ? label : undefined} title={icon ? label : undefined}
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        {icon ? <Icon name={icon} /> : <>{label}<Icon name="down" /></>}
      </button>
      {open ? <div className={'bpop__box' + (right ? ' is-right' : '')} id={id} role="group" aria-label={label}>{children(close)}</div> : null}
    </div>
  );
}
