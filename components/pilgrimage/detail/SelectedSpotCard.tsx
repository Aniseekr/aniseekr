import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Spacing } from '../../../constants/DesignSystem';
import type { ThemePalette } from '../../../context/ThemeContext';
import { getAppLanguageSync, useT } from '../../../libs/i18n';
import { localizeEpisodeLabel } from '../../../libs/services/pilgrimage/episode-label';
import { getPilgrimageSpotTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';
import type { PilgrimageSpot } from '../../../libs/services/pilgrimage/types';
import {
  Pictogram,
  readableTextOn,
  ThemedButton,
  ThemedIconButton,
  ThemedText,
} from '../../themed';
import { ActionRail } from './ActionRail';
import { SpotPhotoThumb } from '../SpotPhoto';
import { formatDistanceKm, getSpotConfidenceLabel, getSpotGeo } from './_helpers';

const CONFIDENCE_ICONS: Record<PilgrimageSpot['confidence'], keyof typeof Ionicons.glyphMap> = {
  confirmed: 'shield-checkmark',
  single: 'shield-half-outline',
  unverified: 'help-circle-outline',
};

export interface SelectedSpotCardProps {
  spot: PilgrimageSpot;
  distanceKm: number | null;
  themeColor: string;
  theme: ThemePalette;
  onClose: () => void;
  onStartGuide: (spot: PilgrimageSpot) => void;
  onStartCamera: (spot: PilgrimageSpot) => void;
  saved: boolean;
  onToggleSaved: () => void;
  onFrameShot: () => void;
  onIdentifyScene: () => void;
  onOpenDetails: () => void;
}

/**
 * The spot the user picked on the map or in the list, pinned to the top of the
 * sheet at every detent. It is the one place a spot's actions live, so picking
 * a pin never has to raise or scroll the sheet — the map stays visible and the
 * next step (guide on the map, camera) is one tap away.
 */
function SelectedSpotCardImpl({
  spot,
  distanceKm,
  themeColor,
  theme,
  onClose,
  onStartGuide,
  onStartCamera,
  saved,
  onToggleSaved,
  onFrameShot,
  onIdentifyScene,
  onOpenDetails,
}: SelectedSpotCardProps) {
  const t = useT();
  const titles = getPilgrimageSpotTitles(spot);
  const scene = spot.scenes[0];
  const sceneLine = [
    scene
      ? [
          scene.episode
            ? localizeEpisodeLabel(scene.episode, getAppLanguageSync(), (ep) =>
                t('pilgrimage.album.epLabel', { ep })
              )
            : null,
          scene.time,
        ]
          .filter(Boolean)
          .join(' · ')
      : null,
    distanceKm === null ? null : formatDistanceKm(distanceKm),
  ]
    .filter(Boolean)
    .join(' · ');
  const confidenceLabel = getSpotConfidenceLabel(t, spot.confidence);
  const hasGeo = getSpotGeo(spot) !== null;

  return (
    <Animated.View
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
      style={[styles.card, { borderBottomColor: theme.glassBorder }]}>
      <View style={styles.titleRow}>
        <SpotPhotoThumb target={spot} size={64} />
        <View style={styles.titleCol}>
          <ThemedText variant="titleMedium" weight="700" numberOfLines={1}>
            {titles.primary}
          </ThemedText>
          {/* One line: how sure the location is (glyph), episode, distance.
              The address is in the scene details. */}
          <View
            style={styles.detailRow}
            accessible
            accessibilityLabel={[confidenceLabel, sceneLine].filter(Boolean).join(', ')}>
            <Ionicons
              name={CONFIDENCE_ICONS[spot.confidence]}
              size={13}
              color={spot.confidence === 'confirmed' ? themeColor : theme.text.tertiary}
            />
            {sceneLine ? (
              <ThemedText
                variant="captionSmall"
                tone="secondary"
                numberOfLines={1}
                style={styles.flexText}>
                {sceneLine}
              </ThemedText>
            ) : null}
          </View>
        </View>
        <ThemedIconButton
          variant="ghost"
          accessibilityLabel={t('common.close')}
          icon={(color) => <Ionicons name="close" size={20} color={color} />}
          onPress={onClose}
        />
      </View>
      <View style={styles.actions}>
        <View style={styles.actionFlex}>
          <ThemedButton
            label={t('pilgrimage.detail.getThere')}
            variant="secondary"
            fullWidth
            disabled={!hasGeo}
            icon={<Pictogram name="walk" size={20} ink={theme.text.primary} accent={themeColor} />}
            onPress={() => onStartGuide(spot)}
          />
        </View>
        <View style={styles.actionFlex}>
          <ThemedButton
            label={t('pilgrimage.detail.cameraCompare')}
            fullWidth
            accent={themeColor}
            icon={
              <Pictogram
                name="camera"
                size={20}
                ink={readableTextOn(themeColor)}
                accent={themeColor}
                plain
              />
            }
            onPress={() => onStartCamera(spot)}
          />
        </View>
      </View>
      {/* The spot's other actions, laid out with words instead of a ⋯ menu. */}
      <ActionRail
        themeColor={themeColor}
        theme={theme}
        actions={[
          {
            key: 'save',
            icon: 'bookmark',
            label: t(saved ? 'pilgrimage.detail.rail.saved' : 'pilgrimage.detail.rail.save'),
            a11y: t(saved ? 'pilgrimage.detail.unsaveScene' : 'pilgrimage.detail.saveScene'),
            active: saved,
            onPress: onToggleSaved,
          },
          {
            key: 'frame',
            icon: 'frame',
            label: t('pilgrimage.detail.rail.frame'),
            a11y: t('pilgrimage.detail.frameShot'),
            onPress: onFrameShot,
          },
          {
            key: 'identify',
            icon: 'identify',
            label: t('pilgrimage.detail.rail.identify'),
            a11y: t('pilgrimage.detail.identifyScene'),
            onPress: onIdentifyScene,
          },
          {
            key: 'details',
            icon: 'info',
            label: t('pilgrimage.detail.rail.details'),
            a11y: t('pilgrimage.detail.sceneDetails'),
            onPress: onOpenDetails,
          },
        ]}
      />
    </Animated.View>
  );
}

export const SelectedSpotCard = memo(SelectedSpotCardImpl);

const styles = StyleSheet.create({
  card: {
    gap: Spacing.sm,
    paddingHorizontal: Spacing.screenPadding,
    paddingBottom: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  titleCol: { flex: 1, minWidth: 0, gap: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  actionFlex: { flex: 1 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  flexText: { flexShrink: 1 },
});
