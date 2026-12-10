// Official map PDFs saved on this phone, grouped by work: open one, or delete it.
import { useMemo } from 'react';
import { Alert, SectionList, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';

import { ListRow, ScreenHeader, ThemedIconButton, ThemedText } from '../../../components/themed';
import { Radius, Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import {
  deleteOfficialMap,
  useSavedOfficialMaps,
  type SavedOfficialMap,
} from '../../../libs/services/pilgrimage/official-map-files';
import { formatPackBytes } from '../../../libs/services/pilgrimage/offline-pack/pack-format';

export default function SavedOfficialMapsScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const t = useT();
  const maps = useSavedOfficialMaps();
  // One section per work, in the order its newest map was saved.
  const sections = useMemo(() => {
    const byWork = new Map<string, { title: string; data: SavedOfficialMap[] }>();
    for (const map of maps) {
      const section = byWork.get(map.workKey) ?? { title: map.title, data: [] };
      section.data.push(map);
      byWork.set(map.workKey, section);
    }
    return [...byWork.values()];
  }, [maps]);

  const open = (map: SavedOfficialMap) => {
    router.push({
      pathname: '/pilgrimage/map-pdf',
      params: {
        url: map.url,
        publisher: map.publisher,
        mapTitle: map.mapTitle ?? '',
        workKey: map.workKey,
        title: map.title,
      },
    });
  };
  const confirmDelete = (map: SavedOfficialMap) =>
    Alert.alert(
      t('pilgrimage.savedMaps.deleteTitle'),
      `${map.title} · ${map.mapTitle ?? map.publisher}`,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: () => deleteOfficialMap(map.url),
        },
      ]
    );

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.root, { backgroundColor: theme.background.primary }]}>
      <ScreenHeader title={t('pilgrimage.savedMaps.title')} />
      <SectionList
        sections={sections}
        keyExtractor={(map) => map.url}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={maps.length ? styles.list : styles.emptyList}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="document-text-outline" size={32} color={theme.text.tertiary} />
            <ThemedText variant="bodySmall" tone="secondary" align="center">
              {t('pilgrimage.savedMaps.empty')}
            </ThemedText>
          </View>
        }
        renderSectionHeader={({ section }) => (
          <ThemedText
            variant="bodySmall"
            weight="700"
            numberOfLines={1}
            style={styles.sectionHeader}>
            {section.title}
          </ThemedText>
        )}
        renderItem={({ item, index, section }) => (
          // Each work's maps sit in one card, like the spot list's towns.
          <View
            style={[
              styles.cardRow,
              {
                backgroundColor: theme.background.secondary,
                borderColor: theme.glassBorder,
              },
              index === 0 && styles.cardTop,
              index === section.data.length - 1 && styles.cardBottom,
            ]}>
            <ListRow
              divider={index > 0}
              leading={<Ionicons name="document-text-outline" size={22} color={theme.accent} />}
              title={item.mapTitle ?? item.publisher}
              meta={
                item.mapTitle
                  ? `${item.publisher} · ${formatPackBytes(item.bytes)}`
                  : formatPackBytes(item.bytes)
              }
              onPress={() => open(item)}
              trailing={
                <ThemedIconButton
                  variant="ghost"
                  haptic="none"
                  accessibilityLabel={t('common.delete')}
                  icon={(color) => <Ionicons name="trash-outline" size={20} color={color} />}
                  onPress={() => confirmDelete(item)}
                />
              }
            />
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { paddingHorizontal: Spacing.screenPadding, paddingBottom: Spacing.xl },
  emptyList: { flexGrow: 1 },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    padding: Spacing.xl,
  },
  sectionHeader: {
    paddingTop: Spacing.md,
    paddingBottom: Spacing.xs,
    paddingHorizontal: Spacing.xxs,
  },
  cardRow: {
    paddingLeft: Spacing.sm,
    paddingRight: Spacing.xxs,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  cardTop: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: Radius.lg,
    borderTopRightRadius: Radius.lg,
  },
  cardBottom: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomLeftRadius: Radius.lg,
    borderBottomRightRadius: Radius.lg,
  },
});
