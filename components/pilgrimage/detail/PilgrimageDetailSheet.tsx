import React, { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import BottomSheet, { BottomSheetFlatList } from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Radius, Spacing } from '../../../constants/DesignSystem';
import type { ThemePalette } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import type { PilgrimageWork, PilgrimageSpot } from '../../../libs/services/pilgrimage/types';
import type { PilgrimageDisplayTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';
import type { VisitedMap } from '../../../libs/services/pilgrimage/visited-prefs';
import type { StampDetailMap } from '../../../libs/services/pilgrimage/stamp-details';
import type { SpotIntentKind } from '../../../libs/services/pilgrimage/spot-intents';
import type { PilgrimageSpotFilter } from '../../../libs/services/pilgrimage/pilgrimage-detail-filter';
import { Pictogram, ThemedBottomSheet, ThemedButton, ThemedIconButton, ThemedText } from '../../themed';
import { IntelEventsList } from './IntelEventsList';
import { PilgrimageDetailControls } from './PilgrimageDetailControls';
import { SpotRow } from './SpotRow';
import { SelectedSpotCard } from './SelectedSpotCard';
import { OfflinePackBadge } from './OfflinePackRow';
import { WorkActionRail } from './ActionRail';

export interface PilgrimageDetailSheetProps {
  anime: PilgrimageWork | null;
  animeTitles: PilgrimageDisplayTitles | null;
  fallbackTitle: string;
  posterUri: string;
  onOpenAlbum: () => void;
  onShare: () => void;
  filteredGroupedSpots: readonly PilgrimageSpot[];
  viewMode: 'list' | 'map';
  themeColor: string;
  theme: ThemePalette;
  visited: VisitedMap;
  stampDetails: StampDetailMap;
  spotSearchQuery: string;
  searchOpen: boolean;
  groupedCounts: { all: number; unvisited: number; visited: number };
  spotFilter: PilgrimageSpotFilter;
  selectedSpotId: string | null;
  /** The spot picked on the map or in the list; pinned to the top of the sheet. */
  selectedSpot: PilgrimageSpot | null;
  /** Guide mode is on: its own card replaces the sheet (the spot menu still opens from it). */
  hidden: boolean;
  menuSpotId: string | null;
  emptyMessage: string;
  animatedPosition?: SharedValue<number>;
  onSearchOpen: () => void;
  onSearchChange: (text: string) => void;
  onSearchClear: () => void;
  onSpotFilterChange: (filter: 'all' | 'unvisited' | 'visited') => void;
  onSpotPress: (group: PilgrimageSpot) => void;
  onClearSelection: () => void;
  onToggleVisited: (group: PilgrimageSpot) => void;
  onOpenStampBook: () => void;
  onStartGuide: (spot: PilgrimageSpot) => void;
  onStartCamera: (spot: PilgrimageSpot) => void;
  onFrameShot: (spot: PilgrimageSpot) => void;
  onIdentifyScene: (spot: PilgrimageSpot) => void;
  onToggleSaved: (spot: PilgrimageSpot) => void;
  onOpenDetails: (spot: PilgrimageSpot) => void;
  onMenuOpen: (spotId: string) => void;
  onMenuClose: () => void;
  representativeForGroup: (group: PilgrimageSpot) => PilgrimageSpot;
  distanceForGroup: (group: PilgrimageSpot) => number | null;
  hasIntentForGroup: (group: PilgrimageSpot, intent: SpotIntentKind) => boolean;
  webUrl: string | null;
  onOpenWeb: () => void;
}

// The map is the primary surface: the sheet opens low (title, filters, first
// row) and the user pulls it up for the full list.
export const SHEET_SNAPS = ['34%', '62%', '92%'] as const;

function PilgrimageDetailSheetImpl({
  anime,
  animeTitles,
  fallbackTitle,
  posterUri,
  onOpenAlbum,
  onShare,
  filteredGroupedSpots,
  viewMode,
  themeColor,
  theme,
  visited,
  stampDetails,
  spotSearchQuery,
  searchOpen,
  groupedCounts,
  spotFilter,
  selectedSpotId,
  selectedSpot,
  hidden,
  menuSpotId,
  emptyMessage,
  animatedPosition,
  onSearchOpen,
  onSearchChange,
  onSearchClear,
  onSpotFilterChange,
  onSpotPress,
  onClearSelection,
  onToggleVisited,
  onOpenStampBook,
  onStartGuide,
  onStartCamera,
  onFrameShot,
  onIdentifyScene,
  onToggleSaved,
  onOpenDetails,
  onMenuOpen,
  onMenuClose,
  representativeForGroup,
  distanceForGroup,
  hasIntentForGroup,
  webUrl,
  onOpenWeb,
}: PilgrimageDetailSheetProps) {
  const t = useT();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  // Android's 3-button nav bar draws over the sheet's last rows otherwise.
  const { bottom: bottomInset } = useSafeAreaInsets();
  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => [...SHEET_SNAPS], []);

  useEffect(() => {
    if (viewMode === 'map') sheetRef.current?.snapToIndex(0);
  }, [viewMode]);

  const menuGroup = menuSpotId
    ? (filteredGroupedSpots.find((spot) => spot.id === menuSpotId) ??
      (selectedSpot?.id === menuSpotId ? selectedSpot : null))
    : null;
  const menuSpot = menuGroup;
  const menuSaved = menuGroup ? hasIntentForGroup(menuGroup, 'saved') : false;

  const runMenuAction = (action: (spot: PilgrimageSpot) => void) => {
    if (!menuSpot) return;
    onMenuClose();
    action(menuSpot);
  };

  const renderRow = useCallback(
    ({ item, index }: { item: PilgrimageSpot; index: number }) => (
      <SpotRow
        group={item}
        spot={representativeForGroup(item)}
        index={index}
        selected={item.id === selectedSpotId}
        themeColor={themeColor}
        distanceKm={distanceForGroup(item)}
        visited={visited[item.id] === true}
        onsite={stampDetails[item.id]?.onsiteAt !== undefined}
        theme={theme}
        onPress={onSpotPress}
        onToggleVisited={onToggleVisited}
      />
    ),
    [
      distanceForGroup,
      onSpotPress,
      onToggleVisited,
      representativeForGroup,
      selectedSpotId,
      stampDetails,
      theme,
      themeColor,
      visited,
    ]
  );

  // Work header: poster, title, how many visited (opens the stamp book), search,
  // then the labelled action row (album, walk, offline, share). Map settings
  // and the source page are in the layers menu on the map.
  const headerNode = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <View style={styles.posterWrap}>
          {posterUri ? (
            <Image source={{ uri: posterUri }} style={styles.poster} contentFit="cover" />
          ) : null}
        </View>
        <View style={styles.titleColumn}>
          <ThemedText variant="titleMedium" weight="800" numberOfLines={1} style={styles.title}>
            {animeTitles?.primary ?? fallbackTitle}
          </ThemedText>
          {anime ? <OfflinePackBadge workKey={anime.key} themeColor={themeColor} /> : null}
        </View>
        <Pressable
          onPress={onOpenStampBook}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('pilgrimage.stamps.openBookA11y', {
            progress: t('pilgrimage.stamps.progress', {
              collected: groupedCounts.visited,
              total: groupedCounts.all,
            }),
          })}
          style={({ pressed }) => [styles.stampBookRow, pressed && styles.pressed]}>
          <Pictogram name="stamp" size={20} ink={theme.text.primary} accent={themeColor} />
          <ThemedText
            variant="captionSmall"
            weight="700"
            style={[styles.count, { color: themeColor }]}>
            {`${groupedCounts.visited}/${groupedCounts.all}`}
          </ThemedText>
        </Pressable>
        <ThemedIconButton
          variant="ghost"
          icon={(color) => <Pictogram name="search" size={22} ink={color} accent={themeColor} />}
          accessibilityLabel={t('pilgrimage.detail.searchA11y')}
          onPress={onSearchOpen}
        />
      </View>

      <WorkActionRail
        anime={anime}
        themeColor={themeColor}
        theme={theme}
        onOpenAlbum={onOpenAlbum}
        onShare={onShare}
      />

      <PilgrimageDetailControls
        spotSearchQuery={spotSearchQuery}
        searchOpen={searchOpen}
        groupedCounts={groupedCounts}
        spotFilter={spotFilter}
        themeColor={themeColor}
        theme={theme}
        onSearchChange={onSearchChange}
        onSearchClear={onSearchClear}
        onSpotFilterChange={onSpotFilterChange}
      />
      {anime?.officialMaps?.length ? (
        <View style={styles.officialMaps}>
          <ThemedText variant="bodySmall" weight="700">
            {t('pilgrimage.officialMaps')}
          </ThemedText>
          {anime.officialMaps.map(({ kind, publisher, url }) => (
            <ThemedButton
              key={url}
              label={kind === 'pdf' ? `${publisher} · PDF` : publisher}
              variant="secondary"
              iconRight={<Ionicons name="open-outline" size={16} color={theme.text.secondary} />}
              onPress={() => {
                void Linking.openURL(url).catch(() =>
                  Alert.alert(t('pilgrimage.officialMapOpenError'), url)
                );
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );

  const footerNode = (
    <View style={styles.footer}>
      {webUrl ? (
        <ThemedButton
          variant="secondary"
          label={t('pilgrimage.openMapTripPlannerOnWeb')}
          onPress={onOpenWeb}
          fullWidth
        />
      ) : null}
      <IntelEventsList
        bangumiId={anime?.bgm?.[0] ?? null}
        theme={theme}
        themeColor={themeColor}
        title={t('pilgrimageUi.intel.events')}
      />
    </View>
  );

  return (
    <>
      {hidden ? null : (
      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={snapPoints}
        enableDynamicSizing={false}
        enableContentPanningGesture
        animatedPosition={animatedPosition}
        backgroundStyle={[styles.sheetBg, { backgroundColor: theme.background.primary }]}
        handleIndicatorStyle={[styles.sheetHandle, { backgroundColor: theme.glassBorder }]}>
        {selectedSpot ? (
          <SelectedSpotCard
            spot={representativeForGroup(selectedSpot)}
            distanceKm={distanceForGroup(selectedSpot)}
            themeColor={themeColor}
            theme={theme}
            onClose={onClearSelection}
            onStartGuide={onStartGuide}
            onStartCamera={onStartCamera}
            saved={hasIntentForGroup(selectedSpot, 'saved')}
            onToggleSaved={() => onToggleSaved(selectedSpot)}
            onFrameShot={() => onFrameShot(selectedSpot)}
            onIdentifyScene={() => onIdentifyScene(selectedSpot)}
            onOpenDetails={() => onOpenDetails(selectedSpot)}
          />
        ) : null}
        <BottomSheetFlatList
          data={filteredGroupedSpots as PilgrimageSpot[]}
          keyExtractor={(item: PilgrimageSpot) => item.id}
          renderItem={renderRow}
          // One header at a time: a picked spot's card replaces the work header
          // and filters until it is closed.
          ListHeaderComponent={selectedSpot ? undefined : headerNode}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <MaterialIcons name="explore-off" size={30} color={theme.text.tertiary} />
              <ThemedText variant="bodyMedium" tone="secondary" align="center">
                {emptyMessage}
              </ThemedText>
            </View>
          }
          ListFooterComponent={footerNode}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.sheetContent,
            { paddingBottom: Spacing.xxl + bottomInset },
          ]}
        />
      </BottomSheet>
      )}

      <ThemedBottomSheet visible={menuSpot !== null} onClose={onMenuClose} maxHeightPct={0.55}>
        <View style={styles.menuActions}>
          <ThemedText variant="titleMedium" weight="700">
            {t('pilgrimage.detail.moreSpotActions')}
          </ThemedText>
          <ThemedButton
            variant="secondary"
            fullWidth
            icon={
              <Ionicons
                name={menuSaved ? 'bookmark' : 'bookmark-outline'}
                size={18}
                color={theme.text.primary}
              />
            }
            label={t(menuSaved ? 'pilgrimage.detail.unsaveScene' : 'pilgrimage.detail.saveScene')}
            onPress={() => runMenuAction(onToggleSaved)}
          />
          <ThemedButton
            variant="secondary"
            fullWidth
            icon={<Ionicons name="crop-outline" size={18} color={theme.text.primary} />}
            label={t('pilgrimage.detail.frameShot')}
            onPress={() => runMenuAction(onFrameShot)}
          />
          <ThemedButton
            variant="secondary"
            fullWidth
            icon={<Ionicons name="scan-outline" size={18} color={theme.text.primary} />}
            label={t('pilgrimage.detail.identifyScene')}
            onPress={() => runMenuAction(onIdentifyScene)}
          />
          <ThemedButton
            variant="secondary"
            fullWidth
            icon={<Ionicons name="information-circle-outline" size={18} color={theme.text.primary} />}
            label={t('pilgrimage.detail.sceneDetails')}
            onPress={() => runMenuAction(onOpenDetails)}
          />
        </View>
      </ThemedBottomSheet>
    </>
  );
}

export const PilgrimageDetailSheet = memo(PilgrimageDetailSheetImpl);

function makeStyles(theme: ThemePalette) {
  return StyleSheet.create({
    sheetBg: { borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl },
    sheetHandle: { width: 44, height: 4, borderRadius: 2 },
    sheetContent: { paddingHorizontal: Spacing.screenPadding, paddingBottom: Spacing.xxl },
    header: { gap: Spacing.sm, paddingBottom: Spacing.md },
    officialMaps: { gap: Spacing.xs },
    titleRow: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' },
    posterWrap: {
      width: 40,
      height: 56,
      overflow: 'hidden',
      borderRadius: Radius.md,
      backgroundColor: theme.background.tertiary,
    },
    poster: { width: '100%', height: '100%' },
    titleColumn: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
    title: { flexShrink: 1 },
    stampBookRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
    pressed: { opacity: 0.7 },
    count: { fontVariant: ['tabular-nums'] },
    footer: { gap: Spacing.md, paddingTop: Spacing.lg },
    emptyCard: {
      marginTop: Spacing.lg,
      paddingVertical: Spacing.xl,
      paddingHorizontal: Spacing.lg,
      backgroundColor: theme.background.secondary,
      borderColor: theme.glassBorder,
      borderWidth: 1,
      borderRadius: Radius.cardLg,
      alignItems: 'center',
      gap: Spacing.xs,
    },
    menuActions: { gap: Spacing.sm },
  });
}
