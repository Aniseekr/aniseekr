import { Linking, StyleSheet, Text, View } from 'react-native';
import { Radius, Spacing, Typography } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import {
  SettingsScreenLayout,
  SettingsRow,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { useT, type TranslationKey } from '../../libs/i18n';

interface Source {
  name: string;
  url: string;
  descKey: TranslationKey;
  icon: 'public' | 'data-usage' | 'language' | 'translate' | 'place' | 'collections';
}

const DATA_SOURCES: Source[] = [
  {
    name: 'AniList',
    url: 'https://anilist.co/',
    descKey: 'settings.attributionScreen.source.anilist',
    icon: 'public',
  },
  {
    name: 'MyAnimeList',
    url: 'https://myanimelist.net/',
    descKey: 'settings.attributionScreen.source.myanimelist',
    icon: 'data-usage',
  },
  {
    name: 'Bangumi',
    url: 'https://bgm.tv/',
    descKey: 'settings.attributionScreen.source.bangumi',
    icon: 'translate',
  },
  {
    name: 'Kitsu',
    url: 'https://kitsu.io/',
    descKey: 'settings.attributionScreen.source.kitsu',
    icon: 'collections',
  },
  {
    name: 'Annict',
    url: 'https://annict.com/',
    descKey: 'settings.attributionScreen.source.annict',
    icon: 'language',
  },
];

// What Aniseekr Atlas compiles for the app. The site's terms point here for the
// list with licences, so a source added to Atlas is added here too.
const OPEN_DATA: Source[] = [
  {
    name: 'Aniseekr Atlas',
    url: 'https://atlas.aniseekr.moe/',
    descKey: 'settings.attributionScreen.source.atlas',
    icon: 'place',
  },
  {
    name: 'Wikipedia',
    url: 'https://www.wikipedia.org/',
    descKey: 'settings.attributionScreen.source.wikipedia',
    icon: 'language',
  },
  {
    name: 'Wikidata',
    url: 'https://www.wikidata.org/',
    descKey: 'settings.attributionScreen.source.wikidata',
    icon: 'data-usage',
  },
  {
    name: 'anime-offline-database',
    url: 'https://github.com/cedya77/anime-offline-database',
    descKey: 'settings.attributionScreen.source.animeOfflineDatabase',
    icon: 'collections',
  },
  {
    name: 'bangumi-data',
    url: 'https://github.com/bangumi-data/bangumi-data',
    descKey: 'settings.attributionScreen.source.bangumiData',
    icon: 'public',
  },
  {
    name: 'AniDB',
    url: 'https://anidb.net/',
    descKey: 'settings.attributionScreen.source.anidb',
    icon: 'translate',
  },
  {
    name: 'soruly/anilist-chinese',
    url: 'https://github.com/soruly/anilist-chinese',
    descKey: 'settings.attributionScreen.source.anilistChinese',
    icon: 'translate',
  },
  {
    name: 'Fribb/anime-lists',
    url: 'https://github.com/Fribb/anime-lists',
    descKey: 'settings.attributionScreen.source.animeLists',
    icon: 'collections',
  },
];

const MAP_SOURCES: Source[] = [
  {
    name: 'OpenStreetMap',
    url: 'https://www.openstreetmap.org/copyright',
    descKey: 'settings.attributionScreen.source.osm',
    icon: 'place',
  },
];

const LIBRARIES = [
  'Expo Router',
  'React Native Reanimated',
  'expo-image',
  'expo-blur',
  'react-native-gesture-handler',
  'react-native-safe-area-context',
];

const open = (url: string) => {
  hapticsBridge.tap();
  Linking.openURL(url).catch(() => {
    hapticsBridge.error();
  });
};

export default function AttributionScreen() {
  const { theme } = useTheme();
  const t = useT();

  return (
    <SettingsScreenLayout
      title={t('settings.attribution')}
      subtitle={t('settings.attributionScreen.subtitle')}>
      <Text style={[styles.intro, { color: theme.text.secondary }]}>
        {t('settings.attributionScreen.intro')}
      </Text>

      <SettingsSection title={t('settings.attributionScreen.section.animeData')}>
        {DATA_SOURCES.map((src, idx) => (
          <View key={src.name}>
            <SettingsRow
              icon={src.icon}
              label={src.name}
              description={t(src.descKey)}
              onPress={() => open(src.url)}
            />
            {idx < DATA_SOURCES.length - 1 ? (
              <View style={[styles.divider, { backgroundColor: theme.glassBorder }]} />
            ) : null}
          </View>
        ))}
      </SettingsSection>

      <SettingsSection title={t('settings.attributionScreen.section.openData')}>
        {OPEN_DATA.map((src, idx) => (
          <View key={src.name}>
            <SettingsRow
              icon={src.icon}
              label={src.name}
              description={t(src.descKey)}
              onPress={() => open(src.url)}
            />
            {idx < OPEN_DATA.length - 1 ? (
              <View style={[styles.divider, { backgroundColor: theme.glassBorder }]} />
            ) : null}
          </View>
        ))}
      </SettingsSection>

      <SettingsSection title={t('settings.attributionScreen.section.maps')}>
        {MAP_SOURCES.map((src, idx) => (
          <View key={src.name}>
            <SettingsRow
              icon={src.icon}
              label={src.name}
              description={t(src.descKey)}
              onPress={() => open(src.url)}
            />
            {idx < MAP_SOURCES.length - 1 ? (
              <View style={[styles.divider, { backgroundColor: theme.glassBorder }]} />
            ) : null}
          </View>
        ))}
      </SettingsSection>

      <SettingsSection title={t('settings.attributionScreen.section.libraries')}>
        <View style={styles.tagsRow}>
          {LIBRARIES.map((lib) => (
            <View
              key={lib}
              style={[
                styles.tag,
                {
                  backgroundColor: theme.background.tertiary,
                  borderColor: theme.glassBorder,
                },
              ]}>
              <Text style={[styles.tagText, { color: theme.text.primary }]}>{lib}</Text>
            </View>
          ))}
        </View>
      </SettingsSection>

      <Text style={[styles.footer, { color: theme.text.tertiary }]}>
        {t('settings.attributionScreen.footer')}
      </Text>
    </SettingsScreenLayout>
  );
}

const styles = StyleSheet.create({
  intro: {
    ...Typography.bodyMedium,
    paddingHorizontal: 4,
  },
  divider: {
    height: 1,
    marginLeft: 56,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    padding: Spacing.sm,
  },
  tag: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  tagText: {
    ...Typography.captionSmall,
    fontWeight: '600',
  },
  footer: {
    ...Typography.captionSmall,
    textAlign: 'center',
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.md,
  },
});
