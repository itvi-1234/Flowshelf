// What the token of a job may do: the list in the settings of the block that starts the job, and
// the hint of an action that needs more.
import { knownAction } from '../actions/search.ts';
import { PERMISSION_SCOPES } from '../core/builder.ts';
import type { GraphNode } from '../core/types.ts';
import { Glyph, fieldId } from './Fields.tsx';
import { headOf } from './reasons.ts';
import { useActions, useBuilder } from './useBuilder.ts';

type Scopes = Record<string, 'read' | 'write'>;

// The permissions a block holds for its job, as they were saved.
export function scopesOf(n: GraphNode | undefined): Scopes {
  const p = n?.props, v = p && typeof p === 'object' && 'jobPermissions' in p ? p.jobPermissions : null;
  return v && typeof v === 'object' && !Array.isArray(v) ? { ...v } as Scopes : {};
}

export function JobPermissions({ node }: { node: GraphNode }) {
  const actions = useActions(), has = scopesOf(node), id = fieldId(node.id, 'perm');
  const save = (next: Scopes): void => actions.setProps(node.id, { jobPermissions: next });
  const free = Object.keys(PERMISSION_SCOPES).filter((k) => !Object.hasOwn(has, k));
  const remove = (scope: string): void => {
    const { [scope]: _, ...rest } = has;
    save(rest);
    document.getElementById(id)?.focus({ preventScroll: true });
  };
  return (
    <fieldset className="s-set s-set--ticks" data-permissions="">
      <legend>Job permissions</legend>
      <p className="s-help" id={id + '-help'}>The job can read your code. Add more only when a step needs it.</p>
      {Object.keys(has).map((k) => {
        // A saved graph can hold a name that GitHub does not know.
        const values: readonly string[] = Object.hasOwn(PERMISSION_SCOPES, k) ? PERMISSION_SCOPES[k]! : [];
        return (
          <div className="s-perm" key={k}>
            <span className="s-key">{k}</span>
            <select aria-label={'Access to ' + k} value={has[k]} disabled={values.length < 2} onChange={(e) => save({ ...has, [k]: e.target.value === 'write' ? 'write' : 'read' })}>
              {(values.includes(has[k]!) ? values : [has[k]!, ...values]).map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
            <button type="button" className="s-icon" title="Remove" aria-label={'Remove ' + k} onClick={() => remove(k)}><Glyph name="close" /></button>
          </div>
        );
      })}
      <select id={id} aria-label="Add a permission" aria-describedby={id + '-help'} value="" onChange={(e) => { const k = e.target.value; if (k) save({ ...has, [k]: PERMISSION_SCOPES[k]![0]! }); }}>
        <option value="">Add a permission…</option>
        {free.map((k) => <option key={k} value={k}>{k}</option>)}
      </select>
    </fieldset>
  );
}

// 'contents: write and pull-requests: write'.
function scopeText(need: Readonly<Scopes>): string { return Object.keys(need).map((k) => k + ': ' + need[k]).join(' and '); }

// For an action of our list that needs more than contents: read.
export function ActionNeeds({ node, action }: { node: GraphNode; action: string }) {
  const actions = useActions(), result = useBuilder((s) => s.result), nodes = useBuilder((s) => s.graph.nodes);
  const known = knownAction(action);
  if (!known?.needs) return null;
  const head = headOf(result, nodes, node.id), has = scopesOf(head), need = known.needs;
  const missing: Scopes = {};
  for (const k of Object.keys(need)) if (has[k] !== 'write' && has[k] !== need[k]) missing[k] = need[k]!;
  if (!Object.keys(missing).length) return null;
  return (
    <div className="s-needs" data-action-needs="">
      <p>Needs <b>{scopeText(missing)}</b>{known.when ? ' ' + known.when : ''}.{head ? '' : ' Join this block to Start to add it.'}</p>
      {head ? <button type="button" className="s-btn s-btn--small" onClick={() => {
        actions.setProps(head.id, { jobPermissions: { ...has, ...missing } });
        actions.announce('Added ' + scopeText(missing) + ' to the job.');
      }}>Add</button> : null}
    </div>
  );
}
