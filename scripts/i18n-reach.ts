// Anime-data localization reach, measured honestly (plan:
// docs/plans/2026-12-06-i18n-data-localization.md §2).
//
//   bun --preload ./test-setup.ts scripts/i18n-reach.ts [--write]
//
// For every anime in the frozen samples (docs/i18n/samples/2026Q4.json) and
// every app language, walk the registry chain for `title` and `synopsis`
// (libs/i18n/data/source-registry.json) and record which source answered.
// Rules: a failed lookup (network, 429) is a miss, never dropped; Wikipedia
// is split into the anime's own article and a series/source fallback; quality
// gates reject stubs and wrong-script text; an "official" title equal to the
// English/romaji title is reported as same-as-English, not as localized.
// Sources not built yet (tmdb off by D2, mt not built) are skipped; the
// with-MT column counts anime whose English synopsis could be translated.
// Raw responses are cached in node_modules/.cache/i18n-reach so a re-run resumes.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import {
  fetchWikiLinks,
  parseWikiSummary,
  type WikiLinks,
  type WikiSite,
} from '../libs/services/wiki-summary-service';

const ROOT = resolve(import.meta.dir, '..');
const CACHE_DIR = resolve(ROOT, 'node_modules/.cache/i18n-reach');
const UA = 'Aniseekr/1.0 (https://aniseekr.moe)';
mkdirSync(CACHE_DIR, { recursive: true });

type Lang = 'ja' | 'zh' | 'ko' | 'es' | 'pt-BR' | 'fr' | 'ru' | 'de' | 'it' | 'id';
const LANGS: Lang[] = ['ja', 'zh', 'ko', 'es', 'pt-BR', 'fr', 'ru', 'de', 'it', 'id'];
const WIKI: Record<Lang, { site: WikiSite; variant?: string }> = {
  ja: { site: 'ja' },
  zh: { site: 'zh', variant: 'zh-tw' },
  ko: { site: 'ko' },
  es: { site: 'es' },
  'pt-BR': { site: 'pt' },
  fr: { site: 'fr' },
  ru: { site: 'ru' },
  de: { site: 'de' },
  it: { site: 'it' },
  id: { site: 'id' },
};
const MAL_TYPE: Partial<Record<Lang, string>> = { es: 'Spanish', fr: 'French', de: 'German' };

interface Sample {
  id: number;
  idMal: number | null;
}
type Probe<T> = { ok: true; value: T } | { ok: false };

const registry = JSON.parse(
  readFileSync(resolve(ROOT, 'libs/i18n/data/source-registry.json'), 'utf8')
);
const samples = JSON.parse(readFileSync(resolve(ROOT, 'docs/i18n/samples/2026Q4.json'), 'utf8'));

// MARK: cached probes

async function cached<T>(key: string, load: () => Promise<T>): Promise<Probe<T>> {
  const file = resolve(CACHE_DIR, `${key.replace(/[^a-zA-Z0-9_.-]/g, '_')}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  try {
    const probe: Probe<T> = { ok: true, value: await load() };
    writeFileSync(file, JSON.stringify(probe));
    return probe;
  } catch {
    return { ok: false }; // failures are not cached: a re-run retries them
  }
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
    });
    if (res.status === 404) return null;
    if (res.status === 429) {
      await Bun.sleep(5_000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return res.json();
  }
  throw new Error(`429 ${url}`);
}

async function anilistBatch(ids: number[]): Promise<Map<number, any>> {
  const out = new Map<number, any>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const probe = await cached(
      `anilist-${chunk.join('-').slice(0, 120)}-${chunk.length}`,
      async () => {
        const res = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            query: `query($ids:[Int]){Page(perPage:50){media(id_in:$ids,type:ANIME){id title{native english romaji} description}}}`,
            variables: { ids: chunk },
          }),
        });
        if (!res.ok) throw new Error(`AniList ${res.status}`);
        return ((await res.json()) as any).data.Page.media;
      }
    );
    if (probe.ok) for (const m of probe.value) out.set(m.id, m);
    await Bun.sleep(1_000);
  }
  return out;
}

const idmapProbe = await cached('id-mappings', () =>
  getJson('https://atlas.aniseekr.moe/api/v1/id-mappings')
);
const idmap = new Map<number, any>(
  idmapProbe.ok
    ? idmapProbe.value.filter((r: any) => r.anilist_id).map((r: any) => [r.anilist_id, r])
    : []
);

// MARK: gates

// Japanese prose needs hiragana; Chinese text quoting katakana names has none
// (atlas-api scripts/localized/shape.ts uses the same gate).
const hiraganaRatio = (t: string) => (t.match(/[\u3041-\u309f]/g)?.length ?? 0) / Math.max(1, t.length);
const SCRIPT: Partial<Record<Lang, RegExp>> = { ko: /[가-힯]/, ru: /[Ѐ-ӿ]/ };
const norm = (t: string | null | undefined) =>
  (t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function passesSynopsis(lang: Lang, text: string | null | undefined): boolean {
  const t = (text ?? '').trim();
  if (t.length < 40) return false;
  if (lang === 'ja') return hiraganaRatio(t) >= 0.05;
  if (lang === 'zh') return hiraganaRatio(t) < 0.05 && /[一-鿿]/.test(t);
  const script = SCRIPT[lang];
  return script ? script.test(t) : true;
}

// MARK: per-anime evaluation

type Outcome = { cell: string; failed: boolean };

async function evaluate(sample: Sample, al: any): Promise<Record<string, Outcome>> {
  const row = idmap.get(sample.id);
  const english = al?.title?.english ?? al?.title?.romaji ?? null;
  const results: Record<string, Outcome> = {};

  const bgm = row?.bangumi_id
    ? await cached(`bgm-${row.bangumi_id}`, () =>
        getJson(`https://api.bgm.tv/v0/subjects/${row.bangumi_id}`)
      )
    : null;
  const shiki = sample.idMal
    ? await cached(`shiki-${sample.idMal}`, () =>
        getJson(`https://shikimori.one/api/animes/${sample.idMal}`)
      )
    : null;
  const jikan = sample.idMal
    ? await cached(`jikan-${sample.idMal}`, () =>
        getJson(`https://api.jikan.moe/v4/anime/${sample.idMal}`)
      )
    : null;
  const links = await cached<WikiLinks | null>(`wikilinks-${sample.id}`, () =>
    fetchWikiLinks({
      anilistId: String(sample.id),
      malId: sample.idMal ? String(sample.idMal) : null,
    })
  );

  for (const lang of LANGS) {
    // Title
    let title: Outcome = { cell: 'english', failed: false };
    if (lang === 'ja') title = { cell: al?.title?.native ? 'native' : 'english', failed: !al };
    else if (lang === 'zh') title = { cell: row?.name_cn ? 'native' : 'english', failed: false };
    else if (lang === 'ru') {
      if (shiki && !shiki.ok) title = { cell: 'english', failed: true };
      else
        title = { cell: shiki?.ok && shiki.value?.russian ? 'native' : 'english', failed: false };
    } else if (MAL_TYPE[lang]) {
      if (jikan && !jikan.ok) title = { cell: 'english', failed: true };
      else {
        const alt = jikan?.ok
          ? (jikan.value?.data?.titles ?? []).find((t: any) => t.type === MAL_TYPE[lang])?.title
          : null;
        title = !alt
          ? { cell: 'english', failed: false }
          : norm(alt) === norm(english) || norm(alt) === norm(al?.title?.romaji)
            ? { cell: 'same-as-english', failed: false }
            : { cell: 'official', failed: false };
      }
    }
    results[`title:${lang}`] = title;

    // Synopsis, walking the registry chain
    const chain: string[] =
      registry.chains.synopsis[lang === 'pt-BR' ? '*' : lang] ?? registry.chains.synopsis['*'];
    let synopsis: Outcome | null = null;
    let failed = false;
    for (const sourceId of chain) {
      if (sourceId === 'bangumi.summary.zh' || sourceId === 'bangumi.summary.ja') {
        if (!bgm) continue;
        if (!bgm.ok) {
          failed = true;
          continue;
        }
        if (passesSynopsis(lang, bgm.value?.summary)) {
          synopsis = { cell: 'native', failed };
          break;
        }
      } else if (sourceId === 'shikimori') {
        if (!shiki) continue;
        if (!shiki.ok) {
          failed = true;
          continue;
        }
        const text = (shiki.value?.description ?? '').replace(/\[[^\]]+\]/g, '');
        if (passesSynopsis(lang, text)) {
          synopsis = { cell: 'native', failed };
          break;
        }
      } else if (sourceId === 'wikipedia.work' || sourceId === 'wikipedia.fallback') {
        if (!links.ok) {
          failed = true;
          continue;
        }
        const link = links.value?.[WIKI[lang].site];
        const wantWork = sourceId === 'wikipedia.work';
        if (!link || (link.scope === 'work') !== wantWork) continue;
        const { site, variant } = WIKI[lang];
        const page = await cached(`wiki-${variant ?? site}-${link.title}`, () =>
          getJson(
            `https://${site}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(link.title.replace(/ /g, '_'))}`,
            variant ? { 'Accept-Language': variant } : {}
          )
        );
        if (!page.ok) {
          failed = true;
          continue;
        }
        const summary = parseWikiSummary(page.value, site, link.scope);
        if (summary && passesSynopsis(lang, summary.text)) {
          synopsis = { cell: wantWork ? 'wiki-work' : 'wiki-fallback', failed };
          break;
        }
      }
      // tmdb (off, D2) and mt (not built) are not measured as hits.
    }
    const mtEligible = (al?.description ?? '').replace(/<[^>]+>/g, '').trim().length >= 40;
    results[`synopsis:${lang}`] = synopsis ?? { cell: mtEligible ? 'mt-eligible' : 'none', failed };
  }
  return results;
}

// MARK: report

const pct = (n: number, d: number) => `${d ? Math.round((n / d) * 100) : 0}%`;
const lines: string[] = [
  '# Anime-data localization reach',
  '',
  `Generated by \`scripts/i18n-reach.ts\` from the frozen samples in \`docs/i18n/samples/2026Q4.json\` and registry v${registry.version}. Failed lookups count as misses (the "failed" column shows how many cells had a source fail). MT and TMDB are not built yet; "with MT" is real + anime whose English synopsis could be machine-translated.`,
  '',
];

for (const slice of ['popular', 'seasonal', 'pilgrimage'] as const) {
  const list: Sample[] = samples[slice];
  const al = await anilistBatch(list.map((s) => s.id));
  const all: Record<string, Outcome>[] = [];
  for (const sample of list) all.push(await evaluate(sample, al.get(sample.id)));
  const n = all.length;
  const count = (key: string, cells: string[]) =>
    all.filter((r) => cells.includes(r[key]?.cell)).length;
  const failedCount = (key: string) => all.filter((r) => r[key]?.failed).length;
  lines.push(`## ${slice} (n=${n})`, '');
  lines.push(
    '| Lang | Title localized | Title same as EN | Synopsis real | — own article | — series/source | Synopsis with MT | Failed lookups |'
  );
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const lang of LANGS) {
    const t = `title:${lang}`;
    const s = `synopsis:${lang}`;
    const real = count(s, ['native', 'wiki-work', 'wiki-fallback']);
    lines.push(
      `| ${lang} | ${pct(count(t, ['native', 'official']), n)} | ${pct(count(t, ['same-as-english']), n)} | ${pct(real, n)} | ${pct(count(s, ['wiki-work']), n)} | ${pct(count(s, ['wiki-fallback']), n)} | ${pct(real + count(s, ['mt-eligible']), n)} | ${failedCount(t) + failedCount(s)} |`
    );
  }
  lines.push('');
  console.error(`[i18n-reach] ${slice} done`);
}

const out = lines.join('\n');
process.stdout.write(out + '\n');
if (process.argv.includes('--write'))
  writeFileSync(resolve(ROOT, 'docs/i18n/reach.md'), out + '\n');
