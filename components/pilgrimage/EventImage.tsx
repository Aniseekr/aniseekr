import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed';
import { Radius, Spacing } from '@/constants/DesignSystem';
import { useTheme } from '@/context/ThemeContext';
import { useI18n, useT } from '@/libs/i18n';
import { resolveLocalIntelText } from '@/libs/services/pilgrimage/local-intel/local-intel-localization';
import type { LocalityEventImage } from '@/libs/services/pilgrimage/local-intel/types';

import { SpotImage } from './SpotImage';

/**
 * Event photo with its licence attribution kept to one quiet line:
 * "Author / Site · CC BY-SA 4.0", where author opens the source page and the
 * licence opens the licence text.
 */
export function EventImage({ image }: { image: LocalityEventImage }) {
  const { theme } = useTheme();
  const { language } = useI18n();
  const t = useT();
  const title = resolveLocalIntelText(image.title, language).value;
  const isVenuePhoto = image.kind === 'venue_photo';
  const caption = t(
    isVenuePhoto ? 'pilgrimageUi.eventDetail.venuePhoto' : 'pilgrimageUi.eventDetail.eventArtwork',
    { title }
  );
  const open = (url: string) => () => void Linking.openURL(url).catch(() => undefined);

  return (
    <View style={styles.section} testID="pilgrimage-event-image">
      <SpotImage
        uri={image.imageUrl}
        fallbackUri={image.fallbackUrl}
        // Venue photos fill the frame; artwork is shown whole so no logo is cropped.
        style={[styles.image, { backgroundColor: theme.background.tertiary }]}
        contentFit={isVenuePhoto ? 'cover' : 'contain'}
        accessibilityLabel={caption}
        fallbackIconSize={24}
      />
      <View style={styles.meta}>
        <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
          {caption}
        </ThemedText>
        <ThemedText variant="captionSmall" tone="tertiary">
          <ThemedText
            variant="captionSmall"
            tone="tertiary"
            accessibilityRole="link"
            onPress={open(image.sourceUrl)}
            style={styles.link}>
            {image.credit}
          </ThemedText>
          {' · '}
          <ThemedText
            variant="captionSmall"
            tone="tertiary"
            accessibilityRole="link"
            onPress={open(image.licenseUrl)}
            style={styles.link}>
            {image.license}
          </ThemedText>
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.xs },
  image: {
    width: '100%',
    aspectRatio: 3 / 2,
    borderRadius: Radius.card,
    overflow: 'hidden',
  },
  meta: { gap: 2 },
  link: { textDecorationLine: 'underline' },
});
