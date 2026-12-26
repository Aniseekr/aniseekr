# Atlas client fixes (2026-12-26)

iPhone 18 Pro simulator, Release shell with the working tree's JS bundle (1.3.7, uncommitted).

| Step | Result |
|---|---|
| Attribution screen | new "open datasets" section with licences ([attribution.png](attribution.png)) |
| Search `장송의 프리렌` | both Frieren seasons ([search-korean.png](search-korean.png)) |
| Calendar, 2022 spring, normal network | full list in about a second, 137 works |
| Calendar, 2024 fall, never opened, AniList host made unreachable in a throwaway bundle | list with covers and Chinese titles in the first screenshot, under 2 s after the tap ([season-anilist-down.png](season-anilist-down.png)); the browse source's list replaced it later |
| Current season | unchanged, airing times shown |

The first run of the AniList-down case showed a skeleton for more than 2 s: the Atlas list was limited to
the AniList browse source, and this device browses Bangumi. The limit was removed and the case run again.

Services against the live Atlas (one script run): title search in Korean, Spanish, Russian, Chinese and
English; ID table, Bahamut map, locality and walk index all answered 200 from `/d/`.

Checks: typecheck, eslint on the changed files, spec:check 312/312, unit tests.

Not run: Android; a real walk download; the ID table import on a device (14-day window not due).
Known: the Atlas list has no scores, so under "score" order the tiles move when the full list lands.

## After review: title index off the launch path

The first version parsed a whole index shard (up to 358,000 characters) and kept it in CacheService. Now only the
rows of the query's key are cut out and parsed, shards stay out of CacheService, and the comparison gives
the JS thread back every 4 ms. Cut rows equal the parsed ones for 10,240 keys over all 256 live-format shards.
Nothing in it runs before a search. This version was checked by tests and that comparison; the simulator run
above was with the first version.
