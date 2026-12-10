// Ad consent through Google's UMP SDK. In the EEA, the UK and Switzerland the
// law asks before an app may use cookies or device identifiers, even for the
// non-personalised ads this app only ever requests; UMP shows the AdMob-
// configured message there and nowhere else. Every ad request waits for
// `ensureAdsConsent()`; it resolves `canRequestAds` once per launch.
//
// Personalisation stays off regardless of the answer: every request still
// carries NPA_REQUEST_OPTIONS, and there is no tracking prompt (ATT).
import { useEffect, useState } from 'react';

interface ConsentInfo {
  canRequestAds: boolean;
  privacyOptionsRequirementStatus: string;
}

interface ConsentModule {
  AdsConsent: {
    gatherConsent: () => Promise<ConsentInfo>;
    getConsentInfo: () => Promise<ConsentInfo>;
    showPrivacyOptionsForm: () => Promise<ConsentInfo>;
  };
}

function loadConsentModule(): ConsentModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-google-mobile-ads') as ConsentModule;
  } catch {
    return null;
  }
}

let consentPromise: Promise<boolean> | null = null;
let privacyOptionsRequired = false;
const listeners = new Set<(required: boolean) => void>();

function remember(info: ConsentInfo): boolean {
  const required = info.privacyOptionsRequirementStatus === 'REQUIRED';
  if (required !== privacyOptionsRequired) {
    privacyOptionsRequired = required;
    listeners.forEach((listener) => listener(required));
  }
  return info.canRequestAds;
}

/**
 * Ask for consent where the law needs it (shows the form at most once per
 * launch) and say whether ads may be requested. Outside the regulated regions
 * UMP answers yes without showing anything.
 */
export function ensureAdsConsent(): Promise<boolean> {
  consentPromise ??= (async () => {
    const mod = loadConsentModule();
    if (!mod) return false;
    try {
      return remember(await mod.AdsConsent.gatherConsent());
    } catch (error) {
      // Offline or the form failed: a consent given on an earlier launch
      // still counts; otherwise no ads this launch.
      console.warn('[ads] consent check failed', error);
      try {
        return remember(await mod.AdsConsent.getConsentInfo());
      } catch {
        return false;
      }
    }
  })();
  return consentPromise;
}

/** Whether the user must be offered a way to change their ad consent. */
export function useAdsPrivacyOptions(): { required: boolean; open: () => Promise<void> } {
  const [required, setRequired] = useState(privacyOptionsRequired);
  useEffect(() => {
    listeners.add(setRequired);
    void ensureAdsConsent();
    return () => {
      listeners.delete(setRequired);
    };
  }, []);
  const open = async () => {
    const mod = loadConsentModule();
    if (!mod) return;
    try {
      const info = await mod.AdsConsent.showPrivacyOptionsForm();
      // A changed answer applies to every ad request from now on.
      consentPromise = Promise.resolve(remember(info));
    } catch (error) {
      console.warn('[ads] privacy options failed', error);
    }
  };
  return { required, open };
}

/** `canRequestAds` for components: null until known. */
export function useCanRequestAds(enabled: boolean): boolean | null {
  const [can, setCan] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void ensureAdsConsent().then((value) => alive && setCan(value));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return enabled ? can : false;
}
