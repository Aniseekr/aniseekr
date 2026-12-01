// In-app viewer for an official pilgrimage map PDF: pinch to zoom, saved on
// the phone after the first open, with a fixed bar that lists the work's spots
// by town and goes back to the work's map. The PDF stays the publisher's — the
// header always links to the original.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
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
  OfficialMapSpotsSheet,
  type SpotsState,
} from '../../../components/pilgrimage/OfficialMapSpotsSheet';
import { Radius, Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import { buildPilgrimageDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
import { pilgrimageRepository } from '../../../libs/services/pilgrimage/pilgrimage-repository';
import {
  saveOfficialMap,
  savedOfficialMap,
} from '../../../libs/services/pilgrimage/official-map-files';

type FileState =
  | { kind: 'ready'; uri: string }
  | { kind: 'loading' }
  | { kind: 'error' };

function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default function OfficialMapPdfScreen() {
  const params = useLocalSearchParams();
  const url = param(params.url);
  const publisher = param(params.publisher);
  const workKey = param(params.workKey);
  const workTitle = param(params.title);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const t = useT();

  // Saved copy → frame 1 renders the PDF with no await.
  const [file, setFile] = useState<FileState>(() => {
    const saved = url ? savedOfficialMap(url) : null;
    return saved ? { kind: 'ready', uri: saved.uri } : { kind: 'loading' };
  });
  const [page, setPage] = useState<{ current: number; total: number } | null>(null);
  const [spots, setSpots] = useState<SpotsState>({ kind: 'loading' });
  const [spotsOpen, setSpotsOpen] = useState(false);

  useEffect(() => {
    if (!url) return;
    const meta = { publisher, workKey, title: workTitle };
    // Already on the phone: only make sure it is listed under saved maps.
    if (file.kind !== 'loading') {
      void saveOfficialMap(url, meta).catch(() => undefined);
      return;
    }
    let alive = true;
    saveOfficialMap(url, meta)
      .then((saved) => alive && setFile({ kind: 'ready', uri: saved.uri }))
      .catch(() => alive && setFile({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [file.kind, url, publisher, workKey, workTitle]);

  // Atlas is cached (or in the offline pack), so this resolves without signal.
  useEffect(() => {
    if (!workKey) return;
    let alive = true;
    pilgrimageRepository
      .getSpotsByKey(workKey)
      .then((work) => alive && setSpots(work ? { kind: 'ready', spots: work.spots } : { kind: 'error' }))
      .catch(() => alive && setSpots({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [workKey]);

  const openOriginal = () => void Linking.openURL(url).catch(() => undefined);
  // Back to this work's map (already under us when opened from it), focused on
  // a spot when one was picked from the list.
  const showMap = (focusSpotId?: string) => {
    setSpotsOpen(false);
    router.dismissTo(
      buildPilgrimageDetailRoute(workKey, { title: workTitle || undefined, focusSpotId })
    );
  };
  const spotCount = spots.kind === 'ready' ? spots.spots.length : null;

  return (
    <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: theme.background.primary }]}>
      <ScreenHeader
        title={publisher || t('pilgrimage.officialMaps')}
        right={
          <ThemedIconButton
            variant="ghost"
            accessibilityLabel={t('pilgrimage.mapPdf.openOriginal')}
            icon={(color) => <Ionicons name="open-outline" size={20} color={color} />}
            onPress={openOriginal}
          />
        }
      />

      <View style={[styles.body, { backgroundColor: theme.background.secondary }]}>
        {file.kind === 'ready' ? (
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
      </View>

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
          {file.kind === 'ready' ? (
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
      <OfficialMapSpotsSheet
        visible={spotsOpen}
        state={spots}
        onClose={() => setSpotsOpen(false)}
        onPick={(spot) => showMap(spot.id)}
      />
    </SafeAreaView>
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
