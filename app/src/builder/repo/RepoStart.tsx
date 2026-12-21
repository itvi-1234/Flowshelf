// "Start from a repo": the user pastes a link, we read a few files and fill in the details. What
// the blocks should do is the user's choice, and nothing goes on the canvas before the last button.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { parseRepo, readRepoName, saveRepoName } from '../../lib/repo.ts';
import { url } from '../../lib/url.ts';
import { builder } from '../core/builder.ts';
import type { GraphNode } from '../core/types.ts';
import type { LoadedAction } from '../ui/action-load.ts';
import { Icon } from '../ui/Icon.tsx';
import { useActions, useStore } from '../ui/useBuilder.ts';
import type { RepoFacts } from './facts.ts';
import { choiceOf, firstParts, LANG_TITLE, makeGraph, partsOf, wantsPnpm } from './make-graph.ts';
import type { ChoiceId } from './make-graph.ts';
import { loadPnpm, ReadError, readRepo } from './read-repo.ts';
import { suggest } from './suggest.ts';
import type { Choice, Link } from './suggest.ts';
import '../../styles/repo.css';

type Reading = { state: 'idle' } | { state: 'busy'; text: string } | { state: 'bad'; text: string } | { state: 'done'; facts: RepoFacts };
const NOT_A_REPO = 'This is not a GitHub repo. Paste a link like https://github.com/owner/repo.';

function OutLink({ link }: { link: Link }) {
  return <a className="rs__link" href={url(link.page)} target="_blank" rel="noopener">{link.text}<span className="sr-only"> (new tab)</span></a>;
}

export function RepoStart({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), field = useRef<HTMLInputElement>(null), running = useRef<AbortController | null>(null);
  const [text, setText] = useState(''), [reading, setReading] = useState<Reading>({ state: 'idle' });
  const id = useId();

  useEffect(() => {
    const back = document.activeElement, dialog = box.current;
    dialog?.showModal();
    setText((t) => t || readRepoName());
    field.current?.focus();
    return () => {
      running.current?.abort();
      dialog?.close();
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  const read = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const repo = parseRepo(text);
    running.current?.abort();
    if (!repo) { setReading({ state: 'bad', text: NOT_A_REPO }); field.current?.focus(); return; }
    const ctl = running.current = new AbortController();
    setReading({ state: 'busy', text: 'Looking for the repo' });
    try {
      const facts = await readRepo(repo, {
        fetch: (address, init) => fetch(address, init), signal: ctl.signal,
        step: (t) => { if (running.current === ctl) setReading({ state: 'busy', text: t }); },
      });
      if (running.current !== ctl) return;
      saveRepoName(facts.owner + '/' + facts.repo);
      setReading({ state: 'done', facts });
    } catch (err) {
      if (running.current === ctl) setReading({ state: 'bad', text: err instanceof ReadError ? err.message : 'Could not read the repo. Try again.' });
    }
  };

  const busy = reading.state === 'busy', button = useRef<HTMLButtonElement>(null);
  // The button is off while it reads, and then loses the focus.
  useEffect(() => { if (!busy && document.activeElement === document.body) button.current?.focus({ preventScroll: true }); }, [busy]);
  return (
    <dialog className="rs" ref={box} aria-labelledby={id + 'title'} data-repo-start="" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="rs__top">
        <h2 id={id + 'title'}>Start from a repo</h2>
        <button className="bbtn bbtn--icon" type="button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </div>
      <div className="rs__scroll">
        <form className="rs__form" onSubmit={(e) => void read(e)}>
          <label htmlFor={id + 'link'}>Public GitHub repo</label>
          <div className="rs__row">
            <input id={id + 'link'} ref={field} type="text" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={2000} placeholder="https://github.com/owner/repo"
              value={text} aria-invalid={reading.state === 'bad' && reading.text === NOT_A_REPO} aria-describedby={id + 'help'} data-repo-link="" onChange={(e) => setText(e.target.value)} />
            <button className="bbtn bbtn--primary" type="submit" ref={button} disabled={busy} data-repo-read="">{busy ? 'Reading\u2026' : 'Read the repo'}</button>
          </div>
          <p className="rs__help" id={id + 'help'}>No sign-in. Your browser reads a few public files from GitHub, and asks npm, PyPI, crates.io or jsDelivr about names and versions.</p>
        </form>
        <p className={'rs__status' + (busy ? '' : ' sr-only')} role="status">{reading.state === 'busy' ? reading.text + '\u2026' : reading.state === 'done' ? 'Done. Choose what you need.' : ''}</p>
        {reading.state === 'bad' ? <p className="rs__bad" role="alert" data-repo-error="">{reading.text}</p> : null}
      </div>
      {reading.state === 'done' ? <Found key={reading.facts.owner + '/' + reading.facts.repo} facts={reading.facts} onClose={onClose} /> : null}
    </dialog>
  );
}

function Found({ facts, onClose }: { facts: RepoFacts; onClose: () => void }) {
  const store = useStore(), actions = useActions(), id = useId();
  const advice = useMemo(() => suggest(facts, builder.PUBLISH), [facts]), parts = useMemo(() => partsOf(facts), [facts]);
  const [choice, setChoice] = useState<ChoiceId | null>(null), [picked, setPicked] = useState<string[]>([]), [build, setBuild] = useState(true);
  // undefined while the pnpm action loads, null when it cannot be loaded.
  const [pnpm, setPnpm] = useState<LoadedAction | null | undefined>(undefined);

  const mine = parts.filter((p) => picked.includes(p.id));
  const tests = choice !== null && choiceOf(choice).tests, needsPnpm = tests && wantsPnpm(facts, mine), noTests = !mine.some((p) => p.test);
  useEffect(() => {
    if (!needsPnpm) return;
    const ctl = new AbortController();
    void loadPnpm((address, init) => fetch(address, init), ctl.signal).then((got) => { if (!ctl.signal.aborted) setPnpm(got); });
    return () => ctl.abort();
  }, [needsPnpm]);

  const waiting = needsPnpm && pnpm === undefined, empty = tests && !mine.length;
  const made = useMemo(
    () => (choice && !waiting && !empty ? makeGraph(builder, facts, { choice, parts: picked, build: build || noTests, pnpm: pnpm ?? null }) : null),
    [choice, waiting, empty, facts, picked, build, noTests, pnpm],
  );
  const canBuild = mine.some((p) => p.lang === 'node' && p.build) || (mine.some((p) => p.lang === 'node') && parts.some((p) => p.lang === 'node' && p.dir === '.' && p.build));

  const put = (): void => {
    if (!made) return;
    const go = (): void => actions.loadGraph(made.graph, 'Blocks made from ' + facts.owner + '/' + facts.repo + '. Check them before you use the file.');
    const full = store.getState().graph.nodes.some((n) => n.type !== 'start');
    onClose();
    if (full) actions.ask({ text: 'This replaces your blocks. Put the new ones on the canvas?', ok: 'Replace', onOk: go });
    else go();
  };

  return (
    <>
      <div className="rs__scroll rs__scroll--main">
        <section className="rs__part" aria-label="What we found">
          <h3>What we found in {facts.owner}/{facts.repo}</h3>
          <ul className="rs__found">{advice.found.map((t) => <li key={t}>{t}</li>)}</ul>
          {advice.notes.map((t) => <p className="rs__note" key={t}>{t}</p>)}
          {!parts.length && advice.choices.length < 2 && !facts.python.length ? (
            <p className="rs__note" data-repo-nothing="">We found no package files we know (package.json, pyproject.toml, go.mod, pom.xml, build.gradle or Cargo.toml). You can still make a workflow by hand with the blocks.</p>
          ) : null}
        </section>

        <fieldset className="rs__part">
          <legend>What do you need for this repo?</legend>
          <div className="rs__choices">
            {advice.choices.map((c) => <ChoiceRow key={c.id} c={c} name={id} on={choice === c.id} pick={() => { setChoice(c.id); setPicked(firstParts(parts)); }} />)}
          </div>
        </fieldset>

        {tests && parts.length > 1 ? (
          <fieldset className="rs__part">
            <legend>Which folders?</legend>
            <div className="rs__folders">
              {parts.map((p) => (
                <label className="rs__tick" key={p.id}>
                  <input type="checkbox" checked={picked.includes(p.id)} data-part={p.id} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />
                  <span>{p.dir === '.' ? 'Top folder' : p.dir}<small>{LANG_TITLE[p.lang]}{p.test ? '' : ', build only'}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        {tests && canBuild ? (
          <label className="rs__tick rs__tick--one">
            <input type="checkbox" checked={build || noTests} disabled={noTests} data-build="" onChange={(e) => setBuild(e.target.checked)} />
            <span>Also run the build</span>
          </label>
        ) : null}

        {choice ? (
          <section className="rs__part" aria-label="The blocks">
            <h3>The blocks</h3>
            {waiting ? <p className="rs__help" role="status">{'Loading pnpm\u2019s action\u2026'}</p> : null}
            {empty ? <p className="rs__note">Tick at least one folder.</p> : null}
            {made ? <BlockList nodes={made.graph.nodes} versions={made.versions} fileName={made.fileName} /> : null}
          </section>
        ) : null}
      </div>
      <div className="rs__foot">
        <p>{made ? 'Nothing was run. Check the commands before you use the file.' : 'Choose what you need first.'}</p>
        <button className="bbtn bbtn--primary" type="button" disabled={!made} data-repo-put="" onClick={put}>Put these blocks on the canvas</button>
      </div>
    </>
  );
}

function ChoiceRow({ c, name, on, pick }: { c: Choice; name: string; on: boolean; pick: () => void }) {
  const id = useId();
  return (
    <div className={'rs__choice' + (on ? ' is-on' : '') + (c.off ? ' is-off' : '')} data-choice={c.id}>
      <label>
        <input type="radio" name={name} checked={on} disabled={!!c.off} aria-describedby={id} onChange={pick} />
        <span className="rs__name">{c.title}</span>
      </label>
      <div className="rs__about" id={id}>
        {c.suggested ? <p className="rs__why"><b>Suggested:</b> {c.suggested}</p> : null}
        {c.off ? <p className="rs__off">Not possible now. {c.off}</p> : <p>{c.text}</p>}
        {c.warn ? <p className="rs__warn">{c.warn}</p> : null}
        {(on || c.id === 'tests') && c.notes.length ? <ul>{c.notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
      </div>
      {c.link && (on || c.off) ? <OutLink link={c.link} /> : null}
    </div>
  );
}

function BlockList({ nodes, versions, fileName }: { nodes: GraphNode[]; versions: string[]; fileName: string }) {
  return (
    <>
      <ol className="rs__blocks">
        {nodes.map((n) => {
          const block = builder.known(n.type) ? builder.BLOCKS[n.type] : null, p = builder.props(n);
          if (!block) return null;
          const command = n.type === 'runCommand' || (n.type === 'runTests' && p.command) ? p.command : '';
          return (
            <li key={n.id}>
              <Icon name={block.icon} />
              <div>
                <b>{n.type === 'runCommand' ? p.name : n.type === 'useAction' ? p.stepName : block.title}</b>
                {command ? <code>{command}</code> : <span>{n.type === 'start' ? fileName + ', ' + block.summary(p) : block.summary(p)}</span>}
              </div>
            </li>
          );
        })}
      </ol>
      {versions.length ? <p className="rs__help">{versions.join(', ')}</p> : null}
    </>
  );
}
