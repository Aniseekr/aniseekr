import { useMemo, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import {
  SettingsScreenLayout,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { ThemedText } from '../../components/themed';
import { formatSyncValue, relativeTime } from '../../components/settings/sync-format';
import { useT } from '../../libs/i18n';
import { readLastSync, subscribeLastSync } from '../../libs/services/sync/safe-sync';
import type { SyncChange } from '../../libs/services/sync/multi-platform-sync-service';

/** Local scores are 0–100; show them on the 0–10 scale the rest of the app uses. */
function display(change: SyncChange, value: SyncChange['before']) {
  return change.field === 'score' && typeof value === 'number' ? value / 10 : value;
}

/** What the last sync did to this device, one row per title. */
export default function SyncChangesScreen() {
  const { theme } = useTheme();
  const t = useT();
  const last = useSyncExternalStore(subscribeLastSync, readLastSync);
  const groups = useMemo(() => {
    const byTitle = new Map<string, { title: string; rows: SyncChange[] }>();
    for (const change of last?.changes ?? []) {
      const group = byTitle.get(change.animeId) ?? { title: change.title, rows: [] };
      group.rows.push(change);
      byTitle.set(change.animeId, group);
    }
    return [...byTitle.entries()];
  }, [last]);

  return (
    <SettingsScreenLayout
      title={t('settings.syncCenter.changesTitle')}
      subtitle={last ? relativeTime(last.at, t) : undefined}>
      {groups.length === 0 ? (
        <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
          {t('settings.syncCenter.changesEmpty')}
        </ThemedText>
      ) : (
        <SettingsSection divided>
          {groups.map(([animeId, group]) => (
            <View key={animeId} style={styles.row}>
              <ThemedText variant="bodyMedium" weight="600" numberOfLines={2}>
                {group.title}
              </ThemedText>
              {group.rows.map((change, index) => {
                const icon =
                  change.kind === 'added'
                    ? 'add-circle'
                    : change.kind === 'updated'
                      ? 'edit'
                      : 'help';
                const color =
                  change.kind === 'conflict' ? theme.status.warning : theme.text.secondary;
                const text =
                  change.kind === 'added'
                    ? t('settings.syncCenter.added')
                    : change.kind === 'updated'
                      ? `${t(`settings.syncCenter.field.${change.field ?? 'status'}`)}  ${formatSyncValue(
                          change.field ?? '',
                          display(change, change.before),
                          t
                        )} → ${formatSyncValue(change.field ?? '', display(change, change.after), t)}`
                      : `${t(`settings.syncCenter.field.${change.field ?? 'status'}`)}  ${t(
                          'settings.syncCenter.differs'
                        )}`;
                return (
                  <View key={index} style={styles.change}>
                    <MaterialIcons name={icon} size={14} color={color} />
                    <ThemedText variant="bodySmall" style={{ color }}>
                      {text}
                    </ThemedText>
                  </View>
                );
              })}
            </View>
          ))}
        </SettingsSection>
      )}
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  empty: { padding: Spacing.md },
  row: { padding: Spacing.md, gap: Spacing.xxs },
  change: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
});
