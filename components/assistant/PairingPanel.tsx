// One pairing, from the code to the user's answer. Owns its own state: the
// screen only mounts it and hears when it ends.
import { useEffect, useReducer, useRef } from 'react';
import { Share, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Spacing } from '../../constants/DesignSystem';
import { useT } from '../../libs/i18n';
import { AGENT_CONNECTOR_URL, type PairingClient } from '../../libs/services/agent/agent-client';
import {
  approvePairing,
  beginPairing,
  denyPairing,
  pairingStatus,
  type Pairing,
} from '../../libs/services/agent/agent-sync';
import { NO_RIGHTS, type AgentRights } from '../../libs/services/agent/channel-format';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';
import { Skeleton, ThemedButton, ThemedSurface, ThemedSwitch, ThemedText } from '../themed';

type State =
  | { phase: 'starting' }
  | { phase: 'code'; pairing: Pairing }
  | { phase: 'asked'; pairing: Pairing; client: PairingClient; rights: AgentRights; busy: boolean }
  | { phase: 'failed'; reason: 'expired' | 'failed' };

type Action =
  | { type: 'started'; pairing: Pairing }
  | { type: 'asked'; client: PairingClient }
  | { type: 'right'; name: keyof AgentRights; value: boolean }
  | { type: 'busy'; busy: boolean }
  | { type: 'failed'; reason: 'expired' | 'failed' };

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case 'started':
      return { phase: 'code', pairing: action.pairing };
    case 'asked':
      return state.phase === 'code'
        ? { phase: 'asked', pairing: state.pairing, client: action.client, rights: NO_RIGHTS, busy: false }
        : state;
    case 'right':
      return state.phase === 'asked'
        ? { ...state, rights: { ...state.rights, [action.name]: action.value } }
        : state;
    case 'busy':
      return state.phase === 'asked' ? { ...state, busy: action.busy } : state;
    case 'failed':
      return { phase: 'failed', reason: action.reason };
  }
}

const POLL_MS = 2500;
const RIGHTS = ['library', 'pilgrimage', 'changes'] as const;

export function PairingPanel({ onDone }: { onDone: (connected: boolean) => void }) {
  const t = useT();
  const [state, dispatch] = useReducer(reduce, { phase: 'starting' });
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let live = true;
    beginPairing().then(
      (pairing) => live && dispatch({ type: 'started', pairing }),
      () => live && dispatch({ type: 'failed', reason: 'failed' })
    );
    return () => {
      live = false;
    };
  }, []);

  const pairing = state.phase === 'code' ? state.pairing : null;
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => {
      if (Date.now() > pairing.expires) return dispatch({ type: 'failed', reason: 'expired' });
      pairingStatus(pairing).then(
        ({ step, client }) => {
          if (step === 'asked' && client) {
            hapticsBridge.selection();
            dispatch({ type: 'asked', client });
          }
        },
        () => dispatch({ type: 'failed', reason: 'expired' })
      );
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pairing]);

  if (state.phase === 'starting') {
    return <Skeleton.Block width="100%" height={168} borderRadius={8} />;
  }

  if (state.phase === 'failed') {
    return (
      <ThemedSurface variant="card" padded style={styles.gap}>
        <ThemedText variant="bodyMedium" tone="error">
          {t(`assistant.pairing.${state.reason}`)}
        </ThemedText>
        <ThemedButton variant="secondary" label={t('common.close')} onPress={() => onDone(false)} />
      </ThemedSurface>
    );
  }

  if (state.phase === 'code') {
    return (
      <Animated.View entering={FadeIn} exiting={FadeOut}>
        <ThemedSurface variant="card" padded style={styles.gap}>
          <View style={styles.field}>
            <ThemedText variant="caption" tone="secondary">
              {t('assistant.pairing.address')}
            </ThemedText>
            <ThemedText variant="monospace" selectable>
              {AGENT_CONNECTOR_URL}
            </ThemedText>
          </View>
          <View style={styles.field}>
            <ThemedText variant="caption" tone="secondary">
              {t('assistant.pairing.code')}
            </ThemedText>
            <ThemedText variant="displayMedium" selectable accessibilityLabel={state.pairing.code.split('').join(' ')}>
              {`${state.pairing.code.slice(0, 4)} ${state.pairing.code.slice(4)}`}
            </ThemedText>
          </View>
          <ThemedText variant="bodySmall" tone="secondary">
            {t('assistant.pairing.codeHint')}
          </ThemedText>
          <View style={styles.row}>
            <View style={styles.flex}>
              <ThemedButton
                fullWidth
                variant="secondary"
                label={t('assistant.pairing.share')}
                onPress={() => void Share.share({ message: AGENT_CONNECTOR_URL })}
              />
            </View>
            <View style={styles.flex}>
              <ThemedButton fullWidth variant="ghost" label={t('common.cancel')} onPress={() => onDone(false)} />
            </View>
          </View>
        </ThemedSurface>
      </Animated.View>
    );
  }

  const { client, rights, busy } = state;
  const answer = async (allow: boolean) => {
    dispatch({ type: 'busy', busy: true });
    try {
      if (allow) await approvePairing(state.pairing, client, rights);
      else await denyPairing(state.pairing);
      onDone(allow);
    } catch {
      dispatch({ type: 'failed', reason: 'failed' });
    }
  };
  return (
    <Animated.View entering={FadeIn} exiting={FadeOut}>
      <ThemedSurface variant="card" padded style={styles.gap}>
        <ThemedText variant="titleLarge">
          {t('assistant.pairing.asking', { name: client.domain ?? client.name })}
        </ThemedText>
        <ThemedText variant="bodySmall" tone="secondary">
          {t('assistant.pairing.sendsTo', { host: client.host })}
        </ThemedText>
        {client.domain ? null : (
          <ThemedText variant="bodySmall" tone="error">
            {t('assistant.pairing.unverified')}
          </ThemedText>
        )}
        {RIGHTS.map((name) => (
          <View key={name} style={styles.switchRow}>
            <ThemedText variant="bodyMedium" style={styles.flex}>
              {t(`assistant.rights.${name}`)}
            </ThemedText>
            <ThemedSwitch
              accessibilityLabel={t(`assistant.rights.${name}`)}
              value={rights[name]}
              disabled={busy}
              onValueChange={(value) => dispatch({ type: 'right', name, value })}
            />
          </View>
        ))}
        <View style={styles.row}>
          <View style={styles.flex}>
            <ThemedButton
              fullWidth
              variant="secondary"
              label={t('assistant.pairing.deny')}
              disabled={busy}
              onPress={() => void answer(false)}
            />
          </View>
          <View style={styles.flex}>
            <ThemedButton
              fullWidth
              label={t('assistant.pairing.allow')}
              loading={busy}
              haptic="success"
              onPress={() => void answer(true)}
            />
          </View>
        </View>
      </ThemedSurface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.md },
  field: { gap: Spacing.xs },
  row: { flexDirection: 'row', gap: Spacing.sm },
  flex: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: 44 },
});
