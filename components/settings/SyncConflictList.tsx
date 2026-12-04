import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Radius, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useT } from '../../libs/i18n';
import {
  conflictResolutionService,
  type ConflictRecord,
  type ConflictSource,
} from '../../libs/services/sync/conflict-resolution-service';
import { ThemedButton, ThemedText } from '../themed';
import { formatSyncValue, sourceName } from './sync-format';

/**
 * Titles where this device and a platform disagree. One card per title and
 * field; each side is one button. Nothing changes until the user picks.
 */
export function SyncConflictList({
  conflicts,
  onResolved,
}: {
  conflicts: ConflictRecord[];
  onResolved: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const [busy, setBusy] = useState<number | 'all' | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const busyRef = useRef(false);

  if (conflicts.length === 0) return null;

  const pick = async (id: number, source: ConflictSource) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(id);
    setFailed(null);
    try {
      await conflictResolutionService.resolveManually(id, source);
      hapticsBridge.selection();
    } catch {
      setFailed(id);
      hapticsBridge.warning();
    } finally {
      busyRef.current = false;
      setBusy(null);
      onResolved();
    }
  };

  const withDevice = conflicts.filter((c) => c.values.some((v) => v?.platform === 'local'));
  const keepAllDevice = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy('all');
    try {
      for (const conflict of withDevice) {
        await conflictResolutionService.resolveManually(conflict.id, 'local').catch(() => {
          setFailed(conflict.id);
        });
      }
      hapticsBridge.success();
    } finally {
      busyRef.current = false;
      setBusy(null);
      onResolved();
    }
  };

  return (
    <View style={styles.list}>
      <View style={styles.header}>
        <ThemedText variant="titleMedium" weight="700" style={styles.headerText}>
          {t('settings.syncCenter.reviewTitle')}
        </ThemedText>
        {withDevice.length > 0 ? (
          <ThemedButton
            size="sm"
            variant="ghost"
            label={t('settings.syncCenter.useAllDevice')}
            loading={busy === 'all'}
            disabled={busy !== null}
            onPress={() => void keepAllDevice()}
          />
        ) : null}
      </View>
      {conflicts.map((conflict) => {
        const entries = conflict.values.filter(
          (entry) =>
            entry &&
            typeof entry.platform === 'string' &&
            (typeof entry.value === 'string' || typeof entry.value === 'number')
        )
          // This device first: keeping it is the one-tap answer.
          .sort((a, b) => Number(b.platform === 'local') - Number(a.platform === 'local'));
        return (
          <View
            key={conflict.id}
            style={[
              styles.card,
              { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
            ]}>
            <ThemedText variant="bodyMedium" weight="600" numberOfLines={2}>
              {conflict.title ?? t('settings.syncCenter.unknownTitle')}
            </ThemedText>
            <ThemedText variant="caption" tone="secondary">
              {t(`settings.syncCenter.field.${conflict.field}`)}
            </ThemedText>
            <View style={entries.length > 2 ? styles.choicesStacked : styles.choices}>
              {entries.map((entry) => (
                <View
                  key={`${entry.platform}`}
                  style={entries.length > 2 ? undefined : styles.choice}>
                  <ThemedButton
                    size="sm"
                    fullWidth
                    variant={entry.platform === 'local' ? 'primary' : 'secondary'}
                    label={`${sourceName(entry.platform, t)}：${formatSyncValue(conflict.field, entry.value, t)}`}
                    loading={busy === conflict.id}
                    disabled={busy !== null}
                    onPress={() => void pick(conflict.id, entry.platform)}
                  />
                </View>
              ))}
            </View>
            {failed === conflict.id ? (
              <ThemedText variant="caption" tone="error">
                {t('settings.syncHubScreen.resolveError')}
              </ThemedText>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.xxs },
  headerText: { flex: 1 },
  card: { gap: Spacing.xs, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1 },
  choices: { flexDirection: 'row', gap: Spacing.xs, marginTop: Spacing.xxs },
  choicesStacked: { gap: Spacing.xs, marginTop: Spacing.xxs },
  choice: { flex: 1 },
});
