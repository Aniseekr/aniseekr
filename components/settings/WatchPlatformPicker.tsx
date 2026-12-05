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
import { ThemedText, readableTextOn } from '../themed';

/** Streaming prefs seeded synchronously and kept in sync with other screens. */
export function useWatchPlatforms() {
  const [prefs, setPrefs] = useState<StreamingPrefs>(() => loadUserPrefsSync().streamingPlatforms);

  useEffect(() => subscribeUserPrefs((p) => setPrefs(p.streamingPlatforms)), []);

  // Read the latest persisted prefs (not the render closure) so two quick taps
  // never race each other.
  const toggle = useCallback(async (id: StreamingPlatformId) => {
    const current = loadUserPrefsSync().streamingPlatforms;
    const isRemoving = current.enabled.includes(id);
    const enabled = isRemoving ? current.enabled.filter((x) => x !== id) : [...current.enabled, id];
    const primary =
      current.primary && enabled.includes(current.primary) ? current.primary : (enabled[0] ?? null);
    const prevSubscribed = current.subscribed ?? [];
    const subscribed = isRemoving ? prevSubscribed.filter((x) => x !== id) : prevSubscribed;
    hapticsBridge.selection();
    setPrefs(await patchStreamingPrefs({ enabled, primary, subscribed }));
  }, []);

  const toggleSubscribed = useCallback(async (id: StreamingPlatformId) => {
    const current = loadUserPrefsSync().streamingPlatforms;
    const prevSubscribed = current.subscribed ?? [];
    const isSub = prevSubscribed.includes(id);
    const subscribed = isSub ? prevSubscribed.filter((x) => x !== id) : [...prevSubscribed, id];
    // Subscribing automatically enables the platform too.
    const enabled = current.enabled.includes(id) ? current.enabled : [...current.enabled, id];
    const primary = current.primary ?? enabled[0] ?? null;
    hapticsBridge.selection();
    setPrefs(await patchStreamingPrefs({ enabled, primary, subscribed }));
  }, []);

  const makePrimary = useCallback(async (id: StreamingPlatformId) => {
    const current = loadUserPrefsSync().streamingPlatforms;
    // primary ∈ enabled (see normalizeStreamingPrefs): add it first if needed.
    const enabled = current.enabled.includes(id) ? current.enabled : [...current.enabled, id];
    hapticsBridge.success();
    setPrefs(await patchStreamingPrefs({ enabled, primary: id }));
  }, []);

  const setPreferredSubtitleLang = useCallback(async (lang: string | null) => {
    hapticsBridge.selection();
    setPrefs(await patchStreamingPrefs({ preferredSubtitleLang: lang }));
  }, []);

  const setPreferApp = useCallback(async (preferAppDeepLink: boolean) => {
    setPrefs(await patchStreamingPrefs({ preferAppDeepLink }));
  }, []);

  return { prefs, toggle, toggleSubscribed, makePrimary, setPreferredSubtitleLang, setPreferApp };
}

const SUBTITLE_LANG_CHOICES: { code: string | null; labelKey?: string; label?: string }[] = [
  { code: null, labelKey: 'anime.watch.langAny' },
  { code: 'zh-Hant', label: '繁體中文' },
  { code: 'zh-Hans', label: '簡體中文' },
  { code: 'ja', label: '日本語' },
  { code: 'en', label: 'English' },
];

/** Pick where you watch, mark subscribed platforms, and pick preferred subtitle language. */
export function WatchPlatformPicker() {
  const { theme } = useTheme();
  const t = useT();
  const { prefs, toggle, toggleSubscribed, makePrimary, setPreferredSubtitleLang } =
    useWatchPlatforms();
  const region = useMemo(() => deviceRegion(), []);
  const enabled = useMemo(() => new Set(prefs.enabled), [prefs.enabled]);
  const subscribed = useMemo(() => new Set(prefs.subscribed ?? []), [prefs.subscribed]);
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
  const activeSubLang = prefs.preferredSubtitleLang ?? null;

  return (
    <>
      <SettingsSection divided>
        {rows.map((spec) => (
          <PlatformRow
            key={spec.id}
            spec={spec}
            enabled={enabled.has(spec.id)}
            isSubscribed={subscribed.has(spec.id)}
            isPrimary={prefs.primary === spec.id}
            onToggle={() => void toggle(spec.id)}
            onToggleSubscribed={() => void toggleSubscribed(spec.id)}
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
        {t('anime.watch.subscribedRankingHint')}
      </ThemedText>

      <View style={styles.langSection}>
        <ThemedText variant="caption" tone="secondary" weight="700">
          {t('anime.watch.preferredSubtitleTitle')}
        </ThemedText>
        <View style={styles.langChips}>
          {SUBTITLE_LANG_CHOICES.map((choice) => {
            const active = activeSubLang === choice.code;
            const fg = active ? readableTextOn(theme.accent) : theme.text.primary;
            return (
              <Pressable
                key={choice.code ?? 'any'}
                onPress={() => void setPreferredSubtitleLang(choice.code)}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                style={[
                  styles.langChip,
                  {
                    backgroundColor: active ? theme.accent : theme.background.secondary,
                    borderColor: active ? theme.accent : theme.glassBorder,
                  },
                ]}>
                <ThemedText variant="caption" weight={active ? '700' : '600'} style={{ color: fg }}>
                  {choice.label ?? t(choice.labelKey as Parameters<typeof t>[0])}
                </ThemedText>
              </Pressable>
            );
          })}
        </View>
      </View>
    </>
  );
}

function PlatformRow({
  spec,
  enabled,
  isSubscribed,
  isPrimary,
  onToggle,
  onToggleSubscribed,
  onPrimary,
}: {
  spec: StreamingPlatformSpec;
  enabled: boolean;
  isSubscribed: boolean;
  isPrimary: boolean;
  onToggle: () => void;
  onToggleSubscribed: () => void;
  onPrimary: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  return (
    <View style={styles.row}>
      <Pressable
        onPress={onToggle}
        onLongPress={onPrimary}
        delayLongPress={350}
        accessibilityRole="checkbox"
        accessibilityLabel={spec.displayName}
        accessibilityState={{ checked: enabled, selected: isPrimary }}
        style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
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
      </Pressable>

      {enabled ? (
        <Pressable
          onPress={onToggleSubscribed}
          accessibilityRole="switch"
          accessibilityState={{ checked: isSubscribed }}
          accessibilityLabel={t('anime.watch.toggleSubscribedA11y', { platform: spec.displayName })}
          style={[
            styles.subPill,
            {
              backgroundColor: isSubscribed ? theme.accent : theme.background.tertiary,
              borderColor: isSubscribed ? theme.accent : theme.glassBorder,
            },
          ]}>
          <ThemedText
            variant="captionSmall"
            weight="700"
            style={{ color: isSubscribed ? readableTextOn(theme.accent) : theme.text.secondary }}>
            {t('anime.watch.badgeSubscribed')}
          </ThemedText>
        </Pressable>
      ) : null}

      {enabled ? (
        <Pressable
          onPress={onPrimary}
          accessibilityRole="button"
          accessibilityLabel={t('settings.watchPlatformsScreen.makePrimaryA11y', {
            platform: spec.displayName,
          })}
          hitSlop={6}
          style={styles.starBtn}>
          <Ionicons
            name={isPrimary ? 'star' : 'star-outline'}
            size={18}
            color={isPrimary ? theme.accent : theme.text.tertiary}
          />
        </Pressable>
      ) : null}

      <Pressable
        onPress={onToggle}
        hitSlop={8}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: enabled }}>
        <View
          style={[
            styles.check,
            {
              backgroundColor: enabled ? theme.accent : 'transparent',
              borderColor: enabled ? theme.accent : theme.glassBorder,
            },
          ]}>
          {enabled ? (
            <Ionicons name="checkmark" size={13} color={readableTextOn(theme.accent)} />
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  row: {
    minHeight: Size.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.xs,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: Size.minTouchTarget,
  },
  rowText: { flex: 1 },
  subPill: {
    minHeight: 28,
    paddingHorizontal: Spacing.xs + 2,
    borderRadius: Radius.chip,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  check: {
    width: 22,
    height: 22,
    borderRadius: Radius.full,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { paddingHorizontal: Spacing.md, marginTop: -Spacing.xs, marginBottom: Spacing.sm },
  langSection: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.xs,
    paddingBottom: Spacing.sm,
  },
  langChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  langChip: {
    minHeight: 36,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
