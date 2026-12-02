// Official map PDFs saved on this phone, grouped by work: open one, or delete it.
import { useMemo } from 'react';
import { Alert, Pressable, SectionList, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';

import { ScreenHeader, ThemedIconButton, ThemedText } from '../../../components/themed';
import { Size, Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import {
  deleteOfficialMap,
  useSavedOfficialMaps,
  type SavedOfficialMap,
} from '../../../libs/services/pilgrimage/official-map-files';
import { formatPackBytes } from '../../../libs/services/pilgrimage/offline-pack/pack-format';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';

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
    hapticsBridge.tap();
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
            variant="captionSmall"
            tone="tertiary"
            weight="700"
            numberOfLines={1}
            style={styles.sectionHeader}>
            {section.title}
          </ThemedText>
        )}
        renderItem={({ item, index }) => (
          <View
            style={[
              styles.row,
              index > 0 && {
                borderTopColor: theme.glassBorder,
                borderTopWidth: StyleSheet.hairlineWidth,
              },
            ]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${item.mapTitle ?? item.publisher}`}
              onPress={() => open(item)}
              style={({ pressed }) => [styles.open, pressed && styles.pressed]}>
              <Ionicons name="document-text-outline" size={22} color={theme.accent} />
              <View style={styles.text}>
                <ThemedText variant="bodySmall" weight="700" numberOfLines={1}>
                  {item.mapTitle ?? item.publisher}
                </ThemedText>
                <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
                  {item.mapTitle
                    ? `${item.publisher} · ${formatPackBytes(item.bytes)}`
                    : formatPackBytes(item.bytes)}
                </ThemedText>
              </View>
            </Pressable>
            <ThemedIconButton
              variant="ghost"
              haptic="none"
              accessibilityLabel={t('common.delete')}
              icon={(color) => <Ionicons name="trash-outline" size={20} color={color} />}
              onPress={() => confirmDelete(item)}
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
  sectionHeader: { paddingTop: Spacing.md, paddingBottom: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  open: {
    flex: 1,
    minHeight: Size.minTouchTarget + Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  pressed: { opacity: 0.6 },
});
