// The work page's people, episodes and links. Names, positions, episode titles
// and links are the Atlas static document of the work (CC BY-SA text from
// Bangumi, credited at the end of the block); the pictures are AniList's, and
// its names stand in where the document has none.
//
// Each list keeps its own "show more" state here, not in the screen root
// (CLAUDE.md rule 9).

import { memo, useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ThemedButton, ThemedSurface, ThemedText } from '../themed';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { LanguageId } from '../../libs/i18n/types';
import { useUiLanguage } from '../../libs/i18n/ui-language';
import {
  useAtlasWorkDetails,
  useAtlasWorkEpisodes,
  type AtlasEpisode,
  type AtlasLabel,
  type AtlasPerson,
  type AtlasWorkDetails,
} from '../../libs/services/atlas-work-details';
import { useCast } from '../../libs/services/anilist-cast';
import type { AnimeStaff } from '../../libs/services/data-sources/anime-data-source';
import { staffRoleLabel } from '../../libs/utils/anime-data-labels';
import { toTraditionalCharacters } from '../../libs/utils/chinese-converter';

const PREVIEW_ROWS = 5;
const STAFF_MAX = 24;
const PERSON_W = 88;
/** A long-running work has thousands of episodes; past this the list links out. */
const EPISODE_ROWS_MAX = 60;

const isChinese = (language: LanguageId) => language === 'zh-Hant' || language === 'zh-Hans';
const chinese = (text: string, language: LanguageId) =>
  language === 'zh-Hant' ? toTraditionalCharacters(text) : text;

function personName(person: AtlasPerson, language: LanguageId): string {
  return isChinese(language) && person.name_cn ? chinese(person.name_cn, language) : person.name;
}

function labelText(label: AtlasLabel, language: LanguageId): string {
  if (isChinese(language) && label.zh) return chinese(label.zh, language);
  // Bangumi lists a position's Japanese names in one field; the first is the usual one.
  const ja = label.ja?.split(/\s+/)[0];
  if (language === 'ja' && ja) return ja;
  return label.en ?? ja ?? label.zh ?? '';
}

/** Spacing differs between the two sites (山田 尚子 / 山田尚子). */
const nameKey = (name: string) => name.normalize('NFKC').replace(/[\s・·]/g, '');

const open = (url: string) => {
  Linking.openURL(url).catch(() => undefined);
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View className="mt-8">
      <Text className="mb-3 text-lg font-bold" style={{ color: theme.text.primary }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** A card of label/value rows that shows the first few and expands in place. */
function Rows({
  rows,
  footer,
  labelFirst = true,
  preview = PREVIEW_ROWS,
}: {
  rows: { key: string; label: string; value: string }[];
  footer?: ReactNode;
  /** Rows shown before "show more"; 0 keeps the list folded under what is above it. */
  preview?: number;
  /** A role above its people, an episode number above its title; a voice actor goes under the character. */
  labelFirst?: boolean;
}) {
  const { theme } = useTheme();
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const collapsible = preview === 0 || rows.length > preview + 1;
  const shown = collapsible && !expanded ? rows.slice(0, preview) : rows;
  return (
    <View style={styles.gap}>
      {shown.length > 0 ? (
        <ThemedSurface variant="card" style={styles.card}>
          {shown.map((row, index) => (
            <View
              key={row.key}
              style={[
                styles.row,
                index > 0 && {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: theme.glassBorder,
                },
              ]}>
              {labelFirst && row.label ? (
                <ThemedText variant="caption" tone="secondary">
                  {row.label}
                </ThemedText>
              ) : null}
              <ThemedText variant="bodyMedium">{row.value}</ThemedText>
              {!labelFirst && row.label ? (
                <ThemedText variant="caption" tone="secondary">
                  {row.label}
                </ThemedText>
              ) : null}
            </View>
          ))}
        </ThemedSurface>
      ) : null}
      {collapsible && !expanded ? (
        <ThemedButton
          variant="ghost"
          label={
            preview === 0
              ? t('commonUi.seeAll')
              : t('anime.detail.showMoreRows', { count: rows.length - shown.length })
          }
          onPress={() => setExpanded(true)}
        />
      ) : null}
      {expanded || !collapsible ? footer : null}
    </View>
  );
}

interface RailPerson {
  key: string;
  name: string;
  caption: string;
  imageUrl: string | null;
}

/** Pictures with a name and one line under it: characters as portraits, staff as heads. */
function PeopleRail({ people, shape }: { people: RailPerson[]; shape: 'portrait' | 'round' }) {
  const { theme } = useTheme();
  if (people.length === 0) return null;
  const picture = shape === 'round' ? styles.head : styles.portrait;
  return (
    <FlatList
      horizontal
      data={people}
      keyExtractor={(person) => person.key}
      initialNumToRender={5}
      maxToRenderPerBatch={4}
      windowSize={3}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.rail}
      renderItem={({ item: person }) => (
        <View style={styles.person}>
          <View style={[picture, { backgroundColor: theme.background.tertiary }]}>
            {person.imageUrl ? (
              <Image
                source={{ uri: person.imageUrl }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                contentPosition="top center"
                recyclingKey={person.imageUrl}
              />
            ) : (
              <Ionicons name="person" size={24} color={theme.text.tertiary} />
            )}
          </View>
          <ThemedText variant="caption" weight="600" numberOfLines={2} align="center">
            {person.name}
          </ThemedText>
          {person.caption ? (
            <ThemedText variant="captionSmall" tone="secondary" numberOfLines={2} align="center">
              {person.caption}
            </ThemedText>
          ) : null}
        </View>
      )}
    />
  );
}

function creditRows(details: AtlasWorkDetails, language: LanguageId) {
  // One row per position, in Bangumi's position order (original work,
  // direction, script … before the long animation credits).
  const byPosition = new Map<number, { label: string; people: string[] }>();
  for (const { person, positions } of details.staff) {
    for (const position of positions) {
      const label = labelText(position, language);
      if (!label) continue;
      const group = byPosition.get(position.id) ?? { label, people: [] };
      group.people.push(personName(person, language));
      byPosition.set(position.id, group);
    }
  }
  return [...byPosition.entries()]
    .sort(([a], [b]) => a - b)
    .map(([id, group]) => ({
      key: String(id),
      label: group.label,
      value: group.people.join(isChinese(language) || language === 'ja' ? '、' : ', '),
    }));
}

const ROLE_ORDER = { Main: 0, Supporting: 1, Guest: 2, Other: 3 } as const;

function characterRows(
  details: AtlasWorkDetails,
  language: LanguageId,
  voicedBy: (name: string) => string
) {
  return [...details.characters]
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role])
    .map((entry) => {
      const cast = entry.voice_actors.filter((actor) => actor.cast === 'original');
      return {
        key: String(entry.character.bangumi_id),
        label: cast.length
          ? voicedBy(cast.map((actor) => personName(actor.person, language)).join(' / '))
          : '',
        value: personName(entry.character, language),
      };
    });
}

function episodeTitle(episode: AtlasEpisode, language: LanguageId): string | null {
  if (isChinese(language) && episode.title_cn) return chinese(episode.title_cn, language);
  return episode.title ?? (episode.title_cn ? chinese(episode.title_cn, language) : null);
}

interface Props {
  anilistId: number | null;
  staff: AnimeStaff[];
}

/**
 * All of this is below the first screen, so it renders after the page's first
 * frame, in slices, even when the phone already has the data.
 */
export const BangumiWorkSections = memo(function BangumiWorkSections(props: Props) {
  const ready = useDeferredValue(true, false);
  return ready ? <WorkSections {...props} /> : null;
});

function WorkSections({ anilistId, staff }: Props) {
  const t = useT();
  const { theme } = useTheme();
  const language = useUiLanguage();
  const details = useAtlasWorkDetails(anilistId);
  const episodes = useAtlasWorkEpisodes(anilistId);
  const cast = useCast(anilistId);

  // AniList's pictures under the document's names: the two meet on the
  // original-script name, which both sites carry.
  const people = useMemo(() => {
    const known = new Map<string, string>();
    const add = (person: AtlasPerson) =>
      known.set(nameKey(person.name), personName(person, language));
    for (const { character, voice_actors } of details?.characters ?? []) {
      add(character);
      for (const actor of voice_actors) add(actor.person);
    }
    for (const { person } of details?.staff ?? []) add(person);
    const nativeFirst = isChinese(language) || language === 'ja';
    const show = (name: string, native: string | null | undefined) =>
      (nativeFirst && native && (known.get(nameKey(native)) ?? native)) || name;
    return {
      cast: cast.map((member) => ({
        key: String(member.id),
        name: show(member.name, member.nameNative),
        caption: member.voice
          ? t('anime.detail.voicedBy', { name: show(member.voice.name, member.voice.nameNative) })
          : '',
        imageUrl: member.imageUrl,
      })),
      staff: staff.slice(0, STAFF_MAX).map((person, index) => ({
        key: `${person.id || person.name}-${index}`,
        name: show(person.name, person.nameNative),
        caption: person.role ? staffRoleLabel(person.role, t) : '',
        imageUrl: person.imageUrl ?? null,
      })),
    };
  }, [cast, details, language, staff, t]);

  const credits = useMemo(
    () => (details ? creditRows(details, language) : []),
    [details, language]
  );
  const characters = useMemo(
    () =>
      details
        ? characterRows(details, language, (name) => t('anime.detail.voicedBy', { name }))
        : [],
    [details, language, t]
  );
  const episodeRows = useMemo(
    () =>
      (episodes?.episodes ?? []).flatMap((episode, index) => {
        const title = episodeTitle(episode, language);
        if (!title) return [];
        const number =
          episode.type === 'special'
            ? t('anime.detail.specialEpisode')
            : t('anime.detail.episodeNumber', { number: episode.number ?? index + 1 });
        return [
          {
            key: `${episode.type}-${episode.number ?? index}`,
            label: episode.aired ? `${number} · ${episode.aired}` : number,
            value: title,
          },
        ];
      }),
    [episodes, language, t]
  );
  if (!details && people.cast.length === 0 && people.staff.length === 0) return null;

  // The reader's own Wikipedia first; a work may only have another language's.
  const wikiLang = isChinese(language) ? 'zh' : language.split('-')[0];
  const wiki =
    details?.wikipedia.find((article) => article.lang === wikiLang) ??
    details?.wikipedia.find((article) => article.lang === 'en') ??
    details?.wikipedia.find((article) => article.lang === 'ja');
  const links = [
    details?.official_site
      ? { key: 'site', label: t('anime.detail.officialSite'), url: details.official_site }
      : null,
    wiki ? { key: 'wiki', label: 'Wikipedia', url: wiki.url } : null,
    details ? { key: 'bangumi', label: 'Bangumi', url: details.url } : null,
  ].filter((link): link is { key: string; label: string; url: string } => link !== null);

  return (
    <>
      {people.cast.length > 0 || characters.length > 0 ? (
        <Section title={t('anime.detail.characters')}>
          <View style={styles.gap}>
            <PeopleRail people={people.cast} shape="portrait" />
            {characters.length > people.cast.length ? (
              <Rows
                rows={characters}
                labelFirst={false}
                preview={people.cast.length > 0 ? 0 : PREVIEW_ROWS}
              />
            ) : null}
          </View>
        </Section>
      ) : null}
      {people.staff.length > 0 || credits.length > 0 ? (
        <Section title={t('anime.detail.staff')}>
          <View style={styles.gap}>
            <PeopleRail people={people.staff} shape="round" />
            {credits.length > 0 ? (
              <Rows rows={credits} preview={people.staff.length > 0 ? 0 : PREVIEW_ROWS} />
            ) : null}
          </View>
        </Section>
      ) : null}
      {episodeRows.length > 0 ? (
        <Section title={t('anime.detail.episodes')}>
          <Rows
            rows={episodeRows.slice(0, EPISODE_ROWS_MAX)}
            footer={
              episodes && episodeRows.length > EPISODE_ROWS_MAX ? (
                <ThemedButton
                  variant="ghost"
                  label={t('anime.detail.viewAllOnBangumi')}
                  onPress={() => open(episodes.url)}
                />
              ) : null
            }
          />
        </Section>
      ) : null}
      {details ? (
        <Section title={t('anime.detail.links')}>
          <View style={styles.links}>
            {links.map((link) => (
              <ThemedButton
                key={link.key}
                variant="secondary"
                size="sm"
                label={link.label}
                onPress={() => open(link.url)}
              />
            ))}
          </View>
          <Pressable
            onPress={() => open(details.url)}
            accessibilityRole="link"
            hitSlop={8}
            style={styles.source}>
            <ThemedText variant="caption" tone="tertiary" style={{ color: theme.text.tertiary }}>
              {t('anime.detail.bangumiSource')}
            </ThemedText>
          </Pressable>
        </Section>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.xs },
  rail: { gap: Spacing.sm, paddingRight: Spacing.screenPadding },
  person: { width: PERSON_W, alignItems: 'center', gap: 2 },
  portrait: {
    width: PERSON_W,
    height: 116,
    borderRadius: Radius.card,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xxs,
  },
  head: {
    width: 72,
    height: 72,
    borderRadius: Radius.full,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.xxs,
  },
  card: { paddingHorizontal: Spacing.md },
  row: { paddingVertical: Spacing.sm + 2, gap: 2 },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  source: { marginTop: Spacing.sm, alignSelf: 'flex-start', minHeight: Size.minTouchTarget / 2 },
});
