import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import {
  SettingsRow,
  SettingsScreenLayout,
  SettingsSection,
} from '../../../components/setting/SettingsScreenLayout';
import { ThemedButton, ThemedSwitch, ThemedText } from '../../../components/themed';
import { PLATFORM_BRANDS, PlatformMark } from '../../../components/settings/platform-brand';
import { relativeTime } from '../../../components/settings/sync-format';
import { useT } from '../../../libs/i18n';
import { authService } from '../../../libs/services/auth/auth-service';
import type { PlatformType } from '../../../libs/services/auth/types';
import { offlineQueueService } from '../../../libs/services/sync/offline-queue-service';
import { lastPulledList } from '../../../libs/services/sync/remote-list-membership';
import {
  getSyncRoles,
  isSyncedPlatform,
  platformCapabilities,
  setReadPlatform,
  setWritePlatform,
  type PlatformCapabilities,
  type SyncRoles,
} from '../../../libs/services/sync/sync-roles';

const CAPS: (keyof PlatformCapabilities)[] = ['read', 'add', 'progress', 'score', 'remove'];

/**
 * One linked platform: who is signed in, what the platform can take, whether
 * this app reads from and writes to it, and the two bulk moves (bring its list
 * in, send the device's list there), each through the pick list. Disconnect
 * sits at the bottom, behind a confirmation.
 */
export default function PlatformDetailScreen() {
  const { theme } = useTheme();
  const t = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  const platform = id as PlatformType;
  const name = PLATFORM_BRANDS[platform]?.name ?? platform;
  const synced = isSyncedPlatform(platform);
  const can = synced ? platformCapabilities(platform) : null;

  const connected = () => authService.getConnectedPlatforms();
  const [roles, setRoles] = useState<SyncRoles>(() => getSyncRoles(connected()));
  const [pulled, setPulled] = useState<{ at: number; count: number } | null | undefined>();

  useFocusEffect(
    useCallback(() => {
      setRoles(getSyncRoles(authService.getConnectedPlatforms()));
      lastPulledList(platform)
        .then(setPulled)
        .catch(() => setPulled(null));
    }, [platform])
  );

  const reading = roles.read.includes(platform);
  const writing = roles.write.includes(platform);
  const reauth = authService.requiresReauth(platform);
  const username = authService.getCredentials(platform)?.username;

  const toggleRead = (on: boolean) => {
    const current = roles.read.filter((p) => p !== platform);
    if (on && roles.mode === 'simple' && current.length > 0) {
      const old = PLATFORM_BRANDS[current[0]]?.name ?? current[0];
      Alert.alert(
        t('settings.syncRoles.switchReadTitle', { platform: name }),
        t('settings.syncRoles.switchReadBody', { old }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('settings.syncRoles.switchRead', { platform: name }),
            onPress: () => setRoles(setReadPlatform(platform, true, connected())),
          },
        ]
      );
      return;
    }
    setRoles(setReadPlatform(platform, on, connected()));
  };

  const disconnect = () => {
    Alert.alert(
      t('settings.accountScreen.disconnectTitle', { platform: name }),
      t('settings.accountScreen.footnote'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.accountScreen.disconnect'),
          style: 'destructive',
          onPress: async () => {
            try {
              await authService.signOut(platform);
              await offlineQueueService.stopJobsForDisconnectedAccount(platform);
              hapticsBridge.warning();
              router.back();
            } catch {
              hapticsBridge.error();
            }
          },
        },
      ]
    );
  };

  const capLine = (cap: keyof PlatformCapabilities) => {
    if (!can || can[cap]) return undefined;
    return cap === 'progress' || cap === 'score' || cap === 'remove'
      ? t(`settings.syncRoles.capNo.${cap}`, { platform: name })
      : undefined;
  };

  return (
    <SettingsScreenLayout title={name}>
      <SettingsSection title={t('settings.syncRoles.account')}>
        <View style={styles.account}>
          <PlatformMark source={platform} size={44} />
          <View style={styles.accountText}>
            <ThemedText variant="titleMedium" numberOfLines={1}>
              {username ?? name}
            </ThemedText>
            {reauth ? (
              <ThemedText variant="bodySmall" style={{ color: theme.status.warning }}>
                {t('settings.accountScreen.needsReconnect')}
              </ThemedText>
            ) : pulled === undefined ? null : (
              <ThemedText variant="bodySmall" tone="secondary">
                {pulled
                  ? `${t('settings.syncRoles.lastRead', { time: relativeTime(pulled.at, t) })} · ${t(
                      'settings.syncRoles.listCount',
                      { count: pulled.count }
                    )}`
                  : t('settings.syncRoles.neverRead')}
              </ThemedText>
            )}
          </View>
        </View>
      </SettingsSection>

      {synced && can ? (
        <>
          <SettingsSection divided>
            <SettingsRow
              icon="download"
              label={t('settings.syncRoles.read')}
              description={t('settings.syncRoles.readHint')}
              rightSlot={
                <ThemedSwitch
                  accessibilityLabel={t('settings.syncRoles.read')}
                  value={reading}
                  disabled={!can.read}
                  onValueChange={toggleRead}
                />
              }
            />
            <SettingsRow
              icon="upload"
              label={t('settings.syncRoles.write')}
              description={
                reading ? t('settings.syncRoles.readLocked') : t('settings.syncRoles.writeHint')
              }
              rightSlot={
                <ThemedSwitch
                  accessibilityLabel={t('settings.syncRoles.write')}
                  value={writing}
                  disabled={reading || !can.add}
                  onValueChange={(on) => setRoles(setWritePlatform(platform, on, connected()))}
                />
              }
            />
          </SettingsSection>

          <SettingsSection title={t('settings.syncRoles.supports')}>
            <View style={styles.caps}>
              {CAPS.map((cap) => {
                const ok = can[cap];
                const line = capLine(cap);
                return (
                  <View key={cap} style={styles.cap} accessible>
                    <MaterialIcons
                      name={ok ? 'check' : 'close'}
                      size={18}
                      color={ok ? theme.status.success : theme.text.tertiary}
                    />
                    <View style={styles.capText}>
                      <ThemedText
                        variant="bodyMedium"
                        style={!ok ? { color: theme.text.tertiary } : undefined}>
                        {t(`settings.syncRoles.cap.${cap}`)}
                      </ThemedText>
                      {line ? (
                        <ThemedText variant="caption" tone="secondary">
                          {line}
                        </ThemedText>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          </SettingsSection>

          <SettingsSection divided>
            {can.read ? (
              <SettingsRow
                icon="move-to-inbox"
                label={t('settings.syncRoles.bringIn', { platform: name })}
                onPress={() =>
                  router.push({
                    pathname: '/(setting)/sync-review',
                    params: { mode: 'import', platform },
                  })
                }
              />
            ) : null}
            {can.add ? (
              <SettingsRow
                icon="outbox"
                label={t('settings.syncRoles.sendTo', { platform: name })}
                onPress={() =>
                  router.push({
                    pathname: '/(setting)/sync-review',
                    params: { mode: 'push', platform },
                  })
                }
              />
            ) : null}
          </SettingsSection>
        </>
      ) : null}

      <View style={styles.disconnect}>
        <ThemedButton
          variant="ghost"
          size="sm"
          label={t('settings.accountScreen.disconnect')}
          textStyle={{ color: theme.status.error }}
          haptic="warning"
          onPress={disconnect}
        />
      </View>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm + 2,
  },
  accountText: { flex: 1, gap: 2 },
  caps: { padding: Spacing.sm + 2, gap: Spacing.sm },
  cap: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  capText: { flex: 1, gap: 2 },
  disconnect: { alignItems: 'center', paddingTop: Spacing.lg },
});
