import { Platform } from 'react-native';
import { onColdStartReported } from '../perf/startup-trace';

const CLARITY_PROJECT_ID = process.env.EXPO_PUBLIC_CLARITY_PROJECT_ID?.trim() || 'u8mefiww5z';
// Records a dev build or a simulator anyway, tagged `forced`, so a change to
// the instrumentation can be checked without a store build on a real phone.
const FORCE_RECORDING = process.env.EXPO_PUBLIC_CLARITY_FORCE === '1';

/** Custom events; Clarity funnels and smart events are built on these names. */
export type ClarityEvent =
  | 'onboarding_completed'
  | 'tracking_status_set'
  | 'watch_opened'
  | 'sync_ok'
  | 'sync_with_errors'
  | 'sync_failed'
  | 'paywall_shown'
  | 'purchase_started'
  | 'purchase_completed'
  | 'purchase_cancelled'
  | 'purchase_failed';

type ClarityModule = typeof import('react-native-clarity');

let clarity: ClarityModule | null = null;
let currentScreen: string | null = null;

/**
 * Only store builds on real phones are recorded. Dev builds, simulators and
 * emulators made up a third of all sessions and drowned the real users.
 */
function shouldRecord(): boolean {
  if (Platform.OS === 'web' || !CLARITY_PROJECT_ID) return false;
  if (FORCE_RECORDING) return true;
  if (__DEV__) return false;
  // A JS bundle on a binary built before expo-device has no ExpoDevice, and a
  // failed module load is fatal under Metro even inside try/catch: check first
  // and record nothing rather than crash at launch.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const core = require('expo-modules-core') as typeof import('expo-modules-core');
  if (!core.requireOptionalNativeModule('ExpoDevice')) return false;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Device = require('expo-device') as typeof import('expo-device');
  return Device.isDevice;
}

const ignore = () => undefined;

export function initClarity(): void {
  if (clarity || !shouldRecord()) return;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-clarity') as ClarityModule;
    mod.initialize(CLARITY_PROJECT_ID, {
      logLevel: __DEV__ ? mod.LogLevel.Warning : mod.LogLevel.None,
    });
    clarity = mod;

    if (FORCE_RECORDING) void mod.setCustomTag('forced', '1').catch(ignore);
    // The route seen before the deferred init would otherwise go unnamed.
    if (currentScreen) void mod.setCurrentScreenName(currentScreen).catch(ignore);

    // Forward the measured cold-start TTI as a session tag so launches can
    // be segmented by startup speed in the Clarity dashboard. The listener
    // fires immediately when the summary landed before analytics init (the
    // usual order — Rule 10 defers initClarity past the first interactive
    // frame) and right after the measurement otherwise. Real cold starts
    // only; startup-trace reports nothing for warm resumes and reloads.
    onColdStartReported((summary) => {
      void mod.setCustomTag('coldStartTtiMs', String(Math.round(summary.ttiMs))).catch(ignore);
    });
  } catch (error) {
    console.warn('[clarity] init failed', error);
  }
}

/**
 * Names the current screen after its route pattern (`anime/[id]`), so the
 * dashboard groups screens by route instead of by native container
 * (`RNSScreen`, `MainActivity`), which said nothing about where users were.
 */
export function setClarityScreen(name: string): void {
  if (name === currentScreen) return;
  currentScreen = name;
  if (clarity) void clarity.setCurrentScreenName(name).catch(ignore);
}

export function trackClarityEvent(event: ClarityEvent): void {
  if (clarity) void clarity.sendCustomEvent(event).catch(ignore);
}

/** `['(tabs)', 'collection', '[id]']` → `collection/[id]`; the root index is `home`. */
export function screenNameFromSegments(segments: readonly string[]): string {
  const parts = segments.filter((s) => !(s.startsWith('(') && s.endsWith(')')) && s !== 'index');
  return parts.length > 0 ? parts.join('/') : 'home';
}
