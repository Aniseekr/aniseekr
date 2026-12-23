import { createContext, ReactNode, use, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ANONYMOUS_STATE,
  subscriptionService,
  SubscriptionOffering,
  SubscriptionOfferingPackage,
  SubscriptionState,
} from '../libs/services/subscription/subscription-service';
import { FeatureFlags } from '../constants/FeatureFlags';
import { runAfterInteractions } from '../libs/utils/after-interactions';

interface SubscriptionContextValue extends SubscriptionState {
  /** Real paid entitlement. Unlike `isPro`, never forced on by the free-version posture. */
  adFree: boolean;
  offerings: SubscriptionOffering[];
  loading: boolean;
  refresh: () => Promise<void>;
  purchase: (pkg: SubscriptionOfferingPackage) => Promise<SubscriptionState>;
  restore: () => Promise<SubscriptionState>;
  identify: (uid: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const SubscriptionContext = createContext<SubscriptionContextValue | undefined>(undefined);

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SubscriptionState>(ANONYMOUS_STATE);
  const [offerings, setOfferings] = useState<SubscriptionOffering[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const next = await subscriptionService.refresh();
      setState(next);
      if (!next.unsupported) {
        const list = await subscriptionService.listOfferings();
        setOfferings(list);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    // Cold-start RevenueCat configure()/reload() is network + native work that
    // would compete with the splash animation and the home prefetch. Nothing on
    // the first screen needs entitlement, so run it once the JS thread is idle.
    const handle = runAfterInteractions(() => {
      (async () => {
        await subscriptionService.configure();
        if (!mounted) return;
        await reload();
        if (!mounted) return;
        setLoading(false);
      })().catch((error) => {
        console.error('[subscription] init failed', error);
        if (mounted) setLoading(false);
      });
    });

    const unsub = subscriptionService.subscribe((next) => {
      if (mounted) setState(next);
    });

    return () => {
      mounted = false;
      handle.cancel();
      unsub();
    };
  }, [reload]);

  const purchase = useCallback(async (pkg: SubscriptionOfferingPackage) => {
    return subscriptionService.purchase(pkg);
  }, []);

  const restore = useCallback(() => subscriptionService.restore(), []);

  const identify = useCallback(async (uid: string) => {
    await subscriptionService.identify(uid);
  }, []);

  const signOut = useCallback(async () => {
    await subscriptionService.signOut();
  }, []);

  const value = useMemo<SubscriptionContextValue>(
    () => ({
      ...state,
      adFree: state.isPro,
      offerings,
      loading,
      refresh: reload,
      purchase,
      restore,
      identify,
      signOut,
    }),
    [state, offerings, loading, reload, purchase, restore, identify, signOut]
  );

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}

const FALLBACK_VALUE: SubscriptionContextValue = {
  ...ANONYMOUS_STATE,
  adFree: ANONYMOUS_STATE.isPro,
  offerings: [],
  loading: false,
  refresh: async () => undefined,
  purchase: async () => ANONYMOUS_STATE,
  restore: async () => ANONYMOUS_STATE,
  identify: async () => undefined,
  signOut: async () => undefined,
};

export function useSubscription(): SubscriptionContextValue {
  const ctx = use(SubscriptionContext);
  const base = ctx ?? FALLBACK_VALUE;
  // When premium is disabled, unlock premium features. Ads key off `adFree`.
  // Memoized so consumers keep referential equality between renders.
  return useMemo(() => (FeatureFlags.PREMIUM_ENABLED ? base : { ...base, isPro: true }), [base]);
}
