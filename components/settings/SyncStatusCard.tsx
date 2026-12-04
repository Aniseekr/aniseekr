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
  readPendingReview,
  resendFailed,
  subscribeLastSync,
  syncWithSnapshot,
  undoLastSync,
  type PlatformSyncState,
} from '../../libs/services/sync/safe-sync';
import { ThemedButton, ThemedIconButton, ThemedText, readableTextOn } from '../themed';
import { PLATFORM_BRANDS, PlatformMark } from './platform-brand';
import { relativeTime } from './sync-format';
import type { PlatformType } from '../../libs/services/auth/types';

type Icon = React.ComponentProps<typeof MaterialIcons>['name'];

/**
 * One line of state, one button. Platforms show as logos with a dot when
 * they failed; counts show as icons. Below: what the last sync did to this
 * device, with Details and Undo. Counts come from the caller.
 */
export function SyncStatusCard({
  pending,
  failed,
  toReview,
  reading,
  onSynced,
}: {
  pending: number;
  failed: number;
  toReview: number;
  /** Platforms read from; their logo is marked. */
  reading: PlatformType[];
  onSynced: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const last = useSyncExternalStore(subscribeLastSync, readLastSync);
  const running = useSyncExternalStore(subscribeLastSync, isSyncRunning);
  const review = useSyncExternalStore(subscribeLastSync, readPendingReview);
  const openReview = () => router.push('/(setting)/sync-review');
  const [resending, setResending] = useState(false);

  const sync = useCallback(async () => {
    try {
      const result = await syncWithSnapshot();
      const failedRead = result.errors.some((e) => e.kind === 'reauth' || e.kind === 'fetch');
      if (failedRead) hapticsBridge.warning();
      else hapticsBridge.success();
      // Changes waiting for the user's pick: go straight to the list.
      if ((readPendingReview()?.changes.length ?? 0) > 0) openReview();
    } catch (e) {
      // safe-sync records the failure; the card reads it from there.
      if (!(e instanceof SyncSnapshotError)) console.error('[sync] failed', e);
      hapticsBridge.warning();
    } finally {
      onSynced();
    }
  }, [onSynced]);

  const resend = useCallback(async () => {
    setResending(true);
    try {
      await resendFailed();
      hapticsBridge.success();
    } catch {
      hapticsBridge.warning();
    } finally {
      setResending(false);
      onSynced();
    }
  }, [onSynced]);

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

  const explain = (platform: string, state: PlatformSyncState) => {
    hapticsBridge.tap();
    const name = PLATFORM_BRANDS[platform as keyof typeof PLATFORM_BRANDS]?.name ?? platform;
    Alert.alert(name, t(`settings.syncCenter.platformState.${state}`));
  };

  const failure = !running ? (last?.failure ?? null) : null;
  const synced = last !== null && last.at > 0;
  const status = running
    ? t('settings.syncCenter.statusSyncing')
    : failure
      ? t('settings.syncCenter.statusFailed', { time: relativeTime(failure.at, t) })
      : synced
        ? t('settings.syncCenter.statusSynced', { time: relativeTime(last.at, t) })
        : t('settings.syncCenter.statusNever');
  const counts: { icon: Icon; count: number; label: string; warn: boolean }[] = [
    {
      icon: 'rate-review' as Icon,
      count: toReview,
      label: t('settings.syncCenter.toReview', { count: toReview }),
      warn: false,
    },
    {
      icon: 'schedule' as Icon,
      count: pending,
      label: t('settings.syncCenter.pendingSend', { count: pending }),
      warn: false,
    },
    {
      icon: 'cloud-off' as Icon,
      count: failed,
      label: t('settings.syncCenter.failedSend', { count: failed }),
      warn: true,
    },
  ].filter((c) => c.count > 0);
  const platformIssues = (last?.platforms ?? []).some((p) => p.state !== 'ok');
  const allGood = !running && !failure && synced && counts.length === 0 && !platformIssues;
  const headIcon: Icon = failure ? 'error-outline' : allGood ? 'check-circle' : 'sync';
  const headColor = failure ? theme.status.error : allGood ? theme.status.success : theme.accent;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.background.secondary,
          borderColor: failure ? theme.status.error : theme.glassBorder,
        },
      ]}>
      <View style={styles.statusRow}>
        <MaterialIcons name={headIcon} size={22} color={headColor} />
        <ThemedText variant="titleMedium" weight="700" style={styles.statusText}>
          {status}
        </ThemedText>
      </View>

      {failure ? (
        <ThemedText variant="bodySmall" tone="error">
          {t(`settings.syncCenter.failure.${failure.reason}`)}
        </ThemedText>
      ) : null}

      {last?.platforms && last.platforms.length > 0 && !running ? (
        <View style={styles.platforms}>
          {[...last.platforms]
            .sort(
              (a, b) => Number(reading.includes(b.platform)) - Number(reading.includes(a.platform))
            )
            .map(({ platform, state }) => {
              const read = reading.includes(platform);
              return (
                <ThemedIconButton
                  key={platform}
                  variant="ghost"
                  accessibilityLabel={`${PLATFORM_BRANDS[platform]?.name ?? platform}${
                    read ? ` (${t('settings.syncRoles.read')})` : ''
                  }: ${t(`settings.syncCenter.platformState.${state}`)}`}
                  icon={() => (
                    <View style={styles.mark}>
                      <PlatformMark
                        source={platform}
                        size={28}
                        badge={
                          state === 'ok' ? undefined : state === 'rejected' ? 'warning' : 'error'
                        }
                      />
                      <View
                        style={[
                          styles.readBar,
                          { backgroundColor: read ? theme.accent : 'transparent' },
                        ]}
                      />
                    </View>
                  )}
                  onPress={() => explain(platform, state)}
                />
              );
            })}
        </View>
      ) : null}

      {review && review.changes.length > 0 && !running ? (
        <View style={styles.reviewRow}>
          <MaterialIcons name="checklist" size={18} color={theme.accent} />
          <ThemedText variant="bodyMedium" weight="600" style={styles.resultText}>
            {t('settings.syncRoles.review.pending', { count: review.changes.length })}
          </ThemedText>
          <ThemedButton
            size="sm"
            label={t('settings.syncRoles.review.open')}
            onPress={openReview}
          />
        </View>
      ) : null}

      {counts.length > 0 ? (
        <View style={styles.counts}>
          {counts.map((c) => (
            <View
              key={c.icon}
              accessible
              accessibilityLabel={c.label}
              style={[
                styles.chip,
                { borderColor: c.warn ? theme.status.warning : theme.glassBorder },
              ]}>
              <MaterialIcons
                name={c.icon}
                size={14}
                color={c.warn ? theme.status.warning : theme.text.secondary}
              />
              <ThemedText
                variant="caption"
                weight="700"
                style={{ color: c.warn ? theme.status.warning : theme.text.secondary }}>
                {c.count}
              </ThemedText>
            </View>
          ))}
          {failed > 0 ? (
            <ThemedButton
              size="sm"
              variant="secondary"
              icon={<MaterialIcons name="replay" size={16} color={theme.text.primary} />}
              label={t('settings.syncCenter.resendAll')}
              loading={resending}
              disabled={resending || running}
              onPress={() => void resend()}
            />
          ) : null}
        </View>
      ) : null}

      <ThemedButton
        size="lg"
        fullWidth
        icon={
          running ? undefined : (
            <MaterialIcons
              name={failure ? 'replay' : 'sync'}
              size={20}
              color={readableTextOn(theme.accent)}
            />
          )
        }
        label={failure ? t('settings.syncCenter.retry') : t('settings.syncHubScreen.syncNow')}
        loading={running}
        disabled={running}
        onPress={() => void sync()}
      />

      {synced && !running && !failure ? (
        <View style={styles.resultRow}>
          <ThemedText variant="bodySmall" tone="secondary" style={styles.resultText}>
            {last.added + last.updated > 0
              ? t('settings.syncCenter.resultLine', { added: last.added, updated: last.updated })
              : t('settings.syncCenter.resultNone')}
          </ThemedText>
          {last.changes.length > 0 ? (
            <ThemedIconButton
              variant="ghost"
              accessibilityLabel={t('settings.syncCenter.details')}
              icon={(c) => <MaterialIcons name="list-alt" size={20} color={c} />}
              onPress={() => router.push('/(setting)/sync-changes')}
            />
          ) : null}
          {last.undoSnapshotId ? (
            <ThemedIconButton
              accessibilityLabel={t('settings.syncCenter.undo')}
              icon={(c) => <MaterialIcons name="undo" size={20} color={c} />}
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
  card: { gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  statusText: { flex: 1 },
  platforms: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  counts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.xs },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xxs,
    paddingHorizontal: Spacing.xs,
    paddingVertical: Spacing.xxs,
    borderRadius: Radius.sm,
    borderWidth: 1,
  },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xxs },
  resultText: { flex: 1 },
  reviewRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  mark: { alignItems: 'center', gap: 2 },
  readBar: { width: 14, height: 2, borderRadius: 1 },
  safety: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xxs },
});
