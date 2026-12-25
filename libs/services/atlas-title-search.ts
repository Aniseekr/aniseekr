// Title search in the Atlas index: one static file per query, matched on the
// device, no Worker request. Contract: docs/SEARCH-INDEX.md in aniseekr-atlas-api;
// `normalizeTitle` and `titleShardOf` must stay equal to its src/text.ts.
import { fetchAtlasTitleShard } from './atlas-static';

type TitleRow = [id: number, title: string, lang: string];
/** The longest the comparison holds the JS thread (a common key has 6,000 rows). */
const SLICE_MS = 4;

export interface AtlasTitleHit {
  id: number;
  title: string;
  lang: string;
  /** 0 the whole title, 1 its start, 2 somewhere inside. */
  rank: 0 | 1 | 2;
}

export function normalizeTitle(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s・･\-‐ー〜~!！?？:：'’"“”()（）「」『』【】、。,.]/g, '');
}

function utf8Bytes(text: string): number[] {
  const encoded = encodeURIComponent(text);
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === '%') {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(encoded.charCodeAt(i));
  }
  return bytes;
}

/** FNV-1a over UTF-8, low byte, as two hex digits. */
export function titleShardOf(key: string): string {
  let h = 0x811c9dc5;
  for (const byte of utf8Bytes(key)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h & 0xff).toString(16).padStart(2, '0');
}

/**
 * The rows filed under `key`, cut out of a shard's text without parsing the rest.
 * Quotes inside titles are escaped, so `"key":[[` occurs only as a key; `]]` can
 * occur in a title, so a cut that does not parse is extended to the next one.
 */
export function titleRowsOf(shard: string, key: string): TitleRow[] {
  const label = `${JSON.stringify(key)}:`;
  const at = shard.indexOf(`${label}[[`);
  if (at < 0) return [];
  const start = at + label.length;
  for (let end = shard.indexOf(']]', start); end >= 0; end = shard.indexOf(']]', end + 1)) {
    try {
      return JSON.parse(shard.slice(start, end + 2)) as TitleRow[];
    } catch {
      // `]]` was inside a title.
    }
  }
  return [];
}

/** One hit per work: whole-title matches first, then title starts, then the rest; shorter titles first. */
export async function matchTitles(rows: TitleRow[], query: string): Promise<AtlasTitleHit[]> {
  const q = normalizeTitle(query);
  const best = new Map<number, AtlasTitleHit & { length: number }>();
  let sliceStart = Date.now();
  for (let i = 0; i < rows.length; i++) {
    if (i % 16 === 0 && Date.now() - sliceStart >= SLICE_MS) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      sliceStart = Date.now();
    }
    const [id, title, lang] = rows[i];
    const n = normalizeTitle(title);
    if (!n.includes(q)) continue;
    const rank = n === q ? 0 : n.startsWith(q) ? 1 : 2;
    const prev = best.get(id);
    if (!prev || rank < prev.rank || (rank === prev.rank && n.length < prev.length)) {
      best.set(id, { id, title, lang, rank, length: n.length });
    }
  }
  return [...best.values()]
    .sort((a, b) => a.rank - b.rank || a.length - b.length || a.id - b.id)
    .map(({ length: _length, ...hit }) => hit);
}

/** Hits over every spelling of the query. Never throws; no index or no match is an empty list. */
export async function searchAtlasTitles(variants: string[]): Promise<AtlasTitleHit[]> {
  const lists = await Promise.all(
    variants.map(async (variant) => {
      const chars = [...normalizeTitle(variant)].slice(0, 2);
      if (chars.length < 2) return [];
      const key = chars.join('');
      const shard = await fetchAtlasTitleShard(titleShardOf(key));
      return shard ? matchTitles(titleRowsOf(shard, key), variant) : [];
    })
  );
  const seen = new Set<number>();
  return lists
    .flat()
    .sort((a, b) => a.rank - b.rank)
    .filter((hit) => !seen.has(hit.id) && !!seen.add(hit.id));
}
