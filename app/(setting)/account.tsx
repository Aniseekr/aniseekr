import { kavitaProvider } from '@/libs/services/providers/kavita-provider';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router, useFocusEffect } from 'expo-router';
import { Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useSubscription } from '../../context/SubscriptionContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ThemedButton, ThemedSwitch, ThemedText } from '../../components/themed';
import {
  SettingsScreenLayout,
  SettingsRow,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { ProBadge } from '../../components/subscription/ProBadge';
import { PaywallSheet } from '../../components/subscription/PaywallSheet';
import { PLATFORM_BRANDS, PlatformMark } from '../../components/settings/platform-brand';
import { SyncStatusCard } from '../../components/settings/SyncStatusCard';
import { SyncConflictList } from '../../components/settings/SyncConflictList';
import { authService } from '../../libs/services/auth/auth-service';
import { offlineQueueService } from '../../libs/services/sync/offline-queue-service';
import { syncWithSnapshot } from '../../libs/services/sync/safe-sync';
import {
  conflictResolutionService,
  type ConflictRecord,
} from '../../libs/services/sync/conflict-resolution-service';
import { isAutoSyncEnabled, setAutoSyncEnabled } from '../../libs/services/sync/auto-sync';
import {
  getSyncRoles,
  isSyncedPlatform,
  setSyncMode,
  type SyncRoles,
} from '../../libs/services/sync/sync-roles';
import { isAuthRequiresFormError } from '../../libs/services/auth/auth-errors';
import type { PlatformType } from '../../libs/services/auth/types';
import { PlatformAuthSheet, PlatformAuthInput } from '../../components/auth/PlatformAuthSheet';
import type { AuthFormKind } from '../../libs/services/auth/auth-errors';
import { useT } from '../../libs/i18n';

interface PlatformDef {
  id: PlatformType;
  name: string;
}

const PLATFORMS: PlatformDef[] = (Object.keys(PLATFORM_BRANDS) as PlatformType[]).map((id) => ({
  id,
  name: PLATFORM_BRANDS[id].name,
}));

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
 * Accounts & sync in one place: a status card with one Sync button (the device
 * is snapshotted first, and the last sync can be undone), then anything to
 * review, then the platforms. Connection checks and the send queue live under
 * Advanced; on-device backups one row away.
 */
export default function AccountScreen() {
  const { theme } = useTheme();
  const t = useT();
  const { isPro } = useSubscription();
  const [accounts, setAccounts] = useState<Record<PlatformType, AccountState> | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [sheet, setSheet] = useState<SheetState>(HIDDEN_SHEET);
  const [roles, setRoles] = useState<SyncRoles | null>(null);
  const [conflicts, setConflicts] = useState<ConflictRecord[]>([]);
  const [queue, setQueue] = useState({ pending: 0, failed: 0 });
  const [autoSync, setAutoSync] = useState(isAutoSyncEnabled);
  const [paywallVisible, setPaywallVisible] = useState(false);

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
    setRoles(getSyncRoles([...connected]));
    try {
      setConflicts(await conflictResolutionService.listUnresolved());
    } catch {
      setConflicts([]);
    }
    try {
      const byPlatform = await offlineQueueService.getOutstandingByPlatform();
      let pending = 0;
      let failed = 0;
      for (const [platform, counts] of Object.entries(byPlatform)) {
        if (!counts || !connected.has(platform as PlatformType)) continue;
        pending += counts.pending + counts.running;
        failed += counts.dead;
      }
      setQueue({ pending, failed });
    } catch {
      setQueue({ pending: 0, failed: 0 });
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
    try {
      await syncWithSnapshot();
    } catch (error) {
      console.error('[account] sync after connect failed', error);
    } finally {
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

  const toggleAdvanced = (on: boolean) => {
    const linked = authService.getConnectedPlatforms();
    const current = getSyncRoles(linked);
    if (on || current.read.length <= 1) {
      setRoles(setSyncMode(on ? 'advanced' : 'simple', linked));
      return;
    }
    const keep = PLATFORM_BRANDS[current.read[0]]?.name ?? current.read[0];
    Alert.alert(
      t('settings.syncRoles.leaveAdvancedTitle'),
      t('settings.syncRoles.leaveAdvancedBody', { platform: keep }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.ok'), onPress: () => setRoles(setSyncMode('simple', linked)) },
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
        <SyncStatusCard
          pending={queue.pending}
          failed={queue.failed}
          toReview={conflicts.length}
          reading={roles?.read ?? []}
          onSynced={() => void refreshAll()}
        />
      ) : null}

      <SyncConflictList conflicts={conflicts} onResolved={() => void refreshAll()} />

      {anyConnected && roles ? (
        <ThemedText
          variant="bodySmall"
          tone={roles.read.length === 0 ? 'warning' : 'secondary'}
          style={styles.reading}>
          {roles.read.length === 0
            ? t('settings.syncRoles.noRead')
            : roles.read.length === 1
              ? t('settings.syncRoles.readingFrom', {
                  platform: PLATFORM_BRANDS[roles.read[0]]?.name ?? roles.read[0],
                })
              : t('settings.syncRoles.readingFromMany', { count: roles.read.length })}
        </ThemedText>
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
                router.push({ pathname: '/(setting)/platform/[id]', params: { id: platform.id } });
              }}
              accessibilityRole={linked ? 'button' : undefined}
              accessibilityLabel={`${platform.name}, ${statusLabel(state)}`}
              style={({ pressed }) => [styles.platformRow, pressed && styles.pressed]}>
              <PlatformMark source={platform.id} size={36} />
              <View style={styles.platformText}>
                <ThemedText variant="titleMedium">{platform.name}</ThemedText>
                {linked ? (
                  <ThemedText
                    variant="bodySmall"
                    style={{
                      color: state === 'connected' ? theme.status.success : theme.status.warning,
                    }}>
                    {state === 'connected'
                      ? (authService.getCredentials(platform.id)?.username ?? statusLabel(state))
                      : statusLabel(state)}
                  </ThemedText>
                ) : null}
              </View>
              {state === 'connected' ? (
                <View style={styles.roleIcons}>
                  {roles && isSyncedPlatform(platform.id) ? (
                    <>
                      <MaterialIcons
                        name="download"
                        size={18}
                        accessibilityLabel={t('settings.syncRoles.read')}
                        color={roles.read.includes(platform.id) ? theme.accent : theme.glassBorder}
                      />
                      <MaterialIcons
                        name="upload"
                        size={18}
                        accessibilityLabel={t('settings.syncRoles.write')}
                        color={roles.write.includes(platform.id) ? theme.accent : theme.glassBorder}
                      />
                    </>
                  ) : null}
                  <MaterialIcons name="chevron-right" size={20} color={theme.text.tertiary} />
                </View>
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
        {roles ? (
          <SettingsRow
            icon="call-merge"
            label={t('settings.syncRoles.advancedMode')}
            description={t('settings.syncRoles.advancedModeHint')}
            rightSlot={
              <ThemedSwitch
                accessibilityLabel={t('settings.syncRoles.advancedMode')}
                value={roles.mode === 'advanced'}
                onValueChange={toggleAdvanced}
              />
            }
          />
        ) : null}
        <SettingsRow
          icon="restore"
          label={t('settings.syncCenter.backups')}
          onPress={() => router.push('/(setting)/local-backups')}
        />
        <SettingsRow
          icon="tune"
          label={t('settings.syncCenter.advanced')}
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
  platformRow: {
    minHeight: Size.minTouchTarget + 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm + 2,
  },
  platformText: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  footnote: { paddingHorizontal: Spacing.md, paddingTop: Spacing.sm },
  roleIcons: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xxs },
  reading: { paddingHorizontal: Spacing.xs, marginBottom: -Spacing.xs },
});
