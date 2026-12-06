# Anime data localization — structure, sources, fallback rules (draft for review)

Status: approved 2026-12-06 (D1–D4 decided below), revised after review by Codex (devin/gemini-4-neon). Follows `2026-12-05-i18n-expansion.md` (UI catalogs done for 12 languages).
Goal from Kidney: Japanese first, then French, Spanish, Portuguese, Russian and Chinese at ~99%;
Korean to a solid level (largest inbound-tourist group to Japan); every other language gets the
same machinery. Nothing may render blank — the 429 incident (data source rate-limited → empty
screen) must not be possible again.

## 1. Who we serve (why this order)

| Signal | Numbers | Source |
|---|---|---|
| Anime viewership share, 2025 | Japan 55%, China 42%, India 41%, Brazil ~34%, US 22%, France ~22% | Anime Global White Paper 2026 (GEM Partners / Animeasure), secondary reports |
| Inbound visitors to Japan, 2025 (pilgrimage relevance) | Korea 9.46M, China 9.10M, Taiwan 6.76M, US 3.31M, HK 2.52M — 42.68M total | JNTO via Travel Voice / Nation Thailand |
| Interest outside Japan/China | ~1.6B people | Crunchyroll × National Research Group |

Reading: zh-Hant/zh-Hans (Taiwan, HK, China) and ko are both fan markets *and* the biggest
pilgrimage travellers; pt-BR (Brazil), es (Mexico/LatAm/Spain), fr are the largest Western fan
markets after English; ru is a large fan base with its own platform (Shikimori). ja matters because
Japanese users are the largest single audience and all pilgrimage data is Japanese already.

## 2. What "99%" means (the metric)

Per (language, field), over two fixed samples — AniList popularity top 500 and the two most recent
seasons' top 100 — the share of anime whose field renders **in that language from a real source**.
Sources are labelled by provenance:

| Provenance | Meaning | Counts toward target |
|---|---|---|
| `native` | the source is written in that language for this anime (Bangumi zh summary, Shikimori ru, AniList native) | yes |
| `official` | an official localized title/overview (MAL alt title, TMDB translation) | yes |
| `curated` | our dictionaries (genres, tags, formats, roles) | yes |
| `wiki` | Wikipedia lead in that language (own / series / source article, named on screen) | yes |
| `mt` | machine translation of the English/Japanese text, cached, labelled 機器翻譯, original one tap away | yes, reported separately |
| `original` | untranslated source text (never blank) | no |

Honesty rules for the harness (from review):
- Failed lookups (network, 429, unmapped id) count as **misses**, never leave the denominator.
- `wiki` is split into `work` (the anime's own article) and `fallback_scope` (series / source manga).
- Quality gates: synopsis ≥ 40 chars; script check per language (kana for ja, no kana for zh, Hangul
  for ko, Cyrillic for ru); an `official` title identical to the English/romaji title is reported as
  `same-as-english`, not as localized.
- Samples are frozen per quarter (ids pinned in the repo) and a third slice is added: works that have
  Atlas pilgrimage spots.

Two numbers per cell: **real** (native+official+curated+wiki) and **with MT**. Target: real ≥ 95%
for ja; with-MT ≥ 99% for ja, fr, es, pt-BR, ru, zh; ko ≥ 90% with-MT. Never-blank = 100% always.

## 3. Baseline measured 2026-12-06 (free sources, no MT)

Popular = every 5th of top 500 (n=100); Seasonal = fall 2026 top 50.

| Field / source | Popular | Seasonal |
|---|---|---|
| zh title — Bangumi `name_cn` via mapping | 86% | 58% |
| zh synopsis — Bangumi summary in Chinese | 73% | **0%** (28/29 summaries are Japanese copy) |
| ja synopsis — Bangumi summary in Japanese | 12% | 56% (28/50; mapping covers 29/50) |
| ja synopsis — ja Wikipedia, any article | 95% | 73% |
| ru title + description — Shikimori | 100% | 100% |
| Wikipedia any article — fr / es / pt / de / it / ko / id | 93 / 97 / 83 / 88 / 92 / 92 / 89 | 32 / 71 / 22 / 22 / 29 / 56 / 32 |
| Wikidata labels — fr / es / pt / ko (often a copy of the English title) | 35 / 73 / 22 / 39 | 2 / 18 / 2 / 14 |

Note: these lookups left failures out of the denominator; the P0 harness re-measures honestly.

Conclusions: ja can reach ~99% real by chaining Wikipedia + Bangumi(ja) + a better Bangumi mapping;
zh needs Wikipedia for new seasons; ru is already ~100%; fr/es/pt seasonal synopsis needs an
`official` source (TMDB overviews) or MT to reach 99%. No French anime database offers an API
(Nautiljon forbids access and scraping in its terms).

## 4. Fields in scope

| Field | ja | zh | ko / fr / es / pt-BR / ru / de / it / id |
|---|---|---|---|
| Title | AniList native | Bangumi name_cn → zh wiki title → original | official (MAL alt / TMDB / Shikimori ru) → English → romaji |
| Synopsis | ja wiki → Bangumi(ja) → MT | Bangumi(zh) → zh wiki → MT | Shikimori (ru) / TMDB overview → wiki → MT |
| Genres, tags, format, relation, role | curated (done) | curated | curated |
| Staff / character names | AniList `name.native` | Bangumi person `name_cn`→ native | Shikimori `russian` (ru); others romaji |
| Related entries' titles | display-title chain (needs `title{romaji english native}`) | same | same |
| Episode titles | Annict / Syobocal | Bangumi episode `name_cn` | TMDB episode translations / original |
| Studio | native via Annict/Bangumi | Bangumi | original |
| Pilgrimage spots | Atlas (ja) | Atlas zh fields → MT | Atlas → MT (ko first) |

## 5. Structure — batch-built on the server, thin on the client

```
GitHub Actions (nightly, same job family as build-id-mappings)
  sources: Bangumi Archive dump (already streamed in CI: subject summary, episode name/name_cn,
           person), Wikidata + Wikipedia, Shikimori, Jikan/MAL titles, Syoboi Calendar,
           Annict (OAuth, server only), TMDB (only if D2 approved), MT for gaps (D1)
  → localized bundles in R2, sharded: localized/shards/{shard}.json + manifest {dataVersion}
                                   │
atlas-api Worker: GET /api/v1/localized?ids=…&lang=ja  → R2 + edge cache keyed by dataVersion
  miss → 404/partial (+ queue the id for the next build); never fans out to sources inline
                                   │
client: LocalizedField resolver ─ CacheService SWR (stale kept on 429) ─ one request per list batch
  ├─ atlas unreachable/miss → thin client chain (AniList native, local id-mappings name_cn,
  │                            today's wiki/Bangumi/Shikimori services in silent mode)
  └─ always → original text (never blank)
```

- **Why batch, not on-demand in the Worker** (review): inline fan-out (4–6 Wikidata calls per anime +
  Wikipedia + Bangumi + Jikan) would hit Worker subrequest/CPU limits and the 60 req/min
  `API_RATE_LIMITER`, and get the Worker's shared egress IP rate-limited upstream. KV is not bound
  and its free writes are tiny; D1 is at its cap. R2 + Cache API is what the Worker already uses.
- **Shared source registry across the two repos**: a declarative JSON contract (`id`, `fields`,
  `languages`, `provenance`, `attribution`, `rateClass`, ordered `chains` per field×language) — no
  executable fetchers. Canonical copy in `aniseekr-atlas-api`, synced into the app and checked in CI.
  The build pipeline, the client fallback and the coverage harness each bind their own fetchers to
  the registry ids.
- **Result shape** everywhere: `{ text, provenance, sourceId, language, url?, attribution?, scope? }`.
- Edge cache keys carry `dataVersion` so a nightly rebuild is never hidden behind stale edge cache.

## 6. Rules (to become `docs/spec` cases)

1. Never blank: every field renders `ready` text or the original; loading shows the original, not a skeleton.
2. A source failure (network, 429, 5xx) is never cached as absent; it backs off per source and the chain moves on.
3. 429: stop that source (honour Retry-After), keep serving stale cache, never clear on-screen data.
4. Background enrichment never raises a user toast; only the screen's own primary load may.
5. Provenance is always shown when not `native`/`curated`: wiki = article name + link (CC BY-SA); mt = 機器翻譯 badge + original toggle; official = source name.
6. No fake data: no machine-made title shown as an official title; MT is allowed only for prose (synopsis, notes) and only labelled.
7. Japanese text is not Chinese (kana ratio); Chinese is converted with OpenCC per variant; zh-Hant prefers zh-tw wiki variant.
8. A franchise/manga article used for a season is named on screen (scope shown in attribution).
9. Cache: hits 30 d, known-absent 7 d, failures 5 min backoff; server batch refresh nightly for recent seasons, weekly for the rest.
10. Every new source gets: rate class, attribution text, a parse test for its response, and a coverage row.
11. Background enrichment runs in **silent mode**: it never changes `sourceStatusBus` health or emits
    notices (today it does through `fetchWithTimeout` → `registerHttpBlock`, `libs/clients/http-utils.ts:134,161`).
12. Every client source has a per-source circuit + concurrency queue that honours `Retry-After`
    (`wiki-summary-service.ts` uses raw `fetch` today).
13. Expired entries are served stale while revalidating (`getSyncWithMeta(key, STALE_RETENTION_MS)`),
    so an expired 30-day hit never disappears during a 429.
14. A transient failure of an earlier source advances the chain immediately (fixes
    `use-localized-synopsis.ts:92`, where a Bangumi/Shikimori failure blocks the Wikipedia step).
15. No source with a non-commercial licence (e.g. Namuwiki CC BY-NC-SA) and no scraping of sites that
    forbid it (Nautiljon).

## 7. Phases (Kidney's order: Japanese first, then French)

| Phase | Scope | Done when |
|---|---|---|
| P0 client resilience + harness | Registry contract; honest coverage harness (failures count, work/fallback split, quality gates, frozen samples + pilgrimage slice); silent mode; per-source circuit for wiki; SWR stale reads in all three localization services; the 4 confirmed bugs; Bangumi matching improved in `scripts/id-mappings/bangumi-match.ts` (seasonal 29/50 today) | harness table generated from code; E2E with every source blocked → original text, no toast |
| P1 server pipeline + ja | Nightly build → R2 shards → `/api/v1/localized`; client reads it first. ja: AniList native title; synopsis ja wiki → Bangumi(ja) → MT; staff/character `name.native`; relation titles through the display chain; episode titles from the Bangumi dump / Syoboi; studios from Wikidata | ja real ≥ 95%, with-MT ≥ 99% on all three slices; iOS + Android run |
| P2 fr, then es / pt-BR | Same pipeline: MAL alt titles, fr/es/pt wiki (work vs fallback), MT for gaps; TMDB slot switched on only if D2 is approved | fr ≥ 99% with-MT; es, pt-BR follow with no new code beyond sources |
| P3 zh + ru | Bangumi name_cn / episode name_cn / person names, zh wiki for new seasons; ru names via Shikimori | ≥ 99% with-MT |
| P4 ko + pilgrimage | ko titles/synopsis (wiki, MT, TMDB if approved); spot names via Wikidata / OpenStreetMap `name:ko` before MT | ko ≥ 90% with-MT; spot names in Korean where they exist |
| P5 de / it / id | ride the same chains | coverage published |

## 8. Decisions needed (recommendation first)

- D1 Machine translation for prose gaps (synopsis, spot notes): **server-side in the nightly build,
  cached in R2 and keyed by a hash of the source text** (recommended; ~2k works × 8 languages is a
  one-off of a few US dollars, then per-season pennies; same result on iOS/Android) vs on-device
  (Apple Translation / ML Kit: native modules, iOS 18+, language-pack downloads) vs none (99% not
  reachable for fr/es/pt/ko seasonal).
- D2 TMDB: **apply for commercial terms now, don't block on it** (its free API excludes apps with ads
  or subscriptions). Without it, fr/es/pt-BR/ko still reach 99% with-MT through wiki + MAL + MT.
- D3 **Server batch aggregation in atlas-api** (recommended) vs client-only chains.
- D4 Native review of the ja and fr UI catalogs before they leave Beta — who reviews.

### Decided 2026-12-06 (Kidney)

- D1: server-side MT in the nightly build, cached in R2, labelled 機器翻譯 with the original one tap away.
- D2: apply for TMDB commercial terms; build without it; the `tmdb` registry slot stays off until approved.
- D3: server batch aggregation in atlas-api; the client keeps a thin fallback chain and the original text.
- D4: ja / fr UI catalogs stay Beta this round; this round is data only.

## Progress

### P0 — 2026-12-06 (uncommitted)

- Client: silent mode for background enrichment (`HttpOptions.silent`); Wikipedia/Wikidata host guard
  (Retry-After, 2 in flight, 3-failure park) and shared link lookups; stale-while-revalidate reads in the
  title / synopsis / wiki services; a failing native source advances the chain (`hasFailed`); synopsis
  service retries after a mapping import; "always show original" is live; collection search matches the
  UI language's titles; mapping lookups prefer the row that carries bangumi_id / name_cn; a failed
  *fallback* source on the detail screen no longer raises a notice.
- Registry v1 (`aniseekr-atlas-api/data/localization/source-registry.json`, synced copy in
  `libs/i18n/data/`), frozen samples `docs/i18n/samples/2026Q4.json` (popular / two seasons / pilgrimage),
  harness `scripts/i18n-reach.ts` → `docs/i18n/reach.md`.
- atlas-api id-mappings: stub twins (ANN-only manami entries) no longer void a Bangumi match; kitsu.app
  ids extracted; rows sharing an anilist_id fold when compatible (7,580 → 35 duplicates). Local build:
  bangumi_id coverage of anilist rows 40.8% → 60.1% (unique rows), seasonal sample 56 → 80 / 100,
  pilgrimage 95 → 100. Not deployed — needs the atlas-api commit and its nightly run.

### P0 baseline (reach harness, 2026-12-06, `docs/i18n/reach.md`)

- Synopsis, real sources, popular / seasonal / pilgrimage: ja 96 / 87 / 97, zh 97 / 72 / 98, ru 100 / 100 / 100, ko 92 / 52 / 88, fr 94 / 38 / 76, es 59 / 59 / 80, pt-BR 82 / 20 / 61.
- Most non-ja/zh/ru reach is the series/source article, not the work's own article. This season is the gap: that is what P1 MT must cover.
- Titles for es/fr/de (`mal.alt`) were not measured: Jikan was unreachable from this machine during the run (every lookup failed, counted as misses). Re-run when Jikan answers.

### P1 — 2026-12-06 (ja; built and proven locally, not deployed)

- atlas-api: `scripts/localized/build.ts` (nightly `.github/workflows/build-localized.yml`, 05:00 UTC) walks the
  registry chain per language over a corpus of AniList top 3000 + last 8 seasons and next + Atlas works;
  writes `localized/{lang}/{anilistId % 256}.json`; Worker serves `/api/v1/localized/:lang/:shard` (404 = not built).
  MT (Claude, `claude-opus-5-5`, effort low, server-side fallback) only for prose with no real source, cached by
  hash of the English text in `localized-mt/`; skipped with a count when `ANTHROPIC_API_KEY` is absent.
- Gates learned from real data: Japanese needs hiragana (kana alone let Chinese with katakana names through);
  Bangumi summaries are often bilingual, so ja keeps only the Japanese lines (`japaneseSummary`).
- App: `localized-bundle-service.ts` is the first link of `useLocalizedSynopsis`; on 404 / failure the old
  client chain runs; stale shards are kept 90 days. MT text carries a 機械翻訳 label with the original one tap away.
- ja on the frozen samples: real 95 / 92 / 96 (popular / seasonal / pilgrimage), with MT 100 / 100 / 100.
  Seasonal real is below the 95% target; the gap is new seasons without a Japanese Bangumi text or article.
- To go live: add the `ANTHROPIC_API_KEY` secret, deploy the Worker, run the workflow once (`langs: ja`).
- Next: P2 fr (same pipeline; bind `mal.alt` titles and fr wiki), then es / pt-BR.

### P2 fr — 2026-12-06 (built and proven locally, not deployed)

- Registry: new title source `wikidata.label` (the item's label in that language), after `mal.alt` for es/fr/de and
  first for pt-BR/ko/it/id. Season labels ("saison 4 de X") are reordered into "X (saison 4)".
- Build: `titles.json` per language; MAL alt titles fetched by the CI build through Jikan (≤1500 ids a night,
  cached 30 days in `localized-mt/mal-titles.json`). Workflow default languages: `ja,fr`.
- App: `titleLocalizationService` reads the server titles file first for es/fr/de; its own MAL lookup runs only when
  the file has nothing for that anime or cannot be reached.
- fr samples: synopsis real 94 / 38 / 76, with MT 100 / 99 / 100; titles from Wikidata labels 17 / 2 / 15 (MAL not
  measurable from this network).
