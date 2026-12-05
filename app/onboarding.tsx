import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SafeAreaView } from 'react-native-safe-area-context';
import Reanimated, { FadeIn } from 'react-native-reanimated';
import { Spacing } from '../constants/DesignSystem';
import { hapticsBridge } from '../modules/haptics/hapticsBridge';
import { useTheme } from '../context/ThemeContext';
import { ThemedButton, ThemedSurface, ThemedText } from '../components/themed';
import { dataSourceConfig } from '../libs/services/data-source-config';
import type { PlatformType } from '../libs/services/auth/types';
import {
  loadUserPrefsSync,
  patchExperiencePrefs,
  patchStreamingPrefs,
} from '../libs/services/user-prefs';
import { markOnboardingComplete } from '../libs/services/onboarding-service';
import { trackClarityEvent } from '../libs/services/analytics/clarity';
import {
  defaultPlatformsForRegion,
  deviceRegion,
} from '../libs/services/streaming/region-defaults';
import { getAppLanguageSync } from '../libs/i18n/app-language';
import type { LanguageId } from '../libs/i18n/types';
import { useT } from '../libs/i18n';
import {
  resolveExperienceLandingHref,
  type ExperienceMode,
} from '../libs/navigation/experience-tabs';
import { AniseekrLogo } from '../components/brand/AniseekrLogo';
import { FocusLines, ScreentoneDisc } from '../components/brand/MangaFx';
import { SeekrPose } from '../components/brand/SeekrPose';

const HERO_POSE = 150;
const HERO_TONE = 180;

/** Chinese readers get Bangumi's Chinese titles and synopses; everyone else AniList. */
function browseSourceFor(language: LanguageId): PlatformType {
  return language === 'zh-Hant' || language === 'zh-Hans' ? 'bangumi' : 'anilist';
}

/**
 * Onboarding is one question — how you'll use the app — because it is the
 * only choice that changes what you see. Everything else gets a sensible
 * default the user can change where it is used: browse source (by app
 * language, switch on Discover), watch platforms (by region, Configure on any
 * anime), adult content (off, Settings), notifications (asked on the first
 * bell the user taps).
 */
export default function OnboardingScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const t = useT();
  const [selectedMode, setSelectedMode] = useState<ExperienceMode | null>(null);
  const [completing, setCompleting] = useState(false);

  useEffect(() => {
    void dataSourceConfig.init();
  }, []);

  const finish = useCallback(
    async (mode: ExperienceMode | null) => {
      if (completing) return;
      setCompleting(true);
      try {
        if (mode) await patchExperiencePrefs({ mode });
        await dataSourceConfig.init();
        await dataSourceConfig.setBrowseSource(browseSourceFor(getAppLanguageSync()));
        // Only seed platforms for a user who has none (a restored backup keeps its own).
        if (loadUserPrefsSync().streamingPlatforms.enabled.length === 0) {
          const enabled = defaultPlatformsForRegion(deviceRegion());
          await patchStreamingPrefs({ enabled, primary: enabled[0] ?? null });
        }
        await markOnboardingComplete();
        trackClarityEvent('onboarding_completed');
        hapticsBridge.success();
      } catch {
        // best-effort: never block the user from entering the app
      } finally {
        router.replace(resolveExperienceLandingHref(loadUserPrefsSync().experience));
      }
    },
    [completing, router]
  );

  const options: { mode: ExperienceMode; title: string; description: string }[] = [
    {
      mode: 'explorer',
      title: t('tabs.profileScreen.experienceMode.explorer'),
      description: t('tabs.profileScreen.experienceMode.explorerDescription'),
    },
    {
      mode: 'collector',
      title: t('tabs.profileScreen.experienceMode.collector'),
      description: t('tabs.profileScreen.experienceMode.collectorDescription'),
    },
    {
      mode: 'seeker',
      title: t('onboarding.mode.mixMyOwn'),
      description: t('tabs.profileScreen.experienceMode.seekerDescription'),
    },
  ];

  return (
    <View style={[styles.root, { backgroundColor: theme.background.primary }]}>
      <LinearGradient colors={theme.gradient} style={StyleSheet.absoluteFill} />
      <Reanimated.View
        entering={FadeIn.duration(260)}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}>
        <FocusLines color={theme.accent} opacity={0.22} inner={20} />
      </Reanimated.View>

      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <View style={styles.topBar}>
          <ThemedButton
            variant="ghost"
            size="sm"
            label={t('onboarding.skip')}
            accessibilityLabel={t('onboarding.skipA11y')}
            onPress={() => void finish(null)}
            disabled={completing}
          />
        </View>

        <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
          <View style={styles.hero}>
            <ScreentoneDisc size={HERO_TONE} color={theme.accent} style={styles.heroTone} />
            <SeekrPose pose="leap" height={HERO_POSE} />
          </View>
          <AniseekrLogo height={30} />
          <ThemedText variant="headlineSmall" align="center" weight="800">
            {t('onboarding.mode.title')}
          </ThemedText>

          <View style={styles.modeCards} accessibilityRole="radiogroup">
            {options.map(({ mode, title, description }) => {
              const active = selectedMode === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => {
                    hapticsBridge.selection();
                    setSelectedMode(mode);
                  }}
                  accessibilityRole="radio"
                  accessibilityLabel={title}
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => pressed && styles.pressed}>
                  <ThemedSurface
                    variant="card"
                    padded
                    style={[
                      styles.modeCard,
                      active && { borderColor: theme.accent, borderWidth: 2 },
                    ]}>
                    <View style={styles.modeCardCopy}>
                      <ThemedText variant="titleLarge">{title}</ThemedText>
                      <ThemedText variant="bodySmall" tone="secondary">
                        {description}
                      </ThemedText>
                    </View>
                    {active ? (
                      <MaterialIcons name="check-circle" size={24} color={theme.accent} />
                    ) : null}
                  </ThemedSurface>
                </Pressable>
              );
            })}
          </View>

          <ThemedButton
            label={completing ? t('onboarding.done.busy') : t('onboarding.done.cta')}
            onPress={() => void finish(selectedMode)}
            disabled={selectedMode === null}
            loading={completing}
            size="lg"
            fullWidth
            haptic="success"
          />
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  safeArea: { flex: 1 },
  topBar: {
    minHeight: 44,
    paddingHorizontal: Spacing.md,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  page: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.lg,
  },
  hero: { alignItems: 'center', justifyContent: 'center' },
  heroTone: { position: 'absolute' },
  modeCards: { width: '100%', gap: Spacing.sm },
  modeCard: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  modeCardCopy: { flex: 1, gap: Spacing.xxs },
  pressed: { opacity: 0.85 },
});
