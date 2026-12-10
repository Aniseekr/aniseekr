/* eslint-disable react-hooks/set-state-in-effect -- Existing share auto-match state model is out of scope for the Phase 2 motion pass. */
// Builds a branded share image with both the anime reference and the user's
// shot. The user picks a template (visual style) and ratio (target platform);
// react-native-view-shot captures the rendered card into a PNG that the
// platform-specific share intent (or the OS share sheet) delivers.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Animated from 'react-native-reanimated';
// The root export throws for these since SDK 56; the legacy entry keeps them.
import * as MediaLibrary from 'expo-media-library/legacy';
import { captureRef } from 'react-native-view-shot';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, bottomPad } from '../../constants/DesignSystem';
import { useTheme, type ThemePalette } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  ON_DARK,
  Pictogram,
  readableTextOn,
  ThemedIconButton,
  ThemedText,
  type PictogramName,
} from '../../components/themed';
import {
  formatShareLocation,
  getShareEpisode,
  getShareFrameValid,
  getShareMatchScore,
  getShareSceneName,
} from '../../libs/services/pilgrimage/share-card';
import { getNumberParam, getStringParam } from '../../libs/utils/route-params';
import {
  ShareCard,
  SHARE_TEMPLATES,
  SHARE_RATIOS,
  ratioToAspect,
  type ShareRatio,
  type ShareTemplate,
} from '../../components/pilgrimage/ShareCard';
import { shareRatioForShot } from '../../libs/services/pilgrimage/share-aspect';
import { ShareComposerControls } from '../../components/pilgrimage/ShareComposerControls';
import { CropSheet } from '../../components/pilgrimage/CropSheet';
import { CornerPinSheet } from '../../components/pilgrimage/CornerPinSheet';
import {
  getExportDimensions,
  normalizeWatermarkText,
  type ExportResolution,
  type WatermarkFontId,
  type WatermarkPosition,
} from '../../libs/services/pilgrimage/share-composer';
import {
  getFilterMatrix,
  IDENTITY_COLOR_MATRIX,
  type FilterPresetId,
} from '../../libs/services/pilgrimage/share-filters';
import { loadAutoColorMatrix } from '../../libs/services/pilgrimage/share-auto-match';
import {
  tiltCorrectionTransform,
  type Pt,
  type RNPerspectiveTransform,
} from '../../libs/services/pilgrimage/share-perspective';
import {
  buildShareCaption,
  saveShareImage,
  shareSavedImage,
  shareToInstagram,
  shareToLine,
  shareToSystem,
  shareToTwitter,
  type ShareIntentResult,
  type SharePlatform,
} from '../../libs/services/pilgrimage/share-intents';
import { useT } from '../../libs/i18n';
import { listItemEnterDown, toastEnter, toastExit } from '../../libs/animations/presets';
import { ThemedSwitch } from '../../components/themed/ThemedSwitch';
import { useSubscription } from '../../context/SubscriptionContext';
import { PaywallSheet } from '../../components/subscription/PaywallSheet';
import { ProOptionChips } from '../../components/pilgrimage/ProOptionChips';
import {
  buildDateline,
  BRAND_MARKS,
  effectiveBrandMark,
  type BrandMarkStyle,
} from '../../libs/services/pilgrimage/share-brand-mark';
import { captureSizeForPixels } from '../../libs/services/pilgrimage/export-capture';

export default function ShareComparisonScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const t = useT();
  const params = useLocalSearchParams();
  const { width: winW } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  const accent = getStringParam(params, 'themeColor') || theme.accent;
  const accentFg = readableTextOn(accent);
  const sceneName = getShareSceneName(params);
  const animeTitle = getStringParam(params, 'animeTitle');
  const ep = getShareEpisode(params);
  const matchScore = getShareMatchScore(params);
  const frameValid = getShareFrameValid(params);
  const locationText = formatShareLocation(params);
  // preview.tsx only forwards an imported reference (it blanks `imageUrl`
  // otherwise) and never sends `referenceKind`, so trust the param as is.
  const imageUrl = getStringParam(params, 'imageUrl') ?? '';
  const shotUri = getStringParam(params, 'shotUri') ?? '';
  // Captured shot dimensions (orientation truth) forwarded by preview.tsx via
  // buildShareRouteParams. `0` / missing → unknown; the helpers fall back to
  // square/cover and never invent a letterbox.
  const shotWidth = getNumberParam(params, 'shotWidth') ?? 0;
  const shotHeight = getNumberParam(params, 'shotHeight') ?? 0;

  const [template, setTemplate] = useState<ShareTemplate>('polaroid');
  const [ratio, setRatio] = useState<ShareRatio>(() => shareRatioForShot(shotWidth, shotHeight));
  const [showScore, setShowScore] = useState(true);
  const [showLocation, setShowLocation] = useState(true);
  const [showDate, setShowDate] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  // Composer state — Track A (background color, image swap, watermark, export resolution).
  const [swapOrder, setSwapOrder] = useState(false);
  const [customBg, setCustomBg] = useState<string | null>(null);
  const [watermarkInput, setWatermarkInput] = useState('');
  const [watermarkPosition, setWatermarkPosition] = useState<WatermarkPosition>('bottomRight');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.85);
  const [watermarkColor, setWatermarkColor] = useState<string | null>(null);
  const [watermarkFont, setWatermarkFont] = useState<WatermarkFontId>('system');
  const [exportResolution, setExportResolution] = useState<ExportResolution>('1080p');
  const { isPro } = useSubscription();
  const [paywallVisible, setPaywallVisible] = useState(false);
  const [brandMarkChoice, setBrandMarkChoice] = useState<BrandMarkStyle>(BRAND_MARKS[0].id);
  // What is rendered and exported: a Pro choice falls back once Pro is gone.
  const brandMarkStyle = effectiveBrandMark(BRAND_MARKS, brandMarkChoice, isPro);
  const resolution: ExportResolution =
    exportResolution === 'full' && !isPro ? '1080p' : exportResolution;

  const watermarkText = useMemo(() => normalizeWatermarkText(watermarkInput), [watermarkInput]);
  const exportDims = useMemo(
    () =>
      getExportDimensions(
        ratio,
        resolution,
        shotWidth > 0 && shotHeight > 0 ? Math.min(shotWidth, shotHeight) : null
      ),
    [ratio, resolution, shotWidth, shotHeight]
  );

  // Filter + crop state (Track B). `croppedShotUri` overrides the route-param
  // shot when the user applies a crop; resetting it falls back to the original.
  const [filterPreset, setFilterPreset] = useState<FilterPresetId>('none');
  const [filterIntensity, setFilterIntensity] = useState(0.7);
  const [croppedShotUri, setCroppedShotUri] = useState<string | null>(null);
  const [cropOpen, setCropOpen] = useState(false);

  const presetMatrix = useMemo(
    () => (filterPreset === 'none' ? null : getFilterMatrix(filterPreset, filterIntensity)),
    [filterPreset, filterIntensity]
  );
  const effectiveShotUri = croppedShotUri ?? shotUri;

  // Track C #5 — auto color match.
  const [autoMatchEnabled, setAutoMatchEnabled] = useState(false);
  const [autoMatchMatrix, setAutoMatchMatrix] = useState<number[] | null>(null);
  const [autoMatchLoading, setAutoMatchLoading] = useState(false);

  useEffect(() => {
    if (!autoMatchEnabled || !imageUrl || !effectiveShotUri) {
      return;
    }
    let cancelled = false;
    setAutoMatchLoading(true);
    loadAutoColorMatrix(imageUrl, effectiveShotUri)
      .then((res) => {
        if (cancelled) return;
        // Compare by VALUE — applyAutoColorMatrix returns a fresh identity array
        // on no-data, so a reference check would never null out and an identity
        // matrix would silently override the user's chosen preset filter.
        const isIdentity = res.matrix.every((v, i) => v === IDENTITY_COLOR_MATRIX[i]);
        setAutoMatchMatrix(isIdentity ? null : res.matrix);
      })
      .catch(() => {
        if (!cancelled) setAutoMatchMatrix(null);
      })
      .finally(() => {
        if (!cancelled) setAutoMatchLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [autoMatchEnabled, imageUrl, effectiveShotUri]);

  // Track C #8 — auto perspective from capture sensors + manual 4-corner warp.
  // `tilt`/`headingDeltaDeg` are forwarded by preview.tsx from the shot's sensor
  // snapshot; the toggle stays disabled until both are present.
  const tiltDeg = getNumberParam(params, 'tilt');
  const headingDeltaDeg = getNumberParam(params, 'headingDeltaDeg');
  const autoWarpAvailable = tiltDeg !== null && headingDeltaDeg !== null;
  const [autoWarpEnabled, setAutoWarpEnabled] = useState(false);
  // Manual corner-pin is stored as resolution-independent [0..1] corner
  // fractions; ShareCard rebuilds the matrix at each cell's measured size so
  // the warp matches the editor regardless of the card cell's pixel size.
  const [manualWarpCorners, setManualWarpCorners] = useState<Pt[] | null>(null);
  const [warpOpen, setWarpOpen] = useState(false);
  // Auto (tilt/heading) warp only — manual corner-pin wins downstream in the
  // cell (it needs the cell size, which lives in ShareCard).
  const perspectiveTransform: RNPerspectiveTransform = useMemo(() => {
    if (autoWarpEnabled) return tiltCorrectionTransform({ tiltDeg, headingDeltaDeg });
    return [];
  }, [autoWarpEnabled, tiltDeg, headingDeltaDeg]);

  // Final matrix priority: auto match (when ready) overrides preset filter.
  const effectiveAutoMatchMatrix =
    autoMatchEnabled && imageUrl && effectiveShotUri ? autoMatchMatrix : null;
  const filterMatrix = effectiveAutoMatchMatrix ? effectiveAutoMatchMatrix : presetMatrix;

  const cardRef = useRef<ViewInstance>(null);
  const [mediaPerm, requestMediaPerm] = MediaLibrary.usePermissions({
    // Save-only: READ_MEDIA_IMAGES is blocked in app.json, so asking for read
    // access throws on Android 13+ and every save silently fails.
    writeOnly: true,
    granularPermissions: ['photo'],
  });

  const today = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  }, []);
  // The date + place line follows the card's own date / location toggles, so
  // turning location off never leaks it through the mark.
  const brandMark = useMemo(
    () => ({
      style: brandMarkStyle,
      dateline: buildDateline([showDate ? today : null, showLocation ? locationText : null]),
    }),
    [brandMarkStyle, showDate, today, showLocation, locationText]
  );
  const brandMarkOptions = useMemo(
    () =>
      BRAND_MARKS.map((o) => ({
        ...o,
        label: t(`pilgrimage.brandMark.${o.id}`),
      })),
    [t]
  );

  const cardWidth = Math.min(winW - 32, 420);
  const cardAspect = ratioToAspect(ratio);
  const cardHeight = cardWidth / cardAspect;

  const ensureMediaPerm = useCallback(async () => {
    if (mediaPerm?.granted) return true;
    const next = await requestMediaPerm();
    return next.granted;
  }, [mediaPerm, requestMediaPerm]);

  const captureCard = useCallback(async (): Promise<string | null> => {
    if (!cardRef.current) return null;
    try {
      return await captureRef(cardRef.current, {
        format: 'png',
        quality: 0.95,
        result: 'tmpfile',
        ...captureSizeForPixels(exportDims),
      });
    } catch (err) {
      console.warn('share snapshot failed', err);
      return null;
    }
  }, [exportDims]);

  const flashToast = useCallback((text: string) => {
    setToast(text);
    setTimeout(() => setToast(null), 1800);
  }, []);

  const handleSave = useCallback(async () => {
    hapticsBridge.success();
    const ok = await ensureMediaPerm();
    if (!ok) {
      flashToast(t('pilgrimage.share.toast.mediaDenied'));
      return;
    }
    const saved = await saveShareImage({
      captureImage: captureCard,
      saveImage: MediaLibrary.saveToLibraryAsync,
    });
    if (saved.status === 'capture-failed') {
      flashToast(t('pilgrimage.share.toast.captureFailed'));
      return;
    }
    if (saved.status === 'save-failed') {
      flashToast(t('pilgrimage.share.toast.saveFailed'));
      return;
    }
    flashToast(t('pilgrimage.share.toast.saved'));
  }, [ensureMediaPerm, captureCard, flashToast]);

  const performShare = useCallback(
    async (platform: SharePlatform) => {
      hapticsBridge.tap();
      const ok = await ensureMediaPerm();
      if (!ok) {
        flashToast(t('pilgrimage.share.toast.mediaDenied'));
        return;
      }
      const caption = buildShareCaption({
        sceneName,
        animeTitle,
        episode: ep,
        matchScore,
        locationText,
      });
      const savedShare = await shareSavedImage({
        captureImage: captureCard,
        saveImage: MediaLibrary.saveToLibraryAsync,
        shareImage: async (uri) => {
          if (platform === 'instagram') {
            return shareToInstagram({ imageUri: uri, caption });
          }
          if (platform === 'twitter') {
            return shareToTwitter({ imageUri: uri, caption });
          }
          if (platform === 'line') {
            return shareToLine({ imageUri: uri, caption });
          }
          return shareToSystem({ imageUri: uri, caption });
        },
      });
      if (savedShare.status !== 'shared') {
        flashToast(
          savedShare.status === 'capture-failed'
            ? t('pilgrimage.share.toast.captureFailed')
            : t('pilgrimage.share.toast.saveFailed')
        );
        return;
      }
      const result = savedShare.result;
      // Targeted app isn't installed — don't silently bounce to a generic
      // sheet. Tell the user (photo is already saved + caption copied) and
      // offer an explicit "share another way" path.
      if (result.delivered === 'app-missing') {
        const appName = result.platform === 'line' ? 'LINE' : 'Instagram';
        Alert.alert(
          t('pilgrimage.share.appMissingTitle', { app: appName }),
          t('pilgrimage.share.appMissingBody', { app: appName }),
          [
            {
              text: t('pilgrimage.share.shareAnotherWay'),
              onPress: () => {
                shareToSystem({ imageUri: savedShare.uri, caption })
                  .then((r) => {
                    const txt = describeShareResult(r, t);
                    if (txt) flashToast(txt);
                  })
                  .catch(() => undefined);
              },
            },
            { text: t('common.ok'), style: 'cancel' },
          ]
        );
        return;
      }
      const toastText = describeShareResult(result, t);
      if (toastText) flashToast(toastText);
    },
    [
      ensureMediaPerm,
      captureCard,
      sceneName,
      animeTitle,
      ep,
      matchScore,
      locationText,
      flashToast,
      t,
    ]
  );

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
              {t('pilgrimageUi.shareYourPilgrimage')}
            </ThemedText>
            <ThemedText variant="captionSmall" tone="secondary">
              {t('pilgrimageUi.shareToSocial')}
            </ThemedText>
          </View>
          <Pressable
            onPress={handleSave}
            hitSlop={14}
            accessibilityRole="button"
            accessibilityLabel={t('common.save')}
            style={({ pressed }) => [styles.headerBtn, pressed && { opacity: 0.6 }]}>
            <Pictogram name="download" size={22} ink={theme.text.primary} accent={accent} />
          </Pressable>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 140 }]}
          showsVerticalScrollIndicator={false}>
          <View style={styles.cardWrap}>
            <View style={[styles.cardShadow, { width: cardWidth, height: cardHeight }]}>
              <ShareCard
                ref={cardRef}
                template={template}
                ratio={ratio}
                width={cardWidth}
                imageUrl={imageUrl}
                shotUri={effectiveShotUri}
                shotWidth={shotWidth}
                shotHeight={shotHeight}
                sceneName={sceneName}
                animeTitle={animeTitle}
                episode={ep}
                matchScore={showScore ? matchScore : null}
                frameValid={frameValid}
                locationText={showLocation ? locationText : null}
                date={today}
                accent={accent}
                theme={theme}
                showScore={showScore}
                showLocation={showLocation}
                showDate={showDate}
                swapOrder={swapOrder}
                customBg={customBg}
                watermarkText={watermarkText}
                watermarkPosition={watermarkPosition}
                watermarkOpacity={watermarkOpacity}
                watermarkColor={watermarkColor}
                watermarkFont={watermarkFont}
                shotFilterMatrix={filterMatrix}
                shotPerspectiveTransform={perspectiveTransform}
                shotManualWarpCorners={manualWarpCorners}
                brandMark={brandMark}
                fullResolution={resolution === '4k' || resolution === 'full'}
              />
            </View>
          </View>

          <Animated.View entering={listItemEnterDown(0)} style={styles.ratioRow}>
            {SHARE_RATIOS.map((r) => {
              const active = r.id === ratio;
              return (
                <Pressable
                  key={r.id}
                  onPress={() => {
                    hapticsBridge.selection();
                    setRatio(r.id);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('pilgrimage.share.a11y.ratio', {
                    ratio: r.label,
                    hint: t(r.hintKey),
                  })}
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [
                    styles.ratioChip,
                    {
                      backgroundColor: active ? accent : theme.background.secondary,
                      borderColor: active ? accent : theme.glassBorder,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  <ThemedText
                    variant="bodySmall"
                    weight="700"
                    style={{ color: active ? accentFg : theme.text.primary }}>
                    {r.label}
                  </ThemedText>
                  <ThemedText
                    variant="captionSmall"
                    weight="600"
                    style={{
                      color: active ? accentFg : theme.text.secondary,
                      opacity: 0.85,
                    }}>
                    {t(r.hintKey)}
                  </ThemedText>
                </Pressable>
              );
            })}
          </Animated.View>

          <Animated.View entering={listItemEnterDown(1)}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.templateRow}>
              {SHARE_TEMPLATES.map((tpl) => {
                const active = tpl.id === template;
                const tplLabel = t(tpl.label);
                return (
                  <Pressable
                    key={tpl.id}
                    onPress={() => {
                      hapticsBridge.selection();
                      setTemplate(tpl.id);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('pilgrimage.share.a11y.template', { label: tplLabel })}
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.templateChip,
                      {
                        backgroundColor: active ? accent : theme.background.secondary,
                        borderColor: active ? accent : theme.glassBorder,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}>
                    <ThemedText
                      variant="bodySmall"
                      weight="700"
                      style={{ color: active ? accentFg : theme.text.primary }}>
                      {tplLabel}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </ScrollView>
          </Animated.View>

          <Animated.View entering={listItemEnterDown(2)}>
            <ShareComposerControls
              theme={theme}
              accent={accent}
              swapOrder={swapOrder}
              onSwapOrderChange={setSwapOrder}
              customBg={customBg}
              onCustomBgChange={setCustomBg}
              watermarkInput={watermarkInput}
              onWatermarkInputChange={setWatermarkInput}
              watermarkPosition={watermarkPosition}
              onWatermarkPositionChange={setWatermarkPosition}
              watermarkOpacity={watermarkOpacity}
              onWatermarkOpacityChange={setWatermarkOpacity}
              watermarkColor={watermarkColor}
              onWatermarkColorChange={setWatermarkColor}
              watermarkFont={watermarkFont}
              onWatermarkFontChange={setWatermarkFont}
              exportResolution={resolution}
              onExportResolutionChange={setExportResolution}
              isPro={isPro}
              onProLocked={() => setPaywallVisible(true)}
              filterPreset={filterPreset}
              onFilterPresetChange={setFilterPreset}
              filterIntensity={filterIntensity}
              onFilterIntensityChange={setFilterIntensity}
              onOpenCrop={() => setCropOpen(true)}
              cropApplied={!!croppedShotUri}
              autoMatchEnabled={autoMatchEnabled}
              autoMatchLoading={autoMatchLoading}
              autoMatchAvailable={!!(imageUrl && effectiveShotUri)}
              onAutoMatchChange={setAutoMatchEnabled}
              autoWarpEnabled={autoWarpEnabled}
              autoWarpAvailable={autoWarpAvailable}
              onAutoWarpChange={setAutoWarpEnabled}
              manualWarpApplied={!!manualWarpCorners}
              onOpenManualWarp={() => setWarpOpen(true)}
              onResetManualWarp={() => setManualWarpCorners(null)}
            />

            <View style={styles.markSection}>
              <ThemedText variant="captionSmall" tone="secondary" weight="600">
                {t('pilgrimage.brandMark.title')}
              </ThemedText>
              <ProOptionChips
                options={brandMarkOptions}
                value={brandMarkStyle}
                isPro={isPro}
                accent={accent}
                onChange={setBrandMarkChoice}
                onLocked={() => setPaywallVisible(true)}
                accessibilityLabel={(o) => t('pilgrimage.brandMark.a11y', { label: o.label })}
              />
            </View>

            <View style={styles.toggleGroup}>
              <ToggleRow
                icon="frame"
                tone={theme.status.success}
                label={t('pilgrimageUi.showMatchScore')}
                subtitle={t('pilgrimageUi.includeComparisonScore')}
                value={showScore}
                onChange={setShowScore}
                theme={theme}
              />
              <ToggleRow
                icon="location"
                tone={theme.accent}
                label={t('pilgrimageUi.showLocation')}
                subtitle={t('pilgrimageUi.includeCaptureCoordinates')}
                value={showLocation}
                onChange={setShowLocation}
                theme={theme}
              />
              <ToggleRow
                icon="calendar"
                tone={theme.secondary}
                label={t('pilgrimageUi.showDate')}
                subtitle={t('pilgrimageUi.includeDate')}
                value={showDate}
                onChange={setShowDate}
                theme={theme}
              />
            </View>
          </Animated.View>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: bottomPad(insets) }]}>
          <View style={styles.socialRow}>
            <SocialBtn
              icon="logo-instagram"
              label="IG"
              gradient={['rgb(255,184,106)', 'rgb(255,79,143)', 'rgb(155,59,255)']}
              onPress={() => performShare('instagram')}
              accessibilityLabel={t('pilgrimageUi.shareToInstagram')}
            />
            <SocialBtn
              icon="logo-twitter"
              label="X"
              gradient={['rgb(29,161,242)', 'rgb(14,114,181)']}
              onPress={() => performShare('twitter')}
              accessibilityLabel={t('pilgrimageUi.shareToXTwitter')}
            />
            <SocialBtn
              icon="chatbubble-ellipses"
              label="LINE"
              gradient={['rgb(16,217,102)', 'rgb(11,188,85)']}
              onPress={() => performShare('line')}
              accessibilityLabel={t('pilgrimageUi.shareViaLine')}
            />
            <SocialBtn
              icon="ellipsis-horizontal"
              label={t('pilgrimageUi.more')}
              gradient={[theme.background.tertiary, theme.background.tertiary]}
              onPress={() => performShare('system')}
              accessibilityLabel={t('pilgrimageUi.moreShareOptions')}
            />
          </View>
          <Pressable
            onPress={handleSave}
            accessibilityRole="button"
            accessibilityLabel={t('pilgrimageUi.saveImage')}
            style={({ pressed }) => [
              styles.saveBtn,
              { backgroundColor: accent, opacity: pressed ? 0.85 : 1 },
            ]}>
            <Pictogram name="download" size={20} ink={accentFg} accent={accent} plain />
            <ThemedText variant="titleSmall" weight="700" style={{ color: accentFg }}>
              {t('pilgrimageUi.saveToCameraRoll')}
            </ThemedText>
          </Pressable>
        </View>

        {toast ? (
          <Animated.View
            entering={toastEnter()}
            exiting={toastExit()}
            pointerEvents="none"
            style={[styles.toastWrap, { bottom: insets.bottom + 168 }]}>
            <View
              style={[
                styles.toast,
                { backgroundColor: theme.background.tertiary, borderColor: theme.glassBorder },
              ]}>
              <ThemedText variant="bodySmall" weight="700">
                {toast}
              </ThemedText>
            </View>
          </Animated.View>
        ) : null}
      </SafeAreaView>

      <CropSheet
        visible={cropOpen}
        sourceUri={shotUri}
        referenceUri={imageUrl}
        onCancel={() => setCropOpen(false)}
        onApply={(uri) => {
          setCroppedShotUri(uri === shotUri ? null : uri);
          setCropOpen(false);
          flashToast(
            uri === shotUri
              ? t('pilgrimage.share.toast.cropReset')
              : t('pilgrimage.share.toast.cropped')
          );
        }}
      />

      <PaywallSheet visible={paywallVisible} onClose={() => setPaywallVisible(false)} />

      <CornerPinSheet
        visible={warpOpen}
        sourceUri={effectiveShotUri}
        onCancel={() => setWarpOpen(false)}
        onApply={(corners) => {
          setManualWarpCorners(corners);
          setWarpOpen(false);
          flashToast(
            corners
              ? t('pilgrimage.share.toast.warpApplied')
              : t('pilgrimage.share.toast.warpReset')
          );
        }}
      />
    </View>
  );
}

function describeShareResult(result: ShareIntentResult, t: ReturnType<typeof useT>): string | null {
  if (result.delivered === 'failed') return t('pilgrimage.share.toast.cancelledSaved');
  const app =
    result.platform === 'instagram'
      ? 'Instagram'
      : result.platform === 'twitter'
        ? 'X'
        : result.platform === 'line'
          ? 'LINE'
          : null;
  if (!app) return null;
  const opened = t('pilgrimage.share.toast.savedOpened', { app });
  return result.captionCopied ? `${opened} · ${t('pilgrimage.share.toast.captionCopied')}` : opened;
}

function ToggleRow({
  icon,
  tone,
  label,
  subtitle,
  value,
  onChange,
  theme,
}: {
  icon: PictogramName;
  tone: string;
  label: string;
  subtitle: string;
  value: boolean;
  onChange: (v: boolean) => void;
  theme: ThemePalette;
}) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.toggleRow}>
      <View style={[styles.toggleIcon, { backgroundColor: `${tone}26`, borderColor: `${tone}55` }]}>
        <Pictogram name={icon} size={18} ink={tone} accent={tone} plain />
      </View>
      <View style={{ flex: 1 }}>
        <ThemedText variant="bodyMedium" weight="600">
          {label}
        </ThemedText>
        <ThemedText variant="captionSmall" tone="secondary">
          {subtitle}
        </ThemedText>
      </View>
      <ThemedSwitch value={value} onValueChange={onChange} />
    </View>
  );
}

function SocialBtn({
  icon,
  label,
  gradient,
  onPress,
  accessibilityLabel,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  gradient: [string, string, ...string[]];
  onPress: () => void;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [shareBtnStyles.btn, pressed && { opacity: 0.85 }]}>
      <LinearGradient
        colors={gradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Ionicons name={icon} size={20} color={ON_DARK} />
      <ThemedText
        variant="captionSmall"
        weight="700"
        style={{ color: ON_DARK, marginTop: 2, letterSpacing: 0.5 }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const shareBtnStyles = StyleSheet.create({
  btn: {
    flex: 1,
    height: 56,
    borderRadius: Radius.card,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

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
      paddingHorizontal: 16,
      gap: 18,
    },
    cardWrap: {
      alignItems: 'center',
    },
    cardShadow: {
      borderRadius: Radius.sm,
      shadowColor: 'rgb(0,0,0)',
      shadowOpacity: 0.3,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
      elevation: 8,
    },
    ratioRow: {
      flexDirection: 'row',
      gap: 8,
      justifyContent: 'center',
    },
    ratioChip: {
      flex: 1,
      maxWidth: 110,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: Radius.card,
      borderWidth: 1,
      alignItems: 'center',
      gap: 1,
    },
    templateRow: {
      gap: 8,
      paddingRight: 4,
    },
    templateChip: {
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: Radius.sm,
      borderWidth: 1,
    },
    markSection: {
      gap: 8,
      marginTop: 18,
      marginBottom: 18,
    },
    toggleGroup: {
      borderRadius: Radius.card,
      borderWidth: 1,
      borderColor: theme.glassBorder,
      backgroundColor: theme.background.secondary,
      overflow: 'hidden',
    },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 14,
      borderBottomWidth: 1,
      borderBottomColor: theme.glassBorder,
    },
    toggleIcon: {
      width: 34,
      height: 34,
      borderRadius: Radius.card,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
    },
    footer: {
      paddingHorizontal: 16,
      paddingTop: 12,
      gap: 12,
      backgroundColor: theme.background.primary,
    },
    socialRow: {
      flexDirection: 'row',
      gap: 8,
    },
    saveBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 14,
      borderRadius: Radius.sm,
    },
    toastWrap: {
      position: 'absolute',
      left: 0,
      right: 0,
      alignItems: 'center',
    },
    toast: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: Radius.sm,
      borderWidth: 1,
    },
  });
}
