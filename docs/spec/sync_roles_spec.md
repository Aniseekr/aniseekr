# Sync read / write roles (2026-12-05)

Replaces "every connected platform is read and written as an equal". Plan:
`~/.claude/plans/glimmering-kindling-tarjan-of-c32db60d-b382-426c-a103-14f2e9c7129f.md`;
review that led to it: `docs/ux/2026-12-05-account-sync/`.

## Roles (`libs/services/sync/sync-roles.ts`)
- Each connected platform (Kavita excluded) has two switches: **read** and **write**.
- **Simple mode (default)**: at most one platform is read. **Advanced mode**: any number.
- A platform that is read is always written; otherwise the device's edits never reach
  it and the next read undoes them.
- Defaults for a platform seen for the first time: read if nothing is read yet (AniList
  first when several appear at once); write only where the app can also remove a title
  from that list (`supportsListRemoval !== false`), so Bangumi and SIMKL start off.
- A newly read platform's first pull is a preview (`reviewNextPull`); the user ticks
  which changes to apply.

## Reading (`decideReadField`, `combineReadValues` in `pull-merge-rules.ts`)
1. Only read platforms are pulled. None read: nothing is pulled; queued edits still go out.
2. Per field of a title the device already has:
   - empty or 0 on the platform (not recorded there, or not supported) → keep the device value;
   - score within one point of the device's (platform rounding) → keep the device's finer value;
   - device has an unsent edit → keep it; a conflict only when the platform's edit time
     is later than that edit;
   - otherwise → the platform's value, including lower progress or a changed status.
3. Titles only on the device are never removed by a pull.
4. Advanced mode, several read platforms: agreeing values (scores within one point) become
   one value; disagreeing ones change nothing and are listed for the user to pick.
5. Platform vs platform differences are never recorded as conflicts; old ones are closed
   when the conflict list is read.

## Writing
- Local add / edit / remove jobs go only to platforms whose write switch is on.
- Edits still go only to lists known to hold the title; adds go to every write platform.

## Bringing a list in from one platform
- `syncAll({ from: [p], policy: 'import' })`: the old gap-fill rule (`decidePulledField`),
  always previewed first (`dryRun`) and applied with `only` = the ticked change keys.
