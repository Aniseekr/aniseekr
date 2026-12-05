import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useT } from '../../libs/i18n';
import { authService } from '../../libs/services/auth/auth-service';
import { PLATFORM_CONFIGS } from '../../libs/services/auth/types';
import { offlineQueueService } from '../../libs/services/sync/offline-queue-service';
import { multiPlatformSyncService } from '../../libs/services/sync/multi-platform-sync-service';
import { ThemedButton, ThemedText } from '../themed';

type State =
  | { kind: 'none' }
  | { kind: 'synced' }
  | { kind: 'sending' }
  | { kind: 'failed'; platform: string; jobIds: number[] };

/** Re-checks shortly after an edit, while its jobs are still going out. */
const RECHECK_MS = [0, 2_000, 6_000];

/**
 * One line under a tracked title saying whether its edits reached the
 * connected platforms. Hidden when nothing is connected or it is not tracked.
 */
export function TitleSyncStatus({
  animeId,
  tracked,
  version,
}: {
  animeId: string;
  tracked: boolean;
  /** Bump after an edit to re-check. */
  version: number;
}) {
  const { theme } = useTheme();
  const t = useT();
  const [state, setState] = useState<State>({ kind: 'none' });
  const [retrying, setRetrying] = useState(false);

  const check = useCallback(async () => {
    if (!tracked || authService.getConnectedPlatforms().length === 0) {
      setState({ kind: 'none' });
      return;
    }
    const sync = await offlineQueueService.getTitleSyncState(animeId);
    if (sync.failed.length > 0) {
      const platform = PLATFORM_CONFIGS[sync.failed[0]]?.displayName ?? sync.failed[0];
      setState({ kind: 'failed', platform, jobIds: sync.failedJobIds });
    } else if (sync.sending.length > 0) {
      setState({ kind: 'sending' });
    } else {
      setState({ kind: 'synced' });
    }
  }, [animeId, tracked]);

  useEffect(() => {
    const timers = RECHECK_MS.map((ms) =>
      setTimeout(() => void check().catch(() => undefined), ms)
    );
    return () => timers.forEach(clearTimeout);
  }, [check, version]);

  if (state.kind === 'none') return null;

  const retry = async () => {
    if (state.kind !== 'failed') return;
    setRetrying(true);
    try {
      for (const id of state.jobIds) await offlineQueueService.retryDead(id);
      await multiPlatformSyncService.drainOfflineQueue();
      hapticsBridge.success();
    } catch {
      hapticsBridge.warning();
    } finally {
      setRetrying(false);
      await check().catch(() => undefined);
    }
  };

  const color =
    state.kind === 'synced'
      ? theme.text.tertiary
      : state.kind === 'failed'
        ? theme.status.warning
        : theme.text.secondary;
  const icon =
    state.kind === 'synced'
      ? 'cloud-done-outline'
      : state.kind === 'failed'
        ? 'cloud-offline-outline'
        : 'cloud-upload-outline';
  const label =
    state.kind === 'synced'
      ? t('settings.syncCenter.titleSynced')
      : state.kind === 'failed'
        ? t('settings.syncCenter.titleFailed', { platform: state.platform })
        : t('settings.syncCenter.titleSending');

  return (
    <View style={styles.row}>
      <Ionicons name={icon} size={14} color={color} />
      <ThemedText variant="caption" style={[styles.text, { color }]}>
        {label}
      </ThemedText>
      {state.kind === 'failed' ? (
        <ThemedButton
          size="sm"
          variant="ghost"
          label={t('settings.syncCenter.retry')}
          loading={retrying}
          onPress={() => void retry()}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xxs, marginTop: Spacing.xs },
  text: { flex: 1 },
});
