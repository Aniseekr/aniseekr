import { exportLibraryCsv } from '../../libs/services/collection/library-csv';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  type AppStateStatus,
  Platform,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import {
  SettingsRow,
  SettingsScreenLayout,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { ThemedButton, ThemedText, readableTextOn } from '../../components/themed';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { cloudKitBridge } from '../../modules/cloudkit-bridge/cloudKitBridge';
import {
  AutoBackupScheduler,
  BackupKeyStore,
  CloudBackup,
  CloudKitLiveSync,
  GOOGLE_DRIVE_APP_DATA_SCOPE,
  countLegacySwiftDataSnapshot,
  createDefaultBackupService,
  generateBackupKey,
  importLegacyAniseekerExport,
  isLegacyAniseekerExport,
  parseBackupEnvelope,
  type BackupEnvelopeV1,
  type CloudProviderId,
  type CloudScope,
  type LegacySwiftDataSnapshot,
  type RestoreDiff,
  type RestoreSummary,
} from '../../libs/services/backup';
import { Logger } from '../../libs/utils/logger';

import { kvGet, kvSet } from '../../libs/services/storage/app-storage';
import {
  BACKUP_ENCRYPTION_TOGGLE_KEY,
  BACKUP_LAST_RUN_KEY,
  BACKUP_PROVIDER_KEY,
} from '../../libs/services/storage/keys';
import { getAppLanguageSync, useT } from '../../libs/i18n';
import { saveLocalSnapshot } from '../../libs/services/backup/local-snapshots';
import { ThemedSwitch } from '../../components/themed/ThemedSwitch';

let SecureStore: {
  getItemAsync(k: string): Promise<string | null>;
  setItemAsync(k: string, v: string): Promise<void>;
  deleteItemAsync(k: string): Promise<void>;
};
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  SecureStore = require('expo-secure-store');
} catch {
  const memory = new Map<string, string>();
  SecureStore = {
    async getItemAsync(k) {
      return memory.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      memory.set(k, v);
    },
    async deleteItemAsync(k) {
      memory.delete(k);
    },
  };
}

// @react-native-google-signin/google-signin runs TurboModuleRegistry
// .getEnforcing('RNGoogleSignin') at module-eval time, which throws on a build
// that doesn't link the native module. A static import would let that throw
// crash the Backup screen the moment Expo Router loads this route — so load it
// lazily in a try/catch. A build missing the module just disables Drive backup.
type GoogleSigninModule = typeof import('@react-native-google-signin/google-signin');
let GoogleSigninLib: GoogleSigninModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  GoogleSigninLib = require('@react-native-google-signin/google-signin');
} catch (err) {
  Logger.warn('[Backup] @react-native-google-signin/google-signin unavailable', err);
}

const LAST_BACKUP_KEY = BACKUP_LAST_RUN_KEY;
const ENCRYPTION_TOGGLE_KEY = BACKUP_ENCRYPTION_TOGGLE_KEY;
const PROVIDER_KEY = BACKUP_PROVIDER_KEY;

/** Sync MMKV seed for the persisted `lastBackupAt` timestamp. */
function readLastBackupAtSync(): Date | null {
  const raw = kvGet(LAST_BACKUP_KEY);
  if (!raw) return null;
  const ms = Number(raw);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

type Phase = 'idle' | 'checking' | 'uploading' | 'downloading' | 'restoring' | 'syncing';

// The Web OAuth client ID configures the native Google Sign-In SDK; iOS also
// needs its own iOS client ID. EXPO_PUBLIC_* is inlined into the JS bundle at
// build time; OAuth client IDs are public by design, so shipping them is fine.
const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_DRIVE_WEB_CLIENT_ID || undefined;
const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_DRIVE_IOS_CLIENT_ID || undefined;

export default function BackupScreen() {
  const { theme } = useTheme();
  const t = useT();
  // Made with the saved provider already restored, so frame 1 names the right one.
  const [cloud] = useState(makeCloudBackup);
  const [available, setAvailable] = useState<boolean | null>(cloud ? null : false);
  const [provider, setProvider] = useState<string>(
    () => cloud?.getProvider() ?? (Platform.OS === 'ios' ? 'icloud' : 'googledrive')
  );
  const [scope, setScope] = useState<CloudScope | null>(() => cloud?.getActiveScope() ?? null);
  const [phase, setPhase] = useState<Phase>(cloud ? 'checking' : 'idle');
  // Seed sync from MMKV so the "Last backup …" line renders on frame 1
  // instead of momentarily showing "Never" before the async read resolves.
  const [lastBackupAt, setLastBackupAt] = useState<Date | null>(readLastBackupAtSync);
  const [encryptionEnabled, setEncryptionEnabled] = useState(false);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(false);
  const [autoBackupHours, setAutoBackupHours] = useState(24);
  const [hasGoogleToken, setHasGoogleToken] = useState(false);
  const [cloudkitAvailable, setCloudkitAvailable] = useState(false);
  const [showLegacyPaste, setShowLegacyPaste] = useState(false);
  const [legacyText, setLegacyText] = useState('');
  const [legacySnapshot, setLegacySnapshot] = useState<LegacySwiftDataSnapshot | null>(null);

  const backupService = useMemo(() => createDefaultBackupService(), []);
  const keyStore = useMemo(() => new BackupKeyStore({ storage: SecureStore }), []);
  // One CloudKitLiveSync instance shared by all CloudKit + legacy migration
  // handlers. backupService is stable from the memo above, so this only
  // re-creates when the service itself changes (effectively never).
  const liveSync = useMemo(
    () =>
      new CloudKitLiveSync({
        bridge: cloudKitBridge,
        backupService,
        beforeRestore: () => saveLocalSnapshot('before-restore'),
      }),
    [backupService]
  );
  const autoBackup = useMemo(
    () =>
      new AutoBackupScheduler({
        // Default storage is MMKV-backed; explicit injection only used in tests.
        onBackup: async () => {
          if (!cloud) throw new Error('Cloud module not available');
          const snapshot = await backupService.createSnapshot();
          await cloud.upload(snapshot);
          kvSet(LAST_BACKUP_KEY, String(Date.now()));
          setLastBackupAt(new Date());
        },
      }),
    [backupService, cloud]
  );

  const googleConfigured = !!GOOGLE_WEB_CLIENT_ID;

  // Hydrate persisted state once. `lastBackupAt` is already seeded sync above;
  // the rest needs encryption key resolution + cloud availability probes that
  // are inherently async.
  useEffect(() => {
    if (kvGet(ENCRYPTION_TOGGLE_KEY) === 'true') {
      void keyStore.getKey().then((key) => {
        if (key && cloud) {
          cloud.setEncryptionKey(key);
          setEncryptionEnabled(true);
        }
      });
    }
    void autoBackup.loadPrefs().then((prefs) => {
      setAutoBackupEnabled(prefs.enabled);
      setAutoBackupHours(prefs.intervalHours);
    });
    void cloudKitBridge.getAvailability().then((status) => {
      setCloudkitAvailable(status === 'ready');
    });
    // Probe the legacy SwiftUI app's V1→V2 migration blob in UserDefaults.
    // This is the old app's minimal recovery path: rating/watchlist metadata,
    // not photos or image assets.
    void liveSync.fetchLegacySnapshot().then(setLegacySnapshot);

    if (!cloud) return;
    void (async () => {
      try {
        setAvailable(await cloud.isAvailable());
      } catch {
        setAvailable(false);
      } finally {
        setPhase('idle');
      }
    })();
  }, [cloud, keyStore, autoBackup, liveSync]);

  // Called by <GoogleDriveAuth> when a Google sign-in (or silent restore) yields
  // a fresh Drive access token. The native SDK owns session persistence.
  const onGoogleAuthenticated = useCallback(
    async (accessToken: string) => {
      if (cloud) {
        cloud.setGoogleAccessToken(accessToken);
        setAvailable(await cloud.isAvailable());
      }
      setHasGoogleToken(true);
    },
    [cloud]
  );

  // iOS lets the user choose iCloud or Google Drive; Android is always Drive.
  const selectProvider = useCallback(
    async (next: CloudProviderId) => {
      if (!cloud || next === provider) return;
      try {
        cloud.setProvider(next);
      } catch (err) {
        Logger.warn('[Backup] setProvider failed', err);
        Alert.alert(
          t('settingsUi.unavailableProviderlabelNextIsNotTitle'),
          t('settingsUi.unavailableProviderlabelNextIsNotMessage', {
            provider: providerLabel(next),
          })
        );
        return;
      }
      setProvider(next);
      setScope(cloud.getActiveScope());
      kvSet(PROVIDER_KEY, next);
      setHasGoogleToken(false);
      setPhase('checking');
      try {
        setAvailable(await cloud.isAvailable());
      } catch {
        setAvailable(false);
      } finally {
        setPhase('idle');
      }
    },
    [cloud, provider, t]
  );

  // AppState fallback for auto-backup: every time the app goes background +
  // enough time has elapsed, fire a backup.
  const appStateRef = useRef(AppState.currentState);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
      const prev = appStateRef.current;
      appStateRef.current = next;
      if (prev === 'active' && next !== 'active') {
        void autoBackup.maybeRun();
      }
    });
    return () => sub.remove();
  }, [autoBackup]);

  // ---------- Action handlers ----------

  const onBackupNow = useCallback(async () => {
    if (!cloud) {
      Alert.alert(
        t('settingsUi.cloudModuleNotAvailableRebuildTitle'),
        t('settingsUi.cloudModuleNotAvailableRebuildMessage')
      );
      return;
    }
    try {
      hapticsBridge.tap();
      setPhase('uploading');
      const snapshot = await backupService.createSnapshot();
      await cloud.upload(snapshot);
      const stamp = Date.now();
      kvSet(LAST_BACKUP_KEY, String(stamp));
      setLastBackupAt(new Date(stamp));
      hapticsBridge.success();
      Alert.alert(t('settingsUi.backupUploaded'), describeSnapshot(snapshot));
    } catch (err) {
      Logger.error('[Backup] upload failed', err);
      Alert.alert(t('settingsUi.backupFailed'), errorMessage(err));
    } finally {
      setPhase('idle');
    }
  }, [backupService, cloud, t]);

  const onRestoreFromCloud = useCallback(async () => {
    if (!cloud) {
      Alert.alert(
        t('settingsUi.cloudModuleNotAvailableRebuildTitle'),
        t('settingsUi.cloudModuleNotAvailableRebuildMessage')
      );
      return;
    }
    try {
      setPhase('downloading');
      const env = await cloud.download();
      if (!env) {
        Alert.alert(
          t('settingsUi.noCloudBackupFoundTapTitle'),
          t('settingsUi.noCloudBackupFoundTapMessage')
        );
        return;
      }
      setPhase('restoring');
      const diff = await backupService.dryRunRestore(env);
      const summary = formatDiff(diff, t);

      Alert.alert(
        diff.hasChanges
          ? t('settingsUi.backup.confirmRestoreTitle')
          : t('settingsUi.backup.nothingToRestoreTitle'),
        diff.hasChanges
          ? t('settingsUi.backup.restoreWillAffect', { summary })
          : t('settingsUi.backup.cloudMatches'),
        diff.hasChanges
          ? [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('settingsUi.backup.restoreButton'),
                style: 'default',
                onPress: async () => {
                  try {
                    setPhase('restoring');
                    await saveLocalSnapshot('before-restore');
                    const restoreSummary = await backupService.restoreSnapshot(env);
                    hapticsBridge.success();
                    Alert.alert(
                      t('settingsUi.restoreComplete'),
                      describeRestore(restoreSummary, t)
                    );
                  } catch (err) {
                    Logger.error('[Backup] restore failed', err);
                    Alert.alert(t('commonUi.restoreFailed'), errorMessage(err));
                  } finally {
                    setPhase('idle');
                  }
                },
              },
            ]
          : [{ text: t('common.ok') }]
      );
    } catch (err) {
      Logger.error('[Backup] dry-run failed', err);
      Alert.alert(t('settingsUi.couldNotReadCloudBackup'), errorMessage(err));
    } finally {
      if (phase === 'downloading') setPhase('idle');
    }
  }, [backupService, cloud, phase, t]);

  const onRestoreLegacy = useCallback(async () => {
    const raw = legacyText.trim();
    if (!raw) {
      Alert.alert(t('settingsUi.pasteYourAniseekerBackupJson'));
      return;
    }
    try {
      setPhase('restoring');
      let env: BackupEnvelopeV1;
      try {
        env = parseBackupEnvelope(raw);
      } catch {
        const legacyParsed = JSON.parse(raw);
        if (!isLegacyAniseekerExport(legacyParsed)) {
          throw new Error('Not a recognized aniseeker backup format');
        }
        env = importLegacyAniseekerExport(legacyParsed);
      }
      await saveLocalSnapshot('before-restore');
      const summary = await backupService.restoreSnapshot(env);
      hapticsBridge.success();
      Alert.alert(t('settingsUi.legacyRestoreComplete'), describeRestore(summary, t));
      setShowLegacyPaste(false);
      setLegacyText('');
    } catch (err) {
      Logger.error('[Backup] legacy restore failed', err);
      Alert.alert(t('commonUi.restoreFailed'), errorMessage(err));
    } finally {
      setPhase('idle');
    }
  }, [backupService, legacyText, t]);

  const onToggleEncryption = useCallback(
    async (value: boolean) => {
      try {
        if (value) {
          const key = await keyStore.ensureKey();
          if (cloud) cloud.setEncryptionKey(key);
          kvSet(ENCRYPTION_TOGGLE_KEY, 'true');
          setEncryptionEnabled(true);
        } else {
          if (cloud) cloud.setEncryptionKey(null);
          kvSet(ENCRYPTION_TOGGLE_KEY, 'false');
          setEncryptionEnabled(false);
        }
      } catch (err) {
        Alert.alert(t('settingsUi.encryptionToggleFailed'), errorMessage(err));
      }
    },
    [cloud, keyStore, t]
  );

  const onToggleAutoBackup = useCallback(
    async (value: boolean) => {
      setAutoBackupEnabled(value);
      await autoBackup.savePrefs({ enabled: value, intervalHours: autoBackupHours });
    },
    [autoBackup, autoBackupHours]
  );

  const onImportFromCloudKit = useCallback(async () => {
    try {
      setPhase('downloading');
      if (!(await liveSync.isAvailable())) {
        Alert.alert(
          t('settingsUi.cloudkitUnavailableMakeSureYouTitle'),
          t('settingsUi.cloudkitUnavailableMakeSureYouMessage')
        );
        return;
      }
      const summary = await liveSync.pull();
      hapticsBridge.success();
      Alert.alert(t('settingsUi.cloudkitImportComplete'), describeRestore(summary, t));
    } catch (err) {
      Logger.error('[Backup] CloudKit import failed', err);
      Alert.alert(t('settingsUi.importFailed'), errorMessage(err));
    } finally {
      setPhase('idle');
    }
  }, [liveSync, t]);

  const onPushToCloudKit = useCallback(async () => {
    try {
      setPhase('syncing');
      if (!(await liveSync.isAvailable())) {
        Alert.alert(
          t('settingsUi.cloudkitUnavailableMakeSureYouTitle'),
          t('settingsUi.cloudkitUnavailableMakeSureYouMessage')
        );
        return;
      }
      const res = await liveSync.push();
      hapticsBridge.success();
      Alert.alert(
        t('settingsUi.pushedToCloudkitWroteResTitle'),
        t('settingsUi.pushedToCloudkitWroteResMessage', {
          written: res.written,
          failed: res.failed,
        })
      );
    } catch (err) {
      Logger.error('[Backup] CloudKit push failed', err);
      Alert.alert(t('settingsUi.pushFailed'), errorMessage(err));
    } finally {
      setPhase('idle');
    }
  }, [liveSync, t]);

  // One-shot migration from the old SwiftUI app's V1→V2 recovery blob.
  // Uses the same dry-run + diff confirmation pattern as `onRestoreFromCloud`
  // so users see exactly what they're about to overwrite, then commits via
  // `pullLegacy()` which also marks the store as imported (so the banner
  // doesn't reappear on the next visit).
  const onMigrateLegacy = useCallback(async () => {
    try {
      setPhase('downloading');
      const result = await liveSync.dryRunLegacy();
      if (!result) {
        Alert.alert(
          t('settingsUi.nothingToMigrateNoLegacyTitle'),
          t('settingsUi.nothingToMigrateNoLegacyMessage')
        );
        setLegacySnapshot((prev) => (prev ? { ...prev, alreadyImported: true } : prev));
        return;
      }
      const { diff, snapshot } = result;
      const counts = countLegacySwiftDataSnapshot(snapshot);
      const diffSummary = formatDiff(diff, t);

      Alert.alert(
        diff.hasChanges
          ? t('settingsUi.backup.migrateTitle')
          : t('settingsUi.backup.alreadyUpToDate'),
        diff.hasChanges
          ? t('settingsUi.backup.migrateBody', {
              total: counts.total,
              counts: describeLegacyCounts(counts, t),
              summary: diffSummary,
            })
          : t('settingsUi.backup.migrateNothing', { total: counts.total }),
        diff.hasChanges
          ? [
              { text: t('common.cancel'), style: 'cancel' },
              {
                text: t('settingsUi.backup.migrateButton'),
                style: 'default',
                onPress: async () => {
                  try {
                    setPhase('restoring');
                    const summary = await liveSync.pullLegacy();
                    hapticsBridge.success();
                    if (summary) {
                      Alert.alert(t('settingsUi.migrationComplete'), describeRestore(summary, t));
                    }
                    // Refresh the snapshot so the banner disappears — bridge
                    // has now persisted `alreadyImported` on the native side.
                    setLegacySnapshot(await liveSync.fetchLegacySnapshot());
                  } catch (err) {
                    Logger.error('[Backup] legacy migration failed', err);
                    Alert.alert(t('settingsUi.migrationFailed'), errorMessage(err));
                  } finally {
                    setPhase('idle');
                  }
                },
              },
            ]
          : [
              {
                text: t('common.ok'),
                onPress: async () => {
                  // No-op migration still marks the flag so the banner hides.
                  await liveSync.pullLegacy().catch(() => undefined);
                  setLegacySnapshot(await liveSync.fetchLegacySnapshot());
                },
              },
            ]
      );
    } catch (err) {
      Logger.error('[Backup] legacy dry-run failed', err);
      Alert.alert(t('settingsUi.couldNotReadLegacyStore'), errorMessage(err));
    } finally {
      setPhase('idle');
    }
  }, [liveSync, t]);

  const onGoogleSignedOut = useCallback(() => {
    if (cloud) cloud.setGoogleAccessToken(null);
    setHasGoogleToken(false);
    setAvailable(false);
  }, [cloud]);

  const busy = phase !== 'idle' && phase !== 'checking';

  // The legacy banner is the primary migration path for old aniseeker users.
  // Show it when:
  //   - We're on iOS with the bridge installed (snapshot present)
  //   - The migration_v1_v2_data blob was detected
  //   - It hasn't been imported via this app yet
  //   - It has at least one row (empty stores aren't worth a banner)
  const legacyPending = useMemo(() => {
    if (!legacySnapshot || !legacySnapshot.hasStore) return null;
    if (legacySnapshot.alreadyImported) return null;
    const counts = countLegacySwiftDataSnapshot(legacySnapshot);
    if (counts.total === 0) return null;
    return counts;
  }, [legacySnapshot]);

  // ---------- Render ----------

  return (
    <SettingsScreenLayout
      title={t('settings.backup')}
      subtitle={t('settings.backupScreen.subtitle')}>
      <View
        style={[
          styles.statusCard,
          { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
        ]}>
        <View style={[styles.statusIcon, { backgroundColor: theme.accent }]}>
          <MaterialIcons name="cloud" size={20} color={readableTextOn(theme.accent)} />
        </View>
        <View style={{ flex: 1 }}>
          <ThemedText variant="titleLarge">{providerLabel(provider)}</ThemedText>
          <ThemedText variant="bodySmall" tone="secondary">
            {available === null
              ? t('settings.backupScreen.status.checking')
              : available
                ? lastBackupAt
                  ? t('settings.backupScreen.status.lastBackup', {
                      when: formatRelative(lastBackupAt, t),
                    })
                  : t('settings.backupScreen.status.noBackup')
                : provider === 'googledrive'
                  ? t('settings.backupScreen.status.googleSignInPrompt')
                  : t('settings.backupScreen.status.icloudUnavailable')}
          </ThemedText>
          <ThemedText variant="caption" tone="tertiary">
            {scopeHint(provider, scope, t)}
            {encryptionEnabled ? ` · ${t('settings.backupScreen.encryptedTag')}` : ''}
          </ThemedText>
        </View>
        {phase === 'checking' ? <ActivityIndicator color={theme.text.secondary} /> : null}
      </View>

      {legacyPending ? (
        <SettingsSection title={t('settings.backupScreen.legacy.title')}>
          <View style={{ padding: Spacing.sm + 2, gap: Spacing.sm }}>
            <ThemedText variant="bodySmall" tone="secondary">
              {t('settings.backupScreen.legacy.detected', { total: legacyPending.total })}
              {'\n'}
              {describeLegacyCounts(legacyPending, t)}
            </ThemedText>
            <ThemedText variant="caption" tone="tertiary">
              {t('settings.backupScreen.legacy.explainer')}
            </ThemedText>
            <ThemedButton
              label={
                phase === 'downloading' || phase === 'restoring'
                  ? t('settings.backupScreen.legacy.processing')
                  : t('settings.backupScreen.legacy.importCta')
              }
              onPress={onMigrateLegacy}
              size="lg"
              fullWidth
              disabled={busy}
              haptic="success"
            />
          </View>
        </SettingsSection>
      ) : null}

      {Platform.OS === 'ios' ? (
        <SettingsSection title={t('settings.backupScreen.section.destination')}>
          <SettingsRow
            icon="cloud"
            label="iCloud Drive"
            description={t('settings.backupScreen.icloudDesc')}
            onPress={busy ? undefined : () => selectProvider('icloud')}
            rightSlot={
              provider === 'icloud' ? (
                <MaterialIcons name="check-circle" size={20} color={theme.accent} />
              ) : undefined
            }
          />
          <Divider />
          <SettingsRow
            icon="add-to-drive"
            label={t('settingsUi.googleDrive')}
            description={t('settings.backupScreen.googleDriveDesc')}
            onPress={busy ? undefined : () => selectProvider('googledrive')}
            rightSlot={
              provider === 'googledrive' ? (
                <MaterialIcons name="check-circle" size={20} color={theme.accent} />
              ) : undefined
            }
          />
        </SettingsSection>
      ) : null}

      <SettingsSection title={t('settings.backupScreen.section.backup')}>
        <View style={{ padding: Spacing.sm + 2, gap: Spacing.sm }}>
          <ThemedButton
            label={
              phase === 'uploading'
                ? t('settings.backupScreen.uploading')
                : t('settings.backupScreen.backupNow')
            }
            onPress={onBackupNow}
            size="lg"
            fullWidth
            disabled={!available || busy}
            haptic="success"
          />
          <ToggleRow
            icon="lock"
            label={t('settings.backupScreen.encrypt')}
            description={t('settings.backupScreen.encryptDesc')}
            value={encryptionEnabled}
            onChange={onToggleEncryption}
          />
          <ToggleRow
            icon="autorenew"
            label={t('settings.backupScreen.autoBackup')}
            description={t('settings.backupScreen.autoBackupDesc', { hours: autoBackupHours })}
            value={autoBackupEnabled}
            onChange={onToggleAutoBackup}
          />
        </View>
      </SettingsSection>

      <SettingsSection>
        <SettingsRow
          icon="table-chart"
          label={t('settings.backupScreen.exportCsv')}
          onPress={() => void exportLibraryCsv().catch(() => undefined)}
        />
      </SettingsSection>

      <SettingsSection title={t('settings.backupScreen.section.restore')}>
        <SettingsRow
          icon="cloud-download"
          label={t('settings.backupScreen.restoreFromCloud')}
          description={t('settings.backupScreen.restoreFromCloudDesc')}
          onPress={onRestoreFromCloud}
        />
        <Divider />
        <SettingsRow
          icon="archive"
          label={t('settings.backupScreen.restoreLegacy')}
          description={t('settings.backupScreen.restoreLegacyDesc')}
          onPress={() => setShowLegacyPaste((v) => !v)}
          rightSlot={
            <MaterialIcons
              name={showLegacyPaste ? 'expand-less' : 'expand-more'}
              size={20}
              color={theme.text.tertiary}
            />
          }
        />
        {showLegacyPaste ? (
          <View style={{ padding: Spacing.sm + 2, gap: Spacing.sm }}>
            <TextInput
              value={legacyText}
              onChangeText={setLegacyText}
              multiline
              placeholder='{"version":"v1-v2-migration","ratings":[…]} or [RatingMigrationData…]'
              placeholderTextColor={theme.text.tertiary}
              style={[
                styles.textArea,
                {
                  color: theme.text.primary,
                  backgroundColor: theme.background.tertiary,
                  borderColor: theme.glassBorder,
                },
              ]}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
            />
            <ThemedButton
              label={
                phase === 'restoring'
                  ? t('settings.backupScreen.restoring')
                  : t('settings.backupScreen.restoreLegacyCta')
              }
              onPress={onRestoreLegacy}
              size="md"
              fullWidth
              disabled={!legacyText.trim() || busy}
            />
          </View>
        ) : null}
      </SettingsSection>

      {Platform.OS === 'ios' ? (
        <SettingsSection title={t('settings.backupScreen.section.cloudkit')}>
          <SettingsRow
            icon="sync-alt"
            label={t('settings.backupScreen.cloudkitPull')}
            description={
              cloudkitAvailable
                ? t('settings.backupScreen.cloudkitPullDesc')
                : t('settings.backupScreen.cloudkitUnavailable')
            }
            onPress={cloudkitAvailable ? onImportFromCloudKit : undefined}
          />
          <Divider />
          <SettingsRow
            icon="cloud-upload"
            label={t('settings.backupScreen.cloudkitPush')}
            description={t('settings.backupScreen.cloudkitPushDesc')}
            onPress={cloudkitAvailable ? onPushToCloudKit : undefined}
          />
        </SettingsSection>
      ) : null}

      {provider === 'googledrive' ? (
        <SettingsSection title={t('settingsUi.googleDrive')}>
          {googleConfigured ? (
            <GoogleDriveAuth
              webClientId={GOOGLE_WEB_CLIENT_ID}
              iosClientId={GOOGLE_IOS_CLIENT_ID}
              hasToken={hasGoogleToken}
              busy={busy}
              onAuthenticated={onGoogleAuthenticated}
              onSignedOut={onGoogleSignedOut}
            />
          ) : (
            <View style={{ padding: Spacing.sm + 2 }}>
              <ThemedText variant="bodySmall" tone="secondary">
                {t('settings.backupScreen.googleNotConfigured')}
              </ThemedText>
            </View>
          )}
        </SettingsSection>
      ) : null}
    </SettingsScreenLayout>
  );
}

// Google Drive sign-in via the native Google Sign-In SDK. Mounted whenever
// Google Drive is the active provider (Android always, iOS opt-in). Replaces
// the old expo-auth-session browser flow, which Google rejects (400
// invalid_request) for native OAuth clients — those authenticate via the
// package name + SHA-1 (Android) or bundle ID (iOS), which this SDK uses.
function GoogleDriveAuth({
  webClientId,
  iosClientId,
  hasToken,
  busy,
  onAuthenticated,
  onSignedOut,
}: {
  webClientId?: string;
  iosClientId?: string;
  hasToken: boolean;
  busy: boolean;
  onAuthenticated: (accessToken: string) => void | Promise<void>;
  onSignedOut: () => void;
}) {
  const t = useT();
  const [working, setWorking] = useState(false);

  // Configure the SDK once, then restore any prior session without UI.
  useEffect(() => {
    const lib = GoogleSigninLib;
    if (!lib) return;
    let active = true;
    try {
      lib.GoogleSignin.configure({
        webClientId,
        iosClientId,
        scopes: [GOOGLE_DRIVE_APP_DATA_SCOPE],
      });
    } catch (err) {
      Logger.warn('[Backup] GoogleSignin.configure failed', err);
      return;
    }
    void (async () => {
      try {
        const res = await lib.GoogleSignin.signInSilently();
        if (!active || lib.isNoSavedCredentialFoundResponse(res)) return;
        const { accessToken } = await lib.GoogleSignin.getTokens();
        if (active && accessToken) await onAuthenticated(accessToken);
      } catch (err) {
        Logger.warn('[Backup] Google silent restore failed', err);
      }
    })();
    return () => {
      active = false;
    };
  }, [webClientId, iosClientId, onAuthenticated]);

  const signIn = useCallback(async () => {
    const lib = GoogleSigninLib;
    if (!lib) return;
    try {
      setWorking(true);
      hapticsBridge.tap();
      await lib.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const res = await lib.GoogleSignin.signIn();
      if (!lib.isSuccessResponse(res)) return; // user cancelled the picker
      const { accessToken } = await lib.GoogleSignin.getTokens();
      await onAuthenticated(accessToken);
      hapticsBridge.success();
    } catch (err) {
      Logger.error('[Backup] Google sign-in failed', err);
      Alert.alert(t('settingsUi.googleSignInFailed'), errorMessage(err));
    } finally {
      setWorking(false);
    }
  }, [onAuthenticated, t]);

  const signOut = useCallback(async () => {
    try {
      setWorking(true);
      await GoogleSigninLib?.GoogleSignin.signOut();
    } catch (err) {
      Logger.warn('[Backup] Google sign-out failed', err);
    } finally {
      setWorking(false);
      onSignedOut();
    }
  }, [onSignedOut]);

  return (
    <View style={{ padding: Spacing.sm + 2, gap: Spacing.sm }}>
      <ThemedText variant="bodySmall" tone="secondary">
        {hasToken
          ? t('settings.backupScreen.google.signedIn')
          : t('settings.backupScreen.google.signInPrompt')}
      </ThemedText>
      {hasToken ? (
        <ThemedButton
          label={t('settings.backupScreen.google.signOut')}
          onPress={signOut}
          size="md"
          variant="secondary"
          fullWidth
          disabled={busy || working}
        />
      ) : (
        <ThemedButton
          label={
            working
              ? t('settings.backupScreen.google.signingIn')
              : t('settings.backupScreen.google.signIn')
          }
          onPress={signIn}
          size="md"
          fullWidth
          disabled={busy || working}
        />
      )}
    </View>
  );
}

function Divider() {
  const { theme } = useTheme();
  return <View style={{ height: 1, marginLeft: 56, backgroundColor: theme.glassBorder }} />;
}

function ToggleRow({
  icon,
  label,
  description,
  value,
  onChange,
}: {
  icon: React.ComponentProps<typeof MaterialIcons>['name'];
  label: string;
  description?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.toggleRow}>
      <View style={[styles.toggleIcon, { backgroundColor: theme.background.tertiary }]}>
        <MaterialIcons name={icon} size={18} color={theme.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <ThemedText variant="titleMedium">{label}</ThemedText>
        {description ? (
          <ThemedText variant="bodySmall" tone="secondary">
            {description}
          </ThemedText>
        ) : null}
      </View>
      <ThemedSwitch value={value} onValueChange={onChange} />
    </View>
  );
}

function makeCloudBackup(): CloudBackup | null {
  let cloud: CloudBackup;
  try {
    cloud = CloudBackup.fromNativeModule();
  } catch (err) {
    Logger.warn('[Backup] react-native-cloud-storage not available in this build', err);
    return null;
  }
  const saved = kvGet(PROVIDER_KEY);
  if ((saved === 'icloud' || saved === 'googledrive') && saved !== cloud.getProvider()) {
    try {
      cloud.setProvider(saved);
    } catch (err) {
      Logger.warn('[Backup] could not restore saved provider', err);
    }
  }
  return cloud;
}

function providerLabel(provider: string): string {
  if (provider === 'icloud') return 'iCloud Drive';
  if (provider === 'googledrive') return 'Google Drive';
  return provider;
}

function scopeHint(
  provider: string,
  scope: CloudScope | null,
  t: (k: string, v?: Record<string, string | number>) => string
): string {
  if (!scope) return '';
  if (provider === 'icloud') {
    return scope === 'documents'
      ? t('settings.backupScreen.scope.icloudDocuments')
      : t('settings.backupScreen.scope.icloudPrivate');
  }
  if (provider === 'googledrive') {
    return scope === 'app_data'
      ? t('settings.backupScreen.scope.driveAppData')
      : t('settings.backupScreen.scope.driveRoot');
  }
  return t('settings.backupScreen.scope.other', { scope });
}

function describeSnapshot(env: BackupEnvelopeV1): string {
  return [
    `${env.db.userAnime.length} anime`,
    `${env.db.favorites.length} favorites`,
    `${env.db.ratings.length} ratings`,
    `${env.db.collectionFolders.length} folders`,
  ].join(' · ');
}

function describeLegacyCounts(
  counts: {
    ratingMigrationItems: number;
    userRatings: number;
    trackingItems: number;
    watchedItems: number;
    wishlistItems: number;
    folders: number;
  },
  t: Translate
): string {
  if (counts.ratingMigrationItems > 0) {
    return t('settingsUi.backup.count.migrationRatings', { count: counts.ratingMigrationItems });
  }
  return [
    t('settingsUi.backup.count.ratings', { count: counts.userRatings }),
    t('settingsUi.backup.count.tracking', { count: counts.trackingItems }),
    t('settingsUi.backup.count.watched', { count: counts.watchedItems }),
    t('settingsUi.backup.count.wishlist', { count: counts.wishlistItems }),
    t('settingsUi.backup.count.folders', { count: counts.folders }),
  ].join(' · ');
}

type Translate = ReturnType<typeof useT>;

function describeRestore(summary: RestoreSummary, t: Translate): string {
  return [
    t('settingsUi.backup.count.anime', { count: summary.userAnime }),
    t('settingsUi.backup.count.favorites', { count: summary.favorites }),
    t('settingsUi.backup.count.ratings', { count: summary.ratings }),
    t('settingsUi.backup.count.folders', { count: summary.collectionFolders }),
    t('settingsUi.backup.count.prefGroups', { count: summary.prefsRestored.length }),
  ].join(' · ');
}

function formatDiff(diff: RestoreDiff, t: Translate): string {
  const lines: string[] = [];
  const block = (label: string, d: { added: number; changed: number; identical: number }) => {
    if (d.added + d.changed === 0) return;
    lines.push(t('settingsUi.backup.diffLine', { label, added: d.added, changed: d.changed }));
  };
  block(t('settingsUi.backup.diffLabel.anime'), diff.userAnime);
  block(t('settingsUi.backup.diffLabel.favorites'), diff.favorites);
  block(t('settingsUi.backup.diffLabel.ratings'), diff.ratings);
  block(t('settingsUi.backup.diffLabel.folders'), diff.collectionFolders);
  block(t('settingsUi.backup.diffLabel.folderItems'), diff.collectionFolderItems);
  if (diff.pendingEdits > 0) {
    lines.push(t('settingsUi.backup.unsentEdits', { count: diff.pendingEdits }));
  }
  if (diff.prefsChanges.added.length + diff.prefsChanges.changed.length > 0) {
    lines.push(
      t('settingsUi.backup.prefsLine', {
        added: diff.prefsChanges.added.length,
        changed: diff.prefsChanges.changed.length,
      })
    );
  }
  return lines.join('\n') || t('settingsUi.backup.noDifferences');
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatRelative(
  date: Date,
  t: (k: string, v?: Record<string, string | number>) => string
): string {
  const seconds = Math.max(1, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return t('settings.backupScreen.relative.justNow');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('settings.backupScreen.relative.minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('settings.backupScreen.relative.hours', { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t('settings.backupScreen.relative.days', { count: days });
  return date.toLocaleDateString(getAppLanguageSync());
}

const styles = StyleSheet.create({
  statusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  statusIcon: {
    width: 40,
    height: 40,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xs,
  },
  toggleIcon: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textArea: {
    minHeight: 120,
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: Spacing.sm,
    ...Typography.bodySmall,
  },
});
