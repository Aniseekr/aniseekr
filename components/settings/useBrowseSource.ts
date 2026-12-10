import { useCallback, useEffect, useState } from 'react';
import type { PlatformType } from '../../libs/services/auth/types';
import { dataSourceConfig } from '../../libs/services/data-source-config';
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

  return { source, switching, ready, select, healthMap };
}
