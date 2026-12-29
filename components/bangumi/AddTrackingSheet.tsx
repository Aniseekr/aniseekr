import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useChanged } from '../../libs/utils/use-changed';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AnimeTitleText, ThemedBottomSheet, readableTextOn } from '../themed';
import { SafeAreaView } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Anime } from '../rate/types';
import { RatingSlider } from '../common/RatingSlider';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { trackingService } from '../../libs/services/tracking/tracking-service';
import { collectionService } from '../../libs/services/collection/collection-service';
import type { AnimeStatus } from '../../libs/services/auth/types';
import type { CollectionFolder } from '../../types';
import { useT, type TranslationKey } from '../../libs/i18n';
import { CapsText } from '../themed/CapsText';

type UiStatus = 'watching' | 'wishlist' | 'completed' | 'paused' | 'dropped';

const STATUS_OPTIONS: {
  key: UiStatus;
  labelKey: TranslationKey;
  icon: React.ComponentProps<typeof MaterialIcons>['name'];
}[] = [
  { key: 'watching', labelKey: 'commonUi.watching', icon: 'play-circle-outline' },
  { key: 'wishlist', labelKey: 'commonUi.wishlist', icon: 'bookmark-outline' },
  { key: 'completed', labelKey: 'commonUi.completed', icon: 'check-circle-outline' },
  { key: 'paused', labelKey: 'bangumiTab.paused', icon: 'pause-circle-outline' },
  { key: 'dropped', labelKey: 'commonUi.dropped', icon: 'cancel' },
];

const DB_STATUS_TO_UI: Partial<Record<AnimeStatus, UiStatus>> = {
  watching: 'watching',
  planned: 'wishlist',
  completed: 'completed',
  on_hold: 'paused',
  dropped: 'dropped',
};

const UI_STATUS_TO_DB: Record<UiStatus, AnimeStatus> = {
  watching: 'watching',
  wishlist: 'planned',
  completed: 'completed',
  paused: 'on_hold',
  dropped: 'dropped',
};

interface AddTrackingSheetProps {
  visible: boolean;
  anime: Anime | null;
  onClose: () => void;
  onSaved?: () => void;
}

function AddTrackingSheetComponent({ visible, anime, onClose, onSaved }: AddTrackingSheetProps) {
  const { theme } = useTheme();
  const t = useT();
  const activeFg = readableTextOn(theme.accent);
  const [status, setStatus] = useState<UiStatus>('watching');
  // 0–10 in the UI; null = not rated. Stored ×10 (user_anime.score is 0–100).
  const [score, setScore] = useState<number | null>(null);
  const [scoreTouched, setScoreTouched] = useState(false);
  const [progress, setProgress] = useState(0);
  const [folders, setFolders] = useState<CollectionFolder[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const totalEpisodes = anime?.episodes;
  const seasonLabel = useMemo(() => {
    if (!anime?.startDate?.year) return null;
    return `${anime.startDate.year}`;
  }, [anime]);

  const visibleChanged = useChanged(visible);
  const animeChanged = useChanged(anime?.id);
  if (visible && (visibleChanged || animeChanged)) {
    setStatus('watching');
    setScore(null);
    setScoreTouched(false);
    setProgress(0);
    setSelectedFolderId(null);
  }

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void (async () => {
      // Open on what's saved, so editing a tracked title never resets it.
      const existing = anime ? await trackingService.getStatus(anime.id).catch(() => null) : null;
      if (!cancelled && existing) {
        setStatus(DB_STATUS_TO_UI[existing.status] ?? 'watching');
        setProgress(existing.progress ?? 0);
        setScore(existing.score ? existing.score / 10 : null);
      }
      try {
        const list = await collectionService.getFolders();
        if (cancelled) return;
        const customOnly = list.filter((f) => !f.isSystemFolder);
        setFolders(customOnly);
      } catch {
        if (!cancelled) setFolders([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, anime?.id]);

  const handleSave = useCallback(async () => {
    if (!anime || saving) return;
    setSaving(true);
    try {
      await trackingService.upsertTracking({
        animeId: anime.id,
        status: UI_STATUS_TO_DB[status],
        score: scoreTouched ? (score === null ? null : Math.round(score * 10)) : undefined,
        progress,
        totalEpisodes,
        title: anime.title,
        imageUrl: anime.image,
        folderId: selectedFolderId ?? undefined,
      });
      hapticsBridge.success();
      onSaved?.();
      onClose();
    } catch {
      hapticsBridge.tap();
    } finally {
      setSaving(false);
    }
  }, [
    anime,
    saving,
    status,
    score,
    scoreTouched,
    progress,
    totalEpisodes,
    selectedFolderId,
    onSaved,
    onClose,
  ]);

  const decrementProgress = useCallback(() => {
    hapticsBridge.selection();
    setProgress((p) => Math.max(0, p - 1));
  }, []);

  const incrementProgress = useCallback(() => {
    hapticsBridge.selection();
    setProgress((p) => (totalEpisodes ? Math.min(totalEpisodes, p + 1) : p + 1));
  }, [totalEpisodes]);

  if (!anime) return null;

  return (
    <ThemedBottomSheet visible={visible} onClose={onClose} maxHeightPct={0.9}>
      <SafeAreaView edges={['bottom']}>
        <View style={styles.headerRow}>
          <View style={styles.headerInfo}>
            <Image source={{ uri: anime.image }} style={styles.cover} />
            <View style={styles.headerText}>
              <AnimeTitleText
                anime={anime}
                style={[styles.title, { color: theme.text.primary }]}
                numberOfLines={2}
              />
              {anime.studios?.[0] || seasonLabel ? (
                <Text style={[styles.subtitle, { color: theme.text.secondary }]} numberOfLines={1}>
                  {[anime.studios?.[0], seasonLabel].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
          </View>
          <Pressable onPress={onClose} hitSlop={12}>
            <MaterialIcons name="close" size={22} color={theme.text.secondary} />
          </Pressable>
        </View>

        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
          <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
            {t('commonUi.status')}
          </CapsText>
          <View style={styles.statusRow}>
            {STATUS_OPTIONS.map((opt) => {
              const active = status === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => {
                    hapticsBridge.selection();
                    setStatus(opt.key);
                  }}
                  style={({ pressed }) => [
                    styles.statusChip,
                    {
                      backgroundColor: active ? theme.accent : theme.background.tertiary,
                      borderColor: active ? theme.accent : theme.glassBorder,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  <MaterialIcons
                    name={opt.icon}
                    size={16}
                    color={active ? activeFg : theme.text.primary}
                  />
                  <Text
                    style={[
                      styles.statusChipLabel,
                      { color: active ? activeFg : theme.text.primary },
                    ]}>
                    {t(opt.labelKey)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
            {t('commonUi.score')}
          </CapsText>
          <View style={styles.scoreRow}>
            {score === null ? (
              <Text style={[styles.scoreValue, { color: theme.text.tertiary }]}>
                {t('collectionUi.unrated')}
              </Text>
            ) : (
              <>
                <Text style={[styles.scoreValue, { color: theme.accent }]}>{score.toFixed(1)}</Text>
                <Text style={[styles.scoreMax, { color: theme.text.tertiary }]}>/ 10</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('collectionUi.clear')}
                  hitSlop={12}
                  style={styles.scoreClear}
                  onPress={() => {
                    hapticsBridge.selection();
                    setScore(null);
                    setScoreTouched(true);
                  }}>
                  <MaterialIcons name="close" size={18} color={theme.text.tertiary} />
                </Pressable>
              </>
            )}
          </View>
          <RatingSlider
            value={score ?? 0}
            onChange={(next) => {
              setScore(next);
              setScoreTouched(true);
            }}
            width={320}
            step={0.5}
          />

          <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
            {t('commonUi.episodes')}
          </CapsText>
          <View style={styles.stepperRow}>
            <Pressable
              onPress={decrementProgress}
              style={({ pressed }) => [
                styles.stepperButton,
                {
                  backgroundColor: theme.background.tertiary,
                  borderColor: theme.glassBorder,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}>
              <MaterialIcons name="remove" size={20} color={theme.text.primary} />
            </Pressable>
            <View
              style={[
                styles.stepperValue,
                {
                  borderColor: theme.glassBorder,
                  backgroundColor: theme.background.tertiary,
                },
              ]}>
              <Text style={[styles.stepperText, { color: theme.text.primary }]}>
                {progress}
                {totalEpisodes ? ` / ${totalEpisodes}` : ''}
              </Text>
            </View>
            <Pressable
              onPress={incrementProgress}
              style={({ pressed }) => [
                styles.stepperButton,
                {
                  backgroundColor: theme.background.tertiary,
                  borderColor: theme.glassBorder,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}>
              <MaterialIcons name="add" size={20} color={theme.text.primary} />
            </Pressable>
          </View>

          <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
            {t('bangumiTab.folder')}
          </CapsText>
          <View style={styles.folderRow}>
            <Pressable
              onPress={() => {
                hapticsBridge.selection();
                setSelectedFolderId(null);
              }}
              style={({ pressed }) => [
                styles.folderChip,
                {
                  backgroundColor:
                    selectedFolderId === null ? theme.accent : theme.background.tertiary,
                  borderColor: selectedFolderId === null ? theme.accent : theme.glassBorder,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}>
              <Text
                style={[
                  styles.folderChipLabel,
                  {
                    color: selectedFolderId === null ? activeFg : theme.text.primary,
                  },
                ]}>
                {t('bangumiTab.defaultFolder')}
              </Text>
            </Pressable>
            {folders.map((f) => {
              const active = selectedFolderId === f.id;
              return (
                <Pressable
                  key={f.id}
                  onPress={() => {
                    hapticsBridge.selection();
                    setSelectedFolderId(f.id);
                  }}
                  style={({ pressed }) => [
                    styles.folderChip,
                    {
                      backgroundColor: active ? theme.accent : theme.background.tertiary,
                      borderColor: active ? theme.accent : theme.glassBorder,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.folderChipLabel,
                      { color: active ? activeFg : theme.text.primary },
                    ]}>
                    {f.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>

        <View style={styles.buttonRow}>
          <Pressable
            onPress={() => {
              hapticsBridge.tap();
              onClose();
            }}
            style={({ pressed }) => [
              styles.button,
              {
                borderColor: theme.glassBorder,
                backgroundColor: theme.background.tertiary,
                opacity: pressed ? 0.7 : 1,
              },
            ]}>
            <Text style={[styles.buttonLabel, { color: theme.text.primary }]}>
              {t('common.cancel')}
            </Text>
          </Pressable>
          <Pressable
            disabled={saving}
            onPress={handleSave}
            style={({ pressed }) => [
              styles.button,
              styles.saveButton,
              {
                backgroundColor: theme.accent,
                opacity: pressed || saving ? 0.85 : 1,
              },
            ]}>
            <Text style={[styles.saveLabel, { color: activeFg }]}>
              {saving ? t('commonUi.saving') : t('common.save')}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </ThemedBottomSheet>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    marginBottom: Spacing.sm,
  },
  headerInfo: {
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'center',
  },
  cover: {
    width: 56,
    height: 80,
    borderRadius: Radius.sm,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  headerText: {
    flex: 1,
    gap: 4,
  },
  title: {
    ...Typography.titleLarge,
  },
  subtitle: {
    ...Typography.bodySmall,
  },
  content: {
    paddingBottom: Spacing.sm,
  },
  sectionLabel: {
    ...Typography.captionSmall,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: Spacing.md,
    marginBottom: Spacing.xs,
  },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs + 2,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  statusChipLabel: {
    ...Typography.titleSmall,
    fontWeight: '600',
  },
  scoreClear: { marginLeft: Spacing.sm, padding: 4 },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 4,
    marginVertical: Spacing.xs,
  },
  scoreValue: {
    ...Typography.headlineLarge,
    fontWeight: '800',
  },
  scoreMax: {
    ...Typography.bodyLarge,
    fontWeight: '600',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xs,
  },
  stepperButton: {
    width: 40,
    height: 40,
    borderRadius: Radius.card,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    flex: 1,
    height: 40,
    borderRadius: Radius.card,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperText: {
    ...Typography.titleMedium,
    fontWeight: '600',
  },
  folderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  folderChip: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs + 2,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  folderChipLabel: {
    ...Typography.titleSmall,
    fontWeight: '600',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.md,
  },
  button: {
    flex: 1,
    paddingVertical: Spacing.sm + 2,
    borderRadius: Radius.card,
    borderWidth: 1,
    alignItems: 'center',
  },
  saveButton: {
    borderColor: 'transparent',
  },
  buttonLabel: {
    ...Typography.titleMedium,
  },
  saveLabel: {
    ...Typography.titleMedium,
    fontWeight: '700',
  },
});

export const AddTrackingSheet = memo(AddTrackingSheetComponent);
