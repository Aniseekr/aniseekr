import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import { PLATFORM_CONFIGS, type PlatformType } from '../../libs/services/auth/types';
import { BROWSE_SUPPORTED_PLATFORMS } from '../../libs/services/data-source-config';
import { ThemedButton, ThemedText, withAlpha } from '../themed';
import type { SourceHealthState } from '../../libs/services/data-sources/source-status-bus';
import { SettingsSection } from '../setting/SettingsScreenLayout';
import { PLATFORM_BRANDS, PlatformMark } from './platform-brand';
import { useBrowseSource } from './useBrowseSource';

type Props = {
  /** `list` = full rows (settings page, sheet); `chips` = one wrapped row inside another sheet. */
  variant?: 'list' | 'chips';
};

const SOURCE_REGION_HINT: Partial<Record<PlatformType, string>> = {
  anilist: 'EN / Global',
  myanimelist: 'EN / Global',
  bangumi: '中文 / 日本語',
  kitsu: 'EN / Global',
  shikimori: 'RU / Global',
  simkl: 'EN / Global',
};

function badgeForHealth(state?: SourceHealthState): 'warning' | 'error' | undefined {
  if (!state || state === 'healthy') return undefined;
  return state === 'unavailable' ? 'error' : 'warning';
}

/** Pick the platform that powers Discover, seasonal and search. Saves on tap. */
export function BrowseSourcePicker({ variant = 'list' }: Props) {
  const t = useT();
  const { theme } = useTheme();
  const { source, switching, ready, select, healthMap } = useBrowseSource();
  const busy = switching.kind === 'switching';

  const renderHealthPill = (state?: SourceHealthState) => {
    if (!state || state === 'healthy') return null;
    const color = state === 'unavailable' ? theme.status.error : theme.status.warning;
    const label =
      state === 'rate_limited'
        ? t('sourceStatus.healthRateLimited')
        : state === 'degraded'
          ? t('sourceStatus.healthDegraded')
          : t('sourceStatus.healthUnavailable');
    return (
      <View
        style={[
          styles.healthPill,
          { backgroundColor: withAlpha(color, 0.14), borderColor: withAlpha(color, 0.35) },
        ]}>
        <View style={[styles.healthDot, { backgroundColor: color }]} />
        <ThemedText variant="caption" style={{ color }}>
          {label}
        </ThemedText>
      </View>
    );
  };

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
                icon={
                  <PlatformMark
                    source={platform}
                    size={18}
                    badge={badgeForHealth(healthMap[platform]?.state)}
                  />
                }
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
          const brand = PLATFORM_BRANDS[platform];
          const active = platform === source;
          const switchingTo = busy && switching.to === platform;
          const healthState = healthMap[platform]?.state;
          const regionHint = SOURCE_REGION_HINT[platform];
          const subtitle = brand
            ? regionHint
              ? `${brand.domain} · ${regionHint}`
              : brand.domain
            : regionHint;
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
                active && { backgroundColor: withAlpha(theme.accent, 0.08) },
                pressed && { backgroundColor: theme.background.tertiary },
              ]}>
              <PlatformMark source={platform} size={36} badge={badgeForHealth(healthState)} />
              <View style={styles.nameColumn}>
                <ThemedText variant="titleMedium" weight={active ? '700' : '600'}>
                  {config.displayName}
                </ThemedText>
                {subtitle ? (
                  <ThemedText variant="caption" tone="tertiary" numberOfLines={1}>
                    {subtitle}
                  </ThemedText>
                ) : null}
              </View>
              {renderHealthPill(healthState)}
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
    minHeight: Size.minTouchTarget + 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 2,
    paddingHorizontal: Spacing.sm + 4,
    paddingVertical: Spacing.sm + 2,
  },
  nameColumn: {
    flex: 1,
    gap: 2,
  },
  healthPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: Spacing.xs + 2,
    paddingVertical: 3,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  healthDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
});
