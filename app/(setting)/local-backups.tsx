import { useState, useSyncExternalStore } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Spacing } from '../../constants/DesignSystem';
import {
  SettingsScreenLayout,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { ThemedButton, ThemedText } from '../../components/themed';
import { relativeTime } from '../../components/settings/sync-format';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useT } from '../../libs/i18n';
import {
  listLocalSnapshots,
  saveLocalSnapshot,
  subscribeLocalSnapshots,
  type LocalSnapshot,
} from '../../libs/services/backup/local-snapshots';
import { restoreLocalSnapshot } from '../../libs/services/sync/safe-sync';

let cache = listLocalSnapshots();
const store = {
  subscribe: (listener: () => void) =>
    subscribeLocalSnapshots(() => {
      cache = listLocalSnapshots();
      listener();
    }),
  get: () => cache,
};

/** Copies of this device's data, newest first. Restoring saves the current data first. */
export default function LocalBackupsScreen() {
  const t = useT();
  const snapshots = useSyncExternalStore(store.subscribe, store.get);
  const [busy, setBusy] = useState<string | null>(null);

  const backUpNow = async () => {
    setBusy('new');
    try {
      await saveLocalSnapshot('manual');
      hapticsBridge.success();
    } catch {
      hapticsBridge.error();
      Alert.alert(t('settingsUi.backupFailed'));
    } finally {
      setBusy(null);
    }
  };

  const restore = (snapshot: LocalSnapshot) => {
    Alert.alert(t('settings.syncCenter.restoreTitle'), t('settings.syncCenter.restoreBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('settings.syncCenter.restore'),
        style: 'destructive',
        onPress: async () => {
          setBusy(snapshot.id);
          try {
            await restoreLocalSnapshot(snapshot.id);
            hapticsBridge.success();
            Alert.alert(t('settings.syncCenter.restored'));
          } catch {
            hapticsBridge.error();
            Alert.alert(t('commonUi.restoreFailed'));
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  };

  return (
    <SettingsScreenLayout title={t('settings.syncCenter.backups')}>
      <ThemedButton
        size="lg"
        fullWidth
        label={t('settings.syncCenter.backupNow')}
        loading={busy === 'new'}
        disabled={busy !== null}
        onPress={() => void backUpNow()}
      />
      {snapshots.length === 0 ? (
        <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
          {t('settings.syncCenter.backupsEmpty')}
        </ThemedText>
      ) : (
        <SettingsSection divided>
          {snapshots.map((snapshot) => (
            <View key={snapshot.id} style={styles.row}>
              <View style={styles.text}>
                <ThemedText variant="bodyMedium" weight="600">
                  {t(`settings.syncCenter.reason.${snapshot.reason}`)} ·{' '}
                  {relativeTime(snapshot.createdAt, t)}
                </ThemedText>
                <ThemedText variant="caption" tone="secondary">
                  {t('settings.syncCenter.backupMeta', {
                    titles: snapshot.titles,
                    ratings: snapshot.ratings,
                    folders: snapshot.folders,
                  })}
                </ThemedText>
              </View>
              <ThemedButton
                size="sm"
                variant="secondary"
                label={t('settings.syncCenter.restore')}
                loading={busy === snapshot.id}
                disabled={busy !== null}
                onPress={() => restore(snapshot)}
              />
            </View>
          ))}
        </SettingsSection>
      )}
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  empty: { padding: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.md },
  text: { flex: 1, gap: 2 },
});
