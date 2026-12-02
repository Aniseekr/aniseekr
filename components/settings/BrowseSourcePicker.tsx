import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import { PLATFORM_CONFIGS } from '../../libs/services/auth/types';
import { BROWSE_SUPPORTED_PLATFORMS } from '../../libs/services/data-source-config';
import { ThemedButton, ThemedText, readableTextOn } from '../themed';
import { SettingsSection } from '../setting/SettingsScreenLayout';
import { useBrowseSource } from './useBrowseSource';

type Props = {
  /** `list` = full rows (settings page, sheet); `chips` = one wrapped row inside another sheet. */
  variant?: 'list' | 'chips';
};

/** Pick the platform that powers Discover, seasonal and search. Saves on tap. */
export function BrowseSourcePicker({ variant = 'list' }: Props) {
  const t = useT();
  const { theme } = useTheme();
  const { source, switching, ready, select } = useBrowseSource();
  const busy = switching.kind === 'switching';

  const failed =
    switching.kind === 'failed' ? (
      <ThemedText variant="bodySmall" tone="error">
        {t('settings.dataSourceScreen.switchFailed', { message: switching.error.message })}
      </ThemedText>
    ) : null;

  if (!ready) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={theme.text.primary} />
      </View>
    );
  }

  if (variant === 'chips') {
    return (
      <View style={styles.chipsWrap}>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {BROWSE_SUPPORTED_PLATFORMS.map((platform) => {
            const active = platform === source;
            return (
              <ThemedButton
                key={platform}
                size="sm"
                haptic="none"
                variant={active ? 'primary' : 'secondary'}
                label={PLATFORM_CONFIGS[platform].displayName}
                loading={busy && switching.to === platform}
                disabled={busy && !active}
                accessibilityLabel={PLATFORM_CONFIGS[platform].displayName}
                onPress={() => void select(platform)}
              />
            );
          })}
        </View>
        {failed}
      </View>
    );
  }

  return (
    <>
      <SettingsSection divided>
        {BROWSE_SUPPORTED_PLATFORMS.map((platform) => {
          const config = PLATFORM_CONFIGS[platform];
          const active = platform === source;
          const switchingTo = busy && switching.to === platform;
          return (
            <Pressable
              key={platform}
              onPress={() => void select(platform)}
              disabled={busy || active}
              accessibilityRole="radio"
              accessibilityLabel={config.displayName}
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.row,
                pressed && { backgroundColor: theme.background.tertiary },
              ]}>
              <View style={[styles.tile, { backgroundColor: config.color }]}>
                <ThemedText
                  variant="titleSmall"
                  weight="800"
                  style={{ color: readableTextOn(config.color) }}>
                  {config.displayName.substring(0, 1)}
                </ThemedText>
              </View>
              <ThemedText variant="titleMedium" style={styles.name}>
                {config.displayName}
              </ThemedText>
              {switchingTo ? (
                <ActivityIndicator color={theme.text.primary} size="small" />
              ) : active ? (
                <Ionicons name="checkmark-circle" size={22} color={theme.accent} />
              ) : (
                <Ionicons name="radio-button-off" size={22} color={theme.text.tertiary} />
              )}
            </Pressable>
          );
        })}
      </SettingsSection>
      {failed}
    </>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: Spacing.xl, alignItems: 'center' },
  chipsWrap: { gap: Spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  row: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.sm,
  },
  tile: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { flex: 1 },
});
