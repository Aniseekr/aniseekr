import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native';
import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { AgentProposalBanner } from '../../../components/assistant/AgentProposalBanner';
import { LibraryHeader } from '../../../components/collection/library/LibraryHeader';
import { LibraryAnimeCard } from '../../../components/collection/library/LibraryAnimeCard';
import { LibraryShareMode } from '../../../components/collection/library/LibraryShareMode';
import { useLibrary } from '../../../components/collection/library/useLibrary';
import { FolderGridItem } from '../../../components/collection/FolderGrid';
import { CollectionSearchModal } from '../../../components/collection/CollectionSearchModal';
import { CreateFolderModal } from '../../../components/collection/CreateFolderModal';
import { AddTrackingSheet } from '../../../components/bangumi/AddTrackingSheet';
import { QuickActionSheet } from '../../../components/settings/QuickActionSheet';
import { ErrorStateView } from '../../../components/common/ErrorStateView';
import { Skeleton, ThemedBottomSheet, ThemedButton, ThemedText } from '../../../components/themed';
import { useTheme } from '../../../context/ThemeContext';
import { Spacing } from '../../../constants/DesignSystem';
import { useT } from '../../../libs/i18n';
import { useExperienceMode } from '../../../hooks/useExperienceMode';
import {
  collectionService,
  type FolderAnimeWithProgress,
} from '../../../libs/services/collection/collection-service';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import type { CollectionFolder } from '../../../types';

type Overlay =
  | { kind: 'menu' | 'search' | 'create' }
  | { kind: 'edit' | 'manage'; folder: CollectionFolder }
  | null;
type LibraryItem =
  { kind: 'anime'; item: FolderAnimeWithProgress } | { kind: 'folder'; item: CollectionFolder };

export default function CollectionScreen() {
  const { theme } = useTheme();
  const t = useT();
  const router = useRouter();
  const { visibleTabs } = useExperienceMode();
  const library = useLibrary();
  const { reload } = library;
  const { width } = useWindowDimensions();
  const cardWidth = (width - Spacing.lg * 2 - Spacing.sm * 2) / 3;
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [screenMode, setScreenMode] = useState<'collect' | 'share'>('collect');
  const [editing, setEditing] = useState<FolderAnimeWithProgress | null>(null);
  const customFolders = useMemo(
    () => library.folders?.filter((folder) => !folder.isSystemFolder) ?? [],
    [library.folders]
  );
  const custom = library.selected === 'custom';
  const libraryEmpty =
    library.folders?.find((folder) => folder.id === 'system_all')?.animeCount === 0;
  const data = useMemo<LibraryItem[]>(
    () =>
      custom
        ? customFolders.map((item) => ({ kind: 'folder', item }))
        : (library.items ?? []).map((item) => ({ kind: 'anime', item })),
    [custom, customFolders, library.items]
  );
  const managedFolder = overlay?.kind === 'manage' ? overlay.folder : null;
  const editingFolder = overlay?.kind === 'edit' ? overlay.folder : null;
  // iOS presents one Modal at a time and silently drops one asked for while
  // the last is still animating out: the overlay state says "open" and nothing
  // shows, so taps on the same button change nothing. Anything opened while an
  // overlay is closing waits for its onDismiss (Android has none: a timer).
  const closingRef = useRef(false);
  const pendingRef = useRef<(() => void) | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const settleOverlay = useCallback(() => {
    clearTimeout(settleTimerRef.current);
    closingRef.current = false;
    const next = pendingRef.current;
    pendingRef.current = null;
    next?.();
  }, []);
  const closeOverlay = useCallback(() => {
    setOverlay(null);
    closingRef.current = true;
    clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(settleOverlay, 350);
  }, [settleOverlay]);
  const whenClosed = useCallback((action: () => void) => {
    if (closingRef.current) pendingRef.current = action;
    else action();
  }, []);
  const openOverlay = useCallback(
    (next: NonNullable<Overlay>) => whenClosed(() => setOverlay(next)),
    [whenClosed]
  );
  const afterDismiss = (action: () => void) => {
    closeOverlay();
    whenClosed(action);
  };
  const handleEditFolder = useCallback(
    (folder: CollectionFolder) => openOverlay({ kind: 'edit', folder }),
    [openOverlay]
  );
  const handleSearch = useCallback(() => openOverlay({ kind: 'search' }), [openOverlay]);
  const handleMenu = useCallback(() => openOverlay({ kind: 'menu' }), [openOverlay]);
  const header = useMemo(
    () => (
      <LibraryHeader
        folders={library.folders}
        selected={library.selected}
        onSelect={library.select}
        onSearch={handleSearch}
        onMenu={handleMenu}
      />
    ),
    [library.folders, library.selected, library.select, handleSearch, handleMenu]
  );
  const handleDeleteFolder = useCallback(
    (folder: CollectionFolder) => {
      hapticsBridge.warning();
      Alert.alert(
        t('collectionUi.deleteFolderTitle'),
        t('collectionUi.deleteFolderBody', { name: folder.name }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('common.delete'),
            style: 'destructive',
            onPress: () => {
              void (async () => {
                try {
                  await collectionService.deleteFolder(folder.id);
                  await reload();
                  hapticsBridge.success();
                } catch (error) {
                  console.error('Failed to delete folder:', error);
                  Alert.alert(t('collectionUi.deleteFolderFailed'));
                }
              })();
            },
          },
        ]
      );
    },
    [reload, t]
  );
  const empty = library.error ? (
    <ErrorStateView onRetry={library.reload} />
  ) : !library.ready ? (
    <Skeleton.PosterGrid count={9} columns={3} posterAspectRatio={2 / 2.8} gap={Spacing.sm} />
  ) : libraryEmpty && !custom ? (
    <View style={styles.starter}>
      <ThemedText variant="titleLarge" weight="700">
        {t('tabs.collectionScreen.starter.title')}
      </ThemedText>
      {visibleTabs.includes('discover') ? (
        <ThemedButton
          size="lg"
          fullWidth
          label={t('tabs.collectionScreen.starter.swipe')}
          onPress={() => router.push('/(rate)')}
        />
      ) : null}
      <ThemedButton
        variant="secondary"
        fullWidth
        label={t('tabs.collectionScreen.starter.import')}
        onPress={() => router.push('/(setting)/account')}
      />
      {visibleTabs.includes('bangumi') ? (
        <ThemedButton
          variant="secondary"
          fullWidth
          label={t('tabs.collectionScreen.starter.schedule')}
          onPress={() => router.push('/(tabs)/bangumi')}
        />
      ) : null}
    </View>
  ) : (
    <View style={styles.empty}>
      <ThemedText variant="bodyMedium" tone="secondary" align="center">
        {t(`tabs.collectionScreen.emptyStatus.${library.selected}`)}
      </ThemedText>
      <ThemedButton
        label={custom ? t('tabs.collectionScreen.newFolder') : t('tabs.collectionScreen.explore')}
        onPress={() =>
          custom
            ? openOverlay({ kind: 'create' })
            : router.push(visibleTabs.includes('discover') ? '/(rate)' : '/search')
        }
      />
    </View>
  );

  const keyExtractor = useCallback((entry: LibraryItem) => `${entry.kind}:${entry.item.id}`, []);

  const renderItem = useCallback(
    ({ item: entry, index }: ListRenderItemInfo<LibraryItem>) => {
      const col = index % 3;
      return (
        <View
          style={[
            styles.cell,
            {
              alignItems: col === 0 ? 'flex-start' : col === 2 ? 'flex-end' : 'center',
            },
          ]}>
          <View style={{ width: cardWidth }}>
            {entry.kind === 'anime' ? (
              <LibraryAnimeCard item={entry.item} onLongPress={setEditing} />
            ) : (
              <FolderGridItem
                folder={entry.item}
                cover={entry.item.coverUrl}
                onPress={() =>
                  router.push({
                    pathname: '/collection/[id]',
                    params: { id: entry.item.id, name: entry.item.name },
                  })
                }
                onLongPress={() => handleEditFolder(entry.item)}
                onManage={() => openOverlay({ kind: 'manage', folder: entry.item })}
              />
            )}
          </View>
        </View>
      );
    },
    [cardWidth, handleEditFolder, openOverlay, router]
  );

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.background.primary }]}
      edges={['top']}>
      {/* Keep the horizontal rail outside the grid's vertical scroll responder. */}
      <View style={styles.header}>
        {header}
        <AgentProposalBanner kind="library" onApplied={() => void reload()} />
      </View>
      <FlashList<LibraryItem>
        data={library.ready ? data : []}
        numColumns={3}
        keyExtractor={keyExtractor}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={library.refreshing}
            onRefresh={library.refresh}
            tintColor={theme.accent}
          />
        }
        ListEmptyComponent={empty}
        ListFooterComponent={
          data.length > 0 && library.error ? <ErrorStateView onRetry={library.reload} /> : undefined
        }
        renderItem={renderItem}
      />
      <ThemedBottomSheet
        visible={overlay?.kind === 'menu'}
        onClose={closeOverlay}
        onDismiss={settleOverlay}>
        <View style={styles.menu}>
          <ThemedButton
            variant="secondary"
            label={t('tabs.collectionScreen.newFolder')}
            onPress={() => afterDismiss(() => setOverlay({ kind: 'create' }))}
          />
          <ThemedButton
            variant="secondary"
            label={t('collectionUi.shareCollection')}
            onPress={() => afterDismiss(() => setScreenMode('share'))}
          />
        </View>
      </ThemedBottomSheet>
      {editing ? (
        <AddTrackingSheet
          visible
          anime={{
            id: editing.id,
            title: editing.title ?? '',
            image: editing.imageUrl ?? '',
            episodes: editing.totalEpisodes || undefined,
          }}
          onClose={() => setEditing(null)}
          onSaved={() => {
            void library.reload();
          }}
        />
      ) : null}
      <CreateFolderModal
        visible={overlay?.kind === 'create' || overlay?.kind === 'edit'}
        onClose={closeOverlay}
        onDismiss={settleOverlay}
        onCreated={() => {
          void library.reload();
        }}
        onUpdate={(id, updates) => collectionService.updateFolder(id, updates)}
        editing={
          editingFolder
            ? {
                id: editingFolder.id,
                name: editingFolder.name,
                icon: editingFolder.icon,
                isR18: editingFolder.isR18,
              }
            : undefined
        }
      />
      <QuickActionSheet
        visible={managedFolder !== null}
        onClose={closeOverlay}
        onDismiss={settleOverlay}
        title={managedFolder?.name ?? t('collectionUi.manageFolder')}
        actions={
          managedFolder
            ? [
                {
                  key: 'rename',
                  label: t('common.rename'),
                  icon: 'pencil-outline',
                  onPress: () => afterDismiss(() => handleEditFolder(managedFolder)),
                },
                {
                  key: 'delete',
                  label: t('common.delete'),
                  icon: 'trash-outline',
                  destructive: true,
                  onPress: () => afterDismiss(() => handleDeleteFolder(managedFolder)),
                },
              ]
            : []
        }
      />
      <CollectionSearchModal
        visible={overlay?.kind === 'search'}
        onClose={closeOverlay}
        folders={library.folders ?? []}
      />
      <LibraryShareMode active={screenMode === 'share'} onClose={() => setScreenMode('collect')} />
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { paddingHorizontal: Spacing.lg, gap: Spacing.sm },
  content: { paddingHorizontal: Spacing.lg, paddingBottom: 160 },
  cell: { flex: 1, paddingBottom: Spacing.md },
  empty: { alignItems: 'center', paddingVertical: Spacing.xl, gap: Spacing.md },
  starter: { paddingVertical: Spacing.lg, gap: Spacing.sm },
  menu: { gap: Spacing.sm },
});
