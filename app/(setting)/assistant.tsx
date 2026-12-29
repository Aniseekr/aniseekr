import { Alert, View } from 'react-native';
import { useEffect, useState } from 'react';
import { PairingPanel } from '../../components/assistant/PairingPanel';
import { ProposalCard } from '../../components/assistant/ProposalCard';
import {
  SettingsRow,
  SettingsScreenLayout,
  SettingsSection,
} from '../../components/setting/SettingsScreenLayout';
import { PaywallSheet } from '../../components/subscription/PaywallSheet';
import { ThemedButton, ThemedSwitch, ThemedText } from '../../components/themed';
import { Spacing } from '../../constants/DesignSystem';
import { useSubscription } from '../../context/SubscriptionContext';
import { collectionService } from '../../libs/services/collection/collection-service';
import { useT } from '../../libs/i18n';
import {
  answerProposal,
  disconnect,
  setRights,
  syncAgents,
} from '../../libs/services/agent/agent-sync';
import type { AgentConnection } from '../../libs/services/agent/agent-store';
import { useAgentConnections } from '../../libs/services/agent/use-agent-connections';

const RIGHTS = ['library', 'pilgrimage', 'changes'] as const;

export default function AssistantScreen() {
  const t = useT();
  const { isPro } = useSubscription();
  const connections = useAgentConnections();
  const [pairing, setPairing] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  // Which folder names already exist, so a card can say when a change makes a new one.
  const [folders, setFolders] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    void collectionService.getFolders().then(
      (list) =>
        setFolders(
          new Set(
            list.filter((f) => !f.isSystemFolder && !f.isR18).map((f) => f.name.trim().toLowerCase())
          )
        ),
      () => undefined
    );
  }, []);

  // What is stored paints first; this only brings in what an assistant left since.
  useEffect(() => {
    if (isPro) void syncAgents();
  }, [isPro]);

  const confirmDisconnect = (c: AgentConnection) =>
    Alert.alert(t('assistant.disconnectConfirm', { name: c.domain ?? c.name }), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('assistant.disconnect'), style: 'destructive', onPress: () => void disconnect(c.id) },
    ]);

  const waiting = connections.flatMap((c) => c.waiting.map((proposal) => ({ c, proposal })));

  return (
    <>
      <SettingsScreenLayout title={t('assistant.title')}>
        {waiting.length > 0 ? (
          // Each proposal is its own card, so they are not wrapped in a section's surface.
          <View style={{ gap: Spacing.sm }}>
            <ThemedText variant="caption" tone="secondary" weight="700">
              {t('assistant.proposals')}
            </ThemedText>
            {waiting.map(({ c, proposal }) => (
              <ProposalCard
                key={proposal.id}
                from={c.domain ?? c.name}
                proposal={proposal}
                knownFolders={folders}
                onAnswer={(result) => answerProposal(c.id, proposal, result)}
              />
            ))}
          </View>
        ) : null}

        {connections.length > 0 ? (
          <SettingsSection title={t('assistant.connections')} divided>
            {connections.flatMap((c) => [
              <SettingsRow
                key={c.id}
                icon="smart-toy"
                label={c.domain ?? c.name}
                value={c.host}
                onPress={() => setOpen(open === c.id ? null : c.id)}
              />,
              ...(open === c.id
                ? [
                    ...RIGHTS.map((name) => (
                      <SettingsRow
                        key={`${c.id}.${name}`}
                        label={t(`assistant.rights.${name}`)}
                        rightSlot={
                          <ThemedSwitch
                            accessibilityLabel={t(`assistant.rights.${name}`)}
                            value={c.rights[name]}
                            onValueChange={(value) =>
                              void setRights(c.id, { ...c.rights, [name]: value }).catch(() => undefined)
                            }
                          />
                        }
                      />
                    )),
                    <SettingsRow
                      key={`${c.id}.end`}
                      icon="link-off"
                      label={t('assistant.disconnect')}
                      destructive
                      onPress={() => confirmDisconnect(c)}
                    />,
                  ]
                : []),
            ])}
          </SettingsSection>
        ) : null}

        {pairing ? (
          <PairingPanel onDone={() => setPairing(false)} />
        ) : (
          <View style={{ gap: Spacing.md }}>
            {connections.length === 0 ? (
              <ThemedText variant="bodyMedium" tone="secondary">
                {t('assistant.intro')}
              </ThemedText>
            ) : null}
            <ThemedButton
              size="lg"
              fullWidth
              label={t('assistant.connect')}
              onPress={() => (isPro ? setPairing(true) : setPaywall(true))}
            />
          </View>
        )}
      </SettingsScreenLayout>
      <PaywallSheet visible={paywall} onClose={() => setPaywall(false)} />
    </>
  );
}
