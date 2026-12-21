// The Share button of the top bar: copy a link to the blocks, or open the files in GitHub.
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { copyText } from '../../lib/copy.ts';
import { parseRepo } from '../../lib/repo.ts';
import type { Graph, OutFile } from '../core/types.ts';
import { BLOCKS, known } from '../core/builder.ts';
import { useBeforeCopy } from '../ui/before-copy.tsx';
import type { BeforeCopy } from '../ui/before-copy.tsx';
import { copyProblems } from '../ui/copy-check.ts';
import { Icon } from '../ui/Icon.tsx';
import { useActions, useBuilder, useStore } from '../ui/useBuilder.ts';
import { Checklist } from './Checklist.tsx';
import { branchWhy, defaultBranch, inOrder, newFileLink } from './github-link.ts';
import type { BranchAnswer } from './github-link.ts';
import { Copy, RepoField, useRepoName } from './parts.tsx';
import { SharedDialog } from './SharedDialog.tsx';
import { encodeFlow, flowUrl, secretHints } from './share-link.ts';
import '../../styles/share.css';

type View = 'menu' | 'link' | 'github';
const TITLES: Record<View, string> = { menu: 'Share', link: 'Copy a link', github: 'Open in GitHub' };
// Some chat and mail apps cut an address longer than about this.
const LONG_LINK = 8000;

export function ShareMenu() {
  const [view, setView] = useState<View | null>(null), [list, setList] = useState(false);
  const box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), id = useId();
  const open = view !== null, store = useStore();
  // A question before a copy can lead to a block: this menu and the checklist would cover it.
  useEffect(() => store.listen((e) => { if (e.kind === 'focus' && e.show) { setView(null); setList(false); } }), [store]);
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => { if (!(e.target instanceof Node && box.current?.contains(e.target))) setView(null); };
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, [open]);
  // The part that was clicked is gone after a change of view: the panel takes the focus.
  const go = (v: View) => { setView(v); panel.current?.focus(); };
  return (
    <>
      <div className="bpop" ref={box}
        onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setView(null); }}
        onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); setView(null); btn.current?.focus(); } }}>
        <button className="bbtn bbtn--quiet sh-btn" type="button" ref={btn} data-popup="share" aria-label="Share" title="Share" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setView(open ? null : 'menu')}>
          <span className="sh-btn__text">Share</span><Icon name="down" />
          <svg className="sh-btn__icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 10V2.5M5 5.5l3-3 3 3M3 9v4.5h10V9" /></svg>
        </button>
        {open ? (
          <div className={'bpop__box is-right sh-pop' + (view === 'menu' ? '' : ' is-wide')} id={id} role="group" aria-label={TITLES[view]} tabIndex={-1} ref={panel}>
            {view === 'menu' ? (
              <ul className="bpop__list">
                <Item name="Copy a link" desc="Send your blocks to somebody. The link opens them in this builder." mark="link" onClick={() => go('link')} />
                <Item name="Open in GitHub" desc="Make the files in your repo on github.com." mark="github" onClick={() => go('github')} />
              </ul>
            ) : (
              <div className="sh-panel">
                <div className="sh-panel__top">
                  <button className="s-icon s-icon--plain" type="button" aria-label="Back" title="Back" data-share-back="" onClick={() => go('menu')}><Icon name="left" /></button>
                  <h2 className="s-head">{TITLES[view]}</h2>
                </div>
                {view === 'link' ? <LinkPanel /> : <GithubPanel onList={() => { setView(null); setList(true); }} />}
              </div>
            )}
          </div>
        ) : null}
      </div>
      {list ? <Checklist onClose={() => { setList(false); btn.current?.focus(); }} /> : null}
      <SharedDialog />
    </>
  );
}

function Item({ name, desc, mark, onClick }: { name: string; desc: string; mark: string; onClick: () => void }) {
  return (
    <li>
      <button className="bpop__item" type="button" data-share={mark} onClick={onClick}>
        <span className="bpop__name">{name}</span>
        <span className="bpop__desc">{desc}</span>
      </button>
    </li>
  );
}

function Warn({ children }: { children: ReactNode }) { return <p className="sh-warn" role="note">{children}</p>; }

// ---------- share link ----------
function LinkPanel() {
  const graph = useBuilder((s) => s.graph);
  // null: not made yet. '': too big. Kept with its graph, so an old link never shows for new blocks.
  const [made, setMade] = useState<{ graph: Graph; link: string } | null>(null);
  useEffect(() => {
    let on = true;
    encodeFlow(graph).then((t) => { if (on) setMade({ graph, link: t && new URL(flowUrl(t), location.href).href }); }, () => { if (on) setMade({ graph, link: '' }); });
    return () => { on = false; };
  }, [graph]);
  const link = made?.graph === graph ? made.link : null, hints = secretHints(graph);
  const title = (id: string) => { const n = graph.nodes.find((x) => x.id === id); return n && known(n.type) ? BLOCKS[n.type].title : 'A block'; };
  return (
    <>
      <p>Everything typed into your blocks is in the link: commands, names and values. Anyone with the link can read it.</p>
      <p className="sh-help">The blocks are in the part after #, which browsers do not send to our site.</p>
      {hints.length ? (
        <Warn>
          <strong>This looks like a secret.</strong> {hints.slice(0, 3).map((h) => title(h.node) + ' holds what looks like ' + h.what + '.').join(' ')} Take it out before you share. Keep it as a secret on GitHub.
        </Warn>
      ) : null}
      {link === '' ? <Warn>These blocks do not fit in a link. Share the YAML file instead.</Warn> : (
        <div className="sh-row">
          <Copy text={link ?? ''} name="share link" label={hints.length ? 'Copy anyway' : 'Copy link'} main />
          {link ? <span className="sh-help">{link.length.toLocaleString('en')} letters{link.length > LONG_LINK ? '. Some apps cut a link this long.' : ''}</span> : null}
        </div>
      )}
    </>
  );
}

// ---------- open in GitHub ----------
// One question to GitHub for each repo while the page is open. A refusal is asked again next time.
const branches = new Map<string, string>();

function GithubPanel({ onList }: { onList: () => void }) {
  const result = useBuilder((s) => s.result), files = inOrder(result.files), inside = result.files.filter((f) => f.into), errors = result.problems.filter((p) => p.level === 'error').length;
  const saved = useRepoName(), [bad, setBad] = useState(false), name = bad ? '' : saved, repo = parseRepo(name), id = useId(), actions = useActions(), before = useBeforeCopy();
  const [typed, setTyped] = useState<{ name: string; text: string } | null>(null);
  const [answer, setAnswer] = useState<{ name: string; is: BranchAnswer } | null>(null);
  const [opened, setOpened] = useState<{ path: string; copied: boolean; filled: boolean } | null>(null);
  useEffect(() => {
    const r = parseRepo(name), known = branches.get(name);
    if (!r) return;
    if (known) { setAnswer({ name, is: { branch: known } }); return; }
    let on = true;
    // Wait for the end of the typing: each question counts against the user's limit at GitHub.
    const t = setTimeout(() => {
      void defaultBranch(r, (u, init) => fetch(u, init)).then((is) => {
        if ('branch' in is) branches.set(name, is.branch);
        if (on) setAnswer({ name, is });
      });
    }, 600);
    return () => { on = false; clearTimeout(t); };
  }, [name]);

  if (!files.length) return <p>There is no file yet. Fix the problems of your blocks first.</p>;
  const got = answer?.name === name ? answer.is : null;
  const branch = typed?.name === name ? typed.text.trim() : got && 'branch' in got ? got.branch : '';
  const why = repo && (got || branch) ? branchWhy(branch) : '';
  const ready = !!repo && !branchWhy(branch);
  const help = !repo ? 'We fill it in when we know the repo.' : why && typed?.name === name ? why : !got ? 'Asking GitHub for the default branch...' : 'why' in got ? got.why : 'The default branch, from GitHub.';
  return (
    <>
      {errors ? <Warn>This workflow still has {errors === 1 ? 'a problem' : errors + ' problems'} to fix. GitHub may not run it.</Warn> : null}
      <RepoField help="Kept in this browser." onBad={setBad} />
      <div className="sh-field">
        <label htmlFor={id}>Branch</label>
        <input id={id} type="text" value={typed?.name === name ? typed.text : branch} disabled={!repo} autoComplete="off" autoCapitalize="off" spellCheck={false} data-share-branch=""
          aria-describedby={id + '-h'} aria-invalid={!!why && typed?.name === name} onChange={(e) => setTyped({ name, text: e.target.value })} />
        <p id={id + '-h'} className="sh-help" aria-live="polite">{help}</p>
      </div>
      {files.length > 1 ? <p>{files.length} files: open and commit each one. The workflow is last, as it needs the others. Do the <button className="s-link sh-inline" type="button" data-share-list="" onClick={onList}>setup checklist</button> before that: the workflow can run as soon as it is on your default branch.</p> : null}
      <ul className="sh-files">
        {files.map((f) => (
          <li key={f.path}>
            <code>{f.path}</code>
            {ready ? <OpenFile file={f} ask={before.ask} risky={copyProblems(result, f).length > 0} link={newFileLink(repo, branch, f)} onDone={(copied, filled) => {
              setOpened({ path: f.path, copied, filled });
              actions.announce(copied ? 'File copied.' : 'The file could not be copied.');
            }} /> : <button className="s-btn s-btn--small" type="button" disabled>Open</button>}
          </li>
        ))}
      </ul>
      {inside.map((f) => <p key={f.path} data-share-inside="">Also put {f.path} inside your {f.into}. <Copy text={f.text} name={f.path} /></p>)}
      {opened && !opened.copied ? (
        <Warn>Your browser did not let us copy {opened.path}. {opened.filled ? 'If the page opens empty, copy' : 'Copy'} the file from the YAML part here and paste it.</Warn>
      ) : (
        <p data-share-note="">If the page opens empty, paste: the file is copied{opened ? '' : ' when you click Open'}. {files.some((f) => ready && !newFileLink(repo, branch, f).filled) ? 'Long files always open empty.' : ''}</p>
      )}
      <p className="sh-help">You need to be logged in to GitHub. If your repo already has the file, open it there and paste.</p>
      {before.dialog}
    </>
  );
}

// risky: the file has a problem. The address of a link holds the text of the file, and a middle click
// would send it without a question, so then it is a button.
function OpenFile({ file, link, ask, risky, onDone }: { file: OutFile; link: { href: string; filled: boolean }; ask: BeforeCopy['ask']; risky: boolean; onDone: (copied: boolean, filled: boolean) => void }) {
  const go = async (): Promise<void> => {
    // Copy first: once the new tab has the focus, the browser refuses the clipboard.
    const copied = await copyText(file.text);
    window.open(link.href, '_blank', 'noopener,noreferrer');
    onDone(copied, link.filled);
  };
  const press = (): void => ask(file, 'Open', () => { void go(); });
  const same = { className: 's-btn s-btn--small', 'data-share-open': link.filled ? 'filled' : 'empty' }, text = <>Open<span className="sr-only"> {file.path} in GitHub, in a new tab</span></>;
  return risky ? <button type="button" {...same} onClick={press}>{text}</button>
    : <a {...same} href={link.href} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); press(); }}>{text}</a>;
}
