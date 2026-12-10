/**
 * Steam-style audio & subtitle support matrix for a single WatchOption.
 *
 * Clearly distinguishes three honest states (CLAUDE.md Rule 8):
 *   - supported   → ✓ (accent / success)
 *   - unsupported → — (muted)
 *   - unknown     → ? (tertiary)
 */

import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT, useUiLanguage } from '../../libs/i18n';
import type { WatchOption } from '../../libs/services/streaming/streaming-resolver';
import {
  formatPublisherLabel,
  formatRegionLabel,
  type LanguageStatus,
} from '../../libs/services/streaming/watch-availability';
import {
  ThemedBottomSheet,
  ThemedIconButton,
  ThemedSurface,
  ThemedText,
  withAlpha,
} from '../themed';
import { PlatformLogo } from './PlatformLogo';

interface Props {
  option: WatchOption | null;
  activeRegion?: string;
  onClose: () => void;
  onReportLanguage: (option: WatchOption) => void;
}

const LANG_ORDER = ['zh-Hant', 'zh-Hans', 'ja', 'en', 'ko', 'th', 'id', 'vi'];

const LANG_LABELS: Record<string, string> = {
  'zh-Hant': '繁體中文',
  'zh-Hans': '簡體中文',
  ja: '日本語',
  en: 'English',
  ko: '한국어',
  th: 'ไทย',
  id: 'Bahasa Indonesia',
  vi: 'Tiếng Việt',
};

function labelForLang(code: string): string {
  return LANG_LABELS[code] ?? code;
}

function formatVerifiedDate(iso: string | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}/${m}/${day}`;
}

export function WatchLanguageSheet({ option, activeRegion, onClose, onReportLanguage }: Props) {
  const { theme } = useTheme();
  const t = useT();
  const locale = useUiLanguage();

  const rows = useMemo(() => {
    if (!option?.languages) return [];
    const { audio, subtitles } = option.languages;
    const keys = new Set<string>([...Object.keys(audio), ...Object.keys(subtitles)]);
    return Array.from(keys)
      .sort((a, b) => {
        const ia = LANG_ORDER.indexOf(a);
        const ib = LANG_ORDER.indexOf(b);
        if (ia !== -1 || ib !== -1) {
          return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        }
        return a.localeCompare(b);
      })
      .map((code) => ({
        code,
        label: labelForLang(code),
        audio: (audio[code] ?? 'unknown') as LanguageStatus,
        subtitle: (subtitles[code] ?? 'unknown') as LanguageStatus,
      }));
  }, [option]);

  const verifiedDate = formatVerifiedDate(option?.verifiedAt);

  return (
    <ThemedBottomSheet visible={option !== null} onClose={onClose} maxHeightPct={0.78}>
      {option ? (
        <>
          <View style={styles.header}>
            <PlatformLogo
              size={36}
              logoDomain={option.logoDomain}
              iconUrl={option.iconUrl}
              monogram={option.monogram}
              brandColor={option.color}
            />
            <View style={styles.headerText}>
              <ThemedText variant="titleLarge" numberOfLines={1}>
                {formatPublisherLabel(option.publisherId, locale)
                  ? `${option.displayName} · ${formatPublisherLabel(option.publisherId, locale)}`
                  : option.displayName}
              </ThemedText>
              <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
                {activeRegion && activeRegion !== 'ALL'
                  ? `${formatRegionLabel(activeRegion, locale)}${verifiedDate ? ` · ${t('anime.watch.verifiedOn', { date: verifiedDate })}` : ''}`
                  : verifiedDate
                    ? t('anime.watch.verifiedOn', { date: verifiedDate })
                    : t('anime.watch.languageMatrixTitle')}
              </ThemedText>
            </View>
            <ThemedIconButton
              variant="ghost"
              accessibilityLabel={t('common.close')}
              onPress={onClose}
              icon={(color) => <Ionicons name="close" size={20} color={color} />}
            />
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            <ThemedSurface variant="card" style={styles.tableCard}>
              <View style={[styles.tableHeader, { borderBottomColor: theme.glassBorder }]}>
                <ThemedText variant="caption" tone="secondary" weight="700" style={styles.colLang}>
                  {t('anime.watch.langColLanguage')}
                </ThemedText>
                <ThemedText
                  variant="caption"
                  tone="secondary"
                  weight="700"
                  style={styles.colStatus}>
                  {t('anime.watch.langColAudio')}
                </ThemedText>
                <ThemedText
                  variant="caption"
                  tone="secondary"
                  weight="700"
                  style={styles.colStatus}>
                  {t('anime.watch.langColSubtitle')}
                </ThemedText>
              </View>

              {rows.length > 0 ? (
                rows.map((row, idx) => (
                  <View
                    key={row.code}
                    style={[
                      styles.tableRow,
                      idx < rows.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.glassBorder,
                      },
                    ]}>
                    <ThemedText variant="bodyMedium" style={styles.colLang}>
                      {row.label}
                    </ThemedText>
                    <View style={styles.colStatusCell}>
                      <StatusGlyph status={row.audio} />
                    </View>
                    <View style={styles.colStatusCell}>
                      <StatusGlyph status={row.subtitle} />
                    </View>
                  </View>
                ))
              ) : (
                <View style={styles.emptyRow}>
                  <ThemedText variant="bodySmall" tone="secondary">
                    {t('anime.watch.languageUnknown')}
                  </ThemedText>
                </View>
              )}
            </ThemedSurface>

            <View style={styles.legendRow}>
              <View style={styles.legendItem}>
                <Ionicons name="checkmark" size={14} color={theme.status.success} />
                <ThemedText variant="caption" tone="secondary">
                  {t('anime.watch.langSupported')}
                </ThemedText>
              </View>
              <View style={styles.legendItem}>
                <ThemedText variant="caption" tone="tertiary" weight="700">
                  —
                </ThemedText>
                <ThemedText variant="caption" tone="secondary">
                  {t('anime.watch.langUnsupported')}
                </ThemedText>
              </View>
              <View style={styles.legendItem}>
                <ThemedText variant="caption" tone="tertiary" weight="700">
                  ?
                </ThemedText>
                <ThemedText variant="caption" tone="secondary">
                  {t('anime.watch.langUnverified')}
                </ThemedText>
              </View>
            </View>

            <Pressable
              onPress={() => {
                onClose();
                onReportLanguage(option);
              }}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.reportLink,
                {
                  backgroundColor: pressed ? withAlpha(theme.text.primary, 0.08) : 'transparent',
                },
              ]}>
              <Ionicons name="flag-outline" size={15} color={theme.text.secondary} />
              <ThemedText variant="caption" tone="secondary" weight="600">
                {t('anime.watch.reportLanguageIssue')}
              </ThemedText>
            </Pressable>
          </ScrollView>
        </>
      ) : null}
    </ThemedBottomSheet>
  );
}

function StatusGlyph({ status }: { status: LanguageStatus }) {
  const { theme } = useTheme();
  if (status === 'supported') {
    return (
      <View style={[styles.checkBadge, { backgroundColor: withAlpha(theme.status.success, 0.16) }]}>
        <Ionicons name="checkmark" size={14} color={theme.status.success} />
      </View>
    );
  }
  if (status === 'unsupported') {
    return (
      <ThemedText variant="bodySmall" tone="tertiary" weight="600">
        —
      </ThemedText>
    );
  }
  return (
    <ThemedText variant="caption" tone="tertiary" weight="600">
      ?
    </ThemedText>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  body: {
    gap: Spacing.md,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.lg,
  },
  tableCard: {
    borderRadius: Radius.card,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    minHeight: 44,
  },
  colLang: {
    flex: 1,
  },
  colStatus: {
    width: 64,
    textAlign: 'center',
  },
  colStatusCell: {
    width: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadge: {
    width: 24,
    height: 24,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyRow: {
    padding: Spacing.md,
    alignItems: 'center',
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  reportLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xs,
    minHeight: Size.minTouchTarget,
    borderRadius: Radius.sm,
  },
});
