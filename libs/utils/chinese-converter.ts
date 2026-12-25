/**
 * Client-side Simplified ↔ Traditional Chinese conversion via OpenCC.
 *
 * We use the `s2twp` (Simplified → Traditional Taiwan with phrases) and
 * `tw2sp` (reverse) configs because Aniseekr's default Chinese language
 * priority is `繁體中文 🇹🇼`. The "with phrases" variant translates Mainland
 * vocabulary to Taiwan vocabulary (软件→軟體, 视频→影片, 高达→鋼彈) on top
 * of plain character form conversion.
 *
 * Converters are lazy singletons so the ~1 MB dictionary trie is built only
 * when first needed (typically on the first anime detail render after launch).
 *
 * Both conversions are effectively idempotent: re-running `toTraditional` on
 * already-traditional text leaves it unchanged (the trie has no entries for
 * those characters). The non-CJK fast path skips Latin / kana / digit inputs
 * entirely.
 */
import { Locale, Trie, type ConverterFunction, type DictLike } from 'opencc-js';

// Covers CJK Unified Ideographs + Extension A + Compatibility Ideographs.
// Extension B (U+20000+) is rare in anime titles and skipped for performance.
const CJK_RE = /[㐀-鿿豈-﫿]/;

/**
 * opencc-js's Trie with flat storage. The library keeps one Map per character
 * of every phrase, which took about 0.2 s of JS thread to build per converter;
 * one Map of whole phrases plus the phrase lengths each first character has
 * gives the same longest match. Segmenting and converting are the library's.
 */
class FlatTrie extends Trie {
  private readonly words = new Map<string, string>();
  /** First UTF-16 unit → the lengths of its phrases, longest first. */
  private readonly lengths = new Map<string, number[]>();

  override addWord(source: string, replacement: string): void {
    this.words.set(source, replacement);
    const first = source[0];
    const known = this.lengths.get(first);
    if (!known) this.lengths.set(first, [source.length]);
    else if (!known.includes(source.length)) {
      known.push(source.length);
      known.sort((a, b) => b - a);
    }
  }

  matchPrefix(s: string, i: number): { end: number; value: string } | null {
    const lengths = this.lengths.get(s[i]);
    if (!lengths) return null;
    for (const length of lengths) {
      if (i + length > s.length) continue;
      const value = this.words.get(s.slice(i, i + length));
      if (value !== undefined) return { end: i + length, value };
    }
    return null;
  }
}

// One trie per dictionary, shared: s2twp splits by the phrase table and then
// converts with the same table, and s2tw needs all of it again.
const tries = new Map<DictLike, FlatTrie>();

function trieOf(dict: DictLike): FlatTrie {
  let trie = tries.get(dict);
  if (!trie) {
    trie = new FlatTrie();
    trie.loadDict(dict);
    tries.set(dict, trie);
  }
  return trie;
}

/** Several dictionaries as one: the longest match, the earlier dictionary on a tie. */
class GroupTrie extends Trie {
  constructor(private readonly members: readonly FlatTrie[]) {
    super();
  }

  matchPrefix(s: string, i: number): { end: number; value: string } | null {
    let best: { end: number; value: string } | null = null;
    for (const trie of this.members) {
      const match = trie.matchPrefix(s, i);
      if (match && (!best || match.end > best.end)) best = match;
    }
    return best;
  }
}

const groupOf = (dicts: readonly DictLike[]): Trie =>
  dicts.length === 1 ? trieOf(dicts[0]) : new GroupTrie(dicts.map(trieOf));

type ConverterConfig = 's2tw' | 's2twp' | 'tw2sp';

function stepsOf(config: ConverterConfig) {
  return (
    Locale as unknown as {
      configs: Record<
        string,
        {
          normalizationChain: DictLike[][];
          segmentation: DictLike[];
          conversionChain: DictLike[][];
        }
      >;
    }
  ).configs[config];
}

/** The library's own steps for `config`: normalise, split into phrases, convert each. */
function buildConverter(config: ConverterConfig): ConverterFunction {
  const { normalizationChain, segmentation, conversionChain } = stepsOf(config);
  const normalize = normalizationChain.map(groupOf);
  const splitter = groupOf(segmentation);
  const steps = conversionChain.map(groupOf);
  return (input: string) =>
    steps
      .reduce(
        (segments, trie) => segments.map((segment) => trie.convert(segment)),
        splitter.segment(normalize.reduce((text, trie) => trie.convert(text), input))
      )
      .join('');
}

let _s2twp: ConverterFunction | null = null;
let _tw2sp: ConverterFunction | null = null;

function s2twp(): ConverterFunction {
  if (_s2twp == null) {
    _s2twp = buildConverter('s2twp');
  }
  return _s2twp;
}

function tw2sp(): ConverterFunction {
  if (_tw2sp == null) {
    _tw2sp = buildConverter('tw2sp');
  }
  return _tw2sp;
}

/** JS-thread time one slice of `warmChineseConverter` may take. */
const WARM_SLICE_MS = 6;

/**
 * Loads the dictionaries a Chinese interface will need, a few milliseconds at a
 * time with the thread free in between, so that no title has to pay for them in
 * one block. A conversion that comes earlier builds what is missing itself.
 */
export async function warmChineseConverter(language: string): Promise<void> {
  const config: ConverterConfig | null =
    language === 'zh-Hant' ? 's2twp' : language === 'zh-Hans' ? 'tw2sp' : null;
  if (!config) return;
  const { normalizationChain, segmentation, conversionChain } = stepsOf(config);
  const dicts = new Set([...normalizationChain, segmentation, ...conversionChain].flat());
  for (const dict of dicts) {
    if (tries.has(dict)) continue;
    const trie = new FlatTrie();
    const rows = typeof dict === 'string' ? dict.split('|') : dict;
    let at = 0;
    while (at < rows.length) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const until = Date.now() + WARM_SLICE_MS;
      while (at < rows.length && Date.now() < until) {
        // Date.now() per row would cost as much as the row.
        for (const end = Math.min(at + 200, rows.length); at < end; at++) {
          const row = rows[at];
          const [source, replacement] = typeof row === 'string' ? row.split(' ') : row;
          trie.addWord(source, replacement);
        }
      }
    }
    if (!tries.has(dict)) tries.set(dict, trie);
  }
}

/** True when the input contains at least one CJK ideograph. */
export function containsChinese(input: string): boolean {
  return CJK_RE.test(input);
}

/**
 * Convert Simplified Chinese to Traditional (Taiwan with phrases).
 * Returns the input unchanged for empty / non-CJK strings.
 */
export function toTraditional(input: string): string {
  if (!input || !containsChinese(input)) return input;
  return s2twp()(input);
}

let _s2tw: ConverterFunction | null = null;

/**
 * Simplified to Traditional, characters only. For names, credits and titles:
 * the phrase tables swap in Taiwan's computing vocabulary, which turned the
 * staff role 脚本 (script) into 指令碼.
 */
export function toTraditionalCharacters(input: string): string {
  if (!input || !containsChinese(input)) return input;
  _s2tw ??= buildConverter('s2tw');
  return _s2tw(input);
}

/**
 * Convert Traditional Chinese (Taiwan or generic) to Simplified.
 * Returns the input unchanged for empty / non-CJK strings.
 */
export function toSimplified(input: string): string {
  if (!input || !containsChinese(input)) return input;
  return tw2sp()(input);
}

/**
 * Stable alias for callers that pre-date the `toTraditional` rename. Kept so
 * existing call sites in `UnifiedAnimeItem` don't need to churn.
 */
export const convertSimplifiedToTraditional = toTraditional;

/** Null/undefined-tolerant wrapper around `toTraditional`. */
export function convertOptionalToTraditional(
  input: string | null | undefined
): string | null | undefined {
  if (input === null || input === undefined) return input;
  return toTraditional(input);
}

/** Null/undefined-tolerant wrapper around `toSimplified`. */
export function convertOptionalToSimplified(
  input: string | null | undefined
): string | null | undefined {
  if (input === null || input === undefined) return input;
  return toSimplified(input);
}

/**
 * Return the deduped set of S/T variants for a search query. Non-CJK inputs
 * pass through as a single-element array so callers can iterate uniformly.
 *
 * Order: original first, then the variant(s) that differ from it. The original
 * stays in slot 0 so caches keyed on the user's literal input still hit.
 */
export function expandSearchVariants(query: string): string[] {
  if (!query || !containsChinese(query)) return [query];
  const variants = new Set<string>([query]);
  const trad = toTraditional(query);
  const simp = toSimplified(query);
  if (trad !== query) variants.add(trad);
  if (simp !== query) variants.add(simp);
  return Array.from(variants);
}
