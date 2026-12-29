import { memo, useEffect, useState } from 'react';
import { useChanged } from '../../libs/utils/use-changed';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { collectionService } from '../../libs/services/collection/collection-service';
import { CollectionFolder } from '../../types';
import { asIoniconsName } from '../../libs/utils/icon-types';
import { useT } from '../../libs/i18n';
import { ThemedBottomSheet, readableTextOn } from '../themed';
import { CapsText } from '../themed/CapsText';

const ICON_OPTIONS = [
  'folder',
  'star',
  'heart',
  'bookmark',
  'flame',
  'planet',
  'film',
  'tv',
  'game-controller',
  'sparkles',
] as const;

interface FolderPickerProps {
  visible: boolean;
  animeId: string;
  animeTitle: string;
  onClose: () => void;
  onAdded?: (folderId: string) => void;
}

function FolderPickerComponent({
  visible,
  animeId,
  animeTitle,
  onClose,
  onAdded,
}: FolderPickerProps) {
  const { theme } = useTheme();
  const t = useT();
  const activeFg = readableTextOn(theme.accent);
  const [folders, setFolders] = useState<CollectionFolder[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newIcon, setNewIcon] = useState<string>('folder');
  const [newR18, setNewR18] = useState(false);

  if (useChanged(visible) && visible) {
    setShowCreate(false);
    setNewName('');
    setNewIcon('folder');
    setNewR18(false);
  }

  // Reopened, the last list stays up while it is read again.
  useEffect(() => {
    if (!visible) return;
    let live = true;
    collectionService
      .getFolders()
      .then((list) => {
        if (live) setFolders(list);
      })
      .catch((e: unknown) => console.warn('[FolderPicker] failed to load folders:', e))
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [visible]);

  const handleAdd = async (folder: CollectionFolder) => {
    setAdding(folder.id);
    try {
      await collectionService.addToFolder(animeId, folder.id);
      hapticsBridge.success();
      onAdded?.(folder.id);
      onClose();
    } catch (e) {
      console.warn('[FolderPicker] failed to add:', e);
      hapticsBridge.error();
    } finally {
      setAdding(null);
    }
  };

  const handleCreateAndAdd = async () => {
    const name = newName.trim();
    if (!name) return;
    setAdding('__new');
    try {
      await collectionService.createCustomFolder(name, newIcon, false, newR18);
      const list = await collectionService.getFolders();
      const created = list.find((f) => f.name === name && f.icon === newIcon && !f.isSystemFolder);
      if (created) {
        await collectionService.addToFolder(animeId, created.id);
        onAdded?.(created.id);
      }
      hapticsBridge.success();
      onClose();
    } catch (e) {
      console.warn('[FolderPicker] failed to create+add:', e);
      hapticsBridge.error();
    } finally {
      setAdding(null);
    }
  };

  return (
    <ThemedBottomSheet visible={visible} onClose={onClose} maxHeightPct={0.9}>
      <KeyboardAvoidingView behavior="padding">
        <SafeAreaView edges={['bottom']}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                {t('rate.addToFolder')}
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]} numberOfLines={1}>
                {animeTitle}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={12}>
              <MaterialIcons name="close" size={22} color={theme.text.secondary} />
            </Pressable>
          </View>

          {showCreate ? (
            <View>
              <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
                {t('rate.newFolderName')}
              </CapsText>
              <TextInput
                value={newName}
                onChangeText={setNewName}
                placeholder="e.g. Best of 2025"
                placeholderTextColor={theme.text.tertiary}
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.background.tertiary,
                    borderColor: theme.glassBorder,
                    color: theme.text.primary,
                  },
                ]}
              />
              <CapsText style={[styles.sectionLabel, { color: theme.text.secondary }]}>
                {t('commonUi.icon')}
              </CapsText>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.iconRow}>
                {ICON_OPTIONS.map((icon) => {
                  const active = icon === newIcon;
                  return (
                    <Pressable
                      key={icon}
                      onPress={() => {
                        hapticsBridge.selection();
                        setNewIcon(icon);
                      }}
                      style={[
                        styles.iconBubble,
                        {
                          backgroundColor: active ? theme.accent : theme.background.tertiary,
                          borderColor: active ? theme.accent : theme.glassBorder,
                        },
                      ]}>
                      <Ionicons
                        name={icon}
                        size={20}
                        color={active ? activeFg : theme.text.primary}
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>
              <Pressable
                onPress={() => {
                  hapticsBridge.selection();
                  setNewR18(!newR18);
                }}
                style={[styles.r18Row, { borderColor: theme.glassBorder }]}>
                <MaterialIcons
                  name={newR18 ? 'check-box' : 'check-box-outline-blank'}
                  size={20}
                  color={newR18 ? theme.accent : theme.text.tertiary}
                />
                <Text style={[styles.r18Label, { color: theme.text.primary }]}>
                  {t('rate.folderContainsR18Content')}
                </Text>
              </Pressable>

              <View style={styles.footerRow}>
                <Pressable
                  onPress={() => setShowCreate(false)}
                  style={[
                    styles.footerButton,
                    styles.cancelButton,
                    { borderColor: theme.glassBorder },
                  ]}>
                  <Text style={[styles.cancelLabel, { color: theme.text.secondary }]}>
                    {t('common.back')}
                  </Text>
                </Pressable>
                <Pressable
                  disabled={!newName.trim() || adding !== null}
                  onPress={handleCreateAndAdd}
                  style={({ pressed }) => [
                    styles.footerButton,
                    {
                      backgroundColor: theme.accent,
                      opacity: !newName.trim() || adding !== null ? 0.5 : pressed ? 0.85 : 1,
                    },
                  ]}>
                  {adding === '__new' ? (
                    <ActivityIndicator color={activeFg} />
                  ) : (
                    <Text style={[styles.confirmLabel, { color: activeFg }]}>
                      {t('rate.createAdd')}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : (
            <>
              {loading ? (
                <View style={styles.loadingWrap}>
                  <ActivityIndicator color={theme.accent} />
                </View>
              ) : (
                <ScrollView style={{ maxHeight: 360 }}>
                  {folders.map((folder) => (
                    <Pressable
                      key={folder.id}
                      onPress={() => handleAdd(folder)}
                      disabled={adding !== null}
                      style={({ pressed }) => [
                        styles.folderRow,
                        {
                          backgroundColor: theme.background.tertiary,
                          borderColor: theme.glassBorder,
                          opacity: pressed ? 0.85 : 1,
                        },
                      ]}>
                      <View style={[styles.folderIcon, { backgroundColor: theme.accent + '24' }]}>
                        <Ionicons
                          name={asIoniconsName(folder.icon)}
                          size={20}
                          color={theme.accent}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.folderName, { color: theme.text.primary }]}>
                          {folder.name}
                        </Text>
                        <Text style={[styles.folderMeta, { color: theme.text.tertiary }]}>
                          {folder.isSystemFolder ? 'System' : 'Custom'}
                          {folder.isR18 ? ' · R18' : ''}
                        </Text>
                      </View>
                      {adding === folder.id ? (
                        <ActivityIndicator color={theme.accent} />
                      ) : (
                        <MaterialIcons name="add-circle" size={22} color={theme.accent} />
                      )}
                    </Pressable>
                  ))}
                </ScrollView>
              )}
              <Pressable
                onPress={() => {
                  hapticsBridge.tap();
                  setShowCreate(true);
                }}
                style={[styles.createNew, { borderColor: theme.glassBorder }]}>
                <MaterialIcons name="create-new-folder" size={20} color={theme.accent} />
                <Text style={[styles.createNewLabel, { color: theme.accent }]}>
                  {t('rate.createNewFolder')}
                </Text>
              </Pressable>
            </>
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ThemedBottomSheet>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  title: {
    ...Typography.headlineSmall,
  },
  subtitle: {
    ...Typography.bodySmall,
    marginTop: 2,
  },
  sectionLabel: {
    ...Typography.captionSmall,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: Spacing.sm,
    marginBottom: Spacing.xs,
  },
  input: {
    borderRadius: Radius.card,
    borderWidth: 1,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.sm,
    ...Typography.bodyMedium,
  },
  iconRow: {
    gap: 8,
    paddingVertical: 4,
  },
  iconBubble: {
    width: 44,
    height: 44,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  r18Row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingVertical: Spacing.sm,
    marginTop: Spacing.sm,
    borderTopWidth: 1,
  },
  r18Label: {
    ...Typography.bodyMedium,
  },
  loadingWrap: {
    paddingVertical: Spacing.xl,
    alignItems: 'center',
  },
  folderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.card,
    borderWidth: 1,
    marginBottom: Spacing.xs,
  },
  folderIcon: {
    width: 36,
    height: 36,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderName: {
    ...Typography.titleMedium,
  },
  folderMeta: {
    ...Typography.captionSmall,
    marginTop: 2,
  },
  createNew: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    paddingVertical: Spacing.sm,
    borderTopWidth: 1,
    marginTop: Spacing.sm,
  },
  createNewLabel: {
    ...Typography.titleMedium,
    fontWeight: '700',
  },
  footerRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.md,
  },
  footerButton: {
    flex: 1,
    paddingVertical: Spacing.sm + 2,
    borderRadius: Radius.card,
    alignItems: 'center',
  },
  cancelButton: {
    borderWidth: 1,
  },
  cancelLabel: {
    ...Typography.titleMedium,
  },
  confirmLabel: {
    ...Typography.titleMedium,
    fontWeight: '700',
  },
});

export const FolderPicker = memo(FolderPickerComponent);
