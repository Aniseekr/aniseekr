// Opening and ending songs in one card: artwork, a 30-second preview and the
// song's own Apple Music page where Apple's catalogue has the song; the other
// services stay a search away in the row's menu. See itunes-music.ts for the
// terms that shape this (streamed only, store link beside it, credit below).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { AudioPlayer } from 'expo-audio';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { ActionMenu, type ActionMenuItem } from '../themed/ActionMenu';
import { ThemedButton, ThemedIconButton, ThemedSurface, ThemedText } from '../themed';
import { Radius, Size, Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { LanguageId } from '../../libs/i18n/types';
import { useUiLanguage } from '../../libs/i18n/ui-language';
import type { AnimeTheme } from '../../libs/services/data-sources/anime-data-source';
import {
  findStoreTrack,
  findStoreTrackSync,
  parseThemeSong,
  type StoreTrack,
  type ThemeSong,
} from '../../libs/services/itunes-music';

const PREVIEW_ROWS = 3;
const ART = 48;

const open = (url: string) => {
  Linking.openURL(url).catch(() => undefined);
};

interface Playing {
  key: string;
  /** False while the stream is still loading. */
  started: boolean;
  /** Where the stream was, in seconds, when playback was first reported. */
  position: number;
  duration: number;
}

/** One player for the whole card, made on the first tap and gone with the screen. */
function usePreviewPlayer() {
  const player = useRef<AudioPlayer | null>(null);
  const current = useRef<string | null>(null);
  const [playing, setPlaying] = useState<Playing | null>(null);

  const stop = useCallback(() => {
    current.current = null;
    player.current?.pause();
    setPlaying(null);
  }, []);

  const toggle = useCallback(
    (key: string, url: string) => {
      if (current.current === key) {
        stop();
        return;
      }
      // Loaded on the first tap: the native audio session has no business at page open.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const audio = require('expo-audio') as typeof import('expo-audio');
      void audio
        .setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'doNotMix' })
        .catch(() => undefined);
      if (!player.current) {
        player.current = audio.createAudioPlayer(null, { updateInterval: 250 });
        player.current.addListener('playbackStatusUpdate', (status) => {
          const active = current.current;
          if (!active) return;
          if (status.didJustFinish) {
            stop();
            return;
          }
          if (status.playing && status.duration > 0) {
            setPlaying((prev) =>
              prev?.key === active && prev.started
                ? prev
                : {
                    key: active,
                    started: true,
                    position: status.currentTime,
                    duration: status.duration,
                  }
            );
          }
        });
      }
      current.current = key;
      setPlaying({ key, started: false, position: 0, duration: 0 });
      player.current.replace({ uri: url });
      player.current.play();
    },
    [stop]
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') stop();
    });
    return () => {
      sub.remove();
      current.current = null;
      player.current?.remove();
      player.current = null;
    };
  }, [stop]);

  return { playing, toggle, stop };
}

function useStoreTrack(song: ThemeSong, country: string): StoreTrack | null {
  const [track, setTrack] = useState(() => findStoreTrackSync(song, country) ?? null);
  useEffect(() => {
    let live = true;
    findStoreTrack(song, country)
      .then((found) => {
        if (live) setTrack(found);
      })
      // Apple out of reach or over its limit: the row keeps its searches.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [song, country]);
  return track;
}

function Progress({ playing }: { playing: Playing }) {
  const { theme } = useTheme();
  const progress = useSharedValue(0);
  const { started, position, duration } = playing;
  useEffect(() => {
    if (!started) return;
    progress.set(position / duration);
    progress.set(withTiming(1, { duration: (duration - position) * 1000, easing: Easing.linear }));
    return () => cancelAnimation(progress);
  }, [duration, position, progress, started]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.get() }] }));
  return (
    <Animated.View
      style={[styles.progress, { backgroundColor: theme.accent }, style]}
      pointerEvents="none"
    />
  );
}

// Apple's own artwork (toolbox.marketingtools.apple.com), never redrawn: its
// guidelines ask for 30 px or more and a tenth of the height kept clear. Apple
// serves the English badge for Traditional Chinese and Indonesian.
const BADGE_H = 30;
const BADGE_GAP = 6;
const APPLE_MUSIC_BADGE: Partial<Record<LanguageId, number>> & { en: number } = {
  en: require('../../assets/badges/apple-music/en.png'),
  'zh-Hans': require('../../assets/badges/apple-music/zh-Hans.png'),
  ja: require('../../assets/badges/apple-music/ja.png'),
  ko: require('../../assets/badges/apple-music/ko.png'),
  es: require('../../assets/badges/apple-music/es.png'),
  'pt-BR': require('../../assets/badges/apple-music/pt-BR.png'),
  fr: require('../../assets/badges/apple-music/fr.png'),
  ru: require('../../assets/badges/apple-music/ru.png'),
  de: require('../../assets/badges/apple-music/de.png'),
  it: require('../../assets/badges/apple-music/it.png'),
};

const SongRow = memo(function SongRow({
  id,
  song,
  kind,
  country,
  playing,
  onToggle,
  onPreview,
}: {
  id: string;
  song: ThemeSong;
  kind: string;
  country: string;
  playing: Playing | null;
  onToggle: (key: string, url: string) => void;
  /** The row has a preview to offer, so the card owes Apple its credit line. */
  onPreview: () => void;
}) {
  const { theme } = useTheme();
  const t = useT();
  const language = useUiLanguage();
  const track = useStoreTrack(song, country);
  const query = encodeURIComponent(song.artist ? `${song.title} ${song.artist}` : song.title);
  const search = (service: string, icon: ActionMenuItem['icon'], url: string): ActionMenuItem => ({
    key: service,
    icon,
    label: t('anime.detail.searchOnServiceA11y', { service }),
    onPress: () => open(url),
  });
  const items = [
    ...(track
      ? []
      : [
          search(
            'Apple Music',
            'logo-apple',
            `https://music.apple.com/${country.toLowerCase()}/search?term=${query}`
          ),
        ]),
    search('Spotify', 'musical-notes-outline', `https://open.spotify.com/search/${query}`),
    search('YouTube Music', 'logo-youtube', `https://music.youtube.com/search?q=${query}`),
  ];
  const preview = track?.previewUrl;
  useEffect(() => {
    if (preview) onPreview();
  }, [onPreview, preview]);

  return (
    <View style={styles.row}>
      <View style={[styles.art, { backgroundColor: theme.background.tertiary }]}>
        {track?.artworkUrl ? (
          <Image source={{ uri: track.artworkUrl }} style={StyleSheet.absoluteFill} />
        ) : (
          <Ionicons name="musical-note" size={20} color={theme.text.tertiary} />
        )}
      </View>
      <View style={styles.copy}>
        <ThemedText variant="bodyMedium" weight="600" numberOfLines={2}>
          {song.title}
        </ThemedText>
        <ThemedText variant="caption" tone="secondary" numberOfLines={1}>
          {song.artist ? `${kind} · ${song.artist}` : kind}
        </ThemedText>
        {track ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={t('anime.detail.openOnServiceA11y', { service: 'Apple Music' })}
            hitSlop={{ top: BADGE_GAP, bottom: Spacing.xs, right: Spacing.xs }}
            onPress={() => open(track.url)}
            style={styles.badge}>
            <Image
              source={APPLE_MUSIC_BADGE[language] ?? APPLE_MUSIC_BADGE.en}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              contentPosition="left"
            />
          </Pressable>
        ) : null}
      </View>
      {preview ? (
        <ThemedIconButton
          size={Size.minTouchTarget}
          variant={playing ? 'solid' : 'ghost'}
          accessibilityLabel={t(playing ? 'anime.detail.stopPreview' : 'anime.detail.playPreview', {
            title: song.title,
          })}
          icon={(color) => (
            <Ionicons
              name={playing ? (playing.started ? 'stop' : 'ellipsis-horizontal') : 'play'}
              size={20}
              color={color}
            />
          )}
          onPress={() => onToggle(id, preview)}
        />
      ) : null}
      <ActionMenu
        items={items}
        trigger={(show) => (
          <ThemedIconButton
            size={Size.minTouchTarget}
            variant="ghost"
            haptic="none"
            accessibilityLabel={t('anime.detail.moreMusicServices')}
            icon={(color) => <Ionicons name="ellipsis-vertical" size={18} color={color} />}
            onPress={show}
          />
        )}
      />
      {playing ? <Progress playing={playing} /> : null}
    </View>
  );
});

export const ThemeSongs = memo(function ThemeSongs({
  themes,
  country,
}: {
  themes: AnimeTheme;
  /** ISO region whose store is asked first. */
  country: string;
}) {
  const { theme } = useTheme();
  const t = useT();
  const { playing, toggle } = usePreviewPlayer();
  const [expanded, setExpanded] = useState(false);
  const [credit, setCredit] = useState(false);
  const showCredit = useCallback(() => setCredit(true), []);
  const songs = useMemo(
    () => [
      ...themes.openings.map((line, i) => ({
        key: `op-${i}`,
        ending: false,
        song: parseThemeSong(line),
      })),
      ...themes.endings.map((line, i) => ({
        key: `ed-${i}`,
        ending: true,
        song: parseThemeSong(line),
      })),
    ],
    [themes]
  );
  const collapsible = songs.length > PREVIEW_ROWS + 1;
  const shown = collapsible && !expanded ? songs.slice(0, PREVIEW_ROWS) : songs;

  return (
    <View style={styles.section}>
      <ThemedText variant="titleLarge" weight="700">
        {t('anime.detail.themeSongs')}
      </ThemedText>
      <ThemedSurface variant="card" style={styles.card}>
        {shown.map((entry, index) => (
          <View
            key={entry.key}
            style={
              index > 0 && {
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: theme.glassBorder,
              }
            }>
            <SongRow
              id={entry.key}
              song={entry.song}
              kind={t(entry.ending ? 'anime.detail.endingThemes' : 'anime.detail.openingThemes')}
              country={country}
              playing={playing?.key === entry.key ? playing : null}
              onToggle={toggle}
              onPreview={showCredit}
            />
          </View>
        ))}
      </ThemedSurface>
      {collapsible && !expanded ? (
        <ThemedButton
          variant="ghost"
          label={t('anime.detail.showMoreRows', { count: songs.length - shown.length })}
          onPress={() => setExpanded(true)}
        />
      ) : null}
      {credit ? (
        <ThemedText variant="caption" tone="tertiary">
          {t('anime.detail.previewCredit')}
        </ThemedText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  section: { marginTop: Spacing.xl, gap: Spacing.sm },
  card: { paddingLeft: Spacing.sm, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: Spacing.xs },
  art: {
    width: ART,
    height: ART,
    borderRadius: Radius.sm,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, paddingHorizontal: Spacing.sm, gap: 2 },
  badge: { height: BADGE_H, width: 106, marginTop: BADGE_GAP, marginBottom: 2 },
  progress: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    transformOrigin: 'left',
  },
});
