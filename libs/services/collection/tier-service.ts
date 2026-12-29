// A folder's tier list: each title can sit in one of five tiers. A title with
// no row is unranked. Works for any folder, the system ones included, because
// it is keyed by folder id and not by the folder's own item rows.
import { LocalDB } from '../../db';

export const TIERS = ['S', 'A', 'B', 'C', 'D'] as const;
export type Tier = (typeof TIERS)[number];
export type TierMap = Record<string, Tier>;

const isTier = (value: string): value is Tier => (TIERS as readonly string[]).includes(value);

export async function loadTiers(folderId: string): Promise<TierMap> {
  const db = await LocalDB.getDatabase();
  const rows = await db.getAllAsync<{ anime_id: string; tier: string }>(
    'SELECT anime_id, tier FROM collection_tiers WHERE folder_id = ?',
    folderId
  );
  const out: TierMap = {};
  for (const row of rows) if (isTier(row.tier)) out[row.anime_id] = row.tier;
  return out;
}

/** `null` takes the title out of the tier list (back to unranked). */
export async function setTier(folderId: string, animeId: string, tier: Tier | null): Promise<void> {
  const db = await LocalDB.getDatabase();
  if (tier) {
    await db.runAsync(
      'INSERT OR REPLACE INTO collection_tiers (folder_id, anime_id, tier) VALUES (?, ?, ?)',
      folderId,
      animeId,
      tier
    );
  } else {
    await db.runAsync(
      'DELETE FROM collection_tiers WHERE folder_id = ? AND anime_id = ?',
      folderId,
      animeId
    );
  }
}
