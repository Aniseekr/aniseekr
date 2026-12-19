import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { Radius, Shadow, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { PlatformType } from '../../libs/services/auth/types';
import {
  sourceStatusBus,
  type SourceStatusNotice,
} from '../../libs/services/data-sources/source-status-bus';
import { getSourceNoticesVisible } from '../../libs/services/data-sources/source-notice-prefs';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { ThemedButton } from './ThemedButton';
import { ThemedIconButton } from './ThemedIconButton';
import { ThemedText } from './ThemedText';
import { withAlpha } from './contrast';

const PLATFORM_DISPLAY_NAMES: Record<PlatformType, string> = {
  anilist: 'AniList',
  myanimelist: 'MyAnimeList',
  bangumi: 'Bangumi',
  kitsu: 'Kitsu',
  shikimori: 'Shikimori',
  simkl: 'Simkl',
  annict: 'Annict',
  kavita: 'Kavita',
};

function formatPlatform(platform?: PlatformType): string {
  if (!platform) return 'AniList';
  return PLATFORM_DISPLAY_NAMES[platform] ?? platform;
}

function StatusToastHostComponent() {
  const { theme } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [notice, setNotice] = useState<SourceStatusNotice | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setNotice(null);
  }, []);

  useEffect(() => {
    const unsubscribe = sourceStatusBus.subscribe((incoming) => {
      // Silent by default; health pills in the source picker still reflect state.
      if (!getSourceNoticesVisible()) return;
      setNotice(incoming);
      if (incoming.kind === 'source_recovered') {
        hapticsBridge.success();
      } else {
        hapticsBridge.warning();
      }
      if (timerRef.current) clearTimeout(timerRef.current);
      const durationMs = incoming.kind === 'source_recovered' ? 3000 : 5500;
      timerRef.current = setTimeout(() => {
        setNotice(null);
        timerRef.current = null;
      }, durationMs);
    });

    return () => {
      unsubscribe();
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const handleSwitchSource = useCallback(() => {
    dismiss();
    router.push('/(setting)/data-source' as never);
  }, [dismiss, router]);

  if (!notice) return null;

  const primaryLabel = formatPlatform(notice.primarySource);
  const fallbackLabel = formatPlatform(notice.fallbackSource);

  let iconName: keyof typeof Ionicons.glyphMap = 'information-circle';
  let tint = theme.status.warning;
  let message = '';
  let showSwitchAction = false;

  switch (notice.kind) {
    case 'rate_limited': {
      iconName = 'time-outline';
      tint = theme.status.warning;
      const seconds = notice.retryAfterMs ? Math.max(1, Math.ceil(notice.retryAfterMs / 1000)) : 0;
      message =
        seconds > 0
          ? t('sourceStatus.rateLimited', { source: primaryLabel, seconds })
          : t('sourceStatus.rateLimitedShort', { source: primaryLabel });
      showSwitchAction = notice.scope === 'browse' || notice.scope === 'search';
      break;
    }
    case 'source_fallback': {
      iconName = 'swap-horizontal-outline';
      tint = theme.status.warning;
      message = t('sourceStatus.fallback', {
        source: primaryLabel,
        fallback: fallbackLabel,
      });
      showSwitchAction = true;
      break;
    }
    case 'serving_stale': {
      iconName = 'cloud-offline-outline';
      tint = theme.status.warning;
      message = t('sourceStatus.servingStale', { source: primaryLabel });
      break;
    }
    case 'source_offline': {
      iconName = 'warning-outline';
      tint = theme.status.error;
      message = t('sourceStatus.offline', { source: primaryLabel });
      showSwitchAction = notice.scope === 'browse' || notice.scope === 'search';
      break;
    }
    case 'source_recovered': {
      iconName = 'checkmark-circle-outline';
      tint = theme.status.success;
      message = t('sourceStatus.recovered', { source: primaryLabel });
      break;
    }
  }

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { top: insets.top + Spacing.xs }]}>
      <Animated.View
        key={notice.id}
        entering={FadeInUp.duration(220)}
        exiting={FadeOutUp.duration(180)}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.toast,
          Shadow.medium,
          {
            backgroundColor: theme.background.secondary,
            borderColor: withAlpha(tint, 0.45),
          },
        ]}>
        <View
          style={[
            styles.iconBadge,
            { backgroundColor: withAlpha(tint, 0.14) },
          ]}>
          <Ionicons name={iconName} size={18} color={tint} />
        </View>

        <View style={styles.body}>
          <ThemedText variant="bodySmall" numberOfLines={3} style={styles.message}>
            {message}
          </ThemedText>
          {showSwitchAction ? (
            <View style={styles.actions}>
              <ThemedButton
                variant="secondary"
                size="sm"
                label={t('sourceStatus.switchSource')}
                onPress={handleSwitchSource}
              />
            </View>
          ) : null}
        </View>

        <ThemedIconButton
          variant="ghost"
          size={36}
          accessibilityLabel={t('sourceStatus.dismiss')}
          icon={(c) => <Ionicons name="close" size={18} color={c} />}
          onPress={dismiss}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    zIndex: 1000,
    alignItems: 'center',
  },
  toast: {
    width: '100%',
    maxWidth: 520,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
    paddingLeft: Spacing.sm,
    paddingRight: Spacing.xs,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    gap: Spacing.xs,
  },
  message: {
    flexShrink: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
});

export const StatusToastHost = memo(StatusToastHostComponent);
