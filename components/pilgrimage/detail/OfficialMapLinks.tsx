import { memo } from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Radius, Size, Spacing } from '../../../constants/DesignSystem';
import type { ThemePalette } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import type { AtlasOfficialMap } from '../../../libs/services/pilgrimage/atlas/types';
import { useOfficialMapSaved } from '../../../libs/services/pilgrimage/official-map-files';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { ThemedText, withAlpha } from '../../themed';

interface ChipProps {
  map: AtlasOfficialMap;
  label: string;
  workKey: string;
  workTitle: string;
  theme: ThemePalette;
  themeColor: string;
}

/** PDFs open in the in-app viewer (✓ once saved); web pages open in the browser (↗). */
function OfficialMapChip({ map, label, workKey, workTitle, theme, themeColor }: ChipProps) {
  const t = useT();
  const router = useRouter();
  const { kind, publisher, url } = map;
  const isPdf = kind === 'pdf';
  const saved = useOfficialMapSaved(url);

  const open = () => {
    hapticsBridge.tap();
    if (isPdf) {
      router.push({
        pathname: '/pilgrimage/map-pdf',
        params: { url, publisher, workKey, title: workTitle },
      });
      return;
    }
    void Linking.openURL(url).catch(() => Alert.alert(t('pilgrimage.officialMapOpenError'), url));
  };

  return (
    <Pressable
      accessibilityRole={isPdf ? 'button' : 'link'}
      accessibilityLabel={`${label}: ${publisher}${isPdf ? ', PDF' : ''}`}
      onPress={open}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: withAlpha(themeColor, 0.1), borderColor: withAlpha(themeColor, 0.45) },
        pressed && styles.pressed,
      ]}>
      <Ionicons name={isPdf ? 'document-text-outline' : 'map-outline'} size={16} color={themeColor} />
      <ThemedText variant="bodySmall" weight="700" numberOfLines={1} style={styles.label}>
        {isPdf ? `${publisher} PDF` : publisher}
      </ThemedText>
      {isPdf ? (
        <Ionicons
          name={saved ? 'checkmark-circle' : 'chevron-forward'}
          size={14}
          color={themeColor}
        />
      ) : (
        <Ionicons name="arrow-up-outline" size={14} color={themeColor} style={styles.arrow} />
      )}
    </Pressable>
  );
}

/**
 * Official pilgrimage maps as one-tap chips under a short section label,
 * two per line. The work colour marks them as the place to start.
 */
function OfficialMapLinksImpl({
  maps,
  workKey,
  workTitle,
  theme,
  themeColor,
}: {
  maps: readonly AtlasOfficialMap[];
  workKey: string;
  workTitle: string;
  theme: ThemePalette;
  themeColor: string;
}) {
  const t = useT();
  const label = t('pilgrimage.officialMaps');

  return (
    <View style={styles.section}>
      <ThemedText variant="captionSmall" tone="tertiary" weight="700">
        {label}
      </ThemedText>
      <View style={styles.chips}>
        {maps.map((map) => (
          <OfficialMapChip
            key={map.url}
            map={map}
            label={label}
            workKey={workKey}
            workTitle={workTitle}
            theme={theme}
            themeColor={themeColor}
          />
        ))}
      </View>
    </View>
  );
}

export const OfficialMapLinks = memo(OfficialMapLinksImpl);

const styles = StyleSheet.create({
  section: { gap: Spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  // Two per line at equal width (2 maps → one row; 3 → 2 + full-width 1).
  chip: {
    flexGrow: 1,
    flexBasis: '40%',
    minWidth: 0,
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: { flex: 1, minWidth: 0 },
  // ↗ — "opens outside the app", lighter than the boxed open-outline glyph.
  arrow: { transform: [{ rotate: '45deg' }] },
  pressed: { opacity: 0.6 },
});
