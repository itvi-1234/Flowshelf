import { MORE_PATHS } from './more-icons.ts';

// The small icon of a block or a button. Some blocks show letters, such as JS.
const PATHS: Record<string, string> = {
  play: 'M5.5 3.5v9l7-4.5z',
  close: 'M4.5 4.5l7 7M11.5 4.5l-7 7',
  branch: 'M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10',
  box: 'M8 2 13.5 5v6L8 14 2.5 11V5zM2.5 5 8 8l5.5-3M8 8v6',
  check: 'M3.5 8.5 6.5 11.5 12.5 4.5',
  term: 'M3 4.5 6.5 8 3 11.5M8 12h5',
  npm: 'M8 11V2.5M4.5 6 8 2.5 11.5 6M2.5 9.5v3.5h11V9.5',
  pypi: 'M8 2.5 13.5 5.5 8 8.5 2.5 5.5zM2.5 8.5 8 11.5l5.5-3M2.5 11 8 14l5.5-3',
  maven: 'M8 2l5 1.8V8c0 3-2 5-5 6-3-1-5-3-5-6V3.8zM8 10.5V6M6 7.8 8 5.8l2 2',
  crates: 'M2.5 3h11v10h-11zM2.5 6h11M2.5 10h11M4.5 10l7-4',
  gomod: 'M2.5 2.5H8l5.7 5.7-5.5 5.5L2.5 8zM5.4 5.4v.1',
  plug: 'M6 2v3.5M10 2v3.5M4 5.5h8V8a4 4 0 0 1-8 0zM8 12v2.5',
  copy: 'M5.5 5.5h7v7h-7zM10.5 5.5v-2h-7v7h2',
  down: 'M4 6.5 8 10.5l4-4',
  left: 'M9.5 4 5.5 8l4 4',
  right: 'M6.5 4l4 4-4 4',
  search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5l3 3',
  align: 'M3 3.5h10M5 6.5h6M3 9.5h10M5 12.5h6',
  repo: 'M4.5 2.5h8.5v11H4.5a1.5 1.5 0 0 1-1.5-1.5V4a1.5 1.5 0 0 1 1.5-1.5zM3 12a1.5 1.5 0 0 1 1.5-1.5H13M6.5 5.5h3.5',
  restart: 'M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3h3',
  undo: 'M6 3 3 6l3 3M3.2 6H9.5a3.5 3.5 0 0 1 0 7H6',
  redo: 'M10 3l3 3-3 3M12.8 6H6.5a3.5 3.5 0 0 0 0 7H10',
  help: 'M14.2 8A6.2 6.2 0 1 1 1.8 8a6.2 6.2 0 0 1 12.4 0zM6.3 6.5a1.75 1.75 0 1 1 2.5 1.6c-.5.2-.8.6-.8 1.1M8 11.2v.1',
  ...MORE_PATHS,
};
const LETTERS: Record<string, string> = { node: 'JS', python: 'Py', java: 'Jv', go: 'Go' };

export function Icon({ name }: { name: string }) {
  const letters = LETTERS[name];
  if (letters) return <span className="bicon bicon--text" aria-hidden="true">{letters}</span>;
  return (
    <span className="bicon" aria-hidden="true">
      <svg viewBox="0 0 16 16" focusable="false"><path d={PATHS[name] ?? PATHS.box} /></svg>
    </span>
  );
}
