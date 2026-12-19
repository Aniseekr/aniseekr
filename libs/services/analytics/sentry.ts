import * as Sentry from '@sentry/react-native';
import { Platform } from 'react-native';
import { BENIGN_REJECTION_PATTERNS } from '../setup/promise-rejection-filter';

// The DSN is a public client key that ships inside the app, like the Clarity id.
const SENTRY_DSN =
  process.env.EXPO_PUBLIC_SENTRY_DSN?.trim() ||
  'https://28d78e08c78f000ad9fc43135d24825e@o4512598115549184.ingest.us.sentry.io/4512598138880000';
// Sends from a dev build anyway, so a change to the setup can be checked locally.
const FORCE_SEND = process.env.EXPO_PUBLIC_SENTRY_FORCE === '1';
// Internal (EAS preview) builds run on real devices too; they set this to stay out.
const BUILD_OPTED_OUT = process.env.EXPO_PUBLIC_SENTRY_DISABLED === '1';

/**
 * Release builds on a simulator / emulator report as `simulator`, so they can
 * be filtered out like Clarity's sim sessions were.
 */
function environment(): string {
  if (__DEV__) return 'development';
  // A JS bundle on a binary built before expo-device has no ExpoDevice, and a
  // failed module load is fatal under Metro even inside try/catch: check first.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const core = require('expo-modules-core') as typeof import('expo-modules-core');
  if (!core.requireOptionalNativeModule('ExpoDevice')) return 'production';
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Device = require('expo-device') as typeof import('expo-device');
  return Device.isDevice ? 'production' : 'simulator';
}

/** Runs at module load of the root layout, so launch-time errors are caught too. */
export function initSentry(): void {
  if (Platform.OS === 'web' || !SENTRY_DSN) return;
  const env = environment();
  // Store builds on real devices only: dev, simulator and internal builds never
  // initialise it (no JS or native capture), unless forced to check the setup.
  if (!FORCE_SEND && (env !== 'production' || BUILD_OPTED_OUT)) return;
  Sentry.init({
    dsn: SENTRY_DSN,
    enabled: true,
    environment: env,
    // No IP, cookies or user data: ads and analytics stay non-personalised.
    sendDefaultPii: false,
    // Sentry installs its own rejection tracker; keep the documented CameraX noise out of it too.
    ignoreErrors: [...BENIGN_REJECTION_PATTERNS],
    // Free plan quota is shared by every project: sample traces in production.
    tracesSampleRate: env === 'production' ? 0.1 : 1.0,
    enableLogs: true,
    integrations: [Sentry.expoRouterIntegration({ enableTimeToInitialDisplay: true })],
    enableNativeFramesTracking: true,
  });
}

export const wrapRootWithSentry = Sentry.wrap;
