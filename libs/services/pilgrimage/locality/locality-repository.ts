import type {
  AreaDestinationQuery,
  EventQuery,
  LocalityDataLoader,
  LocalityRepository,
  NewsSourceQuery,
  PlaceQuery,
  PlaceRoleQuery,
  PlaceWithRoles,
} from '@/libs/services/pilgrimage/locality/repository';
import type {
  AreaDestination,
  BangumiId,
  EventId,
  LocalityDataEnvelope,
  LocalityEvent,
  LocalityNewsSource,
  NewsSourceId,
  Place,
  PlaceGuide,
  PlaceId,
  PlaceRole,
} from '@/libs/services/pilgrimage/locality/types';
import { remoteLocalityDataLoader } from '@/libs/services/pilgrimage/locality/remote-loader';

/** Validated synchronous queries over the current locality snapshot. */
export class LocalityRepositoryImpl implements LocalityRepository {
  private snapshot: LocalityDataEnvelope | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly loader: LocalityDataLoader) {}

  getSnapshot(): LocalityDataEnvelope {
    // Loaders hand over an envelope they have validated; doing it again here
    // cost about 75 ms on the JS thread the first time a screen read it.
    this.snapshot ??= this.loader.loadInitial();
    return this.snapshot;
  }

  getPlaceById(id: PlaceId): Place | null {
    return this.getSnapshot().entities.places[id] ?? null;
  }

  getPlaces(query: PlaceQuery = {}): readonly Place[] {
    const { entities } = this.getSnapshot();
    const roles = Object.values(entities.roles);
    const events = Object.values(entities.events);
    const areas = Object.values(entities.areaDestinations);
    const eventPlaceIds = query.eventId
      ? new Set(entities.events[query.eventId]?.placeRefs ?? [])
      : null;

    return Object.values(entities.places).filter((place) => {
      if (eventPlaceIds && !eventPlaceIds.has(place.id)) return false;
      if (query.hasGeo !== undefined && (place.geo !== null) !== query.hasGeo) return false;
      if (
        query.roleKinds &&
        !roles.some((role) => role.placeId === place.id && query.roleKinds?.includes(role.kind))
      ) {
        return false;
      }
      if (query.animeId !== undefined) {
        const animeId = query.animeId;
        const direct = place.animeIds.includes(animeId);
        const viaRole = roles.some(
          (role) => role.placeId === place.id && role.animeIds.includes(animeId)
        );
        const viaEvent = events.some(
          (event) => event.animeIds.includes(animeId) && event.placeRefs.includes(place.id)
        );
        const viaArea = areas.some(
          (area) => area.animeIds.includes(animeId) && area.placeRefs.includes(place.id)
        );
        if (!direct && !viaRole && !viaEvent && !viaArea) return false;
      }
      return true;
    });
  }

  async getPlacesForAnime(
    animeId: BangumiId,
    query: Omit<PlaceQuery, 'animeId'> = {}
  ): Promise<readonly PlaceWithRoles[]> {
    const rows = new Map<PlaceId, { place: Place; roles: PlaceRole[] }>();
    for (const place of this.getPlaces({ ...query, animeId })) {
      const roles = this.getRolesForPlace(place.id).filter(
        (role) => !query.roleKinds || query.roleKinds.includes(role.kind)
      );
      rows.set(place.id, { place, roles: [...roles] });
    }

    return [...rows.values()];
  }

  getPlacesForEvent(eventId: EventId): readonly Place[] {
    return this.getPlaces({ eventId });
  }

  getRoles(query: PlaceRoleQuery = {}): readonly PlaceRole[] {
    const ids = query.ids ? new Set(query.ids) : null;
    return Object.values(this.getSnapshot().entities.roles).filter((role) => {
      if (ids && !ids.has(role.id)) return false;
      if (query.placeId !== undefined && role.placeId !== query.placeId) return false;
      if (query.animeId !== undefined && !role.animeIds.includes(query.animeId)) return false;
      if (query.kinds && !query.kinds.includes(role.kind)) return false;
      if (
        query.campaignId !== undefined &&
        (role.kind !== 'stamp_stop' || role.campaignId !== query.campaignId)
      ) {
        return false;
      }
      return true;
    });
  }

  getRolesForPlace(placeId: PlaceId): readonly PlaceRole[] {
    return this.getRoles({ placeId });
  }

  getEvents(query: EventQuery = {}): readonly LocalityEvent[] {
    return Object.values(this.getSnapshot().entities.events).filter((event) => {
      if (query.animeId !== undefined && !event.animeIds.includes(query.animeId)) return false;
      if (query.placeId !== undefined && !event.placeRefs.includes(query.placeId)) return false;
      if (query.categories && !query.categories.includes(event.category)) return false;
      return true;
    });
  }

  getEventById(id: EventId): LocalityEvent | null {
    return this.getSnapshot().entities.events[id] ?? null;
  }

  getEventsForAnime(
    animeId: BangumiId,
    query: Omit<EventQuery, 'animeId'> = {}
  ): readonly LocalityEvent[] {
    return this.getEvents({ ...query, animeId });
  }

  getAreaDestinations(query: AreaDestinationQuery = {}): readonly AreaDestination[] {
    return Object.values(this.getSnapshot().entities.areaDestinations).filter((area) => {
      if (query.animeId !== undefined && !area.animeIds.includes(query.animeId)) return false;
      if (query.programId !== undefined && area.programId !== query.programId) return false;
      if (query.edition !== undefined && area.edition !== query.edition) return false;
      return true;
    });
  }

  getAreaDestinationsForAnime(animeId: BangumiId): readonly AreaDestination[] {
    return this.getAreaDestinations({ animeId });
  }

  getPlaceGuides(placeId: PlaceId): readonly PlaceGuide[] {
    return Object.values(this.getSnapshot().entities.placeGuides).filter(
      (guide) => guide.placeId === placeId
    );
  }

  getNewsSources(query: NewsSourceQuery = {}): readonly LocalityNewsSource[] {
    return Object.values(this.getSnapshot().entities.newsSources).filter((source) => {
      if (query.animeId !== undefined && !source.animeIds.includes(query.animeId)) return false;
      if (query.placeId !== undefined && !source.placeRefs.includes(query.placeId)) return false;
      if (query.eventId !== undefined && !source.eventRefs.includes(query.eventId)) return false;
      if (query.categories && !query.categories.includes(source.category)) return false;
      if (query.recommended !== undefined && source.recommended !== query.recommended) return false;
      return true;
    });
  }

  getNewsSourceById(id: NewsSourceId): LocalityNewsSource | null {
    return this.getSnapshot().entities.newsSources[id] ?? null;
  }

  async refresh(): Promise<void> {
    // Nothing new to fetch: leave the snapshot to load when a screen first reads
    // it. Loading it here parsed and validated about 1.5 MB on the JS thread
    // (some 200 ms) a few seconds into every launch.
    if (this.loader.isDue && !this.loader.isDue()) return;
    const candidate = await this.loader.loadLatest();
    if (candidate === this.snapshot) return;
    this.snapshot = candidate;
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const localityRepository = new LocalityRepositoryImpl(remoteLocalityDataLoader);
