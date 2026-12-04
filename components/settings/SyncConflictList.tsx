import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image } from 'expo-image';
import { Radius, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useT } from '../../libs/i18n';
import {
  conflictResolutionService,
  type ConflictRecord,
  type ConflictSource,
} from '../../libs/services/sync/conflict-resolution-service';
import { ThemedButton, ThemedIconButton, ThemedText } from '../themed';
import { PlatformMark } from './platform-brand';
import { formatSyncValue, sourceName } from './sync-format';

interface Choice {
  label: string;
  sources: ConflictSource[];
}

/** Sides that say the same thing become one choice; this device's comes first. */
function choicesOf(conflict: ConflictRecord, t: ReturnType<typeof useT>): Choice[] {
  const byValue = new Map<string, Choice>();
  for (const entry of conflict.values) {
    if (
      !entry ||
      typeof entry.platform !== 'string' ||
      (typeof entry.value !== 'string' && typeof entry.value !== 'number')
    ) {
      continue;
    }
    const label = formatSyncValue(conflict.field, entry.value, t);
    const choice = byValue.get(label) ?? { label, sources: [] };
    choice.sources.push(entry.platform);
    byValue.set(label, choice);
  }
  const hasDevice = (c: Choice) => c.sources.includes('local');
  return [...byValue.values()].sort(
    (a, b) => Number(hasDevice(b)) - Number(hasDevice(a)) || b.sources.length - a.sources.length
  );
}

/**
 * Titles where this device and the platforms disagree. One card per title and
 * field; each distinct value is one button, marked with who has it. Nothing
 * changes until the user picks; ✕ leaves both sides as they are.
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

  const run = async (id: number | 'all', work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(id);
    setFailed(null);
    try {
      await work();
      hapticsBridge.selection();
    } catch {
      if (typeof id === 'number') setFailed(id);
      hapticsBridge.warning();
    } finally {
      busyRef.current = false;
      setBusy(null);
      onResolved();
    }
  };

  const withDevice = conflicts.filter((c) => c.values.some((v) => v?.platform === 'local'));
  const keepAllDevice = () =>
    run('all', async () => {
      for (const conflict of withDevice) {
        await conflictResolutionService.resolveManually(conflict.id, 'local').catch(() => {
          setFailed(conflict.id);
        });
      }
    });

  return (
    <View style={styles.list}>
      <View style={styles.header}>
        <ThemedText variant="titleMedium" weight="700" style={styles.headerText}>
          {t('settings.syncCenter.reviewTitle')} · {conflicts.length}
        </ThemedText>
        {withDevice.length > 0 ? (
          <ThemedButton
            size="sm"
            variant="secondary"
            icon={<PlatformMark source="local" size={18} />}
            label={t('settings.syncCenter.useAllDevice')}
            loading={busy === 'all'}
            disabled={busy !== null}
            onPress={() => void keepAllDevice()}
          />
        ) : null}
      </View>
      {conflicts.map((conflict) => {
        const choices = choicesOf(conflict, t);
        // A title that is not on this device has nothing here to write to.
        const writable = conflict.values.some((v) => v?.platform === 'local');
        return (
          <View
            key={conflict.id}
            style={[
              styles.card,
              { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
            ]}>
            <View style={styles.cardHeader}>
              <Image
                source={conflict.imageUrl ? { uri: conflict.imageUrl } : undefined}
                style={[styles.poster, { backgroundColor: theme.background.tertiary }]}
                contentFit="cover"
                accessibilityIgnoresInvertColors
              />
              <View style={styles.cardTitle}>
                <ThemedText variant="bodyMedium" weight="600" numberOfLines={2}>
                  {conflict.title ?? t('settings.syncCenter.unknownTitle')}
                </ThemedText>
                <View style={styles.fieldRow}>
                  <MaterialIcons
                    name={
                      conflict.field === 'score'
                        ? 'star-outline'
                        : conflict.field === 'progress'
                          ? 'play-circle-outline'
                          : 'bookmark-border'
                    }
                    size={14}
                    color={theme.text.tertiary}
                  />
                  <ThemedText variant="caption" tone="secondary">
                    {t(`settings.syncCenter.field.${conflict.field}`)}
                  </ThemedText>
                </View>
              </View>
              <ThemedIconButton
                variant="ghost"
                accessibilityLabel={t('settings.syncCenter.dismiss')}
                icon={(c) => <MaterialIcons name="close" size={18} color={c} />}
                disabled={busy !== null}
                onPress={() =>
                  void run(conflict.id, () => conflictResolutionService.dismiss(conflict.id))
                }
              />
            </View>
            {writable ? (
              <View style={styles.choices}>
                {choices.map((choice) => {
                  const pick = choice.sources.includes('local') ? 'local' : choice.sources[0];
                  return (
                    <ThemedButton
                      key={choice.label}
                      fullWidth
                      variant={choice.sources.includes('local') ? 'primary' : 'secondary'}
                      accessibilityLabel={`${choice.sources
                        .map((s) => sourceName(s, t))
                        .join(', ')}: ${choice.label}`}
                      icon={
                        <View style={styles.marks}>
                          {choice.sources.map((source, index) => (
                            <View key={source} style={index > 0 ? styles.overlap : undefined}>
                              <PlatformMark source={source} size={22} />
                            </View>
                          ))}
                        </View>
                      }
                      label={choice.label}
                      loading={busy === conflict.id}
                      disabled={busy !== null}
                      onPress={() =>
                        void run(conflict.id, () =>
                          conflictResolutionService.resolveManually(conflict.id, pick)
                        )
                      }
                    />
                  );
                })}
              </View>
            ) : (
              <View style={styles.readOnly}>
                {choices.map((choice) => (
                  <View key={choice.label} style={styles.readOnlyRow}>
                    <View style={styles.marks}>
                      {choice.sources.map((source, index) => (
                        <View key={source} style={index > 0 ? styles.overlap : undefined}>
                          <PlatformMark source={source} size={20} />
                        </View>
                      ))}
                    </View>
                    <ThemedText variant="bodySmall">{choice.label}</ThemedText>
                  </View>
                ))}
              </View>
            )}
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
  card: { gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1 },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.xs },
  cardTitle: { flex: 1, gap: 2 },
  poster: { width: 36, height: 52, borderRadius: Radius.sm },
  fieldRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xxs },
  choices: { gap: Spacing.xs },
  readOnly: { gap: Spacing.xs },
  readOnlyRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  marks: { flexDirection: 'row', alignItems: 'center' },
  overlap: { marginLeft: -6 },
});
