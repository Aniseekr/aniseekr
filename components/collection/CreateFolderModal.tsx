import React, { useMemo, useState } from 'react';
import { useChanged } from '../../libs/utils/use-changed';
import { View, TextInput, Modal, StyleSheet, ScrollView, Pressable } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { collectionService } from '../../libs/services/collection/collection-service';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme, type ThemePalette } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import { ThemedButton, ThemedIconButton, ThemedText, readableTextOn } from '../themed';
import type { IoniconsName } from '../../libs/utils/icon-types';
import { ThemedSwitch } from '../themed/ThemedSwitch';
import { Radius, Size, Spacing, Typography } from '../../constants/DesignSystem';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';

export interface NewFolderData {
  name: string;
  icon: string;
  // Omitted (not `false`): folder sharing has no backend yet (Rule 8, dormant
  // scaffold). Leaving this `undefined` lets `collectionService.updateFolder`
  // skip the `is_shared` column entirely instead of force-writing 0 over
  // values imported from CloudKit/legacy backups.
  isShared?: boolean;
  isR18: boolean;
}

interface CreateFolderModalProps {
  visible: boolean;
  onClose: () => void;
  /** iOS: called once the modal has finished animating out. */
  onDismiss?: () => void;
  onCreated?: () => void;
  onCreate?: (data: NewFolderData) => Promise<void>;
  onUpdate?: (id: string, data: NewFolderData) => Promise<void>;
  editing?: { id: string; name: string; icon: string; isR18: boolean };
}

const ICONS = [
  'folder',
  'star',
  'heart',
  'bookmark',
  'list',
  'flame',
  'happy',
  'planet',
  'tv',
  'game-controller',
] as const satisfies readonly IoniconsName[];

export function CreateFolderModal({
  visible,
  onClose,
  onDismiss,
  onCreated,
  onCreate,
  onUpdate,
  editing,
}: CreateFolderModalProps) {
  const { theme } = useTheme();
  const t = useT();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('folder');
  const [isR18, setIsR18] = useState(false);
  const [loading, setLoading] = useState(false);

  const isEditMode = !!editing;

  const visibleChanged = useChanged(visible);
  const editingChanged = useChanged(editing);
  if (visible && (visibleChanged || editingChanged)) {
    if (editing) {
      setName(editing.name);
      setIcon(editing.icon || 'folder');
      setIsR18(!!editing.isR18);
    } else {
      setName('');
      setIcon('folder');
      setIsR18(false);
    }
  }

  const handleSubmit = async () => {
    if (!name.trim()) return;

    setLoading(true);
    try {
      const data: NewFolderData = {
        name: name.trim(),
        icon,
        isR18,
      };

      if (isEditMode && editing) {
        if (onUpdate) {
          await onUpdate(editing.id, data);
        } else {
          await collectionService.updateFolder(editing.id, data);
        }
      } else {
        if (onCreate) {
          await onCreate(data);
        } else {
          await collectionService.createCustomFolder(
            data.name,
            data.icon,
            data.isShared,
            data.isR18
          );
        }
      }

      onCreated?.();
      onClose();
    } catch (error) {
      console.error(isEditMode ? 'Failed to update folder:' : 'Failed to create folder:', error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onDismiss={onDismiss}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={styles.overlay}>
          <View style={styles.modalContainer}>
            <View style={styles.header}>
              <ThemedText variant="titleLarge" weight="700">
                {isEditMode ? t('collectionUi.editFolder') : t('collectionUi.createFolder')}
              </ThemedText>
              <ThemedIconButton
                accessibilityLabel={t('common.close')}
                icon={(c) => <Ionicons name="close" size={20} color={c} />}
                onPress={onClose}
              />
            </View>

            <View style={styles.form}>
              <ThemedText variant="bodySmall" tone="secondary" weight="600" style={styles.label}>
                {t('collectionUi.name')}
              </ThemedText>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder={t('collectionUi.folderName')}
                placeholderTextColor={theme.text.tertiary}
              />

              <ThemedText variant="bodySmall" tone="secondary" weight="600" style={styles.label}>
                {t('commonUi.icon')}
              </ThemedText>
              <ScrollView
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
                style={styles.iconScroll}>
                {ICONS.map((i) => (
                  <Pressable
                    key={i}
                    accessibilityRole="button"
                    accessibilityState={{ selected: icon === i }}
                    style={[styles.iconButton, icon === i ? styles.iconButtonSelected : null]}
                    onPress={() => {
                      hapticsBridge.selection();
                      setIcon(i);
                    }}>
                    <Ionicons
                      name={i}
                      size={24}
                      color={icon === i ? readableTextOn(theme.accent) : theme.text.secondary}
                    />
                  </Pressable>
                ))}
              </ScrollView>

              <View style={styles.switchRow}>
                <ThemedText variant="bodySmall" tone="secondary" weight="600">
                  {t('collectionUi.containsR18Content')}
                </ThemedText>
                <ThemedSwitch value={isR18} onValueChange={setIsR18} accent={theme.status.error} />
              </View>

              <View style={styles.submit}>
                <ThemedButton
                  size="lg"
                  fullWidth
                  haptic="success"
                  label={
                    isEditMode ? t('collectionUi.saveChanges') : t('collectionUi.createFolder')
                  }
                  onPress={handleSubmit}
                  disabled={!name.trim()}
                  loading={loading}
                />
              </View>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function makeStyles(theme: ThemePalette) {
  return StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'flex-end',
    },
    modalContainer: {
      backgroundColor: theme.background.secondary,
      borderTopLeftRadius: Radius.xl,
      borderTopRightRadius: Radius.xl,
      padding: Spacing.xl,
      paddingBottom: Spacing.xxxl,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: Spacing.xl,
    },
    form: {
      gap: Spacing.md,
    },
    label: {
      marginBottom: Spacing.xs,
    },
    input: {
      ...Typography.bodyLarge,
      backgroundColor: theme.background.tertiary,
      borderRadius: Radius.card,
      padding: Spacing.md,
      color: theme.text.primary,
    },
    iconScroll: {
      flexDirection: 'row',
      marginBottom: Spacing.md,
    },
    iconButton: {
      width: Size.minTouchTarget + 4,
      height: Size.minTouchTarget + 4,
      borderRadius: Radius.sm,
      backgroundColor: theme.background.tertiary,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: Spacing.sm,
    },
    iconButtonSelected: {
      backgroundColor: theme.accent,
    },
    switchRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: Spacing.xs,
    },
    submit: {
      marginTop: Spacing.md,
    },
  });
}
