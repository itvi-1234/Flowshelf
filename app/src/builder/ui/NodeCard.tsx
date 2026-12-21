// One block on the canvas. The canvas handles the mouse; this only draws, and tells when it
// gets the keyboard focus.
import { memo, useLayoutEffect, useRef, useState } from 'react';
import { BLOCKS, io, known, props as propsOf, publishOf, TYPES } from '../core/builder.ts';
import type { GraphNode, JobLabel, TypeCheck, TypeName } from '../core/types.ts';
import type { PlayStatus } from './contract.ts';
import { useActions } from './useBuilder.ts';
import { Icon } from './Icon.tsx';
import { iconOf } from './more-icons.ts';

interface Props {
  node: GraphNode;
  job: JobLabel | undefined;
  types: TypeCheck | undefined;
  bad: 'error' | 'warn' | undefined;
  selected: boolean;
  dragging: boolean;
  // A line is being drawn from this block, or can (or cannot) end here.
  linking: boolean;
  drop: 'can' | 'no' | null;
  over: boolean;
  play: PlayStatus | undefined;
  // Changes when the web font has loaded: chips are measured again.
  fonts: number;
  // Start: a publish block adds the button to run it by hand.
  byHand: boolean;
  // The text under the title, when the settings of the block alone would say something else.
  sum?: string;
}

export const NodeCard = memo(function NodeCard({ node: n, job, types, bad, selected, dragging, linking, drop, over, play, fonts, byHand, sum }: Props) {
  const actions = useActions();
  if (!known(n.type)) return null;
  const b = BLOCKS[n.type], own = propsOf(n), start = b.kind === 'start', file = b.kind === 'file', p = byHand ? { ...own, onManual: true } : own, summary = sum ?? b.summary(p);
  const x = types ?? io(n), missing = types ? types.missing : [];
  const cls = ['bnode', 'bnode--' + b.kind, selected && 'is-selected', bad && 'has-problem', bad === 'error' && 'has-error', !job && !start && !file && 'is-loose',
    dragging && 'is-dragging', linking && 'is-linking', drop && drop + '-drop', play && 'is-play-' + play].filter(Boolean).join(' ');
  const label = b.title + '. ' + summary + (start ? '' : file ? '. A file of its own' : (job ? '. Job: ' + job.label : '. Not joined to Start') +
    '. Needs ' + (x.needs.join(', ') || 'nothing') + (missing.length ? ', missing ' + missing.join(', ') : '') +
    '; gives ' + (x.gives.join(', ') || 'nothing')) + '. Enter opens its settings, arrow keys move it, Delete removes it.';
  // A block with a job of its own shows only the mark of the job: its name would say the same again.
  const alone = !!job && 'solo' in b && !!b.solo && !own.jobName?.trim();
  const style: React.CSSProperties & { '--job'?: string } = { left: n.x, top: n.y };
  if (job) style['--job'] = `var(--job-${job.n % 6})`;
  return (
    <div className={cls} data-id={n.id} data-part={play === 'part' ? 'Built, not ' + (publishOf(n.type)?.did ?? 'published') : undefined} tabIndex={0} role="button" aria-pressed={selected} aria-label={label} style={style}>
      {start || file ? null : (
        <span className={'bport bport--in' + (missing.length ? ' is-missing' : '') + (over ? ' is-target' : '')} data-port="in"
          title={x.needs.length ? 'Needs: ' + x.needs.join(', ') : 'Needs nothing'} />
      )}
      <div className="bnode__head"><Icon name={iconOf(n.type, b.icon)} /><span className="bnode__title">{b.title}</span></div>
      <div className="bnode__sub">
        <span className="bnode__sum" title={summary}>{summary}</span>
        {start ? null : <span className={'bnode__job' + (alone ? ' bnode__job--own' : '')} title={job ? 'This block runs in the job ' + job.label : undefined}>{alone ? null : job ? job.label : file ? 'File' : 'Not joined'}</span>}
      </div>
      {start ? <div className="bnode__io"><span className="bnode__iolbl">starts the run</span></div>
        : file ? <div className="bnode__io"><span className="bnode__iolbl">needs no line</span></div>
        : <IoRow key={[x.needs, x.gives, missing, fonts].join('|')} needs={x.needs} gives={x.gives} missing={missing} none={b.kind === 'jobs' ? 'no tests before it' : 'needs nothing'} />}
      {file ? null : <span className="bport bport--out" data-port="out" title="Drag from here to the block that runs next" />}
      {/* A mouse and touch shortcut. By keyboard: Delete, or Remove block in the settings. */}
      <button className="bnode__x" type="button" tabIndex={-1} aria-hidden="true" title={'Remove ' + b.title}
        onClick={(e) => { e.stopPropagation(); actions.removeNode(n.id); }}>
        <Icon name="close" />
      </button>
    </div>
  );
});

// needs → gives, as small chips. When they do not fit, the last needs fold into one "+2" chip (a
// missing need is kept longest); then the words become dashes and the last chip is cut.
function IoRow({ needs, gives, missing, none }: { needs: TypeName[]; gives: TypeName[]; missing: TypeName[]; none: string }) {
  const row = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const last = needs.length + 2;
  useLayoutEffect(() => {
    const el = row.current;
    if (el && step < last && el.scrollWidth > el.clientWidth) setStep(step + 1);
  }, [step, last]);
  const isMissing = (t: TypeName) => missing.includes(t);
  const order = [...needs.filter((t) => !isMissing(t)).reverse(), ...needs.filter(isMissing).reverse()];
  const folded = order.slice(0, Math.min(step, needs.length)), shown = needs.filter((t) => !folded.includes(t));
  const short = step > needs.length;
  const name = (t: TypeName) => TYPES[t].label;
  return (
    <div className={'bnode__io' + (step >= last ? ' is-squeezed' : '')} ref={row}>
      {needs.length ? null : <span className="bnode__iolbl" title={none}>{short ? '–' : none}</span>}
      {shown.map((t) => <span key={t} className={'btype' + (isMissing(t) ? ' is-missing' : '')}>{name(t)}</span>)}
      {folded.length ? (
        <span className={'btype btype--more' + (folded.some(isMissing) ? ' is-missing' : '')} title={'Also needs: ' + folded.map(name).join(', ')}>+{folded.length}</span>
      ) : null}
      <span className="bnode__arrow" aria-hidden="true">→</span>
      {gives.map((t) => <span key={t} className="btype btype--out">{name(t)}</span>)}
      {gives.length ? null : <span className="bnode__iolbl" title="gives nothing">{short ? '–' : 'nothing'}</span>}
    </div>
  );
}
