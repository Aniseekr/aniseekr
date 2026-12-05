// Offline trip pack for one work. The action lives in the map's tools menu
// (useOfflinePackItem); the sheet title only carries a small status glyph
// (OfflinePackBadge) once a pack exists or is downloading, so the sheet has
// nothing to read until it matters. Viewing stays free; downloading is Pro.
// Every state is real: estimate from the actual tile plan, live progress, the
// stored copy's date, an update offer only when Atlas says so. Deleting lives
// in Settings → Cache.
import { memo, useMemo } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSubscription } from '../../../context/SubscriptionContext';
import { useT } from '../../../libs/i18n';
import type { PilgrimageWork } from '../../../libs/services/pilgrimage/types';
import {
  estimatePackBytes,
  planPackTiles,
} from '../../../libs/services/pilgrimage/offline-pack/pack-plan';
import { offlinePackStore } from '../../../libs/services/pilgrimage/offline-pack/offline-pack-store';
import { useOfflinePackStatus } from '../../../libs/services/pilgrimage/offline-pack/use-offline-pack';
import {
  formatPackBytes,
  formatPackDate,
} from '../../../libs/services/pilgrimage/offline-pack/pack-format';
import { Pictogram, ThemedText } from '../../themed';

export interface OfflinePackItem {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  /** One or two words for the action row (Offline / 42% / Saved / Retry). */
  short: string;
  /** Size, progress, date — one short line. */
  detail: string | null;
  /** Shows the Pro tag (not downloaded yet, not Pro). */
  pro: boolean;
  /** A copy is on the device. */
  saved: boolean;
  /** Null while downloading or when there is nothing to do. */
  onPress: (() => void) | null;
}

/** The tools-menu row for this work's offline pack; null when there is no work. */
export function useOfflinePackItem(
  anime: PilgrimageWork | null,
  onNeedPro: () => void
): OfflinePackItem | null {
  const t = useT();
  const { isPro } = useSubscription();
  const status = useOfflinePackStatus(anime?.key ?? null);
  const estimateBytes = useMemo(() => {
    if (!anime) return 0;
    const plan = planPackTiles(anime.spots);
    return estimatePackBytes(plan.tiles.length, JSON.stringify(anime.spots).length);
  }, [anime]);
  if (!anime) return null;

  const retry = () => void offlinePackStore.download(anime.key).catch(() => undefined);
  const start = () => {
    if (!isPro) {
      onNeedPro();
      return;
    }
    Alert.alert(
      t('pilgrimage.offlinePack.confirmTitle'),
      t('pilgrimage.offlinePack.confirmMessage', {
        size: formatPackBytes(estimateBytes),
        spots: anime.spots.length,
      }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('pilgrimage.offlinePack.download'), onPress: retry },
      ]
    );
  };

  switch (status.kind) {
    case 'downloading': {
      const { done, total } = status.progress;
      return {
        icon: 'cloud-download',
        label:
          total > 0
            ? t('pilgrimage.offlinePack.downloading', { percent: Math.floor((done / total) * 100) })
            : t('pilgrimage.offlinePack.preparing'),
        short: `${total > 0 ? Math.floor((done / total) * 100) : 0}%`,
        detail: total > 0 ? formatPackBytes(status.progress.bytes) : null,
        pro: false,
        saved: false,
        onPress: null,
      };
    }
    case 'failed':
      return {
        icon: 'alert-circle-outline',
        label: t('pilgrimage.offlinePack.failed'),
        short: t('pilgrimage.detail.rail.packRetry'),
        detail: t('pilgrimage.offlinePack.retry'),
        pro: false,
        saved: false,
        onPress: retry,
      };
    case 'ready':
    case 'update-available': {
      const { manifest } = status;
      const date = formatPackDate(manifest.downloadedAt);
      const parts = [
        t('pilgrimage.offlinePack.readyDetail', {
          size: formatPackBytes(manifest.bytes),
          spots: manifest.spotCount,
        }),
      ];
      if (manifest.mapCoverage === 'partial') parts.push(t('pilgrimage.offlinePack.partial'));
      if (manifest.mapCoverage === 'none') parts.push(t('pilgrimage.offlinePack.noMap'));
      if (status.kind === 'update-available') parts.push(t('pilgrimage.offlinePack.update'));
      return {
        icon: 'cloud-done-outline',
        label: anime.offlineCopy
          ? t('pilgrimage.offlinePack.servedOffline', { date })
          : t('pilgrimage.offlinePack.ready', { date }),
        short: t(
          status.kind === 'update-available'
            ? 'pilgrimage.detail.rail.packUpdate'
            : 'pilgrimage.detail.rail.packReady'
        ),
        detail: parts.join(' · '),
        pro: false,
        saved: true,
        onPress: status.kind === 'update-available' ? retry : null,
      };
    }
    case 'none':
      return {
        icon: 'cloud-download-outline',
        label: t('pilgrimage.offlinePack.title'),
        short: t('pilgrimage.detail.rail.pack'),
        detail: formatPackBytes(estimateBytes),
        pro: !isPro,
        saved: false,
        onPress: start,
      };
  }
}

/** A glyph beside the work title: downloading (with %), saved, update, failed. Nothing otherwise. */
function OfflinePackBadgeImpl({ workKey, themeColor }: { workKey: string; themeColor: string }) {
  const t = useT();
  const status = useOfflinePackStatus(workKey);
  if (status.kind === 'none') return null;
  if (status.kind === 'downloading') {
    const { done, total } = status.progress;
    const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
    return (
      <View
        style={styles.badge}
        accessible
        accessibilityLabel={t('pilgrimage.offlinePack.downloading', { percent })}>
        <Pictogram name="download" size={16} ink={themeColor} accent={themeColor} plain />
        <ThemedText
          variant="captionSmall"
          weight="700"
          style={[styles.percent, { color: themeColor }]}>
          {`${percent}%`}
        </ThemedText>
      </View>
    );
  }
  if (status.kind === 'failed') {
    return (
      <View style={styles.badge} accessible accessibilityLabel={t('pilgrimage.offlinePack.failed')}>
        <Ionicons name="alert-circle-outline" size={15} color={themeColor} />
      </View>
    );
  }
  const date = formatPackDate(status.manifest.downloadedAt);
  return (
    <View
      style={styles.badge}
      accessible
      accessibilityLabel={t('pilgrimage.offlinePack.ready', { date })}>
      <Pictogram
        name={status.kind === 'update-available' ? 'download' : 'pack'}
        size={16}
        ink={themeColor}
        accent={themeColor}
        plain
      />
    </View>
  );
}

export const OfflinePackBadge = memo(OfflinePackBadgeImpl);

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  percent: { fontVariant: ['tabular-nums'] },
});
