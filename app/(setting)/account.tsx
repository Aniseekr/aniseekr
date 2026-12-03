import { kavitaProvider } from '@/libs/services/providers/kavita-provider';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router, useFocusEffect } from 'expo-router';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useSubscription } from '../../context/SubscriptionContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ThemedButton, ThemedSwitch, ThemedText, contrastRatio } from '../../components/themed';
import { ThemedBottomSheet } from '../../components/themed/sheet';
import {
  SettingsScreenLayout,
  SettingsRow,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { ProBadge } from '../../components/subscription/ProBadge';
import { PaywallSheet } from '../../components/subscription/PaywallSheet';
import { SyncResultSummary, type SyncOutcome } from '../../components/settings/SyncResultSummary';
import { authService } from '../../libs/services/auth/auth-service';
import { offlineQueueService } from '../../libs/services/sync/offline-queue-service';
import { multiPlatformSyncService } from '../../libs/services/sync/multi-platform-sync-service';
import { conflictResolutionService } from '../../libs/services/sync/conflict-resolution-service';
import { isAutoSyncEnabled, setAutoSyncEnabled } from '../../libs/services/sync/auto-sync';
import { isAuthRequiresFormError } from '../../libs/services/auth/auth-errors';
import type { PlatformType } from '../../libs/services/auth/types';
import { PlatformAuthSheet, PlatformAuthInput } from '../../components/auth/PlatformAuthSheet';
import type { AuthFormKind } from '../../libs/services/auth/auth-errors';
import { useT } from '../../libs/i18n';

interface PlatformDef {
  id: PlatformType;
  name: string;
  icon: React.ComponentProps<typeof MaterialIcons>['name'];
  color: string;
}

const PLATFORMS: PlatformDef[] = [
  { id: 'anilist', name: 'AniList', icon: 'public', color: '#02A9FF' },
  { id: 'myanimelist', name: 'MyAnimeList', icon: 'data-usage', color: '#2E51A2' },
  { id: 'bangumi', name: 'Bangumi', icon: 'translate', color: '#F09199' },
  { id: 'kitsu', name: 'Kitsu', icon: 'collections', color: '#F75239' },
  { id: 'annict', name: 'Annict', icon: 'language', color: '#F65B5B' },
  { id: 'shikimori', name: 'Shikimori', icon: 'public', color: '#1E90FF' },
  { id: 'simkl', name: 'SIMKL', icon: 'movie', color: '#1B1B1B' },
  { id: 'kavita', name: 'Kavita', icon: 'menu-book', color: '#4A8B3C' },
];

interface SheetState {
  visible: boolean;
  platform: PlatformDef | null;
  kind: AuthFormKind | null;
  requiresServerUrl: boolean;
}

const HIDDEN_SHEET: SheetState = {
  visible: false,
  platform: null,
  kind: null,
  requiresServerUrl: false,
};

type AccountState = 'connected' | 'reauth' | 'none';

/**
 * Accounts & sync in one place: connect a platform and its list is imported
 * right away; one Sync button below a single status line; a connected
 * platform's row opens its own sheet, where Disconnect lives. Connection
 * checks, the job queue and conflict details are one row away (Diagnostics).
 */
export default function AccountScreen() {
  const { theme } = useTheme();
  const t = useT();
  const { isPro } = useSubscription();
  const [accounts, setAccounts] = useState<Record<PlatformType, AccountState> | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [sheet, setSheet] = useState<SheetState>(HIDDEN_SHEET);
  const [detail, setDetail] = useState<PlatformDef | null>(null);
  const [conflicts, setConflicts] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null);
  const [autoSync, setAutoSync] = useState(isAutoSyncEnabled);
  const [paywallVisible, setPaywallVisible] = useState(false);
  const syncingRef = useRef(false);

  const refreshAll = useCallback(async () => {
    await authService.initialize();
    const connected = new Set(authService.getConnectedPlatforms());
    const next = {} as Record<PlatformType, AccountState>;
    for (const p of PLATFORMS) {
      next[p.id] = !connected.has(p.id)
        ? 'none'
        : authService.requiresReauth(p.id)
          ? 'reauth'
          : 'connected';
    }
    setAccounts(next);
    try {
      setConflicts((await conflictResolutionService.listUnresolved()).length);
    } catch {
      setConflicts(null);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshAll();
    }, [refreshAll])
  );

  const anyConnected = accounts ? PLATFORMS.some((p) => accounts[p.id] === 'connected') : false;

  // Import and sync are the same merge; connecting runs it once by itself.
  const runSync = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    setOutcome(null);
    try {
      const result = await multiPlatformSyncService.syncAll();
      setOutcome({ kind: 'done', result });
      const failed = result.errors.some((e) => e.kind === 'reauth' || e.kind === 'fetch');
      if (failed) hapticsBridge.warning();
      else hapticsBridge.success();
    } catch (error) {
      console.error('[account] sync failed', error);
      setOutcome({ kind: 'failed' });
      hapticsBridge.warning();
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      void refreshAll();
    }
  }, [refreshAll]);

  const handleConnect = async (platform: PlatformDef) => {
    const tag = `[account:${platform.id}]`;
    setConnecting(true);
    let connected = false;
    try {
      const creds = await authService.signIn(platform.id);
      connected = !!creds;
      hapticsBridge.success();
    } catch (e) {
      if (isAuthRequiresFormError(e)) {
        setSheet({
          visible: true,
          platform,
          kind: e.kind,
          requiresServerUrl: e.requiresServerUrl,
        });
        return;
      }
      const errObj = e as { message?: string; code?: string; name?: string };
      console.error(`${tag} connect failed`, { name: errObj?.name, message: errObj?.message });
      hapticsBridge.error();
      Alert.alert(
        t('settings.accountScreen.connectFailed', { platform: platform.name }),
        e instanceof Error ? e.message : t('settingsUi.unknownError')
      );
    } finally {
      setConnecting(false);
      await refreshAll();
    }
    if (connected && platform.id !== 'kavita') void runSync();
  };

  const handleSheetSubmit = async (input: PlatformAuthInput) => {
    if (!sheet.platform || !sheet.kind) return;
    const platform = sheet.platform;
    if (sheet.kind === 'password') {
      if (!input.username || !input.password) {
        throw new Error(t('settings.accountScreen.usernamePasswordRequired'));
      }
      await authService.connectWithPassword(platform.id, input.username, input.password);
    } else {
      if (!input.apiKey) {
        throw new Error(t('settings.accountScreen.apiKeyRequired'));
      }
      if (platform.id === 'kavita') {
        if (!input.serverUrl) {
          throw new Error(t('settings.accountScreen.serverUrlRequired'));
        }
        // Reject bad keys / unreachable servers instead of saving them as "Connected".
        await kavitaProvider.verify(input.apiKey, input.serverUrl);
      }
      await authService.connectWithApiKey(platform.id, input.apiKey, input.serverUrl);
    }
    setSheet(HIDDEN_SHEET);
    await refreshAll();
    if (platform.id !== 'kavita') void runSync();
  };

  const handleDisconnect = (platform: PlatformDef) => {
    Alert.alert(
      t('settings.accountScreen.disconnectTitle', { platform: platform.name }),
      t('settings.accountScreen.footnote'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.accountScreen.disconnect'),
          style: 'destructive',
          onPress: async () => {
            setDetail(null);
            try {
              await authService.signOut(platform.id);
              await offlineQueueService.stopJobsForDisconnectedAccount(platform.id);
              hapticsBridge.warning();
            } catch {
              hapticsBridge.error();
            } finally {
              await refreshAll();
            }
          },
        },
      ]
    );
  };

  const handleDisconnectAll = () => {
    if (!accounts || !PLATFORMS.some((p) => accounts[p.id] !== 'none')) {
      Alert.alert(
        t('settingsUi.nothingToDisconnectYouAreTitle'),
        t('settingsUi.nothingToDisconnectYouAreMessage')
      );
      return;
    }
    Alert.alert(
      t('settingsUi.disconnectEverythingFromThisDeviceTitle'),
      t('settingsUi.disconnectEverythingFromThisDeviceMessage'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.accountScreen.disconnectAll'),
          style: 'destructive',
          onPress: async () => {
            try {
              await authService.signOut();
              await offlineQueueService.stopJobsForDisconnectedAccount();
              hapticsBridge.warning();
            } catch {
              hapticsBridge.error();
            } finally {
              await refreshAll();
            }
          },
        },
      ]
    );
  };

  const statusLabel = (state: AccountState) =>
    state === 'connected'
      ? t('settings.accountScreen.connected')
      : state === 'reauth'
        ? t('settings.accountScreen.needsReconnect')
        : t('settings.accountScreen.notConnected');

  return (
    <SettingsScreenLayout title={t('settings.accountsAndSync')}>
      {anyConnected ? (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
          ]}>
          <ThemedButton
            label={
              syncing ? t('settings.syncHubScreen.syncing') : t('settings.syncHubScreen.syncNow')
            }
            onPress={() => void runSync()}
            loading={syncing}
            disabled={syncing}
            fullWidth
          />
          {outcome ? (
            <SyncResultSummary
              outcome={outcome}
              onReconnect={() => undefined}
              onReviewConflicts={() => router.push('/(setting)/sync-hub')}
            />
          ) : null}
          {conflicts ? (
            <ThemedButton
              variant="ghost"
              size="sm"
              label={t('settings.syncResult.conflicts', { count: conflicts })}
              onPress={() => router.push('/(setting)/sync-hub')}
            />
          ) : null}
        </View>
      ) : null}

      <SettingsSection title={t('settings.accountScreen.section.platforms')} divided>
        {PLATFORMS.map((platform) => {
          const state = accounts?.[platform.id] ?? 'none';
          const linked = state !== 'none';
          return (
            <Pressable
              key={platform.id}
              disabled={!linked}
              onPress={() => {
                hapticsBridge.tap();
                setDetail(platform);
              }}
              accessibilityRole={linked ? 'button' : undefined}
              accessibilityLabel={`${platform.name}, ${statusLabel(state)}`}
              style={({ pressed }) => [styles.platformRow, pressed && styles.pressed]}>
              <View style={[styles.platformIcon, { backgroundColor: platform.color + '24' }]}>
                <MaterialIcons
                  name={platform.icon}
                  size={20}
                  color={
                    // A near-black brand mark (SIMKL) vanishes on the dark card.
                    contrastRatio(platform.color, theme.background.secondary) < 2
                      ? theme.text.primary
                      : platform.color
                  }
                />
              </View>
              <View style={styles.platformText}>
                <ThemedText variant="titleMedium">{platform.name}</ThemedText>
                {linked ? (
                  <ThemedText
                    variant="bodySmall"
                    style={{
                      color: state === 'connected' ? theme.status.success : theme.status.warning,
                    }}>
                    {statusLabel(state)}
                  </ThemedText>
                ) : null}
              </View>
              {state === 'connected' ? (
                <MaterialIcons name="chevron-right" size={20} color={theme.text.tertiary} />
              ) : (
                <ThemedButton
                  size="sm"
                  variant={state === 'reauth' ? 'secondary' : 'primary'}
                  label={
                    state === 'reauth'
                      ? t('settings.accountScreen.needsReconnect')
                      : t('settings.accountScreen.connect')
                  }
                  accessibilityLabel={`${t('settings.accountScreen.connect')} ${platform.name}`}
                  disabled={connecting}
                  onPress={() => void handleConnect(platform)}
                />
              )}
            </Pressable>
          );
        })}
      </SettingsSection>

      <SettingsSection>
        <SettingsRow
          icon="autorenew"
          label={t('settings.syncHubScreen.autoSync')}
          onPress={isPro ? undefined : () => setPaywallVisible(true)}
          rightSlot={
            isPro ? (
              <ThemedSwitch
                accessibilityLabel={t('settings.syncHubScreen.autoSync')}
                value={autoSync}
                onValueChange={(next) => {
                  setAutoSyncEnabled(next);
                  setAutoSync(next);
                }}
              />
            ) : (
              <ProBadge locked />
            )
          }
        />
        <SettingsRow
          icon="troubleshoot"
          label={t('settings.syncDiagnostics')}
          onPress={() => router.push('/(setting)/sync-hub')}
        />
        <SettingsRow
          icon="delete-forever"
          label={t('settings.accountScreen.disconnectAll')}
          onPress={() => {
            hapticsBridge.tap();
            handleDisconnectAll();
          }}
          destructive
        />
      </SettingsSection>

      <ThemedText variant="captionSmall" tone="tertiary" style={styles.footnote}>
        {t('settings.accountScreen.footnote')}
      </ThemedText>

      <ThemedBottomSheet visible={detail !== null} onClose={() => setDetail(null)}>
        {detail ? (
          <View style={styles.detailSheet}>
            <ThemedText variant="titleLarge" weight="800">
              {detail.name}
            </ThemedText>
            <ThemedText variant="bodyMedium" style={{ color: theme.status.success }}>
              {statusLabel(accounts?.[detail.id] ?? 'none')}
            </ThemedText>
            <ThemedButton
              variant="destructive"
              fullWidth
              label={t('settings.accountScreen.disconnect')}
              onPress={() => handleDisconnect(detail)}
            />
          </View>
        ) : null}
      </ThemedBottomSheet>

      <PaywallSheet visible={paywallVisible} onClose={() => setPaywallVisible(false)} />

      <PlatformAuthSheet
        visible={sheet.visible}
        platform={sheet.platform?.id ?? null}
        platformName={sheet.platform?.name ?? ''}
        kind={sheet.kind}
        requiresServerUrl={sheet.requiresServerUrl}
        onClose={() => setSheet(HIDDEN_SHEET)}
        onSubmit={handleSheetSubmit}
      />
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1 },
  platformRow: {
    minHeight: Size.minTouchTarget + 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm + 2,
  },
  platformIcon: {
    width: 36,
    height: 36,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  platformText: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  footnote: { paddingHorizontal: Spacing.md, paddingTop: Spacing.sm },
  detailSheet: { gap: Spacing.md, paddingBottom: Spacing.lg },
});
