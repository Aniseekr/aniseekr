import { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pictogram, readableTextOn, ThemedBottomSheet, ThemedButton, ThemedText } from '../../themed';
import { useTheme } from '../../../context/ThemeContext';
import { useT } from '../../../libs/i18n';
import { hapticsBridge } from '../../../modules/haptics/hapticsBridge';
import { Radius, Spacing } from '../../../constants/DesignSystem';
import {
  COUNTDOWN_SECONDS,
  RESOLUTION_TIERS,
  SILENT_SHUTTER_HELP_TEXT,
  type CameraSettings,
  type CaptureMode,
  type CountdownSeconds,
  type ResolutionTier,
} from '../../../hooks/useCameraSettings';
import type { AspectRatio } from './types';
import type { CameraOrientationMode } from '../../../libs/services/pilgrimage/camera-ui';
import { CAPTURE_MODE_HELP_TEXT_KEY } from '../../../libs/services/pilgrimage/capture-mode-copy';
import { ThemedSwitch } from '../../themed/ThemedSwitch';

const CAPTURE_MODES: CaptureMode[] = ['single', 'burst', 'auto'];
const CAPTURE_MODE_LABEL: Record<CaptureMode, string> = {
  single: 'Single',
  burst: 'Burst',
  auto: 'Auto',
};

const ASPECT_RATIOS: AspectRatio[] = ['16:9', '4:3', '1:1', 'full'];
const ASPECT_LABEL: Record<AspectRatio, string> = {
  '16:9': '16:9',
  '4:3': '4:3',
  '1:1': '1:1',
  full: 'Full',
};

export interface CameraSettingsSheetProps {
  visible: boolean;
  onClose: () => void;
  settings: CameraSettings;
  onSettingsChange: (patch: Partial<CameraSettings>) => void;
  aspect: AspectRatio;
  onAspectChange: (a: AspectRatio) => void;
  captureMode: CaptureMode;
  onCaptureModeChange: (m: CaptureMode) => void;
  orientationMode: CameraOrientationMode;
  onOrientationModeChange: (m: CameraOrientationMode) => void;
  /** Opens the GPS alignment helper; omitted when the spot has no coordinates. */
  onOpenGuide?: () => void;
  /** Opens trace.moe screenshot identification. */
  onOpenIdentify?: () => void;
}

const ORIENTATION_MODES: CameraOrientationMode[] = ['auto', 'landscape'];

const COUNTDOWN_LABEL: Record<CountdownSeconds, string> = {
  0: 'Off',
  3: '3s',
  5: '5s',
  10: '10s',
};

const RESOLUTION_LABEL: Record<ResolutionTier, string> = {
  '4k': '4K',
  '2k': '2K',
};

export default function CameraSettingsSheet({
  visible,
  onClose,
  settings,
  onSettingsChange,
  aspect,
  onAspectChange,
  captureMode,
  onCaptureModeChange,
  orientationMode,
  onOrientationModeChange,
  onOpenGuide,
  onOpenIdentify,
}: CameraSettingsSheetProps) {
  const { theme } = useTheme();
  const t = useT();

  const handleSelect = <K extends keyof CameraSettings>(key: K, value: CameraSettings[K]) => {
    if (settings[key] === value) return;
    hapticsBridge.selection();
    onSettingsChange({ [key]: value } as Partial<CameraSettings>);
  };

  const handleSwitch = <K extends keyof CameraSettings>(key: K, value: boolean) => {
    onSettingsChange({ [key]: value } as Partial<CameraSettings>);
  };

  return (
    <ThemedBottomSheet visible={visible} onClose={onClose} maxHeightPct={0.85}>
      <View style={styles.header}>
        <ThemedText variant="titleLarge" weight="700">
          {t('pilgrimageUi.cameraSettings')}
        </ThemedText>
        <Pressable
          onPress={onClose}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('pilgrimageUi.closeCameraSettings')}
          style={({ pressed }) => [
            styles.closeBtn,
            { borderColor: theme.glassBorder, backgroundColor: theme.background.tertiary },
            pressed && { opacity: 0.7 },
          ]}>
          <Ionicons name="close" size={18} color={theme.text.primary} />
        </Pressable>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>
        <SettingsSection title={t('pilgrimageUi.captureMode')}>
          <SegmentedRow
            options={CAPTURE_MODES.map((m) => ({ value: m, label: CAPTURE_MODE_LABEL[m] }))}
            value={captureMode}
            onSelect={(m) => {
              hapticsBridge.selection();
              onCaptureModeChange(m);
            }}
          />
          <ThemedText variant="caption" tone="secondary">
            {t(CAPTURE_MODE_HELP_TEXT_KEY)}
          </ThemedText>
        </SettingsSection>

        <SettingsSection title={t('pilgrimageUi.camera.orientation')}>
          <SegmentedRow
            options={ORIENTATION_MODES.map((m) => ({
              value: m,
              label: t(`pilgrimageUi.camera.orientationMode.${m}`),
            }))}
            value={orientationMode}
            onSelect={(m) => {
              hapticsBridge.selection();
              onOrientationModeChange(m);
            }}
          />
        </SettingsSection>

        <SettingsSection title={t('pilgrimageUi.aspectRatio')}>
          <SegmentedRow
            options={ASPECT_RATIOS.map((a) => ({ value: a, label: ASPECT_LABEL[a] }))}
            value={aspect}
            onSelect={(a) => {
              hapticsBridge.selection();
              onAspectChange(a);
            }}
          />
        </SettingsSection>

        <SettingsSection title={t('pilgrimageUi.resolution')}>
          <SegmentedRow
            options={RESOLUTION_TIERS.map((t) => ({ value: t, label: RESOLUTION_LABEL[t] }))}
            value={settings.resolutionTier}
            onSelect={(v) => handleSelect('resolutionTier', v)}
          />
          <ThemedText variant="caption" tone="secondary">
            4K keeps the most detail. 2K captures faster and uses less storage.
          </ThemedText>
        </SettingsSection>

        <SettingsSection title={t('pilgrimageUi.selfTimer')}>
          <SegmentedRow
            options={COUNTDOWN_SECONDS.map((s) => ({ value: s, label: COUNTDOWN_LABEL[s] }))}
            value={settings.countdownSeconds}
            onSelect={(v) => handleSelect('countdownSeconds', v)}
          />
        </SettingsSection>

        <SwitchRow
          label={t('pilgrimageUi.silentShutter')}
          description={SILENT_SHUTTER_HELP_TEXT}
          value={settings.mute}
          onValueChange={(v) => handleSwitch('mute', v)}
        />
        <SwitchRow
          label={t('pilgrimageUi.mirrorFrontCamera')}
          description={t('pilgrimageUi.flipSelfiePreviewHorizontally')}
          value={settings.mirror}
          onValueChange={(v) => handleSwitch('mirror', v)}
        />
        <SwitchRow
          label={t('pilgrimageUi.animateShutter')}
          description={t('pilgrimageUi.showTheShutterPulseOn')}
          value={settings.animateShutter}
          onValueChange={(v) => handleSwitch('animateShutter', v)}
        />
        <SwitchRow
          label={t('pilgrimageUi.autoCaptureWhenAligned')}
          description={t('pilgrimageUi.fireShutterAutomaticallyAt95')}
          value={settings.autoCapture}
          onValueChange={(v) => handleSwitch('autoCapture', v)}
        />
        {onOpenGuide ? (
          <ThemedButton
            variant="secondary"
            fullWidth
            label={t('pilgrimageUi.openFramingGuide')}
            icon={<Pictogram name="compass" size={20} ink={theme.text.primary} accent={theme.accent} />}
            onPress={() => {
              onClose();
              onOpenGuide();
            }}
          />
        ) : null}
        {onOpenIdentify ? (
          <ThemedButton
            variant="secondary"
            fullWidth
            label={t('pilgrimageUi.camera.identifyScreenshot')}
            icon={<Pictogram name="identify" size={20} ink={theme.text.primary} accent={theme.accent} />}
            onPress={onOpenIdentify}
          />
        ) : null}
      </ScrollView>
    </ThemedBottomSheet>
  );
}

interface SettingsSectionProps {
  title: string;
  children: ReactNode;
}

function SettingsSection({ title, children }: SettingsSectionProps) {
  return (
    <View style={styles.section}>
      <ThemedText variant="titleSmall" weight="600" tone="secondary" style={styles.sectionLabel}>
        {title}
      </ThemedText>
      {children}
    </View>
  );
}

interface SegmentedRowProps<T extends string | number> {
  options: { value: T; label: string }[];
  value: T;
  onSelect: (next: T) => void;
}

function SegmentedRow<T extends string | number>({
  options,
  value,
  onSelect,
}: SegmentedRowProps<T>) {
  const { theme } = useTheme();
  return (
    <View style={styles.segmentedRow}>
      {options.map((opt) => (
        <Segment
          key={String(opt.value)}
          label={opt.label}
          active={opt.value === value}
          onPress={() => onSelect(opt.value)}
          accent={theme.accent}
          borderColor={theme.glassBorder}
          surfaceColor={theme.background.tertiary}
          textColor={theme.text.primary}
        />
      ))}
    </View>
  );
}

interface SegmentProps {
  label: string;
  active: boolean;
  onPress: () => void;
  accent: string;
  borderColor: string;
  surfaceColor: string;
  textColor: string;
}

function Segment({
  label,
  active,
  onPress,
  accent,
  borderColor,
  surfaceColor,
  textColor,
}: SegmentProps) {
  const onAccent = readableTextOn(accent);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [
        styles.segment,
        {
          borderColor: active ? accent : borderColor,
          backgroundColor: active ? accent : surfaceColor,
          opacity: pressed ? 0.85 : 1,
        },
      ]}>
      <ThemedText variant="bodySmall" weight="600" style={{ color: active ? onAccent : textColor }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

interface SwitchRowProps {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
}

function SwitchRow({ label, description, value, onValueChange }: SwitchRowProps) {
  const { theme } = useTheme();
  return (
    <View style={[styles.switchRow, { borderTopColor: theme.glassBorder }]}>
      <View style={styles.switchText}>
        <ThemedText variant="bodyMedium" weight="600">
          {label}
        </ThemedText>
        {description ? (
          <ThemedText variant="caption" tone="secondary">
            {description}
          </ThemedText>
        ) : null}
      </View>
      <ThemedSwitch value={value} onValueChange={onValueChange} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  // `flexShrink: 1` lets the ScrollView collapse to whatever space remains
  // inside the sheet's `maxHeight: '85%'` cap so its content actually scrolls
  // instead of being clipped by the sheet's `overflow: 'hidden'`. Without it
  // the first SwitchRow ("Silent shutter") fell off the bottom on shorter
  // screens (and any time the sheet opened in landscape).
  scroll: {
    flexShrink: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: Radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.lg,
  },
  section: {
    marginBottom: Spacing.lg,
    gap: Spacing.sm,
  },
  sectionLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  segmentedRow: {
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  segment: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexGrow: 1,
    flexBasis: 0,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 56,
    gap: Spacing.md,
    paddingVertical: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  switchText: {
    flex: 1,
    gap: 2,
  },
});
