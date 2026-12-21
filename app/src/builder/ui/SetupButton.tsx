// Opens the list of files and the setup steps. It sits beside Copy and in the publish blocks.
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PUBLISH } from '../core/builder.ts';
import { Checklist } from '../share/Checklist.tsx';
import { makeChecklist } from '../share/checklist.ts';
import { useBuilder } from './useBuilder.ts';

export function SetupButton({ className, children }: { className: string; children?: string }) {
  const graph = useBuilder((s) => s.graph), result = useBuilder((s) => s.result);
  const [open, setOpen] = useState(false), btn = useRef<HTMLButtonElement>(null);
  const steps = useMemo(() => makeChecklist(graph, result, null, PUBLISH).items.length, [graph, result]);
  const n = result.files.filter((f) => !f.into).length;
  if (!steps && !open) return null;
  return (
    <>
      <button type="button" className={className} ref={btn} data-setup="" title="The files to add, and what to set on GitHub and on the registry" onClick={() => setOpen(true)}>
        {children ?? (n > 1 ? n + ' files + setup' : 'Setup')}
      </button>
      {/* Outside of the card and the panel, so their styles do not reach it. */}
      {open ? createPortal(<Checklist onClose={() => { setOpen(false); btn.current?.focus(); }} />, document.querySelector('[data-builder]') ?? document.body) : null}
    </>
  );
}
