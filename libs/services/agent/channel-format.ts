/**
 * The agent channel's documents (docs/AGENT.md). A channel joins one AI assistant to one phone. It carries two sealed
 * documents with one writer each: `state`, written by the phone (what the user lets this assistant see), and `inbox`,
 * written by the Worker (proposals that wait until the user confirms them in the app).
 *
 * Both are sealed with a key only the phone and the assistant's sign-in hold; the database keeps neither the key nor
 * plain text. The Worker opens them while it answers a call, so NEVER call this end-to-end encrypted.
 *
 * THIS FILE EXISTS TWICE and must stay identical: aniseekr-atlas-api/src/agent/channel-format.ts and
 * aniseekr/libs/services/agent/channel-format.ts. It imports nothing but valibot and @noble, and uses no WebCrypto,
 * TextDecoder, atob or Buffer: the app's JS engine has none of them. Randomness is passed in.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as v from 'valibot';

export type RandomBytes = (n: number) => Uint8Array;

/* ---------- text and base64url ---------- */

function utf8(text: string): Uint8Array {
  const out: number[] = [];
  for (const char of text) {
    const c = char.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** Only ever reads what `utf8` wrote and the cipher authenticated, so malformed input is not handled beyond not looping. */
function fromUtf8(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i]!;
    const more = b < 0x80 ? 0 : b < 0xe0 ? 1 : b < 0xf0 ? 2 : 3;
    let c = more === 0 ? b : b & (0x3f >> more);
    for (let k = 1; k <= more; k++) c = (c << 6) | ((bytes[i + k] ?? 0) & 63);
    out += String.fromCodePoint(c);
    i += more + 1;
  }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function b64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1], bytes[i + 2]];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    if (b !== undefined) out += B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    if (c !== undefined) out += B64[c & 63]!;
  }
  return out;
}

export function unb64(text: string): Uint8Array {
  const out: number[] = [];
  let bits = 0;
  let held = 0;
  for (const char of text) {
    const value = B64.indexOf(char);
    if (value < 0) throw new Error('not base64url');
    held = (held << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((held >> bits) & 255);
    }
  }
  return Uint8Array.from(out);
}

/* ---------- sealing: XChaCha20-Poly1305, base64url(24-byte nonce + ciphertext) ---------- */

const NONCE = 24;
const TAG = 16;
const subkey = (key: Uint8Array, label: string): Uint8Array => hkdf(sha256, key, undefined, utf8(label), 32);

function sealJson(key: Uint8Array, context: string, value: unknown, random: RandomBytes): string {
  const nonce = random(NONCE);
  const sealed = xchacha20poly1305(key, nonce, utf8(context)).encrypt(utf8(JSON.stringify(value)));
  const out = new Uint8Array(NONCE + sealed.length);
  out.set(nonce);
  out.set(sealed, NONCE);
  return b64(out);
}

/** The value, or null when it was sealed with another key or context, was altered, or is not JSON. */
function openJson(key: Uint8Array, context: string, sealed: string): unknown {
  try {
    const bytes = unb64(sealed);
    return JSON.parse(fromUtf8(xchacha20poly1305(key, bytes.subarray(0, NONCE), utf8(context)).decrypt(bytes.subarray(NONCE))));
  } catch {
    return null;
  }
}

const sealedLength = (value: unknown): number => Math.ceil(((NONCE + utf8(JSON.stringify(value)).length + TAG) * 4) / 3);

/* ---------- limits ---------- */

export const AGENT_LIMITS = {
  /** Tracked works in `state`, most recently changed first. */
  library: 400,
  folders: 60,
  visited: 300,
  planDays: 14,
  /** Stops in one proposed plan: each is a file the Worker reads, and a request may read 50. */
  planStops: 30,
  /** Works one library proposal may change or add. */
  changes: 40,
  /** Proposals that wait at once. */
  waiting: 12,
  answers: 40,
  /** Characters of one sealed document. */
  sealed: 100_000,
} as const;

/* ---------- channel ---------- */

/** `id` names the row, `key` seals both documents, `token` is the phone's own; all base64url. */
export type AgentChannel = { id: string; key: string; token: string };
export const newAgentChannel = (random: RandomBytes): AgentChannel => ({ id: b64(random(16)), key: b64(random(32)), token: b64(random(32)) });

const rights = v.object({ library: v.boolean(), pilgrimage: v.boolean(), changes: v.boolean() });
export type AgentRights = v.InferOutput<typeof rights>;
export const agentRightsSchema = rights;
export const NO_RIGHTS: AgentRights = { library: false, pilgrimage: false, changes: false };

/* ---------- shared pieces ---------- */

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const time = v.pipe(v.number(), v.integer(), v.minValue(0));
const day = v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/));
const anilist = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(99_999_999));
const title = v.pipe(v.string(), v.minLength(1), v.maxLength(200));
export const STATUSES = ['watching', 'completed', 'on_hold', 'dropped', 'planned'] as const;
const status = v.picklist(STATUSES);
/** As the user sees it: 0.5 to 10. The app keeps ten times this. */
const score = v.pipe(v.number(), v.minValue(0.5), v.maxValue(10));
const count = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(9999));
const folderName = v.pipe(v.string(), v.minLength(1), v.maxLength(40));
const spot = v.pipe(v.string(), v.minLength(1), v.maxLength(160));
/** A scene as Atlas names it: the episode as written (第10話) and the time into it (9:52). */
const episode = v.pipe(v.string(), v.minLength(1), v.maxLength(40));
const sceneTime = v.pipe(v.string(), v.regex(/^\d{1,3}:\d{2}(:\d{2})?$/));
const stop = v.object({ spot, episode: v.optional(episode), time: v.optional(sceneTime) });
const dayName = v.pipe(v.string(), v.maxLength(80));

/* ---------- state: phone → assistant ---------- */

const libraryItem = v.object({
  /** The app's own key: the AniList id as text, or `mal_42` for a work with no AniList entry. */
  id,
  al: v.optional(anilist),
  title,
  st: status,
  sc: v.optional(score),
  p: v.optional(count),
  n: v.optional(count),
  s: v.optional(day),
  c: v.optional(day),
  /** When this entry last changed on the phone. */
  u: v.optional(day),
  f: v.optional(v.array(id)),
});
export type AgentLibraryItem = v.InferOutput<typeof libraryItem>;

export const agentAnswerSchema = v.object({ id, result: v.picklist(['applied', 'declined']), at: time });
export type AgentAnswer = v.InferOutput<typeof agentAnswerSchema>;

const stateSchema = v.object({
  v: v.literal(1),
  at: time,
  rights,
  library: v.optional(v.object({
    total: count,
    items: v.pipe(v.array(libraryItem), v.maxLength(AGENT_LIMITS.library)),
    folders: v.pipe(v.array(v.object({ id, name: folderName, n: count })), v.maxLength(AGENT_LIMITS.folders)),
  })),
  pilgrimage: v.optional(v.object({
    plan: v.pipe(v.array(v.object({ name: dayName, stops: v.array(stop) })), v.maxLength(AGENT_LIMITS.planDays)),
    visited: v.pipe(v.array(v.object({ spot, on: v.optional(day) })), v.maxLength(AGENT_LIMITS.visited)),
  })),
  answers: v.pipe(v.array(agentAnswerSchema), v.maxLength(AGENT_LIMITS.answers)),
});
export type AgentState = v.InferOutput<typeof stateSchema>;

/** Changes only when what the assistant would read changes: the phone uploads on a new key, not on a timer. */
export const agentStateKey = ({ at: _at, ...content }: AgentState): string => b64(sha256(utf8(JSON.stringify(content))).slice(0, 12));

/* ---------- proposals: assistant → phone ---------- */

export const proposedPlanSchema = v.strictObject({
  mode: v.picklist(['replace', 'append']),
  days: v.pipe(
    v.array(v.strictObject({ name: v.optional(dayName, ''), stops: v.pipe(v.array(v.strictObject(stop.entries)), v.minLength(1)) })),
    v.minLength(1),
    v.maxLength(AGENT_LIMITS.planDays),
    v.check((days) => days.reduce((sum, d) => sum + d.stops.length, 0) <= AGENT_LIMITS.planStops, `A plan holds at most ${AGENT_LIMITS.planStops} stops.`),
  ),
});
export type ProposedPlan = v.InferOutput<typeof proposedPlanSchema>;

export const proposedChangeSchema = v.strictObject({
  anilist_id: anilist,
  status: v.optional(status),
  progress: v.optional(count),
  score: v.optional(score),
  started: v.optional(day),
  completed: v.optional(day),
  folders: v.optional(v.pipe(v.array(folderName), v.maxLength(8))),
});
export const proposedChangesSchema = v.pipe(
  v.array(proposedChangeSchema),
  v.minLength(1),
  v.maxLength(AGENT_LIMITS.changes),
  v.check((list) => new Set(list.map((c) => c.anilist_id)).size === list.length, 'Each work can appear once.'),
  v.check((list) => list.every(({ anilist_id: _id, ...rest }) => Object.values(rest).some((value) => value !== undefined)), 'Each entry needs at least one field to set.'),
);

/** A change as it waits: the Worker adds the title from its own catalog, so the app never shows a name the assistant made up. */
const waitingChange = v.object({ ...proposedChangeSchema.entries, title, total: v.optional(count) });
export type WaitingChange = v.InferOutput<typeof waitingChange>;

/** A stop as it waits: the Worker adds the place's work and name from Atlas, so the app can show it before it has the work's file. */
const waitingStop = v.object({ ...stop.entries, work: v.pipe(v.string(), v.minLength(1), v.maxLength(120)), name: v.pipe(v.string(), v.maxLength(200)) });
export type WaitingStop = v.InferOutput<typeof waitingStop>;

const stamp = { id, at: time };
const proposalSchema = v.variant('kind', [
  v.object({ ...stamp, kind: v.literal('plan'), mode: v.picklist(['replace', 'append']), days: v.array(v.object({ name: dayName, stops: v.array(waitingStop) })) }),
  v.object({ ...stamp, kind: v.literal('library'), changes: v.array(waitingChange) }),
]);
export type AgentProposal = v.InferOutput<typeof proposalSchema>;
const inboxSchema = v.object({ v: v.literal(1), items: v.array(v.unknown()) });

/** The inbox with `next` added, or null when it would not fit. */
export function mergeProposals(waiting: readonly AgentProposal[], next: AgentProposal): AgentProposal[] | null {
  const items = [...waiting, next];
  return items.length > AGENT_LIMITS.waiting || sealedLength({ v: 1, items }) > AGENT_LIMITS.sealed ? null : items;
}

/* ---------- the two documents ---------- */

type Keyed = Pick<AgentChannel, 'id' | 'key'>;
const LABEL = 'ani-agent-enc';
const seal = ({ id: channel, key }: Keyed, slot: 'state' | 'inbox', value: unknown, random: RandomBytes) =>
  sealJson(subkey(unb64(key), LABEL), `${channel}.${slot}`, value, random);
const open = ({ id: channel, key }: Keyed, slot: 'state' | 'inbox', sealed: string) =>
  sealed.length > AGENT_LIMITS.sealed ? null : openJson(subkey(unb64(key), LABEL), `${channel}.${slot}`, sealed);

/** Drops the oldest library entries, then the oldest visits, until the document fits. */
export function sealAgentState(channel: Keyed, state: AgentState, random: RandomBytes): string {
  const items = [...(state.library?.items ?? [])];
  const visited = [...(state.pilgrimage?.visited ?? [])];
  const fitted = (): AgentState => ({
    ...state,
    ...(state.library && { library: { ...state.library, items } }),
    ...(state.pilgrimage && { pilgrimage: { ...state.pilgrimage, visited } }),
  });
  while (sealedLength(fitted()) > AGENT_LIMITS.sealed && (items.length > 0 || visited.length > 0)) {
    if (items.length > 0) items.pop();
    else visited.pop();
  }
  return seal(channel, 'state', fitted(), random);
}

/** Null when it was not sealed for this channel or is not a state this version reads. */
export function openAgentState(channel: Keyed, sealed: string): AgentState | null {
  const parsed = v.safeParse(stateSchema, open(channel, 'state', sealed));
  return parsed.success ? parsed.output : null;
}

export const sealAgentInbox = (channel: Keyed, items: readonly AgentProposal[], random: RandomBytes): string => seal(channel, 'inbox', { v: 1, items }, random);

/**
 * A proposal this version does not know is skipped, and `skipped` counts them: the phone must not report an inbox as
 * dealt with while it holds something it could not read. Null when the document was not sealed for this channel.
 */
export function readAgentInbox(channel: Keyed, sealed: string): { items: AgentProposal[]; skipped: number } | null {
  const parsed = v.safeParse(inboxSchema, open(channel, 'inbox', sealed));
  if (!parsed.success) return null;
  const items = parsed.output.items.flatMap((item) => {
    const one = v.safeParse(proposalSchema, item);
    return one.success ? [one.output] : [];
  });
  return { items, skipped: parsed.output.items.length - items.length };
}

export const openAgentInbox = (channel: Keyed, sealed: string): AgentProposal[] | null => readAgentInbox(channel, sealed)?.items ?? null;
