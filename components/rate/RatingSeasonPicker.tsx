import type { ComponentProps } from 'react';
import { memo, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { sheetEnter } from '../../libs/animations/presets';
import { useT, type TranslationKey } from '../../libs/i18n';
import { CapsText } from '../themed/CapsText';

export type Season = 'winter' | 'spring' | 'summer' | 'fall';

const SEASONS: {
  key: Season;
  labelKey: TranslationKey;
  rangeKey: TranslationKey;
  icon: ComponentProps<typeof Ionicons>['name'];
}[] = [
  { key: 'winter', labelKey: 'rate.winter', rangeKey: 'rate.seasonRange.winter', icon: 'snow' },
  { key: 'spring', labelKey: 'rate.spring', rangeKey: 'rate.seasonRange.spring', icon: 'flower' },
  { key: 'summer', labelKey: 'rate.summer', rangeKey: 'rate.seasonRange.summer', icon: 'sunny' },
  { key: 'fall', labelKey: 'rate.fall', rangeKey: 'rate.seasonRange.fall', icon: 'leaf' },
];

interface RatingSeasonPickerProps {
  visible: boolean;
  year: number;
  season: Season;
  minYear?: number;
  maxYear?: number;
  onClose: () => void;
  onConfirm: (year: number, season: Season) => void;
}

function RatingSeasonPickerComponent({
  visible,
  year,
  season,
  minYear = 1980,
  maxYear = new Date().getFullYear() + 1,
  onClose,
  onConfirm,
}: RatingSeasonPickerProps) {
  const { theme } = useTheme();
  const t = useT();
  const [selectedYear, setSelectedYear] = useState(year);
  const [selectedSeason, setSelectedSeason] = useState<Season>(season);
  const [view, setView] = useState<'list' | 'grid'>('grid');

  const years = useMemo(() => {
    const list: number[] = [];
    for (let y = maxYear; y >= minYear; y--) list.push(y);
    return list;
  }, [maxYear, minYear]);

  const handleConfirm = () => {
    hapticsBridge.success();
    onConfirm(selectedYear, selectedSeason);
    onClose();
  };

  const selectedSeasonOption = SEASONS.find((s) => s.key === selectedSeason);
  const selectedSeasonLabel = selectedSeasonOption ? t(selectedSeasonOption.labelKey) : '';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Animated.View
        entering={FadeIn.duration(160)}
        exiting={FadeOut.duration(160)}
        style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <Animated.View
          entering={sheetEnter()}
          style={[
            styles.sheet,
            {
              backgroundColor: theme.background.secondary,
              borderColor: theme.glassBorder,
            },
          ]}>
          <SafeAreaView edges={['bottom']}>
            <View style={styles.headerRow}>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                {t('rate.pickSeason')}
              </Text>
              <Pressable
                onPress={() => {
                  hapticsBridge.selection();
                  setView(view === 'grid' ? 'list' : 'grid');
                }}
                hitSlop={8}>
                <MaterialIcons
                  name={view === 'grid' ? 'view-list' : 'grid-view'}
                  size={22}
                  color={theme.text.secondary}
                />
              </Pressable>
            </View>

            <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
              {t('rate.season')}
            </CapsText>
            <View style={styles.seasonRow}>
              {SEASONS.map((s) => {
                const active = s.key === selectedSeason;
                return (
                  <Pressable
                    key={s.key}
                    onPress={() => {
                      hapticsBridge.selection();
                      setSelectedSeason(s.key);
                    }}
                    style={({ pressed }) => [
                      styles.seasonCard,
                      {
                        backgroundColor: active ? theme.accent + '24' : theme.background.tertiary,
                        borderColor: active ? theme.accent : theme.glassBorder,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}>
                    <Ionicons
                      name={s.icon}
                      size={22}
                      color={active ? theme.accent : theme.text.secondary}
                      style={styles.seasonIcon}
                    />
                    <Text
                      style={[
                        styles.seasonLabel,
                        {
                          color: active ? theme.accent : theme.text.primary,
                        },
                      ]}>
                      {t(s.labelKey)}
                    </Text>
                    <Text style={[styles.seasonRange, { color: theme.text.tertiary }]}>
                      {t(s.rangeKey)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
              {t('rate.year')}
            </CapsText>
            {view === 'grid' ? (
              <ScrollView style={{ maxHeight: 240 }}>
                <View style={styles.yearGrid}>
                  {years.map((y) => {
                    const active = y === selectedYear;
                    return (
                      <Pressable
                        key={y}
                        onPress={() => {
                          hapticsBridge.selection();
                          setSelectedYear(y);
                        }}
                        style={({ pressed }) => [
                          styles.yearChip,
                          {
                            backgroundColor: active ? theme.accent : theme.background.tertiary,
                            borderColor: active ? theme.accent : theme.glassBorder,
                            opacity: pressed ? 0.85 : 1,
                          },
                        ]}>
                        <Text
                          style={[
                            styles.yearLabel,
                            { color: active ? '#0E0A06' : theme.text.primary },
                          ]}>
                          {y}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            ) : (
              <ScrollView style={{ maxHeight: 240 }}>
                {years.map((y) => {
                  const active = y === selectedYear;
                  return (
                    <Pressable
                      key={y}
                      onPress={() => {
                        hapticsBridge.selection();
                        setSelectedYear(y);
                      }}
                      style={({ pressed }) => [
                        styles.yearRow,
                        {
                          backgroundColor: active ? theme.accent + '20' : 'transparent',
                          opacity: pressed ? 0.7 : 1,
                        },
                      ]}>
                      <Text style={[styles.yearRowLabel, { color: theme.text.primary }]}>{y}</Text>
                      {active ? (
                        <MaterialIcons name="check" size={20} color={theme.accent} />
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}

            <View style={styles.footerRow}>
              <Pressable
                onPress={onClose}
                style={({ pressed }) => [
                  styles.footerButton,
                  styles.cancelButton,
                  {
                    borderColor: theme.glassBorder,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}>
                <Text style={[styles.footerLabel, { color: theme.text.secondary }]}>
                  {t('common.cancel')}
                </Text>
              </Pressable>
              <Pressable
                onPress={handleConfirm}
                style={({ pressed }) => [
                  styles.footerButton,
                  { backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 },
                ]}>
                <Text style={styles.confirmLabel}>
                  {t('rate.seasonPicker.confirm', { season: selectedSeasonLabel, year: selectedYear })}
                </Text>
              </Pressable>
            </View>
          </SafeAreaView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    borderTopWidth: 1,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.md,
  },
  title: {
    ...Typography.headlineSmall,
  },
  sectionLabel: {
    ...Typography.captionSmall,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: Spacing.xs,
    marginTop: Spacing.sm,
  },
  seasonRow: {
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  seasonCard: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  seasonIcon: {
    marginBottom: Spacing.xxs,
  },
  seasonLabel: {
    ...Typography.titleSmall,
    fontWeight: '700',
  },
  seasonRange: {
    ...Typography.captionSmall,
    marginTop: 2,
  },
  yearGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: Spacing.xs,
  },
  yearChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  yearLabel: {
    ...Typography.titleSmall,
    fontWeight: '600',
  },
  yearRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Spacing.sm,
    paddingVertical: 12,
    borderRadius: Radius.card,
  },
  yearRowLabel: {
    ...Typography.titleMedium,
  },
  footerRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.md,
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
  footerLabel: {
    ...Typography.titleMedium,
  },
  confirmLabel: {
    ...Typography.titleMedium,
    color: '#0E0A06',
    fontWeight: '700',
  },
});

export const RatingSeasonPicker = memo(RatingSeasonPickerComponent);
