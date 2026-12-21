// The settings of a Use an action block. The user finds an action by its name (or types
// owner/repo@version); its inputs and outputs then show as fields. Text from GitHub is only shown as text.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { copyText } from '../../lib/copy.ts';
import { TYPES, props as propsOf } from '../core/builder.ts';
import { ACTION_GIVES, ACTION_NEEDS } from '../core/compile.ts';
import { isSha, parseActionRef } from '../core/action-meta.ts';
import type { ActionInput, ActionMetaInfo, ActionProps, GraphNode, TypeName } from '../core/types.ts';
import { ActionBox, VersionPicker } from '../actions/ActionBox.tsx';
import { nextPick, onPick, takePick } from '../actions/picks.ts';
import { actionText } from './action-load.ts';
import type { Loads } from './action-load.ts';
import { Check, Clamp, Glyph, TextField, TypeText, fieldId } from './Fields.tsx';
import { ActionNeeds } from './Permissions.tsx';
import { useActions, useBuilder } from './useBuilder.ts';
import '../../styles/actions.css';

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
// Sets a key on a plain object, also a name such as __proto__.
function put(o: Record<string, string>, k: string, v: string): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}
function valueOf(o: Record<string, string>, k: string): string { return own(o, k) ? o[k] ?? '' : ''; }
function focusId(id: string): void { document.getElementById(id)?.focus({ preventScroll: true }); }

export function actionProps(n: GraphNode): ActionProps { return propsOf(n) as ActionProps; }

export function ActionFields({ node, loads }: { node: GraphNode; loads: Loads }) {
  const actions = useActions();
  const p = actionProps(node), id = node.id;
  const idle = (): ReturnType<Loads['get']> => loads.get(id);
  const s = useSyncExternalStore(loads.subscribe, idle, idle);
  const field = fieldId(id, 'action'), saved = actionText(p);
  const text = s.draft ?? saved;
  // The typed text is not what the block uses yet.
  const waiting = !s.loading && s.draft !== null && s.draft.trim() !== '' && s.draft.trim() !== saved;
  const note = waiting && p.meta ? 'The block still uses ' + saved + '.' : '';
  const busy = s.loading !== '' && (s.draft === null || actionText(parseActionRef(s.draft)) === s.loading);

  // An action picked in the blocks list.
  const asked = (): string => nextPick(id), picked = useSyncExternalStore(onPick, asked, asked);
  useEffect(() => {
    const action = picked && takePick(id);
    if (action) void loads.pick(id, action);
  }, [picked]);

  // A new value replaces the old one in its place; no value takes the input out.
  const setWith = (key: string, v: string | null): void => {
    const w: Record<string, string> = {};
    for (const k of Object.keys(p.with)) if (k !== key) put(w, k, valueOf(p.with, k)); else if (v !== null) put(w, k, v);
    if (v !== null && !own(p.with, key)) put(w, key, v);
    actions.setProps(id, { with: w });
  };

  return (
    <>
      <div className="s-field">
        <label htmlFor={field}>Action</label>
        <ActionBox id={field} loadId={fieldId(id, 'load')} value={text} state={s} busy={busy} onType={(v) => loads.type(id, v)}
          onLeave={() => loads.leave(id)} onLoad={() => { void loads.load(id); }} onPick={(a) => { void loads.pick(id, a); }} />
        <p className="s-help" id={field + '-help'}>Type what it does, or owner/repo.</p>
        <p className={'s-status' + (s.error ? ' is-error' : '')} id={field + '-status'}>
          {s.loading ? 'Loading ' + s.loading + '\u2026' : s.error || (!waiting ? s.note : parseActionRef(text).action ? 'Click Load to use this one.' : '')}
          {note ? ' ' + note : ''}
        </p>
      </div>
      <ActionCard p={p}>
        {p.meta ? <VersionPicker key={p.action + '@' + p.sha} id={fieldId(id, 'versions')} action={p.action} current={p.ref} versions={loads.versions}
          onPick={(v) => { void loads.pick(id, p.action, v); }} /> : null}
      </ActionCard>
      <ActionNeeds node={node} action={p.action} />
      {p.meta
        // A new action.yml gets new fields: nothing of the old ones stays open or focused.
        ? <Inputs key={p.action + '@' + p.sha} id={id} p={p} meta={p.meta} setWith={setWith} />
        : <HandInputs key="hand" id={id} p={p} busy={busy} save={(w) => actions.setProps(id, { with: w })} />}
      <TextField id={fieldId(id, 'stepName')} label="Step name" value={p.stepName} placeholder={p.meta?.name || p.action || 'Use an action'}
        onChange={(v) => actions.setProps(id, { stepName: v })} />
      <TextField id={fieldId(id, 'stepId')} label="Step id" value={p.stepId} help="Lets later steps read this action’s outputs."
        onChange={(v) => actions.setProps(id, { stepId: v })} />
      <Outputs id={id} p={p} />
    </>
  );
}

// The name of the action, what it does, its version and the commit it is pinned to.
function ActionCard({ p, children }: { p: ActionProps; children?: ReactNode }) {
  if (!p.action) return null;
  const r = isSha(p.sha) ? parseActionRef(p.action + '@' + p.sha) : null;
  if (!p.meta && (!r || r.error)) return null;
  const named = p.ref && p.ref !== p.sha && p.ref !== 'HEAD' ? p.ref + ', pinned to commit ' : 'Pinned to commit ';
  return (
    <div className="s-card">
      {p.meta ? <p className="s-card__name">{p.meta.name || p.action}</p> : null}
      {p.meta?.description.trim() ? <Clamp key={p.sha} text={p.meta.description.trim()} className="s-card__desc" /> : null}
      {r && !r.error ? (
        <p className="s-pin">
          <Glyph name="check" />
          <a href={'https://github.com/' + [r.owner, r.repo, 'tree', p.sha, ...r.sub.split('/').filter(Boolean)].map(encodeURIComponent).join('/')} target="_blank" rel="noopener noreferrer">
            {named}<code>{p.sha.slice(0, 7)}</code>
          </a>
        </p>
      ) : null}
      {p.ref === 'HEAD' && r && !r.error ? <p className="s-pin is-note">This is a commit of the default branch, not a release.</p> : null}
      {children}
    </div>
  );
}

type SetWith = (key: string, v: string | null) => void;

function Inputs({ id, p, meta, setWith }: { id: string; p: ActionProps; meta: ActionMetaInfo; setWith: SetWith }) {
  const names = Object.keys(meta.inputs);
  const live = names.filter((k) => !meta.inputs[k]!.deprecated.trim()), old = names.filter((k) => !live.includes(k));
  // Values for names this action does not have, typed by hand or from another version.
  const extra = Object.keys(p.with).filter((k) => !own(meta.inputs, k));
  const [open, setOpen] = useState(() => old.some((k) => valueOf(p.with, k) !== ''));
  const box = useRef<HTMLFieldSetElement>(null);
  const show = (k: string) => (
    <InputField key={k} id={fieldId(id, 'in-' + names.indexOf(k))} name={k} input={meta.inputs[k]!} value={valueOf(p.with, k)} onChange={(v) => setWith(k, v === '' ? null : v)} />
  );
  return (
    <fieldset className="s-set" ref={box} tabIndex={-1}>
      <legend>Inputs</legend>
      {names.length ? live.map(show) : <p className="s-help">This action has no inputs.</p>}
      {old.length ? (
        <details className="s-old" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>Deprecated inputs ({old.length})</summary>
          <div className="s-old__in">{old.map(show)}</div>
        </details>
      ) : null}
      {extra.map((k) => (
        <ExtraInput key={k} id={fieldId(id, 'x-' + k)} name={k} value={valueOf(p.with, k)} onChange={(v) => setWith(k, v)}
          onRemove={() => { setWith(k, null); box.current?.focus({ preventScroll: true }); }} />
      ))}
    </fieldset>
  );
}

// A value that may run over more lines gets a text area. It stays one while the user types.
function useArea(value: string, input?: ActionInput): boolean {
  const [area] = useState(() => value.includes('\n') || (!!input && (input.default.includes('\n') || /\b(list|lines?|multi-?line|newlines?)\b/i.test(input.description))));
  return area;
}

function InputField({ id, name, input, value, onChange }: { id: string; name: string; input: ActionInput; value: string; onChange(v: string): void }) {
  const area = useArea(value, input);
  const old = input.deprecated.trim(), about = input.description.trim();
  const help = [old ? id + '-old' : '', about ? id + '-help' : ''].filter(Boolean).join(' ') || undefined;
  const shared = { id, value, spellCheck: false, 'aria-required': input.required || undefined, 'aria-describedby': help };
  const lines = Math.min(6, Math.max(2, value.split('\n').length, input.default.split('\n').length));
  return (
    <div className="s-field">
      <label htmlFor={id}><span className="s-key">{name}</span>{input.required ? <span className="s-req">required</span> : null}</label>
      {area
        ? <textarea {...shared} rows={lines} placeholder={input.default || undefined} onChange={(e) => onChange(e.target.value)} />
        : <input {...shared} type="text" autoComplete="off" placeholder={input.default || undefined} onChange={(e) => onChange(e.target.value)} />}
      {old ? <Clamp id={id + '-old'} text={old} className="s-help is-warn" /> : null}
      {about ? <Clamp id={id + '-help'} text={about} /> : null}
    </div>
  );
}

function ExtraInput({ id, name, value, onChange, onRemove }: { id: string; name: string; value: string; onChange(v: string): void; onRemove(): void }) {
  const area = useArea(value);
  const shared = { id, value, spellCheck: false, 'aria-describedby': id + '-help' };
  return (
    <div className="s-field">
      <div className="s-between">
        <label htmlFor={id} className="s-key">{name}</label>
        <button type="button" className="s-link s-link--bad" aria-label={'Remove ' + name} onClick={onRemove}>Remove</button>
      </div>
      {area
        ? <textarea {...shared} rows={3} onChange={(e) => onChange(e.target.value)} />
        : <input {...shared} type="text" autoComplete="off" onChange={(e) => onChange(e.target.value)} />}
      <p className="s-help is-warn" id={id + '-help'}>This action has no input with this name.</p>
    </div>
  );
}

// Names and values typed by hand, for an action that is not loaded.
interface Row { key: number; name: string; value: string; area: boolean }
function rowsOf(w: Record<string, string>): Row[] {
  return Object.keys(w).map((name, key) => ({ key, name, value: valueOf(w, name), area: valueOf(w, name).includes('\n') }));
}
function withOf(rows: Row[]): Record<string, string> {
  const w: Record<string, string> = {};
  // A later row with the same name wins.
  for (const r of rows) if (r.name.trim()) put(w, r.name.trim(), r.value);
  return w;
}
function HandInputs({ id, p, busy, save }: { id: string; p: ActionProps; busy: boolean; save(w: Record<string, string>): void }) {
  // Kept here too, for rows that have no name yet.
  const [rows, setRows] = useState<Row[]>(() => rowsOf(p.with));
  const [focus, setFocus] = useState('');
  useEffect(() => { if (focus) { focusId(focus); setFocus(''); } }, [focus]);
  // The inputs changed somewhere else, for example by Undo.
  const saved = JSON.stringify(p.with);
  useEffect(() => { setRows((now) => (JSON.stringify(withOf(now)) === saved ? now : rowsOf(p.with))); }, [saved]);
  const set = (next: Row[]): void => { setRows(next); save(withOf(next)); };
  const change = (key: number, patch: Partial<Row>): void => set(rows.map((r) => r.key === key ? { ...r, ...patch } : r));
  const nameId = (key: number): string => fieldId(id, 'hk-' + key), addId = fieldId(id, 'hadd');
  return (
    <fieldset className="s-set">
      <legend>Inputs</legend>
      <p className="s-help">{busy ? 'They show here when the action is loaded.' : p.action ? 'Load the action to see its inputs, or add them here.' : 'Pick an action to see its inputs, or add them here.'}</p>
      {rows.map((r, i) => {
        const value = { id: fieldId(id, 'hv-' + r.key), value: r.value, spellCheck: false, placeholder: 'value', 'aria-label': 'Value' + (r.name ? ' of ' + r.name : '') };
        return (
          <div className="s-kv" key={r.key}>
            <input id={nameId(r.key)} type="text" value={r.name} placeholder="name" aria-label="Input name" spellCheck={false} autoComplete="off" onChange={(e) => change(r.key, { name: e.target.value })} />
            {r.area
              ? <textarea {...value} rows={3} onChange={(e) => change(r.key, { value: e.target.value })} />
              : <input {...value} type="text" autoComplete="off" onChange={(e) => change(r.key, { value: e.target.value })} />}
            <button type="button" className="s-icon" title="Remove" aria-label={'Remove input' + (r.name ? ' ' + r.name : '')}
              onClick={() => {
                const next = rows.filter((x) => x !== r), to = next[Math.min(i, next.length - 1)];
                set(next);
                setFocus(to ? nameId(to.key) : addId);
              }}><Glyph name="close" /></button>
          </div>
        );
      })}
      <button type="button" className="s-btn s-btn--start" id={addId}
        onClick={() => {
          const key = Math.max(-1, ...rows.map((r) => r.key)) + 1;
          setRows([...rows, { key, name: '', value: '', area: false }]);
          setFocus(nameId(key));
        }}>Add input</button>
    </fieldset>
  );
}

// The outputs of the action, and the text a later step reads each one with.
function Outputs({ id, p }: { id: string; p: ActionProps }) {
  const outputs = p.meta?.outputs ?? {}, names = Object.keys(outputs);
  if (!names.length) return null;
  const step = p.stepId.trim(), ok = /^[A-Za-z_][A-Za-z0-9_-]*$/.test(step);
  return (
    <div className="s-outs">
      <h3 className="s-head">Outputs</h3>
      {ok ? null : <p className="s-help">{step ? 'Fix the step id to read the outputs.' : 'Add a step id to read these in later steps.'}</p>}
      <ul>
        {names.map((k) => (
          <li key={k}>
            <span className="s-key">{k}</span>
            {outputs[k]!.description.trim() ? <Clamp text={outputs[k]!.description.trim()} /> : null}
            {ok ? <Expression id={fieldId(id, 'cp-' + k)} name={k} text={'${{ steps.' + step + '.outputs.' + k + ' }}'} /> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
function Expression({ id, name, text }: { id: string; name: string; text: string }) {
  return (
    <div className="s-expr">
      <code>{text}</code>
      <CopyButton id={id} text={text} label={'Copy how to read ' + name} />
    </div>
  );
}

// Says Copied for a moment after a click. next: what to do then, read out too. ask: a question that
// may come first; it runs the copy with true when the user goes on although something is wrong.
export function CopyButton({ text, label, id, disabled, next, ask }: { text: string; label: string; id?: string; disabled?: boolean; next?: string; ask?: (go: (anyway: boolean) => void) => void }) {
  const actions = useActions();
  const [done, setDone] = useState<'' | 'done' | 'warned'>('');
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(''), 1500);
    return () => clearTimeout(t);
  }, [done]);
  const copy = async (anyway: boolean): Promise<void> => {
    const ok = await copyText(text);
    setDone(!ok ? '' : anyway ? 'warned' : 'done');
    if (ok) actions.announce((anyway ? 'Copied. Something in it still needs a fix.' : 'Copied.') + (next ? ' ' + next : ''));
    else actions.toast('Could not copy. Select the text and copy it.');
  };
  return (
    <button type="button" id={id} className={'s-btn s-btn--small' + (done ? ' is-' + done : '')} disabled={disabled} aria-label={label} title={next ? label : undefined}
      onClick={() => { if (ask) ask((anyway) => { void copy(anyway); }); else void copy(false); }}>
      <Glyph name={done ? 'check' : 'copy'} />{done ? 'Copied' : 'Copy'}
    </button>
  );
}

// The builder cannot see inside an action, so the user ticks what it needs and gives.
export function ActionTicks({ node }: { node: GraphNode }) {
  const actions = useActions();
  const missing = useBuilder((s) => s.result.types[node.id]?.missing);
  const p = actionProps(node);
  const group = (kind: 'needs' | 'gives', list: readonly TypeName[]) => (
    <fieldset className="s-set s-set--ticks">
      <legend>{kind === 'needs' ? 'Needs' : 'Gives'}</legend>
      {list.filter((t) => own(TYPES, t)).map((t) => {
        const on = p[kind].includes(t), gone = kind === 'needs' && on && !!missing?.includes(t);
        return (
          <Check key={t} id={fieldId(node.id, kind + '-' + t)} checked={on} className={gone ? 'is-missing' : undefined}
            onChange={(yes) => actions.setProps(node.id, { [kind]: list.filter((x) => x === t ? yes : p[kind].includes(x)) })}>
            <TypeText type={t} out={kind === 'gives'} missing={gone} />
          </Check>
        );
      })}
    </fieldset>
  );
  return (
    <div className="s-part">
      <p className="s-help">The builder cannot see inside the action. Tick what it needs and gives.</p>
      {group('needs', ACTION_NEEDS)}
      {group('gives', ACTION_GIVES)}
    </div>
  );
}
