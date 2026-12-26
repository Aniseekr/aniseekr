// Finds a theme song in Apple's catalogue through the iTunes Search API, for
// its artwork, 30-second preview and store page.
//
// Apple's terms for that content (performance-partners.apple.com/search-api):
// shown only on a page about it, next to a link straight to its store page,
// credited "provided courtesy of iTunes", and previews are streamed, never
// saved. So only the search result is cached here, never audio. The API allows
// about 20 calls a minute per address; the queue below stays under that.
import { CacheService } from './cache-service';

export interface ThemeSong {
  title: string;
  artist: string | null;
}

export interface StoreTrack {
  id: number;
  /** The song's own page on Apple Music / the iTunes Store. */
  url: string;
  previewUrl: string | null;
  artworkUrl: string | null;
}

const FOUND_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MISSING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8_000;
const MIN_GAP_MS = 3_200;
/** The first few answers may go out together; the minute's average still holds. */
const BURST = 4;

/** Theme songs reach the page as `"Title" by Artist` (or just `"Title"`). */
export function parseThemeSong(line: string): ThemeSong {
  const match = /^"(.+)"(?: by (.+))?$/s.exec(line.trim());
  return match
    ? { title: match[1], artist: match[2]?.trim() || null }
    : { title: line.trim(), artist: null };
}

const plain = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]/gu, '');

interface SearchRow {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  trackViewUrl?: string;
  previewUrl?: string;
  artworkUrl100?: string;
}

/**
 * The row that is this song, or null. Title and artist must both agree: a
 * karaoke, instrumental or cover version is not the song on the page.
 */
export function matchTrack(song: ThemeSong, rows: readonly SearchRow[]): StoreTrack | null {
  if (!song.artist) return null;
  const title = plain(song.title);
  const artist = plain(song.artist);
  if (!title || !artist) return null;
  for (const row of rows) {
    if (!row.trackId || !row.trackName || !row.artistName || !row.trackViewUrl) continue;
    if (plain(row.trackName) !== title) continue;
    const by = plain(row.artistName);
    // Bangumi often adds the characters or members to a unit's name.
    if (!by || !(artist.includes(by) || by.includes(artist))) continue;
    return {
      id: row.trackId,
      url: row.trackViewUrl,
      previewUrl: row.previewUrl ?? null,
      artworkUrl: row.artworkUrl100?.replace('100x100', '200x200') ?? null,
    };
  }
  return null;
}

const keyFor = (song: ThemeSong, country: string) =>
  `itunes-song:v1:${country}:${plain(song.title)}|${plain(song.artist ?? '')}`;

type Kept = { track: StoreTrack | null };

let sent: number[] = [];
let queue: Promise<unknown> = Promise.resolve();

/** One search at a time, `BURST` quickly and then one every `MIN_GAP_MS`. */
function paced<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(async () => {
    sent = sent.filter((at) => Date.now() - at < MIN_GAP_MS * BURST);
    if (sent.length >= BURST) {
      const wait = sent[0] + MIN_GAP_MS * BURST - Date.now();
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, wait)));
    }
    sent.push(Date.now());
    return run();
  });
  queue = next.catch(() => undefined);
  return next;
}

async function search(song: ThemeSong, country: string): Promise<StoreTrack | null> {
  const key = keyFor(song, country);
  const kept = await CacheService.get<Kept>(key);
  if (kept) return kept.track;
  const params = new URLSearchParams({
    term: `${song.title} ${song.artist}`,
    country,
    media: 'music',
    entity: 'song',
    lang: 'ja_jp',
    limit: '10',
  });
  const track = await paced(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`https://itunes.apple.com/search?${params}`, {
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { results?: SearchRow[] };
      return matchTrack(song, body.results ?? []);
    } finally {
      clearTimeout(timer);
    }
  });
  void CacheService.set(key, { track } satisfies Kept, track ? FOUND_TTL_MS : MISSING_TTL_MS);
  return track;
}

/** What the device already knows: a track, null for "not in the store", undefined for "not asked". */
export function findStoreTrackSync(
  song: ThemeSong,
  country: string
): StoreTrack | null | undefined {
  const local = CacheService.getSync<Kept>(keyFor(song, country));
  if (local?.track || country === 'JP') return local ? local.track : undefined;
  const japan = CacheService.getSync<Kept>(keyFor(song, 'JP'));
  return japan ? japan.track : undefined;
}

/** The song in the reader's own store, else in Japan's. Rejects when Apple cannot be reached. */
export async function findStoreTrack(song: ThemeSong, country: string): Promise<StoreTrack | null> {
  if (!song.artist) return null;
  const local = await search(song, country);
  return local ?? (country === 'JP' ? null : search(song, 'JP'));
}
