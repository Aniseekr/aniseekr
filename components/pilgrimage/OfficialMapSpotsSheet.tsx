// The work's spots: city tiles first, then the picked city's spots labelled with their town (本町,
// 上三之町…), so they can be found on an official map PDF. Spots the PDF marks
// carry its printed pin number and a tap shows them on the PDF; the rest go
// back to the work's map focused on that spot.
import { Ionicons } from '@expo/vector-icons';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import { getPilgrimageSpotTitles } from '../../libs/services/pilgrimage/pilgrimage-localization';
import { spotArea } from '../../libs/services/pilgrimage/spot-area';
import type { PilgrimageSpot } from '../../libs/services/pilgrimage/types';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ListRow, Pictogram, ThemedBottomSheet, ThemedText } from '../themed';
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

// What we know about the spot's position: an exact point, or only "around here"
// (the map draws those as an area ring, and so does this mark).
function SpotMark({ spot }: { spot: PilgrimageSpot }) {
  const { theme } = useTheme();
  return (
    <View style={[styles.mark, { backgroundColor: theme.background.tertiary }]}>
      <Pictogram
        name={spot.precision === 'area' ? 'area' : 'pin'}
        size={20}
        ink={theme.text.primary}
        accent={theme.accent}
      />
    </View>
  );
}

// Tiles sit two to a row.
function pairs<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += 2) out.push(items.slice(i, i + 2));
  return out;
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
  // Cities first, as tiles; a city's spots only once it is picked. With one
  // city there is nothing to pick, so its list shows straight away.
  const [picked, setPicked] = useState<string | null>(null);
  const open = groups.length === 1 ? groups[0] : groups.find((g) => g.city === picked);
  const close = () => {
    setPicked(null);
    onClose();
  };

  return (
    <ThemedBottomSheet visible={visible} onClose={close} maxHeightPct={0.6}>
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
      ) : open ? (
        <ScrollView showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            {groups.length > 1 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('common.back')}
                hitSlop={12}
                onPress={() => {
                  hapticsBridge.selection();
                  setPicked(null);
                }}
                style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
                <Ionicons name="chevron-back" size={20} color={theme.text.primary} />
              </Pressable>
            ) : null}
            <ThemedText variant="titleMedium" weight="700" numberOfLines={1} style={styles.city}>
              {open.city ||
                (groups.length > 1
                  ? t('pilgrimage.mapPdf.otherArea')
                  : t('pilgrimage.mapPdf.spots'))}
            </ThemedText>
            <ThemedText variant="titleMedium" weight="700" tone="tertiary">
              {String(open.rows.length)}
            </ThemedText>
          </View>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
            ]}>
            {open.rows.map((row, index) => {
              const pin = pins?.get(row.spot.id);
              return (
                <ListRow
                  key={row.spot.id}
                  divider={index > 0}
                  chevron
                  // Spots ringed on this PDF carry its printed pin number.
                  leading={pin ? <PinBadge label={pin} /> : <SpotMark spot={row.spot} />}
                  title={row.name}
                  meta={row.detail || undefined}
                  accessibilityHint={t(
                    pin ? 'pilgrimage.mapPdf.showOnPdf' : 'pilgrimage.mapPdf.showOnMap'
                  )}
                  onPress={() => onPick(row.spot)}
                />
              );
            })}
          </View>
        </ScrollView>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <ThemedText variant="titleMedium" weight="700">
              {t('pilgrimage.mapPdf.spots')}
            </ThemedText>
            <ThemedText variant="titleMedium" weight="700" tone="tertiary">
              {String(state.spots.length)}
            </ThemedText>
          </View>
          <View style={styles.tiles}>
            {pairs(groups).map((pair) => (
              <View key={pair[0].city} style={styles.tileRow}>
                {pair.map((group) => (
                  <Pressable
                    key={group.city}
                    accessibilityRole="button"
                    accessibilityLabel={`${group.city || t('pilgrimage.mapPdf.otherArea')} ${group.rows.length}`}
                    onPress={() => {
                      hapticsBridge.selection();
                      setPicked(group.city);
                    }}
                    style={({ pressed }) => [
                      styles.tile,
                      {
                        backgroundColor: theme.background.secondary,
                        borderColor: theme.glassBorder,
                      },
                      pressed && styles.pressed,
                    ]}>
                    <Pictogram
                      name="map"
                      size={22}
                      ink={theme.text.primary}
                      accent={theme.accent}
                    />
                    <View style={styles.tileText}>
                      <ThemedText variant="bodySmall" weight="700" numberOfLines={1}>
                        {group.city || t('pilgrimage.mapPdf.otherArea')}
                      </ThemedText>
                      <ThemedText variant="captionSmall" tone="secondary">
                        {String(group.rows.length)}
                      </ThemedText>
                    </View>
                  </Pressable>
                ))}
                {pair.length === 1 ? <View style={styles.tileSpacer} /> : null}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </ThemedBottomSheet>
  );
}

const styles = StyleSheet.create({
  center: { minHeight: 160, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingBottom: Spacing.sm,
  },
  back: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  tiles: { gap: Spacing.sm, paddingBottom: Spacing.md },
  tileRow: { flexDirection: 'row', gap: Spacing.sm },
  // Same padding as a tile, so a lone last tile keeps the column width.
  tileSpacer: { flex: 1, paddingHorizontal: Spacing.md },
  tile: {
    flex: 1,
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tileText: { flex: 1, minWidth: 0, gap: 2 },
  city: { flexShrink: 1 },
  mark: {
    width: 36,
    height: 36,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The picked city's spots, rows divided by hairlines (inset grouped list).
  card: {
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
