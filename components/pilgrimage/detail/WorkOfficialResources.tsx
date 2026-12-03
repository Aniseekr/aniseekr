// One entry in the work header for everything official about the work —
// its pilgrimage maps (PDFs and pages), running events and Anime 88 areas.
// The header shows a single row with counts; the items live in a sheet, each
// with its full name, so the spot list starts right under the title.
import { memo, useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Radius, Size, Spacing } from '../../../constants/DesignSystem';
import type { ThemePalette } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import type { AtlasOfficialMap } from '../../../libs/services/pilgrimage/atlas/types';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { ThemedBottomSheet } from '../../themed/sheet';
import { ThemedText, withAlpha } from '../../themed';
import { OfficialMapLinks } from './OfficialMapLinks';
import { WorkOfficialPicks, useWorkOfficialPicks } from './WorkOfficialPicks';

interface Props {
  maps: readonly AtlasOfficialMap[];
  bangumiIds: readonly number[];
  workKey: string;
  workTitle: string;
  theme: ThemePalette;
  themeColor: string;
}

function WorkOfficialResourcesImpl({
  maps,
  bangumiIds,
  workKey,
  workTitle,
  theme,
  themeColor,
}: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  // A map or event opens a new screen; the sheet (a Modal) must not ride along.
  useFocusEffect(useCallback(() => () => setOpen(false), []));
  const { picks, areas } = useWorkOfficialPicks(bangumiIds);
  const eventCount = picks.length + (areas.length ? 1 : 0);
  if (!maps.length && !eventCount) return null;

  const parts = [
    maps.length ? t('pilgrimage.official.mapsCount', { count: maps.length }) : null,
    eventCount ? t('pilgrimage.official.eventsCount', { count: eventCount }) : null,
  ].filter(Boolean);
  const endingSoon = picks.some((p) => p.endingSoon);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('pilgrimage.official.title')}, ${parts.join(', ')}`}
        onPress={() => {
          hapticsBridge.tap();
          setOpen(true);
        }}
        style={({ pressed }) => [
          styles.row,
          { backgroundColor: withAlpha(themeColor, 0.1), borderColor: withAlpha(themeColor, 0.45) },
          pressed && styles.pressed,
        ]}>
        <Ionicons name="ribbon-outline" size={18} color={themeColor} />
        <ThemedText variant="bodySmall" weight="700">
          {t('pilgrimage.official.title')}
        </ThemedText>
        <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1} style={styles.counts}>
          {parts.join(' · ')}
        </ThemedText>
        {endingSoon ? <View style={[styles.dot, { backgroundColor: themeColor }]} /> : null}
        <Ionicons name="chevron-forward" size={16} color={theme.text.secondary} />
      </Pressable>

      <ThemedBottomSheet visible={open} onClose={() => setOpen(false)} maxHeightPct={0.75}>
        <View style={styles.sheet}>
          <ThemedText variant="titleMedium" weight="800">
            {t('pilgrimage.official.title')}
          </ThemedText>
          {maps.length ? (
            <View style={styles.block}>
              <ThemedText variant="captionSmall" tone="tertiary" weight="700">
                {t('pilgrimage.officialMaps')}
              </ThemedText>
              <OfficialMapLinks
                maps={maps}
                workKey={workKey}
                workTitle={workTitle}
                theme={theme}
                themeColor={themeColor}
                stacked
              />
            </View>
          ) : null}
          {eventCount ? (
            <View style={styles.block}>
              <ThemedText variant="captionSmall" tone="tertiary" weight="700">
                {t('pilgrimage.official.events')}
              </ThemedText>
              <WorkOfficialPicks
                picks={picks}
                areas={areas}
                theme={theme}
                themeColor={themeColor}
              />
            </View>
          ) : null}
        </View>
      </ThemedBottomSheet>
    </>
  );
}

export const WorkOfficialResources = memo(WorkOfficialResourcesImpl);

const styles = StyleSheet.create({
  row: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
    borderWidth: StyleSheet.hairlineWidth,
  },
  counts: { flex: 1, minWidth: 0 },
  dot: { width: 6, height: 6, borderRadius: Radius.full },
  pressed: { opacity: 0.6 },
  sheet: { gap: Spacing.md, paddingBottom: Spacing.lg },
  block: { gap: Spacing.xs },
});
