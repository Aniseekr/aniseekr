import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useFocusEffect } from 'expo-router';
import { Radius, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import {
  SettingsScreenLayout,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { ThemedButton, ThemedText } from '../../components/themed';
import { getAppLanguageSync, useT } from '../../libs/i18n';
import { authService } from '../../libs/services/auth/auth-service';
import { PLATFORM_CONFIGS, type PlatformType } from '../../libs/services/auth/types';
import {
  multiPlatformSyncService,
  type PlatformCheckResult,
} from '../../libs/services/sync/multi-platform-sync-service';
import { offlineQueueService, type SyncJob } from '../../libs/services/sync/offline-queue-service';
import { describeSyncFailure } from '../../libs/services/sync/sync-error';

function platformName(value: unknown, unknown: string): string {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PLATFORM_CONFIGS, value)
    ? PLATFORM_CONFIGS[value as PlatformType].displayName
    : unknown;
}

type QueueSnapshot = { pending: number; running: number; dead: number; jobs: SyncJob[] };

export default function SyncHubScreen() {
  const { theme } = useTheme();
  const t = useT();
  const [platforms, setPlatforms] = useState<PlatformType[] | null>(null);
  const [platformError, setPlatformError] = useState(false);
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [queueError, setQueueError] = useState(false);
  const [retrying, setRetrying] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState(false);
  const [results, setResults] = useState<PlatformCheckResult[] | null>(null);
  const running = useRef(false);
  const refreshId = useRef(0);

  const refreshLocal = useCallback(async () => {
    const id = ++refreshId.current;
    setRefreshing(true);
    setResults(null);
    try {
      await authService.initialize();
      if (id === refreshId.current) {
        setPlatforms(authService.getConnectedPlatforms());
        setPlatformError(false);
      }
    } catch {
      if (id === refreshId.current) setPlatformError(true);
    }

    try {
      const snapshot = await offlineQueueService.getDiagnostics();
      if (id === refreshId.current) {
        setQueue(snapshot);
        setQueueError(false);
      }
    } catch {
      if (id === refreshId.current) {
        setQueue(null);
        setQueueError(true);
      }
    } finally {
      if (id === refreshId.current) setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshLocal();
      return () => {
        refreshId.current += 1;
      };
    }, [refreshLocal])
  );

  const checkPlatforms = async () => {
    if (running.current) return;
    running.current = true;
    setChecking(true);
    setCheckError(false);
    setResults(null);
    try {
      const checked = await multiPlatformSyncService.checkPlatforms();
      setPlatforms(authService.getConnectedPlatforms());
      setPlatformError(false);
      setResults(checked);
    } catch {
      setCheckError(true);
    } finally {
      running.current = false;
      setChecking(false);
    }
  };

  const retry = async (jobId: number) => {
    setRetrying(jobId);
    try {
      await offlineQueueService.retryDead(jobId);
      await multiPlatformSyncService.drainOfflineQueue();
    } finally {
      setRetrying(null);
      await refreshLocal();
    }
  };

  const jobType = (value: unknown) => {
    switch (value) {
      case 'progress':
        return t('settings.syncHubScreen.jobProgress');
      case 'status':
        return t('settings.syncHubScreen.jobStatus');
      case 'score':
        return t('settings.syncHubScreen.jobScore');
      case 'add':
        return t('settings.syncHubScreen.jobAdd');
      case 'remove':
        return t('settings.syncHubScreen.jobRemove');
      default:
        return t('settings.syncHubScreen.unknownJob');
    }
  };

  return (
    <SettingsScreenLayout
      title={t('settings.syncCenter.advanced')}
      refreshing={refreshing}
      onRefresh={() => void refreshLocal()}>
      <View
        style={[
          styles.card,
          { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
        ]}>
        <View style={styles.heading}>
          <MaterialIcons name="sync-problem" size={24} color={theme.accent} />
          <ThemedText variant="titleMedium" style={styles.headingText}>
            {t('settings.syncHubScreen.checkTitle')}
          </ThemedText>
        </View>
        <ThemedText variant="bodySmall" tone="secondary">
          {t('settings.syncHubScreen.checkDescription')}
        </ThemedText>
        <ThemedButton
          label={
            checking ? t('settings.syncHubScreen.checking') : t('settings.syncHubScreen.checkNow')
          }
          onPress={() => void checkPlatforms()}
          loading={checking}
          fullWidth
        />
        {checkError && (
          <ThemedText variant="bodySmall" tone="secondary">
            {t('settings.syncHubScreen.checkError')}
          </ThemedText>
        )}
      </View>

      <SettingsSection title={t('settings.syncHubScreen.connectedChecks')}>
        {platformError ? (
          <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
            {t('settings.syncHubScreen.platformsError')}
          </ThemedText>
        ) : platforms === null ? (
          <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
            {t('settings.syncHubScreen.platformsLoading')}
          </ThemedText>
        ) : platforms.length === 0 ? (
          <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
            {t('settings.syncHubScreen.noPlatforms')}
          </ThemedText>
        ) : (
          platforms.map((platform, index) => {
            const result = results?.find((item) => item.platform === platform);
            return (
              <View
                key={`${String(platform)}-${index}`}
                style={[styles.result, { borderBottomColor: theme.glassBorder }]}>
                <View style={styles.resultName}>
                  <ThemedText variant="titleMedium">
                    {platformName(platform, t('settings.syncHubScreen.unknownPlatform'))}
                  </ThemedText>
                  <ThemedText variant="bodySmall" tone="secondary">
                    {checking
                      ? t('settings.syncHubScreen.checking')
                      : result?.status === 'ok'
                        ? t('settings.syncHubScreen.checkCount', { count: result.count })
                        : result?.status === 'error'
                          ? t('settings.syncHubScreen.checkFailed')
                          : t('settings.syncHubScreen.notChecked')}
                  </ThemedText>
                </View>
              </View>
            );
          })
        )}
      </SettingsSection>

      <SettingsSection title={t('settings.syncHubScreen.queueTitle')}>
        {queueError ? (
          <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
            {t('settings.syncHubScreen.queueError')}
          </ThemedText>
        ) : !queue ? (
          <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
            {t('settings.syncHubScreen.queueLoading')}
          </ThemedText>
        ) : (
          <>
            <View style={styles.empty}>
              <ThemedText variant="bodyMedium">
                {t('settings.syncHubScreen.queuePending', { count: queue.pending })}
              </ThemedText>
              <ThemedText variant="bodyMedium">
                {t('settings.syncHubScreen.queueRunning', { count: queue.running })}
              </ThemedText>
              <ThemedText variant="bodyMedium">
                {t('settings.syncHubScreen.queueDead', { count: queue.dead })}
              </ThemedText>
              <ThemedText variant="bodySmall" tone="secondary">
                {t('settings.syncHubScreen.queueDescription')}
              </ThemedText>
            </View>
            {queue.jobs.map((job) => {
              const animeId =
                job.payload &&
                typeof job.payload === 'object' &&
                typeof job.payload.animeId === 'string'
                  ? job.payload.animeId
                  : '';
              const date = new Date(job.updatedAt);
              return (
                <View
                  key={job.id}
                  style={[styles.result, { borderBottomColor: theme.glassBorder }]}>
                  <View style={styles.resultName}>
                    <ThemedText variant="titleMedium">
                      {platformName(job.platform, t('settings.syncHubScreen.unknownPlatform'))} ·{' '}
                      {jobType(job.jobType)}
                    </ThemedText>
                    <ThemedText variant="bodySmall" tone="secondary">
                      {job.state === 'dead'
                        ? t('settings.syncHubScreen.deadState')
                        : t('settings.syncHubScreen.unknownState')}
                    </ThemedText>
                    {animeId ? (
                      <ThemedText variant="bodySmall" tone="secondary">
                        {t('settings.syncHubScreen.jobAnimeId', { id: animeId })}
                      </ThemedText>
                    ) : null}
                    <ThemedText variant="bodySmall" tone="secondary">
                      {t('settings.syncHubScreen.jobAttempts', { count: job.attempts })}
                    </ThemedText>
                    {Number.isFinite(date.getTime()) && (
                      <ThemedText variant="bodySmall" tone="secondary">
                        {t('settings.syncHubScreen.jobUpdated', { date: date.toLocaleString(getAppLanguageSync()) })}
                      </ThemedText>
                    )}
                    <ThemedText
                      variant="bodySmall"
                      tone={job.state === 'dead' ? 'warning' : 'secondary'}>
                      {t(
                        `settings.syncHubScreen.failureReason.${describeSyncFailure(job.lastError)}`,
                        {
                          platform: platformName(
                            job.platform,
                            t('settings.syncHubScreen.unknownPlatform')
                          ),
                        }
                      )}
                    </ThemedText>
                    {typeof job.lastError === 'string' && job.lastError.trim() ? (
                      <ThemedText variant="caption" tone="tertiary">
                        {job.lastError}
                      </ThemedText>
                    ) : null}
                    {job.state === 'dead' ? (
                      <ThemedButton
                        size="sm"
                        variant="secondary"
                        label={t('settings.syncCenter.retry')}
                        loading={retrying === job.id}
                        disabled={retrying !== null}
                        onPress={() => void retry(job.id)}
                      />
                    ) : null}
                  </View>
                </View>
              );
            })}
            {queue.dead > queue.jobs.length && (
              <ThemedText variant="bodySmall" tone="secondary" style={styles.empty}>
                {t('settings.syncHubScreen.queueLimited', { count: queue.jobs.length })}
              </ThemedText>
            )}
          </>
        )}
      </SettingsSection>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  headingText: { flex: 1 },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  resultName: { flex: 1, gap: Spacing.xs },
  empty: { padding: Spacing.md, gap: Spacing.xs },
});
