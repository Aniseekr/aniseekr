# P1 proof run — server-built localized synopsis (ja), 2026-12-06

Plan: `docs/plans/2026-12-06-i18n-data-localization.md` (P1). Proof run, not a QA run.

## Setup

- atlas-api `scripts/localized/build.ts` run locally for `ja` (corpus 3981 anime: AniList top 3000 +
  last 8 seasons and next + 778 Atlas works; local Bangumi Archive dump; improved id-mappings from P0).
- `wrangler dev --local` with local R2 seeded with 5 of the 256 built shards (21, 23, 48, 152, 239).
- App: Release shell + re-embedded bundle from the working tree; only change in the test bundle is
  the localized base URL pointed at `http://127.0.0.1:8787`. iPhone 18 Pro, app language 日本語.
- **Fixture**: shard 23 got one hand-made `provenance: "mt"` entry for 212503 (冰剣の魔術師が世界を統べるⅡ),
  because MT cannot run here (no ANTHROPIC_API_KEY). It exists only in the local R2; the label and the
  toggle are what was tested, not MT quality.

## Cases

| # | Case | Result | Evidence |
|---|---|---|---|
| 1 | Frieren S2 (182255): あらすじ is the Japanese official text from the Bangumi summary (Chinese part dropped), from the server bundle | PASS | 01-ja-bundle-bangumi-ja.png |
| 2 | MT entry shows 「機械翻訳 · 原文を表示」 under the text | PASS (fixture) | 02-ja-mt-label.png |
| 3 | Tapping it shows the English original and 「翻訳を表示」 | PASS (fixture) | 03-ja-mt-show-original.png |
| 4 | Local API stopped, K-On (5680, shard not cached): screen falls back to the client chain (ja Wikipedia source article, named), no blank, no toast | PASS | 04-ja-server-down-client-chain.png |

Case 4 note: the K-On Wikipedia summary may have been in the app cache from round 2; either way the
bundle failure did not blank the synopsis or raise a notice.

Route checks (curl, local): shard hit 200; unbuilt shard 404; unknown lang 400; shard 256 → 400.

## Build coverage (frozen samples, `docs/i18n/samples/2026Q4.json`)

| Slice | ja real sources | + MT (when the key is set) |
|---|---|---|
| popular | 95% | 100% |
| seasonal | 92% | 100% |
| pilgrimage | 96% | 100% |

Corpus: 3111 / 3981 with a real ja synopsis (Bangumi ja 1146, Wikipedia own article 566, series/source
article 1399); 766 waiting for MT.

## Not run

- Production: Worker route not deployed, nothing uploaded to R2, nightly workflow not run
  (needs the `ANTHROPIC_API_KEY` repo secret for MT).
- Real MT output (no key here).
- Android.
- Bundle hit for zh / ru / other languages (only ja built; others 404 and use the client chain, as before).

## Round 2 — P2 French (titles file + fr synopsis), 2026-12-06

Same setup; local R2 seeded with `fr/titles.json` and `fr/114.json` from a local `LOCALIZED_LANGS=fr` build.
Jikan (MAL French titles) is unreachable from this machine, so the local titles file has Wikidata labels
only; MAL titles come from the CI build.

| # | Case | Result | Evidence |
|---|---|---|---|
| 5 | fr detail Attack on Titan: title 「L'Attaque des Titans (saison 1)」 from the server titles file; synopsis from the fr Wikipedia source article, attribution named | PASS | 05-fr-title-and-synopsis.png |
| 6 | fr search list: rows use the French titles from the same file | PASS | 06-fr-search-list-titles.png |

fr coverage on the frozen samples (local build, Wikidata labels only for titles):

| Slice | synopsis real | + MT | local title |
|---|---|---|---|
| popular | 94% | 100% | 17% (+ MAL in CI) |
| seasonal | 38% | 99% | 2% (+ MAL in CI) |
| pilgrimage | 76% | 100% | 15% (+ MAL in CI) |

Not run: MAL French titles (Jikan blocked here), real MT, Android, production deploy.
