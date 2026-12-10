import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';

/**
 * True while this screen is the one on top and the app is in the foreground.
 * Tabs and pushed stack screens stay mounted, so GPS, sensors and timers must
 * key off this instead of mount/unmount or they keep running out of sight.
 */
export function useScreenActive(): boolean {
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);
  return isFocused && appActive;
}
