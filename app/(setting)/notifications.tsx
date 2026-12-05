import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import * as Notifications from 'expo-notifications';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { readableTextOn } from '../../components/themed';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  SettingsScreenLayout,
  SettingsRow,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { useNotifications } from '../../hooks/useNotifications';
import {
  notificationService,
  DEFAULT_PREFERENCES,
  NotificationPreferences,
  loadNotificationPrefsSync,
  refreshNotificationPrefs,
  saveNotificationPrefs,
} from '../../libs/services/notifications/notification-service';
import { getAppLanguageSync, useT } from '../../libs/i18n';
import { CapsText } from '../../components/themed/CapsText';
import { ThemedSwitch } from '../../components/themed/ThemedSwitch';
import { ProBadge } from '../../components/subscription/ProBadge';
import { animeNotificationService } from '../../modules/notifications/animeNotificationService';
import { PaywallSheet } from '../../components/subscription/PaywallSheet';
import { useSubscription } from '../../context/SubscriptionContext';
import {
  refreshAutoEpisodeReminders,
  resetAutoReminderThrottle,
} from '../../libs/services/notifications/auto-episode-reminders';

// Storage now lives on MMKV via notification-service.saveNotificationPrefs.

const LEAD_OPTIONS = [5, 15, 30, 60];

interface PendingNotification {
  identifier: string;
  title: string;
  body: string;
  scheduledFor?: Date;
  animeTitle?: string;
}

type GroupKey = 'today' | 'tomorrow' | 'thisWeek' | 'later';

const GROUP_LABEL_KEYS: Record<GroupKey, string> = {
  today: 'settings.notificationsScreen.group.today',
  tomorrow: 'settings.notificationsScreen.group.tomorrow',
  thisWeek: 'settings.notificationsScreen.group.thisWeek',
  later: 'settings.notificationsScreen.group.later',
};

function startOfDay(d: Date): Date {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function bucketize(date?: Date): GroupKey {
  if (!date) return 'later';
  const today = startOfDay(new Date());
  const target = startOfDay(date);
  const dayMs = 24 * 60 * 60 * 1000;
  const diff = Math.round((target.getTime() - today.getTime()) / dayMs);
  if (diff <= 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff < 7) return 'thisWeek';
  return 'later';
}

function formatScheduled(
  date: Date | undefined,
  t: (k: string, v?: Record<string, string | number>) => string
): string {
  if (!date) return t('settings.notificationsScreen.pending');
  return new Intl.DateTimeFormat(getAppLanguageSync(), {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
    .format(date)
    .replace(',', ' ·');
}

function extractScheduled(n: Notifications.NotificationRequest): Date | undefined {
  const trigger = n.trigger as {
    type?: string;
    date?: string | number;
    seconds?: number;
    value?: number;
  } | null;
  // Our own reminders carry the real fire time; after a relaunch iOS reports
  // the trigger as an interval, and `now + seconds` drifts later every minute.
  const fireAt = (n.content.data as { fireAt?: unknown } | null)?.fireAt;
  if (typeof fireAt === 'number') return new Date(fireAt);
  if (!trigger) return undefined;
  if (trigger.date) {
    const d = new Date(trigger.date);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  if (typeof trigger.seconds === 'number') {
    return new Date(Date.now() + trigger.seconds * 1000);
  }
  if (typeof trigger.value === 'number') {
    return new Date(trigger.value);
  }
  return undefined;
}

export default function NotificationsScreen() {
  const { theme } = useTheme();
  const t = useT();
  const { permission, scheduled, requestPermission, cancelAll, refreshSchedule } =
    useNotifications();
  // Seed sync from MMKV so the toggles render in their persisted state on
  // frame 1 instead of momentarily showing the defaults and flipping.
  const [prefs, setPrefs] = useState<NotificationPreferences>(loadNotificationPrefsSync);
  const [pending, setPending] = useState<PendingNotification[]>([]);
  const [pendingLoading, setPendingLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const fetchPending = useCallback(async () => {
    try {
      const items = await Notifications.getAllScheduledNotificationsAsync();
      const mapped: PendingNotification[] = items
        .map((n) => {
          const scheduledFor = extractScheduled(n);
          const data = n.content.data as { animeTitle?: string } | undefined;
          return {
            identifier: n.identifier,
            title: n.content.title ?? 'Reminder',
            body: n.content.body ?? '',
            scheduledFor,
            animeTitle: data?.animeTitle,
          };
        })
        .sort(
          (a, b) =>
            (a.scheduledFor?.getTime() ?? Infinity) - (b.scheduledFor?.getTime() ?? Infinity)
        );
      setPending(mapped);
    } catch (e) {
      console.warn('[Notifications] fetch scheduled failed:', e);
      setPending([]);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    setPendingLoading(true);
    fetchPending().finally(() => {
      if (mounted) setPendingLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, [fetchPending, scheduled.length]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refreshSchedule(), fetchPending()]);
    setRefreshing(false);
  }, [fetchPending, refreshSchedule]);

  const handleDeleteOne = useCallback(
    async (id: string) => {
      hapticsBridge.warning();
      try {
        await animeNotificationService.cancelByIdentifier(id);
        setPending((prev) => prev.filter((p) => p.identifier !== id));
        await refreshSchedule();
      } catch (e) {
        console.warn('[Notifications] cancel one failed:', e);
        hapticsBridge.error();
      }
    },
    [refreshSchedule]
  );

  const groupedPending = useMemo(() => {
    if (pending.length <= 5) {
      return [{ key: 'all' as const, label: '', items: pending }];
    }
    const buckets: Record<GroupKey, PendingNotification[]> = {
      today: [],
      tomorrow: [],
      thisWeek: [],
      later: [],
    };
    for (const item of pending) {
      buckets[bucketize(item.scheduledFor)].push(item);
    }
    return (Object.keys(buckets) as GroupKey[])
      .filter((k) => buckets[k].length > 0)
      .map((k) => ({ key: k, label: t(GROUP_LABEL_KEYS[k]), items: buckets[k] }));
  }, [pending, t]);

  const { isPro } = useSubscription();
  const [paywallVisible, setPaywallVisible] = useState(false);

  const setAutoReminders = async (enabled: boolean) => {
    await update({ ...prefs, autoEpisodeReminders: enabled });
    if (!enabled) return;
    resetAutoReminderThrottle();
    await refreshAutoEpisodeReminders(isPro);
    await refreshSchedule();
  };

  const update = async (next: NotificationPreferences) => {
    hapticsBridge.selection();
    const prev = prefs;
    setPrefs(next);
    saveNotificationPrefs(next);
    await refreshNotificationPrefs();
    if (next.dailyDigest && !prev.dailyDigest) {
      await notificationService.scheduleDailyDigest();
    } else if (!next.dailyDigest && prev.dailyDigest) {
      await notificationService.cancelByKind('daily_digest');
    }
    await refreshSchedule();
  };

  const handleRequestPermission = async () => {
    const status = await requestPermission();
    if (status.granted) {
      hapticsBridge.success();
    } else {
      hapticsBridge.error();
      Alert.alert(
        t('settingsUi.permissionRequiredOpenSystemSettingsTitle'),
        t('settingsUi.permissionRequiredOpenSystemSettingsMessage'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('tabs.schedule.openSettings'),
            onPress: () => Linking.openSettings(),
          },
        ]
      );
    }
  };

  const handleCancelAll = () => {
    Alert.alert(
      t('settingsUi.cancelAllRemindersYouCanTitle'),
      t('settingsUi.cancelAllRemindersYouCanMessage'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settingsUi.cancelAll'),
          style: 'destructive',
          onPress: async () => {
            await Notifications.cancelAllScheduledNotificationsAsync();
            await cancelAll();
            setPending([]);
            hapticsBridge.warning();
          },
        },
      ]
    );
  };

  // The OS enum ('undetermined') is not copy — show a localized state.
  const permissionLabel =
    permission.status === 'granted'
      ? t('settings.notificationsScreen.permissionStatus.granted')
      : permission.status === 'denied'
        ? t('settings.notificationsScreen.permissionStatus.denied')
        : t('settings.notificationsScreen.permissionStatus.undetermined');

  return (
    <SettingsScreenLayout
      title={t('settings.notifications')}
      subtitle={t('settings.notificationsScreen.subtitle', {
        count: pending.length,
        status: permissionLabel,
      })}
      refreshing={refreshing}
      onRefresh={onRefresh}>
      {!permission.granted ? (
        <View
          style={[
            styles.banner,
            {
              backgroundColor: theme.accent + '12',
              borderColor: theme.accent + '40',
            },
          ]}>
          <MaterialIcons name="notifications-off" size={22} color={theme.accent} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.bannerTitle, { color: theme.text.primary }]}>
              {t('settings.notificationsScreen.banner.title')}
            </Text>
            <Text style={[styles.bannerBody, { color: theme.text.secondary }]}>
              {t('settings.notificationsScreen.banner.body')}
            </Text>
          </View>
          <Pressable
            onPress={handleRequestPermission}
            accessibilityRole="button"
            accessibilityLabel={t('settings.notificationsScreen.banner.allow')}
            style={({ pressed }) => [
              styles.bannerAction,
              { backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 },
            ]}>
            <Text style={[styles.bannerActionLabel, { color: readableTextOn(theme.accent) }]}>
              {t('settings.notificationsScreen.banner.allow')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <PaywallSheet visible={paywallVisible} onClose={() => setPaywallVisible(false)} />
      <SettingsSection title={t('settings.notificationsScreen.section.whatToSend')}>
        <ToggleSwitchRow
          label={t('settings.notificationsScreen.episodeReminders')}
          description={t('settings.notificationsScreen.episodeRemindersDesc')}
          value={prefs.episodeReminders}
          onChange={(v) => update({ ...prefs, episodeReminders: v })}
          icon="notifications-active"
        />
        <Divider />
        <ToggleSwitchRow
          label={t('settings.notificationsScreen.autoEpisodeReminders')}
          value={isPro && prefs.episodeReminders && prefs.autoEpisodeReminders}
          onChange={(v) => void setAutoReminders(v)}
          onLocked={isPro ? undefined : () => setPaywallVisible(true)}
          icon="auto-awesome"
        />
        <Divider />
        <ToggleSwitchRow
          label={t('settings.notificationsScreen.dailyDigest')}
          description={t('settings.notificationsScreen.dailyDigestDesc')}
          value={prefs.dailyDigest}
          onChange={(v) => update({ ...prefs, dailyDigest: v })}
          icon="event-note"
        />
        <Divider />
        <ToggleSwitchRow
          label={t('settings.notificationsScreen.achievementAlerts')}
          description={t('settings.notificationsScreen.achievementAlertsDesc')}
          value={prefs.achievementAlerts}
          onChange={(v) => update({ ...prefs, achievementAlerts: v })}
          icon="emoji-events"
        />
        <Divider />
        <ToggleSwitchRow
          label={t('settings.notificationsScreen.pilgrimageEventReminders')}
          description={t('settings.notificationsScreen.pilgrimageEventRemindersDesc')}
          value={prefs.pilgrimageEventReminders}
          onChange={(v) => update({ ...prefs, pilgrimageEventReminders: v })}
          icon="place"
        />
      </SettingsSection>

      <SettingsSection title={t('settings.notificationsScreen.section.leadTime')}>
        {LEAD_OPTIONS.map((mins, idx) => (
          <View key={mins}>
            <Pressable
              onPress={() => update({ ...prefs, leadTimeMinutes: mins })}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                paddingHorizontal: Spacing.sm + 2,
                paddingVertical: Spacing.sm + 2,
                opacity: pressed ? 0.7 : 1,
              })}>
              <View
                style={[
                  styles.radio,
                  {
                    borderColor: prefs.leadTimeMinutes === mins ? theme.accent : theme.glassBorder,
                  },
                ]}>
                {prefs.leadTimeMinutes === mins ? (
                  <View style={[styles.radioInner, { backgroundColor: theme.accent }]} />
                ) : null}
              </View>
              <Text style={[styles.leadLabel, { color: theme.text.primary }]}>
                {t('settings.notificationsScreen.leadMinutes', { count: mins })}
              </Text>
            </Pressable>
            {idx < LEAD_OPTIONS.length - 1 ? <Divider /> : null}
          </View>
        ))}
      </SettingsSection>

      <SettingsSection
        title={
          pending.length > 0
            ? t('settings.notificationsScreen.section.scheduledWithCount', {
                count: pending.length,
              })
            : t('settings.notificationsScreen.section.scheduled')
        }>
        {pendingLoading && pending.length === 0 ? (
          <View style={styles.pendingLoader}>
            <ActivityIndicator color={theme.accent} />
          </View>
        ) : pending.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialIcons name="notifications-none" size={28} color={theme.text.tertiary} />
            <Text style={[styles.emptyLabel, { color: theme.text.secondary }]}>
              {t('settings.notificationsScreen.emptyState')}
            </Text>
          </View>
        ) : (
          groupedPending.map((group, gIdx) => (
            <View key={group.key}>
              {group.label ? (
                <CapsText style={[styles.groupHeader, { color: theme.text.secondary }]}>
                  {group.label}
                </CapsText>
              ) : null}
              {group.items.map((item, idx) => (
                <View key={item.identifier}>
                  <ScheduledRow
                    item={item}
                    onDelete={() => handleDeleteOne(item.identifier)}
                    t={t}
                  />
                  {idx < group.items.length - 1 ? <Divider /> : null}
                </View>
              ))}
              {gIdx < groupedPending.length - 1 ? <Divider /> : null}
            </View>
          ))
        )}
      </SettingsSection>

      <SettingsSection title={t('settings.notificationsScreen.section.manage')}>
        <SettingsRow
          icon="settings"
          label={t('settings.notificationsScreen.openSystemSettings')}
          onPress={() => Linking.openSettings()}
        />
        <Divider />
        <SettingsRow
          icon="delete-sweep"
          label={t('settings.notificationsScreen.cancelAll')}
          destructive
          onPress={handleCancelAll}
        />
      </SettingsSection>

      {Platform.OS === 'android' ? (
        <Text style={[styles.footnote, { color: theme.text.tertiary }]}>
          {t('settings.notificationsScreen.androidFootnote')}
        </Text>
      ) : null}
    </SettingsScreenLayout>
  );
}

function Divider() {
  const { theme } = useTheme();
  return <View style={{ height: 1, marginLeft: 56, backgroundColor: theme.glassBorder }} />;
}

function ScheduledRow({
  item,
  onDelete,
  t,
}: {
  item: PendingNotification;
  onDelete: () => void;
  t: (k: string, v?: Record<string, string | number>) => string;
}) {
  const { theme } = useTheme();
  const display = item.animeTitle ?? item.title;
  return (
    <View style={styles.scheduledRow}>
      <View style={[styles.scheduledIcon, { backgroundColor: theme.background.tertiary }]}>
        <MaterialIcons name="notifications-active" size={18} color={theme.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.scheduledTitle, { color: theme.text.primary }]} numberOfLines={1}>
          {display}
        </Text>
        <Text style={[styles.scheduledTime, { color: theme.text.secondary }]} numberOfLines={1}>
          {formatScheduled(item.scheduledFor, t)}
        </Text>
      </View>
      <Pressable
        onPress={onDelete}
        hitSlop={10}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, padding: 4 })}>
        <MaterialIcons name="close" size={20} color={theme.text.tertiary} />
      </Pressable>
    </View>
  );
}

function ToggleSwitchRow({
  icon,
  label,
  description,
  value,
  onChange,
  onLocked,
}: {
  icon: React.ComponentProps<typeof MaterialIcons>['name'];
  label: string;
  description?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  /** Set when the row needs Pro: shows the Pro badge instead of the switch. */
  onLocked?: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.toggleRow}>
      <View style={[styles.toggleIcon, { backgroundColor: theme.background.tertiary }]}>
        <MaterialIcons name={icon} size={18} color={theme.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.toggleLabel, { color: theme.text.primary }]}>{label}</Text>
        {description ? (
          <Text style={[styles.toggleDescription, { color: theme.text.secondary }]}>
            {description}
          </Text>
        ) : null}
      </View>
      {/* The row callers' update helper already fires the selection haptic. */}
      {onLocked ? (
        <Pressable
          onPress={onLocked}
          hitSlop={14}
          accessibilityRole="button"
          accessibilityLabel={label}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
          <ProBadge locked />
        </Pressable>
      ) : (
        <ThemedSwitch value={value} onValueChange={onChange} haptic={false} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  bannerTitle: {
    ...Typography.titleMedium,
  },
  bannerBody: {
    ...Typography.bodySmall,
    marginTop: 2,
  },
  bannerAction: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: Radius.card,
  },
  bannerActionLabel: {
    ...Typography.titleSmall,
    fontWeight: '700',
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Spacing.sm,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  leadLabel: {
    ...Typography.titleMedium,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm + 2,
  },
  toggleIcon: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleLabel: {
    ...Typography.titleMedium,
  },
  toggleDescription: {
    ...Typography.bodySmall,
    marginTop: 2,
  },
  footnote: {
    ...Typography.captionSmall,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
  },
  pendingLoader: {
    paddingVertical: Spacing.lg,
    alignItems: 'center',
  },
  emptyState: {
    paddingVertical: Spacing.lg,
    alignItems: 'center',
    gap: Spacing.xs,
  },
  emptyLabel: {
    ...Typography.bodyMedium,
  },
  scheduledRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm + 2,
  },
  scheduledIcon: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scheduledTitle: {
    ...Typography.titleSmall,
    fontWeight: '600',
  },
  scheduledTime: {
    ...Typography.captionSmall,
    marginTop: 2,
  },
  groupHeader: {
    ...Typography.captionSmall,
    textTransform: 'uppercase',
    letterSpacing: 1,
    paddingHorizontal: Spacing.sm + 2,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xs,
  },
});
