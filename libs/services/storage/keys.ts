// Storage keys for every preference backed by MMKV.
//
// This file is intentionally dependency-free so each owning module can import
// its own key without pulling in `app-storage` (which transitively pulls
// `react-native-mmkv`).

// --- Tier 1: theme + pilgrimage/camera (frame-1 critical reads) ---
export const THEME_ID_KEY = '@aniseekr/theme';
export const THEME_CUSTOM_ACCENT_KEY = '@aniseekr/customAccent';
export const THEME_RECENT_ACCENTS_KEY = '@aniseekr/recentAccents';
export const THEME_MODE_KEY = '@aniseekr/themeMode';
export const THEME_TINT_INTENSITY_KEY = '@aniseekr/tintIntensity';
export const THEME_INCREASE_CONTRAST_KEY = '@aniseekr/increaseContrast';
/** Premium theme a user kept from the free era; '' once checked with none. */
export const THEME_GRANDFATHERED_KEY = '@aniseekr/grandfatheredTheme';
export const MAP_THEME_STORAGE_KEY = 'aniseekr.pilgrimage.mapTheme.v1';
export const MAP_SOURCE_STYLE_OVERRIDE_KEY = 'aniseekr.pilgrimage.mapSource.styleOverride.v1';
export const PILGRIMAGE_MAP_VIEW_MODE_STORAGE_KEY = 'aniseekr.pilgrimage.mapViewMode.v1';
export const PILGRIMAGE_MAP_COLLECTION_ONLY_KEY = 'aniseekr.pilgrimage.map.collectionOnly';
export const PILGRIMAGE_PLAN_STORAGE_KEY = 'aniseekr.pilgrimage.itinerary.days';
export const VISITED_SPOTS_STORAGE_KEY = 'aniseekr.pilgrimage.visited.v1';
export const VISITED_SPOTS_STORAGE_KEY_V2 = 'aniseekr.pilgrimage.visited.v2';
export const VISITED_SPOTS_LEGACY_KEY = 'aniseekr.pilgrimage.visited.legacy';
export const STAMP_DETAILS_STORAGE_KEY = 'aniseekr.pilgrimage.stamp-details.v1';
export const TRACK_ACTIVE_STORAGE_KEY = 'aniseekr.pilgrimage.track.active.v1';
/** Prefix for the recording's point chunks (`…chunk.${n}`). */
export const TRACK_ACTIVE_CHUNK_KEY_PREFIX = 'aniseekr.pilgrimage.track.active.chunk.';
export const TRACK_INDEX_STORAGE_KEY = 'aniseekr.pilgrimage.track.index.v1';
export const SPOT_INTENTS_STORAGE_KEY = 'aniseekr.pilgrimage.spot-intents.v1';
export const SPOT_INTENTS_STORAGE_KEY_V2 = 'aniseekr.pilgrimage.spot-intents.v2';
export const CAPTURES_STORAGE_KEY = '@aniseekr/pilgrimage/captures/v1';
export const CAPTURES_STORAGE_KEY_V2 = '@aniseekr/pilgrimage/captures/v2';
export const CAMERA_SETTINGS_STORAGE_KEY = 'aniseekr:camera-settings:v4';
export const SPOT_REFERENCES_STORAGE_KEY = 'aniseekr.pilgrimage.spot-references.v1';
export const OFFLINE_PACKS_STORAGE_KEY = 'aniseekr.pilgrimage.offline-packs.v1';
export const OFFICIAL_MAPS_STORAGE_KEY = 'aniseekr.pilgrimage.official-maps.v1';
export const SCENE_ID_DISCLOSURE_STORAGE_KEY = 'aniseekr.pilgrimage.sceneId.disclosure.v1';
export const PILGRIMAGE_WORK_SHORTCUTS_KEY = 'aniseekr.pilgrimage.work-shortcuts.v1';
export const NEWS_FOLLOWS_STORAGE_KEY = 'aniseekr.news.follows.v1';

// --- Tier 2: pref services ---
export const USER_PREFS_STORAGE_KEY = 'aniseekr.user.prefs.v1';
export const COLLECTION_SORT_MODE_STORAGE_KEY = 'aniseekr.collection.sortMode.v1';
export const COLLECTION_FOLDER_SORT_MODE_STORAGE_KEY = 'aniseekr.collection.folderSortMode.v1';
export const BANGUMI_PREFS_STORAGE_KEY = 'aniseekr.bangumi.prefs.v1';
export const BANGUMI_SEASON_SKIPS_STORAGE_KEY = 'aniseekr.bangumi.seasonSkips.v1';
export const BROWSE_SOURCE_STORAGE_KEY = 'aniseekr.browseSource';
export const ALLOW_R18_STORAGE_KEY = 'aniseekr.allowR18Content';
export const ONBOARDING_COMPLETE_KEY = 'aniseekr.onboarding.complete.v1';

// --- Tier 3: user repository / search / collection / notifications / cloud ---
// These were the remaining AsyncStorage users that all moved to MMKV in one
// pass — same key names, same string formats, just a faster backend.
export const USER_PRIMARY_PLATFORM_KEY = 'aniseekr.user.primaryPlatform';
export const USER_DISPLAY_NAME_KEY = 'aniseekr.user.displayName';
export const USER_AVATAR_URI_KEY = 'aniseekr.user.avatarUri';
export const SEARCH_RECENT_KEY = '@aniseekr/search/recent';
export const COLLECTION_SEARCH_RECENTS_KEY = 'aniseekr.collection.search.recents.v1';
export const NOTIFICATION_PREFS_KEY = '@aniseekr/notifications/prefs';
export const BACKUP_LAST_RUN_KEY = 'aniseekr.cloud.lastBackup.v1';
export const BACKUP_ENCRYPTION_TOGGLE_KEY = 'aniseekr.cloud.encryption.enabled.v1';
export const BACKUP_PROVIDER_KEY = 'aniseekr.cloud.provider.v1';
export const AUTO_BACKUP_PREFS_KEY = 'aniseekr.cloud.autoBackup.prefs.v1';
export const AUTO_BACKUP_LAST_RUN_KEY = 'aniseekr.cloud.autoBackup.lastRunAt';
export const AUTO_BACKUP_LAST_ERR_KEY = 'aniseekr.cloud.autoBackup.lastError';
export const SYNC_PREFS_KEY = '@aniseekr/sync/prefs';
export const SYNC_LAST_RUN_KEY = '@aniseekr/sync/lastRun';
/** Which platforms a sync reads from and writes to (sync-roles.ts). */
export const SYNC_ROLES_KEY = '@aniseekr/sync/roles';
/** Index of on-device snapshots under Documents/backups (id → meta). */
export const LOCAL_SNAPSHOTS_KEY = 'aniseekr.localSnapshots.v1';
/** The last sync's outcome: time, change list, snapshot to undo to. */
export const LAST_SYNC_KEY = 'aniseekr.sync.last.v1';
export const LANGUAGE_PRIORITY_KEY = '@aniseekr/title-language-priority';
/** App UI language preference: 'auto' or a `LanguageId` (libs/i18n/types.ts). */
export const APP_LANGUAGE_KEY = '@aniseekr/app-language';
/** Language used to render anime vocab (genres / tags / studios). 'auto' = follow app language. */
export const ANIME_VOCAB_LANG_KEY = '@aniseekr/anime/vocab-language';
/** Whether to render original text alongside every translation. */
export const ANIME_SHOW_ORIGINAL_KEY = '@aniseekr/anime/show-original';
export const GACHA_USER_DATA_KEY = '@gacha_user_data';
/** Prefix for one-shot collection tip-dismissal flags (`@aniseekr/${tip}`). */
export const COLLECTION_TIP_KEY_PREFIX = '@aniseekr/';
/** Prefix for swipe-action tip-dismissal flags (`@aniseekr/tip/${id}`). */
export const SWIPE_ACTION_TIP_KEY_PREFIX = '@aniseekr/tip/';
/** '1' when Settings → Advanced shows data-source status toasts (rate limit / recovered). */
export const SOURCE_NOTICES_VISIBLE_KEY = '@aniseekr/sourceNotices/visible';

/** AI assistants the user connected (libs/services/agent). Keys and tokens are in SecureStore, not here. */
export const AGENT_CONNECTIONS_STORAGE_KEY = 'aniseekr.agent.connections.v1';
