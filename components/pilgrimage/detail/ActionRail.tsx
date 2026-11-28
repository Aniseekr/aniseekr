// A row of labelled actions (pictogram + one word), so nothing common hides
// behind a menu and no icon has to be guessed. Used under the work header
// (album, walk, offline, share) and on the picked spot's card (save, frame,
// identify, details).
import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Size, Spacing, Typography } from '../../../constants/DesignSystem';
import type { ThemePalette } from '../../../context/ThemeContext';
import { useActiveTrack } from '../../../hooks/useTrackRecording';
import { useT } from '../../../libs/i18n';
import { WALK_RECORDING_SUPPORTED } from '../../../libs/services/pilgrimage/track/track-recorder';
import type { PilgrimageWork } from '../../../libs/services/pilgrimage/types';
import { Pictogram, ThemedButton, ThemedText, type PictogramName } from '../../themed';
import { PaywallSheet } from '../../subscription/PaywallSheet';
import { useOfflinePackItem } from './OfflinePackRow';
import { useWorkShortcuts } from '../../../hooks/useWorkShortcuts';
import { getPilgrimageAnimeTitles } from '../../../libs/services/pilgrimage/pilgrimage-localization';
import { isWorkPinned, toggleWorkPin } from '../../../libs/services/pilgrimage/work-shortcuts';

export interface RailAction {
  key: string;
  icon: PictogramName;
  /** One word under/next to the icon. */
  label: string;
  /** Full sentence for screen readers when the word is not enough. */
  a11y?: string;
  /** The action is on (saved, recording): ink takes the accent. */
  active?: boolean;
  /** Small "Pro" tag after the word. */
  pro?: boolean;
  onPress: () => void;
}

interface ActionRailProps {
  actions: readonly RailAction[];
  themeColor: string;
  theme: ThemePalette;
}

function ActionRailImpl({ actions, themeColor, theme }: ActionRailProps) {
  const t = useT();
  const proLabel = t('pilgrimage.offlinePack.proBadge');
  return (
    <View style={styles.rail}>
      {actions.map((action) => (
        <View key={action.key} style={styles.item}>
          <ThemedButton
            variant="ghost"
            // sm spacing so five labels fit; minHeight lifts the target to 44pt.
            size="sm"
            fullWidth
            haptic="selection"
            label={action.label}
            accessibilityLabel={action.a11y ?? action.label}
            icon={
              <Pictogram
                name={action.icon}
                size={22}
                ink={action.active ? themeColor : theme.text.primary}
                accent={themeColor}
                // On: accent line without the block (accent on accent merges).
                plain={action.active}
              />
            }
            iconRight={
              action.pro ? (
                <ThemedText variant="captionSmall" weight="800" style={{ color: themeColor }}>
                  {proLabel}
                </ThemedText>
              ) : undefined
            }
            textStyle={[
              Typography.titleSmall,
              { color: action.active ? themeColor : theme.text.primary },
            ]}
            onPress={action.onPress}
            style={styles.button}
          />
        </View>
      ))}
    </View>
  );
}

export const ActionRail = memo(ActionRailImpl);

/** The work's own actions under its header: pin, album, walk recording, offline pack, share. */
export function WorkActionRail({
  anime,
  themeColor,
  theme,
  posterUri,
  onOpenAlbum,
  onShare,
}: {
  anime: PilgrimageWork | null;
  themeColor: string;
  theme: ThemePalette;
  /** Poster shown on the work header; the pin keeps it for the home rail. */
  posterUri: string;
  onOpenAlbum: () => void;
  onShare: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const activeTrack = useActiveTrack();
  const [paywallVisible, setPaywallVisible] = useState(false);
  const pack = useOfflinePackItem(anime, () => setPaywallVisible(true));
  const shortcuts = useWorkShortcuts();
  const pinned = anime ? isWorkPinned(shortcuts, anime.key) : false;

  const actions: RailAction[] = [];
  if (anime) {
    // First: the pin is what brings this work back to the home without a search.
    actions.push({
      key: 'pin',
      icon: 'pin',
      label: t(pinned ? 'pilgrimage.detail.rail.pinned' : 'pilgrimage.detail.rail.pin'),
      a11y: t(pinned ? 'pilgrimage.detail.rail.unpinA11y' : 'pilgrimage.detail.rail.pinA11y'),
      active: pinned,
      onPress: () =>
        toggleWorkPin({
          key: anime.key,
          title: getPilgrimageAnimeTitles(anime).primary,
          ...(posterUri ? { poster: posterUri } : {}),
        }),
    });
  }
  actions.push(
    {
      key: 'album',
      icon: 'album',
      label: t('pilgrimage.detail.rail.album'),
      a11y: t('pilgrimage.detail.openAlbumA11y'),
      onPress: onOpenAlbum,
    }
  );
  if (WALK_RECORDING_SUPPORTED) {
    actions.push({
      key: 'track',
      icon: 'track',
      label: t(activeTrack ? 'pilgrimage.detail.rail.trackRecording' : 'pilgrimage.detail.rail.track'),
      a11y: t('pilgrimage.track.openA11y'),
      active: activeTrack !== null,
      onPress: () => router.push('/pilgrimage/track'),
    });
  }
  if (pack) {
    actions.push({
      key: 'pack',
      icon: 'pack',
      label: pack.short,
      a11y: [pack.label, pack.detail].filter(Boolean).join(', '),
      active: pack.saved,
      pro: pack.pro,
      onPress: pack.onPress ?? (() => undefined),
    });
  }
  actions.push({
    key: 'share',
    icon: 'share',
    label: t('pilgrimage.detail.rail.share'),
    a11y: t('pilgrimage.detail.shareA11y'),
    onPress: onShare,
  });

  return (
    <>
      <ActionRail actions={actions} themeColor={themeColor} theme={theme} />
      <PaywallSheet visible={paywallVisible} onClose={() => setPaywallVisible(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  rail: { flexDirection: 'row', gap: Spacing.xxs },
  item: { flex: 1, minWidth: 0 },
  button: { paddingHorizontal: 2, minHeight: Size.minTouchTarget },
});
