import { useMemo, useState, useSyncExternalStore } from 'react';
import { useKeyedAsync } from '../../libs/utils/use-keyed-async';
import { Alert, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Spacing } from '../../constants/DesignSystem';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  SettingsScreenLayout,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { Skeleton, ThemedButton, ThemedText } from '../../components/themed';
import { SyncReviewList } from '../../components/settings/SyncReviewList';
import { PLATFORM_BRANDS } from '../../components/settings/platform-brand';
import { useT } from '../../libs/i18n';
import {
  applyImport,
  applyReviewed,
  previewImport,
  readPendingReview,
  settlePendingReview,
  subscribeLastSync,
} from '../../libs/services/sync/safe-sync';
import {
  multiPlatformSyncService,
  syncChangeKey,
  type SyncChange,
} from '../../libs/services/sync/multi-platform-sync-service';
import { trackingService } from '../../libs/services/tracking/tracking-service';
import type { PlatformType } from '../../libs/services/auth/types';

type Mode = 'sync' | 'import' | 'push';
type Plan =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; changes: SyncChange[]; unmatched: number };

async function fetchPlan(mode: Mode, platform: PlatformType): Promise<Plan> {
  try {
    if (mode === 'import') {
      const preview = await previewImport(platform);
      return { state: 'ready', changes: preview.changes, unmatched: 0 };
    }
    const { changes, unmatched } = await multiPlatformSyncService.planPush(platform);
    return { state: 'ready', changes, unmatched };
  } catch (error) {
    console.error('[sync-review] plan failed', error);
    throw error;
  }
}

/**
 * Every change that touches many titles is listed here first; only what the
 * user ticks is applied. `sync`: the pending review of the last sync (a new
 * read platform, or titles the read platforms disagree on). `import`: bring
 * one platform's list in. `push`: send the device's list to one platform.
 */
export default function SyncReviewScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ mode?: string; platform?: string }>();
  const mode: Mode = params.mode === 'import' || params.mode === 'push' ? params.mode : 'sync';
  const platform = (params.platform ?? null) as PlatformType | null;
  const name = platform ? (PLATFORM_BRANDS[platform]?.name ?? platform) : '';

  const pending = useSyncExternalStore(subscribeLastSync, readPendingReview);
  const [attempt, setAttempt] = useState(0);
  const { value: fetched, error } = useKeyedAsync<Plan>(
    mode === 'sync' || !platform ? null : `${mode}:${platform}:${attempt}`,
    () => fetchPlan(mode, platform!)
  );
  const plan: Plan = useMemo(
    () =>
      mode === 'sync'
        ? { state: 'ready', changes: pending?.changes ?? [], unmatched: 0 }
        : (fetched ?? { state: error ? 'failed' : 'loading' }),
    [mode, pending, fetched, error]
  );

  const changes = useMemo(() => (plan.state === 'ready' ? plan.changes : []), [plan]);
  const tickable = useMemo(
    () => changes.filter((c) => c.kind !== 'disagree').map(syncChangeKey),
    [changes]
  );
  // Everything starts ticked; a key the user unticked stays out.
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [picks, setPicks] = useState<ReadonlyMap<string, string | number>>(new Map());
  const [applying, setApplying] = useState(false);
  const selected = useMemo(
    () => new Set(tickable.filter((k) => !unticked.has(k))),
    [tickable, unticked]
  );
  const count = selected.size + picks.size;

  const toggle = (key: string) =>
    setUnticked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const pick = (key: string, value: string | number | null) =>
    setPicks((prev) => {
      const next = new Map(prev);
      if (value === null) next.delete(key);
      else next.set(key, value);
      return next;
    });

  const apply = async () => {
    setApplying(true);
    try {
      if (mode === 'push' && platform) {
        await multiPlatformSyncService.applyPush(
          platform,
          changes.filter((c) => selected.has(syncChangeKey(c)))
        );
      } else if (mode === 'import' && platform) {
        await applyImport(platform, selected);
      } else {
        for (const change of changes) {
          const value = picks.get(syncChangeKey(change));
          if (value === undefined || !change.field) continue;
          await trackingService.applyPickedValue({
            animeId: change.animeId,
            field: change.field,
            value,
          });
        }
        settlePendingReview(new Set(picks.keys()));
        // A pending first read waits for this, even when nothing is ticked.
        if (tickable.length > 0) await applyReviewed(selected);
      }
      hapticsBridge.success();
      router.back();
    } catch (error) {
      console.error('[sync-review] apply failed', error);
      hapticsBridge.error();
      Alert.alert(
        t('settings.syncRoles.review.failed'),
        error instanceof Error ? error.message : t('settingsUi.unknownError')
      );
    } finally {
      setApplying(false);
    }
  };

  const title =
    mode === 'import'
      ? t('settings.syncRoles.review.titleImport', { platform: name })
      : mode === 'push'
        ? t('settings.syncRoles.review.titlePush', { platform: name })
        : t('settings.syncRoles.review.titleSync');

  return (
    <SettingsScreenLayout title={title}>
      {plan.state === 'loading' ? (
        <View style={styles.block}>
          <ThemedText variant="bodySmall" tone="secondary">
            {t('settings.syncRoles.review.loading')}
          </ThemedText>
          <Skeleton.AnimeCardList count={4} />
        </View>
      ) : plan.state === 'failed' ? (
        <View style={styles.block}>
          <ThemedText variant="bodyMedium" tone="error">
            {t('settings.syncRoles.review.failed')}
          </ThemedText>
          <ThemedButton
            variant="secondary"
            label={t('settings.syncCenter.retry')}
            onPress={() => setAttempt((n) => n + 1)}
          />
        </View>
      ) : changes.length === 0 ? (
        <ThemedText variant="bodyMedium" tone="secondary" style={styles.block}>
          {t('settings.syncRoles.review.empty')}
        </ThemedText>
      ) : (
        <>
          {plan.unmatched > 0 ? (
            <ThemedText variant="bodySmall" tone="secondary" style={styles.note}>
              {t('settings.syncRoles.review.unmatched', {
                count: plan.unmatched,
                platform: name,
              })}
            </ThemedText>
          ) : null}
          <SettingsSection>
            <View style={styles.bar}>
              {tickable.length > 0 ? (
                <ThemedButton
                  size="sm"
                  variant="ghost"
                  label={
                    selected.size === tickable.length
                      ? t('settings.syncRoles.review.selectNone')
                      : t('settings.syncRoles.review.selectAll')
                  }
                  onPress={() =>
                    setUnticked(selected.size === tickable.length ? new Set(tickable) : new Set())
                  }
                />
              ) : null}
              <View style={styles.spacer} />
              <ThemedButton
                label={
                  mode === 'push'
                    ? t('settings.syncRoles.review.send', { count })
                    : t('settings.syncRoles.review.apply', { count })
                }
                loading={applying}
                disabled={applying || (count === 0 && mode !== 'sync')}
                onPress={() => void apply()}
              />
            </View>
          </SettingsSection>
          <SyncReviewList
            changes={changes}
            selected={selected}
            picks={picks}
            onToggle={toggle}
            onPick={pick}
          />
        </>
      )}
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.sm, padding: Spacing.md },
  note: { paddingHorizontal: Spacing.xs },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
  },
  spacer: { flex: 1 },
});
