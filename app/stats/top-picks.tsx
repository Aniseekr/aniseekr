import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Pressable, Share, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme } from '../../context/ThemeContext';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { ThemedText, Skeleton } from '../../components/themed';
import { EmptyStateView } from '../../components/common/EmptyStateView';
import { StatsExhibitFrame } from '../../components/collection/stats/StatsExhibitFrame';
import { getAppLanguageSync, useT } from '../../libs/i18n';
import { LocalDB } from '../../libs/db';
import { pushAnimeDetail } from '../../libs/utils/navigate-to-anime';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  formatScore,
  loadUserAnimeRows,
  summarize,
  UserAnimeRow,
} from '../../libs/services/collection/stats-service';

type RatedPickRow = UserAnimeRow & { isLiked?: boolean };

export default function TopPicksExhibit() {
  const { theme } = useTheme();
  const t = useT();
  const router = useRouter();
  const [picks, setPicks] = useState<RatedPickRow[] | null>(null);
  const [loading, setLoading] = useState(true);

  const loadPicks = useCallback(async (silent = false) => {
    try {
      const [rows, favorites] = await Promise.all([loadUserAnimeRows(), LocalDB.getFavorites()]);
      const summary = summarize(rows);
      const favIds = new Set(favorites.map((f) => f.id));
      const rowById = new Map(rows.map((r) => [r.anime_id, r]));

      const merged: RatedPickRow[] = summary.topScored.map((r) => ({
        ...r,
        isLiked: favIds.has(r.anime_id),
      }));
      const seen = new Set(merged.map((r) => r.anime_id));

      // Include liked/favorited anime that don't have a numeric score yet so
      // users who rated via Swipe Deck never see an empty Rating History.
      for (const fav of favorites) {
        if (seen.has(fav.id)) continue;
        seen.add(fav.id);
        const existing = rowById.get(fav.id);
        merged.push({
          anime_id: fav.id,
          title: existing?.title ?? fav.title,
          image_url: existing?.image_url ?? (fav.image || null),
          status: existing?.status ?? 'completed',
          score: existing?.score ?? null,
          progress: existing?.progress ?? null,
          total_episodes: existing?.total_episodes ?? null,
          started_at: existing?.started_at ?? null,
          completed_at: existing?.completed_at ?? null,
          updated_at: existing?.updated_at ?? fav.addedAt ?? null,
          isLiked: true,
        });
      }

      setPicks(merged);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPicks(false);
  }, [loadPicks]);

  useFocusEffect(
    useCallback(() => {
      void loadPicks(true);
    }, [loadPicks])
  );

  const handleShare = useMemo(
    () =>
      picks && picks.length > 0
        ? async () => {
            const lines = picks
              .slice(0, 10)
              .map(
                (p, i) =>
                  `${i + 1}. ${p.title ?? t('collectionStats.topPicks.untitled')}${p.score ? ` — ${formatScore(p.score)}` : ''}`
              );
            await Share.share({
              message: `${t('collectionStats.topPicks.shareHeading')}\n${lines.join('\n')}`,
            });
          }
        : undefined,
    [picks]
  );

  if (loading) {
    return (
      <StatsExhibitFrame title={t('collectionStats.topPicks.title')}>
        <Skeleton.PosterGrid count={6} columns={2} aspectRatio={1.5} />
      </StatsExhibitFrame>
    );
  }

  if (!picks || picks.length === 0) {
    return (
      <StatsExhibitFrame title={t('collectionStats.topPicks.title')}>
        <EmptyStateView
          icon="star-rate"
          title={t('collectionStats.topPicks.emptyTitle')}
          description={t('collectionStats.topPicks.emptyBody')}
        />
      </StatsExhibitFrame>
    );
  }

  return (
    <StatsExhibitFrame title={t('collectionStats.topPicks.titleOwned')} onShare={handleShare}>
      <ThemedText variant="bodySmall" tone="secondary">
        {t('collectionStats.topPicks.subtitle')}
      </ThemedText>
      <ThemedText variant="captionSmall" tone="tertiary" weight="700" style={{ letterSpacing: 2 }}>
        {t('collectionStats.topPicks.updatedPrefix')} ·{' '}
        {new Date().toLocaleDateString(getAppLanguageSync(), { month: 'short', year: 'numeric' })}
      </ThemedText>
      {picks.map((p, i) => (
        <Pressable
          key={p.anime_id}
          onPress={() => {
            hapticsBridge.tap();
            pushAnimeDetail(router, {
              id: p.anime_id,
              title: p.title ?? undefined,
              image: p.image_url ?? undefined,
            });
          }}
          style={[
            styles.row,
            i === 0
              ? {
                  backgroundColor: theme.background.secondary,
                  borderColor: `${theme.accent}AA`,
                }
              : {
                  backgroundColor: theme.background.secondary,
                  borderColor: theme.glassBorder,
                },
          ]}>
          <ThemedText
            style={[styles.rank, { color: i === 0 ? theme.accent : theme.text.tertiary }]}>
            {String(i + 1).padStart(2, '0')}
          </ThemedText>
          {p.image_url ? (
            <Image source={{ uri: p.image_url }} style={styles.cover} />
          ) : (
            <View style={[styles.cover, { backgroundColor: theme.background.tertiary }]} />
          )}
          <View style={{ flex: 1, gap: 4 }}>
            <ThemedText variant="titleSmall" weight="700" numberOfLines={2}>
              {p.title ?? t('collectionStats.topPicks.untitled')}
            </ThemedText>
            <View style={styles.metaRow}>
              {p.status ? (
                <ThemedText variant="captionSmall" tone="tertiary">
                  {p.status}
                </ThemedText>
              ) : null}
              {p.progress && p.total_episodes ? (
                <ThemedText variant="captionSmall" tone="tertiary">
                  · {p.progress}/{p.total_episodes}
                </ThemedText>
              ) : null}
            </View>
          </View>
          {p.score ? (
            <View style={[styles.score, { backgroundColor: `${theme.accent}26` }]}>
              <ThemedText variant="titleSmall" weight="800" style={{ color: theme.accent }}>
                {formatScore(p.score)}
              </ThemedText>
            </View>
          ) : p.isLiked ? (
            <View style={[styles.score, { backgroundColor: `${theme.status.error}20` }]}>
              <Ionicons name="heart" size={16} color={theme.status.error} />
            </View>
          ) : null}
        </Pressable>
      ))}
    </StatsExhibitFrame>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  rank: {
    ...Typography.titleLarge,
    fontWeight: '800',
    width: 32,
    textAlign: 'center',
  },
  cover: {
    width: 56,
    height: 80,
    borderRadius: Radius.sm,
  },
  metaRow: {
    flexDirection: 'row',
    gap: 4,
  },
  score: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radius.sm,
  },
});
