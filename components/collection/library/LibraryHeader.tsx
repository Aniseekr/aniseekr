import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ThemedIconButton, ThemedText } from '../../themed';
import { Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import type { CollectionFolder } from '../../../types';
import { LIBRARY_OPTIONAL_STATUSES, LIBRARY_STATUSES, type LibrarySelection } from './useLibrary';

type IoniconName = keyof typeof Ionicons.glyphMap;

/** Icons, not words: the rail stays one row in every language. */
const STATUS_ICON: Record<LibrarySelection, IoniconName> = {
  watching: 'play',
  wishlist: 'bookmark',
  completed: 'checkmark-done',
  on_hold: 'pause',
  favorites: 'heart',
  dropped: 'close',
  custom: 'folder',
};

export function LibraryHeader({
  folders,
  selected,
  onSelect,
  onSearch,
  onMenu,
}: {
  folders: CollectionFolder[] | null;
  selected: LibrarySelection;
  onSelect: (selection: LibrarySelection) => void;
  onSearch: () => void;
  onMenu: () => void;
}) {
  const t = useT();
  const { theme } = useTheme();
  const total = folders?.find((folder) => folder.id === 'system_all')?.animeCount;
  const counts = Object.fromEntries(
    folders
      ?.filter((folder) => folder.isSystemFolder)
      .map((folder) => [folder.folderType, folder.animeCount]) ?? []
  );
  const statuses = [
    ...LIBRARY_STATUSES.filter(
      (status) =>
        !LIBRARY_OPTIONAL_STATUSES.includes(status) || counts[status] > 0 || status === selected
    ),
    'custom',
  ] as LibrarySelection[];
  const countOf = (status: LibrarySelection) =>
    status === 'custom'
      ? folders?.filter((folder) => !folder.isSystemFolder).length
      : counts[status];
  const selectedCount = countOf(selected);
  return (
    <View style={styles.header}>
      <View style={styles.row}>
        <View style={styles.title}>
          <ThemedText variant="headlineLarge" weight="700">
            {t('tabs.collection')}
          </ThemedText>
          {total !== undefined ? (
            <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
              {t(`tabs.collectionScreen.status.${selected}`)}
              {selected === 'custom' || selectedCount === undefined
                ? ` · ${t('tabs.collectionScreen.titleCount', { count: total })}`
                : ` · ${selectedCount} / ${t('tabs.collectionScreen.titleCount', { count: total })}`}
            </ThemedText>
          ) : null}
        </View>
        <ThemedIconButton
          accessibilityLabel={t('collectionUi.searchCollection')}
          onPress={onSearch}
          icon={(color) => <Ionicons name="search" size={20} color={color} />}
        />
        <ThemedIconButton
          accessibilityLabel={t('tabs.collectionScreen.menu')}
          onPress={onMenu}
          icon={(color) => <Ionicons name="ellipsis-horizontal" size={20} color={color} />}
        />
      </View>
      <View style={styles.rail}>
        {statuses.map((status) => {
          const count = countOf(status);
          const active = selected === status;
          const label = t(`tabs.collectionScreen.status.${status}`);
          return (
            <View key={status} style={styles.cell}>
              <ThemedIconButton
                accessibilityLabel={count === undefined ? label : `${label} ${count}`}
                variant={active ? 'solid' : 'glass'}
                haptic="selection"
                onPress={() => onSelect(status)}
                icon={(color) => <Ionicons name={STATUS_ICON[status]} size={20} color={color} />}
              />
              <ThemedText
                variant="caption"
                weight={active ? '700' : '500'}
                style={{ color: active ? theme.accent : theme.text.secondary }}>
                {count ?? ''}
              </ThemedText>
            </View>
          );
        })}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  header: { paddingTop: Spacing.sm, paddingBottom: Spacing.lg, gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { flex: 1, gap: Spacing.xxs },
  rail: { flexDirection: 'row', justifyContent: 'space-between' },
  cell: { alignItems: 'center', gap: Spacing.xxs, minWidth: 44 },
});
