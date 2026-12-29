// The phone's calls to the agent channel Worker. Every call is the app's own
// (bearer = this phone's token for the channel); nothing here is called by a page.
import type { AgentChannel, AgentRights } from './channel-format';

export const AGENT_ORIGIN = (
  process.env.EXPO_PUBLIC_AGENT_ORIGIN ?? 'https://mcp.aniseekr.moe'
).replace(/\/$/, '');
/** What the user adds to their assistant as a connector. */
export const AGENT_CONNECTOR_URL = `${AGENT_ORIGIN}/mcp`;

export class AgentHttpError extends Error {
  constructor(readonly status: number) {
    super(`agent channel ${status}`);
  }
}

export interface PairingClient {
  name: string;
  domain: string | null;
  host: string;
  local: boolean;
}
export type PairingStep = 'open' | 'asked' | 'approved' | 'denied';

async function call(
  channel: Pick<AgentChannel, 'token'>,
  method: string,
  path: string,
  body?: unknown
): Promise<Response> {
  const res = await fetch(`${AGENT_ORIGIN}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${channel.token}`,
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new AgentHttpError(res.status);
  return res;
}

export async function startPairing(
  channel: AgentChannel
): Promise<{ code: string; expires: number }> {
  const res = await call(channel, 'POST', '/v1/pair', { channel: channel.id, key: channel.key });
  return (await res.json()) as { code: string; expires: number };
}

export async function readPairing(
  channel: AgentChannel,
  code: string
): Promise<{ step: PairingStep; client: PairingClient | null }> {
  const res = await call(channel, 'GET', `/v1/pair/${code}`);
  return (await res.json()) as { step: PairingStep; client: PairingClient | null };
}

export async function answerPairing(
  channel: AgentChannel,
  code: string,
  answer: { approve: false } | { approve: true; rights: AgentRights; state: string }
): Promise<void> {
  await call(channel, 'POST', `/v1/pair/${code}`, answer);
}

export async function readChannel(
  channel: AgentChannel
): Promise<{ linked: boolean; rev: number; inbox: string | null }> {
  const res = await call(channel, 'GET', `/v1/c/${channel.id}`);
  return (await res.json()) as { linked: boolean; rev: number; inbox: string | null };
}

export async function writeChannel(
  channel: AgentChannel,
  body: { rights: AgentRights; state: string; handled?: number }
): Promise<void> {
  await call(channel, 'PUT', `/v1/c/${channel.id}`, body);
}

export async function deleteChannel(channel: AgentChannel): Promise<void> {
  await call(channel, 'DELETE', `/v1/c/${channel.id}`);
}
