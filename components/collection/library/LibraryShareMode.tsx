import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { Pressable, Share, StyleSheet, View, type ViewInstance } from 'react-native';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import { captureRef } from 'react-native-view-shot';
import { useFocusEffect } from 'expo-router';
import { setFloatingTabBarHidden } from '../../../libs/navigation/floating-tab-bar-visibility';
import { ShareImageRenderer } from '../ShareImageRenderer';
import { ShareListEditor } from '../ShareListEditor';
import {
  ThemedBottomSheet,
  ThemedButton,
  ThemedIconButton,
  ThemedSurface,
  ThemedText,
  readableTextOn,
  withAlpha,
} from '../../themed';
import { useTheme } from '../../../context/ThemeContext';
import { Radius, Size, Spacing } from '../../../constants/DesignSystem';
import { LocalDB } from '../../../libs/db';
import { UserRepository } from '../../../libs/repositories/user-repository';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { useT } from '../../../libs/i18n';
import {
  SHARE_TEMPLATES,
  buildShareTemplate,
  type ShareSourceItem,
  type ShareTemplateBuild,
  type ShareTemplateId,
  type ShareEntry,
} from '../../../libs/services/collection/share-templates';

const TEMPLATE_LIMITS: Record<ShareTemplateId, number> = {
  top10: 10,
  yearly_best: 12,
  starter_pack: 6,
  masterpiece: 1,
};

async function readShareSource(): Promise<ShareSourceItem[]> {
  try {
    const [db, favorites] = await Promise.all([LocalDB.getDatabase(), LocalDB.getFavorites()]);
    const rows = await db.getAllAsync<{
      anime_id: string;
      title: string | null;
      image_url: string | null;
      score: number | null;
      started_at: number | null;
      completed_at: number | null;
      status: string | null;
    }>(
      'SELECT anime_id, title, image_url, score, started_at, completed_at, status FROM user_anime'
    );
    const seen = new Set<string>();
    const items: ShareSourceItem[] = [];
    for (const r of rows) {
      if (!r.title) continue;
      seen.add(r.anime_id);
      const ts = r.completed_at ?? r.started_at ?? null;
      items.push({
        id: r.anime_id,
        title: r.title,
        coverUrl: r.image_url || undefined,
        score: typeof r.score === 'number' ? r.score : undefined,
        year: ts ? new Date(ts).getFullYear() : undefined,
        status: r.status ?? undefined,
      });
    }
    // Include Swipe-liked favorites that may not have a user_anime row yet.
    for (const fav of favorites) {
      if (!fav.title || seen.has(fav.id)) continue;
      seen.add(fav.id);
      items.push({
        id: fav.id,
        title: fav.title,
        coverUrl: fav.image || undefined,
        year: fav.addedAt ? new Date(fav.addedAt).getFullYear() : undefined,
        status: 'completed',
      });
    }
    return items;
  } catch (error) {
    console.error('Failed to load share source:', error);
    return [];
  }
}

export function LibraryShareMode({ active, onClose }: { active: boolean; onClose: () => void }) {
  const { theme } = useTheme();
  const t = useT();
  const [shareSource, setShareSource] = useState<ShareSourceItem[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<ShareTemplateId>('top10');
  const [customEntriesByTemplate, setCustomEntriesByTemplate] = useState<
    Partial<Record<ShareTemplateId, ShareEntry[]>>
  >({});
  const [editorOpen, setEditorOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [username, setUsername] = useState<string | undefined>(undefined);
  const rendererRef = useRef<ViewInstance>(null);

  useEffect(() => {
    let cancelled = false;
    UserRepository.getProfile()
      .then((profile) => {
        if (!cancelled && profile?.username) {
          setUsername(profile.username);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    let live = true;
    void readShareSource().then((items) => {
      if (live) setShareSource(items);
    });
    return () => {
      live = false;
    };
  }, [active]);

  const shareBuild = useMemo<ShareTemplateBuild>(() => {
    const base = buildShareTemplate(selectedTemplateId, shareSource, { username });
    const custom = customEntriesByTemplate[selectedTemplateId];
    return custom ? { ...base, entries: custom } : base;
  }, [selectedTemplateId, shareSource, username, customEntriesByTemplate]);

  const handleSelectTemplate = useCallback((templateId: ShareTemplateId) => {
    hapticsBridge.selection();
    setSelectedTemplateId(templateId);
    setShareError(null);
  }, []);

  const handleSaveEntries = useCallback(
    (entries: ShareEntry[]) => {
      setCustomEntriesByTemplate((prev) => ({
        ...prev,
        [selectedTemplateId]: entries,
      }));
      setShareError(null);
      setEditorOpen(false);
    },
    [selectedTemplateId]
  );

  const handleCancelShare = useCallback(() => {
    setEditorOpen(false);
    setShareError(null);
    onClose();
  }, [onClose]);

  const handleConfirmShare = useCallback(async () => {
    if (shareBuild.entries.length === 0) {
      setShareError(t('tabs.collectionScreen.share.addAtLeastOne'));
      return;
    }
    if (!rendererRef.current) {
      setShareError(t('tabs.collectionScreen.share.rendererNotReady'));
      return;
    }
    setCapturing(true);
    setShareError(null);
    try {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      const uri = await captureRef(rendererRef, {
        format: 'png',
        quality: 0.95,
        result: 'tmpfile',
      });
      hapticsBridge.success();
      await Share.share(
        {
          url: uri,
          message: t('tabs.collectionScreen.share.myTemplateOnAniseekr', {
            template: t(shareBuild.template.titleKey),
          }),
          title: `Aniseekr · ${t(shareBuild.template.titleKey)}`,
        },
        {
          dialogTitle: t('tabs.collectionScreen.share.dialogTitle', {
            template: t(shareBuild.template.titleKey),
          }),
        }
      );
    } catch (error) {
      console.error('Share capture failed:', error);
      setShareError(t('tabs.collectionScreen.share.couldNotRender'));
    } finally {
      setCapturing(false);
    }
  }, [shareBuild, t]);

  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      setFloatingTabBarHidden('library-share-mode', true);
      return () => setFloatingTabBarHidden('library-share-mode', false);
    }, [active])
  );

  if (!active) return null;

  const limit = TEMPLATE_LIMITS[selectedTemplateId];
  const previewEntries = shareBuild.entries.slice(0, 5);

  return (
    <>
      <ThemedBottomSheet visible={active && !editorOpen} onClose={handleCancelShare}>
        <View style={styles.sheetBody}>
          <View style={styles.sheetHeader}>
            <ThemedText variant="titleLarge" weight="700" style={{ flex: 1 }}>
              {t('collectionUi.shareCollection')}
            </ThemedText>
            <ThemedIconButton
              size={34}
              accessibilityLabel={t('common.close')}
              icon={(c) => <Ionicons name="close" size={20} color={c} />}
              onPress={handleCancelShare}
            />
          </View>
          {/* 2x2 Template Grid — replaces the narrow horizontal swipe strip */}
          <View style={styles.templateGrid} accessibilityRole="radiogroup">
            {SHARE_TEMPLATES.map((template) => {
              const selected = template.id === selectedTemplateId;
              return (
                <Pressable
                  key={template.id}
                  onPress={() => handleSelectTemplate(template.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t(template.titleKey)}
                  style={({ pressed }) => [
                    styles.templateTile,
                    {
                      backgroundColor: selected
                        ? withAlpha(theme.accent, 0.12)
                        : theme.background.tertiary,
                      borderColor: selected ? theme.accent : theme.glassBorder,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  <View style={styles.templateTileHeader}>
                    <View
                      style={[
                        styles.templateIconBadge,
                        {
                          backgroundColor: selected
                            ? theme.accent
                            : withAlpha(theme.text.primary, 0.08),
                        },
                      ]}>
                      <Ionicons
                        name={template.icon}
                        size={16}
                        color={selected ? readableTextOn(theme.accent) : theme.text.secondary}
                      />
                    </View>
                    {selected ? (
                      <Ionicons name="checkmark-circle" size={18} color={theme.accent} />
                    ) : null}
                  </View>
                  <ThemedText
                    variant="titleSmall"
                    weight="700"
                    numberOfLines={1}
                    style={selected ? { color: theme.accent } : undefined}>
                    {t(template.titleKey)}
                  </ThemedText>
                  <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
                    {t(template.descriptionKey)}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>

          {/* Compact Live Preview Strip */}
          <ThemedSurface variant="card" padded style={styles.previewCard}>
            <View style={styles.previewHeader}>
              <ThemedText variant="titleSmall" weight="700" style={{ flex: 1 }} numberOfLines={1}>
                {t(shareBuild.template.titleKey)}
              </ThemedText>
              <ThemedText variant="caption" tone="secondary">
                {t('collectionUi.sharePicks', { count: shareBuild.entries.length, limit })}
              </ThemedText>
            </View>
            {previewEntries.length > 0 ? (
              <View style={styles.previewThumbsRow}>
                {previewEntries.map((entry, idx) => (
                  <View key={`${entry.animeId}-${idx}`} style={styles.previewThumbWrap}>
                    {entry.coverUrl ? (
                      <Image
                        source={{ uri: entry.coverUrl }}
                        style={styles.previewThumb}
                        contentFit="cover"
                      />
                    ) : (
                      <View
                        style={[
                          styles.previewThumb,
                          styles.previewThumbFallback,
                          { backgroundColor: theme.background.tertiary },
                        ]}>
                        <Ionicons name="film-outline" size={16} color={theme.text.tertiary} />
                      </View>
                    )}
                    <View
                      style={[
                        styles.previewRankBadge,
                        { backgroundColor: theme.background.primary },
                      ]}>
                      <ThemedText variant="captionSmall" weight="700">
                        {idx + 1}
                      </ThemedText>
                    </View>
                  </View>
                ))}
                {shareBuild.entries.length > previewEntries.length ? (
                  <View
                    style={[
                      styles.previewMoreBadge,
                      {
                        backgroundColor: theme.background.tertiary,
                        borderColor: theme.glassBorder,
                      },
                    ]}>
                    <ThemedText variant="caption" weight="700" tone="secondary">
                      +{shareBuild.entries.length - previewEntries.length}
                    </ThemedText>
                  </View>
                ) : null}
              </View>
            ) : (
              <ThemedText variant="bodySmall" tone="secondary">
                {t('collectionUi.noPicksYetTapAdd')}
              </ThemedText>
            )}
          </ThemedSurface>

          {shareError ? (
            <View
              style={[
                styles.errorBanner,
                { backgroundColor: withAlpha(theme.status.error, 0.14) },
              ]}>
              <ThemedText variant="bodySmall" weight="600" style={{ color: theme.status.error }}>
                {shareError}
              </ThemedText>
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            <View style={{ flex: 1 }}>
              <ThemedButton
                variant="secondary"
                size="md"
                fullWidth
                label={t('collectionUi.pickAnime')}
                icon={<Ionicons name="create-outline" size={18} color={theme.text.primary} />}
                onPress={() => setEditorOpen(true)}
              />
            </View>
            <View style={{ flex: 1 }}>
              <ThemedButton
                variant="primary"
                size="md"
                fullWidth
                label={t('common.share')}
                loading={capturing}
                disabled={shareBuild.entries.length === 0}
                onPress={() => void handleConfirmShare()}
              />
            </View>
          </View>
        </View>
      </ThemedBottomSheet>

      <ShareListEditor
        visible={editorOpen}
        build={shareBuild}
        source={shareSource}
        onClose={() => setEditorOpen(false)}
        onSave={handleSaveEntries}
      />

      <View pointerEvents="none" style={styles.offscreenRenderer}>
        <ShareImageRenderer ref={rendererRef} build={shareBuild} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  sheetBody: {
    gap: Spacing.md,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  templateGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  templateTile: {
    width: '48%',
    flexGrow: 1,
    minHeight: Size.minTouchTarget + 36,
    padding: Spacing.sm + 2,
    borderRadius: Radius.card,
    borderWidth: 1.5,
    gap: 4,
  },
  templateTileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  templateIconBadge: {
    width: 30,
    height: 30,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewCard: {
    gap: Spacing.sm,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  previewThumbsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  previewThumbWrap: {
    position: 'relative',
  },
  previewThumb: {
    width: 48,
    height: 68,
    borderRadius: Radius.sm,
  },
  previewThumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewRankBadge: {
    position: 'absolute',
    top: 3,
    left: 3,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  previewMoreBadge: {
    width: 40,
    height: 68,
    borderRadius: Radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs + 2,
    borderRadius: Radius.md,
    alignItems: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  offscreenRenderer: {
    position: 'absolute',
    left: -10000,
    top: -10000,
    width: 1080,
    height: 1920,
  },
});
