import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useT } from '../../libs/i18n';
import {
  syncChangeKey,
  type SyncChange,
} from '../../libs/services/sync/multi-platform-sync-service';
import { SettingsSection } from '../setting/SettingsScreenLayout';
import { ThemedText } from '../themed';
import { PLATFORM_BRANDS } from './platform-brand';
import { formatSyncValue } from './sync-format';

/** Local scores are 0–100; show them on the 0–10 scale the rest of the app uses. */
function shown(field: string | undefined, value: SyncChange['before']) {
  return field === 'score' && typeof value === 'number' ? value / 10 : value;
}

/**
 * Changes grouped by title, each one a row the user ticks. Titles the read
 * platforms disagree on show each platform's value instead; the user picks one.
 */
export function SyncReviewList({
  changes,
  selected,
  picks,
  onToggle,
  onPick,
}: {
  changes: SyncChange[];
  selected: ReadonlySet<string>;
  picks: ReadonlyMap<string, string | number>;
  onToggle: (key: string) => void;
  onPick: (key: string, value: string | number | null) => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const groups = useMemo(() => {
    const byTitle = new Map<string, { title: string; imageUrl?: string; rows: SyncChange[] }>();
    for (const change of changes) {
      const group = byTitle.get(change.animeId) ?? {
        title: change.title,
        imageUrl: change.imageUrl,
        rows: [],
      };
      group.rows.push(change);
      group.imageUrl ??= change.imageUrl;
      byTitle.set(change.animeId, group);
    }
    return [...byTitle.entries()];
  }, [changes]);

  const fieldName = (change: SyncChange) =>
    change.field ? t(`settings.syncCenter.field.${change.field}`) : '';
  const value = (change: SyncChange, v: SyncChange['before']) =>
    formatSyncValue(change.field ?? '', shown(change.field, v), t);

  return (
    <SettingsSection divided>
      {groups.map(([animeId, group]) => (
        <View key={animeId} style={styles.group}>
          <View style={styles.head}>
            {group.imageUrl ? (
              <Image
                source={{ uri: group.imageUrl }}
                style={[styles.poster, { backgroundColor: theme.background.tertiary }]}
                contentFit="cover"
                accessibilityIgnoresInvertColors
              />
            ) : (
              <View style={[styles.poster, { backgroundColor: theme.background.tertiary }]} />
            )}
            <ThemedText variant="bodyMedium" weight="600" numberOfLines={2} style={styles.title}>
              {group.title}
            </ThemedText>
          </View>
          {group.rows.map((change) => {
            const key = syncChangeKey(change);
            if (change.kind === 'disagree') {
              const picked = picks.get(key);
              return (
                <View key={key} style={styles.disagree}>
                  <ThemedText variant="bodySmall" tone="secondary">
                    {`${fieldName(change)} · ${t('settings.syncRoles.review.pickOne')}`}
                  </ThemedText>
                  {(change.candidates ?? []).map((c) => {
                    const on = picked === c.value;
                    return (
                      <Pressable
                        key={c.platform}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: on }}
                        onPress={() => {
                          hapticsBridge.selection();
                          onPick(key, on ? null : c.value);
                        }}
                        style={({ pressed }) => [styles.line, pressed && styles.pressed]}>
                        <MaterialIcons
                          name={on ? 'radio-button-checked' : 'radio-button-unchecked'}
                          size={22}
                          color={on ? theme.accent : theme.text.tertiary}
                        />
                        <ThemedText variant="bodyMedium" style={styles.lineText}>
                          {`${PLATFORM_BRANDS[c.platform]?.name ?? c.platform}  ${value(
                            change,
                            c.value
                          )}`}
                        </ThemedText>
                      </Pressable>
                    );
                  })}
                </View>
              );
            }
            const on = selected.has(key);
            const text =
              change.kind === 'added'
                ? t('settings.syncRoles.review.new')
                : `${fieldName(change)}  ${value(change, change.before)} → ${value(
                    change,
                    change.after
                  )}`;
            return (
              <Pressable
                key={key}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${group.title}, ${text}`}
                onPress={() => {
                  hapticsBridge.selection();
                  onToggle(key);
                }}
                style={({ pressed }) => [styles.line, pressed && styles.pressed]}>
                <MaterialIcons
                  name={on ? 'check-box' : 'check-box-outline-blank'}
                  size={22}
                  color={on ? theme.accent : theme.text.tertiary}
                />
                <ThemedText
                  variant="bodyMedium"
                  style={[styles.lineText, !on && { color: theme.text.tertiary }]}>
                  {text}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>
      ))}
    </SettingsSection>
  );
}

const styles = StyleSheet.create({
  group: { padding: Spacing.sm + 2, gap: Spacing.xxs },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  poster: { width: 36, height: 52, borderRadius: Radius.sm },
  title: { flex: 1 },
  disagree: { gap: 0, paddingTop: Spacing.xxs },
  line: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  lineText: { flex: 1 },
  pressed: { opacity: 0.7 },
});
