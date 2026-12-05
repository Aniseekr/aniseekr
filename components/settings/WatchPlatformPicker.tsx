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
import { deviceRegion, servesRegion } from '../../libs/services/streaming/region-defaults';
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

/** Pick where you watch. Tap = on/off, long-press = primary. Saves on tap. */
export function WatchPlatformPicker() {
  const t = useT();
  const { prefs, toggle, makePrimary, setPreferApp } = useWatchPlatforms();
  const region = useMemo(() => deviceRegion(), []);
  const enabled = useMemo(() => new Set(prefs.enabled), [prefs.enabled]);
  const [showAll, setShowAll] = useState(false);
  const { local, other } = useMemo(() => {
    const all = listStreamingPlatforms();
    return {
      local: all.filter((p) => servesRegion(p, region) || enabled.has(p.id)),
      other: all.filter((p) => !servesRegion(p, region) && !enabled.has(p.id)),
    };
    // `enabled` only matters for the first split; keep picked rows where they were.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region]);
  const rows = showAll ? [...local, ...other] : local;

  return (
    <>
      <SettingsSection divided>
        {rows.map((spec) => (
          <PlatformRow
            key={spec.id}
            spec={spec}
            enabled={enabled.has(spec.id)}
            isPrimary={prefs.primary === spec.id}
            onToggle={() => void toggle(spec.id)}
            onPrimary={() => void makePrimary(spec.id)}
          />
        ))}
        {!showAll && other.length > 0 ? (
          <SettingsRow
            icon="public"
            label={t('settings.watchPlatformsScreen.otherRegions', { count: other.length })}
            onPress={() => setShowAll(true)}
          />
        ) : null}
      </SettingsSection>
      <ThemedText variant="caption" tone="tertiary" style={styles.hint}>
        {t('settings.watchPlatformsScreen.primaryHint')}
      </ThemedText>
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
      onLongPress={onPrimary}
      delayLongPress={350}
      accessibilityRole="checkbox"
      accessibilityLabel={spec.displayName}
      accessibilityHint={t('settings.watchPlatformsScreen.makePrimaryA11y', {
        platform: spec.displayName,
      })}
      accessibilityState={{ checked: enabled, selected: isPrimary }}
      accessibilityActions={[
        {
          name: 'longpress',
          label: t('settings.watchPlatformsScreen.makePrimaryA11y', { platform: spec.displayName }),
        },
      ]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'longpress') onPrimary();
      }}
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
      </View>
      {isPrimary ? (
        <ThemedText variant="caption" tone="accent" weight="700">
          {t('settings.watchPlatformsScreen.primaryBadge')}
        </ThemedText>
      ) : null}
      <View
        style={[
          styles.check,
          {
            backgroundColor: enabled ? theme.accent : 'transparent',
            borderColor: enabled ? theme.accent : theme.glassBorder,
          },
        ]}>
        {enabled ? (
          <Ionicons
            name={isPrimary ? 'star' : 'checkmark'}
            size={13}
            color={readableTextOn(theme.accent)}
          />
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
  check: {
    width: 22,
    height: 22,
    borderRadius: Radius.full,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { paddingHorizontal: Spacing.md, marginTop: -Spacing.xs, marginBottom: Spacing.sm },
});
