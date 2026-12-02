import { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AnimeTitleText, ThemedText } from '../themed';
import type { Anime } from '../rate/types';
import { ProgressiveImage } from '../common/ProgressiveImage';
import { TYPE_FILTER_LABELS } from './BangumiSettingsSheet';
import { prefetchAnimeDetail, pushAnimeDetail } from '../../libs/utils/navigate-to-anime';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT, type TranslationKey } from '../../libs/i18n';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';

const CARD_WIDTH = 116;
const FORMAT_KEYS: Partial<Record<string, TranslationKey>> = {
  MOVIE: TYPE_FILTER_LABELS.movie,
  OVA: TYPE_FILTER_LABELS.ova,
  SPECIAL: TYPE_FILTER_LABELS.special,
};

/** Movies / OVAs / specials of the season as a quiet poster rail. */
function SpecialContentSectionComponent({ title, anime }: { title: string; anime: Anime[] }) {
  if (anime.length === 0) return null;
  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <ThemedText variant="titleMedium" weight="700">
          {title}
        </ThemedText>
        <ThemedText variant="caption" tone="tertiary">
          {anime.length}
        </ThemedText>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.scroll}>
        {anime.map((item) => (
          <SpecialCard key={item.id} anime={item} />
        ))}
      </ScrollView>
    </View>
  );
}

function SpecialCard({ anime }: { anime: Anime }) {
  const router = useRouter();
  const { theme } = useTheme();
  const t = useT();
  const formatKey = anime.format ? FORMAT_KEYS[anime.format.toUpperCase()] : undefined;
  const format = formatKey ? t(formatKey) : anime.format;
  const start = anime.startDate;
  // Only show a day the source actually gave; month-only dates are left out.
  const date = start?.month && start.day ? `${start.month}/${start.day}` : null;
  const meta = [format, date].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={anime.title}
      onPressIn={() => prefetchAnimeDetail(anime)}
      onPress={() => {
        hapticsBridge.tap();
        pushAnimeDetail(router, anime);
      }}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <ProgressiveImage
        source={{ uri: anime.image }}
        containerStyle={styles.poster}
        borderRadius={Radius.sm}
      />
      <AnimeTitleText
        anime={anime}
        numberOfLines={2}
        style={[Typography.caption, { color: theme.text.primary }]}
      />
      {meta ? (
        <ThemedText variant="captionSmall" tone="tertiary" numberOfLines={1}>
          {meta}
        </ThemedText>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.sm },
  header: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.xs },
  // Let the rail run to the screen edges instead of clipping at the padding.
  bleed: { marginHorizontal: -Spacing.screenPadding },
  scroll: { paddingHorizontal: Spacing.screenPadding, gap: Spacing.sm },
  card: { width: CARD_WIDTH, gap: Spacing.xxs },
  pressed: { opacity: 0.85 },
  poster: { width: CARD_WIDTH, height: Math.round(CARD_WIDTH * 1.42) },
});

export const SpecialContentSection = memo(SpecialContentSectionComponent);
