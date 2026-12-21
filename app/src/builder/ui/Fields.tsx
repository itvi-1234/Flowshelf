// The form parts of the settings card.
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AnyProps, Field, GraphNode, TypeName } from '../core/types.ts';
import { TYPES } from '../core/builder.ts';
import type { Selection } from './contract.ts';
import { useActions } from './useBuilder.ts';

const GLYPHS = {
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  check: 'M3.5 8.5 6.5 11.5 12.5 4.5',
  copy: 'M5.5 5.5h7v7h-7zM10.5 5.5v-2h-7v7h2',
  download: 'M8 2.5v7.5M5 7.5l3 3 3-3M3 13h10',
  right: 'M6 3.5 10.5 8 6 12.5',
  left: 'M10 3.5 5.5 8 10 12.5',
};
export function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  return <svg className="s-glyph" viewBox="0 0 16 16" aria-hidden="true"><path d={GLYPHS[name]} /></svg>;
}

export function fieldId(node: string, part: string): string { return 'f-' + node + '-' + part; }

// Puts the keyboard back on the canvas when the control that had it goes away.
export function focusCanvas(): void {
  document.querySelector<HTMLElement>('[data-canvas]')?.focus({ preventScroll: true });
}
// Puts the keyboard in the settings card, once it shows the block that was chosen.
export function focusSettings(): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-settings]')?.focus({ preventScroll: true }));
}
// Puts the keyboard on a block or a line, else on the canvas.
export function focusSelected(sel: Selection): void {
  const find = (css: string): HTMLElement | SVGElement | null => document.querySelector<HTMLElement | SVGElement>(css);
  const el = !sel ? null : 'node' in sel ? find(`.bnode[data-id="${CSS.escape(sel.node)}"]`)
    : find(`.bedge[data-from="${CSS.escape(sel.edge.from)}"][data-to="${CSS.escape(sel.edge.to)}"] .bedge__hit`);
  if (el) el.focus({ preventScroll: true }); else focusCanvas();
}

interface TextFieldProps {
  id: string;
  label: ReactNode;
  value: string;
  onChange(value: string): void;
  help?: string;
  placeholder?: string;
  area?: boolean;
}
export function TextField({ id, label, value, onChange, help, placeholder, area }: TextFieldProps) {
  const shared = { id, value, placeholder, spellCheck: false, 'aria-describedby': help ? id + '-help' : undefined };
  return (
    <div className="s-field">
      <label htmlFor={id}>{label}</label>
      {area
        ? <textarea {...shared} rows={3} onChange={(e) => onChange(e.target.value)} />
        : <input {...shared} type="text" autoComplete="off" onChange={(e) => onChange(e.target.value)} />}
      {help ? <p className="s-help" id={id + '-help'}>{help}</p> : null}
    </div>
  );
}

interface CheckProps {
  id: string;
  checked: boolean;
  onChange(on: boolean): void;
  children: ReactNode;
  disabled?: boolean;
  className?: string;
  title?: string;
  // The id of the text that explains it.
  help?: string;
}
export function Check({ id, checked, onChange, children, disabled, className, title, help }: CheckProps) {
  return (
    <div className={'s-check' + (disabled ? ' is-off' : '') + (className ? ' ' + className : '')}>
      <input type="checkbox" id={id} checked={checked} disabled={disabled} aria-describedby={help} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id} title={title}>{children}</label>
    </div>
  );
}

// One setting of a block, from the block's own list of fields.
export function BlockField({ node, field, props, placeholder }: { node: GraphNode; field: Field; props: AnyProps; placeholder?: string }) {
  const actions = useActions();
  const id = fieldId(node.id, field.key);
  const value: unknown = props[field.key as keyof AnyProps];
  const set = (v: string | boolean): void => actions.setProps(node.id, { [field.key]: v });
  if (field.type === 'check') return <Check id={id} checked={value === true} onChange={set}>{field.label}</Check>;
  const text = typeof value === 'string' ? value : '';
  if (field.type === 'select') {
    return (
      <div className="s-field">
        <label htmlFor={id}>{field.label}</label>
        <select id={id} value={text} onChange={(e) => set(e.target.value)} aria-describedby={field.help ? id + '-help' : undefined}>
          {(field.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        {field.help ? <p className="s-help" id={id + '-help'}>{field.help}</p> : null}
      </div>
    );
  }
  return <TextField id={id} label={field.label} value={text} onChange={set} help={field.help} placeholder={placeholder} area={field.type === 'area'} />;
}

// Text cut to two lines, with More and Less when it is longer.
export function Clamp({ text, id, className }: { text: string; id?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 110 || text.includes('\n');
  const p = <p id={id} className={'s-clamp ' + (className ?? 's-help') + (long && !open ? ' is-clamped' : '')}>{text}</p>;
  if (!long) return p;
  return (
    <div className="s-more">
      {p}
      <button type="button" className="s-link" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? 'Less' : 'More'}</button>
    </div>
  );
}

// The name of what a block passes on, and what it means.
export function TypeText({ type, out, missing, from }: { type: TypeName; out?: boolean; missing?: boolean; from?: readonly string[] }) {
  const t = TYPES[type];
  return (
    <>
      <span className={'s-type' + (out ? ' s-type--out' : '') + (missing ? ' is-missing' : '')}>{t.label}</span>
      {' ' + t.long}
      {missing ? ': missing. Add ' + t.from + ' above it.' : from?.length ? ' (from ' + from.join(' and ') + ')' : ''}
    </>
  );
}
