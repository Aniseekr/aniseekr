import { View, ScrollView, RefreshControl, Pressable, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import Animated from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import FontAwesome5 from '@expo/vector-icons/FontAwesome5';
import { router, useFocusEffect } from 'expo-router';
import { PlatformSwitcher, PlatformInfo } from '../../components/profile/PlatformSwitcher';
import { EditDisplayNameSheet } from '../../components/profile/EditDisplayNameSheet';
import { ProfileShortcutsGrid } from '../../components/profile/ProfileShortcutsGrid';
import { ExperienceModeSwitcher } from '../../components/profile/ExperienceModeSwitcher';
import { SeekerTabEditor } from '../../components/profile/SeekerTabEditor';
import { PaywallSheet } from '../../components/subscription/PaywallSheet';
import {
  ThemedButton,
  ThemedIconButton,
  ThemedText,
  ThemedSurface,
  readableTextOn,
  Skeleton,
  Halftone,
} from '../../components/themed';
import { UserRepository, UserProfile } from '../../libs/repositories/user-repository';
import { CacheService } from '../../libs/services/cache-service';
import { trackingService } from '../../libs/services/tracking/tracking-service';
import { gachaService } from '../../libs/services/gacha-service';
import { authService } from '../../libs/services/auth/auth-service';
import { PLATFORM_CONFIGS, PlatformType } from '../../libs/services/auth/types';
import {
  loadUserPrefsSync,
  patchUserPrefs,
  type ProfileMascot,
} from '../../libs/services/user-prefs';
import { SEEKR_POSES } from '../../components/brand/SeekrPose';
import { MascotAvatarSheet } from '../../components/profile/MascotAvatarSheet';
import { normalizeProfileShortcuts, type ShortcutId } from '../../libs/services/profile-shortcuts';
import { useSubscription } from '../../context/SubscriptionContext';
import { useTheme } from '../../context/ThemeContext';
import { Ink, Radius, Spacing } from '../../constants/DesignSystem';
import { FeatureFlags } from '../../constants/FeatureFlags';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useT } from '../../libs/i18n';
import { listItemEnter } from '../../libs/animations/presets';
import { useExperienceMode } from '../../hooks/useExperienceMode';

const PLATFORM_INITIAL: Record<PlatformType, string> = {
  anilist: 'A',
  myanimelist: 'M',
  bangumi: 'B',
  kitsu: 'K',
  shikimori: 'S',
  simkl: 'S',
  annict: 'N',
  kavita: 'K',
};

const DEFAULT_PLATFORM_ID = '__default__';
const PROFILE_CACHE_KEY = 'profile_snapshot_v1';
const PROFILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

let cachedProfile: UserProfile | null = null;
let cachedCardsCount = 0;

function readCachedProfileSync(): UserProfile | null {
  return cachedProfile ?? CacheService.getSync<UserProfile>(PROFILE_CACHE_KEY);
}

const handleOpenSettings = () => {
  hapticsBridge.tap();
  router.push('/(setting)/settings');
};

export default function ProfileScreen() {
  const { top } = useSafeAreaInsets();
  const { theme } = useTheme();
  const subscription = useSubscription();
  const t = useT();
  const { mode, seekerTabs, setMode, tabLimit, toggleTab, visibleTabs } = useExperienceMode();
  const [refreshing, setRefreshing] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(readCachedProfileSync);
  const [profileError, setProfileError] = useState(false);
  const [mascot, setMascot] = useState<ProfileMascot>(() => loadUserPrefsSync().profileMascot);
  const [showMascotPicker, setShowMascotPicker] = useState(false);
  const [cardsCount, setCardsCount] = useState(cachedCardsCount);
  const dataVersionRef = useRef(0);
  const lastLoadedKey = useRef<string | null>(null);
  // Seed sync from MMKV so the platform switcher renders on the user's
  // chosen primary on frame 1 instead of momentarily showing `DEFAULT`.
  const [selectedPlatform, setSelectedPlatform] = useState<string>(
    () => UserRepository.getPrimaryPlatformSync() ?? DEFAULT_PLATFORM_ID
  );
  const [connectedPlatforms, setConnectedPlatforms] = useState<PlatformInfo[]>([]);
  const [paywallVisible, setPaywallVisible] = useState(false);
  const [nameSheetVisible, setNameSheetVisible] = useState(false);
  // Seed shortcuts synchronously from MMKV so the dock renders the user's
  // chosen layout on frame 1 instead of `DEFAULT_USER_PREFS.profileShortcuts`.
  const [shortcuts, setShortcuts] = useState<ShortcutId[]>(() =>
    normalizeProfileShortcuts(loadUserPrefsSync().profileShortcuts)
  );

  const loadConnectedPlatforms = useCallback(async () => {
    try {
      await authService.initialize();
      const creds = authService.getAllCredentials();
      const list: PlatformInfo[] = creds.map((c) => {
        const cfg = PLATFORM_CONFIGS[c.platform];
        return {
          id: c.platform,
          name: cfg?.displayName ?? c.platform,
          color: cfg?.color ?? theme.accent,
          initial: PLATFORM_INITIAL[c.platform] ?? c.platform.charAt(0).toUpperCase(),
          isConnected: true,
          username: c.username,
          avatarUrl: c.avatarUrl,
        };
      });
      setConnectedPlatforms(list);
    } catch (e) {
      console.error('Error loading connected platforms:', e);
    }
  }, [theme.accent]);

  const loadData = useCallback(async () => {
    try {
      const data = await UserRepository.getProfile();
      cachedProfile = data;
      void CacheService.set(PROFILE_CACHE_KEY, data, PROFILE_CACHE_TTL_MS);
      setUser(data);
      setProfileError(false);
      try {
        const cards = await gachaService.getUserCards();
        cachedCardsCount = cards.length;
        setCardsCount(cards.length);
      } catch (e) {
        console.error('Error loading gacha data:', e);
      }
    } catch (e) {
      console.error('Error loading profile:', e);
      setProfileError(true);
    }
  }, []);

  useEffect(
    () =>
      trackingService.onTrackedIdsChange(() => {
        dataVersionRef.current += 1;
      }),
    []
  );

  // Guard focus revalidation with `lastLoadedKey` so tab switches don't
  // unconditionally refetch; tracked-list mutations bump `dataVersionRef` so
  // returning after rating/liking silently refreshes without flashing skeletons.
  useFocusEffect(
    useCallback(() => {
      const currentKey = `${selectedPlatform}:${dataVersionRef.current}`;
      if (lastLoadedKey.current === currentKey && cachedProfile !== null) return;
      lastLoadedKey.current = currentKey;
      void loadData();
      void loadConnectedPlatforms();
    }, [selectedPlatform, loadData, loadConnectedPlatforms])
  );

  const handleShortcutsChange = useCallback((next: ShortcutId[]) => {
    setShortcuts(next);
    void patchUserPrefs({ profileShortcuts: next });
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadData(), loadConnectedPlatforms()]);
    setRefreshing(false);
  }, [loadData, loadConnectedPlatforms]);

  const handleSelectPlatform = useCallback((id: string) => {
    setSelectedPlatform(id);
    void UserRepository.setPrimaryPlatform(id);
  }, []);

  const switcherPlatforms = useMemo<PlatformInfo[]>(() => {
    const defaultEntry: PlatformInfo = {
      id: DEFAULT_PLATFORM_ID,
      name: 'Aniseekr',
      color: theme.accent,
      initial: 'A',
      isConnected: true,
      username: user?.username,
      avatarUrl: user?.avatarUrl,
    };
    return [defaultEntry, ...connectedPlatforms];
  }, [connectedPlatforms, user, theme.accent]);

  const activePlatform = useMemo(() => {
    return switcherPlatforms.find((p) => p.id === selectedPlatform) ?? switcherPlatforms[0];
  }, [switcherPlatforms, selectedPlatform]);

  const headerUsername =
    activePlatform?.username || user?.username || t('tabs.profileScreen.anonName');
  const headerAvatar = activePlatform?.avatarUrl || user?.avatarUrl || '';
  const isEditable = selectedPlatform === DEFAULT_PLATFORM_ID;

  const stats = user?.stats ?? {
    totalRated: 0,
    likedCount: 0,
    cardsCount,
    foldersCount: 0,
  };
  const watchedValue = cardsCount || stats.cardsCount;
  const ratedValue = stats.totalRated;
  const likedValue = stats.likedCount;

  const isPro = subscription.isPro;
  const showProBadge = FeatureFlags.PREMIUM_ENABLED && isPro;
  const ctaFg = readableTextOn(theme.accent);
  const upgradeBtnBg = theme.background.primary;

  const handleEditName = () => {
    if (!isEditable) return;
    hapticsBridge.tap();
    setNameSheetVisible(true);
  };

  const handleOpenPremium = () => {
    hapticsBridge.tap();
    if (isPro) router.push('/(setting)/subscription');
    else setPaywallVisible(true);
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.background.primary }]}>
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={[styles.headerRow, { paddingTop: Math.max(top * 0.25, Spacing.xs) }]}>
          <View style={styles.headerSide} />
          <ExperienceModeSwitcher mode={mode} onChange={(next) => void setMode(next)} />
          <View style={styles.headerSide}>
            <ThemedIconButton
              icon={(color) => <Ionicons name="settings-outline" size={21} color={color} />}
              accessibilityLabel={t('tabs.profileScreen.settings')}
              onPress={handleOpenSettings}
              variant="ghost"
            />
          </View>
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              tintColor={theme.accent}
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[theme.accent]}
              progressBackgroundColor={theme.background.secondary}
            />
          }>
          {/* Profile Card */}
          {user === null && !refreshing && !profileError ? (
            <Skeleton.Profile />
          ) : (
            <Animated.View entering={listItemEnter(0)}>
              <ThemedSurface
                variant="card"
                radius={Radius.card}
                style={[
                  styles.profileCard,
                  // Pro wears the accent frame; the upgrade banner below goes away.
                  showProBadge
                    ? { borderColor: theme.accent, borderWidth: Ink.line }
                    : { borderColor: theme.glassBorder },
                ]}>
                <Halftone color={theme.accent} />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('tabs.profileScreen.pickAvatar')}
                  disabled={!!headerAvatar}
                  onPress={() => setShowMascotPicker(true)}
                  style={[
                    styles.avatarRing,
                    {
                      backgroundColor: theme.background.primary,
                      borderColor: theme.accent,
                    },
                  ]}>
                  {headerAvatar ? (
                    <Image source={{ uri: headerAvatar }} style={styles.avatarImage} />
                  ) : (
                    <Image
                      source={SEEKR_POSES[mascot]}
                      style={styles.avatarMascot}
                      contentFit="cover"
                      contentPosition="top"
                    />
                  )}
                </Pressable>

                <Pressable
                  onPress={handleEditName}
                  disabled={!isEditable}
                  style={({ pressed }) => [
                    styles.nameRow,
                    pressed && isEditable && { opacity: 0.7 },
                  ]}>
                  <ThemedText variant="titleLarge" weight="700">
                    {headerUsername}
                  </ThemedText>
                  {isEditable ? (
                    <MaterialIcons name="edit" size={16} color={theme.text.tertiary} />
                  ) : null}
                  {FeatureFlags.PREMIUM_ENABLED && isPro ? (
                    <View style={[styles.proBadge, { backgroundColor: theme.accent }]}>
                      <FontAwesome5 name="crown" size={10} color={ctaFg} />
                      <ThemedText
                        variant="captionSmall"
                        weight="800"
                        style={[styles.proBadgeText, { color: ctaFg }]}>
                        PRO
                      </ThemedText>
                    </View>
                  ) : null}
                </Pressable>
              </ThemedSurface>
            </Animated.View>
          )}

          {/* Stats: one header carries the way into the full stats page. */}
          <View style={styles.sectionHeader}>
            <ThemedText variant="titleLarge" weight="700">
              {t('collectionStats.hub.title')}
            </ThemedText>
            <ThemedButton
              variant="ghost"
              size="sm"
              haptic="tap"
              label={t('tabs.profileScreen.statsHero.title')}
              onPress={() => router.push('/stats')}
            />
          </View>
          {user === null && profileError ? (
            <ThemedSurface padded style={styles.statsEmpty}>
              <ThemedText variant="bodyMedium" tone="secondary">
                {t('tabs.discoverHome.unavailable')}
              </ThemedText>
              <ThemedButton
                variant="ghost"
                size="sm"
                label={t('common.retry')}
                onPress={() => void loadData()}
                style={styles.statsEmptyAction}
              />
            </ThemedSurface>
          ) : user === null ? (
            <View style={styles.statsRow}>
              {[0, 1, 2].map((key) => (
                <View key={key} style={styles.statSkeleton}>
                  <Skeleton.Block width="100%" height={84} borderRadius={Radius.card} />
                </View>
              ))}
            </View>
          ) : watchedValue + ratedValue + likedValue === 0 ? (
            <Animated.View entering={listItemEnter(1)}>
              <ThemedSurface padded style={styles.statsEmpty}>
                <ThemedText variant="bodyMedium" tone="secondary">
                  {t('tabs.profileScreen.statsEmpty')}
                </ThemedText>
                {visibleTabs.includes('discover') ? (
                  <ThemedButton
                    variant="secondary"
                    size="sm"
                    label={t('tabs.profileScreen.statsEmptyAction')}
                    onPress={() => router.push('/(rate)')}
                    style={styles.statsEmptyAction}
                  />
                ) : null}
              </ThemedSurface>
            </Animated.View>
          ) : (
            <Animated.View entering={listItemEnter(1)} style={styles.statsRow}>
              <StatTile
                value={watchedValue}
                label={t('tabs.profileScreen.statLabel.cards')}
                onPress={() => {
                  hapticsBridge.tap();
                  router.push('/stats/year-in-review');
                }}
              />
              <StatTile
                value={ratedValue}
                label={t('tabs.profileScreen.statLabel.rated')}
                onPress={() => {
                  hapticsBridge.tap();
                  router.push('/stats/top-picks');
                }}
              />
              <StatTile
                value={likedValue}
                label={t('tabs.profileScreen.statLabel.liked')}
                onPress={() => {
                  hapticsBridge.tap();
                  router.push('/stats/top-favorites');
                }}
              />
            </Animated.View>
          )}

          {/* Premium CTA — hidden while FeatureFlags.PREMIUM_ENABLED is false */}
          {FeatureFlags.PREMIUM_ENABLED && !isPro ? (
            <Animated.View entering={listItemEnter(2)}>
              <Pressable
                onPress={handleOpenPremium}
                accessibilityRole="button"
                accessibilityLabel={
                  isPro
                    ? t('settingsUi.manageSubscriptionA11y')
                    : t('settingsUi.upgradeToPremiumA11y')
                }
                style={({ pressed }) => [styles.premiumCta, pressed && { opacity: 0.92 }]}>
                <LinearGradient
                  colors={[theme.accent, theme.accentDark]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 0, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={styles.premiumCtaContent}>
                  <View style={styles.premiumCtaText}>
                    <View style={styles.premiumTitleRow}>
                      <Ionicons name="ribbon" size={16} color={ctaFg} />
                      <ThemedText
                        variant="titleMedium"
                        weight="700"
                        style={[styles.premiumTitle, { color: ctaFg }]}>
                        {isPro
                          ? t('tabs.profileScreen.premium.active')
                          : t('tabs.profileScreen.premium.unlock')}
                      </ThemedText>
                    </View>
                    <ThemedText
                      variant="bodySmall"
                      style={[styles.premiumSubtitle, { color: ctaFg, opacity: 0.85 }]}>
                      {isPro
                        ? t('tabs.profileScreen.premium.manageSubtitle')
                        : t('tabs.profileScreen.premium.unlockSubtitle')}
                    </ThemedText>
                  </View>
                  <View style={[styles.upgradePill, { backgroundColor: upgradeBtnBg }]}>
                    <ThemedText
                      variant="titleSmall"
                      weight="700"
                      style={{ color: theme.text.primary }}>
                      {isPro
                        ? t('tabs.profileScreen.premium.manage')
                        : t('tabs.profileScreen.premium.upgrade')}
                    </ThemedText>
                  </View>
                </View>
              </Pressable>
            </Animated.View>
          ) : null}

          {mode === 'seeker' ? (
            <Animated.View entering={listItemEnter(FeatureFlags.PREMIUM_ENABLED ? 3 : 2)}>
              <SeekerTabEditor
                tabs={seekerTabs}
                limit={tabLimit}
                onUpgrade={isPro ? undefined : () => setPaywallVisible(true)}
                onToggle={(tab) => void toggleTab(tab)}
              />
            </Animated.View>
          ) : null}

          {/* Quick Shortcuts */}
          <Animated.View entering={listItemEnter(FeatureFlags.PREMIUM_ENABLED ? 4 : 3)}>
            <ProfileShortcutsGrid
              shortcuts={shortcuts}
              onChange={handleShortcutsChange}
              isPro={isPro}
              onUpgrade={() => setPaywallVisible(true)}
            />
          </Animated.View>

          {connectedPlatforms.length > 0 ? (
            <Animated.View
              entering={listItemEnter(FeatureFlags.PREMIUM_ENABLED ? 5 : 4)}
              style={styles.platformsSection}>
              <PlatformSwitcher
                platforms={switcherPlatforms}
                selected={selectedPlatform}
                onSelect={handleSelectPlatform}
              />
            </Animated.View>
          ) : null}
        </ScrollView>
      </SafeAreaView>

      <PaywallSheet visible={paywallVisible} onClose={() => setPaywallVisible(false)} />
      <MascotAvatarSheet
        visible={showMascotPicker}
        value={mascot}
        onClose={() => setShowMascotPicker(false)}
        onSelect={(next) => {
          setMascot(next);
          setShowMascotPicker(false);
          void patchUserPrefs({ profileMascot: next });
        }}
      />
      <EditDisplayNameSheet
        visible={nameSheetVisible}
        currentName={user?.username ?? ''}
        onClose={() => setNameSheetVisible(false)}
        onSave={async (name) => {
          await UserRepository.setDisplayName(name);
          await loadData();
        }}
      />
    </View>
  );
}

function StatTile({
  value,
  label,
  onPress,
}: {
  value: number;
  label: string;
  onPress?: () => void;
}) {
  const { theme } = useTheme();
  const Tile = (
    <ThemedSurface
      variant="card"
      radius={Radius.lg}
      style={[styles.statTile, { borderColor: theme.glassBorder }]}>
      <ThemedText variant="headlineSmall" weight="700">
        {value}
      </ThemedText>
      <ThemedText variant="bodySmall" tone="secondary" weight="500">
        {label}
      </ThemedText>
    </ThemedSurface>
  );
  if (!onPress) return Tile;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}. Open stats`}
      style={({ pressed }) => [styles.statTileWrap, pressed && { opacity: 0.82 }]}>
      {Tile}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  headerRow: {
    paddingHorizontal: Spacing.screenPadding,
    paddingBottom: Spacing.sm,
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerSide: {
    width: 44,
    alignItems: 'center',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing.screenPadding,
    paddingBottom: 120,
    gap: Spacing.md,
  },
  profileCard: {
    overflow: 'hidden',
    alignItems: 'center',
    gap: Spacing.sm + 2,
    padding: Spacing.xl,
  },
  avatarMascot: { width: '100%', height: '100%' },
  avatarRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  proBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: Spacing.xs,
    paddingVertical: 2,
    borderRadius: Radius.sm,
    marginLeft: Spacing.xxs,
  },
  proBadgeText: {
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  statSkeleton: { flex: 1 },
  statsEmpty: { gap: Spacing.sm },
  statsEmptyAction: { alignSelf: 'flex-start' },
  statsRow: {
    flexDirection: 'row',
    gap: Spacing.sm - 2,
  },
  statTileWrap: {
    flex: 1,
  },
  statTile: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: Spacing.xxs,
    marginBottom: -Spacing.xs,
  },
  premiumCta: {
    borderRadius: Radius.card,
    overflow: 'hidden',
  },
  premiumCtaContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    padding: Spacing.md + 2,
  },
  premiumCtaText: {
    flex: 1,
    gap: 4,
  },
  premiumTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  premiumTitle: {
    fontWeight: '700',
  },
  premiumSubtitle: {
    fontWeight: '500',
  },
  upgradePill: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs + 2,
    borderRadius: Radius.sm,
  },
  platformsSection: {
    marginTop: Spacing.xs,
    marginHorizontal: -Spacing.screenPadding,
  },
});
