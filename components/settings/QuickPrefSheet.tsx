import { ScrollView, StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Spacing } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import { ThemedBottomSheet, ThemedIconButton, ThemedText } from '../themed';
import { BrowseSourcePicker } from './BrowseSourcePicker';
import { WatchPlatformPicker } from './WatchPlatformPicker';

export type QuickPref = 'browseSource' | 'watchPlatforms';

const TITLE_KEY = {
  browseSource: 'settings.browseSource',
  watchPlatforms: 'settings.watchPlatforms',
} as const satisfies Record<QuickPref, string>;

/**
 * Change the browse source or watch platforms right where you are, instead of
 * Profile → Settings → sub-page. `pref = null` hides the sheet.
 */
export function QuickPrefSheet({ pref, onClose }: { pref: QuickPref | null; onClose: () => void }) {
  const t = useT();
  return (
    <ThemedBottomSheet visible={pref !== null} onClose={onClose} maxHeightPct={0.85}>
      {pref ? (
        <>
          <View style={styles.header}>
            <ThemedText variant="headlineSmall" style={styles.title}>
              {t(TITLE_KEY[pref])}
            </ThemedText>
            <ThemedIconButton
              variant="ghost"
              accessibilityLabel={t('common.close')}
              onPress={onClose}
              icon={(color) => <MaterialIcons name="close" size={22} color={color} />}
            />
          </View>
          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {pref === 'browseSource' ? <BrowseSourcePicker /> : <WatchPlatformPicker />}
          </ScrollView>
        </>
      ) : null}
    </ThemedBottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { flex: 1 },
  body: { gap: Spacing.md, paddingTop: Spacing.sm, paddingBottom: Spacing.lg },
});
