// A folder as a tier list: five rows (S to D) and the titles not ranked yet.
// Tapping a poster opens an anchored menu to move it; there is no drag, so the
// board scrolls freely in both directions.
import { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import { TIERS, type Tier, type TierMap } from '../../libs/services/collection/tier-service';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ActionMenu, ThemedText, readableTextOn, type ActionMenuItem } from '../themed';

export interface TierBoardItem {
  id: string;
  title: string;
  image_url: string;
}

interface Props<T extends TierBoardItem> {
  items: readonly T[];
  tiers: TierMap;
  /** The title to show for an item: the screen owns title language. */
  titleOf: (item: T) => string;
  onMove: (item: T, tier: Tier | null) => void;
  onOpen: (item: T) => void;
  bottomInset: number;
}

const POSTER_W = 64;
const POSTER_H = 90;

function FolderTierBoardComponent<T extends TierBoardItem>({
  items,
  tiers,
  titleOf,
  onMove,
  onOpen,
  bottomInset,
}: Props<T>) {
  const t = useT();
  const { theme } = useTheme();
  const rows: { tier: Tier | null; items: T[] }[] = [
    ...TIERS.map((tier) => ({ tier, items: items.filter((item) => tiers[item.id] === tier) })),
    { tier: null, items: items.filter((item) => !tiers[item.id]) },
  ];

  const menuFor = (item: T): ActionMenuItem[] => [
    ...TIERS.filter((tier) => tier !== tiers[item.id]).map((tier) => ({
      key: tier,
      label: tier,
      icon: 'ribbon-outline' as const,
      onPress: () => onMove(item, tier),
    })),
    ...(tiers[item.id]
      ? [
          {
            key: 'none',
            label: t('collectionUi.tierList.unranked'),
            icon: 'remove-circle-outline' as const,
            onPress: () => onMove(item, null),
          },
        ]
      : []),
    {
      key: 'open',
      label: t('collectionUi.tierList.details'),
      icon: 'create-outline' as const,
      onPress: () => onOpen(item),
    },
  ];

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}
      showsVerticalScrollIndicator={false}>
      {rows.map(({ tier, items: inTier }, index) => {
        const top = tier === 'S';
        const fill = top ? theme.accent : theme.background.tertiary;
        return (
          <Animated.View
            key={tier ?? 'none'}
            entering={FadeIn.delay(index * 40)}
            style={[
              styles.row,
              { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
            ]}>
            <View style={[styles.label, { backgroundColor: fill }]}>
              <ThemedText
                variant={tier ? 'headlineMedium' : 'captionSmall'}
                weight="800"
                align="center"
                style={{ color: top ? readableTextOn(theme.accent) : theme.text.primary }}>
                {tier ?? t('collectionUi.tierList.unranked')}
              </ThemedText>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.posters}>
              {inTier.map((item) => (
                <ActionMenu
                  key={item.id}
                  items={menuFor(item)}
                  trigger={(open) => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={titleOf(item)}
                      onPress={() => {
                        hapticsBridge.selection();
                        open();
                      }}
                      style={({ pressed }) => [styles.poster, pressed && styles.pressed]}>
                      {item.image_url ? (
                        <Image
                          source={{ uri: item.image_url }}
                          style={styles.image}
                          contentFit="cover"
                          transition={120}
                        />
                      ) : (
                        <View
                          style={[
                            styles.image,
                            styles.noImage,
                            { backgroundColor: theme.background.tertiary },
                          ]}>
                          <ThemedText variant="captionSmall" tone="secondary" numberOfLines={4}>
                            {titleOf(item)}
                          </ThemedText>
                        </View>
                      )}
                    </Pressable>
                  )}
                />
              ))}
            </ScrollView>
          </Animated.View>
        );
      })}
    </ScrollView>
  );
}

export const FolderTierBoard = memo(FolderTierBoardComponent) as typeof FolderTierBoardComponent;

const styles = StyleSheet.create({
  content: { padding: Spacing.md, gap: Spacing.sm },
  row: {
    flexDirection: 'row',
    minHeight: POSTER_H + Spacing.sm * 2,
    borderWidth: 1,
    borderRadius: Radius.md,
    overflow: 'hidden',
  },
  label: {
    width: Size.minTouchTarget + Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xxs,
  },
  posters: { padding: Spacing.sm, gap: Spacing.sm, alignItems: 'center' },
  poster: { width: POSTER_W, height: POSTER_H, borderRadius: Radius.sm, overflow: 'hidden' },
  pressed: { opacity: 0.8 },
  image: { width: POSTER_W, height: POSTER_H },
  noImage: { padding: Spacing.xxs, justifyContent: 'center' },
});
