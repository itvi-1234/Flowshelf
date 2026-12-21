import type { ReactNode } from 'react';
import { Dither } from './Dither.tsx';

// A panel on a dotted frame.
export function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="frame">
      <Dither />
      <div className="panel">{children}</div>
    </div>
  );
}
