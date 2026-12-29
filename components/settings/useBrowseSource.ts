import { useCallback, useEffect, useState } from 'react';
import type { PlatformType } from '../../libs/services/auth/types';
import { authService } from '../../libs/services/auth/auth-service';
import {
  ACCOUNT_ONLY_BROWSE_PLATFORMS,
  BROWSE_SUPPORTED_PLATFORMS,
  dataSourceConfig,
} from '../../libs/services/data-source-config';
import {
  dataSourceSwitchingCoordinator,
  type SwitchingState,
} from '../../libs/services/data-source-switching-coordinator';
import {
  sourceStatusBus,
  type SourceHealthSnapshot,
} from '../../libs/services/data-sources/source-status-bus';
import { hapticsBridge } from '../../modules/haptics/hapticsBridge';

/**
 * Current browse source + switching state, shared by every place that lets the
 * user change it (settings page, sheets, Discover chip). Only calls the
 * existing config / coordinator APIs.
 */
export function useBrowseSource() {
  const [source, setSource] = useState<PlatformType>(dataSourceConfig.browseSource);
  const [switching, setSwitching] = useState<SwitchingState>(() =>
    dataSourceSwitchingCoordinator.getState()
  );
  const [ready, setReady] = useState(dataSourceConfig.isInitialized);
  const [healthMap, setHealthMap] = useState<Partial<Record<PlatformType, SourceHealthSnapshot>>>(
    () => sourceStatusBus.getAllHealth()
  );

  // Account-only sources appear once their account is connected. The current
  // source always stays listed so it can be seen and switched away from.
  const [connected, setConnected] = useState<PlatformType[]>(() =>
    authService.getConnectedPlatforms()
  );
  useEffect(() => {
    let cancelled = false;
    void authService
      .initialize()
      .then(() => {
        if (!cancelled) setConnected(authService.getConnectedPlatforms());
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const platforms = BROWSE_SUPPORTED_PLATFORMS.filter(
    (platform) =>
      platform === source ||
      !ACCOUNT_ONLY_BROWSE_PLATFORMS.includes(platform) ||
      connected.includes(platform)
  );

  useEffect(
    () =>
      sourceStatusBus.subscribeHealth((snapshot) => {
        setHealthMap((prev) => ({ ...prev, [snapshot.platform]: snapshot }));
      }),
    []
  );

  useEffect(() => {
    let cancelled = false;
    if (dataSourceConfig.isInitialized) return;
    dataSourceConfig
      .init()
      .then(() => {
        if (!cancelled) setSource(dataSourceConfig.browseSource);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () =>
      dataSourceSwitchingCoordinator.subscribe((state) => {
        setSwitching(state);
        if (state.kind === 'completed') setSource(state.source);
      }),
    []
  );

  const select = useCallback(
    async (platform: PlatformType) => {
      if (platform === source || switching.kind === 'switching') return;
      const previous = source;
      try {
        await dataSourceConfig.setBrowseSource(platform);
        hapticsBridge.selection();
        setSource(platform);
        void dataSourceSwitchingCoordinator.beginSwitch(previous, platform);
      } catch (err) {
        console.warn('[useBrowseSource] setBrowseSource failed', err);
        sourceStatusBus.emit({
          kind: 'source_offline',
          primarySource: platform,
          scope: 'browse',
        });
      }
    },
    [source, switching.kind]
  );

  return { source, switching, ready, select, healthMap, platforms };
}
