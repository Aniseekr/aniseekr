/**
 * Flagship "Where to Watch" Hub for the anime detail screen.
 *
 * Replaces the legacy icon rail with a decision-ready layout:
 *   1. Header with live Network Region Pill (tap to refresh CF country) + Settings.
 *   2. Region filter strip when multi-region curated data exists, plus a calm
 *      factual banner when previewing another region.
 *   3. Hero Watch Card for the #1 ranked option (Primary / Subscribed / Free).
 *   4. Compact secondary list for remaining legal platforms.
 *   5. Visually recessed search fallbacks + structured non-UGC report footer.
 */

import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { WatchHubResult, WatchOption } from '../../libs/services/streaming/streaming-resolver';
import type { WatchLinkType } from '../../libs/services/streaming/watch-availability';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  ThemedButton,
  ThemedIconButton,
  ThemedSurface,
  ThemedText,
  readableTextOn,
  withAlpha,
} from '../themed';
import { PlatformLogo } from './PlatformLogo';

interface Props {
  hub: WatchHubResult;
  detectingRegion: boolean;
  onRefreshRegion: () => void;
  onSelectRegion: (regionCode: string) => void;
  onOpen: (option: WatchOption) => void;
  onInspectLanguages: (option: WatchOption) => void;
  onReportOption: (option: WatchOption) => void;
  onReportMissing: () => void;
  onConfigure: () => void;
}

const REGION_NAMES_ZH: Record<string, string> = {
  TW: '台灣',
  HK: '香港',
  MO: '澳門',
  JP: '日本',
  US: '美國',
  SG: '新加坡',
  MY: '馬來西亞',
  TH: '泰國',
  ID: '印尼',
  PH: '菲律賓',
  VN: '越南',
  KR: '韓國',
  CN: '中國',
};

const SHORT_LANG_LABELS: Record<string, string> = {
  'zh-Hant': '繁中',
  'zh-Hans': '簡中',
  ja: '日語',
  en: '英語',
  ko: '韓語',
};

function formatRegionLabel(code: string): string {
  return REGION_NAMES_ZH[code] ?? code;
}

function summarizeLanguages(
  languages: WatchOption['languages'],
  t: ReturnType<typeof useT>
): string | null {
  if (!languages) return null;
  const audioList = Object.entries(languages.audio)
    .filter(([, s]) => s === 'supported')
    .map(([k]) => SHORT_LANG_LABELS[k] ?? k);
  const subList = Object.entries(languages.subtitles)
    .filter(([, s]) => s === 'supported')
    .map(([k]) => SHORT_LANG_LABELS[k] ?? k);

  const parts: string[] = [];
  if (audioList.length > 0) {
    parts.push(t('anime.watch.audioShort', { lang: audioList[0] }));
  }
  if (subList.length > 0) {
    parts.push(t('anime.watch.subShort', { lang: subList[0] }));
  } else if (
    Object.values(languages.subtitles).length > 0 &&
    Object.values(languages.subtitles).every((s) => s === 'unsupported')
  ) {
    parts.push(t('anime.watch.noSubShort'));
  }

  if (parts.length === 0) return null;
  return parts.join(' · ');
}

function formatShortDate(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatWindowPill(
  opt: WatchOption,
  t: ReturnType<typeof useT>
): { text: string; urgent: boolean } | null {
  const now = Date.now();
  if (opt.isUpcoming && opt.startsAt) {
    const date = formatShortDate(opt.startsAt);
    if (date) return { text: t('anime.watch.startsOn', { date }), urgent: false };
  }
  if (opt.endsAt && opt.endsKind) {
    const endMs = Date.parse(opt.endsAt);
    if (Number.isFinite(endMs)) {
      const daysLeft = Math.ceil((endMs - now) / (24 * 60 * 60 * 1000));
      const date = formatShortDate(opt.endsAt);
      if (daysLeft >= 0 && daysLeft <= 7) {
        return {
          text:
            opt.endsKind === 'free_end'
              ? t('anime.watch.freeDaysLeft', { days: Math.max(1, daysLeft) })
              : t('anime.watch.licenseDaysLeft', { days: Math.max(1, daysLeft) }),
          urgent: true,
        };
      }
      if (date) {
        return {
          text:
            opt.endsKind === 'free_end'
              ? t('anime.watch.freeUntil', { date })
              : t('anime.watch.endsOn', { date }),
          urgent: false,
        };
      }
    }
  }
  return null;
}

function actionLabelForLinkType(
  linkType: WatchLinkType | undefined,
  t: ReturnType<typeof useT>
): string {
  switch (linkType) {
    case 'play':
      return t('anime.watch.ctaPlayEpisode');
    case 'playlist':
      return t('anime.watch.ctaOpenPlaylist');
    case 'title':
      return t('anime.watch.ctaViewTitle');
    default:
      return t('anime.watch.ctaWatchNow');
  }
}

function compactActionLabel(
  linkType: WatchLinkType | undefined,
  t: ReturnType<typeof useT>
): string {
  switch (linkType) {
    case 'play':
      return t('anime.watch.shortPlay');
    case 'playlist':
      return t('anime.watch.shortPlaylist');
    default:
      return t('anime.watch.shortOpen');
  }
}

function accessBadgeForOption(
  opt: WatchOption,
  t: ReturnType<typeof useT>
): { label: string; accent: boolean; success: boolean } | null {
  if (opt.isUpcoming)
    return { label: t('anime.watch.badgeUpcoming'), accent: false, success: false };
  if (opt.isPrimary && opt.isSubscribed) {
    return { label: t('anime.watch.badgePrimarySubscribed'), accent: true, success: false };
  }
  if (opt.isSubscribed) {
    return { label: t('anime.watch.badgeSubscribed'), accent: true, success: false };
  }
  if (opt.access === 'free') {
    return { label: t('anime.watch.badgeFree'), accent: false, success: true };
  }
  if (opt.access === 'freemium') {
    return { label: t('anime.watch.badgeFreemium'), accent: false, success: true };
  }
  if (opt.access === 'subscription') {
    return { label: t('anime.watch.badgeSubscription'), accent: false, success: false };
  }
  if (opt.access === 'paid') {
    return { label: t('anime.watch.badgePaid'), accent: false, success: false };
  }
  return null;
}

const MAX_SECONDARY_VISIBLE = 3;

export function WatchHubSection({
  hub,
  detectingRegion,
  onRefreshRegion,
  onSelectRegion,
  onOpen,
  onInspectLanguages,
  onReportOption,
  onReportMissing,
  onConfigure,
}: Props) {
  const { theme } = useTheme();
  const t = useT();
  const [expanded, setExpanded] = useState(false);

  const visibleOthers = expanded ? hub.others : hub.others.slice(0, MAX_SECONDARY_VISIBLE);
  const hiddenCount = Math.max(0, hub.others.length - visibleOthers.length);

  return (
    <View style={styles.section}>
      {/* Header bar: title + live network region pill + settings */}
      <View style={styles.headerRow}>
        <ThemedText variant="titleLarge" weight="700" style={styles.sectionTitle}>
          {t('anime.detail.watchOnSection')}
        </ThemedText>

        <View style={styles.headerActions}>
          <Pressable
            onPress={() => {
              hapticsBridge.selection();
              onRefreshRegion();
            }}
            accessibilityRole="button"
            accessibilityLabel={t('anime.watch.refreshRegionA11y')}
            style={({ pressed }) => [
              styles.regionPill,
              {
                backgroundColor: theme.background.secondary,
                borderColor: theme.glassBorder,
                opacity: pressed ? 0.78 : 1,
              },
            ]}>
            <Ionicons name="globe-outline" size={13} color={theme.text.secondary} />
            <ThemedText variant="captionSmall" tone="secondary" weight="600">
              {detectingRegion
                ? t('anime.watch.detectingRegion')
                : hub.networkRegion
                  ? formatRegionLabel(hub.networkRegion)
                  : t('anime.watch.regionUnknown')}
            </ThemedText>
            <Ionicons name="refresh" size={11} color={theme.text.tertiary} />
          </Pressable>

          <ThemedIconButton
            variant="ghost"
            size={36}
            accessibilityLabel={t('anime.detail.configureWatchA11y')}
            onPress={onConfigure}
            icon={(color) => <Ionicons name="options-outline" size={18} color={color} />}
          />
        </View>
      </View>

      {/* Multi-region filter strip */}
      {hub.regionTabs.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.regionTabsRow}>
          {hub.regionTabs.map((tab) => {
            const active = hub.activeRegion === tab.code;
            const activeFg = readableTextOn(theme.accent);
            return (
              <Pressable
                key={tab.code}
                onPress={() => {
                  hapticsBridge.selection();
                  setExpanded(false);
                  onSelectRegion(tab.code);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[
                  styles.regionTab,
                  {
                    backgroundColor: active ? theme.accent : theme.background.secondary,
                    borderColor: active ? theme.accent : theme.glassBorder,
                  },
                ]}>
                {tab.isCurrentNetwork ? (
                  <View
                    style={[
                      styles.liveDot,
                      { backgroundColor: active ? activeFg : theme.status.success },
                    ]}
                  />
                ) : null}
                <ThemedText
                  variant="caption"
                  weight={active ? '700' : '600'}
                  style={[styles.tabular, { color: active ? activeFg : theme.text.primary }]}>
                  {`${formatRegionLabel(tab.code)} (${tab.count})`}
                </ThemedText>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Calm factual notice when viewing another region */}
      {hub.isViewingOtherRegion && hub.networkRegion ? (
        <View
          style={[
            styles.regionNotice,
            {
              backgroundColor: withAlpha(theme.accent, 0.1),
              borderColor: withAlpha(theme.accent, 0.25),
            },
          ]}>
          <Ionicons name="information-circle-outline" size={16} color={theme.accent} />
          <ThemedText variant="caption" style={[styles.noticeText, { color: theme.text.primary }]}>
            {t('anime.watch.viewingOtherRegionBanner', {
              current: formatRegionLabel(hub.networkRegion),
              viewing: formatRegionLabel(hub.activeRegion),
            })}
          </ThemedText>
        </View>
      ) : null}

      {/* Hero Watch Card (#1 ranked option) */}
      {hub.primary ? (
        <HeroWatchCard
          option={hub.primary}
          onOpen={() => onOpen(hub.primary!)}
          onInspectLanguages={() => onInspectLanguages(hub.primary!)}
          onReport={() => onReportOption(hub.primary!)}
        />
      ) : null}

      {/* Secondary legal options */}
      {visibleOthers.length > 0 ? (
        <ThemedSurface variant="card" style={styles.secondaryCard}>
          {visibleOthers.map((opt, idx) => (
            <SecondaryWatchRow
              key={`${opt.availabilityId ?? opt.platformId ?? 'u'}:${opt.url}:${idx}`}
              option={opt}
              isLast={idx === visibleOthers.length - 1 && hiddenCount === 0}
              onOpen={() => onOpen(opt)}
              onInspectLanguages={() => onInspectLanguages(opt)}
              onReport={() => onReportOption(opt)}
            />
          ))}
          {hiddenCount > 0 ? (
            <Pressable
              onPress={() => {
                hapticsBridge.selection();
                setExpanded(true);
              }}
              accessibilityRole="button"
              style={styles.expandRow}>
              <ThemedText variant="caption" tone="accent" weight="700">
                {t('anime.watch.showMorePlatforms', { count: hiddenCount })}
              </ThemedText>
              <Ionicons name="chevron-down" size={14} color={theme.accent} />
            </Pressable>
          ) : null}
        </ThemedSurface>
      ) : null}

      {/* Search fallback chips (recessed, clearly labelled) */}
      {hub.searches.length > 0 ? (
        <View style={styles.searchBlock}>
          <ThemedText variant="captionSmall" tone="tertiary" weight="600">
            {t('anime.detail.searchSection')}
          </ThemedText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.searchRow}>
            {hub.searches.map((opt, idx) => (
              <Pressable
                key={`search:${opt.platformId ?? 'u'}:${idx}`}
                onPress={() => onOpen(opt)}
                accessibilityRole="button"
                accessibilityLabel={t('anime.detail.searchPlatformA11y', {
                  platform: opt.displayName,
                })}
                style={({ pressed }) => [
                  styles.searchChip,
                  {
                    backgroundColor: theme.background.secondary,
                    borderColor: theme.glassBorder,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}>
                <PlatformLogo
                  size={18}
                  logoDomain={opt.logoDomain}
                  iconUrl={opt.iconUrl}
                  monogram={opt.monogram}
                  brandColor={opt.color}
                />
                <ThemedText variant="caption" tone="secondary" weight="600">
                  {opt.displayName}
                </ThemedText>
                <Ionicons name="search-outline" size={12} color={theme.text.tertiary} />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* Footer: structured missing-platform report */}
      <Pressable
        onPress={() => {
          hapticsBridge.selection();
          onReportMissing();
        }}
        accessibilityRole="button"
        style={styles.missingFooter}>
        <Ionicons name="add-circle-outline" size={14} color={theme.text.tertiary} />
        <ThemedText variant="captionSmall" tone="tertiary" weight="600">
          {t('anime.watch.reportMissingLink')}
        </ThemedText>
      </Pressable>
    </View>
  );
}

function HeroWatchCard({
  option,
  onOpen,
  onInspectLanguages,
  onReport,
}: {
  option: WatchOption;
  onOpen: () => void;
  onInspectLanguages: () => void;
  onReport: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const badge = accessBadgeForOption(option, t);
  const langSummary = summarizeLanguages(option.languages, t);
  const windowPill = formatWindowPill(option, t);
  const hasLanguages = Boolean(
    option.languages &&
    (Object.keys(option.languages.audio).length > 0 ||
      Object.keys(option.languages.subtitles).length > 0)
  );

  return (
    <ThemedSurface
      variant="card"
      style={[
        styles.heroCard,
        {
          borderColor: withAlpha(option.color, 0.38),
          borderLeftColor: option.color,
          borderLeftWidth: 3,
        },
      ]}>
      {/* Top: Logo + Title + Single status pill */}
      <View style={styles.heroTop}>
        <PlatformLogo
          size={40}
          logoDomain={option.logoDomain}
          iconUrl={option.iconUrl}
          monogram={option.monogram}
          brandColor={option.color}
        />
        <View style={styles.heroTitleCol}>
          <ThemedText variant="titleMedium" weight="700" numberOfLines={1}>
            {option.publisherLabel
              ? `${option.displayName} · ${option.publisherLabel}`
              : option.displayName}
          </ThemedText>
          {option.source === 'curated' && option.verifiedAt ? (
            <ThemedText variant="captionSmall" tone="tertiary">
              {t('anime.watch.officialVerified')}
            </ThemedText>
          ) : null}
        </View>
        {badge ? (
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: badge.accent
                  ? withAlpha(theme.accent, 0.16)
                  : badge.success
                    ? withAlpha(theme.status.success, 0.16)
                    : theme.background.tertiary,
              },
            ]}>
            <ThemedText
              variant="captionSmall"
              weight="700"
              style={{
                color: badge.accent
                  ? theme.accent
                  : badge.success
                    ? theme.status.success
                    : theme.text.secondary,
              }}>
              {badge.label}
            </ThemedText>
          </View>
        ) : null}
      </View>

      {/* Middle: Scannable micro-metadata (Language pill + Window/Expiry pill) */}
      {langSummary || windowPill || hasLanguages ? (
        <View style={styles.metaRow}>
          {langSummary || hasLanguages ? (
            <Pressable
              onPress={() => {
                hapticsBridge.selection();
                onInspectLanguages();
              }}
              accessibilityRole="button"
              accessibilityLabel={t('anime.watch.openLanguageMatrixA11y')}
              style={({ pressed }) => [
                styles.metaPill,
                {
                  backgroundColor: theme.background.tertiary,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}>
              <Ionicons name="language-outline" size={13} color={theme.text.secondary} />
              <ThemedText variant="captionSmall" tone="primary" weight="600">
                {langSummary ?? t('anime.watch.viewLanguages')}
              </ThemedText>
              <Ionicons name="chevron-down" size={12} color={theme.text.tertiary} />
            </Pressable>
          ) : null}

          {windowPill ? (
            <View
              style={[
                styles.metaPill,
                {
                  backgroundColor: windowPill.urgent
                    ? withAlpha(theme.status.warning, 0.16)
                    : theme.background.tertiary,
                },
              ]}>
              <Ionicons
                name="time-outline"
                size={13}
                color={windowPill.urgent ? theme.status.warning : theme.text.secondary}
              />
              <ThemedText
                variant="captionSmall"
                weight="600"
                style={[
                  styles.tabular,
                  { color: windowPill.urgent ? theme.status.warning : theme.text.secondary },
                ]}>
                {windowPill.text}
              </ThemedText>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Bottom: Primary CTA + Report menu */}
      <View style={styles.heroActionRow}>
        <View style={styles.heroCtaWrap}>
          <ThemedButton
            fullWidth
            size="md"
            label={actionLabelForLinkType(option.linkType, t)}
            onPress={onOpen}
            icon={
              <Ionicons
                name={option.linkType === 'playlist' ? 'list' : 'play'}
                size={16}
                color={readableTextOn(theme.accent)}
              />
            }
          />
        </View>
        <ThemedIconButton
          variant="glass"
          accessibilityLabel={t('anime.watch.reportSourceA11y')}
          onPress={onReport}
          icon={(color) => <Ionicons name="ellipsis-horizontal" size={18} color={color} />}
        />
      </View>
    </ThemedSurface>
  );
}

function SecondaryWatchRow({
  option,
  isLast,
  onOpen,
  onInspectLanguages,
  onReport,
}: {
  option: WatchOption;
  isLast: boolean;
  onOpen: () => void;
  onInspectLanguages: () => void;
  onReport: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const badge = accessBadgeForOption(option, t);
  const langSummary = summarizeLanguages(option.languages, t);
  const metaParts = [badge?.label, langSummary].filter(Boolean);
  const hasLanguages = Boolean(
    option.languages &&
    (Object.keys(option.languages.audio).length > 0 ||
      Object.keys(option.languages.subtitles).length > 0)
  );

  return (
    <View
      style={[
        styles.secondaryRow,
        !isLast && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.glassBorder,
        },
      ]}>
      <Pressable onPress={hasLanguages ? onInspectLanguages : onOpen} style={styles.secondaryInfo}>
        <PlatformLogo
          size={32}
          logoDomain={option.logoDomain}
          iconUrl={option.iconUrl}
          monogram={option.monogram}
          brandColor={option.color}
        />
        <View style={styles.secondaryTextCol}>
          <ThemedText variant="bodyMedium" weight="600" numberOfLines={1}>
            {option.publisherLabel
              ? `${option.displayName} · ${option.publisherLabel}`
              : option.displayName}
          </ThemedText>
          {metaParts.length > 0 ? (
            <ThemedText variant="captionSmall" tone="secondary" numberOfLines={1}>
              {metaParts.join(' · ')}
            </ThemedText>
          ) : null}
        </View>
      </Pressable>

      <View style={styles.secondaryActions}>
        <ThemedButton
          variant="secondary"
          size="sm"
          label={compactActionLabel(option.linkType, t)}
          onPress={onOpen}
        />
        <ThemedIconButton
          variant="ghost"
          size={36}
          accessibilityLabel={t('anime.watch.reportSourceA11y')}
          onPress={onReport}
          icon={(color) => <Ionicons name="ellipsis-horizontal" size={16} color={color} />}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: Spacing.xl,
    gap: Spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.xs,
  },
  sectionTitle: {
    flex: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  regionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 32,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
    borderWidth: 1,
  },
  regionTabsRow: {
    flexDirection: 'row',
    gap: Spacing.xs,
    paddingVertical: 2,
  },
  regionTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
    borderWidth: 1,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: Radius.full,
  },
  regionNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.chip,
    borderWidth: 1,
  },
  noticeText: {
    flex: 1,
  },
  heroCard: {
    padding: Spacing.md,
    borderRadius: Radius.card,
    gap: Spacing.sm,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  heroTitleCol: {
    flex: 1,
    gap: 2,
  },
  statusPill: {
    paddingHorizontal: Spacing.xs,
    paddingVertical: 4,
    borderRadius: Radius.chip,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 30,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
  },
  heroActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    marginTop: 2,
  },
  heroCtaWrap: {
    flex: 1,
  },
  secondaryCard: {
    borderRadius: Radius.card,
    overflow: 'hidden',
  },
  secondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.sm,
    gap: Spacing.xs,
  },
  secondaryInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: Size.minTouchTarget,
  },
  secondaryTextCol: {
    flex: 1,
    gap: 2,
  },
  secondaryActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  expandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: Size.minTouchTarget,
  },
  searchBlock: {
    gap: Spacing.xs,
    marginTop: Spacing.xxs,
  },
  searchRow: {
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  searchChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.chip,
    borderWidth: 1,
  },
  missingFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 36,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
