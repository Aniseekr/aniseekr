import {
  AnimeSourceProvider,
  WritableAnimeProvider,
  ImportedUserProfile,
  normalizeStatus,
  normalizeScore,
} from './base-provider';
import { PlatformType, AnimeStatus, UniversalAnimeItem, PLATFORM_CONFIGS } from '../auth/types';
import { authService } from '../auth/auth-service';

const SIMKL_API = 'https://api.simkl.com';

interface SimklItem {
  last_watched_at: string | null;
  status: string;
  user_rating: number | null;
  last_watched: string | null;
  watched_episodes_count: number;
  total_episodes_count: number;
  /** Title object. Simkl puts it under `show` for anime; `anime` kept for older replies. */
  show?: SimklMedia;
  anime?: SimklMedia;
}

interface SimklMedia {
  ids: { simkl: number; slug?: string; mal?: string | number; anilist?: string | number };
  title: string;
  poster: string | null;
  year?: number;
}

interface SimklUser {
  user: {
    name: string;
    avatar: string;
  };
}

export class SimklProvider implements WritableAnimeProvider {
  platform: PlatformType = 'simkl';
  supportsScoreClearing = true;
  // The current endpoint removes watch history, not just a list membership.
  supportsListRemoval = false;

  private getClientId(): string {
    const config = PLATFORM_CONFIGS.simkl;
    if (!config || !config.oauth.clientId) {
      throw new Error('Simkl Client ID not configured');
    }
    return config.oauth.clientId;
  }

  private async request<T>(endpoint: string, token: string, options: RequestInit = {}): Promise<T> {
    const clientId = this.getClientId();

    const response = await fetch(`${SIMKL_API}${endpoint}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'simkl-api-key': clientId,
        ...options.headers,
      },
    });

    if (!response.ok) {
      throw new Error(`Simkl API Error: ${response.status}`);
    }

    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async authenticate(): Promise<string> {
    const credentials = await authService.connectPlatform('simkl');
    if (!credentials) throw new Error('Authentication cancelled');
    return credentials.token.accessToken;
  }

  async fetchUserList(token: string): Promise<UniversalAnimeItem[]> {
    const data = await this.request<{ anime?: SimklItem[] } | null>(
      '/sync/all-items/anime/',
      token
    );
    // SIMKL returns null / no `anime` key for an empty list.
    return (data?.anime ?? []).flatMap((item) => {
      const entry = this.mapEntry(item);
      return entry ? [entry] : [];
    });
  }

  async fetchUserProfile(token: string): Promise<ImportedUserProfile> {
    const data = await this.request<SimklUser>('/users/settings', token);

    return {
      username: data.user.name,
      avatarUrl: data.user.avatar,
      sourcePlatform: 'simkl',
    };
  }

  async updateProgress(animeId: string, progress: number, token: string): Promise<void> {
    // Simkl keeps progress as per-episode watch history, so lowering progress
    // means removing the episodes past it. Read the current count first.
    const current =
      (await this.fetchUserList(token)).find((item) => item.platformIds.simkl === animeId)
        ?.progress ?? 0;
    if (progress === current) return;
    const [from, to] = progress > current ? [current, progress] : [progress, current];
    // Episodes from+1..to, in anime's sequential numbering.
    const episodes = Array.from({ length: to - from }, (_, i) => ({ number: from + i + 1 }));
    const endpoint = progress > current ? '/sync/history' : '/sync/history/remove';
    await this.write(endpoint, { shows: [{ ids: this.ids(animeId), episodes }] }, token);
  }

  async updateScore(animeId: string, score: number, token: string): Promise<void> {
    const rating = Math.round(score);
    if (rating < 1 || rating > 10) throw new Error(`Simkl rating out of range: ${score}`);
    await this.write('/sync/ratings', { anime: [{ rating, ids: this.ids(animeId) }] }, token);
  }

  async clearScore(animeId: string, token: string): Promise<void> {
    await this.write('/sync/ratings/remove', { anime: [{ ids: this.ids(animeId) }] }, token);
  }

  async updateStatus(animeId: string, status: AnimeStatus, token: string): Promise<void> {
    const statusMap: Record<AnimeStatus, string> = {
      watching: 'watching',
      completed: 'completed',
      on_hold: 'hold',
      dropped: 'dropped',
      planned: 'plantowatch',
    };

    await this.write(
      '/sync/add-to-list',
      { anime: [{ to: statusMap[status], ids: this.ids(animeId) }] },
      token
    );
  }

  async addToList(animeId: string, status: AnimeStatus, token: string): Promise<void> {
    await this.updateStatus(animeId, status, token);
  }

  async removeFromList(animeId: string, token: string): Promise<void> {
    await this.write('/sync/history/remove', { anime: [{ ids: this.ids(animeId) }] }, token);
  }

  private ids(animeId: string) {
    return { simkl: parseInt(animeId, 10) };
  }

  /**
   * Simkl answers 201 even when it resolved nothing, listing the misses in
   * `not_found`; a write that landed nowhere must fail, not count as done.
   */
  private async write(endpoint: string, body: unknown, token: string): Promise<void> {
    const res = await this.request<{ not_found?: Record<string, unknown[]> } | undefined>(
      endpoint,
      token,
      { method: 'POST', body: JSON.stringify(body) }
    );
    const missed = Object.values(res?.not_found ?? {}).some((list) => Array.isArray(list) && list.length > 0);
    if (missed) throw new Error(`Simkl did not find the title (${endpoint})`);
  }

  private mapEntry(item: SimklItem): UniversalAnimeItem | null {
    const media = item.show ?? item.anime;
    if (!media?.ids?.simkl) return null;
    const platformIds: UniversalAnimeItem['platformIds'] = { simkl: String(media.ids.simkl) };
    if (media.ids.mal) platformIds.myanimelist = String(media.ids.mal);
    if (media.ids.anilist) platformIds.anilist = String(media.ids.anilist);
    return {
      id: `simkl_${media.ids.simkl}`,
      platformIds,
      title: media.title,
      imageUrl: media.poster ? `https://simkl.in/posters/${media.poster}_m.jpg` : '',
      status: normalizeStatus(item.status),
      progress: item.watched_episodes_count,
      totalEpisodes: item.total_episodes_count,
      score: item.user_rating || undefined,
      startDate: item.last_watched ? new Date(item.last_watched) : undefined,
      updatedAt: new Date(),
      source: 'simkl',
    };
  }

}

export const simklProvider = new SimklProvider();
