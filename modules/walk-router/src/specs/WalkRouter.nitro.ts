import type { HybridObject } from 'react-native-nitro-modules';

/**
 * On-device Valhalla (valhalla-mobile) routing against one tile extract tar.
 * Requests and responses are Valhalla's own JSON; the JS side builds and parses them.
 */
export interface WalkRouter extends HybridObject<{ ios: 'swift'; android: 'kotlin' }> {
  /** Opens (or reopens) the engine on a Valhalla tile extract `.tar`. Throws if it cannot. */
  open(tileExtractPath: string): void;
  /** The currently open extract, or undefined. */
  readonly openPath: string | undefined;
  /** Valhalla `route` request JSON → response JSON, off the JS thread. Rejects on an engine error. */
  route(requestJson: string): Promise<string>;
  close(): void;
}
