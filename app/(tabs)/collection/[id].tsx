import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, View, FlatList, StyleSheet, Pressable, TextInput, ScrollView } from 'react-native';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { collectionService } from '../../../libs/services/collection/collection-service';
import {
  FOLDER_SORT_MODES,
  sortFolderItems,
  filterFolderItems,
  loadFolderSortModeSync,
  saveFolderSortMode,
  type FolderSortMode,
} from '../../../libs/services/collection/folder-sort';
import { pushAnimeDetail } from '../../../libs/utils/navigate-to-anime';
import { trackingService } from '../../../libs/services/tracking/tracking-service';
import { UserRepository } from '../../../libs/repositories/user-repository';
import type { PlatformType } from '../../../libs/services/auth/types';
import { AnimeRepository } from '../../../libs/repositories/anime-repository';
import { NearbyPilgrimageBadge } from '../../../components/pilgrimage/NearbyPilgrimageBadge';
import {
  AnimeProgressView,
  type AnimeProgress,
} from '../../../components/collection/AnimeProgressView';
import { FolderSwipeDeck } from '../../../components/collection/FolderSwipeDeck';
import { FolderTierBoard } from '../../../components/collection/FolderTierBoard';
import {
  loadTiers,
  setTier,
  type Tier,
  type TierMap,
} from '../../../libs/services/collection/tier-service';
import { ErrorStateView } from '../../../components/common/ErrorStateView';
import { AnimeStatusBadge } from '../../../components/common/AnimeStatusBadge';
import { QuickActionSheet } from '../../../components/settings/QuickActionSheet';
import { Skeleton, ThemedIconButton, ThemedText, readableTextOn } from '../../../components/themed';
import { useTheme } from '../../../context/ThemeContext';
import { IconSize, Radius, Spacing, Typography } from '../../../constants/DesignSystem';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { useT } from '../../../libs/i18n';
import { useAnimeDisplayTitle } from '../../../libs/i18n/use-display-title';
import {
  searchTitleLanguages,
  titleLocalizationService,
} from '../../../libs/services/title-localization-service';
import { useUiLanguage } from '../../../libs/i18n/ui-language';

interface FolderItem {
  id: string;
  title: string;
  image_url: string;
  progress: number;
  total_episodes: number;
  status: string;
  score: number;
  notes: string;
  rewatch_count: number;
  updated_at: number | null;
}

// Hook-bearing row title: `renderItem` below is a plain closure, so the
// display-title hook needs its own component boundary.
function FolderItemTitle({ item }: { item: FolderItem }) {
  const title = useAnimeDisplayTitle(item);
  return (
    <ThemedText variant="titleSmall" weight="700" numberOfLines={2}>
      {title}
    </ThemedText>
  );
}

// Sync mirror so re-entering a folder paints frame 1 from memory instead of
// awaiting SQLite. Populated on every successful load. See CLAUDE.md Rule 10.
const folderSnapshotCache = new Map<string, FolderItem[]>();

function ProgressBar({
  progress,
  indeterminate,
  color,
  trackColor,
}: {
  progress: number;
  indeterminate?: boolean;
  color: string;
  trackColor: string;
}) {
  const pct = Math.max(0, Math.min(1, progress));
  return (
    <View style={[styles.progressTrack, { backgroundColor: trackColor }]}>
      <View
        style={[
          styles.progressFill,
          indeterminate
            ? { backgroundColor: color, width: '35%', opacity: 0.4 }
            : { backgroundColor: color, width: `${pct * 100}%` },
        ]}
      />
    </View>
  );
}

const normalizeStatus = (raw: string): AnimeProgress['status'] => {
  const v = (raw || '').toLowerCase().replace(/\s+/g, '_').replace(/-/g, '_');
  if (
    v === 'watching' ||
    v === 'completed' ||
    v === 'on_hold' ||
    v === 'dropped' ||
    v === 'planning' ||
    v === 'rewatching'
  ) {
    return v as AnimeProgress['status'];
  }
  if (v === 'plan_to_watch' || v === 'plan') return 'planning';
  if (v === 'paused') return 'on_hold';
  return 'planning';
};

export default function FolderDetailScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name: string }>();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { theme } = useTheme();
  const t = useT();
  const uiLanguage = useUiLanguage();
  // Rule 10: seed from the sync snapshot so the grid is on screen frame 1.
  const initialItems = id ? (folderSnapshotCache.get(id) ?? []) : [];
  const [items, setItems] = useState<FolderItem[]>(initialItems);
  const [loading, setLoading] = useState(initialItems.length === 0);
  const [loadError, setLoadError] = useState(false);
  const [editingItem, setEditingItem] = useState<FolderItem | null>(null);
  const [managedItem, setManagedItem] = useState<FolderItem | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'swipe' | 'tier'>('list');
  const [tiers, setTiers] = useState<TierMap>({});
  const [sortMode, setSortMode] = useState<FolderSortMode>(loadFolderSortModeSync);
  const [search, setSearch] = useState('');
  const [titleCacheVersion, setTitleCacheVersion] = useState(0);
  const isCustomFolder = !id?.startsWith('system_');

  const revalidate = useCallback(
    () =>
      (id ? collectionService.getFolderAnimeWithProgress(id) : Promise.resolve(null))
        .then((folderAnime) => {
          if (!id || !folderAnime) return;
          const loadedItems: FolderItem[] = folderAnime.map((item) => ({
            id: item.id,
            title: item.title || t('tabs.collectionScreen.untitled'),
            image_url: item.imageUrl ?? '',
            progress: item.progress,
            total_episodes: item.totalEpisodes ?? 0,
            status: item.status,
            score: item.score,
            notes: item.notes,
            rewatch_count: item.rewatchCount,
            updated_at: item.updatedAt,
          }));
          folderSnapshotCache.set(id, loadedItems);
          setItems(loadedItems);
          setLoadError(false);
        })
        .catch((error: unknown) => {
          console.error('Failed to load folder items:', error);
          setLoadError(true);
        })
        .finally(() => setLoading(false)),
    [id, t]
  );
  const loadItems = useCallback(() => {
    // Only flip the blocking skeleton when we have nothing to render. Warm
    // re-entries revalidate silently.
    if (!folderSnapshotCache.has(id ?? '')) setLoading(true);
    setLoadError(false);
    return revalidate();
  }, [id, revalidate]);

  // The first state already says whether there is anything to show.
  useEffect(() => {
    void revalidate();
  }, [revalidate]);

  // Refresh when returning from a child screen (e.g. anime detail) so changes
  // made there — favorite toggle, status update, score edit — propagate back
  // without a manual pull. The first focus is skipped because the useEffect
  // above already kicked off the initial load. Revalidation is silent: the
  // snapshot cache means the skeleton doesn't reappear. See CLAUDE.md Rule 10.
  const focusInitRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!focusInitRef.current) {
        focusInitRef.current = true;
        return;
      }
      void loadItems();
    }, [loadItems])
  );

  const handleBack = useCallback(() => {
    hapticsBridge.tap();
    // Force return to collection tab even when the back stack is empty
    // (e.g. deep link or app cold-start landing on this route).
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/collection');
    }
  }, [router]);

  const handleSaveProgress = async (animeId: string, progress: AnimeProgress) => {
    try {
      const existing = items.find((it) => it.id === animeId);
      // The service-side AnimeStatus has no 'rewatching'; map it onto
      // 'watching' and bump the rewatch counter instead.
      const isRewatching = progress.status === 'rewatching';
      const serviceStatus =
        progress.status === 'planning'
          ? 'planned'
          : isRewatching
            ? 'watching'
            : (progress.status as 'watching' | 'completed' | 'on_hold' | 'dropped');

      // Best-effort source: fall back to the user's primary platform so the
      // sync layer has at least one anchor to resolve cross-platform ids.
      const primary = UserRepository.getPrimaryPlatformSync();
      const source = primary && primary !== '__default__' ? (primary as PlatformType) : undefined;

      await trackingService.upsertTracking({
        animeId,
        status: serviceStatus,
        score: Math.round(progress.score * 10),
        progress: progress.episodesWatched,
        totalEpisodes: progress.totalEpisodes ?? existing?.total_episodes,
        title: existing?.title,
        imageUrl: existing?.image_url,
        notes: progress.notes,
        rewatchCount: isRewatching
          ? Math.max(1, (existing?.rewatch_count ?? 0) + 1)
          : progress.rewatchCount,
        source,
      });

      // In swipe mode keep the deck frozen — reloading items would shuffle
      // indices and could yank a card out from under the user. Items refresh
      // when they leave swipe mode.
      if (viewMode === 'list') {
        await loadItems();
      } else {
        setItems((prev) =>
          prev.map((it) =>
            it.id === animeId
              ? {
                  ...it,
                  status: serviceStatus,
                  score: Math.round(progress.score * 10),
                  progress: progress.episodesWatched,
                  total_episodes: progress.totalEpisodes ?? it.total_episodes,
                  notes: progress.notes,
                  rewatch_count: isRewatching
                    ? Math.max(1, (it.rewatch_count ?? 0) + 1)
                    : progress.rewatchCount,
                }
              : it
          )
        );
      }
    } catch (error) {
      console.error('Failed to save progress:', error);
    }
  };

  const handleHaventWatched = useCallback(async (item: FolderItem) => {
    try {
      await trackingService.updateStatus(item.id, 'planned', {
        title: item.title,
        imageUrl: item.image_url,
      });
      hapticsBridge.selection();
    } catch (error) {
      console.error('Failed to mark as planning:', error);
    }
  }, []);

  const handleLike = useCallback(async (item: FolderItem) => {
    try {
      await AnimeRepository.rateAnime(item.id, 'like', {
        title: item.title,
        image: item.image_url,
      });
      hapticsBridge.success();
    } catch (error) {
      console.error('Failed to like:', error);
    }
  }, []);

  const handleRemoveFromFolder = useCallback(
    (item: FolderItem) => {
      hapticsBridge.warning();
      Alert.alert(
        t('collectionUi.removeFromFolderTitle'),
        t('collectionUi.removeFromFolderBody', { title: item.title }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('collectionUi.removeFromFolder'),
            style: 'destructive',
            onPress: () => {
              void (async () => {
                try {
                  if (!id) return;
                  await collectionService.removeFromFolder(item.id, id);
                  setItems((previous) => {
                    const next = previous.filter((entry) => entry.id !== item.id);
                    folderSnapshotCache.set(id, next);
                    return next;
                  });
                  setManagedItem(null);
                  hapticsBridge.success();
                } catch (error) {
                  console.error('Failed to remove anime from folder:', error);
                  Alert.alert(t('collectionUi.removeFromFolderFailed'));
                }
              })();
            },
          },
        ]
      );
    },
    [id, t]
  );

  // The board paints at once; the tiers arrive a moment later from SQLite.
  const toggleTierMode = useCallback(() => {
    setViewMode((m) => (m === 'tier' ? 'list' : 'tier'));
    if (id) void loadTiers(id).then(setTiers, () => undefined);
  }, [id]);

  const moveTier = useCallback(
    (item: FolderItem, tier: Tier | null) => {
      if (!id) return;
      setTiers((current) => {
        const next = { ...current };
        if (tier) next[item.id] = tier;
        else delete next[item.id];
        return next;
      });
      void setTier(id, item.id, tier).catch(() => void loadTiers(id).then(setTiers));
    },
    [id]
  );

  const toggleViewMode = useCallback(() => {
    hapticsBridge.selection();
    setViewMode((m) => {
      const next = m === 'swipe' ? 'list' : 'swipe';
      // Returning to the list view refreshes counts/status after the user
      // triaged a stack — captures the swipe-side updates that we deferred.
      if (next === 'list') {
        void loadItems();
      }
      return next;
    });
  }, [loadItems]);

  const searching = search.trim().length > 0;
  useEffect(() => {
    if (!searching) return;
    return titleLocalizationService.subscribe(() => setTitleCacheVersion((v) => v + 1));
  }, [searching]);

  const searchLanguages = useMemo(
    () => searchTitleLanguages(uiLanguage, search),
    [uiLanguage, search]
  );
  useEffect(() => {
    const lang = searchLanguages.fetch;
    if (!searching || !lang) return;
    for (const item of items) {
      titleLocalizationService.ensure(lang, 'anilist', item.id);
    }
  }, [items, searchLanguages, searching]);

  const visibleItems = useMemo(() => {
    // Title-localization cache updates are external to React; this
    // subscription value intentionally invalidates the filtered result.
    void titleCacheVersion;
    return filterFolderItems(sortFolderItems(items, sortMode), search, (item) =>
      searchLanguages.match.map((lang) =>
        titleLocalizationService.getSync(lang, 'anilist', item.id)
      )
    );
  }, [items, sortMode, search, searchLanguages, titleCacheVersion]);

  const handleSort = useCallback((mode: FolderSortMode) => {
    hapticsBridge.selection();
    setSortMode(mode);
    saveFolderSortMode(mode); // Rule 9: persist inline, no reconciling effect.
  }, []);

  const sortLabel = useCallback(
    (mode: FolderSortMode) =>
      mode === 'added'
        ? t('tabs.collectionFolderScreen.sort.added')
        : mode === 'updated'
          ? t('tabs.collectionFolderScreen.sort.updated')
          : mode === 'title'
            ? t('tabs.collectionFolderScreen.sort.title')
            : t('tabs.collectionFolderScreen.sort.rating'),
    [t]
  );

  const renderItem = ({ item }: { item: FolderItem }) => (
    <Pressable
      style={({ pressed }) => [
        styles.itemContainer,
        {
          backgroundColor: theme.background.secondary,
          borderColor: theme.glassBorder,
        },
        pressed && { opacity: 0.85 },
      ]}
      onPress={() => {
        hapticsBridge.tap();
        setEditingItem(item);
      }}
      onLongPress={() => {
        hapticsBridge.longPress();
        pushAnimeDetail(router, {
          id: item.id,
          title: item.title,
          image: item.image_url,
        });
      }}
      delayLongPress={350}>
      {item.image_url ? (
        <Image
          source={{ uri: item.image_url }}
          style={[styles.itemImage, { backgroundColor: theme.background.tertiary }]}
          contentFit="cover"
          transition={150}
          cachePolicy="memory-disk"
        />
      ) : (
        <View
          style={[
            styles.itemImage,
            styles.itemImagePlaceholder,
            { backgroundColor: theme.background.tertiary },
          ]}>
          <MaterialIcons name="image" size={24} color={theme.text.tertiary} />
        </View>
      )}
      <View style={styles.itemContent}>
        <FolderItemTitle item={item} />
        <View style={styles.progressRow}>
          <ThemedText variant="captionSmall" tone="secondary" weight="600">
            {item.progress} / {item.total_episodes || '?'} EP
          </ThemedText>
          {item.total_episodes > 0 ? (
            <ThemedText variant="captionSmall" tone="tertiary" weight="600">
              {Math.min(100, Math.round((item.progress / item.total_episodes) * 100))}%
            </ThemedText>
          ) : null}
          {item.score > 0 ? (
            <View style={styles.scoreChip}>
              <MaterialIcons name="star" size={11} color={theme.rating} />
              <ThemedText variant="captionSmall" weight="700" style={{ color: theme.accent }}>
                {(item.score / 10).toFixed(1)}
              </ThemedText>
            </View>
          ) : null}
        </View>
        <ProgressBar
          progress={item.total_episodes > 0 ? Math.min(1, item.progress / item.total_episodes) : 0}
          indeterminate={item.total_episodes === 0 && item.progress > 0}
          color={theme.accent}
          trackColor={theme.background.tertiary}
        />
        <View style={styles.badgeRow}>
          <AnimeStatusBadge status={item.status} size="sm" />
          <NearbyPilgrimageBadge
            sourcePlatform="anilist"
            id={item.id}
            onPress={(data) => router.push(`/pilgrimage/${data.key}`)}
          />
        </View>
      </View>
      {isCustomFolder ? (
        <ThemedIconButton
          icon={(color) => <Ionicons name="ellipsis-vertical" size={18} color={color} />}
          accessibilityLabel={t('collectionUi.removeFromFolder')}
          onPress={() => setManagedItem(item)}
          variant="ghost"
          size={44}
          haptic="selection"
        />
      ) : (
        <MaterialIcons
          name="chevron-right"
          size={20}
          color={theme.text.tertiary}
          style={{ alignSelf: 'center' }}
        />
      )}
    </Pressable>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.background.primary }]}>
      <LinearGradient colors={theme.gradient} style={StyleSheet.absoluteFill} />
      <View
        style={[styles.bgGlow, { backgroundColor: `${theme.accent}1A` }]}
        pointerEvents="none"
      />

      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <ThemedIconButton
          accessibilityLabel={t('tabs.collectionFolderScreen.back')}
          icon={(c) => <Ionicons name="arrow-back" size={20} color={c} />}
          onPress={handleBack}
        />
        <View style={styles.headerText}>
          <ThemedText variant="titleMedium" weight="700" numberOfLines={1}>
            {name || t('tabs.collectionFolderScreen.folder')}
          </ThemedText>
          <ThemedText variant="captionSmall" tone="tertiary" weight="500">
            {loading
              ? t('tabs.collectionFolderScreen.loading')
              : viewMode === 'swipe'
                ? t('tabs.collectionFolderScreen.swipeToTriage', { count: String(items.length) })
                : t('tabs.collectionFolderScreen.countAnime', { count: String(items.length) })}
          </ThemedText>
        </View>
        <ThemedIconButton
          accessibilityLabel={
            viewMode === 'tier'
              ? t('tabs.collectionFolderScreen.backToList')
              : t('collectionUi.tierList.title')
          }
          variant={viewMode === 'tier' ? 'solid' : 'glass'}
          size={36}
          disabled={items.length === 0}
          icon={(c) => (
            <MaterialIcons
              name={viewMode === 'tier' ? 'view-list' : 'leaderboard'}
              size={20}
              color={c}
            />
          )}
          onPress={toggleTierMode}
        />
        <Pressable
          onPress={toggleViewMode}
          hitSlop={10}
          disabled={items.length === 0 && viewMode === 'list'}
          accessibilityRole="button"
          accessibilityLabel={
            viewMode === 'swipe'
              ? t('tabs.collectionFolderScreen.backToList')
              : t('tabs.collectionFolderScreen.swipeToLike')
          }
          style={({ pressed }) => [
            styles.headerBtn,
            {
              backgroundColor: viewMode === 'swipe' ? theme.accent : theme.background.secondary,
              borderColor: viewMode === 'swipe' ? theme.accent : theme.glassBorder,
              opacity: items.length === 0 && viewMode === 'list' ? 0.45 : 1,
            },
            pressed && { opacity: 0.78 },
          ]}>
          <MaterialIcons
            name={viewMode === 'swipe' ? 'view-list' : 'swipe'}
            size={20}
            color={viewMode === 'swipe' ? theme.background.primary : theme.text.primary}
          />
        </Pressable>
      </View>

      {!loading && viewMode === 'list' && items.length > 0 ? (
        <View style={styles.controls}>
          <View
            style={[
              styles.searchBar,
              { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
            ]}>
            <MaterialIcons name="search" size={18} color={theme.text.secondary} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder={t('tabs.collectionFolderScreen.searchPlaceholder')}
              placeholderTextColor={theme.text.tertiary}
              style={[styles.searchInput, { color: theme.text.primary }]}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
            />
            {search.length > 0 ? (
              <Pressable onPress={() => setSearch('')} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={theme.text.tertiary} />
              </Pressable>
            ) : null}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.sortRow}>
            {FOLDER_SORT_MODES.map((mode) => {
              const active = sortMode === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => handleSort(mode)}
                  style={[
                    styles.sortChip,
                    {
                      backgroundColor: active ? theme.accent : theme.background.secondary,
                      borderColor: active ? theme.accent : theme.glassBorder,
                    },
                  ]}>
                  <ThemedText
                    variant="captionSmall"
                    weight={active ? '700' : '600'}
                    style={{
                      color: active ? readableTextOn(theme.accent) : theme.text.secondary,
                    }}>
                    {sortLabel(mode)}
                  </ThemedText>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {loading ? (
        <Skeleton.PosterGrid
          count={9}
          columns={3}
          aspectRatio={1.4}
          gap={12}
          style={{ padding: 16 }}
        />
      ) : viewMode === 'tier' ? (
        <FolderTierBoard
          items={items}
          tiers={tiers}
          titleOf={(item) => item.title}
          onMove={moveTier}
          onOpen={setEditingItem}
          bottomInset={insets.bottom + 140}
        />
      ) : viewMode === 'swipe' ? (
        <View style={[styles.swipeWrap, { paddingBottom: insets.bottom + 140 }]}>
          <FolderSwipeDeck
            key={id}
            items={items}
            onHaventWatched={handleHaventWatched}
            onLike={handleLike}
            onOpenDetail={(item) => setEditingItem(item as FolderItem)}
          />
        </View>
      ) : (
        <FlatList
          data={visibleItems}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 140 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            loadError && !searching ? (
              // Rule 8: a failed load must not masquerade as an empty folder.
              <ErrorStateView onRetry={loadItems} style={styles.emptyState} />
            ) : (
              <View style={styles.emptyState}>
                <MaterialIcons
                  name={searching ? 'search-off' : 'folder-open'}
                  size={IconSize.lg}
                  color={theme.text.tertiary}
                />
                <ThemedText
                  variant="titleMedium"
                  weight="700"
                  align="center"
                  style={{ marginTop: Spacing.xs }}>
                  {searching
                    ? t('collectionUi.noMatches')
                    : t('tabs.collectionFolderScreen.emptyTitle')}
                </ThemedText>
                <ThemedText variant="bodySmall" tone="secondary" align="center">
                  {searching
                    ? t('collectionUi.noMatchingAnimeInYour')
                    : t('tabs.collectionFolderScreen.emptyBody')}
                </ThemedText>
              </View>
            )
          }
        />
      )}

      <AnimeProgressView
        visible={!!editingItem}
        animeTitle={editingItem?.title ?? ''}
        totalEpisodes={editingItem?.total_episodes || undefined}
        progress={
          editingItem
            ? {
                status: normalizeStatus(editingItem.status),
                score: (editingItem.score ?? 0) / 10,
                episodesWatched: editingItem.progress ?? 0,
                totalEpisodes: editingItem.total_episodes || undefined,
                rewatchCount: editingItem.rewatch_count ?? 0,
                notes: editingItem.notes ?? '',
              }
            : undefined
        }
        onClose={() => setEditingItem(null)}
        onSave={(next) => {
          if (!editingItem) return;
          handleSaveProgress(editingItem.id, next);
        }}
      />

      <QuickActionSheet
        visible={managedItem !== null}
        onClose={() => setManagedItem(null)}
        title={managedItem?.title ?? ''}
        actions={
          managedItem
            ? [
                {
                  key: 'remove-from-folder',
                  label: t('collectionUi.removeFromFolder'),
                  icon: 'remove-circle-outline',
                  destructive: true,
                  onPress: () => handleRemoveFromFolder(managedItem),
                },
              ]
            : []
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  bgGlow: {
    position: 'absolute',
    top: -120,
    right: -80,
    width: 280,
    height: 280,
    borderRadius: 140,
    opacity: 0.5,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.sm,
    gap: Spacing.sm,
  },
  headerBtn: {
    width: 36,
    height: 36,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  headerBtnSpacer: {
    width: 36,
    height: 36,
  },
  headerText: {
    flex: 1,
    alignItems: 'center',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
    gap: Spacing.sm,
  },
  controls: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.xs,
    gap: Spacing.sm,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: 10,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    ...Typography.bodyMedium,
    paddingVertical: 0,
  },
  sortRow: {
    flexDirection: 'row',
    gap: Spacing.xs,
    paddingVertical: 2,
  },
  sortChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  swipeWrap: {
    flex: 1,
    paddingHorizontal: Spacing.md,
  },
  itemContainer: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    padding: Spacing.xs,
    gap: Spacing.sm,
  },
  itemImage: {
    width: 60,
    height: 84,
    borderRadius: Radius.sm,
  },
  itemImagePlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemContent: {
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 4,
    gap: 4,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  scoreChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginLeft: 'auto',
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 2,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    // Compact: an empty folder is a fact, not a hero moment — don't let it
    // push the whole screen down (was paddingTop: 80 + a 48px icon).
    paddingTop: Spacing.xxl,
    paddingHorizontal: Spacing.xl,
    gap: Spacing.xxs,
  },
});
