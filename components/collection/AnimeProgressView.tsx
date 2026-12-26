import { memo, useState } from 'react';
import { useChanged } from '../../libs/utils/use-changed';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAvoidingView, KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import type { TranslationKey } from '../../libs/i18n';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { RatingSlider } from '../common/RatingSlider';
import { AnimeStatus, AnimeStatusBadge } from '../common/AnimeStatusBadge';
import { ThemedBottomSheet, readableTextOn } from '../themed';
import { CapsText } from '../themed/CapsText';

export interface AnimeProgress {
  status: AnimeStatus;
  score: number;
  episodesWatched: number;
  totalEpisodes?: number;
  rewatchCount: number;
  notes: string;
  startDate?: string;
  endDate?: string;
}

export const DEFAULT_PROGRESS: AnimeProgress = {
  status: 'planning',
  score: 0,
  episodesWatched: 0,
  rewatchCount: 0,
  notes: '',
};

const STATUS_OPTIONS: {
  key: AnimeStatus;
  labelKey: TranslationKey;
  icon: React.ComponentProps<typeof MaterialIcons>['name'];
}[] = [
  { key: 'watching', labelKey: 'commonUi.watching', icon: 'play-circle-filled' },
  { key: 'completed', labelKey: 'commonUi.completed', icon: 'check-circle' },
  { key: 'on_hold', labelKey: 'collectionUi.onHold', icon: 'pause-circle-filled' },
  { key: 'dropped', labelKey: 'commonUi.dropped', icon: 'cancel' },
  { key: 'planning', labelKey: 'collectionUi.planToWatch', icon: 'bookmark' },
  { key: 'rewatching', labelKey: 'commonUi.rewatching', icon: 'replay' },
];

interface AnimeProgressViewProps {
  visible: boolean;
  animeTitle: string;
  totalEpisodes?: number;
  progress?: AnimeProgress;
  onClose: () => void;
  onSave: (progress: AnimeProgress) => void;
}

function AnimeProgressViewComponent({
  visible,
  animeTitle,
  totalEpisodes,
  progress,
  onClose,
  onSave,
}: AnimeProgressViewProps) {
  const { theme } = useTheme();
  const t = useT();
  const activeFg = readableTextOn(theme.accent);
  const [draft, setDraft] = useState<AnimeProgress>(progress ?? DEFAULT_PROGRESS);

  // On opening only: `progress` is a new object on every parent render, and
  // following it would throw away what is being edited.
  if (useChanged(visible) && visible) {
    setDraft({ ...DEFAULT_PROGRESS, ...progress, totalEpisodes });
  }

  const update = <K extends keyof AnimeProgress>(key: K, value: AnimeProgress[K]) => {
    hapticsBridge.selection();
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    hapticsBridge.success();
    onSave(draft);
    onClose();
  };

  const handleEpisodesDelta = (delta: number) => {
    const next = Math.max(0, Math.min(totalEpisodes ?? 9999, (draft.episodesWatched ?? 0) + delta));
    update('episodesWatched', next);
  };

  return (
    <ThemedBottomSheet visible={visible} onClose={onClose} maxHeightPct={0.92}>
      <KeyboardAvoidingView behavior="padding">
        <SafeAreaView edges={['bottom']}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                {t('collectionUi.trackProgress')}
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]} numberOfLines={1}>
                {animeTitle}
              </Text>
            </View>
            <AnimeStatusBadge status={draft.status} />
          </View>

          <KeyboardAwareScrollView
            showsVerticalScrollIndicator={false}
            bottomOffset={20}
            keyboardShouldPersistTaps="handled">
            <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
              {t('commonUi.status')}
            </CapsText>
            <View style={styles.statusGrid}>
              {STATUS_OPTIONS.map((opt) => {
                const active = draft.status === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => update('status', opt.key)}
                    style={({ pressed }) => [
                      styles.statusItem,
                      {
                        backgroundColor: active ? theme.accent : theme.background.tertiary,
                        borderColor: active ? theme.accent : theme.glassBorder,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}>
                    <MaterialIcons
                      name={opt.icon}
                      size={18}
                      color={active ? activeFg : theme.text.primary}
                    />
                    <Text
                      style={[
                        styles.statusLabel,
                        { color: active ? activeFg : theme.text.primary },
                      ]}>
                      {t(opt.labelKey)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {draft.status !== 'planning' ? (
              <>
                <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
                  {t('commonUi.episodes')}
                </CapsText>
                <View
                  style={[
                    styles.counterRow,
                    {
                      backgroundColor: theme.background.tertiary,
                      borderColor: theme.glassBorder,
                    },
                  ]}>
                  <Pressable
                    onPress={() => handleEpisodesDelta(-1)}
                    style={[styles.counterButton, { borderColor: theme.glassBorder }]}>
                    <MaterialIcons name="remove" size={20} color={theme.text.primary} />
                  </Pressable>
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <Text style={[styles.counterValue, { color: theme.text.primary }]}>
                      {draft.episodesWatched}
                      {totalEpisodes ? (
                        <Text style={[styles.counterTotal, { color: theme.text.tertiary }]}>
                          {' '}
                          / {totalEpisodes}
                        </Text>
                      ) : null}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => handleEpisodesDelta(1)}
                    style={[styles.counterButton, { borderColor: theme.glassBorder }]}>
                    <MaterialIcons name="add" size={20} color={theme.text.primary} />
                  </Pressable>
                </View>
              </>
            ) : null}

            {draft.status === 'rewatching' ? (
              <>
                <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
                  {t('collectionUi.rewatches')}
                </CapsText>
                <View
                  style={[
                    styles.counterRow,
                    {
                      backgroundColor: theme.background.tertiary,
                      borderColor: theme.glassBorder,
                    },
                  ]}>
                  <Pressable
                    onPress={() =>
                      update('rewatchCount', Math.max(0, (draft.rewatchCount ?? 0) - 1))
                    }
                    style={[styles.counterButton, { borderColor: theme.glassBorder }]}>
                    <MaterialIcons name="remove" size={20} color={theme.text.primary} />
                  </Pressable>
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <Text style={[styles.counterValue, { color: theme.text.primary }]}>
                      {draft.rewatchCount ?? 0}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => update('rewatchCount', (draft.rewatchCount ?? 0) + 1)}
                    style={[styles.counterButton, { borderColor: theme.glassBorder }]}>
                    <MaterialIcons name="add" size={20} color={theme.text.primary} />
                  </Pressable>
                </View>
              </>
            ) : null}

            {draft.status !== 'planning' ? (
              <>
                <View style={styles.scoreHeaderRow}>
                  <CapsText
                    style={[styles.sectionLabel, { color: theme.text.secondary, marginTop: 0 }]}>
                    {t('commonUi.score')}
                  </CapsText>
                  {draft.score > 0 ? (
                    <Pressable
                      onPress={() => update('score', 0)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t('common.clear')}>
                      <Text style={[styles.clearScoreText, { color: theme.text.tertiary }]}>
                        {t('common.clear')}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                <View style={styles.scoreRow}>
                  <Text
                    style={[
                      styles.scoreValue,
                      { color: draft.score > 0 ? theme.accent : theme.text.tertiary },
                    ]}>
                    {draft.score > 0 ? draft.score.toFixed(1) : '—'}
                  </Text>
                  {draft.score > 0 ? (
                    <Text style={[styles.scoreMax, { color: theme.text.tertiary }]}>/ 10</Text>
                  ) : null}
                </View>
                <RatingSlider
                  value={draft.score}
                  onChange={(v) => update('score', v)}
                  width={300}
                  step={0.5}
                />
              </>
            ) : null}

            <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
              {t('collectionUi.notes')}
            </CapsText>
            <TextInput
              value={draft.notes}
              onChangeText={(v) => setDraft((p) => ({ ...p, notes: v }))}
              placeholder={t('collectionUi.personalNotes')}
              placeholderTextColor={theme.text.tertiary}
              multiline
              style={[
                styles.notesInput,
                {
                  backgroundColor: theme.background.tertiary,
                  borderColor: theme.glassBorder,
                  color: theme.text.primary,
                },
              ]}
            />
          </KeyboardAwareScrollView>

          <View style={styles.footerRow}>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [
                styles.footerButton,
                styles.cancelButton,
                { borderColor: theme.glassBorder, opacity: pressed ? 0.7 : 1 },
              ]}>
              <Text style={[styles.cancelLabel, { color: theme.text.secondary }]}>
                {t('common.cancel')}
              </Text>
            </Pressable>
            <Pressable
              onPress={handleSave}
              style={({ pressed }) => [
                styles.footerButton,
                { backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 },
              ]}>
              <Text style={[styles.confirmLabel, { color: activeFg }]}>
                {t('collectionUi.saveProgress')}
              </Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ThemedBottomSheet>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    marginBottom: Spacing.sm,
  },
  title: {
    ...Typography.headlineSmall,
  },
  subtitle: {
    ...Typography.bodySmall,
    marginTop: 2,
  },
  sectionLabel: {
    ...Typography.captionSmall,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
  },
  statusGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  statusLabel: {
    ...Typography.titleSmall,
    fontWeight: '600',
  },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  counterButton: {
    width: 40,
    height: 40,
    borderRadius: Radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterValue: {
    ...Typography.headlineSmall,
  },
  counterTotal: {
    ...Typography.bodyMedium,
  },
  scoreHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Spacing.md,
  },
  clearScoreText: {
    ...Typography.caption,
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 6,
    marginTop: Spacing.xs,
  },
  scoreValue: {
    ...Typography.headlineLarge,
    fontWeight: '800',
  },
  scoreMax: {
    ...Typography.bodyLarge,
    fontWeight: '600',
  },
  notesInput: {
    minHeight: 80,
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.sm + 2,
    ...Typography.bodyMedium,
    textAlignVertical: 'top',
  },
  footerRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  footerButton: {
    flex: 1,
    paddingVertical: Spacing.sm + 2,
    borderRadius: Radius.card,
    alignItems: 'center',
  },
  cancelButton: {
    borderWidth: 1,
  },
  cancelLabel: {
    ...Typography.titleMedium,
  },
  confirmLabel: {
    ...Typography.titleMedium,
    fontWeight: '700',
  },
});

export const AnimeProgressView = memo(AnimeProgressViewComponent);
