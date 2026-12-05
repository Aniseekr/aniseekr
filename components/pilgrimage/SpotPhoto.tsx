// Nearby real-place photo for a spot (Wikimedia Commons). Three honest states:
// loading skeleton, the credited photo, or an explicit "no photo" tile — never a
// stand-in image (CLAUDE.md Rule 8). The photo is labelled as near the spot,
// not as the anime scene.
import { memo, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../../context/ThemeContext';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import {
  peekSpotPhoto,
  resolveSpotPhoto,
  spotPhotoRadiusM,
  type SpotPhoto,
  type SpotPhotoState,
  type SpotPhotoTarget,
} from '../../libs/services/pilgrimage/spot-photos';
import { ThemedText } from '../themed';
import { ShimmerEffect } from '../common/ShimmerEffect';
import { SpotImage } from './SpotImage';
import { formatDistanceKm } from './detail/_helpers';

type PhotoView = SpotPhotoState | { status: 'loading' };

function targetKey(target: SpotPhotoTarget | null): string | null {
  return target ? `${target.lat},${target.lon},${target.precision ?? ''}` : null;
}

/** `priority: 'high'` for the spot the user opened, so it skips queued list thumbnails. */
export function useSpotPhoto(
  target: SpotPhotoTarget | null,
  priority: 'high' | 'normal' = 'normal'
): PhotoView {
  const key = targetKey(target);
  const [state, setState] = useState<{ key: string | null; view: PhotoView }>(() => ({
    key,
    view: target ? (peekSpotPhoto(target) ?? { status: 'loading' }) : { status: 'none' },
  }));
  const current: PhotoView =
    state.key === key
      ? state.view
      : target
        ? (peekSpotPhoto(target) ?? { status: 'loading' })
        : { status: 'none' };

  useEffect(() => {
    if (!target || current.status !== 'loading') return;
    let alive = true;
    void resolveSpotPhoto(target, { priority }).then((view) => {
      if (alive) setState({ key, view });
    });
    return () => {
      alive = false;
    };
    // `key` captures the target's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, current.status]);

  return current;
}

/** Square thumbnail for list rows and the selected-spot card. */
export const SpotPhotoThumb = memo(function SpotPhotoThumb({
  target,
  size,
}: {
  target: SpotPhotoTarget;
  size: number;
}) {
  const view = useSpotPhoto(target);
  const t = useT();
  const { theme } = useTheme();
  const box = [styles.thumb, { width: size, height: size }];
  if (view.status === 'loading')
    return <ShimmerEffect width={size} height={size} borderRadius={Radius.card} />;
  if (view.status === 'ready')
    return (
      <SpotImage
        uri={view.photo.thumbUrl}
        style={box}
        recyclingKey={view.photo.thumbUrl}
        accessibilityLabel={t('pilgrimage.photo.nearby', {
          distance: formatDistanceKm(view.photo.distanceM / 1000),
        })}
      />
    );
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={t(
        spotPhotoRadiusM(target.precision) === null
          ? 'pilgrimage.photo.areaOnly'
          : view.status === 'error'
            ? 'pilgrimage.photo.failed'
            : 'pilgrimage.photo.none'
      )}
      style={[box, styles.empty, { backgroundColor: theme.background.tertiary }]}>
      <Ionicons
        name={view.status === 'error' ? 'cloud-offline-outline' : 'image-outline'}
        size={Math.round(size * 0.32)}
        color={theme.text.tertiary}
      />
    </View>
  );
});

/** One credit line under a photo; tapping opens its Commons page (licence terms). */
export function SpotPhotoCredit({ photo, name }: { photo: SpotPhoto; name: string }) {
  const t = useT();
  const { theme } = useTheme();
  // The whole block (both lines + arrow) is one ≥44 pt link (Rule 6).
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t('pilgrimage.photo.openA11y', { name })}
      onPress={() => void Linking.openURL(photo.pageUrl).catch(() => undefined)}
      style={({ pressed }) => [styles.credit, pressed && styles.pressed]}>
      <View style={styles.creditText}>
        <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
          {t('pilgrimage.photo.nearby', { distance: formatDistanceKm(photo.distanceM / 1000) })}
        </ThemedText>
        <ThemedText variant="captionSmall" tone="tertiary" numberOfLines={1}>
          {photo.author
            ? t('pilgrimage.photo.credit', { author: photo.author, license: photo.license })
            : t('pilgrimage.photo.creditNoAuthor', { license: photo.license })}
        </ThemedText>
      </View>
      <Ionicons name="open-outline" size={14} color={theme.text.tertiary} />
    </Pressable>
  );
}

/** Message for the large photo slot when there is no photo. */
export function spotPhotoEmptyKey(
  target: SpotPhotoTarget,
  view: PhotoView
): 'pilgrimage.photo.areaOnly' | 'pilgrimage.photo.failed' | 'pilgrimage.photo.none' {
  if (spotPhotoRadiusM(target.precision) === null) return 'pilgrimage.photo.areaOnly';
  return view.status === 'error' ? 'pilgrimage.photo.failed' : 'pilgrimage.photo.none';
}

const styles = StyleSheet.create({
  thumb: { borderRadius: Radius.card, overflow: 'hidden' },
  empty: { alignItems: 'center', justifyContent: 'center' },
  credit: {
    minHeight: Size.minTouchTarget,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginTop: -Spacing.sm,
    marginBottom: Spacing.sm,
  },
  creditText: { flex: 1, minWidth: 0, gap: 2 },
  pressed: { opacity: 0.6 },
});
