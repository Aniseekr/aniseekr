# i18n expansion — proof run (2026-12-05)

iOS simulator iPhone 18 Pro (iOS 27.2), Release shell + re-embedded JS bundle from the working tree
(includes the uncommitted "AniList browse source" changes of another session). Android not run.

| # | Case | Result | Evidence |
|---|---|---|---|
| 1 | Language picker lists 12 languages; unreviewed ones carry Beta (測試版) | PASS | 01-language-picker-beta.png |
| 2 | Switching to 日本語 re-renders the UI; title list has Español / Français / Deutsch | PASS | 02-ja-title-languages.png |
| 3 | ja anime detail: Japanese title, Japanese UI and genre chips; synopsis stays English (no ja source) | PASS | 03-ja-anime-detail.png |
| 4 | Genre & tag language = Español under a Japanese UI → chips in Spanish | PASS | 04-vocab-language-es-under-ja.png |
| 5 | ru detail: title «Атака титанов» and Russian synopsis from Shikimori, Russian UI and chips | PASS | 05-ru-anime-detail-shikimori.png |
| 6 | es detail: Spanish title from MAL alternative titles via Jikan | BLOCKED — api.jikan.moe resets TLS from this network (curl: SSL_ERROR_SYSCALL); no cache entry written. UI and chips are Spanish. | 07-es-detail-jikan-blocked.png |
| 7 | zh-Hant detail: Bangumi summary converted to Traditional | PASS | 08-zh-Hant-detail-bangumi-synopsis.png |

Findings during the run (not caused by this change):

- English-first title order shows romaji ("Shingeki no Kyojin") on the detail hero: `mapAniListDetailToAnime`
  drops `titleEnglish` when it equals the primary title, so the `english` slot is empty. Same in `en`
  (06-en-romaji-preexisting-and-mal-toast.png). Affects every English-first language.
- A failed background Jikan title lookup raises the new source-status toast "MyAnimeList is currently
  unreachable" (06). On networks that block Jikan, es / fr / de users will see it.

Not run: Android; iOS permission strings for the new locales (need `expo prebuild` + native build);
Spanish / French / German titles (Jikan unreachable); ko / pt-BR / fr / de / it / id screens beyond the
picker; layout of long strings (no pseudo-locale pass).

Checks: `bun run typecheck` clean · eslint on touched files: 0 new errors (3 existing `AndroidImportance`
errors in notification-service.ts) · `bun run test:unit` 1742 pass / 0 fail · `bun run spec:check` 303/303.

## Round 2 (2026-12-06): Wikipedia synopsis, data labels, English title

Same setup (Release shell + re-embedded bundle, iPhone 18 Pro). Language restored to 跟隨系統 and the
original build reinstalled afterwards.

| # | Case | Result | Evidence |
|---|---|---|---|
| 8 | ja detail 進撃の巨人: synopsis is the ja Wikipedia lead of 「進撃の巨人 (アニメ)」 with the source line under it | PASS | 09-ja-wiki-synopsis.png |
| 9 | Tapping the source line opens that Wikipedia article | PASS | 11-wiki-link-opens-article.png |
| 10 | ko detail Frieren (no ko anime article): falls back to the manga article 「장송의 프리렌」 and names it | PASS | 12-ko-wiki-source-article.png |
| 11 | English-first title: hero shows "Attack on Titan", not romaji (previous finding fixed) | PASS | 13-ko-english-title-fixed.png |
| 12 | Relation types, formats, staff roles in the app language (ja / ko) | PASS | 10-ja-relation-labels.png, 14-ko-format-relation-role-labels.png |

Seen in case 10: the Wikipedia text appeared after ~6 s (first open runs 4–5 Wikidata/Wikipedia
requests; later opens are cached for 30 days). The English AniList synopsis shows until then.
"MANGA" format was still English in case 12 — MANGA / NOVEL / ONE_SHOT were added after the run
(not re-run on device).

Not run in round 2: zh-Hant / ru Wikipedia fallback (both have native sources first), es / fr / de /
pt-BR / it / id screens, Android.

## Round 3 (2026-12-06): P0 resilience — blocked source, fallback chain

Same setup. Jikan (MyAnimeList) is unreachable from this network, which is the real "source down" case.

| # | Case | Result | Evidence |
|---|---|---|---|
| 13 | es detail with Jikan blocked: no "MyAnimeList unreachable" toast (round 1 showed it); title, UI, chips render; no es article → English synopsis shown, nothing blank | PASS | 15-es-jikan-blocked-no-toast.png |
| 14 | zh-Hant, current-season 幼女戦記Ⅱ (no Bangumi id in the published mapping): synopsis falls back to the zh Wikipedia source article 〈幼女戰記〉, named on screen | PASS | 16-zh-Hant-seasonal-wiki-fallback.png |

Not run on device: a Bangumi/Shikimori failure advancing to Wikipedia (covered by the LOC-011 regression
test), collection search in ru/es, the show-original toggle on a mounted tab, Android. The improved
id-mappings (atlas-api) are not deployed yet, so the app still reads the old dataset.
