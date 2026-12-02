import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import {
  loadUserPrefsSync,
  patchStreamingPrefs,
  subscribeUserPrefs,
  type StreamingPrefs,
} from '../../libs/services/user-prefs';
import {
  listStreamingPlatforms,
  resolveLogoDomain,
  type StreamingPlatformId,
  type StreamingPlatformSpec,
} from '../../libs/services/streaming/streaming-platforms';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { PlatformLogo } from '../streaming/PlatformLogo';
import { SettingsRow, SettingsSection } from '../setting/SettingsScreenLayout';
import { ThemedSwitch, ThemedText, readableTextOn } from '../themed';

/** Streaming prefs seeded synchronously and kept in sync with other screens. */
export function useWatchPlatforms() {
  const [prefs, setPrefs] = useState<StreamingPrefs>(() => loadUserPrefsSync().streamingPlatforms);

  useEffect(() => subscribeUserPrefs((p) => setPrefs(p.streamingPlatforms)), []);

  // Read the latest persisted prefs (not the render closure) so two quick taps
  // never race each other.
  const toggle = useCallback(async (id: StreamingPlatformId) => {
    const current = loadUserPrefsSync().streamingPlatforms;
    const enabled = current.enabled.includes(id)
      ? current.enabled.filter((x) => x !== id)
      : [...current.enabled, id];
    const primary =
      current.primary && enabled.includes(current.primary) ? current.primary : (enabled[0] ?? null);
    hapticsBridge.selection();
    setPrefs(await patchStreamingPrefs({ enabled, primary }));
  }, []);

  const makePrimary = useCallback(async (id: StreamingPlatformId) => {
    const current = loadUserPrefsSync().streamingPlatforms;
    // primary ∈ enabled (see normalizeStreamingPrefs): add it first if needed.
    const enabled = current.enabled.includes(id) ? current.enabled : [...current.enabled, id];
    hapticsBridge.success();
    setPrefs(await patchStreamingPrefs({ enabled, primary: id }));
  }, []);

  const setPreferApp = useCallback(async (preferAppDeepLink: boolean) => {
    setPrefs(await patchStreamingPrefs({ preferAppDeepLink }));
  }, []);

  return { prefs, toggle, makePrimary, setPreferApp };
}

type Props = {
  /** `list` = rows with primary star + open-in-app switch; `grid` = compact tiles (onboarding). */
  variant?: 'list' | 'grid';
};

/** Pick where you watch. Tap = on/off, star = primary. Saves on tap. */
export function WatchPlatformPicker({ variant = 'list' }: Props) {
  const t = useT();
  const { theme } = useTheme();
  const { prefs, toggle, makePrimary, setPreferApp } = useWatchPlatforms();
  const platforms = useMemo(() => listStreamingPlatforms(), []);
  const enabled = useMemo(() => new Set(prefs.enabled), [prefs.enabled]);

  if (variant === 'grid') {
    return (
      <View style={styles.grid}>
        {platforms.map((spec) => {
          const on = enabled.has(spec.id);
          return (
            <Pressable
              key={spec.id}
              onPress={() => void toggle(spec.id)}
              accessibilityRole="checkbox"
              accessibilityLabel={spec.displayName}
              accessibilityState={{ checked: on }}
              style={({ pressed }) => [
                styles.tile,
                {
                  backgroundColor: theme.background.secondary,
                  borderColor: on ? theme.accent : theme.glassBorder,
                },
                pressed && styles.pressed,
              ]}>
              <PlatformLogo
                size={28}
                logoDomain={resolveLogoDomain(spec)}
                iconUrl={spec.iconUrl}
                monogram={spec.monogram}
                brandColor={spec.color}
              />
              <ThemedText variant="caption" numberOfLines={1} style={styles.tileName}>
                {spec.displayName}
              </ThemedText>
              {on ? (
                <View style={[styles.tileCheck, { backgroundColor: theme.accent }]}>
                  <Ionicons name="checkmark" size={12} color={readableTextOn(theme.accent)} />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    );
  }

  return (
    <>
      <SettingsSection divided>
        {platforms.map((spec) => (
          <PlatformRow
            key={spec.id}
            spec={spec}
            enabled={enabled.has(spec.id)}
            isPrimary={prefs.primary === spec.id}
            onToggle={() => void toggle(spec.id)}
            onPrimary={() => void makePrimary(spec.id)}
          />
        ))}
      </SettingsSection>
      <SettingsSection>
        <SettingsRow
          icon="open-in-new"
          label={t('settings.watchPlatformsScreen.openInApp')}
          rightSlot={
            <ThemedSwitch
              accessibilityLabel={t('settings.watchPlatformsScreen.openInApp')}
              value={prefs.preferAppDeepLink}
              onValueChange={(v) => void setPreferApp(v)}
            />
          }
        />
      </SettingsSection>
    </>
  );
}

function PlatformRow({
  spec,
  enabled,
  isPrimary,
  onToggle,
  onPrimary,
}: {
  spec: StreamingPlatformSpec;
  enabled: boolean;
  isPrimary: boolean;
  onToggle: () => void;
  onPrimary: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityLabel={spec.displayName}
      accessibilityState={{ checked: enabled }}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <PlatformLogo
        size={32}
        logoDomain={resolveLogoDomain(spec)}
        iconUrl={spec.iconUrl}
        monogram={spec.monogram}
        brandColor={spec.color}
      />
      <View style={styles.rowText}>
        <ThemedText variant="titleMedium" numberOfLines={1}>
          {spec.displayName}
        </ThemedText>
        {spec.regions?.length ? (
          <ThemedText variant="captionSmall" tone="tertiary" numberOfLines={1}>
            {spec.regions.join(' · ')}
          </ThemedText>
        ) : null}
      </View>
      <Pressable
        onPress={onPrimary}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={t('settings.watchPlatformsScreen.makePrimaryA11y', {
          platform: spec.displayName,
        })}
        accessibilityState={{ selected: isPrimary }}
        style={styles.star}>
        <Ionicons
          name={isPrimary ? 'star' : 'star-outline'}
          size={20}
          color={isPrimary ? theme.accent : theme.text.tertiary}
        />
      </Pressable>
      <View
        style={[
          styles.check,
          {
            backgroundColor: enabled ? theme.accent : 'transparent',
            borderColor: enabled ? theme.accent : theme.glassBorder,
          },
        ]}>
        {enabled ? (
          <Ionicons name="checkmark" size={14} color={readableTextOn(theme.accent)} />
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  row: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm + 2,
  },
  rowText: { flex: 1 },
  star: { padding: Spacing.xs },
  check: {
    width: 22,
    height: 22,
    borderRadius: Radius.full,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs, width: '100%' },
  tile: {
    width: '31.5%',
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xxs,
    paddingHorizontal: Spacing.xs,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.card,
    borderWidth: 1.5,
  },
  tileName: { maxWidth: '100%' },
  tileCheck: {
    position: 'absolute',
    top: Spacing.xxs,
    right: Spacing.xxs,
    width: 18,
    height: 18,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
