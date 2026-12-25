import '../libs/services/setup/crypto-polyfill';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import '../global.css';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Stack, useNavigationContainerRef, usePathname, useRouter, useSegments } from 'expo-router';
import { Platform } from 'react-native';
import { runAfterInteractions } from '../libs/utils/after-interactions';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as Notifications from 'expo-notifications';
import { LaunchOverlay } from '../components/brand/LaunchOverlay';
import { StatusToastHost } from '../components/themed/StatusToastHost';
import { ThemeProvider } from '../context/ThemeContext';
import { SubscriptionProvider } from '../context/SubscriptionContext';
import { ProForegroundTasks } from '../components/subscription/ProForegroundTasks';
import { I18nProvider } from '../libs/i18n';
import { notificationService } from '../libs/services/notifications/notification-service';
// Importing the recorder defines its background location task before the OS can wake the app.
import { recoverRecording } from '../libs/services/pilgrimage/track/track-recorder';
import { routeForNotificationResponse } from '../libs/services/streaming/streaming-notification-route';
import {
  initClarity,
  screenNameFromSegments,
  setClarityScreen,
} from '../libs/services/analytics/clarity';
import { authService } from '../libs/services/auth/auth-service';
import { isOnboardingCompleteSync } from '../libs/services/onboarding-service';
import { loadUserPrefs } from '../libs/services/user-prefs';
import { idMappingService } from '../libs/services/sync/id-mapping-service';
import { ensureBangumiData, refreshBangumiDataJoin } from '../libs/services/streaming/bangumi-data';
import { ensureWatchSeasonBundle } from '../libs/services/streaming/watch-availability';
import { localityRepository } from '../libs/services/pilgrimage/locality/locality-repository';
import { synopsisLocalizationService } from '../libs/services/synopsis-localization-service';
import { titleLocalizationService } from '../libs/services/title-localization-service';
import { atlasClient } from '../libs/services/pilgrimage/atlas/atlas-client';
import { migrateLegacyPilgrimageRecords } from '../libs/services/pilgrimage/atlas/legacy-migration';
import { hydratePilgrimageHubSnapshotFromCache } from '../libs/services/pilgrimage/pilgrimage-hub-cache';
import { fetchSeasonSnapshot, getSeasonSnapshotSync } from '../libs/services/atlas-browse';
import { getAppLanguageSync } from '../libs/i18n/app-language';
import { warmChineseConverter } from '../libs/utils/chinese-converter';
import { CacheManager } from '../libs/services/cache/cache-manager';
import { CacheService, STALE_RETENTION_MS } from '../libs/services/cache-service';
import { AnimeRepository } from '../libs/repositories/anime-repository';
import { isCameraCapturePath } from '../libs/services/pilgrimage/camera-ui';
import { resolveOnboardingGate } from '../libs/navigation/root-layout-navigation';
import {
  markFirstScreenInteractive,
  markRootModuleEvaluated,
} from '../libs/services/perf/startup-trace';
import { installPromiseRejectionFilter } from '../libs/services/setup/promise-rejection-filter';
import { initSentry, wrapRootWithSentry } from '../libs/services/analytics/sentry';

// Re-enable RN's promise rejection tracker with a benign-pattern filter.
// Currently swallows the CameraX zoom-supersession cancellation that
// VisionCamera's high-frequency zoom updater triggers on every gesture
// frame. See `promise-rejection-filter.ts` for the rationale and the
// strict list of allowed patterns. Top-level call so it runs before any
// component renders and emits its first setZoom.
installPromiseRejectionFilter();

// After the filter: Sentry's own rejection tracker then takes over, with the
// same benign patterns ignored. At module load so launch errors are caught.
initSentry();

// Stamp the cold-start timeline as soon as the root module finishes
// evaluating — everything above this line is part of the bundle-eval cost.
markRootModuleEvaluated();

// Rule 10 on a cold launch: the memory mirror starts empty, so the first tab's
// `…Sync()` reads would all miss and show skeletons even with rows on disk.
// Seed just those few keys synchronously before the first render.
const warmedFirstPaintRows = CacheService.warmSync(AnimeRepository.firstPaintCacheKeys());
if (__DEV__) console.log(`[CacheService] warmSync mirrored ${warmedFirstPaintRows} rows`);

// Boot phases, measured from root mount: phase 1 lands after the home screen has
// rendered and phase 2 once it has settled.
const BOOT_PHASE_1_DELAY_MS = 2000;
const BOOT_PHASE_2_DELAY_MS = 3500;

// With no season row on the device, the overlay gives Atlas's static list this
// long to land; past it the tab shows its skeleton.
const FIRST_ROWS_WAIT_MS = 100;

/** The landing tab has rows to show, or the network has had its chance. */
async function firstRowsReady(): Promise<void> {
  if (AnimeRepository.getBrowseSeasonalSync() ?? getSeasonSnapshotSync()) return;
  await Promise.race([
    fetchSeasonSnapshot(),
    new Promise((resolve) => setTimeout(resolve, FIRST_ROWS_WAIT_MS)),
  ]);
}

function runAfterInteractionsDelayed(delayMs: number, task: () => void): { cancel: () => void } {
  let idle: { cancel: () => void } | null = null;
  const timer = setTimeout(() => {
    idle = runAfterInteractions(task);
  }, delayMs);
  return {
    cancel: () => {
      clearTimeout(timer);
      idle?.cancel();
    },
  };
}

function RootLayout() {
  const router = useRouter();
  const pathname = usePathname();
  const segments = useSegments();
  const navigationRef = useNavigationContainerRef();
  // Expo Router 58 dropped the container's 'ready' event (isReady() is always
  // true there); 'state' is the remaining signal that the container settled.
  const subscribeRootNavigationReady = useCallback(
    (onStoreChange: () => void) => navigationRef.addListener('state', onStoreChange),
    [navigationRef]
  );
  const getRootNavigationReady = useCallback(() => navigationRef.isReady(), [navigationRef]);
  const rootNavigationReady = useSyncExternalStore(
    subscribeRootNavigationReady,
    getRootNavigationReady,
    () => false
  );
  // MMKV makes this preference available synchronously, but navigation side
  // effects still need to wait until Expo Router's NavigationContainer is ready.
  const [onboardingDone] = useState(isOnboardingCompleteSync);
  const onboardingGateRanRef = useRef(false);
  const coldLaunchNotificationHandledRef = useRef(false);

  // Cold-start TTI: stamp `firstScreenInteractive` one frame after the
  // navigation container reports ready, so the measure includes the first
  // route's initial paint. The service self-guards, so this is a no-op on
  // warm resumes and later navigations.
  useEffect(() => {
    if (!rootNavigationReady) return;
    const frame = requestAnimationFrame(() => markFirstScreenInteractive(pathname));
    return () => cancelAnimationFrame(frame);
    // pathname intentionally omitted — we only stamp the first interactive frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootNavigationReady]);

  // Route pattern, not pathname: `anime/[id]` groups every title into one screen.
  const clarityScreen = screenNameFromSegments(segments);
  useEffect(() => {
    setClarityScreen(clarityScreen);
  }, [clarityScreen]);

  // A walk left recording when the app was quit: carry on if the OS still runs it, else close it.
  useEffect(() => {
    void recoverRecording();
  }, []);

  useEffect(() => {
    // `dataSourceConfig` is already seeded synchronously from MMKV in its
    // constructor, and `loadUserPrefsSync` is what screens use directly.
    // We still call `loadUserPrefs()` here once for the `syncAdultFlag`
    // side effect — it mirrors the user's `allowAdultContent` pref onto
    // `dataSourceConfig.allowR18Content` when the two have drifted.
    void loadUserPrefs().catch((e) => console.warn('[loadUserPrefs]', e));

    // Rule 10: everything below is non-critical for the first frame. Defer it
    // past the initial interaction so analytics / auth / notification setup
    // doesn't compete with the JS thread while the launch screen crossfades
    // into the first route. Each service short-circuits when its local copy
    // is still fresh, so deferral is cheap on warm launches.
    //
    // Phased so the tasks don't all land on the JS thread at once: the landing
    // tab and the home prefetch own the first second; phase 1 is cheap
    // service init once the home screen is in; phase 2 is the heavy network /
    // SQLite refreshes after the first screen has settled.
    const handles = [
      runAfterInteractionsDelayed(BOOT_PHASE_1_DELAY_MS, () => {
        initClarity();
        // A SecureStore failure here leaves auth uninitialised; surface it with a tag.
        void authService.initialize().catch((e) => console.warn('[authService.initialize]', e));
        void notificationService
          .initialize()
          .catch((e) => console.warn('[notificationService.initialize]', e));
        void migrateLegacyPilgrimageRecords().catch((e) =>
          console.warn('[migrateLegacyPilgrimageRecords]', e)
        );
        void hydratePilgrimageHubSnapshotFromCache().catch((e) =>
          console.warn('[hydrateHubSnapshot]', e)
        );
      }),
      runAfterInteractionsDelayed(BOOT_PHASE_2_DELAY_MS, () => {
        void idMappingService
          .updateMappings()
          .then((imported) => {
            // A real import means negative title-cache entries were judged
            // against the old dataset — flush them so new data takes effect.
            if (imported) {
              void titleLocalizationService.onMappingDataRefreshed();
              void synopsisLocalizationService.onMappingDataRefreshed();
              void refreshBangumiDataJoin();
            }
          })
          .catch((e) => console.warn('[updateMappings]', e));
        void atlasClient.works().catch((e) => console.warn('[hydrateAtlas]', e));
        // Official watch pages (Atlas R2 season bundle + bangumi-data fallback).
        void ensureWatchSeasonBundle();
        void ensureBangumiData();
        // Events / stamp rallies / Anime Tourism 88 from R2; screens re-render via subscribe.
        void localityRepository.refresh().catch((e) => console.warn('[locality.refresh]', e));
        // Keep stale rows inside the longest SWR grace so offline copies survive.
        void CacheManager.getInstance()
          .pruneAll({ retainStaleMs: STALE_RETENTION_MS })
          .then(({ totalRemoved }) => {
            if (totalRemoved > 0) {
              console.log(`[CacheManager] pruned ${totalRemoved} expired entries on boot`);
            }
          })
          .catch((e) => console.warn('[CacheManager.pruneAll]', e));
      }),
    ];
    return () => handles.forEach((h) => h.cancel());
  }, []);

  // Re-lock portrait only on initial mount or when leaving a camera-capture
  // path. Skipping the call on every regular navigation avoids a per-route
  // native bridge round-trip that the OS would otherwise no-op.
  const lastCameraPathRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const onCamera = isCameraCapturePath(pathname);
    const previous = lastCameraPathRef.current;
    lastCameraPathRef.current = onCamera;
    if (onCamera) return;
    // previous === null  → first mount, lock portrait
    // previous === true  → leaving camera, restore portrait
    // previous === false → nav between non-camera screens, already locked
    if (previous === false) return;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
      () => undefined
    );
  }, [pathname]);

  // Episode reminders + daily digest deep-link: when the user taps a
  // notification, route to the right screen and (for episode_reminder) flag
  // openWatch=1 so the detail page can jump them straight to their primary
  // streaming platform. The unit test for routeForNotificationResponse
  // pins the routing contract; this effect only owns the side effect.
  //
  // While the launch splash (`app/index.tsx`) is up, hold the
  // target: the splash ends with `router.replace(landing)`, which would replace
  // a screen pushed on top of it — a cold-launch tap used to land on home.
  // The same tap can arrive through both the listener and
  // getLastNotificationResponseAsync on cold launch, so dedupe by identifier.
  // The Discover tab is also pathname '/', so tell them apart by its (tabs) segment.
  const onLaunchSplash = pathname === '/' && segments[0] !== '(tabs)';
  const pendingNotificationHrefRef = useRef<string | null>(null);
  const handledNotificationIdRef = useRef<string | null>(null);
  const routeNotification = useEffectEvent((response: Notifications.NotificationResponse) => {
    const notificationId = response.notification.request.identifier;
    if (notificationId && handledNotificationIdRef.current === notificationId) return;
    const target = routeForNotificationResponse(response);
    if (!target) return;
    handledNotificationIdRef.current = notificationId;
    if (onLaunchSplash) {
      pendingNotificationHrefRef.current = target;
      return;
    }
    try {
      // expo-router supports string hrefs with query params.
      router.push(target as Parameters<typeof router.push>[0]);
    } catch (e) {
      console.warn('[Notifications] failed to route', target, e);
    }
  });

  useEffect(() => {
    if (!rootNavigationReady) return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) =>
      routeNotification(response)
    );
    return () => sub.remove();
  }, [rootNavigationReady]);

  // Cold-launch case: runs once after root navigation is ready.
  useEffect(() => {
    if (!rootNavigationReady || coldLaunchNotificationHandledRef.current) return;
    coldLaunchNotificationHandledRef.current = true;
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) routeNotification(response);
    });
  }, [rootNavigationReady]);

  // The first conversion would build its dictionary in one go; do it in slices.
  useEffect(() => {
    if (!onLaunchSplash) void warmChineseConverter(getAppLanguageSync());
  }, [onLaunchSplash]);

  // Splash replaced itself with the landing tab: now push the held target.
  useEffect(() => {
    if (onLaunchSplash || !pendingNotificationHrefRef.current) return;
    const target = pendingNotificationHrefRef.current;
    pendingNotificationHrefRef.current = null;
    try {
      router.push(target as Parameters<typeof router.push>[0]);
    } catch (e) {
      console.warn('[Notifications] failed to route after splash', target, e);
    }
  }, [onLaunchSplash, router]);

  useEffect(() => {
    if (onboardingGateRanRef.current) return;
    const gate = resolveOnboardingGate({
      rootNavigationReady,
      onboardingComplete: onboardingDone,
      pathname,
    });
    if (!gate.evaluated) return;
    onboardingGateRanRef.current = true;
    if (gate.redirectToOnboarding) {
      router.replace('/onboarding');
    }
  }, [onboardingDone, pathname, rootNavigationReady, router]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Preloading opens and closes a real keyboard at launch: ~0.45 s of the main thread. */}
      <KeyboardProvider preload={false}>
        <SafeAreaProvider>
          <ThemeProvider>
            <I18nProvider>
              <SubscriptionProvider>
                <ProForegroundTasks />
                <StatusBar style="light" />
                <Stack screenOptions={{ headerShown: false }}>
                  <Stack.Screen name="(tabs)" />
                  <Stack.Screen name="(setting)" />
                  <Stack.Screen name="anime/[id]" />
                  <Stack.Screen name="search" />
                  <Stack.Screen name="trending" />
                  <Stack.Screen name="stats" />
                  <Stack.Screen name="onboarding" />
                  <Stack.Screen name="companion/index" />
                  <Stack.Screen name="companion/library" />
                  <Stack.Screen name="index" />
                </Stack>
                <StatusToastHost />
                {onboardingDone ? (
                  <LaunchOverlay landed={!onLaunchSplash} ready={firstRowsReady} />
                ) : null}
              </SubscriptionProvider>
            </I18nProvider>
          </ThemeProvider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

export default wrapRootWithSentry(RootLayout);
