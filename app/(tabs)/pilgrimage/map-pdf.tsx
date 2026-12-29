// In-app viewer for an official pilgrimage map PDF: the map fills the screen,
// saved on the phone after the first open. Two floating bars sit over it and
// step aside while you pan or zoom (a tap brings them back): on top, back, the
// map's name — a menu of the work's other maps when it has several — and the
// publisher's original; below, paging, the work's spots by town and the way
// back to the work's map. Every map opens in the same canvas; maps with
// reviewed pin anchors also show our spots ringed on the printed pins.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useChanged } from '../../../libs/utils/use-changed';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewInstance,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Pdf from 'react-native-pdf';

import {
  ListRow,
  ThemedButton,
  ThemedIconButton,
  ThemedSurface,
  ThemedText,
} from '../../../components/themed';
import { ScreenBackButton } from '../../../components/themed/ScreenHeader';
import {
  OfficialMapCanvas,
  type CanvasSpot,
} from '../../../components/pilgrimage/OfficialMapCanvas';
import {
  OfficialMapSpotsSheet,
  describeSpot,
  type SpotsState,
} from '../../../components/pilgrimage/OfficialMapSpotsSheet';
import { Radius, Shadow, Size, Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT, useUiLanguage } from '../../../libs/i18n';
import type { AtlasOfficialMap } from '../../../libs/services/pilgrimage/atlas/types';
import { buildPilgrimageDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import { pilgrimageRepository } from '../../../libs/services/pilgrimage/pilgrimage-repository';
import {
  localizeOfficialMaps,
  officialMapLabels,
  saveOfficialMap,
  savedOfficialMap,
  type OfficialMapMeta,
} from '../../../libs/services/pilgrimage/official-map-files';
import {
  useOfficialMapLayout,
  useOfficialMapRegions,
} from '../../../libs/services/pilgrimage/official-map-pages';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';

type FileState = { kind: 'ready'; uri: string } | { kind: 'loading' } | { kind: 'error' };

const BAR = Size.minTouchTarget + Spacing.xs * 2;

function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default function OfficialMapPdfScreen() {
  const params = useLocalSearchParams();
  const url = param(params.url);
  const publisher = param(params.publisher);
  const mapTitle = param(params.mapTitle);
  const workKey = param(params.workKey);
  const workTitle = param(params.title);
  const fromWork = param(params.fromWork) === '1';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const t = useT();
  const language = useUiLanguage();

  const [spots, setSpots] = useState<SpotsState>({ kind: 'loading' });
  const [workPdfs, setWorkPdfs] = useState<AtlasOfficialMap[]>([]);
  const [spotsOpen, setSpotsOpen] = useState(false);
  const [chrome, setChrome] = useState(true);
  const chromeShown = useSharedValue(1);
  // Gesture callbacks can hold an older render's closure: update from the
  // latest state, never from a captured `chrome`.
  useEffect(() => {
    chromeShown.value = withTiming(chrome ? 1 : 0, { duration: 180 });
  }, [chrome, chromeShown]);
  const chromeStyle = useAnimatedStyle(() => ({ opacity: chromeShown.value }));

  // Atlas is cached (or in the offline pack), so this resolves without signal.
  useEffect(() => {
    if (!workKey) return;
    let alive = true;
    pilgrimageRepository
      .getSpotsByKey(workKey)
      .then((work) => {
        if (!alive) return;
        setSpots(work ? { kind: 'ready', spots: work.spots } : { kind: 'error' });
        setWorkPdfs((work?.officialMaps ?? []).filter((map) => map.kind === 'pdf'));
      })
      .catch(() => alive && setSpots({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [workKey]);

  const pdfs = useMemo(() => localizeOfficialMaps(workPdfs, language), [workPdfs, language]);
  const labels = useMemo(() => officialMapLabels(pdfs), [pdfs]);
  const canvasSpots = useMemo(() => {
    const byId = new Map<string, CanvasSpot>();
    if (spots.kind !== 'ready') return byId;
    for (const spot of spots.spots) byId.set(spot.id, { id: spot.id, ...describeSpot(spot) });
    return byId;
  }, [spots]);

  // This work's map, focused on a spot when one was picked from the list.
  // Opened from the work page it is right under us: go back to it. Opened from
  // saved maps it is not in the stack at all — push it, so ← returns here
  // (dismissTo would pop to saved maps instead).
  const showMap = (focusSpotId?: string) => {
    setSpotsOpen(false);
    const route = buildPilgrimageDetailRoute(workKey, {
      title: workTitle || undefined,
      focusSpotId,
    });
    if (fromWork) router.dismissTo(route);
    else router.push(route);
  };
  const switchTo = (map: AtlasOfficialMap) => {
    if (map.url === url) return;
    router.setParams({ url: map.url, publisher: map.publisher, mapTitle: map.title ?? '' });
  };
  const title = labels.get(url) ?? (mapTitle || publisher || t('pilgrimage.officialMaps'));
  const spotCount = spots.kind === 'ready' ? spots.spots.length : null;

  return (
    <View style={[styles.root, { backgroundColor: theme.background.primary }]}>
      <OfficialMapView
        key={url}
        url={url}
        meta={{ publisher, workKey, title: workTitle, mapTitle: mapTitle || undefined }}
        spots={spots}
        canvasSpots={canvasSpots}
        spotsOpen={spotsOpen}
        chrome={chrome}
        chromeStyle={chromeStyle}
        topInset={insets.top + BAR}
        bottomInset={insets.bottom + BAR}
        spotCount={spotCount}
        onOpenSpots={() => setSpotsOpen(true)}
        onCloseSpots={() => setSpotsOpen(false)}
        onShowMap={showMap}
        onToggleChrome={() => setChrome((shown) => !shown)}
        onHideChrome={() => setChrome(false)}
      />

      <Animated.View
        pointerEvents={chrome ? 'box-none' : 'none'}
        style={[styles.top, { top: insets.top + Spacing.xs }, chromeStyle]}>
        <ScreenBackButton />
        <MapPicker
          title={title}
          workTitle={workTitle}
          current={url}
          maps={pdfs}
          labels={labels}
          onPick={switchTo}
        />
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.mapPdf.openOriginal')}
          icon={(color) => <Ionicons name="open-outline" size={20} color={color} />}
          onPress={() => void Linking.openURL(url).catch(() => undefined)}
        />
      </Animated.View>
    </View>
  );
}

/**
 * The map's name; with several maps it opens a list right under itself, in
 * the same rows as the saved maps list.
 */
function MapPicker({
  title,
  workTitle,
  current,
  maps,
  labels,
  onPick,
}: {
  title: string;
  workTitle: string;
  current: string;
  maps: AtlasOfficialMap[];
  labels: Map<string, string>;
  onPick: (map: AtlasOfficialMap) => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const ref = useRef<ViewInstance>(null);
  const [top, setTop] = useState<number | null>(null);
  const many = maps.length > 1;

  const open = () => {
    hapticsBridge.selection();
    ref.current?.measureInWindow((_x, y, _w, h) => setTop(y + h + Spacing.xs));
  };
  const close = () => setTop(null);

  return (
    <>
      <Pressable
        ref={ref}
        disabled={!many}
        onPress={open}
        accessibilityRole={many ? 'button' : 'header'}
        accessibilityLabel={many ? `${t('pilgrimage.mapPdf.chooseMap')}: ${title}` : title}
        style={({ pressed }) => [
          styles.pill,
          Shadow.subtle,
          { backgroundColor: theme.background.secondary, borderColor: theme.glassBorder },
          pressed && styles.pressed,
        ]}>
        <ThemedText variant="bodySmall" weight="700" numberOfLines={1} style={styles.pillText}>
          {title}
        </ThemedText>
        {many ? <Ionicons name="chevron-down" size={16} color={theme.text.secondary} /> : null}
      </Pressable>
      <Modal visible={top !== null} transparent animationType="none" onRequestClose={close}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel={t('common.close')}>
          {top !== null ? (
            <Animated.View
              entering={FadeIn.duration(140)}
              exiting={FadeOut.duration(100)}
              onStartShouldSetResponder={() => true}
              style={[
                styles.menu,
                Shadow.medium,
                {
                  top,
                  maxHeight: Math.max(200, 520 - insets.top),
                  backgroundColor: theme.background.secondary,
                  borderColor: theme.glassBorder,
                },
              ]}>
              <ScrollView bounces={false}>
                {workTitle ? (
                  <ThemedText
                    variant="captionSmall"
                    tone="tertiary"
                    weight="700"
                    numberOfLines={1}
                    style={styles.menuHeader}>
                    {workTitle}
                  </ThemedText>
                ) : null}
                {maps.map((map, index) => {
                  const label = labels.get(map.url) ?? map.publisher;
                  const saved = savedOfficialMap(map.url) !== null;
                  return (
                    <ListRow
                      key={map.url}
                      divider={index > 0}
                      selected={map.url === current}
                      titleLines={2}
                      leading={
                        <Ionicons
                          name="document-text-outline"
                          size={22}
                          color={map.url === current ? theme.accent : theme.text.secondary}
                        />
                      }
                      title={label}
                      meta={
                        saved
                          ? `${map.publisher} · ${t('pilgrimage.mapPdf.savedShort')}`
                          : map.publisher
                      }
                      onPress={() => {
                        close();
                        onPick(map);
                      }}
                    />
                  );
                })}
              </ScrollView>
            </Animated.View>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}

/** One map: its file, the canvas, the bottom bar and the spot list. Remounts per URL. */
function OfficialMapView({
  url,
  meta,
  spots,
  canvasSpots,
  spotsOpen,
  chrome,
  chromeStyle,
  topInset,
  bottomInset,
  spotCount,
  onOpenSpots,
  onCloseSpots,
  onShowMap,
  onToggleChrome,
  onHideChrome,
}: {
  url: string;
  meta: OfficialMapMeta;
  spots: SpotsState;
  canvasSpots: Map<string, CanvasSpot>;
  spotsOpen: boolean;
  chrome: boolean;
  chromeStyle: ReturnType<typeof useAnimatedStyle>;
  topInset: number;
  bottomInset: number;
  spotCount: number | null;
  onOpenSpots: () => void;
  onCloseSpots: () => void;
  onShowMap: (spotId?: string) => void;
  onToggleChrome: () => void;
  onHideChrome: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();

  // Saved copy → frame 1 renders the map with no await.
  const [file, setFile] = useState<FileState>(() => {
    const copy = url ? savedOfficialMap(url) : null;
    return copy ? { kind: 'ready', uri: copy.uri } : { kind: 'loading' };
  });
  const [page, setPage] = useState(0);
  const [pdfPages, setPdfPages] = useState<{ current: number; total: number } | null>(null);
  const [focus, setFocus] = useState<{ spotId: string; nonce: number } | null>(null);
  // Which printed panel is framed (-1: the whole page).
  const [panel, setPanel] = useState(-1);
  const [jump, setJump] = useState<{ index: number; nonce: number } | null>(null);
  const goToPanel = (index: number) => {
    setPanel(index);
    setJump({ index, nonce: Date.now() });
  };

  const layoutState = useOfficialMapLayout(url, file.kind === 'ready' ? file.uri : null);
  const layout = layoutState?.kind === 'ready' ? layoutState.layout : null;
  const pins = useMemo(() => {
    if (!layout) return undefined;
    const anchors = layout.anchors.filter((a) => canvasSpots.has(a.spotId));
    return anchors.length
      ? new Map(anchors.map((a) => [a.spotId, a.label] as [string, string]))
      : undefined;
  }, [layout, canvasSpots]);

  const { publisher, workKey, title, mapTitle } = meta;
  useEffect(() => {
    if (!url) return;
    const record = { publisher, workKey, title, mapTitle };
    // Already on the phone: only make sure it is listed under saved maps.
    if (file.kind !== 'loading') {
      void saveOfficialMap(url, record).catch(() => undefined);
      return;
    }
    let alive = true;
    saveOfficialMap(url, record)
      .then((copy) => alive && setFile({ kind: 'ready', uri: copy.uri }))
      .catch(() => alive && setFile({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [file.kind, url, publisher, workKey, title, mapTitle]);

  const panels = useOfficialMapRegions(file.kind === 'ready' ? file.uri : '', page);
  // A new page starts at its whole view.
  if (useChanged(page)) setPanel(-1);

  const openOriginal = () => void Linking.openURL(url).catch(() => undefined);
  const pageCount = layout ? layout.pages.length : (pdfPages?.total ?? 1);
  const currentPage = layout ? page : (pdfPages?.current ?? 1) - 1;

  let body: React.ReactNode;
  if (file.kind === 'loading') {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={theme.text.secondary} />
        <ThemedText variant="bodySmall" tone="secondary">
          {t('pilgrimage.mapPdf.downloading')}
        </ThemedText>
      </View>
    );
  } else if (file.kind === 'error' || layoutState?.kind === 'error') {
    body = (
      <View style={styles.center}>
        <Ionicons name="document-outline" size={32} color={theme.text.tertiary} />
        <ThemedText variant="bodyMedium" tone="secondary" align="center">
          {t('pilgrimage.mapPdf.failed')}
        </ThemedText>
        <View style={styles.errorActions}>
          <ThemedButton
            size="sm"
            variant="secondary"
            label={t('pilgrimage.mapPdf.retry')}
            onPress={() => setFile({ kind: 'loading' })}
          />
          <ThemedButton
            size="sm"
            variant="ghost"
            label={t('pilgrimage.mapPdf.openOriginal')}
            onPress={openOriginal}
          />
        </View>
      </View>
    );
  } else if (layout) {
    body = (
      <OfficialMapCanvas
        pdfUri={file.uri}
        layout={layout}
        page={page}
        spots={canvasSpots}
        focus={focus}
        panels={panels}
        activePanel={panel}
        jump={jump}
        topInset={topInset}
        bottomInset={bottomInset}
        onOpenSpot={(spotId) => onShowMap(spotId)}
        onTap={onToggleChrome}
        onGestureStart={onHideChrome}
        onRegionChange={setPanel}
      />
    );
  } else if (layoutState === null) {
    // A build without the page renderer: the plain PDF view.
    body = (
      <Pdf
        source={{ uri: file.uri }}
        style={[styles.pdf, { marginTop: topInset, marginBottom: bottomInset }]}
        minScale={1}
        maxScale={8}
        spacing={Spacing.sm}
        enableDoubleTapZoom
        fitPolicy={0}
        onLoadComplete={(total) => setPdfPages({ current: 1, total })}
        onPageChanged={(current, total) => setPdfPages({ current, total })}
        onError={() => setFile({ kind: 'error' })}
        renderActivityIndicator={() => <ActivityIndicator color={theme.text.secondary} />}
      />
    );
  } else {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={theme.text.secondary} />
      </View>
    );
  }

  return (
    <View style={styles.body}>
      {body}
      <Animated.View
        pointerEvents={chrome ? 'box-none' : 'none'}
        style={[styles.bottom, { bottom: Math.max(insets.bottom, Spacing.sm) }, chromeStyle]}>
        <ThemedSurface variant="elevated" style={[styles.bar, Shadow.subtle]}>
          {layout && pageCount > 1 ? (
            <View style={styles.pager}>
              <ThemedIconButton
                variant="ghost"
                disabled={currentPage === 0}
                accessibilityLabel={t('pilgrimage.mapPdf.prevPage')}
                icon={(color) => <Ionicons name="chevron-back" size={20} color={color} />}
                onPress={() => setPage((p) => Math.max(0, p - 1))}
              />
              <ThemedText
                variant="bodySmall"
                weight="700"
                tone="secondary"
                accessibilityLabel={t('pilgrimage.mapPdf.page', { n: currentPage + 1 })}>
                {`${currentPage + 1} / ${pageCount}`}
              </ThemedText>
              <ThemedIconButton
                variant="ghost"
                disabled={currentPage >= pageCount - 1}
                accessibilityLabel={t('pilgrimage.mapPdf.nextPage')}
                icon={(color) => <Ionicons name="chevron-forward" size={20} color={color} />}
                onPress={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
              />
            </View>
          ) : null}
          {layout && panels.length ? (
            <View style={styles.pager}>
              <ThemedIconButton
                variant="ghost"
                disabled={panel < 0}
                accessibilityLabel={t('pilgrimage.mapPdf.prevPanel')}
                icon={(color) => <Ionicons name="chevron-back" size={20} color={color} />}
                onPress={() => goToPanel(panel - 1)}
              />
              <ThemedText
                variant="bodySmall"
                weight="700"
                tone="secondary"
                style={styles.panelLabel}>
                {panel < 0 ? t('pilgrimage.mapPdf.wholePage') : `${panel + 1} / ${panels.length}`}
              </ThemedText>
              <ThemedIconButton
                variant="ghost"
                disabled={panel >= panels.length - 1}
                accessibilityLabel={t('pilgrimage.mapPdf.nextPanel')}
                icon={(color) => <Ionicons name="chevron-forward" size={20} color={color} />}
                onPress={() => goToPanel(panel + 1)}
              />
            </View>
          ) : !layout && pageCount > 1 ? (
            <ThemedText variant="bodySmall" weight="700" tone="secondary" style={styles.pageText}>
              {`${currentPage + 1} / ${pageCount}`}
            </ThemedText>
          ) : null}
          <View style={styles.flex} />
          {spots.kind === 'error' ? null : (
            <ThemedButton
              variant="ghost"
              label={spotCount === null ? '…' : String(spotCount)}
              accessibilityLabel={t('pilgrimage.mapPdf.spots')}
              icon={<Ionicons name="list" size={18} color={theme.text.primary} />}
              onPress={onOpenSpots}
            />
          )}
          <ThemedIconButton
            variant="ghost"
            accessibilityLabel={t('pilgrimage.mapPdf.backToMap')}
            icon={(color) => <Ionicons name="map-outline" size={20} color={color} />}
            onPress={() => onShowMap()}
          />
        </ThemedSurface>
      </Animated.View>
      <OfficialMapSpotsSheet
        visible={spotsOpen}
        state={spots}
        onClose={onCloseSpots}
        pins={pins}
        onPick={(spot) => {
          const anchor = layout?.anchors.find((a) => a.spotId === spot.id);
          if (anchor && pins?.has(spot.id)) {
            onCloseSpots();
            setPage(anchor.page - 1);
            setFocus({ spotId: spot.id, nonce: Date.now() });
          } else {
            onShowMap(spot.id);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { flex: 1 },
  flex: { flex: 1 },
  pdf: { flex: 1, backgroundColor: 'transparent' },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    padding: Spacing.xl,
  },
  errorActions: { flexDirection: 'row', gap: Spacing.xs },
  top: {
    position: 'absolute',
    left: Spacing.screenPadding,
    right: Spacing.screenPadding,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  pill: {
    flex: 1,
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xxs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pillText: { flexShrink: 1 },
  pressed: { opacity: 0.7 },
  backdrop: { flex: 1 },
  menu: {
    position: 'absolute',
    left: Spacing.screenPadding,
    right: Spacing.screenPadding,
    paddingHorizontal: Spacing.sm,
    paddingBottom: Spacing.xxs,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  menuHeader: { paddingTop: Spacing.sm, paddingBottom: Spacing.xxs },
  bottom: {
    position: 'absolute',
    left: Spacing.screenPadding,
    right: Spacing.screenPadding,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xxs,
    paddingHorizontal: Spacing.xxs,
    paddingVertical: Spacing.xxs,
    borderRadius: Radius.lg,
  },
  pager: { flexDirection: 'row', alignItems: 'center' },
  pageText: { paddingHorizontal: Spacing.sm },
  panelLabel: { minWidth: 48, textAlign: 'center' },
});
