// In-app viewer for an official pilgrimage map PDF: pinch to zoom, saved on
// the phone after the first open, with a fixed bar that lists the work's spots
// by town and goes back to the work's map. A work with several PDFs gets one
// tab per map under the header. Maps with reviewed pin anchors show as page
// images with our spots ringed on the printed pins; the rest use the plain PDF
// view. The PDF stays the publisher's — the header always links to the original.
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import Pdf from 'react-native-pdf';

import {
  ScreenHeader,
  ThemedButton,
  ThemedIconButton,
  ThemedText,
} from '../../../components/themed';
import {
  OfficialMapCanvas,
  type CanvasSpot,
} from '../../../components/pilgrimage/OfficialMapCanvas';
import {
  OfficialMapSpotsSheet,
  describeSpot,
  type SpotsState,
} from '../../../components/pilgrimage/OfficialMapSpotsSheet';
import { Radius, Spacing } from '../../../constants/DesignSystem';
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
  useOfficialMapSaved,
  type OfficialMapMeta,
} from '../../../libs/services/pilgrimage/official-map-files';
import { officialMapLayout } from '../../../libs/services/pilgrimage/official-map-anchors';
import {
  canRenderOfficialMapPages,
  useOfficialMapPages,
} from '../../../libs/services/pilgrimage/official-map-pages';

type FileState = { kind: 'ready'; uri: string } | { kind: 'loading' } | { kind: 'error' };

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
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const t = useT();
  const language = useUiLanguage();
  const saved = useOfficialMapSaved(url);

  const [spots, setSpots] = useState<SpotsState>({ kind: 'loading' });
  const [workPdfs, setWorkPdfs] = useState<AtlasOfficialMap[]>([]);
  const [spotsOpen, setSpotsOpen] = useState(false);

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

  // Back to this work's map (already under us when opened from it), focused on
  // a spot when one was picked from the list.
  const showMap = (focusSpotId?: string) => {
    setSpotsOpen(false);
    router.dismissTo(
      buildPilgrimageDetailRoute(workKey, { title: workTitle || undefined, focusSpotId })
    );
  };
  const switchTo = (map: AtlasOfficialMap) => {
    if (map.url === url) return;
    router.setParams({ url: map.url, publisher: map.publisher, mapTitle: map.title ?? '' });
  };
  const spotCount = spots.kind === 'ready' ? spots.spots.length : null;

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.root, { backgroundColor: theme.background.primary }]}>
      <ScreenHeader
        title={labels.get(url) ?? (mapTitle || publisher || t('pilgrimage.officialMaps'))}
        right={
          <ThemedIconButton
            variant="ghost"
            accessibilityLabel={t('pilgrimage.mapPdf.openOriginal')}
            icon={(color) => <Ionicons name="open-outline" size={20} color={color} />}
            onPress={() => void Linking.openURL(url).catch(() => undefined)}
          />
        }
      />

      {pdfs.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tabsScroll}
          contentContainerStyle={styles.tabs}>
          {pdfs.map((map) => (
            <ThemedButton
              key={map.url}
              size="sm"
              variant={map.url === url ? 'primary' : 'secondary'}
              haptic="selection"
              label={labels.get(map.url) ?? map.publisher}
              onPress={() => switchTo(map)}
            />
          ))}
        </ScrollView>
      ) : null}

      <OfficialMapView
        key={url}
        url={url}
        meta={{ publisher, workKey, title: workTitle, mapTitle: mapTitle || undefined }}
        spots={spots}
        canvasSpots={canvasSpots}
        spotsOpen={spotsOpen}
        onCloseSpots={() => setSpotsOpen(false)}
        onShowMap={showMap}
      />

      <View
        style={[
          styles.bar,
          {
            paddingBottom: Math.max(insets.bottom, Spacing.sm),
            borderTopColor: theme.glassBorder,
            backgroundColor: theme.background.primary,
          },
        ]}>
        <View style={styles.barText}>
          <ThemedText variant="bodySmall" weight="700" numberOfLines={1} style={styles.barTitle}>
            {workTitle}
          </ThemedText>
          {saved ? (
            <Ionicons
              name="checkmark-circle"
              size={16}
              color={theme.accent}
              accessibilityLabel={t('pilgrimage.mapPdf.saved')}
            />
          ) : null}
        </View>
        {spots.kind === 'error' ? null : (
          <ThemedButton
            variant="secondary"
            label={spotCount === null ? '…' : String(spotCount)}
            accessibilityLabel={t('pilgrimage.mapPdf.spots')}
            icon={<Ionicons name="list" size={18} color={theme.text.primary} />}
            onPress={() => setSpotsOpen(true)}
          />
        )}
        <ThemedIconButton
          accessibilityLabel={t('pilgrimage.mapPdf.backToMap')}
          icon={(color) => <Ionicons name="map-outline" size={20} color={color} />}
          onPress={() => showMap()}
        />
      </View>
    </SafeAreaView>
  );
}

/** One map: its file, page images, rings and the spot list. Remounts per URL. */
function OfficialMapView({
  url,
  meta,
  spots,
  canvasSpots,
  spotsOpen,
  onCloseSpots,
  onShowMap,
}: {
  url: string;
  meta: OfficialMapMeta;
  spots: SpotsState;
  canvasSpots: Map<string, CanvasSpot>;
  spotsOpen: boolean;
  onCloseSpots: () => void;
  onShowMap: (spotId?: string) => void;
}) {
  const { theme } = useTheme();
  const t = useT();

  // Saved copy → frame 1 renders the PDF with no await.
  const [file, setFile] = useState<FileState>(() => {
    const copy = url ? savedOfficialMap(url) : null;
    return copy ? { kind: 'ready', uri: copy.uri } : { kind: 'loading' };
  });
  const [page, setPage] = useState<{ current: number; total: number } | null>(null);
  const [focus, setFocus] = useState<{ spotId: string; nonce: number } | null>(null);

  const layout = useMemo(
    () => (canRenderOfficialMapPages() ? officialMapLayout(url) : null),
    [url]
  );
  const pages = useOfficialMapPages(
    layout && file.kind === 'ready' ? file.uri : null,
    layout?.pages.length ?? 0
  );
  // Rendering failed → the plain PDF view, without rings.
  const canvas = layout && pages.kind !== 'error' ? layout : null;
  const pins = useMemo(() => {
    if (!canvas) return undefined;
    return new Map(
      canvas.anchors.filter((a) => canvasSpots.has(a.spotId)).map((a) => [a.spotId, a.label])
    );
  }, [canvas, canvasSpots]);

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

  const openOriginal = () => void Linking.openURL(url).catch(() => undefined);

  return (
    <View style={[styles.body, { backgroundColor: theme.background.secondary }]}>
      {file.kind === 'ready' && canvas ? (
        pages.kind === 'ready' ? (
          <OfficialMapCanvas
            layout={canvas}
            uris={pages.uris}
            spots={canvasSpots}
            focus={focus}
            onOpenSpot={(spotId) => onShowMap(spotId)}
          />
        ) : (
          <View style={styles.center}>
            <ActivityIndicator color={theme.text.secondary} />
          </View>
        )
      ) : file.kind === 'ready' ? (
        <>
          <Pdf
            source={{ uri: file.uri }}
            style={styles.pdf}
            minScale={1}
            maxScale={8}
            spacing={Spacing.sm}
            enableDoubleTapZoom
            fitPolicy={0}
            onLoadComplete={(total) => setPage({ current: 1, total })}
            onPageChanged={(current, total) => setPage({ current, total })}
            onError={() => setFile({ kind: 'error' })}
            renderActivityIndicator={() => <ActivityIndicator color={theme.text.secondary} />}
          />
          {page && page.total > 1 ? (
            <View
              pointerEvents="none"
              style={[
                styles.pageBadge,
                { backgroundColor: theme.background.primary, borderColor: theme.glassBorder },
              ]}>
              <ThemedText variant="captionSmall" weight="700" tone="secondary">
                {`${page.current} / ${page.total}`}
              </ThemedText>
            </View>
          ) : null}
        </>
      ) : file.kind === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.text.secondary} />
          <ThemedText variant="bodySmall" tone="secondary">
            {t('pilgrimage.mapPdf.downloading')}
          </ThemedText>
        </View>
      ) : (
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
      )}
      <OfficialMapSpotsSheet
        visible={spotsOpen}
        state={spots}
        onClose={onCloseSpots}
        pins={pins}
        onPick={(spot) => {
          if (pins?.has(spot.id)) {
            onCloseSpots();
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
  pdf: { flex: 1, backgroundColor: 'transparent' },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    padding: Spacing.xl,
  },
  errorActions: { flexDirection: 'row', gap: Spacing.xs },
  pageBadge: {
    position: 'absolute',
    top: Spacing.sm,
    right: Spacing.sm,
    paddingHorizontal: Spacing.xs,
    paddingVertical: 2,
    borderRadius: Radius.chip,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabsScroll: { flexGrow: 0 },
  tabs: {
    gap: Spacing.xs,
    paddingHorizontal: Spacing.screenPadding,
    paddingBottom: Spacing.sm,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingTop: Spacing.sm,
    paddingHorizontal: Spacing.screenPadding,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  barText: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  barTitle: { flexShrink: 1 },
});
