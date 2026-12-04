import { useCallback, useState, useSyncExternalStore } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router } from 'expo-router';
import { Radius, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useT } from '../../libs/i18n';
import {
  SyncSnapshotError,
  isSyncRunning,
  readLastSync,
  subscribeLastSync,
  syncWithSnapshot,
  undoLastSync,
} from '../../libs/services/sync/safe-sync';
import { ThemedButton, ThemedText } from '../themed';
import { relativeTime } from './sync-format';

/**
 * One line of state, one button. Below it, what the last sync did to this
 * device, with Details and Undo. Counts come from the caller (queue, conflicts).
 */
export function SyncStatusCard({
  pending,
  failed,
  toReview,
  onSynced,
}: {
  pending: number;
  failed: number;
  toReview: number;
  onSynced: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const last = useSyncExternalStore(subscribeLastSync, readLastSync);
  const running = useSyncExternalStore(subscribeLastSync, isSyncRunning);
  const [error, setError] = useState<string | null>(null);

  const sync = useCallback(async () => {
    setError(null);
    try {
      const result = await syncWithSnapshot();
      const failedRead = result.errors.some((e) => e.kind === 'reauth' || e.kind === 'fetch');
      if (failedRead) hapticsBridge.warning();
      else hapticsBridge.success();
    } catch (e) {
      console.error('[sync] failed', e);
      setError(
        e instanceof SyncSnapshotError
          ? t('settings.syncCenter.snapshotFailed')
          : t('settings.syncResult.failed')
      );
      hapticsBridge.warning();
    } finally {
      onSynced();
    }
  }, [onSynced, t]);

  const undo = () => {
    Alert.alert(t('settings.syncCenter.undoTitle'), t('settings.syncCenter.undoBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('settings.syncCenter.undo'),
        onPress: async () => {
          const outcome = await undoLastSync().catch(() => 'unavailable' as const);
          if (outcome === 'undone') {
            hapticsBridge.success();
            Alert.alert(t('settings.syncCenter.undone'));
          } else {
            hapticsBridge.warning();
            Alert.alert(t('settings.syncCenter.changedSince'));
          }
          onSynced();
        },
      },
    ]);
  };

  const status = running
    ? t('settings.syncCenter.statusSyncing')
    : last
      ? t('settings.syncCenter.statusSynced', { time: relativeTime(last.at, t) })
      : t('settings.syncCenter.statusNever');
  const notes = [
    toReview > 0 ? t('settings.syncCenter.toReview', { count: toReview }) : null,
    pending > 0 ? t('settings.syncCenter.pendingSend', { count: pending }) : null,
    failed > 0 ? t('settings.syncCenter.failedSend', { count: failed }) : null,
  ].filter(Boolean);
  const allGood = !running && notes.length === 0 && last !== null;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
      ]}>
      <View style={styles.statusRow}>
        <MaterialIcons
          name={allGood ? 'check-circle' : 'sync'}
          size={22}
          color={allGood ? theme.status.success : theme.accent}
        />
        <View style={styles.statusText}>
          <ThemedText variant="titleMedium" weight="700">
            {status}
          </ThemedText>
          {notes.length > 0 ? (
            <ThemedText variant="bodySmall" tone={failed > 0 ? 'warning' : 'secondary'}>
              {notes.join('・')}
            </ThemedText>
          ) : null}
        </View>
      </View>

      <ThemedButton
        size="lg"
        fullWidth
        label={t('settings.syncHubScreen.syncNow')}
        loading={running}
        disabled={running}
        onPress={() => void sync()}
      />

      {error ? (
        <ThemedText variant="bodySmall" tone="error">
          {error}
        </ThemedText>
      ) : null}

      {last && !running ? (
        <View style={styles.resultRow}>
          <ThemedText variant="bodySmall" tone="secondary" style={styles.resultText}>
            {last.added + last.updated > 0
              ? t('settings.syncCenter.resultLine', { added: last.added, updated: last.updated })
              : t('settings.syncCenter.resultNone')}
          </ThemedText>
          {last.changes.length > 0 ? (
            <ThemedButton
              size="sm"
              variant="ghost"
              label={t('settings.syncCenter.details')}
              onPress={() => router.push('/(setting)/sync-changes')}
            />
          ) : null}
          {last.undoSnapshotId ? (
            <ThemedButton
              size="sm"
              variant="secondary"
              label={t('settings.syncCenter.undo')}
              onPress={undo}
            />
          ) : null}
        </View>
      ) : null}

      <View style={styles.safety}>
        <MaterialIcons name="shield" size={14} color={theme.text.tertiary} />
        <ThemedText variant="caption" tone="tertiary">
          {t('settings.syncCenter.safetyNote')}
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  statusText: { flex: 1, gap: 2 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  resultText: { flex: 1 },
  safety: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xxs },
});
