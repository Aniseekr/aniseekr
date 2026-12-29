// A proposal an assistant left, surfaced on the screen it would change. Renders
// nothing while none waits; the card to answer it opens in a sheet.
import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';
import { Spacing } from '../../constants/DesignSystem';
import { useTheme } from '../../context/ThemeContext';
import { useT } from '../../libs/i18n';
import type { AgentProposal } from '../../libs/services/agent/channel-format';
import { ListRow, ThemedBottomSheet, ThemedSurface } from '../themed';
import { ProposalList, useWaitingProposals, type ProposalKind } from './ProposalList';

export function AgentProposalBanner({
  kind,
  onApplied,
}: {
  kind: ProposalKind;
  onApplied?: (proposal: AgentProposal) => void;
}) {
  const t = useT();
  const { theme } = useTheme();
  const waiting = useWaitingProposals(kind);
  // The proposals the sheet was opened for: it closes once they are answered,
  // and one that arrives later waits behind the banner instead of popping up.
  const [opened, setOpened] = useState<readonly string[]>([]);
  const open = waiting.some((w) => opened.includes(w.proposal.id));
  if (waiting.length === 0) return null;

  const first = waiting[0].proposal;
  const meta =
    waiting.length > 1
      ? t('assistant.banner.count', { n: waiting.length })
      : first.kind === 'plan'
        ? t('assistant.plan.summary', {
            days: first.days.length,
            stops: first.days.reduce((n, d) => n + d.stops.length, 0),
          })
        : t('assistant.library.summary', { n: first.changes.length });

  return (
    <>
      <Animated.View entering={FadeInDown.springify()} exiting={FadeOut}>
        <ThemedSurface variant="card" style={styles.banner}>
          <ListRow
            title={t(`assistant.banner.${kind}`)}
            meta={meta}
            leading={<Ionicons name="sparkles" size={18} color={theme.accent} />}
            chevron
            onPress={() => setOpened(waiting.map((w) => w.proposal.id))}
          />
        </ThemedSurface>
      </Animated.View>
      <ThemedBottomSheet visible={open} onClose={() => setOpened([])} maxHeightPct={0.85}>
        <ScrollView contentContainerStyle={styles.sheet}>
          <ProposalList waiting={waiting} onApplied={onApplied} />
        </ScrollView>
      </ThemedBottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  banner: { paddingHorizontal: Spacing.md },
  sheet: { paddingHorizontal: Spacing.md, paddingBottom: Spacing.xl },
});
