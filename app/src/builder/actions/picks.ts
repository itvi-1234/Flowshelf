// An action picked in the blocks list, waiting for the settings of its new block to load it.
const waiting = new Map<string, string>();
const subs = new Set<() => void>();

export function askPick(node: string, action: string): void {
  waiting.set(node, action);
  for (const fn of [...subs]) fn();
}
export function nextPick(node: string): string { return waiting.get(node) ?? ''; }
export function takePick(node: string): string {
  const action = nextPick(node);
  waiting.delete(node);
  return action;
}
export function onPick(fn: () => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}
