// Synopsis text on the anime detail screen with its provenance line:
// Wikipedia text names the article (CC BY-SA, tappable); machine translation
// says so and keeps the original one tap away (plan rule 5). The toggle lives
// here, not in the screen root (CLAUDE.md rule 9).

import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { ThemedText } from '../themed';
import { Spacing } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import type { LocalizedSynopsis } from '../../libs/i18n/use-localized-synopsis';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';

interface Props {
  localized: LocalizedSynopsis | null;
  /** The source-language synopsis (or the screen's own fallback text). */
  original: string;
}

export function SynopsisBody({ localized, original }: Props) {
  const t = useT();
  const [showOriginal, setShowOriginal] = useState(false);
  const mt = !!localized?.machineTranslated;
  const text = localized && !(mt && showOriginal) ? localized.text : original;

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
            {showOriginal ? t('anime.detail.showTranslation') : t('anime.detail.machineTranslated')}
          </ThemedText>
        </Pressable>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  source: {
    marginTop: Spacing.sm,
    alignSelf: 'flex-start',
  },
});
