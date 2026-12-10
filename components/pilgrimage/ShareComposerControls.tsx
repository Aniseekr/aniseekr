// Composer controls extracted from the share screen so it stays under ~700
// lines. State still lives on the share screen — this component just renders
// chips/inputs and routes user intent back via callbacks. Implements Track A
// of the composer pipeline plan (2026-05-26-composer-pipeline.md): #1
// background color, #2 image-pair swap, #3 text watermark, #6 export
// resolution.

import { useCallback, useMemo } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import Slider from '@react-native-community/slider';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ThemedText, readableTextOn } from '../themed';
import { useT, type TranslationKey } from '../../libs/i18n';
import type { ThemePalette } from '../../context/ThemeContext';
import { Radius, Spacing } from '../../constants/DesignSystem';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import {
  EXPORT_RESOLUTIONS,
  WATERMARK_FONTS,
  WATERMARK_MAX_LENGTH,
  WATERMARK_POSITIONS,
  type ExportResolution,
  type WatermarkFontId,
  type WatermarkPosition,
} from '../../libs/services/pilgrimage/share-composer';
import { FILTER_PRESETS, type FilterPresetId } from '../../libs/services/pilgrimage/share-filters';
import { ThemedSwitch } from '../themed/ThemedSwitch';
import { ProBadge } from '../subscription/ProBadge';

// Watermark ink swatches. `null` means "auto" — derive from canvas contrast.
// `label` holds a TranslationKey resolved via t() at render (ids/hex unchanged).
const WATERMARK_COLORS: { id: string; hex: string | null; label: TranslationKey }[] = [
  { id: 'auto', hex: null, label: 'commonUi.auto' },
  { id: 'white', hex: '#FFFFFF', label: 'pilgrimageUi.white' },
  { id: 'black', hex: '#0E0A06', label: 'pilgrimageUi.black' },
  { id: 'gold', hex: '#FFB44C', label: 'pilgrimageUi.gold' },
  { id: 'red', hex: '#FF4F5E', label: 'pilgrimageUi.red' },
  { id: 'sky', hex: '#4FB6FF', label: 'pilgrimageUi.sky' },
  { id: 'lime', hex: '#9BE34A', label: 'pilgrimageUi.lime' },
  { id: 'magenta', hex: '#FF4F8F', label: 'pilgrimageUi.magenta' },
];

// Curated palette: keeps callers from having to know hex codes. The first
// entry is "reset to template default"; the rest cover warm/cool/neutral so
// users find a fit for any template without a colour wheel.
const BG_SWATCHES: { id: string; hex: string | null; label: TranslationKey }[] = [
  { id: 'reset', hex: null, label: 'common.reset' },
  { id: 'beige', hex: '#F5F1E8', label: 'pilgrimageUi.beige' },
  { id: 'white', hex: '#FFFFFF', label: 'pilgrimageUi.white' },
  { id: 'black', hex: '#0E0A06', label: 'pilgrimageUi.black' },
  { id: 'cream', hex: '#FFF5E1', label: 'pilgrimageUi.cream' },
  { id: 'yellow', hex: '#FFE45C', label: 'pilgrimageUi.yellow' },
  { id: 'peach', hex: '#FFCFA8', label: 'pilgrimageUi.peach' },
  { id: 'pink', hex: '#FFB6D5', label: 'pilgrimageUi.pink' },
  { id: 'sky', hex: '#B6D9FF', label: 'pilgrimageUi.sky' },
  { id: 'mint', hex: '#B6FFD9', label: 'pilgrimageUi.mint' },
  { id: 'lavender', hex: '#D9B6FF', label: 'pilgrimageUi.lavender' },
  { id: 'navy', hex: '#1B2840', label: 'pilgrimageUi.navy' },
];

export type ShareComposerControlsProps = {
  theme: ThemePalette;
  accent: string;
  swapOrder: boolean;
  onSwapOrderChange: (next: boolean) => void;
  customBg: string | null;
  onCustomBgChange: (next: string | null) => void;
  watermarkInput: string;
  onWatermarkInputChange: (next: string) => void;
  watermarkPosition: WatermarkPosition;
  onWatermarkPositionChange: (next: WatermarkPosition) => void;
  watermarkOpacity: number;
  onWatermarkOpacityChange: (next: number) => void;
  watermarkColor: string | null;
  onWatermarkColorChange: (next: string | null) => void;
  watermarkFont: WatermarkFontId;
  onWatermarkFontChange: (next: WatermarkFontId) => void;
  exportResolution: ExportResolution;
  onExportResolutionChange: (next: ExportResolution) => void;
  /** Gates the Pro-only resolutions (`full`). */
  isPro: boolean;
  /** A locked Pro option was tapped — the caller shows the paywall. */
  onProLocked: () => void;
  filterPreset: FilterPresetId;
  onFilterPresetChange: (next: FilterPresetId) => void;
  filterIntensity: number;
  onFilterIntensityChange: (next: number) => void;
  onOpenCrop: () => void;
  cropApplied: boolean;
  // Track C — smart adjustments.
  autoMatchEnabled: boolean;
  autoMatchLoading: boolean;
  autoMatchAvailable: boolean;
  onAutoMatchChange: (next: boolean) => void;
  autoWarpEnabled: boolean;
  autoWarpAvailable: boolean;
  onAutoWarpChange: (next: boolean) => void;
  manualWarpApplied: boolean;
  onOpenManualWarp: () => void;
  onResetManualWarp: () => void;
};

const POSITION_LABELS: Record<WatermarkPosition, string> = {
  topLeft: '↖︎',
  topRight: '↗︎',
  bottomLeft: '↙︎',
  bottomRight: '↘︎',
  center: '⊙',
};

export function ShareComposerControls(props: ShareComposerControlsProps) {
  const {
    theme,
    accent,
    swapOrder,
    onSwapOrderChange,
    customBg,
    onCustomBgChange,
    watermarkInput,
    onWatermarkInputChange,
    watermarkPosition,
    onWatermarkPositionChange,
    watermarkOpacity,
    onWatermarkOpacityChange,
    watermarkColor,
    onWatermarkColorChange,
    watermarkFont,
    onWatermarkFontChange,
    exportResolution,
    onExportResolutionChange,
    isPro,
    onProLocked,
    filterPreset,
    onFilterPresetChange,
    filterIntensity,
    onFilterIntensityChange,
    onOpenCrop,
    cropApplied,
    autoMatchEnabled,
    autoMatchLoading,
    autoMatchAvailable,
    onAutoMatchChange,
    autoWarpEnabled,
    autoWarpAvailable,
    onAutoWarpChange,
    manualWarpApplied,
    onOpenManualWarp,
    onResetManualWarp,
  } = props;
  const t = useT();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const accentFg = readableTextOn(accent);

  const handleSwap = useCallback(() => {
    hapticsBridge.selection();
    onSwapOrderChange(!swapOrder);
  }, [swapOrder, onSwapOrderChange]);

  const handlePickColor = useCallback(
    (hex: string | null) => {
      hapticsBridge.selection();
      onCustomBgChange(hex);
    },
    [onCustomBgChange]
  );

  return (
    <View style={styles.root}>
      {/* --- Order swap + Resolution row --- */}
      <View style={styles.row}>
        <Pressable
          onPress={handleSwap}
          accessibilityRole="button"
          accessibilityLabel={t('pilgrimage.share.a11y.swapOrder')}
          accessibilityState={{ selected: swapOrder }}
          style={({ pressed }) => [
            styles.swapChip,
            {
              backgroundColor: swapOrder ? accent : theme.background.secondary,
              borderColor: swapOrder ? accent : theme.glassBorder,
              opacity: pressed ? 0.85 : 1,
            },
          ]}>
          <Ionicons
            name="swap-horizontal"
            size={16}
            color={swapOrder ? accentFg : theme.text.primary}
          />
          <ThemedText
            variant="captionSmall"
            weight="700"
            style={{ color: swapOrder ? accentFg : theme.text.primary }}>
            {swapOrder ? t('pilgrimage.share.realFirst') : t('pilgrimage.share.animeFirst')}
          </ThemedText>
        </Pressable>

        <View style={styles.resGroup}>
          {EXPORT_RESOLUTIONS.map((r) => {
            const active = r.id === exportResolution;
            const locked = r.pro && !isPro;
            const label = r.id === 'full' ? t('pilgrimage.share.fullRes') : r.label;
            return (
              <Pressable
                key={r.id}
                onPress={() => {
                  hapticsBridge.selection();
                  if (locked) onProLocked();
                  else onExportResolutionChange(r.id);
                }}
                accessibilityRole="button"
                accessibilityLabel={t('pilgrimage.share.a11y.export', {
                  label,
                  hint: t(`pilgrimage.share.exportHint.${r.id}`),
                })}
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.resChip,
                  {
                    backgroundColor: active ? accent : theme.background.secondary,
                    borderColor: active ? accent : theme.glassBorder,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}>
                <ThemedText
                  variant="captionSmall"
                  weight="700"
                  style={{ color: active ? accentFg : theme.text.primary }}>
                  {label}
                </ThemedText>
                {r.pro ? <ProBadge locked={locked} color={active ? accentFg : undefined} /> : null}
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* --- Filter presets + Crop chip --- */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="color-filter-outline" size={14} color={theme.text.secondary} />
          <ThemedText variant="captionSmall" tone="secondary" weight="600">
            {t('pilgrimage.share.filter')}
          </ThemedText>
          <Pressable
            onPress={() => {
              hapticsBridge.tap();
              onOpenCrop();
            }}
            accessibilityRole="button"
            accessibilityLabel={t('pilgrimage.share.a11y.cropPhoto')}
            style={({ pressed }) => [
              styles.cropChip,
              {
                backgroundColor: cropApplied ? accent : theme.background.tertiary,
                borderColor: cropApplied ? accent : theme.glassBorder,
                opacity: pressed ? 0.85 : 1,
                marginLeft: 'auto',
              },
            ]}>
            <Ionicons name="crop" size={13} color={cropApplied ? accentFg : theme.text.primary} />
            <ThemedText
              variant="captionSmall"
              weight="700"
              style={{ color: cropApplied ? accentFg : theme.text.primary }}>
              {cropApplied ? t('pilgrimage.share.cropped') : t('pilgrimage.share.crop')}
            </ThemedText>
          </Pressable>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}>
          {FILTER_PRESETS.map((f) => {
            const active = f.id === filterPreset;
            return (
              <Pressable
                key={f.id}
                onPress={() => {
                  hapticsBridge.selection();
                  onFilterPresetChange(f.id);
                }}
                accessibilityRole="button"
                accessibilityLabel={t('pilgrimage.share.a11y.filter', {
                  label: t(`pilgrimage.share.filterName.${f.id}`),
                })}
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.filterChip,
                  {
                    backgroundColor: active ? accent : theme.background.secondary,
                    borderColor: active ? accent : theme.glassBorder,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}>
                <ThemedText
                  variant="captionSmall"
                  weight="700"
                  style={{ color: active ? accentFg : theme.text.primary }}>
                  {t(`pilgrimage.share.filterName.${f.id}`)}
                </ThemedText>
              </Pressable>
            );
          })}
        </ScrollView>
        {filterPreset !== 'none' ? (
          <View style={styles.opacityRow}>
            <ThemedText variant="captionSmall" tone="secondary" weight="600">
              {`${Math.round(filterIntensity * 100)}%`}
            </ThemedText>
            <Slider
              style={styles.slider}
              minimumValue={0}
              maximumValue={1}
              step={0.05}
              value={filterIntensity}
              minimumTrackTintColor={accent}
              maximumTrackTintColor={theme.background.tertiary}
              thumbTintColor={accent}
              onValueChange={onFilterIntensityChange}
            />
          </View>
        ) : null}
      </View>

      {/* --- Smart adjustments (Track C) --- */}
      <View style={styles.smartGroup}>
        <SmartToggle
          theme={theme}
          accent={accent}
          icon="color-wand-outline"
          label={t('pilgrimage.share.autoColorMatch')}
          subtitle={
            !autoMatchAvailable
              ? t('pilgrimage.share.autoColorMatchNeed')
              : autoMatchLoading
                ? t('pilgrimage.share.analysing')
                : t('pilgrimage.share.autoColorMatchDesc')
          }
          value={autoMatchEnabled}
          disabled={!autoMatchAvailable || autoMatchLoading}
          loading={autoMatchLoading}
          onChange={onAutoMatchChange}
        />
        <SmartToggle
          theme={theme}
          accent={accent}
          icon="scan-outline"
          label={t('pilgrimage.share.autoPerspective')}
          subtitle={
            autoWarpAvailable
              ? t('pilgrimage.share.autoPerspectiveDesc')
              : t('pilgrimage.share.autoPerspectiveNoData')
          }
          value={autoWarpEnabled}
          disabled={!autoWarpAvailable}
          loading={false}
          onChange={onAutoWarpChange}
        />
        <View style={[smartStyles.row, { borderBottomColor: 'transparent' }]}>
          <View
            style={[
              smartStyles.icon,
              { backgroundColor: `${accent}26`, borderColor: `${accent}55` },
            ]}>
            <Ionicons name="apps-outline" size={16} color={accent} />
          </View>
          <View style={{ flex: 1 }}>
            <ThemedText variant="bodyMedium" weight="600">
              {t('pilgrimage.share.manualWarp')}
            </ThemedText>
            <ThemedText variant="captionSmall" tone="secondary">
              {manualWarpApplied
                ? t('pilgrimage.share.manualWarpApplied')
                : t('pilgrimage.share.manualWarpHint')}
            </ThemedText>
          </View>
          {manualWarpApplied ? (
            <Pressable
              onPress={() => {
                hapticsBridge.warning();
                onResetManualWarp();
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('pilgrimage.share.a11y.resetWarp')}
              style={({ pressed }) => [
                styles.cropChip,
                {
                  backgroundColor: theme.background.secondary,
                  borderColor: theme.glassBorder,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}>
              <Ionicons name="close" size={13} color={theme.text.primary} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => {
              hapticsBridge.tap();
              onOpenManualWarp();
            }}
            accessibilityRole="button"
            accessibilityLabel={t('pilgrimage.share.a11y.openWarp')}
            style={({ pressed }) => [
              styles.cropChip,
              {
                backgroundColor: accent,
                borderColor: accent,
                opacity: pressed ? 0.85 : 1,
              },
            ]}>
            <ThemedText variant="captionSmall" weight="700" style={{ color: accentFg }}>
              {t('pilgrimage.share.edit')}
            </ThemedText>
          </Pressable>
        </View>
      </View>

      {/* --- Background color swatches --- */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="color-palette-outline" size={14} color={theme.text.secondary} />
          <ThemedText variant="captionSmall" tone="secondary" weight="600">
            {t('pilgrimage.share.background')}
          </ThemedText>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.swatchRow}>
          {BG_SWATCHES.map((s) => {
            const active = s.hex === customBg || (s.hex === null && customBg === null);
            return (
              <Pressable
                key={s.id}
                onPress={() => handlePickColor(s.hex)}
                accessibilityRole="button"
                accessibilityLabel={t('pilgrimage.share.a11y.bgSwatch', { label: t(s.label) })}
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.swatch,
                  {
                    borderColor: active ? accent : theme.glassBorder,
                    borderWidth: active ? 2 : 1,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}>
                {s.hex === null ? (
                  <View style={[styles.swatchFill, { backgroundColor: theme.background.tertiary }]}>
                    <Ionicons name="close" size={16} color={theme.text.secondary} />
                  </View>
                ) : (
                  <View style={[styles.swatchFill, { backgroundColor: s.hex }]} />
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* --- Watermark --- */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="text-outline" size={14} color={theme.text.secondary} />
          <ThemedText variant="captionSmall" tone="secondary" weight="600">
            {t('pilgrimage.share.watermark')}
          </ThemedText>
          <ThemedText
            variant="captionSmall"
            tone="secondary"
            style={{ marginLeft: 'auto', opacity: 0.6 }}>
            {`${watermarkInput.length}/${WATERMARK_MAX_LENGTH}`}
          </ThemedText>
        </View>
        <TextInput
          value={watermarkInput}
          onChangeText={(v) => onWatermarkInputChange(v.slice(0, WATERMARK_MAX_LENGTH))}
          placeholder={t('pilgrimage.share.watermarkPlaceholder')}
          placeholderTextColor={theme.text.tertiary}
          maxLength={WATERMARK_MAX_LENGTH}
          style={[
            styles.input,
            {
              color: theme.text.primary,
              backgroundColor: theme.background.secondary,
              borderColor: theme.glassBorder,
            },
          ]}
        />
        {watermarkInput.trim().length > 0 ? (
          <View style={styles.watermarkAdjustRow}>
            <View style={styles.positionGroup}>
              {WATERMARK_POSITIONS.map((p) => {
                const active = p === watermarkPosition;
                return (
                  <Pressable
                    key={p}
                    onPress={() => {
                      hapticsBridge.selection();
                      onWatermarkPositionChange(p);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('pilgrimage.share.a11y.watermarkPosition', { label: p })}
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.positionChip,
                      {
                        backgroundColor: active ? accent : theme.background.secondary,
                        borderColor: active ? accent : theme.glassBorder,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}>
                    <ThemedText
                      variant="captionSmall"
                      weight="700"
                      style={{ color: active ? accentFg : theme.text.primary }}>
                      {POSITION_LABELS[p]}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.opacityRow}>
              <ThemedText variant="captionSmall" tone="secondary" weight="600">
                {`${Math.round(watermarkOpacity * 100)}%`}
              </ThemedText>
              <Slider
                style={styles.slider}
                minimumValue={0.2}
                maximumValue={1}
                step={0.05}
                value={watermarkOpacity}
                minimumTrackTintColor={accent}
                maximumTrackTintColor={theme.background.tertiary}
                thumbTintColor={accent}
                onValueChange={onWatermarkOpacityChange}
              />
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.fontRow}>
              {WATERMARK_FONTS.map((f) => {
                const active = f.id === watermarkFont;
                return (
                  <Pressable
                    key={f.id}
                    onPress={() => {
                      hapticsBridge.selection();
                      onWatermarkFontChange(f.id);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('pilgrimage.share.a11y.watermarkFont', {
                      label: t(`pilgrimage.share.fontName.${f.id}`),
                    })}
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.fontChip,
                      {
                        backgroundColor: active ? accent : theme.background.secondary,
                        borderColor: active ? accent : theme.glassBorder,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}>
                    <ThemedText
                      variant="captionSmall"
                      weight="700"
                      style={{
                        color: active ? accentFg : theme.text.primary,
                        fontFamily: f.fontFamily,
                        letterSpacing: f.letterSpacing,
                      }}>
                      {t(`pilgrimage.share.fontName.${f.id}`)}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </ScrollView>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.swatchRow}>
              {WATERMARK_COLORS.map((c) => {
                const active =
                  c.hex === watermarkColor || (c.hex === null && watermarkColor === null);
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => {
                      hapticsBridge.selection();
                      onWatermarkColorChange(c.hex);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('pilgrimage.share.a11y.watermarkColor', {
                      label: t(c.label),
                    })}
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.swatch,
                      {
                        borderColor: active ? accent : theme.glassBorder,
                        borderWidth: active ? 2 : 1,
                        width: 28,
                        height: 28,
                        borderRadius: 14,
                        opacity: pressed ? 0.8 : 1,
                      },
                    ]}>
                    {c.hex === null ? (
                      <View
                        style={[styles.swatchFill, { backgroundColor: theme.background.tertiary }]}>
                        <Ionicons name="contrast" size={12} color={theme.text.secondary} />
                      </View>
                    ) : (
                      <View style={[styles.swatchFill, { backgroundColor: c.hex }]} />
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function SmartToggle({
  theme,
  accent,
  icon,
  label,
  subtitle,
  value,
  disabled,
  loading,
  onChange,
}: {
  theme: ThemePalette;
  accent: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  subtitle: string;
  value: boolean;
  disabled: boolean;
  loading: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <View style={[smartStyles.row, { borderBottomColor: theme.glassBorder }]}>
      <View
        style={[
          smartStyles.icon,
          {
            backgroundColor: `${accent}26`,
            borderColor: `${accent}55`,
            opacity: disabled ? 0.5 : 1,
          },
        ]}>
        {loading ? (
          <ActivityIndicator size="small" color={accent} />
        ) : (
          <Ionicons name={icon} size={16} color={accent} />
        )}
      </View>
      <View style={{ flex: 1, opacity: disabled ? 0.5 : 1 }}>
        <ThemedText variant="bodyMedium" weight="600">
          {label}
        </ThemedText>
        <ThemedText variant="captionSmall" tone="secondary">
          {subtitle}
        </ThemedText>
      </View>
      <ThemedSwitch value={value} onValueChange={onChange} disabled={disabled} accent={accent} />
    </View>
  );
}

const smartStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  icon: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
});

function makeStyles(theme: ThemePalette) {
  return StyleSheet.create({
    root: {
      borderRadius: Radius.card,
      borderWidth: 1,
      borderColor: theme.glassBorder,
      backgroundColor: theme.background.secondary,
      padding: Spacing.sm,
      gap: Spacing.sm,
    },
    row: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 8,
    },
    swapChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: Radius.sm,
      borderWidth: 1,
    },
    resGroup: {
      flexDirection: 'row',
      gap: 6,
      marginLeft: 'auto',
    },
    resChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: Radius.sm,
      borderWidth: 1,
    },
    section: {
      gap: 8,
    },
    filterRow: {
      gap: 6,
      paddingRight: 4,
    },
    filterChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: Radius.sm,
      borderWidth: 1,
    },
    cropChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: Radius.sm,
      borderWidth: 1,
    },
    smartGroup: {
      borderRadius: Radius.sm,
      borderWidth: 1,
      borderColor: theme.glassBorder,
      backgroundColor: theme.background.tertiary,
      paddingHorizontal: 8,
    },
    fontRow: {
      gap: 6,
      paddingRight: 4,
    },
    fontChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: Radius.sm,
      borderWidth: 1,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    swatchRow: {
      gap: 8,
      paddingRight: 8,
    },
    swatch: {
      width: 36,
      height: 36,
      borderRadius: 18,
      overflow: 'hidden',
    },
    swatchFill: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    input: {
      borderRadius: Radius.sm,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 10,
      minHeight: 40,
    },
    watermarkAdjustRow: {
      gap: 8,
    },
    positionGroup: {
      flexDirection: 'row',
      gap: 6,
    },
    positionChip: {
      width: 38,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: Radius.sm,
      borderWidth: 1,
    },
    opacityRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    slider: {
      flex: 1,
      height: 28,
    },
  });
}
