// AI assistants the user connected (the agent channel: aniseekr-atlas-api/docs/AGENT.md).
// What is not secret lives in MMKV so the settings screen paints on frame 1; each
// connection's document key and phone token live in SecureStore.
import * as SecureStore from 'expo-secure-store';
import { kvGet, kvSet } from '../storage/app-storage';
import { AGENT_CONNECTIONS_STORAGE_KEY } from '../storage/keys';
import type { AgentAnswer, AgentChannel, AgentProposal, AgentRights } from './channel-format';

export interface AgentConnection {
  id: string;
  /** What the assistant calls itself. Only `domain` is proven by the sign-in. */
  name: string;
  domain: string | null;
  host: string;
  rights: AgentRights;
  connectedAt: number;
  /** Hash of the last uploaded state: an unchanged one is not uploaded again. */
  stateKey?: string;
  syncedAt?: number;
  /** Proposals read from the inbox that the user has not answered. */
  waiting: AgentProposal[];
  /** The user ended it but the server has not confirmed yet: hidden, and ended again on the next sync. */
  ending?: boolean;
  /** The inbox revision `waiting` was read at. */
  inboxRev?: number;
  answers: AgentAnswer[];
}

type Secrets = Pick<AgentChannel, 'key' | 'token'>;
const secretName = (id: string) => `aniseekr.agent.${id.replace(/[^A-Za-z0-9._-]/g, '.')}`;

let cache: AgentConnection[] | null = null;
const listeners = new Set<(list: AgentConnection[]) => void>();

export function loadConnectionsSync(): AgentConnection[] {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(kvGet(AGENT_CONNECTIONS_STORAGE_KEY) ?? '[]') as unknown;
    cache = Array.isArray(parsed) ? (parsed as AgentConnection[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function save(list: AgentConnection[]): void {
  cache = list;
  kvSet(AGENT_CONNECTIONS_STORAGE_KEY, JSON.stringify(list));
  listeners.forEach((listener) => listener(list));
}

export function subscribeConnections(listener: (list: AgentConnection[]) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function addConnection(
  connection: AgentConnection,
  secrets: Secrets
): Promise<void> {
  await SecureStore.setItemAsync(secretName(connection.id), JSON.stringify(secrets));
  save([...loadConnectionsSync().filter((c) => c.id !== connection.id), connection]);
}

export function patchConnection(id: string, patch: Partial<AgentConnection>): void {
  const list = loadConnectionsSync();
  if (!list.some((c) => c.id === id)) return;
  save(list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
}

export async function removeConnection(id: string): Promise<void> {
  save(loadConnectionsSync().filter((c) => c.id !== id));
  await SecureStore.deleteItemAsync(secretName(id)).catch(() => undefined);
}

/** Null only when the secret is truly not there. A keychain that cannot be read right now throws. */
export async function channelOf(id: string): Promise<AgentChannel | null> {
  const raw = await SecureStore.getItemAsync(secretName(id));
  if (!raw) return null;
  let secrets: Partial<Secrets> | null = null;
  try {
    secrets = JSON.parse(raw) as Partial<Secrets>;
  } catch {
    return null;
  }
  return typeof secrets?.key === 'string' && typeof secrets.token === 'string'
    ? { id, key: secrets.key, token: secrets.token }
    : null;
}

export function waitingCount(list: AgentConnection[] = loadConnectionsSync()): number {
  return list.reduce((sum, c) => sum + (c.ending ? 0 : c.waiting.length), 0);
}

export function __resetAgentStoreForTests(): void {
  cache = null;
  listeners.clear();
}
