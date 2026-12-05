// Mirrors japanwalker.pen Screen 10 (Eqhh9 — Photo Composition Tips).
// Header (back · 拍照建議·Photo Tips with location chip below · help) →
// Hero card (140h anime scene + REFERENCE chip on image + sparkle caption
// row + JP subtitle) → Best Shot Settings 2×2 (icon-tile + tonal subtitle) →
// Composition Tips card (numbered tips with 56×56 rule-of-thirds illustration)
// → Things to Avoid red warn box → Bottom CTA (orange 開啟相機對齊).

import { Fragment, useCallback, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import Animated from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCameraPermission } from 'react-native-vision-camera';
import { bottomPad, Radius } from '../../constants/DesignSystem';
import { useTheme, type ThemePalette } from '../../context/ThemeContext';
import { useT, type TranslationKey } from '../../libs/i18n';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  Pictogram,
  readableTextOn,
  ThemedIconButton,
  ThemedText,
  type PictogramName,
} from '../../components/themed';
import {
  inferAspectRatio,
  inferBestTime,
  inferCameraAngle,
  inferContrast,
  inferDistance,
  inferExposureCompensation,
  inferFocalCell,
  inferMood,
  inferWarnings,
  inferWeather,
  type SceneAnalysis,
  type WarningItem,
} from '../../libs/services/pilgrimage/scene-analysis';
import { getStringParam } from '../../libs/utils/route-params';
import { listItemEnter } from '../../libs/animations/presets';

const WARN_ICONS: Record<WarningItem['icon'], React.ComponentProps<typeof Ionicons>['name']> = {
  sunny: 'sunny',
  moon: 'moon',
  'eye-off': 'eye-off',
  'flash-off': 'flash-off',
  walk: 'walk',
  people: 'people',
  'alert-circle': 'alert-circle',
  contrast: 'contrast',
};

// Shown only when scene analysis is unavailable (offline, decode error). Once
// analysis succeeds we hand control to inferWarnings() which is driven by the
// actual image signals.
const FALLBACK_WARNINGS: WarningItem[] = [
  { icon: 'people', id: 'crowds' },
  { icon: 'flash-off', id: 'flash' },
];

export default function PhotoTipsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const t = useT();
  const params = useLocalSearchParams();
  const paramsSignature = JSON.stringify(params);
  const stableParams = useMemo(
    () => JSON.parse(paramsSignature) as typeof params,
    [paramsSignature]
  );
  const styles = useMemo(() => makeStyles(theme), [theme]);

  const accent = getStringParam(params, 'themeColor') || theme.accent;
  const accentFg = readableTextOn(accent);
  const sceneName = getStringParam(params, 'name') || t('pilgrimageUi.preview.sceneFallback');
  const ep = getStringParam(params, 'ep');
  const epLabel = ep ? t('pilgrimage.album.epLabel', { ep }) : null;
  const analysis: SceneAnalysis | null = null;
  const loading = false;
  const errored = true;

  const bestTime = analysis ? inferBestTime(analysis) : null;
  const weather = analysis ? inferWeather(analysis) : null;
  const cameraAngle = analysis ? inferCameraAngle(analysis) : null;
  const distance = analysis ? inferDistance(analysis) : null;
  const focal = analysis ? inferFocalCell(analysis) : null;
  const aspect = analysis ? inferAspectRatio(analysis) : null;
  const contrast = analysis ? inferContrast(analysis) : null;
  const mood = analysis ? inferMood(analysis) : null;
  const exposure = analysis ? inferExposureCompensation(analysis) : null;
  const warnings = analysis ? inferWarnings(analysis) : null;
  const palette: string[] = [];

  const { hasPermission, requestPermission, canRequestPermission } = useCameraPermission();
  const [requesting, setRequesting] = useState(false);

  const handleStart = useCallback(async () => {
    // Pre-check camera permission so the user sees the iOS/Android dialog
    // from an explicit gesture — firing it inside the camera screen's mount
    // effect can silently fail on iOS.
    if (requesting) return;
    let granted = hasPermission;
    if (!granted && canRequestPermission) {
      try {
        setRequesting(true);
        granted = await requestPermission();
      } finally {
        setRequesting(false);
      }
    }

    if (!granted) {
      // Permanently denied (or user said no). Offer Settings deep-link
      // instead of navigating into a broken camera screen.
      hapticsBridge.warning();
      Alert.alert(
        t('pilgrimageUi.cameraAccessNeededOpenSettingsTitle'),
        t('pilgrimageUi.cameraAccessNeededOpenSettingsMessage'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('pilgrimageUi.camera.openSettings'),
            onPress: () => {
              Linking.openSettings().catch(() => undefined);
            },
          },
        ]
      );
      return;
    }

    hapticsBridge.success();
    router.replace({
      pathname: '/compare/[spotId]',
      params: { ...stableParams },
    });
  }, [router, stableParams, hasPermission, canRequestPermission, requestPermission, requesting, t]);

  const handleHelp = useCallback(() => {
    hapticsBridge.tap();
    // Routes to GPS alignment helper from header — same pre-camera utility.
    router.push({
      pathname: '/compare/align',
      params: { ...stableParams },
    });
  }, [router, stableParams]);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView style={{ flex: 1 }} edges={['top']}>
        <View style={styles.header}>
          <ThemedIconButton
            accessibilityLabel={t('common.back')}
            icon={(c) => <Ionicons name="arrow-back" size={20} color={c} />}
            onPress={() => router.back()}
          />
          <View style={styles.headerCenter}>
            <ThemedText
              variant="titleSmall"
              weight="700"
              style={{ textDecorationLine: 'underline' }}>
              {t('pilgrimageUi.photoTips')}
            </ThemedText>
            <View style={styles.locChip}>
              <Ionicons name="location" size={10} color={accent} />
              <ThemedText
                variant="captionSmall"
                weight="500"
                style={{ color: theme.text.tertiary }}>
                {sceneName}
              </ThemedText>
            </View>
          </View>
          <Pressable
            onPress={handleHelp}
            hitSlop={14}
            accessibilityRole="button"
            accessibilityLabel={t('pilgrimageUi.helpGpsAlignment')}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.6 }]}>
            <Ionicons name="help" size={18} color={theme.text.primary} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 120 }]}
          showsVerticalScrollIndicator={false}>
          {/* Hero card */}
          <View style={styles.heroCard}>
            <View style={styles.heroImageWrap}>
              <View style={styles.referenceChip}>
                <Ionicons name="film" size={12} color={theme.status.warning} />
                <ThemedText
                  variant="captionSmall"
                  weight="700"
                  style={{
                    color: theme.status.warning,
                    letterSpacing: 1,
                  }}>
                  REFERENCE
                </ThemedText>
              </View>
            </View>
            <View style={styles.heroCaption}>
              <View style={styles.captionRow}>
                <Pictogram name="film" size={16} ink={accent} accent={accent} plain />
                <ThemedText variant="bodySmall" weight="600">
                  {epLabel
                    ? t('pilgrimage.album.sceneEpisodeLabel', { episode: epLabel })
                    : t('pilgrimage.album.sceneLabel')}
                </ThemedText>
              </View>
              <ThemedText
                variant="captionSmall"
                style={{
                  color: theme.text.tertiary,
                }}>
                {sceneName}
              </ThemedText>
              {palette.length > 0 ? (
                <View style={styles.paletteRow}>
                  <ThemedText
                    variant="captionSmall"
                    weight="600"
                    style={{
                      color: theme.text.tertiary,
                      letterSpacing: 1,
                    }}>
                    {t('sceneAnalysis.palette')}
                  </ThemedText>
                  <View style={styles.paletteDots}>
                    {palette.map((hex) => (
                      <View
                        key={hex}
                        style={[
                          styles.paletteDot,
                          {
                            backgroundColor: hex,
                            borderColor: theme.glassBorder,
                          },
                        ]}
                      />
                    ))}
                  </View>
                  {mood ? (
                    <ThemedText
                      variant="captionSmall"
                      weight="500"
                      style={{
                        color: theme.text.secondary,
                      }}>
                      · {t(`sceneAnalysis.mood.${mood.id}`)}
                    </ThemedText>
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>

          {/* Best Shot Settings */}
          <SectionHeader
            icon={<Pictogram name="tip" size={18} ink={theme.text.primary} accent={accent} />}
            title={t('pilgrimageUi.bestShotSettings')}
            subtitle={t('pilgrimageUi.referenceBasedGuidance')}
            theme={theme}
          />
          <View style={styles.grid2}>
            <TipTile
              icon="sun"
              tone={theme.status.warning}
              theme={theme}
              label={t('pilgrimageUi.bestTime')}
              {...tileState(
                loading,
                errored,
                bestTime,
                (d) => ({
                  value: t(`sceneAnalysis.bestTime.${d.id}`),
                  subtitle: d.range,
                }),
                t
              )}
            />
            <TipTile
              icon="weather"
              tone={theme.status.info}
              theme={theme}
              label={t('pilgrimageUi.weather')}
              {...tileState(
                loading,
                errored,
                weather,
                (d) => ({
                  value: t(`sceneAnalysis.weather.${d.id}`),
                }),
                t
              )}
            />
            <TipTile
              icon="compass"
              tone={theme.secondary}
              theme={theme}
              label={t('pilgrimageUi.cameraAngle')}
              {...tileState(
                loading,
                errored,
                cameraAngle,
                (d) => ({
                  value: t(`sceneAnalysis.angle.${d.id}`),
                  subtitle: t(`sceneAnalysis.light.${d.light}`),
                }),
                t
              )}
            />
            <TipTile
              icon="walk"
              tone={theme.status.success}
              theme={theme}
              label={t('pilgrimageUi.distance')}
              {...tileState(
                loading,
                errored,
                distance,
                (d) => ({
                  value: t('sceneAnalysis.stepBack', { metres: d.metres }),
                }),
                t
              )}
            />
          </View>

          {/* Composition Tips */}
          <SectionHeader
            icon={<Pictogram name="frame" size={18} ink={theme.text.primary} accent={accent} />}
            title={t('pilgrimageUi.compositionTips')}
            subtitle={t('pilgrimageUi.framingGuidance')}
            theme={theme}
          />
          <View style={styles.tipsList}>
            <Animated.View entering={listItemEnter(0)}>
              <CompoTipRow
                number={1}
                accent={accent}
                accentFg={accentFg}
                theme={theme}
                title={
                  focal
                    ? t('sceneAnalysis.tips.placeSubject', {
                        position: t(`sceneAnalysis.focal.${focal.id}`),
                      })
                    : t('sceneAnalysis.tips.ruleOfThirds')
                }
                body={
                  focal
                    ? t('sceneAnalysis.tips.placeSubjectBody', {
                        position: t(`sceneAnalysis.focal.${focal.id}`),
                      })
                    : t('sceneAnalysis.tips.ruleOfThirdsBody')
                }
                variant="thirds"
                focalLeftPct={focal?.leftPct}
                focalTopPct={focal?.topPct}
              />
            </Animated.View>
            <View style={styles.tipDivider} />
            <Animated.View entering={listItemEnter(1)}>
              <CompoTipRow
                number={2}
                accent={accent}
                accentFg={accentFg}
                theme={theme}
                title={t('pilgrimageUi.keepTheAnimeCameraAngle')}
                body={
                  cameraAngle
                    ? t('sceneAnalysis.tips.matchAngleBody', {
                        angle: t(`sceneAnalysis.angle.${cameraAngle.id}`),
                        light: t(`sceneAnalysis.light.${cameraAngle.light}`),
                      })
                    : t('sceneAnalysis.tips.matchAngleFallback')
                }
                variant="angle"
              />
            </Animated.View>
            <View style={styles.tipDivider} />
            <Animated.View entering={listItemEnter(2)}>
              <CompoTipRow
                number={3}
                accent={accent}
                accentFg={accentFg}
                theme={theme}
                title={
                  aspect
                    ? t('sceneAnalysis.tips.suggestedRatio', { ratio: aspect.ratio })
                    : t('sceneAnalysis.tips.includeLandmark')
                }
                body={
                  aspect && contrast
                    ? [
                        t(`sceneAnalysis.aspect.${aspect.id}`),
                        t(`sceneAnalysis.contrast.${contrast.id}`),
                        exposure && exposure.ev !== '0'
                          ? t(`sceneAnalysis.exposure.${exposure.id}`, { ev: exposure.ev })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : t('sceneAnalysis.tips.includeLandmarkBody')
                }
                variant="frame"
              />
            </Animated.View>
          </View>

          {/* Things to Avoid */}
          <SectionHeader
            icon={<Ionicons name="warning" size={16} color={theme.status.error} />}
            title={t('pilgrimageUi.thingsToAvoid')}
            subtitle={t('pilgrimageUi.accuracyAndSafetyChecks')}
            theme={theme}
          />
          <View style={styles.warnBox}>
            {(warnings ?? FALLBACK_WARNINGS).map((w, i) => (
              <Fragment key={`${w.icon}-${i}`}>
                {i > 0 ? <View style={styles.warnDivider} /> : null}
                <WarnRow
                  icon={WARN_ICONS[w.icon]}
                  theme={theme}
                  title={t(`sceneAnalysis.warning.${w.id}.title`)}
                  body={t(`sceneAnalysis.warning.${w.id}.body`)}
                />
              </Fragment>
            ))}
          </View>
        </ScrollView>

        <View
          style={[
            styles.footer,
            {
              paddingBottom: bottomPad(insets),
              borderTopColor: theme.glassBorder,
              backgroundColor: `${theme.background.primary}F0`,
            },
          ]}>
          <Pressable
            onPress={handleStart}
            accessibilityRole="button"
            accessibilityLabel={t('pilgrimageUi.startArCamera')}
            style={({ pressed }) => [
              styles.startBtn,
              { backgroundColor: accent, opacity: pressed ? 0.9 : 1 },
            ]}>
            <Pictogram name="camera" size={22} ink={accentFg} accent={accent} plain />
            <View style={{ alignItems: 'center', gap: 1 }}>
              <ThemedText variant="bodySmall" weight="700" style={{ color: accentFg }}>
                {t('pilgrimageUi.startArCamera2')}
              </ThemedText>
              <ThemedText
                variant="captionSmall"
                weight="600"
                style={{
                  color: `${accentFg}99`,
                  letterSpacing: 0.6,
                }}>
                {t('pilgrimageUi.alignWithScene')}
              </ThemedText>
            </View>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

function tileState<T>(
  loading: boolean,
  errored: boolean,
  data: T | null,
  ready: (d: T) => { value: string; subtitle?: string },
  t: (key: TranslationKey) => string
): { value: string; subtitle: string; loading: boolean; muted: boolean } {
  if (loading) {
    return {
      value: t('sceneAnalysis.analyzingShort'),
      subtitle: t('sceneAnalysis.analyzing'),
      loading: true,
      muted: false,
    };
  }
  if (errored || !data) {
    return {
      value: t('common.unavailable'),
      subtitle: t('pilgrimageUi.imageUnavailable'),
      loading: false,
      muted: true,
    };
  }
  const next = ready(data);
  return { value: next.value, subtitle: next.subtitle ?? '', loading: false, muted: false };
}

function SectionHeader({
  icon,
  title,
  subtitle,
  theme,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  theme: ThemePalette;
}) {
  return (
    <View style={sectionHeaderStyles.wrap}>
      <View style={sectionHeaderStyles.left}>
        {icon}
        <ThemedText variant="bodySmall" weight="700">
          {title}
        </ThemedText>
      </View>
      {subtitle ? (
        <ThemedText variant="captionSmall" weight="500" style={{ color: theme.text.tertiary }}>
          {subtitle}
        </ThemedText>
      ) : null}
    </View>
  );
}

const sectionHeaderStyles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});

function TipTile({
  icon,
  tone,
  theme,
  label,
  value,
  subtitle,
  loading,
  muted,
}: {
  icon: PictogramName;
  tone: string;
  theme: ThemePalette;
  label: string;
  value: string;
  subtitle: string;
  loading?: boolean;
  muted?: boolean;
}) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const subtitleColor = muted ? theme.text.tertiary : tone;
  const valueColor = muted ? theme.text.secondary : theme.text.primary;
  return (
    <View style={[styles.tile, loading && { opacity: 0.65 }]}>
      <View style={styles.tileHead}>
        <View style={[styles.tileIcon, { backgroundColor: `${tone}26` }]}>
          <Pictogram name={icon} size={16} ink={tone} accent={tone} plain />
        </View>
        <ThemedText variant="captionSmall" weight="600" style={{ color: theme.text.secondary }}>
          {label}
        </ThemedText>
      </View>
      <ThemedText variant="titleSmall" weight="700" style={{ color: valueColor }}>
        {value}
      </ThemedText>
      <ThemedText variant="captionSmall" weight="500" style={{ color: subtitleColor }}>
        {subtitle}
      </ThemedText>
    </View>
  );
}

function CompoTipRow({
  number,
  accent,
  accentFg,
  theme,
  title,
  body,
  variant,
  focalLeftPct,
  focalTopPct,
}: {
  number: number;
  accent: string;
  accentFg: string;
  theme: ThemePalette;
  title: string;
  body: string;
  variant: 'thirds' | 'angle' | 'frame';
  focalLeftPct?: number;
  focalTopPct?: number;
}) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.tipRow}>
      <View style={styles.tipDiag}>
        <DiagIllustration
          variant={variant}
          accent={accent}
          theme={theme}
          focalLeftPct={focalLeftPct}
          focalTopPct={focalTopPct}
        />
      </View>
      <View style={styles.tipBody}>
        <View style={styles.tipTitleRow}>
          <View style={[styles.numberBadge, { backgroundColor: accent }]}>
            <ThemedText variant="captionSmall" weight="700" style={{ color: accentFg }}>
              {number}
            </ThemedText>
          </View>
          <ThemedText variant="bodySmall" weight="700">
            {title}
          </ThemedText>
        </View>
        <ThemedText variant="captionSmall" style={{ color: theme.text.tertiary, lineHeight: 16 }}>
          {body}
        </ThemedText>
      </View>
    </View>
  );
}

function DiagIllustration({
  variant,
  accent,
  theme,
  focalLeftPct,
  focalTopPct,
}: {
  variant: 'thirds' | 'angle' | 'frame';
  accent: string;
  theme: ThemePalette;
  focalLeftPct?: number;
  focalTopPct?: number;
}) {
  const grid = theme.text.tertiary;
  if (variant === 'thirds') {
    // Default to bottom-right intersection if no focal cell supplied.
    const dotLeft = `${focalLeftPct ?? 66.66}%` as `${number}%`;
    const dotTop = `${focalTopPct ?? 66.66}%` as `${number}%`;
    return (
      <View style={diagStyles.box}>
        {/* horizontal lines */}
        <View
          style={[diagStyles.hLine, { top: '33.33%', backgroundColor: accent, opacity: 0.7 }]}
        />
        <View
          style={[diagStyles.hLine, { top: '66.66%', backgroundColor: accent, opacity: 0.7 }]}
        />
        {/* vertical lines */}
        <View
          style={[diagStyles.vLine, { left: '33.33%', backgroundColor: accent, opacity: 0.7 }]}
        />
        <View
          style={[diagStyles.vLine, { left: '66.66%', backgroundColor: accent, opacity: 0.7 }]}
        />
        {/* hot dot — placed at the inferred focal intersection */}
        <View
          style={[
            diagStyles.dot,
            {
              left: dotLeft,
              top: dotTop,
              backgroundColor: accent,
              marginLeft: -5,
              marginTop: -5,
              width: 10,
              height: 10,
              borderRadius: 5,
            },
          ]}
        />
      </View>
    );
  }
  if (variant === 'angle') {
    return (
      <View style={diagStyles.box}>
        <View style={[diagStyles.vLine, { left: '50%', backgroundColor: grid, opacity: 0.5 }]} />
        <View style={[diagStyles.angleLine, { backgroundColor: accent }]} />
        <View
          style={[
            diagStyles.dot,
            {
              left: 8,
              top: 38,
              backgroundColor: accent,
            },
          ]}
        />
      </View>
    );
  }
  // frame
  return (
    <View style={diagStyles.box}>
      <View style={[diagStyles.frameInner, { borderColor: accent }]} />
      <View
        style={[
          diagStyles.dot,
          { left: '50%', top: '50%', backgroundColor: accent, marginLeft: -4, marginTop: -4 },
        ]}
      />
    </View>
  );
}

const diagStyles = StyleSheet.create({
  box: {
    width: 56,
    height: 56,
    borderRadius: Radius.card,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  hLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
  },
  vLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
  },
  angleLine: {
    position: 'absolute',
    width: 40,
    height: 1,
    top: 26,
    left: 8,
    transform: [{ rotate: '-20deg' }],
  },
  frameInner: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    bottom: 10,
    borderWidth: 1.5,
    borderRadius: Radius.sm,
  },
  dot: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});

function WarnRow({
  icon,
  theme,
  title,
  body,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  theme: ThemePalette;
  title: string;
  body: string;
}) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.warnRow}>
      <View style={[styles.warnIcon, { backgroundColor: `${theme.status.error}22` }]}>
        <Ionicons name={icon} size={14} color={theme.status.error} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <ThemedText variant="bodySmall" weight="700">
          {title}
        </ThemedText>
        <ThemedText variant="captionSmall" style={{ color: theme.text.tertiary, lineHeight: 16 }}>
          {body}
        </ThemedText>
      </View>
    </View>
  );
}

function makeStyles(theme: ThemePalette) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: theme.background.primary },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 12,
      gap: 12,
    },
    iconBtn: {
      width: 40,
      height: 40,
      borderRadius: Radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    headerCenter: {
      flex: 1,
      alignItems: 'center',
      gap: 4,
    },
    locChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: Radius.card,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    scroll: {
      paddingHorizontal: 16,
      paddingTop: 10,
      gap: 14,
    },
    heroCard: {
      borderRadius: Radius.card,
      overflow: 'hidden',
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    heroImageWrap: {
      width: '100%',
      height: 180,
      position: 'relative',
      backgroundColor: theme.background.tertiary,
    },
    heroImage: {
      width: '100%',
      height: '100%',
    },
    referenceChip: {
      position: 'absolute',
      top: 12,
      left: 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: Radius.sm,
      backgroundColor: 'rgba(0,0,0,0.7)',
    },
    heroCaption: {
      padding: 14,
      gap: 6,
    },
    captionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    paletteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 6,
    },
    paletteDots: {
      flexDirection: 'row',
      gap: 4,
    },
    paletteDot: {
      width: 12,
      height: 12,
      borderRadius: 6,
      borderWidth: 1,
    },
    grid2: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    tile: {
      width: '48%',
      padding: 12,
      borderRadius: Radius.card,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
      gap: 8,
    },
    tileHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    tileIcon: {
      width: 28,
      height: 28,
      borderRadius: Radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tipsList: {
      padding: 4,
      borderRadius: Radius.card,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    tipRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 10,
    },
    tipDiag: {
      width: 56,
      height: 56,
    },
    tipBody: {
      flex: 1,
      gap: 4,
    },
    tipTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    numberBadge: {
      width: 20,
      height: 20,
      borderRadius: Radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tipDivider: {
      height: 1,
      backgroundColor: theme.glassBorder,
      marginHorizontal: 10,
    },
    warnBox: {
      borderRadius: Radius.card,
      backgroundColor: `${theme.status.error}10`,
      borderWidth: 1,
      borderColor: `${theme.status.error}40`,
      overflow: 'hidden',
    },
    warnRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 12,
    },
    warnIcon: {
      width: 28,
      height: 28,
      borderRadius: Radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    warnDivider: {
      height: 1,
      backgroundColor: `${theme.status.error}30`,
    },
    footer: {
      paddingHorizontal: 16,
      paddingTop: 12,
      borderTopWidth: 1,
    },
    startBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      height: 54,
      borderRadius: Radius.card,
    },
  });
}
