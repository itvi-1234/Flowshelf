// More settings of a job, in the settings of the block that starts it: environment, a condition
// and variables.
import { useState } from 'react';
import type { AnyProps, GraphNode } from '../core/types.ts';
import { envEntries } from '../core/job-extra.ts';
import { BlockField, Glyph, fieldId } from './Fields.tsx';
import { useActions, useBuilder } from './useBuilder.ts';

type Row = [name: string, value: string];
const toObject = (rows: Row[]): Record<string, string> => Object.fromEntries(rows.filter(([k]) => k));

export function JobSettings({ node, props: p }: { node: GraphNode; props: AnyProps }) {
  const used = envEntries(p).length + Number(!!p.jobEnvironment) + Number(!!p.jobIf);
  // Open when something is set. After that the user opens and closes it.
  const [open, setOpen] = useState(used > 0);
  const adds = useBuilder((s) => s.result.adds?.[node.id]);
  return (
    <>
      {adds ? <p className="s-help" data-job-adds="">The blocks of this job add: {Object.entries(adds).map(([k, v]) => k + ': ' + v).join(', ')}.</p> : null}
      <details className="s-more-set" data-job-settings="" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>More job settings{used ? ' (' + used + ')' : ''}</summary>
        <BlockField node={node} props={p} field={{ key: 'jobEnvironment', label: 'Environment', type: 'text', def: '', help: 'The name of an environment in your repo settings, like production. It can hold its own secrets and ask a person before the job runs. GitHub makes it without any rules when it is not there.' }} />
        <BlockField node={node} props={p} field={{ key: 'jobIf', label: 'Run only if', type: 'text', def: '', help: "Like github.event_name != 'pull_request'. Jobs after a skipped job are skipped too." }} />
        <EnvRows node={node} props={p} />
      </details>
    </>
  );
}

function EnvRows({ node, props: p }: { node: GraphNode; props: AnyProps }) {
  const actions = useActions(), saved = envEntries(p), id = fieldId(node.id, 'env');
  // A row without a name is not saved yet, and two rows can have the same name while typing.
  const [typed, setTyped] = useState<Row[]>(saved);
  const same = JSON.stringify(Object.entries(toObject(typed))) === JSON.stringify(saved), rows = same ? typed : saved;
  const twin = rows.find(([k], i) => k && rows.findIndex((r) => r[0] === k) !== i)?.[0], nameless = rows.some(([k, v]) => !k && v);
  const change = (next: Row[]): void => { setTyped(next); actions.setProps(node.id, { jobEnv: toObject(next) }); };
  return (
    <fieldset className="s-set s-set--ticks" data-job-env="">
      <legend>Variables</legend>
      <p className="s-help" id={id + '-help'}>Every step of the job can read them. For a secret write {'${{ secrets.NAME }}'}, never the value.</p>
      {rows.map(([k, v], i) => (
        <div className="s-env" key={i}>
          <input type="text" aria-label={'Name of variable ' + (i + 1)} placeholder="NAME" value={k} spellCheck={false} autoComplete="off" onChange={(e) => change(rows.map((r, n) => (n === i ? [e.target.value.trim(), r[1]] : r)))} />
          <input type="text" aria-label={'Value of ' + (k || 'variable ' + (i + 1))} placeholder="value" value={v} spellCheck={false} autoComplete="off" onChange={(e) => change(rows.map((r, n) => (n === i ? [r[0], e.target.value] : r)))} />
          <button type="button" className="s-icon" title="Remove" aria-label={'Remove ' + (k || 'variable ' + (i + 1))} onClick={() => { change(rows.filter((_, n) => n !== i)); document.getElementById(id)?.focus({ preventScroll: true }); }}><Glyph name="close" /></button>
        </div>
      ))}
      {twin || nameless ? <p className="s-note" role="status">{twin ? 'Two variables have the name ' + twin + '. Only the last one is in the file.' : 'A variable without a name is not in the file.'}</p> : null}
      <button type="button" id={id} className="s-btn s-btn--small s-btn--start" aria-describedby={id + '-help'} onClick={() => setTyped([...rows, ['', '']])}>Add a variable</button>
    </fieldset>
  );
}
