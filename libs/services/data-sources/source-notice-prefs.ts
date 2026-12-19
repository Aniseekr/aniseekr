import { kvGet, kvSet } from '../storage/app-storage';
import { SOURCE_NOTICES_VISIBLE_KEY } from '../storage/keys';

// Data-source status toasts (rate limited, fallback, recovered) are off by default:
// the data layer already retries and falls back silently, and a toast for every
// 429 reads as "the app is slow / broken". Settings → Advanced turns them on.

type Listener = () => void;
const listeners = new Set<Listener>();
let cached: boolean | null = null;

export function getSourceNoticesVisible(): boolean {
  if (cached === null) cached = kvGet(SOURCE_NOTICES_VISIBLE_KEY) === '1';
  return cached;
}

export function setSourceNoticesVisible(visible: boolean): void {
  cached = visible;
  kvSet(SOURCE_NOTICES_VISIBLE_KEY, visible ? '1' : '0');
  for (const l of listeners) l();
}

export function subscribeSourceNoticesVisible(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
