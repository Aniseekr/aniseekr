import { useSyncExternalStore } from 'react';
import {
  getWorkShortcuts,
  subscribeWorkShortcuts,
  type WorkShortcutState,
} from '../libs/services/pilgrimage/work-shortcuts';

/** Pinned + recently opened works; synchronous on the first frame, live after. */
export function useWorkShortcuts(): WorkShortcutState {
  return useSyncExternalStore(subscribeWorkShortcuts, getWorkShortcuts, getWorkShortcuts);
}
