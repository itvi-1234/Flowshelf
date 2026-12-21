// How the parts of the builder page read and change the store.
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { BuilderActions, BuilderState } from './contract.ts';
import type { AppStore } from './store.ts';

export const BuilderContext = createContext<AppStore | null>(null);

export function useStore(): AppStore {
  const store = useContext(BuilderContext);
  if (!store) throw new Error('useStore: no BuilderContext above this component');
  return store;
}

// pick must return a stable value: something held in the state, or a plain string, number or boolean.
export function useBuilder<T>(pick: (s: BuilderState) => T): T {
  const store = useStore();
  const read = () => pick(store.getState());
  return useSyncExternalStore(store.subscribe, read, read);
}

export function useActions(): BuilderActions {
  return useStore().actions;
}
