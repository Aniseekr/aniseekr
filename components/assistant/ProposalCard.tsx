// One proposal an assistant left, shown in full before the user answers it.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Spacing } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import { AgentApplyError, type LibraryNow } from '../../libs/services/agent/agent-apply';
import type { AgentProposal, WaitingChange } from '../../libs/services/agent/channel-format';
import { ThemedButton, ThemedSurface, ThemedText } from '../themed';

const STATUS_KEY = {
  watching: 'watching',
  completed: 'completed',
  on_hold: 'on_hold',
  dropped: 'dropped',
  planned: 'wishlist',
} as const;

export interface ProposalCardProps {
  from: string;
  proposal: AgentProposal;
  /** What the list holds today, so each change reads as from → to. */
  now: LibraryNow;
  /** Rejects with an AgentApplyError when it cannot be applied as shown. */
  onAnswer: (result: 'applied' | 'declined') => Promise<void>;
}

export function ProposalCard({ from, proposal, now, onAnswer }: ProposalCardProps) {
  const t = useT();
  const [busy, setBusy] = useState<'applied' | 'declined' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (result: 'applied' | 'declined') => {
    setBusy(result);
    setError(null);
    try {
      await onAnswer(result);
    } catch (e) {
      setError(t(`assistant.error.${e instanceof AgentApplyError ? e.reason : 'generic'}`));
      setBusy(null);
    }
  };

  const statusName = (status: keyof typeof STATUS_KEY) =>
    t(`tabs.collectionScreen.status.${STATUS_KEY[status]}`);
  const changeLine = (c: WaitingChange): string => {
    const had = now.entries.get(c.anilist_id);
    return [
      !had && !c.status && t('assistant.library.add'),
      c.status &&
        (had && had.status !== c.status
          ? `${statusName(had.status)} → ${statusName(c.status)}`
          : statusName(c.status)),
      c.progress !== undefined &&
        (had?.progress != null && had.progress !== c.progress
          ? t('assistant.library.progressFrom', { from: had.progress, n: c.progress })
          : t('assistant.library.progress', { n: c.progress })),
      c.score !== undefined && t('assistant.library.score', { n: c.score }),
      c.started && t('assistant.library.started', { date: c.started }),
      c.completed && t('assistant.library.completed', { date: c.completed }),
      ...(c.folders ?? []).map((name) =>
        t(
          now.folders.has(name.trim().toLowerCase())
            ? 'assistant.library.folder'
            : 'assistant.library.newFolder',
          { name }
        )
      ),
    ]
      .filter(Boolean)
      .join(' · ');
  };

  return (
    <ThemedSurface variant="card" padded style={styles.gap}>
      <View style={styles.head}>
        <ThemedText variant="titleMedium">
          {proposal.kind === 'plan' ? t(`assistant.plan.${proposal.mode}`) : t('assistant.library.title')}
        </ThemedText>
        <ThemedText variant="caption" tone="secondary">
          {`${t('assistant.from', { name: from })} · ${
            proposal.kind === 'plan'
              ? t('assistant.plan.summary', {
                  days: proposal.days.length,
                  stops: proposal.days.reduce((n, d) => n + d.stops.length, 0),
                })
              : t('assistant.library.summary', { n: proposal.changes.length })
          }`}
        </ThemedText>
      </View>

      {proposal.kind === 'plan'
        ? proposal.days.map((day, i) => (
            <View key={i} style={styles.block}>
              <ThemedText variant="caption" tone="secondary">
                {day.name ? `${t('assistant.plan.day', { n: i + 1 })} · ${day.name}` : t('assistant.plan.day', { n: i + 1 })}
              </ThemedText>
              {day.stops.map((stop) => (
                <ThemedText key={stop.spot} variant="bodyMedium">
                  {stop.episode
                    ? `${stop.name || stop.spot} · ${stop.episode}${stop.time ? ` ${stop.time}` : ''}`
                    : stop.name || stop.spot}
                </ThemedText>
              ))}
            </View>
          ))
        : // Every change is listed: Apply writes exactly what is on the card.
          proposal.changes.map((c) => (
            <View key={c.anilist_id} style={styles.block}>
              <ThemedText variant="bodyMedium" numberOfLines={1}>
                {c.title}
              </ThemedText>
              <ThemedText variant="caption" tone="secondary">
                {changeLine(c)}
              </ThemedText>
            </View>
          ))}
      {error ? (
        <ThemedText variant="caption" tone="error">
          {error}
        </ThemedText>
      ) : null}
      <View style={styles.row}>
        <View style={styles.flex}>
          <ThemedButton
            fullWidth
            variant="secondary"
            label={t('assistant.decline')}
            disabled={busy !== null}
            loading={busy === 'declined'}
            onPress={() => void answer('declined')}
          />
        </View>
        <View style={styles.flex}>
          <ThemedButton
            fullWidth
            label={t('assistant.apply')}
            disabled={busy !== null}
            loading={busy === 'applied'}
            haptic="success"
            onPress={() => void answer('applied')}
          />
        </View>
      </View>
    </ThemedSurface>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.md },
  head: { gap: Spacing.xs },
  block: { gap: 2 },
  row: { flexDirection: 'row', gap: Spacing.sm },
  flex: { flex: 1 },
});
