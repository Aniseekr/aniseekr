import { StyleSheet, Text, View } from 'react-native';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { SettingsScreenLayout } from '../../components/setting/SettingsScreenLayout';
import { useT } from '../../libs/i18n';
import { useAdsPrivacyOptions } from '../../libs/services/ads/consent';
import { ThemedButton } from '../../components/themed';

const SECTION_KEYS = [
  'storeLocal',
  'thirdParty',
  'notifications',
  'location',
  'camera',
  'advertising',
  'analytics',
  'crash',
  'control',
  'children',
  'contact',
] as const;

export default function PrivacyScreen() {
  const { theme } = useTheme();
  const t = useT();
  // Only where the law asks (EEA, UK, Switzerland): change the ad consent.
  const adChoices = useAdsPrivacyOptions();

  return (
    <SettingsScreenLayout
      title={t('settings.privacyLong')}
      subtitle={t('settings.privacyScreen.subtitle')}>
      <Text style={[styles.lead, { color: theme.text.primary }]}>
        {t('settings.privacyScreen.lead')}
      </Text>
      {SECTION_KEYS.map((key) => (
        <View
          key={key}
          style={[
            styles.card,
            {
              backgroundColor: theme.background.secondary,
              borderColor: theme.glassBorder,
            },
          ]}>
          <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
            {t(`settings.privacyScreen.section.${key}.title`)}
          </Text>
          <Text style={[styles.body, { color: theme.text.secondary }]}>
            {t(`settings.privacyScreen.section.${key}.body`)}
          </Text>
        </View>
      ))}
      {adChoices.required ? (
        <ThemedButton
          variant="secondary"
          fullWidth
          label={t('settings.privacyScreen.adChoices')}
          onPress={() => void adChoices.open()}
        />
      ) : null}
      <Text style={[styles.updated, { color: theme.text.tertiary }]}>
        {t('settings.privacyScreen.updated')}
      </Text>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  lead: {
    ...Typography.titleLarge,
    paddingHorizontal: 4,
  },
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.md,
    gap: 6,
  },
  sectionTitle: {
    ...Typography.titleMedium,
  },
  body: {
    ...Typography.bodyMedium,
    lineHeight: 22,
  },
  updated: {
    ...Typography.captionSmall,
    textAlign: 'center',
    marginTop: Spacing.sm,
  },
});
