import { NitroModules } from 'react-native-nitro-modules';
import type { WalkRouter } from './specs/WalkRouter.nitro';

export type { WalkRouter };

let router: WalkRouter | null = null;

/** The single native router; the engine mmaps its extract, so one instance is shared. */
export function getWalkRouter(): WalkRouter {
  router ??= NitroModules.createHybridObject<WalkRouter>('WalkRouter');
  return router;
}
