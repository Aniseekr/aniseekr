/**
 * Structured non-UGC report sheet for legal streaming links.
 *
 * Users pick a structured reason (broken link, wrong page, removed, wrong
 * language, or missing platform) and optionally add a short note (<= 200 chars).
 * Reports enter the D1 review inbox; nothing is edited directly on the client.
 */

import { useState } from 'react';
import { useChanged } from '../../libs/utils/use-changed';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Size, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { WatchOption } from '../../libs/services/streaming/streaming-resolver';
import {
  getWatchCatalogVersionSync,
  submitWatchReport,
  type WatchReportReason,
} from '../../libs/services/streaming/watch-availability';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  ThemedBottomSheet,
  ThemedButton,
  ThemedIconButton,
  ThemedText,
  withAlpha,
} from '../themed';

export interface WatchReportTarget {
  animeId: number;
  option?: WatchOption | null;
  defaultReason?: WatchReportReason;
  reportedRegion?: string | null;
}

interface Props {
  target: WatchReportTarget | null;
  onClose: () => void;
}

const SOURCE_REASONS: WatchReportReason[] = [
  'wrong_page',
  'broken_link',
  'removed',
  'wrong_language',
];

const REASON_LABEL_KEY: Record<WatchReportReason, string> = {
  wrong_page: 'anime.watch.reportReasonWrongPage',
  broken_link: 'anime.watch.reportReasonBrokenLink',
  removed: 'anime.watch.reportReasonRemoved',
  wrong_language: 'anime.watch.reportReasonWrongLanguage',
  missing_platform: 'anime.watch.reportReasonMissingPlatform',
};

export function WatchReportSheet({ target, onClose }: Props) {
  const { theme } = useTheme();
  const t = useT();

  const isMissingPlatform = !target?.option;
  const [reason, setReason] = useState<WatchReportReason>('wrong_page');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<'idle' | 'sent' | 'error'>('idle');

  if (useChanged(target) && target) {
    setReason(target.defaultReason ?? (target.option ? 'wrong_page' : 'missing_platform'));
    setNote('');
    setSubmitting(false);
    setStatus('idle');
  }

  const handleSubmit = async () => {
    if (!target || submitting) return;
    setSubmitting(true);
    setStatus('idle');
    const res = await submitWatchReport({
      animeId: target.animeId,
      availabilityId: target.option?.availabilityId,
      platformId: target.option?.platformId ?? undefined,
      reason,
      dataVersion: getWatchCatalogVersionSync(target.animeId),
      reportedRegion: target.reportedRegion ?? undefined,
      note: note.trim() || undefined,
    });
    setSubmitting(false);
    if (res.ok) {
      hapticsBridge.success();
      setStatus('sent');
    } else {
      hapticsBridge.warning();
      setStatus('error');
    }
  };

  return (
    <ThemedBottomSheet visible={target !== null} onClose={onClose} maxHeightPct={0.82}>
      {target ? (
        <>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <ThemedText variant="headlineSmall">
                {isMissingPlatform
                  ? t('anime.watch.reportMissingTitle')
                  : t('anime.watch.reportSourceTitle')}
              </ThemedText>
              {target.option ? (
                <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
                  {target.option.publisherLabel
                    ? `${target.option.displayName} · ${target.option.publisherLabel}`
                    : target.option.displayName}
                </ThemedText>
              ) : null}
            </View>
            <ThemedIconButton
              variant="ghost"
              accessibilityLabel={t('common.close')}
              onPress={onClose}
              icon={(color) => <Ionicons name="close" size={20} color={color} />}
            />
          </View>

          <ScrollView
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            {status === 'sent' ? (
              <View style={styles.sentBox}>
                <View
                  style={[
                    styles.sentIcon,
                    { backgroundColor: withAlpha(theme.status.success, 0.16) },
                  ]}>
                  <Ionicons name="checkmark" size={28} color={theme.status.success} />
                </View>
                <ThemedText variant="titleMedium" style={styles.centered}>
                  {t('anime.watch.reportThanksTitle')}
                </ThemedText>
                <ThemedText variant="bodySmall" tone="secondary" style={styles.centered}>
                  {t('anime.watch.reportThanksBody')}
                </ThemedText>
                <ThemedButton
                  label={t('common.done')}
                  onPress={onClose}
                  fullWidth
                  size="md"
                  style={styles.doneBtn}
                />
              </View>
            ) : (
              <>
                {!isMissingPlatform ? (
                  <View style={styles.chipWrap}>
                    {SOURCE_REASONS.map((r) => {
                      const active = reason === r;
                      return (
                        <Pressable
                          key={r}
                          onPress={() => {
                            hapticsBridge.selection();
                            setReason(r);
                          }}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: active }}
                          style={[
                            styles.reasonChip,
                            {
                              borderColor: active ? theme.accent : theme.glassBorder,
                              backgroundColor: active
                                ? withAlpha(theme.accent, 0.14)
                                : theme.background.secondary,
                            },
                          ]}>
                          <ThemedText
                            variant="bodySmall"
                            weight={active ? '700' : '500'}
                            style={{ color: active ? theme.accent : theme.text.primary }}>
                            {t(REASON_LABEL_KEY[r] as Parameters<typeof t>[0])}
                          </ThemedText>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                <View style={styles.inputGroup}>
                  <ThemedText variant="caption" tone="secondary" weight="600">
                    {isMissingPlatform
                      ? t('anime.watch.reportMissingNoteLabel')
                      : t('anime.watch.reportNoteLabel')}
                  </ThemedText>
                  <TextInput
                    value={note}
                    onChangeText={(v) => setNote(v.slice(0, 200))}
                    placeholder={
                      isMissingPlatform
                        ? t('anime.watch.reportMissingPlaceholder')
                        : t('anime.watch.reportNotePlaceholder')
                    }
                    placeholderTextColor={theme.text.tertiary}
                    multiline
                    maxLength={200}
                    style={[
                      styles.noteInput,
                      {
                        color: theme.text.primary,
                        backgroundColor: theme.background.secondary,
                        borderColor: theme.glassBorder,
                      },
                    ]}
                  />
                  <ThemedText variant="captionSmall" tone="tertiary" style={styles.charCount}>
                    {note.length}/200
                  </ThemedText>
                </View>

                {status === 'error' ? (
                  <ThemedText variant="caption" tone="error">
                    {t('anime.watch.reportSubmitError')}
                  </ThemedText>
                ) : null}

                <ThemedButton
                  label={
                    submitting ? t('anime.watch.reportSubmitting') : t('anime.watch.reportSubmit')
                  }
                  onPress={() => void handleSubmit()}
                  disabled={submitting}
                  fullWidth
                  size="md"
                />
              </>
            )}
          </ScrollView>
        </>
      ) : null}
    </ThemedBottomSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  body: {
    gap: Spacing.md,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.lg,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  reasonChip: {
    minHeight: Size.minTouchTarget,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.chip,
    borderWidth: 1,
    justifyContent: 'center',
  },
  inputGroup: {
    gap: Spacing.xs,
  },
  noteInput: {
    ...Typography.bodyMedium,
    minHeight: 88,
    padding: Spacing.sm,
    borderRadius: Radius.card,
    borderWidth: 1,
    textAlignVertical: 'top',
  },
  charCount: {
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  sentBox: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.md,
  },
  sentIcon: {
    width: 52,
    height: 52,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centered: {
    textAlign: 'center',
  },
  doneBtn: {
    marginTop: Spacing.sm,
  },
});
