// Saved official map PDFs in Settings → Cache, next to the offline packs:
// user downloads, so "Clear all caches" leaves them alone.
import { Alert, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import {
  deleteOfficialMap,
  useSavedOfficialMaps,
  type SavedOfficialMap,
} from '../../libs/services/pilgrimage/official-map-files';
import { formatPackBytes } from '../../libs/services/pilgrimage/offline-pack/pack-format';
import { SettingsSection } from '../setting/SettingsScreenLayout';
import { ThemedIconButton, ThemedText } from '../themed';

export function SavedOfficialMapsSection() {
  const { theme } = useTheme();
  const t = useT();
  const maps = useSavedOfficialMaps();
  if (maps.length === 0) return null;

  const total = maps.reduce((sum, map) => sum + map.bytes, 0);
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
    <SettingsSection title={`${t('pilgrimage.savedMaps.title')} · ${formatPackBytes(total)}`}>
      {maps.map((map, index) => (
        <View
          key={map.url}
          style={[
            styles.row,
            index > 0 && {
              borderTopColor: theme.glassBorder,
              borderTopWidth: StyleSheet.hairlineWidth,
            },
          ]}>
          <View style={styles.text}>
            <ThemedText variant="bodySmall" weight="700" numberOfLines={1}>
              {map.title}
            </ThemedText>
            <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
              {`${map.mapTitle ?? map.publisher} · ${formatPackBytes(map.bytes)}`}
            </ThemedText>
          </View>
          <ThemedIconButton
            variant="ghost"
            haptic="none"
            accessibilityLabel={t('common.delete')}
            icon={(color) => <Ionicons name="trash-outline" size={20} color={color} />}
            onPress={() => confirmDelete(map)}
          />
        </View>
      ))}
    </SettingsSection>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.xs,
    paddingVertical: Spacing.xs,
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
});
