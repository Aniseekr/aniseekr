// Synopsis text on the anime detail screen with its provenance line:
// Wikipedia text names the article (CC BY-SA, tappable); machine translation
// says so and keeps the original one tap away (plan rule 5). The toggle lives
// here, not in the screen root (CLAUDE.md rule 9).

import { memo, useEffect, useState, useSyncExternalStore } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text } from 'react-native';
import { ThemedText } from '../themed';
import { Spacing } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import { useUiLanguage } from '../../libs/i18n/ui-language';
import { deviceTranslationService } from '../../libs/services/device-translation-service';
import { useLocalizedSynopsis } from '../../libs/i18n/use-localized-synopsis';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';

interface Props {
  animeId: string | number;
  malId?: string | number | null;
  /** The source-language synopsis (or the screen's own fallback text). */
  original: string;
  /** `original` is a real synopsis, so the phone may translate it when no source has one. */
  translatable?: boolean;
}

// Sources answer within about a second; translating sooner would flash a
// machine translation that a human-written synopsis then replaces.
const DEVICE_TRANSLATION_DELAY_MS = 1200;

/**
 * The phone's own translation of `text`, for when no source has a synopsis in
 * the app language. `offer` is true when the language needs a download first.
 */
function useDeviceTranslation(text: string | null) {
  const language = useUiLanguage();
  const cached = useSyncExternalStore(deviceTranslationService.subscribe, () =>
    text ? deviceTranslationService.getSync(text, language) : null
  );
  // Kept with the text it is about, so another text starts from idle by itself.
  const about = `${language}:${text}`;
  const [state, setState] = useState<{ about: string; step: 'offer' | 'working' } | null>(null);
  const step = !cached && state?.about === about ? state.step : 'idle';
  useEffect(() => {
    if (!text || cached) return;
    let live = true;
    const timer = setTimeout(() => {
      void deviceTranslationService.availability(text, language).then((status) => {
        if (!live) return;
        if (status === 'installed') void deviceTranslationService.translate(text, language);
        else if (status === 'supported') setState({ about, step: 'offer' });
      });
    }, DEVICE_TRANSLATION_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text, language, cached, about]);
  const request = () => {
    if (!text) return;
    setState({ about, step: 'working' });
    void deviceTranslationService.translate(text, language).then((out) => {
      if (!out) setState({ about, step: 'offer' });
    });
  };
  return { translated: cached, offer: step === 'offer', working: step === 'working', request };
}

export const SynopsisBody = memo(function SynopsisBody({
  animeId,
  malId,
  original,
  translatable = false,
}: Props) {
  const t = useT();
  // Read here, not in the screen: each source that answers re-renders only this text.
  const localized = useLocalizedSynopsis(animeId, malId);
  const [showOriginal, setShowOriginal] = useState(false);
  const device = useDeviceTranslation(!localized && translatable ? original : null);
  const onDevice = !localized && !!device.translated;
  const mt = !!localized?.machineTranslated || onDevice;
  const translatedText = localized ? localized.text : device.translated;
  const text = translatedText && !(mt && showOriginal) ? translatedText : original;
  // ML Kit's terms ask for Google attribution next to its translations.
  const mtLabel =
    onDevice && Platform.OS === 'android'
      ? t('anime.detail.machineTranslatedGoogle')
      : t('anime.detail.machineTranslated');

  return (
    <>
      <Text className="leading-6 text-zinc-400">{text}</Text>
      {localized?.wiki ? (
        <Pressable
          onPress={() => Linking.openURL(localized.wiki!.url).catch(() => undefined)}
          accessibilityRole="link"
          hitSlop={8}
          style={styles.source}>
          <ThemedText variant="caption" tone="tertiary">
            {t('anime.detail.wikiSource', { title: localized.wiki.title })}
          </ThemedText>
        </Pressable>
      ) : null}
      {mt ? (
        <Pressable
          onPress={() => {
            hapticsBridge.selection();
            setShowOriginal((v) => !v);
          }}
          accessibilityRole="button"
          hitSlop={8}
          style={styles.source}>
          <ThemedText variant="caption" tone="tertiary">
            {showOriginal ? t('anime.detail.showTranslation') : mtLabel}
          </ThemedText>
        </Pressable>
      ) : null}
      {!mt && (device.offer || device.working) ? (
        <Pressable
          onPress={() => {
            hapticsBridge.selection();
            device.request();
          }}
          disabled={device.working}
          accessibilityRole="button"
          hitSlop={8}
          style={styles.source}>
          <ThemedText variant="caption" tone="tertiary">
            {device.working ? t('anime.detail.translating') : t('anime.detail.translateSynopsis')}
          </ThemedText>
        </Pressable>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  source: {
    marginTop: Spacing.sm,
    alignSelf: 'flex-start',
  },
});
