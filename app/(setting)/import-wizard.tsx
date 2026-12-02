import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Radius, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  SettingsRow,
  SettingsScreenLayout,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { ThemedButton, ThemedText } from '../../components/themed';
import { SyncResultSummary, type SyncOutcome } from '../../components/settings/SyncResultSummary';
import { useT } from '../../libs/i18n';
import { authService } from '../../libs/services/auth/auth-service';
import { PLATFORM_CONFIGS, type PlatformType } from '../../libs/services/auth/types';
import { multiPlatformSyncService } from '../../libs/services/sync/multi-platform-sync-service';

/** Accounts whose list can be read into the collection (Kavita is a manga server). */
const IMPORTABLE: readonly PlatformType[] = [
  'anilist',
  'myanimelist',
  'bangumi',
  'kitsu',
  'annict',
  'shikimori',
  'simkl',
];

type AccountState = 'connected' | 'reauth' | 'none';

/**
 * Import = pull every connected account's list into the local collection
 * through the same merge as sync: titles already present are merged by id,
 * local edits that are still pending win, removed titles stay removed.
 */
export default function ImportScreen() {
  const { theme } = useTheme();
  const t = useT();
  const [accounts, setAccounts] = useState<Record<PlatformType, AccountState> | null>(null);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null);
  const runningRef = useRef(false);

  const readAccounts = useCallback(async () => {
    await authService.initialize();
    const connected = new Set(authService.getConnectedPlatforms());
    const next = {} as Record<PlatformType, AccountState>;
    for (const platform of IMPORTABLE) {
      next[platform] = !connected.has(platform)
        ? 'none'
        : authService.requiresReauth(platform)
          ? 'reauth'
          : 'connected';
    }
    setAccounts(next);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void readAccounts();
    }, [readAccounts])
  );

  const ready = accounts ? IMPORTABLE.filter((p) => accounts[p] === 'connected') : [];
  const openAccounts = () => router.push('/(setting)/account');

  const runImport = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setOutcome(null);
    try {
      const result = await multiPlatformSyncService.syncAll();
      setOutcome({ kind: 'done', result });
      const failed = result.errors.some((e) => e.kind === 'reauth' || e.kind === 'fetch');
      if (failed) hapticsBridge.warning();
      else hapticsBridge.success();
    } catch (error) {
      console.error('[import] sync failed', error);
      setOutcome({ kind: 'failed' });
      hapticsBridge.warning();
    } finally {
      runningRef.current = false;
      setRunning(false);
      void readAccounts();
    }
  };

  const stateLabel = (state: AccountState) =>
    state === 'connected'
      ? t('settings.importWizard.connected')
      : state === 'reauth'
        ? t('settings.importWizard.needsReconnect')
        : t('settings.importWizard.notConnected');

  return (
    <SettingsScreenLayout
      title={t('settings.importWizard.title')}
      subtitle={t('settings.importWizard.subtitle')}>
      <SettingsSection title={t('settings.importWizard.accountsTitle')}>
        {IMPORTABLE.map((platform) => (
          <SettingsRow
            key={platform}
            label={PLATFORM_CONFIGS[platform].displayName}
            value={accounts ? stateLabel(accounts[platform]) : undefined}
            onPress={openAccounts}
          />
        ))}
      </SettingsSection>

      <View
        style={[
          styles.card,
          { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
        ]}>
        {accounts && ready.length === 0 ? (
          <>
            <ThemedText variant="bodyMedium" tone="secondary">
              {t('settings.importWizard.noAccounts')}
            </ThemedText>
            <ThemedButton
              size="lg"
              fullWidth
              label={t('settings.importWizard.connectCta')}
              onPress={openAccounts}
            />
          </>
        ) : (
          <ThemedButton
            size="lg"
            fullWidth
            label={
              running ? t('settings.importWizard.importing') : t('settings.importWizard.importCta')
            }
            loading={running}
            disabled={!accounts || running}
            onPress={() => void runImport()}
          />
        )}
        {outcome ? (
          <SyncResultSummary
            outcome={outcome}
            onReconnect={openAccounts}
            onReviewConflicts={() => router.push('/(setting)/sync-hub')}
          />
        ) : (
          <ThemedText variant="bodySmall" tone="secondary">
            {t('settings.importWizard.note')}
          </ThemedText>
        )}
      </View>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1 },
});
