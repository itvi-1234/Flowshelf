// In the top bar: Play, what happens on GitHub, and the "Make tests fail" switch.
import type { KeyboardEvent } from 'react';
import { useActions } from '../ui/useBuilder.ts';
import type { EventId } from './events.ts';
import { PREVIEW_NOTE } from './plan.ts';
import { usePlayer } from './player.tsx';

export function PlayControls() {
  const actions = useActions(), p = usePlayer();
  const on = p.frames.length > 0 && !p.frames[p.at]!.done;

  function onPlay(): void {
    if (on) p.stop();
    else if (p.blocked) actions.toast(p.blocked);
    else p.start();
  }
  // The log is far away for the keyboard: the arrows step from here too.
  function onKey(e: KeyboardEvent): void {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by || p.frames.length < 2 || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    p.step(by);
  }
  return (
    <div className="play">
      <button type="button" className={'play-btn' + (on ? ' is-on' : '')} aria-disabled={!on && !!p.blocked} aria-describedby="play-note" data-play=""
        title={on ? 'Stop the preview. The left and right arrow keys step.' : p.blocked || 'See what GitHub does with this file, and why. ' + PREVIEW_NOTE} onClick={onPlay} onKeyDown={onKey}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          {on ? <rect x="2" y="2" width="8" height="8" rx="1.5" /> : <path d="M3 1.6v8.8a.5.5 0 0 0 .77.42l6.8-4.4a.5.5 0 0 0 0-.84l-6.8-4.4A.5.5 0 0 0 3 1.6Z" />}
        </svg>
        <span>{on ? 'Stop' : 'Play'}</span>
      </button>
      <span id="play-note" hidden>{(!on && p.blocked ? p.blocked + ' ' : '') + PREVIEW_NOTE}</span>
      <select className="play-event" aria-label="What happens on GitHub" title="What happens on GitHub" data-play-event="" value={p.event} onChange={(e) => p.setEvent(e.target.value as EventId)}>
        {p.events.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
      </select>
      <button type="button" role="switch" className="play-switch" aria-label="Make tests fail" aria-checked={p.fail} aria-disabled={!!p.noTests} aria-describedby="play-switch-note"
        title={p.noTests || 'See what happens when your tests fail'} onClick={() => { if (p.noTests) actions.toast(p.noTests); else p.toggleFail(); }}>
        <span className="play-long">Make tests fail</span><span className="play-short">Fail tests</span>
        <i aria-hidden="true" />
      </button>
      <span id="play-switch-note" hidden>{p.noTests}</span>
    </div>
  );
}
