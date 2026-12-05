import React, { memo, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Spacing } from '../../../constants/DesignSystem';
import type { ThemePalette } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import { spotRowLayout } from '../../../libs/animations/presets';
import { getPilgrimageSpotTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';
import type { PilgrimageSpot } from '../../../libs/services/pilgrimage/types';
import { Pictogram, ThemedIconButton, ThemedText } from '../../themed';
import { formatDistanceKm, getSpotGeo, getSpotEpisode } from './_helpers';
import { SpotPhotoThumb } from '../SpotPhoto';

export interface SpotRowProps {
  group: PilgrimageSpot;
  spot: PilgrimageSpot;
  index: number;
  selected: boolean;
  themeColor: string;
  distanceKm: number | null;
  visited: boolean;
  /** Visited and proven on site (現地章); false = manual note or not visited. */
  onsite: boolean;
  theme: ThemePalette;
  onPress: (group: PilgrimageSpot) => void;
  onToggleVisited: (group: PilgrimageSpot) => void;
}

function SpotRowImpl({
  group,
  spot,
  index: _index,
  selected,
  themeColor,
  distanceKm,
  visited,
  onsite,
  theme,
  onPress,
  onToggleVisited,
}: SpotRowProps) {
  const t = useT();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const titles = getPilgrimageSpotTitles(spot);
  // Episode and distance only — the address, source confidence and actions live
  // on the selected-spot card, so a long list stays scannable.
  const subtitle = [getSpotEpisode(spot), distanceKm === null ? null : formatDistanceKm(distanceKm)]
    .filter(Boolean)
    .join(' · ');
  const located = getSpotGeo(spot) !== null;

  return (
    <Animated.View
      layout={spotRowLayout()}
      style={[styles.container, selected && { borderLeftColor: themeColor }]}>
      <View style={styles.row}>
        <Pressable
          onPress={() => onPress(group)}
          accessibilityRole="button"
          accessibilityState={{ selected }}
          accessibilityLabel={[
            t('pilgrimage.detail.openSpotA11y', { title: titles.primary }),
            located ? null : t('pilgrimage.detail.unverified'),
          ]
            .filter(Boolean)
            .join(', ')}
          style={styles.rowBody}>
          <SpotPhotoThumb target={spot} size={56} />
          <View style={styles.rowText}>
            <ThemedText
              variant="bodyMedium"
              weight="700"
              numberOfLines={1}
              style={selected ? { color: themeColor } : undefined}>
              {titles.primary}
            </ThemedText>
            {subtitle || !located ? (
              <View style={styles.subtitle}>
                {/* No coordinates yet: a question mark instead of a sentence. */}
                {located ? null : (
                  <Ionicons name="help-circle-outline" size={13} color={theme.text.tertiary} />
                )}
                {subtitle ? (
                  <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
                    {subtitle}
                  </ThemedText>
                ) : null}
              </View>
            ) : null}
          </View>
        </Pressable>
        <ThemedIconButton
          variant="ghost"
          haptic="none"
          icon={() =>
            // Checked in on site gets the brand pin; a manual tick stays the
            // universal check / empty ring.
            onsite ? (
              <Pictogram name="checkin" size={26} ink={theme.text.primary} accent={themeColor} />
            ) : (
              <Ionicons
                name={visited ? 'checkmark-circle' : 'ellipse-outline'}
                size={25}
                color={visited ? themeColor : theme.text.tertiary}
              />
            )
          }
          accessibilityLabel={t(
            visited ? 'pilgrimage.detail.markNotVisitedA11y' : 'pilgrimage.detail.markVisitedA11y'
          )}
          onPress={() => onToggleVisited(group)}
        />
      </View>
    </Animated.View>
  );
}

export const SpotRow = memo(SpotRowImpl);

function makeStyles(theme: ThemePalette) {
  return StyleSheet.create({
    container: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.glassBorder,
      borderLeftWidth: 3,
      borderLeftColor: 'transparent',
      paddingLeft: Spacing.sm,
    },
    row: { flexDirection: 'row', alignItems: 'center' },
    rowBody: {
      flex: 1,
      minWidth: 0,
      minHeight: 72,
      flexDirection: 'row',
      alignItems: 'center',
      gap: Spacing.sm,
    },
    rowText: { flex: 1, minWidth: 0, justifyContent: 'center', gap: 2 },
    subtitle: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  });
}
