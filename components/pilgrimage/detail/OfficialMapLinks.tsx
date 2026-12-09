import { memo, useMemo } from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Radius, Size, Spacing } from '../../../constants/DesignSystem';
import type { ThemePalette } from '../../../context/ThemeContext';
import { useT, useUiLanguage } from '../../../libs/i18n';
import type { AtlasOfficialMap } from '../../../libs/services/pilgrimage/atlas/types';
import {
  localizeOfficialMaps,
  officialMapLabels,
  useOfficialMapSaved,
} from '../../../libs/services/pilgrimage/official-map-files';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { ThemedText, withAlpha } from '../../themed';

interface ChipProps {
  map: AtlasOfficialMap;
  label: string;
  /** What the chip says: the map's name for a PDF, the publisher for a page. */
  name: string;
  /** Web page next to PDFs: globe icon only, the PDFs are the main way in. */
  compact: boolean;
  full?: boolean;
  workKey: string;
  workTitle: string;
  theme: ThemePalette;
  themeColor: string;
}

/** PDFs open in the in-app viewer (✓ once saved); web pages open in the browser (↗). */
function OfficialMapChip({
  map,
  label,
  name,
  compact,
  full = false,
  workKey,
  workTitle,
  theme,
  themeColor,
}: ChipProps) {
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
        params: {
          url,
          publisher,
          mapTitle: map.title ?? '',
          workKey,
          title: workTitle,
          // The work's map is right under the viewer: "map" goes back to it.
          fromWork: '1',
        },
      });
      return;
    }
    void Linking.openURL(url).catch(() => Alert.alert(t('pilgrimage.officialMapOpenError'), url));
  };

  return (
    <Pressable
      accessibilityRole={isPdf ? 'button' : 'link'}
      accessibilityLabel={`${label}: ${isPdf ? `${name}, PDF` : publisher}`}
      onPress={open}
      style={({ pressed }) => [
        compact ? styles.iconChip : styles.chip,
        full && styles.fullChip,
        { backgroundColor: withAlpha(themeColor, 0.1), borderColor: withAlpha(themeColor, 0.45) },
        pressed && styles.pressed,
      ]}>
      {compact ? (
        <Ionicons name="globe-outline" size={18} color={themeColor} />
      ) : (
        <>
          <Ionicons
            name={isPdf ? 'document-text-outline' : 'map-outline'}
            size={16}
            color={themeColor}
          />
          <ThemedText variant="bodySmall" weight="700" numberOfLines={1} style={styles.label}>
            {name}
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
        </>
      )}
    </Pressable>
  );
}

/**
 * Official pilgrimage maps as one-tap chips under a short section label,
 * two per line. PDFs come first, named by the map itself; when a work has a
 * PDF its web pages shrink to globe icons after it. The work colour marks
 * them as the place to start.
 */
function OfficialMapLinksImpl({
  maps,
  workKey,
  workTitle,
  theme,
  themeColor,
  stacked = false,
}: {
  maps: readonly AtlasOfficialMap[];
  workKey: string;
  workTitle: string;
  theme: ThemePalette;
  themeColor: string;
  /** One full-width row per map, every map named (used inside a sheet). */
  stacked?: boolean;
}) {
  const t = useT();
  const language = useUiLanguage();
  const label = t('pilgrimage.officialMaps');
  const localized = useMemo(() => localizeOfficialMaps(maps, language), [maps, language]);
  const pdfs = localized.filter((map) => map.kind === 'pdf');
  const pages = localized.filter((map) => map.kind === 'page');
  const names = officialMapLabels(pdfs);

  return (
    <View style={styles.section}>
      {stacked ? null : (
        <ThemedText variant="captionSmall" tone="tertiary" weight="700">
          {label}
        </ThemedText>
      )}
      <View style={stacked ? styles.stack : styles.chips}>
        {[...pdfs, ...pages].map((map) => (
          <OfficialMapChip
            key={map.url}
            map={map}
            label={label}
            name={names.get(map.url) ?? map.publisher}
            compact={!stacked && map.kind === 'page' && pdfs.length > 0}
            full={stacked}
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
  stack: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  fullChip: { flexBasis: '100%' },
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
  iconChip: {
    width: Size.minTouchTarget,
    height: Size.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.chip,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: { flex: 1, minWidth: 0 },
  // ↗ — "opens outside the app", lighter than the boxed open-outline glyph.
  arrow: { transform: [{ rotate: '45deg' }] },
  pressed: { opacity: 0.6 },
});
