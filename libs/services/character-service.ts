import { AniListClient } from '../clients/anilist-client';

export interface Character {
  id: number;
  name: string;
  images: {
    jpg: {
      imageUrl: string;
    };
    webp?: {
      imageUrl: string;
    };
  };
  favorites?: number;
}

interface AniListCharacter {
  id: number;
  name?: { full?: string | null } | null;
  image?: { large?: string | null; medium?: string | null } | null;
  favourites?: number | null;
}

// Popular characters come from AniList. The Jikan endpoint this used
// (`/top/characters`) closed with Jikan's public API on 2026-10-01, and the
// official MyAnimeList API has no character data.
const TOP_CHARACTERS_QUERY = `
query ($page: Int, $perPage: Int) {
  Page(page: $page, perPage: $perPage) {
    characters(sort: FAVOURITES_DESC) {
      id
      name { full }
      image { large medium }
      favourites
    }
  }
}`;

/** AniList serves at most 50 rows a page. */
const PAGE_SIZE = 50;

class CharacterService {
  private static instance: CharacterService;
  private gachaPool: Character[] = [];
  private poolLastUpdated: Date | null = null;
  private readonly poolCacheDuration = 3600000; // 1 hour in milliseconds

  private constructor() {}

  static getInstance(): CharacterService {
    if (!CharacterService.instance) {
      CharacterService.instance = new CharacterService();
    }
    return CharacterService.instance;
  }

  /**
   * Fetch top characters (popular characters for gacha pool)
   */
  async fetchTopCharacters(page: number = 1, limit: number = PAGE_SIZE): Promise<Character[]> {
    const data = await new AniListClient().query<{
      Page?: { characters?: AniListCharacter[] | null } | null;
    }>(TOP_CHARACTERS_QUERY, { page, perPage: Math.min(limit, PAGE_SIZE) });
    const rows: Character[] = [];
    for (const row of data.Page?.characters ?? []) {
      const imageUrl = row.image?.large ?? row.image?.medium;
      const name = row.name?.full?.trim();
      // A card with no name or portrait is not a card.
      if (!imageUrl || !name) continue;
      rows.push({
        id: row.id,
        name,
        images: { jpg: { imageUrl } },
        favorites: row.favourites ?? undefined,
      });
    }
    return rows;
  }

  /**
   * Build gacha pool from top characters
   */
  async buildGachaPool(size: number = 100): Promise<Character[]> {
    if (!this.shouldRefreshPool() && this.gachaPool.length >= size) {
      return this.gachaPool.slice(0, size);
    }

    const allCharacters: Character[] = [];
    for (let page = 1; allCharacters.length < size && page <= 10; page++) {
      try {
        const characters = await this.fetchTopCharacters(page);
        if (characters.length === 0) break;
        allCharacters.push(...characters);
      } catch (error) {
        console.error(`Error building gacha pool at page ${page}:`, error);
        break;
      }
    }

    this.gachaPool = allCharacters.slice(0, size);
    this.poolLastUpdated = new Date();
    return this.gachaPool;
  }

  /**
   * Get current gacha pool
   */
  getGachaPool(): Character[] {
    return this.gachaPool;
  }

  /**
   * Check if pool needs refresh
   */
  private shouldRefreshPool(): boolean {
    if (!this.poolLastUpdated) return true;
    return Date.now() - this.poolLastUpdated.getTime() > this.poolCacheDuration;
  }
}

export const characterService = CharacterService.getInstance();
