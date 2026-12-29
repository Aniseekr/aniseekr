// The proposals waiting for an answer, as cards. Shared by the assistant
// screen and the banners on the plan and collection screens.
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Spacing } from '../../constants/DesignSystem';
import {
  EMPTY_LIBRARY_NOW,
  libraryNow,
  type LibraryNow,
} from '../../libs/services/agent/agent-apply';
import { answerProposal } from '../../libs/services/agent/agent-sync';
import type { AgentProposal } from '../../libs/services/agent/channel-format';
import { useAgentConnections } from '../../libs/services/agent/use-agent-connections';
import { ProposalCard } from './ProposalCard';

export type ProposalKind = AgentProposal['kind'];

export interface WaitingProposal {
  connectionId: string;
  from: string;
  proposal: AgentProposal;
}

export function useWaitingProposals(kind?: ProposalKind): WaitingProposal[] {
  const connections = useAgentConnections();
  return useMemo(
    () =>
      connections.flatMap((c) =>
        c.waiting
          .filter((proposal) => !kind || proposal.kind === kind)
          .map((proposal) => ({ connectionId: c.id, from: c.domain ?? c.name, proposal }))
      ),
    [connections, kind]
  );
}

export function ProposalList({
  waiting,
  onApplied,
}: {
  waiting: readonly WaitingProposal[];
  onApplied?: (proposal: AgentProposal) => void;
}) {
  const [now, setNow] = useState<LibraryNow>(EMPTY_LIBRARY_NOW);
  // The works the waiting cards touch; a string so the lookup reruns only when that set changes.
  const touched = waiting
    .flatMap(({ proposal }) =>
      proposal.kind === 'library' ? proposal.changes.map((c) => c.anilist_id) : []
    )
    .join(',');
  useEffect(() => {
    let live = true;
    void libraryNow(touched ? touched.split(',').map(Number) : []).then(
      (value) => live && setNow(value),
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [touched]);

  return (
    <View style={styles.list}>
      {waiting.map(({ connectionId, from, proposal }) => (
        <ProposalCard
          key={proposal.id}
          from={from}
          proposal={proposal}
          now={now}
          onAnswer={async (result) => {
            await answerProposal(connectionId, proposal, result);
            if (result === 'applied') onApplied?.(proposal);
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.sm },
});
