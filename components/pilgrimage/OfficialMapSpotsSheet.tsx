// The work's spots, grouped by city and labelled with their town (本町,
// 上三之町…), so they can be found on an official map PDF. Spots the PDF marks
// carry its printed pin number and a tap shows them on the PDF; the rest go
// back to the work's map focused on that spot.
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import { getPilgrimageSpotTitles } from '../../libs/services/pilgrimage/pilgrimage-localization';
import { spotArea } from '../../libs/services/pilgrimage/spot-area';
import type { PilgrimageSpot } from '../../libs/services/pilgrimage/types';
import { ThemedBottomSheet, ThemedText } from '../themed';
import { getEpisodeNumber, getSpotEpisode } from './detail/_helpers';
import { PinBadge } from './OfficialMapCanvas';

export type SpotsState =
  { kind: 'loading' } | { kind: 'ready'; spots: PilgrimageSpot[] } | { kind: 'error' };

interface Row {
  spot: PilgrimageSpot;
  name: string;
  area: string;
  episode: number;
  detail: string;
}

// Same town next to each other (so a stretch of the PDF reads as one block),
// then by episode; spots with no town last.
function byTown(a: Row, b: Row): number {
  if (!a.area !== !b.area) return a.area ? -1 : 1;
  return a.area.localeCompare(b.area, 'ja') || a.episode - b.episode;
}

/** Name and "town · episode" line, shared with the map canvas callout. */
export function describeSpot(spot: PilgrimageSpot): { name: string; area: string; detail: string } {
  const { area } = spotArea(spot.address);
  return {
    name: getPilgrimageSpotTitles(spot).primary,
    area,
    detail: [area, getSpotEpisode(spot)].filter(Boolean).join(' · '),
  };
}

function groupByCity(spots: PilgrimageSpot[]): { city: string; rows: Row[] }[] {
  const groups = new Map<string, Row[]>();
  for (const spot of spots) {
    const { city } = spotArea(spot.address);
    const rows = groups.get(city) ?? [];
    rows.push({
      spot,
      ...describeSpot(spot),
      episode: getEpisodeNumber(spot) ?? Number.MAX_SAFE_INTEGER,
    });
    groups.set(city, rows);
  }
  return [...groups.entries()]
    .map(([city, rows]) => ({ city, rows: rows.sort(byTown) }))
    .sort((a, b) => b.rows.length - a.rows.length);
}

export function OfficialMapSpotsSheet({
  visible,
  state,
  pins,
  onClose,
  onPick,
}: {
  visible: boolean;
  state: SpotsState;
  /** Spot id → the PDF's printed pin label, for spots shown on the PDF. */
  pins?: Map<string, string>;
  onClose: () => void;
  onPick: (spot: PilgrimageSpot) => void;
}) {
  const t = useT();
  const { theme } = useTheme();
  const groups = useMemo(() => (state.kind === 'ready' ? groupByCity(state.spots) : []), [state]);

  return (
    <ThemedBottomSheet visible={visible} onClose={onClose} maxHeightPct={0.6}>
      {state.kind === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.text.secondary} />
        </View>
      ) : state.kind === 'error' ? (
        <View style={styles.center}>
          <ThemedText variant="bodySmall" tone="secondary">
            {t('pilgrimage.mapPdf.spotsUnavailable')}
          </ThemedText>
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false}>
          {groups.map((group) => (
            <View key={group.city} style={styles.group}>
              <ThemedText variant="captionSmall" tone="tertiary" weight="700">
                {`${group.city || '—'} · ${group.rows.length}`}
              </ThemedText>
              {group.rows.map((row) => {
                const pin = pins?.get(row.spot.id);
                return (
                  <Pressable
                    key={row.spot.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${row.name}, ${row.detail}`}
                    accessibilityHint={t(
                      pin ? 'pilgrimage.mapPdf.showOnPdf' : 'pilgrimage.mapPdf.showOnMap'
                    )}
                    onPress={() => onPick(row.spot)}
                    style={({ pressed }) => [
                      styles.row,
                      { borderTopColor: theme.glassBorder },
                      pressed && styles.pressed,
                    ]}>
                    {pin ? <PinBadge label={pin} /> : null}
                    <View style={styles.rowText}>
                      <ThemedText variant="bodySmall" weight="700" numberOfLines={1}>
                        {row.name}
                      </ThemedText>
                      {row.detail ? (
                        <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
                          {row.detail}
                        </ThemedText>
                      ) : null}
                    </View>
                    {pin ? null : (
                      <Ionicons name="locate-outline" size={18} color={theme.text.tertiary} />
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
      )}
    </ThemedBottomSheet>
  );
}

const styles = StyleSheet.create({
  center: { minHeight: 160, alignItems: 'center', justifyContent: 'center' },
  group: { gap: Spacing.xs, paddingBottom: Spacing.md },
  row: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  pressed: { opacity: 0.6 },
});
