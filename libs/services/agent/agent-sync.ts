// Keeps each connected assistant's two documents current: uploads the phone's
// state when what the assistant would read has changed, and reads the inbox.
// Runs when the app comes to the foreground and after the user answers a proposal.
import * as Crypto from 'expo-crypto';
import { Logger } from '../../utils/logger';
import { buildAgentState } from './agent-state';
import { applyProposal } from './agent-apply';
import {
  AgentHttpError,
  answerPairing,
  deleteChannel,
  readChannel,
  readPairing,
  startPairing,
  writeChannel,
  type PairingClient,
} from './agent-client';
import {
  addConnection,
  channelOf,
  loadConnectionsSync,
  patchConnection,
  removeConnection,
  type AgentConnection,
} from './agent-store';
import {
  AGENT_LIMITS,
  agentStateKey,
  newAgentChannel,
  openAgentInbox,
  sealAgentState,
  type AgentChannel,
  type AgentProposal,
  type AgentRights,
} from './channel-format';

const random = (n: number) => Crypto.getRandomBytes(n);
/** An unchanged state is still uploaded this often, so the server does not let it expire. */
const KEEP_ALIVE_MS = 20 * 60 * 60 * 1000;

const connection = (id: string) => loadConnectionsSync().find((c) => c.id === id);

/** Uploads when the content changed, the keep-alive is due, or the inbox was dealt with. */
async function upload(channel: AgentChannel, force = false): Promise<void> {
  const current = connection(channel.id);
  if (!current) return;
  const state = await buildAgentState(current.rights, current.answers);
  const stateKey = agentStateKey(state);
  // The inbox the phone read is done with once every proposal in it has an answer.
  const handled =
    current.inboxRev !== undefined && current.waiting.length === 0 ? current.inboxRev : undefined;
  const due = !current.syncedAt || Date.now() - current.syncedAt > KEEP_ALIVE_MS;
  if (!force && !due && stateKey === current.stateKey && handled === undefined) return;
  await writeChannel(channel, {
    rights: current.rights,
    state: sealAgentState(channel, state, random),
    ...(handled !== undefined && { handled }),
  });
  patchConnection(channel.id, {
    stateKey,
    syncedAt: Date.now(),
    ...(handled !== undefined && { inboxRev: undefined }),
  });
}

async function syncOne(id: string): Promise<void> {
  const channel = await channelOf(id);
  if (!channel) return void (await removeConnection(id));
  try {
    const row = await readChannel(channel);
    const answered = new Set((connection(id)?.answers ?? []).map((a) => a.id));
    const inbox = row.inbox ? (openAgentInbox(channel, row.inbox) ?? []) : [];
    patchConnection(id, {
      waiting: inbox.filter((p) => !answered.has(p.id)),
      inboxRev: row.inbox ? row.rev : undefined,
    });
    await upload(channel);
  } catch (error) {
    // The server no longer has it (ended there, or expired): it is gone here too.
    if (error instanceof AgentHttpError && (error.status === 404 || error.status === 401)) {
      await removeConnection(id);
    } else {
      Logger.warn('[agent] sync failed', error);
    }
  }
}

let running: Promise<void> | null = null;
/** Reads every connection's inbox and uploads what changed. Calls made while one runs share it. */
export function syncAgents(): Promise<void> {
  running ??= Promise.all(loadConnectionsSync().map((c) => syncOne(c.id)))
    .then(() => undefined)
    .finally(() => {
      running = null;
    });
  return running;
}

/** The user's answer to one proposal. Applying throws before anything is recorded. */
export async function answerProposal(
  id: string,
  proposal: AgentProposal,
  result: 'applied' | 'declined'
): Promise<void> {
  if (result === 'applied') await applyProposal(proposal);
  const current = connection(id);
  if (!current) return;
  patchConnection(id, {
    waiting: current.waiting.filter((p) => p.id !== proposal.id),
    answers: [...current.answers, { id: proposal.id, result, at: Date.now() }].slice(
      -AGENT_LIMITS.answers
    ),
  });
  const channel = await channelOf(id);
  if (channel) await upload(channel, true).catch((e) => Logger.warn('[agent] answer upload', e));
}

export async function setRights(id: string, rights: AgentRights): Promise<void> {
  patchConnection(id, { rights });
  const channel = await channelOf(id);
  if (channel) await upload(channel, true);
}

/** Ends the connection here whatever the server says; its copy goes with the call or expires. */
export async function disconnect(id: string): Promise<void> {
  const channel = await channelOf(id);
  await removeConnection(id);
  if (channel) await deleteChannel(channel).catch((e) => Logger.warn('[agent] disconnect', e));
}

export async function disconnectAll(): Promise<void> {
  await Promise.all(loadConnectionsSync().map((c) => disconnect(c.id)));
}

/* ---------- pairing ---------- */

export interface Pairing {
  channel: AgentChannel;
  code: string;
  expires: number;
}

export async function beginPairing(): Promise<Pairing> {
  const channel = newAgentChannel(random);
  return { channel, ...(await startPairing(channel)) };
}

export const pairingStatus = (pairing: Pairing) => readPairing(pairing.channel, pairing.code);

export async function approvePairing(
  pairing: Pairing,
  client: PairingClient,
  rights: AgentRights
): Promise<AgentConnection> {
  const state = await buildAgentState(rights, []);
  await answerPairing(pairing.channel, pairing.code, {
    approve: true,
    rights,
    state: sealAgentState(pairing.channel, state, random),
  });
  const made: AgentConnection = {
    id: pairing.channel.id,
    name: client.name,
    domain: client.domain,
    host: client.host,
    rights,
    connectedAt: Date.now(),
    stateKey: agentStateKey(state),
    syncedAt: Date.now(),
    waiting: [],
    answers: [],
  };
  await addConnection(made, { key: pairing.channel.key, token: pairing.channel.token });
  return made;
}

export const denyPairing = (pairing: Pairing) =>
  answerPairing(pairing.channel, pairing.code, { approve: false });
