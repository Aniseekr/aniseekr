import { useState } from 'react';

const UNSET = Symbol('unset');

/**
 * True on the one render where `value` is new, the first render included. For
 * state that has to start over with a prop (a form when its sheet opens):
 *
 *   const opened = useChanged(visible) && visible;
 *   if (opened) setName('');
 *
 * React re-renders at once, before anything is drawn, so the old state is never
 * on screen. An effect would draw it first and then draw again.
 */
export function useChanged(value: unknown): boolean {
  const [seen, setSeen] = useState<unknown>(UNSET);
  if (Object.is(seen, value)) return false;
  setSeen(() => value);
  return true;
}
