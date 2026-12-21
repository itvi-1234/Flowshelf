// What a Use an action block keeps when its action changes. No DOM in here.
import { stepIdFor } from '../actions/search.ts';
import type { ActionProps } from '../core/types.ts';
import type { SavedAction } from './action-load.ts';

export interface ActionChange {
  patch: Partial<ActionProps>;
  // The action whose inputs are taken out, or ''.
  cleared: string;
}

// was: the settings of the block. next: the action it gets. used: the step ids of the other blocks.
export function changeAction(was: ActionProps, next: SavedAction, used: readonly string[]): ActionChange {
  const patch: Partial<ActionProps> = { action: next.action, ref: next.ref, sha: next.sha, meta: next.meta };
  // GitHub reads upper and lower case in a name as the same. Another version is the same action.
  const other = was.action !== '' && was.action.toLowerCase() !== next.action.toLowerCase();
  // An input can hold a secret that is only for the old action.
  const cleared = other && Object.keys(was.with).length ? was.action : '';
  if (cleared) patch.with = {};
  // A loaded action with outputs gets a step id, so later steps can read them.
  const before = was.meta ? was.action : '';
  if (next.meta && next.action !== before) {
    // An id the user typed stays. One made here for the old action goes with it.
    const typed = was.stepId.trim() && !(before && was.stepId === stepIdFor(before, used));
    if (!typed) patch.stepId = Object.keys(next.meta.outputs).length ? stepIdFor(next.action, used) : '';
  }
  return { patch, cleared };
}
