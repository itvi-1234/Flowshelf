// The Action field: type a word, pick an action from the list. The list is made here from the
// built-in one; GitHub is searched only when the user asks for it.
import { useEffect, useId, useRef, useState } from 'react';
import { parseActionRef } from '../core/action-meta.ts';
import type { LoadState } from '../ui/action-load.ts';
import { Glyph } from '../ui/Fields.tsx';
import { LoadError } from './net.ts';
import { namedAction, searchGitHub, searchWords, starText, suggest } from './search.ts';
import type { FoundAction } from './search.ts';

const SHOWN = 8;

interface Row { key: string; kind: 'pick' | 'search'; action: string; about: string; stars: number | null }
interface Search { text: string; busy: boolean; error: string; found: FoundAction[] | null }
const NO_SEARCH: Search = { text: '', busy: false, error: '', found: null };

interface Props {
  id: string;
  loadId: string;
  value: string;
  state: LoadState;
  busy: boolean;
  onType(text: string): void;
  onLeave(): void;
  onLoad(): void;
  onPick(action: string): void;
}

export function ActionBox({ id, loadId, value, state, busy, onType, onLeave, onLoad, onPick }: Props) {
  const list = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const [search, setSearch] = useState<Search>(NO_SEARCH);
  const running = useRef<AbortController | null>(null);
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => () => running.current?.abort(), []);

  const text = value.trim();
  // A full owner/repo@version needs no list: Enter loads it.
  const full = text !== '' && !parseActionRef(text).error;
  const known = full ? [] : suggest(text, SHOWN);
  const named = namedAction(text);
  const rows: Row[] = known.map((k) => ({ key: k.action, kind: 'pick', action: k.action, about: k.about, stars: null }));
  if (named && !rows.some((r) => r.action.toLowerCase() === named.toLowerCase())) {
    rows.unshift({ key: 'named', kind: 'pick', action: named, about: 'Use the action with this name.', stars: null });
  }
  const local = rows.length;
  const results = search.text === text ? search : NO_SEARCH;
  const more = (results.found ?? []).filter((f) => !rows.some((r) => r.action.toLowerCase() === f.action.toLowerCase()));
  for (const f of more) rows.push({ key: 'gh ' + f.action, kind: 'pick', action: f.action, about: f.about, stars: f.stars });
  if (!full && searchWords(text) && !results.found) {
    rows.push({ key: 'search', kind: 'search', action: '', about: '', stars: null });
  }
  const shown = open && rows.length > 0;
  // The first row is ready for Enter once something is typed.
  const active = !shown ? -1 : at >= 0 && at < rows.length ? at : text ? 0 : -1;
  const optionId = (i: number): string => list + '-' + i;

  useEffect(() => {
    if (active >= 0) box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const close = (): void => { setOpen(false); setAt(-1); };
  const stopSearch = (): void => { running.current?.abort(); running.current = null; setSearch(NO_SEARCH); };
  const find = async (): Promise<void> => {
    if (results.busy) return;
    running.current?.abort();
    const ctl = running.current = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    setSearch({ text, busy: true, error: '', found: null });
    try {
      const found = await searchGitHub(text, { fetch: (address, init) => fetch(address, init), signal: ctl.signal });
      // The row that was clicked becomes the first result.
      if (running.current === ctl) { setSearch({ text, busy: false, error: '', found }); setAt(found.length ? local : -1); }
    } catch (e) {
      if (running.current === ctl) setSearch({ text, busy: false, error: e instanceof LoadError ? e.message : 'Could not reach GitHub. Check your connection.', found: null });
    } finally { clearTimeout(timer); }
  };
  const choose = (r: Row | undefined): void => {
    if (!r) return;
    if (r.kind === 'search') { void find(); return; }
    close();
    stopSearch();
    onPick(r.action);
  };

  const option = (r: Row, i: number) => (
    <li key={r.key} id={optionId(i)} role="option" aria-selected={i === active} aria-disabled={r.kind === 'search' && results.busy || undefined}
      className={'act-opt' + (r.kind === 'search' ? ' act-opt--find' : '')}
      // The focus stays in the text box.
      onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (at !== i) setAt(i); }} onClick={() => choose(r)}>
      {r.kind === 'search' ? (
        <>
          <span className="act-opt__name">{results.busy ? 'Searching GitHub\u2026' : 'Search all of GitHub for \u201c' + text.slice(0, 40) + '\u201d'}</span>
          {results.error ? <span className="act-opt__about is-error">{results.error}</span> : null}
        </>
      ) : (
        <>
          <span className="act-opt__name">{r.action}{r.stars !== null ? <span className="act-opt__stars" aria-label={r.stars + ' stars'}>{'\u2605 ' + starText(r.stars)}</span> : null}</span>
          {r.about ? <span className="act-opt__about">{r.about}</span> : null}
        </>
      )}
    </li>
  );

  return (
    <div className="act-box">
      <div className="s-row">
        <input
          id={id} type="text" role="combobox" value={value} spellCheck={false} autoComplete="off" autoCapitalize="none" placeholder="docker, cache, upload"
          aria-autocomplete="list" aria-expanded={shown} aria-controls={list} aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          aria-describedby={id + '-help ' + id + '-status'} aria-invalid={state.badText || undefined}
          onChange={(e) => { stopSearch(); setOpen(true); setAt(-1); onType(e.target.value); }}
          onClick={() => { if (!text) setOpen(true); }}
          onBlur={(e) => { close(); if (e.relatedTarget?.id !== loadId) onLeave(); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!shown) { setOpen(true); return; }
              const by = e.key === 'ArrowDown' ? 1 : -1;
              setAt(active < 0 && by < 0 ? rows.length - 1 : (active + by + rows.length) % rows.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (shown && active >= 0) choose(rows[active]); else onLoad();
            } else if (e.key === 'Escape' && shown) {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
        <button type="button" id={loadId} className="s-btn s-btn--main" aria-disabled={busy || undefined} onClick={() => { close(); onLoad(); }}>
          {busy ? 'Loading\u2026' : 'Load'}
        </button>
      </div>
      {shown ? (
        <ul className="act-list" id={list} role="listbox" aria-label="Actions" ref={box}>
          {rows.slice(0, local).map(option)}
          {results.found ? (
            <li role="presentation" className="act-list__note" onMouseDown={(e) => e.preventDefault()}>
              {more.length ? 'From GitHub search. We did not check these.' : 'GitHub search found no other action. If yours is in a folder of a repo, type owner/repo/folder.'}
            </li>
          ) : null}
          {rows.slice(local).map((r, i) => option(r, local + i))}
        </ul>
      ) : null}
      <span className="sr-only" role="status">{shown && results.found ? more.length + ' found on GitHub. We did not check these.' : results.error}</span>
    </div>
  );
}

// Another version of the loaded action. The list is asked for only when it is opened.
export function VersionPicker({ id, action, current, versions, onPick }: {
  id: string; action: string; current: string; versions(action: string): Promise<string[]>; onPick(version: string): void;
}) {
  const [list, setList] = useState<string[] | null>(null);
  const [state, setState] = useState<'' | 'busy' | 'open'>('');
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const select = useRef<HTMLSelectElement>(null), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { if (state === 'open') select.current?.focus({ preventScroll: true }); }, [state]);

  const v = current.startsWith('v') ? 'v' : '', now = current.replace(/^v/, '');
  const show = async (): Promise<void> => {
    if (state === 'busy') return;
    if (state === 'open') { setState(''); return; }
    setState('busy');
    setError('');
    try {
      const got = await versions(action);
      if (!live.current) return;
      if (!got.length) { setState(''); setError('Found no list of versions. Type owner/repo@version above.'); return; }
      setList(got);
      setPick(got.includes(now) ? now : got[0]!);
      setState('open');
    } catch (e) {
      if (live.current) { setState(''); setError(e instanceof LoadError ? e.message : 'Could not get the versions. Try again.'); }
    }
  };
  return (
    <div className="act-ver">
      <button type="button" className="s-link" aria-expanded={state === 'open'} aria-controls={id} onClick={() => { void show(); }}>
        {state === 'busy' ? 'Getting versions\u2026' : 'Change version'}
      </button>
      {state === 'open' && list ? (
        <div className="s-row" id={id}>
          <select ref={select} aria-label="Version" value={pick} onChange={(e) => setPick(e.target.value)}>
            {list.map((x, i) => <option key={x} value={x}>{v + x + (i ? '' : ' (newest)')}</option>)}
          </select>
          <button type="button" className="s-btn" disabled={pick === now} onClick={() => onPick(pick)}>{pick === now ? <><Glyph name="check" />In use</> : 'Use'}</button>
        </div>
      ) : null}
      <p className="s-status is-error" role="status">{error}</p>
    </div>
  );
}
