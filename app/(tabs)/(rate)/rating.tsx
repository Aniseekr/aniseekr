import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, StyleSheet, View } from 'react-native';
import { runAfterInteractions } from '../../../libs/utils/after-interactions';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { Photo, DeckItem } from '../../../components/rate/types';
import { AnimeRepository } from '../../../libs/repositories/anime-repository';
import { pushAnimeDetail } from '../../../libs/utils/navigate-to-anime';
import { isAdSlotEnabled } from '../../../libs/services/ads/ad-config';
import {
  claimRateNativeAd,
  hasReadyRateNativeAd,
  preloadRateNativeAd,
  releaseAllClaimedRateNativeAds,
  subscribeRateNativeAdReady,
} from '../../../libs/services/ads/rate-native-ad-pool';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { RatingType } from '../../../components/rate/RatingActionButtons';
import { ImageDisplaySettingsSheet } from '../../../components/rate/ImageDisplaySettingsSheet';
import { useBrowseSource } from '../../../components/settings/useBrowseSource';
import { SwipeDeck, type SwipeDeckRef } from '../../../components/rate/SwipeDeck';
import { ImagePreloader } from '../../../libs/image-preloader';
import { trackingService } from '../../../libs/services/tracking/tracking-service';
import { LocalDB } from '../../../libs/db';
import {
  loadUserPrefsSync,
  patchSwipePrefs,
  type SwipePrefs,
} from '../../../libs/services/user-prefs';
import { useTheme } from '../../../context/ThemeContext';
import { useSubscription } from '../../../context/SubscriptionContext';
import { Skeleton, ThemedButton, ThemedIconButton, ThemedText } from '../../../components/themed';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { getDeck, peekDeck, putDeck, clearDeck } from '../../../libs/services/rate/deck-cache';
import { loadGenreSwipePage } from '../../../libs/services/rate/genre-deck-prefetch';
import { restartGenreDeck } from '../../../libs/services/rate/restart-genre-deck';
import { setOverride as setGenreCoverOverride } from '../../../libs/services/rate/genre-cover-override';
import { isExhaustedSwipeDeck } from '../../../libs/services/rate/swipe-pagination';
import { loadNextUsableSwipePage } from '../../../libs/services/rate/swipe-page-loader';
import {
  buildRatingDeck,
  findAdInsertIndex,
  getUpcomingPhotoUrls,
  insertAdCard,
  removeAdCardsPreservingPhotoIndex,
} from '../../../libs/services/rate/rating-deck';
import { SWIPE_PERSISTENCE_DELAY_MS } from '../../../libs/services/rate/swipe-animation';
import {
  persistSwipeJob,
  type SwipePersistenceJob,
} from '../../../libs/services/rate/swipe-persistence';
import { useT } from '../../../libs/i18n';
import { Radius, Spacing } from '../../../constants/DesignSystem';

// Trigger and refill from remaining-card pressure, not source page length.
// AniList pages are 20 upstream, but R18/seen/image filters can leave any
// number of usable cards, including zero.
const PREFETCH_THRESHOLD = 8;
const LOAD_MORE_TARGET_PHOTOS = PREFETCH_THRESHOLD + 4;
const FILTERED_EMPTY_PAGE_SKIP_LIMIT = 2;
const PREFETCH_PHOTO_COUNT = 5;
// Card sizing — the top padding stacks on top of the safe-area inset so the
// card always clears the header buttons on notched devices (otherwise the
// inline Tap-for-info chip sits behind the pill). The bottom only needs to
// clear the action buttons since the hint now lives inside the card.
const CARD_HORIZONTAL_PADDING = 28;
const CARD_TOP_GAP = 56;
const CARD_PADDING_BOTTOM = 125;

// One gesture vocabulary: right = want to watch, left = skip. "Seen it and
// liked it" is the heart button, so there is no mode to switch.
function deriveRatingFromDirection(direction: 'left' | 'right'): RatingType {
  return direction === 'left' ? 'skip' : 'tracking';
}

function isPositiveRating(rating: RatingType): boolean {
  return rating === 'like' || rating === 'love' || rating === 'tracking';
}

async function applyOutcome(photo: Photo, rating: RatingType): Promise<void> {
  if (rating === 'skip') return;

  if (rating === 'tracking') {
    // Plan-mode right-swipe and tracking button: write into the `planned`
    // status so the item lands in Collection's "Plan to Watch" folder.
    await trackingService.updateStatus(photo.id, 'planned', {
      title: photo.title,
      imageUrl: photo.url,
    });
    return;
  }

  if (rating === 'like' || rating === 'love') {
    // ♥ means "seen it, liked it": record the like/favorite and, unless the
    // user already tracks it, file it under Completed so it shows in Library.
    await AnimeRepository.rateAnime(photo.id, 'like', {
      title: photo.title,
      image: photo.url,
    });
    if (!(await trackingService.getStatus(photo.id))) {
      await trackingService.updateStatus(photo.id, 'completed', {
        title: photo.title,
        imageUrl: photo.url,
      });
    }
    return;
  }

  // dislike / neutral / pass — record a 'pass' for stats; nothing lands in
  // any folder.
  await LocalDB.addRating(photo.id, 'pass');
}

const swipePersistenceQueue: SwipePersistenceJob[] = [];
let swipePersistenceTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Write queued swipes. `keepLast` holds back the newest swipe so Undo can
 * still cancel it before anything is written; it is written on the next
 * swipe, on blur, on unmount or when the app goes to the background.
 */
function flushSwipePersistenceQueue(immediate = false, keepLast = false): void {
  if (swipePersistenceTimer) {
    clearTimeout(swipePersistenceTimer);
    swipePersistenceTimer = null;
  }
  const count = keepLast ? swipePersistenceQueue.length - 1 : swipePersistenceQueue.length;
  if (count <= 0) return;
  const jobs = swipePersistenceQueue.splice(0, count);
  const run = () => {
    for (const job of jobs) {
      void persistSwipeJob(job, {
        applyOutcome,
        markSwipeSeen: LocalDB.markSwipeSeen,
        warn: console.warn,
      });
    }
  };
  if (immediate) {
    run();
  } else {
    runAfterInteractions(run);
  }
}

function scheduleSwipePersistence(photo: Photo, rating: RatingType): void {
  swipePersistenceQueue.push({ photo, rating, markSeen: true });
  if (swipePersistenceTimer) clearTimeout(swipePersistenceTimer);

  swipePersistenceTimer = setTimeout(() => {
    flushSwipePersistenceQueue(false, true);
  }, SWIPE_PERSISTENCE_DELAY_MS);
}

function cancelQueuedSwipeJob(photoId: string): boolean {
  const idx = swipePersistenceQueue.findIndex((job) => job.photo.id === photoId);
  if (idx === -1) return false;
  swipePersistenceQueue.splice(idx, 1);
  return true;
}

function releaseQueuedSwipeSeen(ids: string[]): void {
  if (ids.length === 0) return;
  const released = new Set(ids);
  for (const job of swipePersistenceQueue) {
    if (released.has(job.photo.id)) {
      job.markSeen = false;
    }
  }
}

export default function RatingScreen() {
  const { top, bottom } = useSafeAreaInsets();
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ genreId?: string; genreName?: string; animeId?: string }>();
  const { theme } = useTheme();
  const subscription = useSubscription();
  const t = useT();
  // Swipe stamps follow the theme: plan = accent, like/skip = the error red.
  const skipIndicator = useMemo(
    () => ({ icon: 'close', color: theme.status.error }) as const,
    [theme.status.error]
  );

  useEffect(() => {
    const parent = navigation.getParent();
    parent?.setOptions({ tabBarStyle: { display: 'none' } });
    return () => parent?.setOptions({ tabBarStyle: undefined });
  }, [navigation]);

  // Rule 10: seed synchronously from hot in-memory deck cache so re-entering a
  // genre paints the deck on frame 1 with zero skeleton flash.
  const initialDeckSeed = useMemo(() => {
    if (!params.genreId || params.animeId) return null;
    const snap = peekDeck(params.genreId);
    if (!snap || snap.deck.length === 0) return null;
    if (
      isExhaustedSwipeDeck({
        deckLength: snap.deck.length,
        currentIndex: snap.currentIndex,
        hasMore: snap.hasMore,
      })
    ) {
      return null;
    }
    const cleaned = removeAdCardsPreservingPhotoIndex(snap.deck, snap.currentIndex);
    return {
      photos: snap.photos,
      deck: cleaned.deck,
      currentIndex: cleaned.currentIndex,
      currentPage: snap.currentPage,
      hasMore: snap.hasMore,
    };
  }, [params.genreId, params.animeId]);

  const [photos, setPhotos] = useState<Photo[]>(() => initialDeckSeed?.photos ?? []);
  const [deck, setDeck] = useState<DeckItem[]>(() => initialDeckSeed?.deck ?? []);
  const [currentIndex, setCurrentIndex] = useState(() => initialDeckSeed?.currentIndex ?? 0);
  const [loading, setLoading] = useState(() => initialDeckSeed === null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [currentPage, setCurrentPage] = useState(() => initialDeckSeed?.currentPage ?? 1);
  const [hasMore, setHasMore] = useState(() => initialDeckSeed?.hasMore ?? true);
  // Seed sync so the swipe deck opens in the user's chosen mode/content-fit
  // on frame 1 — previously this rendered the default deck first and only
  // flipped after an async load resolved (visible flicker when re-entering
  // from a tab).
  const [swipePrefs, setSwipePrefs] = useState<SwipePrefs>(() => loadUserPrefsSync().swipe);
  const [showSettings, setShowSettings] = useState(false);
  const [restartableSeenIds, setRestartableSeenIds] = useState<string[]>([]);
  // Bumped on restart to force-remount the SwipeDeck so its internal topIndex
  // and outgoing-card list start clean.
  const [deckGeneration, setDeckGeneration] = useState(0);
  // Load failures only stop the background preloader (see rate-native-ad-pool);
  // they never pull an already-loaded ad card out of the deck.
  const adsEnabled = !subscription.adFree && !params.animeId && isAdSlotEnabled('rate_native');
  const adReady = useSyncExternalStore(subscribeRateNativeAdReady, hasReadyRateNativeAd);

  // IDs the user has already swiped past in any previous session. Mirrored from
  // SQLite once on mount; new swipes are pushed into both the local ref and the
  // DB so subsequent fetches can filter them out without an extra round-trip.
  const seenIdsRef = useRef<Set<string>>(new Set());
  const skippedSeenIdsRef = useRef<Set<string>>(new Set());

  const photosRef = useRef<Photo[]>([]);
  const deckRef = useRef<DeckItem[]>([]);
  const animeIdRef = useRef<string | undefined>(undefined);
  const loadingMoreRef = useRef(false);
  const loadRequestIdRef = useRef(0);
  const lastSwipedRef = useRef<{ index: number; photo: Photo; rating: RatingType } | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  // The initial top index for SwipeDeck at mount/remount time. Resetting this
  // alongside deckGeneration is how cache hydration and restart drop the user
  // onto the right card without SwipeDeck reacting to startIndex changes
  // mid-flight.
  const startIndexRef = useRef(initialDeckSeed?.currentIndex ?? 0);

  photosRef.current = photos;
  deckRef.current = deck;
  animeIdRef.current = params.animeId;
  const rightIndicator = useMemo(
    () => ({ icon: 'bookmark', color: theme.accent }) as const,
    [theme.accent]
  );

  // Imperative handle into SwipeDeck — bottom buttons commit via swipeDeckRef.
  const swipeDeckRef = useRef<SwipeDeckRef>(null);
  // When a bottom-button is tapped, the desired rating is stashed here so the
  // ensuing swipe-callback consumes it instead of inferring an action from the
  // direction alone (which would lose 'love' vs 'like', 'dislike' vs 'skip', …).
  const pendingRatingRef = useRef<RatingType | null>(null);

  const rememberRestartableSeenIds = useCallback((ids: string[], mode: 'replace' | 'append') => {
    const next = mode === 'replace' ? new Set(ids) : new Set(skippedSeenIdsRef.current);
    if (mode === 'append') {
      for (const id of ids) next.add(id);
    }
    skippedSeenIdsRef.current = next;
    setRestartableSeenIds([...next]);
  }, []);

  // Swipe prefs are seeded synchronously above via `loadUserPrefsSync` so the
  // deck opens in the user's chosen mode on frame 1. No async hydrate needed.

  const handleSwipePrefsChange = useCallback((next: SwipePrefs) => {
    setSwipePrefs(next);
    void patchSwipePrefs(next);
  }, []);

  // Flush any debounced swipe writes on unmount or app backgrounding so rapid
  // swipes right before leaving the screen are never dropped.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') {
        flushSwipePersistenceQueue(true);
        // The held-back swipe is written now, so it can no longer be undone.
        lastSwipedRef.current = null;
        setCanUndo(false);
      }
    });
    return () => {
      sub.remove();
      flushSwipePersistenceQueue(true);
    };
  }, []);

  // Leaving the screen (tab switch, push) writes the held-back swipe so other
  // tabs see it; once written it can no longer be undone.
  useFocusEffect(
    useCallback(
      () => () => {
        flushSwipePersistenceQueue(true);
        lastSwipedRef.current = null;
        setCanUndo(false);
      },
      []
    )
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const seen = await LocalDB.getSwipeSeenIds();
        if (cancelled) return;
        seenIdsRef.current = seen;
      } catch (err) {
        console.warn('[Rating] failed to hydrate seen ids', err);
      }

      // Try the per-genre deck cache first so the user resumes where they left
      // off without flashing the skeleton and without re-hitting AniList.
      // Skips for the single-anime path (no deck to persist) and for the
      // seasonal path (genreId undefined).
      if (params.genreId && !params.animeId) {
        try {
          const snapshot = await getDeck(params.genreId);
          if (cancelled) return;
          if (snapshot && snapshot.deck.length > 0) {
            if (
              isExhaustedSwipeDeck({
                deckLength: snapshot.deck.length,
                currentIndex: snapshot.currentIndex,
                hasMore: snapshot.hasMore,
              })
            ) {
              await clearDeck(params.genreId);
            } else {
              // Cached ad cards have no loaded ad behind them; fresh ones are
              // inserted as the preloader delivers.
              const cachedDeck = removeAdCardsPreservingPhotoIndex(
                snapshot.deck,
                snapshot.currentIndex
              );
              setPhotos(snapshot.photos);
              setDeck(cachedDeck.deck);
              setCurrentIndex(cachedDeck.currentIndex);
              startIndexRef.current = cachedDeck.currentIndex;
              setDeckGeneration((g) => g + 1);
              setCurrentPage(snapshot.currentPage);
              setHasMore(snapshot.hasMore);
              setLoading(false);
              return;
            }
          }
        } catch (err) {
          console.warn('[Rating] cache hydrate failed', err);
        }
      }

      if (!cancelled) await loadPhotos();
    })();
    return () => {
      cancelled = true;
    };
    // Bootstrap is scoped to the requested deck. Runtime ad availability changes
    // are handled by the normalization effect below without refetching content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.genreId, params.animeId]);

  const loadPhotos = async () => {
    const reqId = ++loadRequestIdRef.current;
    loadingMoreRef.current = false;
    lastSwipedRef.current = null;
    setCanUndo(false);
    setLoading(true);
    try {
      let validPhotos: Photo[] = [];
      let nextCurrentPage = 1;
      let nextHasMore = false;

      if (params.animeId) {
        // Direct rating of a single anime — bypass the seen filter so the user
        // can still re-rate an item they explicitly opened.
        const specificAnime = await AnimeRepository.getAnimeDetails(params.animeId);
        const mapped = AnimeRepository.mapAnimeToPhoto(specificAnime);
        validPhotos = mapped.url ? [mapped] : [];
        rememberRestartableSeenIds([], 'replace');
      } else {
        const pageResult = await loadNextUsableSwipePage({
          startPage: 1,
          fetchPage: (page) =>
            params.genreId
              ? loadGenreSwipePage(params.genreId, page)
              : AnimeRepository.getSeasonalAnime(undefined, undefined, page),
          mapItemToPhoto: AnimeRepository.mapAnimeToPhoto,
          seenIds: seenIdsRef.current,
          maxEmptyPagesToSkip: FILTERED_EMPTY_PAGE_SKIP_LIMIT,
        });
        validPhotos = pageResult.photos;
        nextCurrentPage = pageResult.currentPage;
        nextHasMore = pageResult.hasMore;
        rememberRestartableSeenIds(pageResult.releasableSeenIds, 'replace');
        if (pageResult.stoppedByScanLimit) {
          console.warn(
            `[Rating] stopped initial swipe page scan after ${pageResult.scannedPages} empty usable pages`
          );
        }
      }

      if (reqId !== loadRequestIdRef.current) return;

      console.log(`Loaded ${validPhotos.length} swipe photos`);
      if (validPhotos.length > 0) {
        console.log('First photo URL:', validPhotos[0].url);
      }
      setPhotos(validPhotos);
      setDeck(buildRatingDeck(validPhotos));
      setCurrentIndex(0);
      startIndexRef.current = 0;
      setCurrentPage(nextCurrentPage);
      setHasMore(nextHasMore);

      // Q3: backfill the Discovery carousel's cover for this genre. The merge
      // step in getGenres only honors the override when the AniList cover came
      // back '', so writing every time is harmless and keeps the override
      // fresh as content rotates.
      if (params.genreId && validPhotos[0]?.url) {
        void setGenreCoverOverride(params.genreId, validPhotos[0].url);
      }
    } catch (error) {
      if (reqId !== loadRequestIdRef.current) return;
      console.error('Failed to load photos:', error);
    } finally {
      if (reqId === loadRequestIdRef.current) {
        setLoading(false);
      }
    }
  };

  const loadMorePhotos = useCallback(async () => {
    if (loading || loadingMoreRef.current || !hasMore) return;
    if (params.animeId) return;

    const reqId = loadRequestIdRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const nextPage = currentPage + 1;
    try {
      const pageResult = await loadNextUsableSwipePage({
        startPage: nextPage,
        fetchPage: (page) =>
          params.genreId
            ? loadGenreSwipePage(params.genreId, page)
            : AnimeRepository.getSeasonalAnime(undefined, undefined, page),
        mapItemToPhoto: AnimeRepository.mapAnimeToPhoto,
        existingIds: new Set(photosRef.current.map((p) => p.id)),
        seenIds: seenIdsRef.current,
        maxEmptyPagesToSkip: FILTERED_EMPTY_PAGE_SKIP_LIMIT,
        targetPhotoCount: LOAD_MORE_TARGET_PHOTOS,
      });
      if (reqId !== loadRequestIdRef.current) return;

      const newPhotos = pageResult.photos;
      rememberRestartableSeenIds(pageResult.releasableSeenIds, 'append');

      if (newPhotos.length === 0) {
        setCurrentPage(pageResult.currentPage);
        // Stop auto-paging if the scan hit its limit with zero usable cards
        // so we don't hammer the upstream API in a tight loop.
        setHasMore(pageResult.stoppedByScanLimit ? false : pageResult.hasMore);
        if (pageResult.stoppedByScanLimit) {
          console.warn(
            `[Rating] stopped load-more swipe page scan after ${pageResult.scannedPages} empty usable pages`
          );
        }
        return;
      }

      setPhotos((prev) => [...prev, ...newPhotos]);
      setDeck((prev) => [...prev, ...buildRatingDeck(newPhotos)]);
      setCurrentPage(pageResult.currentPage);
      setHasMore(pageResult.hasMore);
    } catch (err) {
      if (reqId !== loadRequestIdRef.current) return;
      console.warn('Failed to load more photos:', err);
      setHasMore(false);
    } finally {
      if (reqId === loadRequestIdRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [currentPage, hasMore, loading, params.animeId, params.genreId, rememberRestartableSeenIds]);

  // Prefetch upcoming photo cards. SwipeDeck reports the visual top via
  // onTopChange → currentIndex, so the same value drives image preloading.
  useEffect(() => {
    if (deck.length === 0) return;
    const nextPhotos = getUpcomingPhotoUrls(deck, currentIndex, PREFETCH_PHOTO_COUNT);
    if (nextPhotos.length === 0) return;
    const task = runAfterInteractions(() => {
      ImagePreloader.preload(nextPhotos);
    });
    return () => task.cancel();
  }, [currentIndex, deck]);

  useEffect(() => {
    if (!adsEnabled) return;
    preloadRateNativeAd();
    return releaseAllClaimedRateNativeAds;
  }, [adsEnabled]);

  // Insert an ad card only once one has loaded, behind the visible stack.
  useEffect(() => {
    if (!adsEnabled || loading) return;
    const at = findAdInsertIndex(deck, currentIndex);
    if (at === null) return;
    if (!adReady) {
      // No-op while a load is in flight or the failure cooldown is active.
      preloadRateNativeAd();
      return;
    }
    const id = claimRateNativeAd();
    if (!id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- claiming the loaded ad is the side effect
    setDeck((prev) => insertAdCard(prev, at, id));
  }, [adReady, adsEnabled, currentIndex, deck, loading]);

  useEffect(() => {
    if (adsEnabled) return;
    if (!deck.some((item) => item.kind === 'ad')) return;

    const normalized = removeAdCardsPreservingPhotoIndex(deck, currentIndex);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, when ads go away: remounts the deck without them
    setDeck(normalized.deck);
    setCurrentIndex(normalized.currentIndex);
    startIndexRef.current = normalized.currentIndex;
    setDeckGeneration((g) => g + 1);
  }, [adsEnabled, currentIndex, deck]);

  // Persist the current deck snapshot any time the user moves through it. The
  // service debounces SQLite writes by 500ms, but the in-memory layer is
  // updated synchronously so an immediate re-entry into this genre hydrates
  // with no flash. Disabled for the single-anime path — nothing to resume.
  useEffect(() => {
    if (loading) return;
    if (!params.genreId || params.animeId) return;
    if (deck.length === 0) return;
    putDeck(params.genreId, {
      photos,
      deck,
      currentIndex,
      currentPage,
      hasMore,
      mode: swipePrefs.mode,
      updatedAt: Date.now(),
    });
  }, [
    deck,
    photos,
    currentIndex,
    currentPage,
    hasMore,
    loading,
    params.animeId,
    params.genreId,
    swipePrefs.mode,
  ]);

  // Clear the cached deck the moment the user runs out of unseen content for
  // this genre. Without this, returning later would hydrate straight into the
  // "all caught up" screen instead of fetching the next batch.
  useEffect(() => {
    if (loading || loadingMore) return;
    if (!params.genreId || params.animeId) return;
    if (deck.length === 0) return;
    if (currentIndex < deck.length) return;
    if (hasMore) return;
    void clearDeck(params.genreId);
  }, [currentIndex, deck.length, hasMore, loading, loadingMore, params.animeId, params.genreId]);

  const handleCommit = useCallback(
    (item: DeckItem, direction: 'left' | 'right') => {
      if (item.kind === 'photo') {
        const pending = pendingRatingRef.current;
        const rating: RatingType = pending ?? deriveRatingFromDirection(direction);
        // Remember the committed card so the user can undo a mistaken swipe.
        // onCommit runs before SwipeDeck re-renders, so getTopIndex() is still
        // the committed card's index.
        const committedIndex = swipeDeckRef.current?.getTopIndex() ?? 0;
        lastSwipedRef.current = { index: committedIndex, photo: item.photo, rating };
        setCanUndo(true);
        // Persist that we've shown this card, regardless of action. The next
        // session's deck filters by this set so the user resumes where they
        // left off instead of re-seeing the same items.
        seenIdsRef.current.add(item.photo.id);
        scheduleSwipePersistence(item.photo, rating);
      }
      pendingRatingRef.current = null;

      // Single-anime rating flow: flush immediately before returning so the
      // caller screen sees the persisted update on focus.
      if (animeIdRef.current) {
        flushSwipePersistenceQueue(true);
        router.back();
      }
    },
    [router]
  );

  const handleUndo = useCallback(() => {
    const last = lastSwipedRef.current;
    if (!last) return;
    lastSwipedRef.current = null;
    setCanUndo(false);
    hapticsBridge.selection();

    // The newest swipe is always still queued (see keepLast), so cancelling it
    // means nothing was written.
    if (!cancelQueuedSwipeJob(last.photo.id)) return;
    seenIdsRef.current.delete(last.photo.id);
    setCurrentIndex(last.index);
    startIndexRef.current = last.index;
    setDeckGeneration((g) => g + 1);
  }, []);

  const handleTopChange = useCallback((_item: DeckItem | null, index: number) => {
    setCurrentIndex(index);
  }, []);

  const handlePressTopCard = useCallback(
    (item: DeckItem) => {
      if (item.kind !== 'photo') return;
      pushAnimeDetail(router, {
        id: item.photo.id,
        title: item.photo.title ?? item.photo.enTitle ?? item.photo.jpTitle,
        image: item.photo.url,
      });
    },
    [router]
  );

  // Bottom-button taps: stash the desired rating then animate the card out in
  // a sensible direction so the deck visually matches the action.
  const handleRateFromButton = useCallback((rating: RatingType) => {
    pendingRatingRef.current = rating;
    const direction = isPositiveRating(rating) ? 'right' : 'left';
    swipeDeckRef.current?.swipe(direction);
  }, []);

  const triggerSwipe = useCallback((direction: 'left' | 'right') => {
    pendingRatingRef.current = null;
    swipeDeckRef.current?.swipe(direction);
  }, []);

  const handleClose = useCallback(() => {
    router.back();
  }, [router]);

  // Restart the current genre deck: clear this genre's cache, release the
  // loaded cards from swipe_seen, then refetch from page 1. Bumping
  // deckGeneration force-remounts SwipeDeck so its internal topIndex / outgoing
  // state restart cleanly alongside the data.
  const handleRestart = useCallback(async () => {
    if (!params.genreId || params.animeId) return;
    try {
      const extraReleasedIds = [...skippedSeenIdsRef.current];
      const releasedIds = await restartGenreDeck(
        params.genreId,
        photosRef.current,
        deckRef.current
      );
      if (extraReleasedIds.length > 0) {
        await LocalDB.clearSwipeSeenIds(extraReleasedIds);
      }
      const allReleasedIds = [...new Set([...releasedIds, ...extraReleasedIds])];
      for (const id of allReleasedIds) {
        seenIdsRef.current.delete(id);
      }
      releaseQueuedSwipeSeen(allReleasedIds);
      skippedSeenIdsRef.current.clear();
      setRestartableSeenIds([]);
      setCurrentIndex(0);
      startIndexRef.current = 0;
      setCurrentPage(1);
      setHasMore(true);
      setDeckGeneration((g) => g + 1);
      await loadPhotos();
      hapticsBridge.success();
    } catch (err) {
      console.warn('[Rating] restart failed', err);
      hapticsBridge.warning();
    }
    // loadPhotos is defined above with stable refs; intentionally not in deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.animeId, params.genreId]);

  // The display-settings sheet can switch the browse source in place. A deck
  // built from the old source (and its per-genre cache) is stale: drop it and
  // refetch page 1 from the new source. A single-anime deck is not
  // source-backed, so it stays.
  const { source: browseSource } = useBrowseSource();
  const deckSource = useRef(browseSource);
  useEffect(() => {
    if (deckSource.current === browseSource) return;
    deckSource.current = browseSource;
    if (params.animeId) return;
    void (async () => {
      if (params.genreId) await clearDeck(params.genreId);
      setCurrentIndex(0);
      startIndexRef.current = 0;
      setDeckGeneration((g) => g + 1);
      await loadPhotos();
    })();
    // loadPhotos is defined above with stable refs; intentionally not in deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browseSource, params.animeId, params.genreId]);

  const confirmRestart = useCallback(() => {
    if (!params.genreId || params.animeId) return;
    const genreName = params.genreName
      ? String(params.genreName)
      : t('tabs.ratingScreen.restartConfirm.fallbackGenre');
    hapticsBridge.warning();
    Alert.alert(
      t('rate.restartThisGenreCardsYouTitle'),
      t('rate.restartThisGenreCardsYouMessage', { genreName }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('tabs.ratingScreen.restart'),
          style: 'destructive',
          onPress: () => {
            void handleRestart();
          },
        },
      ]
    );
  }, [handleRestart, params.animeId, params.genreId, params.genreName, t]);

  const cardContainerStyle = useMemo(
    () => ({
      paddingHorizontal: CARD_HORIZONTAL_PADDING,
      paddingTop: top + CARD_TOP_GAP,
      paddingBottom: CARD_PADDING_BOTTOM,
    }),
    [top]
  );
  const deckScopeKey = params.animeId
    ? `anime-${params.animeId}`
    : params.genreId
      ? `genre-${params.genreId}`
      : 'seasonal';

  const currentItem = deck[currentIndex];
  const currentPhoto = currentItem?.kind === 'photo' ? currentItem.photo : undefined;
  const canRestartCurrentGenre = !!params.genreId && !params.animeId;
  const showEmptyRestart = canRestartCurrentGenre && restartableSeenIds.length > 0;
  const showDeck = !loading && deck.length > 0;
  const showEmpty = !loading && deck.length === 0;
  const showExhausted = !loading && deck.length > 0 && currentIndex >= deck.length;
  const genreLabel = params.genreName ? String(params.genreName) : null;
  const backLabel = genreLabel
    ? t('tabs.ratingScreen.backTo', { genre: genreLabel })
    : t('tabs.ratingScreen.goBack');

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.background.primary }]}
      edges={['left', 'right']}>
      {/* Header — close (left) + compact mode pill, then optional settings (right). */}
      <View style={[styles.headerContainer, { paddingTop: top + 10 }]}>
        <View style={styles.topBar}>
          <View style={styles.headerLeftCluster}>
            <ThemedIconButton
              size={36}
              accessibilityLabel={t('tabs.ratingScreen.closeA11y')}
              icon={(c) => <Ionicons name="close" size={20} color={c} />}
              onPress={handleClose}
            />
            {canUndo && !params.animeId ? (
              <ThemedIconButton
                size={36}
                accessibilityLabel={t('common.undo')}
                icon={(c) => <Ionicons name="arrow-undo" size={18} color={c} />}
                onPress={handleUndo}
              />
            ) : null}
          </View>

          {genreLabel ? (
            <ThemedText
              variant="titleSmall"
              weight="700"
              numberOfLines={1}
              align="center"
              style={styles.headerTitle}>
              {genreLabel}
            </ThemedText>
          ) : null}
          <ThemedIconButton
            size={36}
            accessibilityLabel={t('tabs.ratingScreen.preferencesA11y')}
            icon={(c) => <Ionicons name="options-outline" size={20} color={c} />}
            onPress={() => setShowSettings(true)}
          />
        </View>
      </View>

      {/* Card Stack (Full Screen) */}
      <View style={styles.cardStackContainer}>
        {loading ? (
          <View style={[styles.skeletonCardWrapper, { paddingTop: top + CARD_TOP_GAP }]}>
            <Skeleton.RatingCard />
          </View>
        ) : null}

        {showEmpty ? (
          <DeckStatus
            busy={loadingMore}
            icon="images-outline"
            message={t('tabs.ratingScreen.noPhotos')}
            backLabel={backLabel}
            onBack={handleClose}
            onRestart={showEmptyRestart ? confirmRestart : undefined}
          />
        ) : null}

        {showDeck ? (
          <SwipeDeck
            key={`deck-${deckScopeKey}-${deckGeneration}`}
            ref={swipeDeckRef}
            items={deck}
            startIndex={startIndexRef.current}
            cardContainerStyle={cardContainerStyle}
            loadMoreThreshold={PREFETCH_THRESHOLD}
            onCommit={handleCommit}
            onTopChange={handleTopChange}
            onNeedMore={loadMorePhotos}
            onPressTop={handlePressTopCard}
            rightIndicator={rightIndicator}
            leftIndicator={skipIndicator}
            contentFit={swipePrefs.contentMode === 'fit' ? 'contain' : 'cover'}
          />
        ) : null}

        {showExhausted ? (
          <DeckStatus
            busy={hasMore || loadingMore}
            icon="checkmark-done-circle-outline"
            message={t('tabs.ratingScreen.allCaughtUp')}
            backLabel={backLabel}
            onBack={handleClose}
            onRestart={canRestartCurrentGenre ? confirmRestart : undefined}
          />
        ) : null}
      </View>

      {/* Bottom overlay — just the action buttons. The Tap-for-info hint now
          lives inside the card so the screen reads as one cohesive surface. */}
      <View
        style={[styles.overlayContainer, { paddingBottom: bottom + 16 }]}
        pointerEvents="box-none">
        {currentPhoto ? (
          <View style={styles.planButtonsRow}>
            <Pressable
              onPress={() => triggerSwipe('left')}
              style={[
                styles.planSideButton,
                { backgroundColor: theme.background.secondary, borderColor: theme.status.error },
              ]}
              accessibilityLabel={t('tabs.ratingScreen.skipA11y')}>
              <Ionicons name="close" size={26} color={theme.status.error} />
            </Pressable>
            <Pressable
              onPress={() => handleRateFromButton('like')}
              style={[
                styles.planSideButton,
                styles.likeButton,
                { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
              ]}
              accessibilityLabel={t('tabs.ratingScreen.likeA11y')}>
              <Ionicons name="heart" size={22} color={theme.status.error} />
            </Pressable>
            <Pressable
              onPress={() => handleRateFromButton('tracking')}
              style={[
                styles.planSideButton,
                styles.planSidePrimary,
                { backgroundColor: theme.background.secondary, borderColor: theme.accent },
              ]}
              accessibilityLabel={t('tabs.ratingScreen.addToPlanA11y')}>
              <Ionicons name="bookmark" size={24} color={theme.accent} />
            </Pressable>
          </View>
        ) : null}
      </View>

      <ImageDisplaySettingsSheet
        visible={showSettings}
        preferences={swipePrefs}
        onClose={() => setShowSettings(false)}
        onChange={handleSwipePrefsChange}
        restartGenreName={params.genreName ? String(params.genreName) : undefined}
        onRestartGenre={params.genreId && !params.animeId ? confirmRestart : undefined}
      />
    </SafeAreaView>
  );
}

function DeckStatus({
  busy,
  icon,
  message,
  backLabel,
  onBack,
  onRestart,
}: {
  busy: boolean;
  icon: 'images-outline' | 'checkmark-done-circle-outline';
  message: string;
  backLabel: string;
  onBack: () => void;
  onRestart?: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  if (busy) {
    return (
      <View style={styles.statusContainer}>
        <ActivityIndicator color={theme.text.secondary} />
        <ThemedText variant="bodyLarge" tone="secondary">
          {t('tabs.ratingScreen.loadingMore')}
        </ThemedText>
      </View>
    );
  }
  return (
    <View style={styles.statusContainer}>
      <Ionicons name={icon} size={56} color={theme.text.tertiary} />
      <ThemedText variant="titleLarge" weight="700" align="center">
        {message}
      </ThemedText>
      <View style={styles.statusActions}>
        <ThemedButton size="lg" fullWidth label={backLabel} onPress={onBack} />
        {onRestart ? (
          <ThemedButton
            variant="secondary"
            fullWidth
            label={t('tabs.ratingScreen.restart')}
            icon={<Ionicons name="refresh" size={16} color={theme.text.primary} />}
            onPress={onRestart}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 50,
    paddingHorizontal: 16,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 8,
  },
  headerTitle: { flex: 1, marginHorizontal: 8 },
  headerLeftCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cardStackContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  statusContainer: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    zIndex: 20,
    paddingHorizontal: CARD_HORIZONTAL_PADDING,
  },
  statusActions: { alignSelf: 'stretch', gap: Spacing.sm, marginTop: Spacing.xs },
  skeletonCardWrapper: {
    flex: 1,
    width: '100%',
    paddingHorizontal: CARD_HORIZONTAL_PADDING,
    paddingBottom: CARD_PADDING_BOTTOM,
  },
  overlayContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 50,
    paddingHorizontal: 20,
  },
  planButtonsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 28,
    paddingTop: 4,
  },
  planSideButton: {
    width: 60,
    height: 60,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
  },
  likeButton: { width: 52, height: 52 },
  planSidePrimary: {
    borderWidth: 1.5,
  },
});
