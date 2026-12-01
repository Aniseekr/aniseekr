import { Linking, StyleSheet, View } from 'react-native';

import { ThemedButton, ThemedText } from '@/components/themed';
import { Radius, Spacing } from '@/constants/DesignSystem';
import { useI18n, useT } from '@/libs/i18n';
import { resolveLocalIntelText } from '@/libs/services/pilgrimage/local-intel/local-intel-localization';
import type { LocalityEventImage } from '@/libs/services/pilgrimage/local-intel/types';

import { SpotImage } from './SpotImage';

export function EventImage({ image }: { image: LocalityEventImage }) {
  const { language } = useI18n();
  const t = useT();
  const title = resolveLocalIntelText(image.title, language).value;
  const caption = t(
    image.kind === 'venue_photo'
      ? 'pilgrimageUi.eventDetail.venuePhoto'
      : 'pilgrimageUi.eventDetail.eventArtwork',
    { title }
  );

  return (
    <View style={styles.section} testID="pilgrimage-event-image">
      <SpotImage
        uri={image.imageUrl}
        fallbackUri={image.fallbackUrl}
        style={styles.image}
        contentFit="contain"
        accessibilityLabel={caption}
      />
      <ThemedText variant="caption" tone="secondary">
        {caption}
      </ThemedText>
      <ThemedText variant="caption" tone="secondary">
        {image.credit}
      </ThemedText>
      <View style={styles.credits}>
        <ThemedButton
          label={t('pilgrimageUi.eventDetail.imageSource')}
          variant="ghost"
          onPress={() => Linking.openURL(image.sourceUrl).catch(() => undefined)}
        />
        <ThemedButton
          label={image.license}
          variant="ghost"
          onPress={() => Linking.openURL(image.licenseUrl).catch(() => undefined)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.xs },
  image: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: Radius.md,
  },
  credits: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.xs },
});
