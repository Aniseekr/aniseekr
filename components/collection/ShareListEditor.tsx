import { memo, useMemo, useState } from 'react';
import { useChanged } from '../../libs/utils/use-changed';
import { FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Spacing, Typography, Radius } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ThemedBottomSheet, ThemedButton, ThemedIconButton, ThemedText } from '../themed';
import type {
  ShareEntry,
  ShareSourceItem,
  ShareTemplateBuild,
} from '../../libs/services/collection/share-templates';

interface ShareListEditorProps {
  visible: boolean;
  build: ShareTemplateBuild | null;
  source: ShareSourceItem[];
  onClose: () => void;
  onSave: (entries: ShareEntry[]) => void;
}

function ShareListEditorComponent({
  visible,
  build,
  source,
  onClose,
  onSave,
}: ShareListEditorProps) {
  const { theme } = useTheme();
  const t = useT();
  const [entries, setEntries] = useState<ShareEntry[]>([]);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'list' | 'picker'>('list');

  const visibleChanged = useChanged(visible);
  const buildChanged = useChanged(build);
  if (visible && build && (visibleChanged || buildChanged)) {
    setEntries(build.entries);
    setQuery('');
    setMode('list');
  }

  const limit = useMemo(() => {
    if (!build) return 10;
    if (build.template.id === 'starter_pack') return 6;
    if (build.template.id === 'masterpiece') return 1;
    if (build.template.id === 'top10') return 10;
    return 12;
  }, [build]);

  const moveUp = (idx: number) => {
    if (idx <= 0) return;
    hapticsBridge.selection();
    setEntries((prev) => {
      const next = [...prev];
      const tmp = next[idx - 1];
      next[idx - 1] = next[idx];
      next[idx] = tmp;
      return next;
    });
  };

  const moveDown = (idx: number) => {
    setEntries((prev) => {
      if (idx >= prev.length - 1) return prev;
      hapticsBridge.selection();
      const next = [...prev];
      const tmp = next[idx + 1];
      next[idx + 1] = next[idx];
      next[idx] = tmp;
      return next;
    });
  };

  const remove = (idx: number) => {
    hapticsBridge.tap();
    setEntries((prev) => prev.filter((_, i) => i !== idx));
  };

  const addEntry = (item: ShareSourceItem) => {
    hapticsBridge.success();
    const tag = build?.entries.find((e) => e.animeId === item.id)?.tag;
    setEntries((prev) => {
      if (prev.find((e) => e.animeId === item.id)) return prev;
      const next = [
        ...prev,
        {
          animeId: item.id,
          title: item.title,
          coverUrl: item.coverUrl,
          score: item.score,
          year: item.year,
          synopsis: item.synopsis,
          tag,
        },
      ];
      return next.slice(0, limit);
    });
    setMode('list');
  };

  const filteredSource = useMemo(() => {
    const taken = new Set(entries.map((e) => e.animeId));
    const q = query.trim().toLowerCase();
    return source
      .filter((it) => !taken.has(it.id))
      .filter((it) => (q ? it.title.toLowerCase().includes(q) : true))
      .slice(0, 80);
  }, [entries, source, query]);

  const handleSave = () => {
    hapticsBridge.success();
    onSave(entries);
  };

  if (!build) return null;

  const isPicker = mode === 'picker';

  return (
    <ThemedBottomSheet visible={visible} onClose={isPicker ? () => setMode('list') : onClose}>
      <View style={styles.body}>
        <View style={styles.sheetHeader}>
          <ThemedText variant="titleLarge" weight="700" style={{ flex: 1 }}>
            {isPicker ? t('collectionUi.pickAnime') : t(build.template.titleKey)}
          </ThemedText>
          <ThemedIconButton
            size={34}
            accessibilityLabel={t('common.close')}
            icon={(c) => <MaterialIcons name="close" size={20} color={c} />}
            onPress={isPicker ? () => setMode('list') : onClose}
          />
        </View>
        {isPicker ? (
          <>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('collectionUi.searchYourCollection')}
              placeholderTextColor={theme.text.tertiary}
              style={[
                styles.search,
                {
                  backgroundColor: theme.background.tertiary,
                  borderColor: theme.glassBorder,
                  color: theme.text.primary,
                },
              ]}
            />
            <FlatList
              data={filteredSource}
              keyExtractor={(it) => it.id}
              keyboardShouldPersistTaps="handled"
              style={styles.list}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => addEntry(item)}
                  style={({ pressed }) => [
                    styles.row,
                    {
                      backgroundColor: theme.background.tertiary,
                      borderColor: theme.glassBorder,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  {item.coverUrl ? (
                    <Image
                      source={{ uri: item.coverUrl }}
                      style={[styles.cover, { backgroundColor: theme.background.secondary }]}
                      contentFit="cover"
                    />
                  ) : (
                    <View
                      style={[
                        styles.cover,
                        styles.coverFallback,
                        { backgroundColor: theme.background.secondary },
                      ]}>
                      <MaterialIcons name="image" size={20} color={theme.text.tertiary} />
                    </View>
                  )}
                  <View style={styles.meta}>
                    <ThemedText variant="titleSmall" weight="600" numberOfLines={2}>
                      {item.title}
                    </ThemedText>
                    <View style={styles.metaSubRow}>
                      {item.year ? (
                        <ThemedText variant="captionSmall" tone="secondary">
                          {item.year}
                        </ThemedText>
                      ) : null}
                      {typeof item.score === 'number' ? (
                        <ThemedText variant="captionSmall" tone="secondary">
                          ★ {(item.score / 10).toFixed(1)}
                        </ThemedText>
                      ) : null}
                    </View>
                  </View>
                  <MaterialIcons name="add-circle-outline" size={24} color={theme.accent} />
                </Pressable>
              )}
              ItemSeparatorComponent={() => <View style={{ height: Spacing.xs }} />}
              ListEmptyComponent={
                <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
                  {t('collectionUi.noMatchingAnimeInYour')}
                </ThemedText>
              }
              contentContainerStyle={{ paddingBottom: Spacing.sm }}
            />
            <ThemedButton
              variant="secondary"
              size="md"
              fullWidth
              label={t('common.back')}
              onPress={() => setMode('list')}
            />
          </>
        ) : (
          <>
            <ThemedText variant="caption" tone="secondary">
              {t('collectionUi.sharePicks', { count: entries.length, limit })}
            </ThemedText>
            <FlatList
              data={entries}
              keyExtractor={(e, i) => `${e.animeId}-${i}`}
              ItemSeparatorComponent={() => <View style={{ height: Spacing.xs }} />}
              renderItem={({ item, index }) => (
                <View
                  style={[
                    styles.row,
                    {
                      backgroundColor: theme.background.tertiary,
                      borderColor: theme.glassBorder,
                    },
                  ]}>
                  <ThemedText
                    variant="titleSmall"
                    weight="700"
                    tone="secondary"
                    style={styles.rowIndex}>
                    {index + 1}
                  </ThemedText>
                  {item.coverUrl ? (
                    <Image
                      source={{ uri: item.coverUrl }}
                      style={[styles.cover, { backgroundColor: theme.background.secondary }]}
                      contentFit="cover"
                    />
                  ) : (
                    <View
                      style={[
                        styles.cover,
                        styles.coverFallback,
                        { backgroundColor: theme.background.secondary },
                      ]}>
                      <MaterialIcons name="image" size={20} color={theme.text.tertiary} />
                    </View>
                  )}
                  <View style={styles.meta}>
                    <ThemedText variant="titleSmall" weight="600" numberOfLines={2}>
                      {item.title}
                    </ThemedText>
                    <View style={styles.metaSubRow}>
                      {item.year ? (
                        <ThemedText variant="captionSmall" tone="secondary">
                          {item.year}
                        </ThemedText>
                      ) : null}
                      {typeof item.score === 'number' ? (
                        <ThemedText variant="captionSmall" tone="secondary">
                          ★ {(item.score / 10).toFixed(1)}
                        </ThemedText>
                      ) : null}
                    </View>
                  </View>
                  <View style={styles.actions}>
                    <ThemedIconButton
                      size={32}
                      disabled={index === 0}
                      accessibilityLabel={t('collectionUi.moveEntryUp')}
                      icon={(c) => <MaterialIcons name="arrow-upward" size={18} color={c} />}
                      onPress={() => moveUp(index)}
                    />
                    <ThemedIconButton
                      size={32}
                      disabled={index === entries.length - 1}
                      accessibilityLabel={t('collectionUi.moveEntryDown')}
                      icon={(c) => <MaterialIcons name="arrow-downward" size={18} color={c} />}
                      onPress={() => moveDown(index)}
                    />
                    <ThemedIconButton
                      size={32}
                      accessibilityLabel={t('common.delete')}
                      icon={() => (
                        <MaterialIcons name="delete-outline" size={18} color={theme.status.error} />
                      )}
                      onPress={() => remove(index)}
                    />
                  </View>
                </View>
              )}
              ListEmptyComponent={
                <ThemedText variant="bodyMedium" tone="secondary" style={styles.empty}>
                  {t('collectionUi.noPicksYetTapAdd')}
                </ThemedText>
              }
              style={styles.list}
              contentContainerStyle={{ paddingBottom: Spacing.sm }}
            />

            <View style={styles.footer}>
              <View style={{ flex: 1 }}>
                <ThemedButton
                  variant="secondary"
                  size="md"
                  fullWidth
                  disabled={entries.length >= limit}
                  label={t('collectionUi.addAnime')}
                  icon={<MaterialIcons name="add" size={18} color={theme.text.primary} />}
                  onPress={() => setMode('picker')}
                />
              </View>
              <View style={{ flex: 1 }}>
                <ThemedButton
                  variant="primary"
                  size="md"
                  fullWidth
                  disabled={entries.length === 0}
                  label={t('common.save')}
                  onPress={handleSave}
                />
              </View>
            </View>
          </>
        )}
      </View>
    </ThemedBottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: Spacing.sm,
    maxHeight: 520,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  list: {
    flexGrow: 0,
    maxHeight: 340,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  rowIndex: {
    width: 22,
    textAlign: 'center',
  },
  cover: {
    width: 40,
    height: 56,
    borderRadius: Radius.sm,
  },
  coverFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: {
    flex: 1,
  },
  metaSubRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  actions: {
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
  },
  empty: {
    textAlign: 'center',
    paddingVertical: Spacing.lg,
  },
  footer: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  search: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radius.card,
    borderWidth: 1,
    ...Typography.bodyMedium,
  },
});

export const ShareListEditor = memo(ShareListEditorComponent);
