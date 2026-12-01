// In-app viewer for an official pilgrimage map PDF: pinch to zoom, saved on
// the phone after the first open, with a fixed bar back to the work's map.
// The PDF stays the publisher's — the header always links to the original.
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
import { Radius, Spacing } from '../../../constants/DesignSystem';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import { buildPilgrimageDetailRoute } from '../../../libs/services/pilgrimage/pilgrimage-navigation';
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

  useEffect(() => {
    if (file.kind !== 'loading' || !url) return;
    let alive = true;
    saveOfficialMap(url)
      .then((saved) => alive && setFile({ kind: 'ready', uri: saved.uri }))
      .catch(() => alive && setFile({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [file.kind, url]);

  const openOriginal = () => void Linking.openURL(url).catch(() => undefined);
  const backToMap = () => {
    if (router.canGoBack()) router.back();
    else router.replace(buildPilgrimageDetailRoute(workKey, { title: workTitle || undefined }));
  };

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
          <ThemedText variant="bodySmall" weight="700" numberOfLines={1}>
            {workTitle}
          </ThemedText>
          {file.kind === 'ready' ? (
            <View style={styles.saved}>
              <Ionicons name="checkmark-circle" size={14} color={theme.accent} />
              <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
                {t('pilgrimage.mapPdf.saved')}
              </ThemedText>
            </View>
          ) : null}
        </View>
        <ThemedButton
          label={t('pilgrimage.mapPdf.backToMap')}
          icon={<Ionicons name="map-outline" size={18} color={theme.text.primary} />}
          variant="secondary"
          onPress={backToMap}
        />
      </View>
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
  barText: { flex: 1, minWidth: 0, gap: 2 },
  saved: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
