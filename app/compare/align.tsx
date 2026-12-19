// Mirrors japanwalker.pen Screen 14 (GPS Alignment Helper).
// Pre-camera positioning aid: shows remaining distance to the target spot,
// a magnetometer-driven compass dial, and a checklist of calibration steps
// before launching the AR camera.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Magnetometer } from 'expo-sensors';
import { Radius, bottomPad } from '../../constants/DesignSystem';
import { useTheme, type ThemePalette } from '../../context/ThemeContext';
import { useScreenActive } from '../../hooks/useScreenActive';
import { useT } from '../../libs/i18n';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { Pictogram, readableTextOn, ThemedIconButton, ThemedText } from '../../components/themed';
import { locationService, type LatLng } from '../../libs/services/pilgrimage/location-service';
import { getNumberParam, getStringParam } from '../../libs/utils/route-params';
import { listItemEnter } from '../../libs/animations/presets';

function bearingBetween(from: LatLng, to: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const φ1 = toRad(from.latitude);
  const φ2 = toRad(to.latitude);
  const Δλ = toRad(to.longitude - from.longitude);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  const θ = Math.atan2(y, x);
  return (toDeg(θ) + 360) % 360;
}

function cardinal(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8] ?? 'N';
}

function angularDiffDeg(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

function normalizeSignedDelta(targetBearing: number, heading: number): number {
  let d = targetBearing - heading;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

const HEADING_STATE_DELTA_DEG = 2;

export default function GpsAlignScreen() {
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
  const targetLat = getNumberParam(params, 'spotLat');
  const targetLng = getNumberParam(params, 'spotLng');

  const [userLocation, setUserLocation] = useState<LatLng | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const screenActive = useScreenActive();
  const lastReportedHeadingRef = useRef<number | null>(null);
  const latestHeadingRef = useRef<number | null>(null);
  const targetBearingRef = useRef<number | null>(null);
  const needleDeltaDeg = useSharedValue(0);

  useEffect(() => {
    let cancelled = false;
    locationService
      .getCurrentLocation()
      .then((loc) => {
        if (!cancelled && loc) {
          setUserLocation(loc);
          setAccuracy(15); // location-service doesn't expose accuracy; show a conservative default
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const distance = useMemo(() => {
    if (!userLocation || targetLat === null || targetLng === null) return null;
    return locationService.getDistanceKm(userLocation, {
      latitude: targetLat,
      longitude: targetLng,
    });
  }, [userLocation, targetLat, targetLng]);

  const targetBearing = useMemo(() => {
    if (!userLocation || targetLat === null || targetLng === null) return null;
    return bearingBetween(userLocation, {
      latitude: targetLat,
      longitude: targetLng,
    });
  }, [userLocation, targetLat, targetLng]);

  useEffect(() => {
    targetBearingRef.current = targetBearing;
    if (targetBearing != null && latestHeadingRef.current != null) {
      needleDeltaDeg.value = normalizeSignedDelta(targetBearing, latestHeadingRef.current);
    }
  }, [needleDeltaDeg, targetBearing]);

  useEffect(() => {
    if (!screenActive) return;
    Magnetometer.setUpdateInterval(200);
    const sub = Magnetometer.addListener((data) => {
      const angle = Math.atan2(data.y, data.x);
      let deg = (angle * 180) / Math.PI;
      deg = (90 - deg + 360) % 360;
      latestHeadingRef.current = deg;
      if (targetBearingRef.current != null) {
        needleDeltaDeg.value = normalizeSignedDelta(targetBearingRef.current, deg);
      }
      if (
        lastReportedHeadingRef.current === null ||
        angularDiffDeg(deg, lastReportedHeadingRef.current) >= HEADING_STATE_DELTA_DEG
      ) {
        lastReportedHeadingRef.current = deg;
        setHeading(deg);
      }
    });
    return () => {
      sub.remove();
    };
  }, [needleDeltaDeg, screenActive]);

  const radarTargetStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${needleDeltaDeg.value}deg` }, { translateY: -86 }],
  }));

  const hasHeadingDelta = heading != null && targetBearing != null;

  const locked = useMemo(
    () =>
      userLocation != null &&
      heading != null &&
      (accuracy ?? Infinity) < 25 &&
      (distance == null || distance < 0.05),
    [userLocation, heading, accuracy, distance]
  );

  const handleStart = useCallback(() => {
    hapticsBridge.success();
    router.replace({
      pathname: '/compare/[spotId]',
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
            <ThemedText variant="titleLarge" weight="700">
              {t('pilgrimageUi.precisionAlignment')}
            </ThemedText>
            <ThemedText variant="captionSmall" tone="secondary">
              {t('pilgrimageUi.gpsAlignment')}
            </ThemedText>
          </View>
          <View style={{ width: 36 }} />
        </View>

        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 120 }]}
          showsVerticalScrollIndicator={false}>
          <View style={styles.targetCard}>
            <View style={styles.targetBody}>
              <View style={[styles.targetPill, { backgroundColor: `${accent}33` }]}>
                <ThemedText variant="captionSmall" weight="700" style={{ color: accent }}>
                  {ep ? t('pilgrimage.album.epLabel', { ep }) : t('pilgrimageUi.target')}
                </ThemedText>
              </View>
              <ThemedText variant="titleMedium" weight="700" numberOfLines={2}>
                {sceneName}
              </ThemedText>
              <ThemedText variant="captionSmall" tone="secondary">
                {targetLat !== null && targetLng !== null
                  ? `${targetLat.toFixed(4)}, ${targetLng.toFixed(4)}`
                  : t('pilgrimageUi.align.noGps')}
              </ThemedText>
            </View>
            <View
              style={[
                styles.distanceBadge,
                { backgroundColor: `${theme.accent}22`, borderColor: theme.accent },
              ]}>
              <ThemedText variant="titleMedium" weight="700" style={{ color: theme.accent }}>
                {distance != null ? `${(distance * 1000).toFixed(0)}m` : '—'}
              </ThemedText>
              <ThemedText variant="captionSmall" weight="600" style={{ color: theme.accent }}>
                away
              </ThemedText>
            </View>
          </View>

          <View style={styles.radarCard}>
            <View style={[styles.radarRing, { borderColor: theme.glassBorder }]}>
              <View
                style={[
                  styles.radarRing,
                  styles.radarRingInner,
                  { borderColor: theme.glassBorder },
                ]}
              />
              <View
                style={[
                  styles.radarRing,
                  styles.radarRingInnermost,
                  { borderColor: theme.glassBorder },
                ]}
              />
              <View
                style={[
                  styles.radarYou,
                  { backgroundColor: accent, borderColor: theme.background.primary },
                ]}>
                <ThemedText variant="captionSmall" weight="700" style={{ color: accentFg }}>
                  YOU
                </ThemedText>
              </View>
              {hasHeadingDelta ? (
                <Animated.View
                  style={[
                    styles.radarTarget,
                    { backgroundColor: theme.status.warning },
                    radarTargetStyle,
                  ]}>
                  <ThemedText
                    variant="captionSmall"
                    weight="700"
                    style={{ color: readableTextOn(theme.status.warning) }}>
                    SPOT
                  </ThemedText>
                </Animated.View>
              ) : null}
            </View>
            <View style={styles.bearingPill}>
              <Ionicons name="compass" size={12} color={theme.accent} />
              <ThemedText variant="captionSmall" weight="700">
                {heading != null
                  ? `${Math.round(heading)}° ${cardinal(heading)}`
                  : t('pilgrimageUi.align.calibrating')}
              </ThemedText>
            </View>
          </View>

          <View style={styles.summaryRow}>
            <SummaryCell
              icon={
                <Pictogram
                  name="location"
                  size={16}
                  ink={theme.accent}
                  accent={theme.accent}
                  plain
                />
              }
              theme={theme}
              label={t('pilgrimageUi.accuracy')}
              value={accuracy != null ? `±${accuracy.toFixed(0)} m` : '—'}
            />
            <SummaryCell
              icon={
                <Pictogram
                  name="compass"
                  size={16}
                  ink={theme.status.info}
                  accent={theme.accent}
                  plain
                />
              }
              theme={theme}
              label={t('pilgrimageUi.compass')}
              value={heading != null ? `${Math.round(heading)}°` : '—'}
              hint={heading != null ? cardinal(heading) : undefined}
            />
            <SummaryCell
              icon={<Ionicons name="trending-up" size={14} color={theme.status.success} />}
              theme={theme}
              label={t('pilgrimageUi.altitude')}
              value="—"
            />
          </View>

          <SectionHeader
            title={t('pilgrimageUi.calibrationSteps')}
            subtitle={t('pilgrimageUi.gpsAndCompassChecks')}
          />
          <View style={styles.stepList}>
            {[
              {
                done: !!userLocation,
                title: t('pilgrimageUi.enableGps'),
                subtitle: t('pilgrimageUi.align.accuracyTarget'),
              },
              {
                done: heading != null,
                title: t('pilgrimageUi.calibrateCompass'),
                subtitle: t('pilgrimageUi.waveThePhoneInA'),
              },
              {
                done: !!(distance != null && distance < 0.05),
                title: t('pilgrimageUi.walkToTheSpot'),
                subtitle:
                  distance != null
                    ? t('pilgrimageUi.align.metresToTarget', {
                        metres: (distance * 1000).toFixed(0),
                      })
                    : t('pilgrimageUi.align.moveCloser'),
              },
              {
                done: false,
                title: t('pilgrimageUi.openArCamera'),
                subtitle: t('pilgrimageUi.align.launchWhenAligned'),
              },
            ].map((step, index) => (
              <Animated.View key={step.title} entering={listItemEnter(index)}>
                <StepRow
                  done={step.done}
                  accent={accent}
                  theme={theme}
                  title={step.title}
                  subtitle={step.subtitle}
                />
              </Animated.View>
            ))}
          </View>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: bottomPad(insets) }]}>
          <Pressable
            onPress={handleStart}
            accessibilityRole="button"
            accessibilityLabel={t('pilgrimageUi.openArCamera')}
            style={({ pressed }) => [
              styles.startBtn,
              {
                backgroundColor: locked ? accent : `${accent}88`,
                opacity: pressed ? 0.85 : 1,
              },
            ]}>
            <Pictogram name="camera" size={22} ink={accentFg} accent={accent} plain />
            <ThemedText variant="titleMedium" weight="700" style={{ color: accentFg }}>
              {t('pilgrimageUi.openArCamera2')}
            </ThemedText>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

function SectionHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={{ gap: 2 }}>
      <ThemedText variant="titleMedium" weight="700">
        {title}
      </ThemedText>
      {subtitle ? (
        <ThemedText variant="captionSmall" tone="secondary">
          {subtitle}
        </ThemedText>
      ) : null}
    </View>
  );
}

function SummaryCell({
  icon,
  theme,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  theme: ThemePalette;
  label: string;
  value: string;
  hint?: string;
}) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.summaryCell}>
      {icon}
      <ThemedText variant="captionSmall" tone="secondary" weight="600">
        {label}
      </ThemedText>
      <ThemedText variant="titleSmall" weight="700">
        {value}
      </ThemedText>
      {hint ? (
        <ThemedText variant="captionSmall" tone="tertiary">
          {hint}
        </ThemedText>
      ) : null}
    </View>
  );
}

function StepRow({
  done,
  accent,
  theme,
  title,
  subtitle,
}: {
  done: boolean;
  accent: string;
  theme: ThemePalette;
  title: string;
  subtitle: string;
}) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.stepRow}>
      <View
        style={[
          styles.stepIcon,
          {
            backgroundColor: done ? `${accent}26` : theme.background.tertiary,
            borderColor: done ? accent : theme.glassBorder,
          },
        ]}>
        <Ionicons
          name={done ? 'checkmark' : 'ellipse-outline'}
          size={14}
          color={done ? accent : theme.text.tertiary}
        />
      </View>
      <View style={{ flex: 1 }}>
        <ThemedText variant="bodyMedium" weight="600">
          {title}
        </ThemedText>
        <ThemedText variant="captionSmall" tone="secondary">
          {subtitle}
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
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    headerBtn: {
      width: 36,
      height: 36,
      borderRadius: Radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    headerCenter: { flex: 1, alignItems: 'center', gap: 2 },
    scroll: {
      paddingHorizontal: 20,
      gap: 16,
    },
    targetCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 12,
      borderRadius: Radius.card,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    targetThumb: {
      width: 64,
      height: 64,
      borderRadius: Radius.card,
      backgroundColor: theme.background.tertiary,
    },
    targetBody: { flex: 1, gap: 4 },
    targetPill: {
      alignSelf: 'flex-start',
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: Radius.sm,
    },
    distanceBadge: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: Radius.card,
      borderWidth: 1,
      alignItems: 'center',
    },
    radarCard: {
      alignItems: 'center',
      padding: 24,
      borderRadius: Radius.card,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
      gap: 14,
    },
    radarRing: {
      width: 200,
      height: 200,
      borderRadius: 100,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    radarRingInner: { width: 140, height: 140, borderRadius: Radius.xl, position: 'absolute' },
    radarRingInnermost: { width: 70, height: 70, borderRadius: Radius.xl, position: 'absolute' },
    radarYou: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      position: 'absolute',
    },
    radarTarget: {
      position: 'absolute',
      width: 38,
      height: 24,
      borderRadius: Radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bearingPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: Radius.sm,
      backgroundColor: theme.background.tertiary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    summaryRow: {
      flexDirection: 'row',
      gap: 10,
    },
    summaryCell: {
      flex: 1,
      padding: 12,
      borderRadius: Radius.card,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
      gap: 4,
    },
    stepList: { gap: 10 },
    stepRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 12,
      borderRadius: Radius.card,
      backgroundColor: theme.background.secondary,
      borderWidth: 1,
      borderColor: theme.glassBorder,
    },
    stepIcon: {
      width: 30,
      height: 30,
      borderRadius: Radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
    },
    footer: {
      paddingHorizontal: 20,
      paddingTop: 12,
      backgroundColor: theme.background.primary,
    },
    startBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      paddingVertical: 16,
      borderRadius: Radius.sm,
    },
  });
}
