import { diagramSvg } from './diagrams.ts';
import type { DiagramName } from './diagrams.ts';

// A small line drawing on a tile.
export function Diagram({ name }: { name: DiagramName }) {
  return <div className="tile" dangerouslySetInnerHTML={{ __html: diagramSvg(name) }} />;
}
