// The settings of the selected block or line, in a card over the canvas.
import { useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { url } from '../../lib/url.ts';
import { BLOCKS, blockCode, canConnect, countsAsTest, io, known, manualBy, props as propsOf, publishOf, reasonParts } from '../core/builder.ts';
import type { AnyProps, Edge, Field, GraphNode, TypeName } from '../core/types.ts';
import { changeAction } from './action-change.ts';
import { createLoads } from './action-load.ts';
import type { Loads } from './action-load.ts';
import { ActionFields, ActionTicks, actionProps } from './ActionFields.tsx';
import { CodeBox } from './CodeBox.tsx';
import type { BuilderState } from './contract.ts';
import { BlockField, Check, Glyph, TypeText, fieldId, focusCanvas, focusSelected } from './Fields.tsx';
import { JobSettings } from './JobSettings.tsx';
import { JobPermissions } from './Permissions.tsx';
import { PinsPart } from './PinsPart.tsx';
import { giversOf } from './reasons.ts';
import { SetupButton } from './SetupButton.tsx';
import { useActions, useBuilder, useStore } from './useBuilder.ts';

const CODE_LINES = 14;
const OWN_FIELDS: ReadonlySet<string> = new Set(['isTest', 'defaultBranch', 'jobPermissions']);
const title = (n: GraphNode): string => known(n.type) ? BLOCKS[n.type].title : 'Unknown block';

// The loads of Use an action blocks. They go away with their block.
function useLoads(): Loads {
  const store = useStore();
  const loads = useMemo(() => {
    const find = (id: string): GraphNode | undefined => store.getState().graph.nodes.find((n) => n.id === id && n.type === 'useAction');
    return createLoads({
      fetch: (address, init) => fetch(address, init),
      saved: (id) => { const n = find(id); return n ? actionProps(n) : null; },
      save: (id, a) => {
        const n = find(id);
        if (!n) return;
        const used = store.getState().graph.nodes.filter((o) => o.type === 'useAction' && o.id !== id).map((o) => actionProps(o).stepId);
        const { patch, cleared } = changeAction(actionProps(n), a, used);
        store.actions.setProps(id, { ...patch });
        if (cleared) store.actions.toast('The inputs of ' + cleared + ' are taken out, so ' + (a.action || 'another action') + ' does not get them. Undo brings them back.');
      },
      announce: (text) => store.actions.announce(text),
    });
  }, [store]);
  useEffect(() => {
    let graph = store.getState().graph;
    const stop = store.subscribe(() => {
      const now = store.getState().graph;
      if (now === graph) return;
      graph = now;
      loads.prune((id) => now.nodes.some((n) => n.id === id && n.type === 'useAction'));
    });
    return () => { stop(); loads.prune(() => false); };
  }, [store, loads]);
  return loads;
}

const pickNode = (s: BuilderState): GraphNode | undefined => {
  const sel = s.sel;
  return sel && 'node' in sel ? s.graph.nodes.find((n) => n.id === sel.node) : undefined;
};
const pickEdge = (s: BuilderState): Edge | undefined => {
  const sel = s.sel;
  return sel && 'edge' in sel ? s.graph.edges.find((e) => e.from === sel.edge.from && e.to === sel.edge.to) : undefined;
};

export function SettingsCard() {
  const loads = useLoads();
  const node = useBuilder(pickNode), edge = useBuilder(pickEdge);
  if (node) return <NodeSettings key={node.id} node={node} loads={loads} />;
  if (edge) return <LineSettings edge={edge} />;
  return null;
}

function Shell({ eyebrow, heading, tag, children }: { eyebrow: string; heading: string; tag?: string; children: ReactNode }) {
  const store = useStore(), actions = useActions();
  const close = (): void => { const { sel } = store.getState(); actions.select(null); focusSelected(sel); };
  return (
    <section className="s-shell" aria-label={'Settings: ' + heading} data-settings tabIndex={-1}
      onKeyDown={(e) => {
        // Esc goes back to the block. It stays selected; Esc there closes the settings.
        if (e.key !== 'Escape' || e.nativeEvent.isComposing || (e.target instanceof Element && e.target.closest('dialog'))) return;
        e.stopPropagation();
        e.preventDefault();
        focusSelected(store.getState().sel);
      }}>
      <header className="s-shell__top">
        <div>
          <p className="s-eyebrow">{eyebrow}</p>
          <h2 className="s-title">{heading}{tag ? <span className="s-tag">{tag}</span> : null}</h2>
        </div>
        <button type="button" className="s-icon s-icon--plain" aria-label="Close settings" title="Close" onClick={close}><Glyph name="close" /></button>
      </header>
      <div className="s-shell__body">{children}</div>
    </section>
  );
}

function LineSettings({ edge }: { edge: Edge }) {
  const actions = useActions();
  const nodes = useBuilder((s) => s.graph.nodes);
  const from = nodes.find((n) => n.id === edge.from), to = nodes.find((n) => n.id === edge.to);
  if (!from || !to) return null;
  return (
    <Shell eyebrow="Line" heading={title(to) + ' runs after ' + title(from)}>
      <button type="button" className="s-btn s-btn--bad" onClick={() => { actions.disconnect(edge.from, edge.to); focusCanvas(); actions.announce('Line removed.'); }}>Remove line</button>
    </Shell>
  );
}

function NodeSettings({ node, loads }: { node: GraphNode; loads: Loads }) {
  const actions = useActions();
  const startsJob = useBuilder((s) => s.result.heads[node.id] === true);
  const remove = <button type="button" className="s-btn s-btn--bad" onClick={() => { actions.removeNode(node.id); focusCanvas(); }}>Remove block</button>;
  if (!known(node.type)) {
    return (
      <Shell eyebrow="Block" heading="Unknown block">
        <p className="s-about">The builder does not know this block, so it is left out of the file.</p>
        {remove}
      </Shell>
    );
  }
  const block = BLOCKS[node.type], p = propsOf(node), reg = publishOf(node.type);
  const has = (key: string): boolean => !!p[key as keyof typeof p];
  // The page has its own controls for the settings that are not plain fields.
  const fields = block.fields.filter((f) => !OWN_FIELDS.has(f.key) && (!f.when || has(f.when)) && (!f.whenAny || f.whenAny.some(has))
    && (!f.only || f.only.is.includes(String(p[f.only.key as keyof typeof p]))));
  const empty = node.type === 'runTests' || node.type === 'checkCode' ? block.summary({ ...p, command: '' }) : undefined, file = block.kind === 'file';
  return (
    <Shell eyebrow={block.kind === 'start' ? 'Start' : block.kind === 'jobs' ? 'Big block' : file ? 'File' : 'Small block'} heading={block.title} tag={reg ? 'From the guide' : undefined}>
      <p className="s-about">{block.about}</p>
      {reg ? <p className="s-about">{reg.once} <a href={url(reg.guide + '#' + reg.setup)}>Steps in the {reg.name} guide</a>.</p> : null}
      {reg ? <SetupButton className="s-btn s-btn--small s-btn--start">Files and setup steps</SetupButton> : null}
      <NodeProblems node={node} />
      {startsJob || fields.length || node.type === 'useAction' ? (
        <div className="s-part s-part--form">
          {startsJob ? <BlockField node={node} props={p} field={{ key: 'jobName', label: 'Job name', type: 'text', def: '', help: 'This block starts a job. Empty picks a name for you.' }} /> : null}
          {node.type === 'useAction' ? <ActionFields node={node} loads={loads} /> : fields.map((f) => f.key === 'onManual' ? <ManualField key={f.key} node={node} field={f} props={p} /> : <BlockField key={f.key} node={node} field={f} props={p} placeholder={f.key === 'command' ? empty : undefined} />)}
          {node.type === 'runCommand' ? <TestTick node={node} props={p} /> : null}
          {block.kind === 'start' ? <BlockField node={node} props={p} placeholder="main" field={{ key: 'defaultBranch', label: 'Default branch of your repo', type: 'text', def: '', help: 'Play uses it. It is not written to the file.' }} /> : null}
          {startsJob && block.kind === 'step' ? <><JobPermissions node={node} /><JobSettings node={node} props={p} /></> : null}
        </div>
      ) : null}
      <PinsPart node={node} />
      {block.kind === 'start' || file ? null : node.type === 'useAction' ? <ActionTicks node={node} /> : <NeedsGives node={node} />}
      {block.kind === 'start' || file ? null : <RunsAfter node={node} />}
      <BlockCodePart node={node} />
      {remove}
    </Shell>
  );
}

// The problems of this block, in words: on the canvas only its border shows them.
function NodeProblems({ node }: { node: GraphNode }) {
  const list = useBuilder((s) => s.result.problems).filter((p) => p.node === node.id && p.level !== 'info');
  if (!list.length) return null;
  return <ul className="s-probs" data-node-problems="">{list.map((p, i) => <li key={i} className={'is-' + p.level}>{p.text}</li>)}</ul>;
}

// A command that runs the tests holds the publish block back, as Run tests does.
function TestTick({ node, props: p }: { node: GraphNode; props: AnyProps }) {
  const actions = useActions(), id = fieldId(node.id, 'isTest'), on = countsAsTest(node);
  return (
    <div className="s-field">
      <Check id={id} checked={on} help={id + '-help'} onChange={(yes) => actions.setProps(node.id, { isTest: yes })}>This runs the tests</Check>
      <p className="s-help" id={id + '-help'}>{(p.isTest === undefined && on ? 'The command looks like a test. ' : '') + 'A publish block must wait for it.'}</p>
    </div>
  );
}

// A publish block always adds the button to run by hand: its dry run box is there.
function ManualField({ node, field, props: p }: { node: GraphNode; field: Field; props: AnyProps }) {
  const by = useBuilder((s) => manualBy(s.graph)), id = fieldId(node.id, field.key);
  if (!by) return <BlockField node={node} field={field} props={p} />;
  return (
    <div className="s-field">
      <Check id={id} checked disabled help={id + '-help'} onChange={() => undefined}>{field.label}</Check>
      <p className="s-help" id={id + '-help'}>Always on with {by}: it adds a dry run you start by hand.</p>
    </div>
  );
}

function NeedsGives({ node }: { node: GraphNode }) {
  const graph = useBuilder((s) => s.graph), result = useBuilder((s) => s.result), types = result.types[node.id];
  const { needs, gives } = types ?? io(node), missing = types?.missing ?? [];
  const list = (items: TypeName[], out: boolean) => (
    <ul className="s-types">
      {items.map((t) => {
        const gone = !out && missing.includes(t);
        return <li key={t} className={gone ? 'is-missing' : undefined}><TypeText type={t} out={out} missing={gone} from={out ? undefined : giversOf(graph, result, node.id, t)} /></li>;
      })}
    </ul>
  );
  return (
    <div className="s-part">
      <h3 className="s-head">Needs</h3>
      {needs.length ? list(needs, false) : <p className="s-about">{publishOf(node.type) ? 'Nothing from the blocks above: it gets your code itself. It must come after every test.' : 'Nothing: it can go anywhere after Start.'}</p>}
      <h3 className="s-head">Gives</h3>
      {gives.length ? list(gives, true) : <p className="s-about">Nothing for the blocks below.</p>}
    </div>
  );
}

// Why a block cannot be ticked, in a few words. The full reason is the tooltip.
function shortWhy(why: string, own: string): string {
  const r = reasonParts(why);
  if (r.split) return 'Would split a job.';
  const first = (/^(.*?[.:])(\s|$)/.exec(r.text)?.[1] ?? r.text).replace(/:$/, '.').trim();
  if (!first || first === '.') return why;
  return r.block && r.block !== own ? r.block + ': ' + first : first;
}

function RunsAfter({ node }: { node: GraphNode }) {
  const actions = useActions();
  const graph = useBuilder((s) => s.graph), jobOf = useBuilder((s) => s.result.jobOf);
  const rows = useMemo(() => {
    const others = graph.nodes.filter((o) => o.id !== node.id && !(known(o.type) && BLOCKS[o.type].kind === 'file'));
    return others.map((o) => {
      const on = graph.edges.some((e) => e.from === o.id && e.to === node.id);
      const twin = others.some((x) => x !== o && title(x) === title(o));
      const job = jobOf[o.id], about = known(o.type) ? BLOCKS[o.type].summary(propsOf(o)) : '';
      return {
        id: o.id, on, why: on ? '' : canConnect(graph, o.id, node.id),
        // Blocks with the same title get their job and settings too.
        label: twin ? title(o) + ' (' + [job?.label, about].filter(Boolean).join(', ') + ')' : title(o),
      };
    });
  }, [graph, jobOf, node.id]);
  if (!rows.length) return null;
  return (
    <fieldset className="s-part s-set--ticks">
      <legend>Runs after</legend>
      {rows.map((r) => (
        <Check key={r.id} id={'after-' + node.id + '-' + r.id} checked={r.on} disabled={!!r.why} title={r.why || undefined}
          onChange={(on) => { if (on) actions.connect(r.id, node.id); else actions.disconnect(r.id, node.id); }}>
          {r.label}{r.why ? <span className="s-why">{shortWhy(r.why, title(node))}</span> : null}
        </Check>
      ))}
    </fieldset>
  );
}

// The code this block adds to the file.
function BlockCodePart({ node }: { node: GraphNode }) {
  const graph = useBuilder((s) => s.graph), result = useBuilder((s) => s.result);
  const code = useMemo(() => blockCode(graph, node.id, result), [graph, node.id, result]);
  const problem = result.problems.find((p) => p.node === node.id && p.level !== 'info');
  return (
    <div className="s-part">
      <h3 className="s-head">Code</h3>
      {code?.code
        ? <><CodeBox code={code.code} lang={code.lang} maxLines={CODE_LINES} file={code.file} label={'Code of ' + title(node)} />{code.note ? <p className="s-help">{code.note}</p> : null}</>
        : <p className="s-about">{!problem || problem.text.startsWith('Not joined') ? 'Join this block to Start to see its code.' : 'The code shows here when the problem is fixed.'}</p>}
    </div>
  );
}
