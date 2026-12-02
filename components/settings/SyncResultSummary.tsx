import { StyleSheet, View } from 'react-native';
import { ThemedButton, ThemedText } from '../themed';
import { Spacing } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import { PLATFORM_CONFIGS, type PlatformType } from '../../libs/services/auth/types';
import type { SyncResult } from '../../libs/services/sync/multi-platform-sync-service';

export type SyncOutcome = { kind: 'done'; result: SyncResult } | { kind: 'failed' };

function displayName(platform: PlatformType): string {
  return PLATFORM_CONFIGS[platform]?.displayName ?? platform;
}

/**
 * One line per thing the user can act on, instead of one raw error string per
 * skipped title: accounts to reconnect, lists that could not be read, how many
 * titles were skipped, and edits still waiting to go out.
 */
export function SyncResultSummary({
  outcome,
  onReconnect,
  onReviewConflicts,
}: {
  outcome: SyncOutcome;
  onReconnect: () => void;
  onReviewConflicts?: () => void;
}) {
  const t = useT();
  if (outcome.kind === 'failed') {
    return (
      <ThemedText variant="bodySmall" tone="error">
        {t('settings.syncResult.failed')}
      </ThemedText>
    );
  }
  const { result } = outcome;
  const byKind = (kind: SyncResult['errors'][number]['kind']) =>
    result.errors.filter((error) => error.kind === kind);
  const platformsOf = (kind: SyncResult['errors'][number]['kind']) => [
    ...new Set(byKind(kind).map((error) => error.platform)),
  ];
  const reauth = platformsOf('reauth');
  const fetchFailed = platformsOf('fetch');
  const queued = platformsOf('queue');
  const rejected = platformsOf('rejected');
  const skipped = byKind('item').length;
  const conflicts = result.conflictIds.length;

  return (
    <View style={styles.list}>
      <ThemedText variant="bodyMedium" weight="600">
        {result.imported > 0
          ? t('settings.syncResult.updated', { count: result.imported })
          : t('settings.syncResult.upToDate')}
      </ThemedText>
      {reauth.map((platform) => (
        <View key={`reauth-${platform}`} style={styles.row}>
          <ThemedText variant="bodySmall" tone="warning" style={styles.rowText}>
            {t('settings.syncResult.reauth', { platform: displayName(platform) })}
          </ThemedText>
          <ThemedButton
            size="sm"
            variant="secondary"
            label={t('settings.syncResult.reconnect')}
            onPress={onReconnect}
          />
        </View>
      ))}
      {fetchFailed.map((platform) => (
        <ThemedText key={`fetch-${platform}`} variant="bodySmall" tone="warning">
          {t('settings.syncResult.fetchFailed', { platform: displayName(platform) })}
        </ThemedText>
      ))}
      {skipped > 0 ? (
        <ThemedText variant="bodySmall" tone="secondary">
          {t('settings.syncResult.skipped', { count: skipped })}
        </ThemedText>
      ) : null}
      {queued.map((platform) => (
        <ThemedText key={`queue-${platform}`} variant="bodySmall" tone="secondary">
          {t('settings.syncResult.queued', { platform: displayName(platform) })}
        </ThemedText>
      ))}
      {rejected.map((platform) => (
        <ThemedText key={`rejected-${platform}`} variant="bodySmall" tone="warning">
          {t('settings.syncResult.rejected', { platform: displayName(platform) })}
        </ThemedText>
      ))}
      {conflicts > 0 ? (
        <View style={styles.row}>
          <ThemedText variant="bodySmall" tone="secondary" style={styles.rowText}>
            {t('settings.syncResult.conflicts', { count: conflicts })}
          </ThemedText>
          {onReviewConflicts ? (
            <ThemedButton
              size="sm"
              variant="secondary"
              label={t('settings.importWizard.reviewConflicts')}
              onPress={onReviewConflicts}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  rowText: { flex: 1 },
});
