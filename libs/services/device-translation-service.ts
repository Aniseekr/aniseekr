// Synopsis translation on the phone, for works no source has a synopsis for in
// the app language. iOS 18+ uses Apple's Translation framework, Android uses
// ML Kit; both run on the device, so nothing is sent to us and it costs the
// Atlas Worker nothing. The result is always shown as machine translation.
//
// A language the phone has not downloaded yet is only offered, never fetched
// on its own: the first use shows the system's download prompt (iOS) or pulls
// a model of tens of megabytes (Android), and that is the reader's call.

import { Platform } from 'react-native';
import type { LanguageId } from '../i18n/types';
import { toTraditional } from '../utils/chinese-converter';
import { CacheService } from './cache-service';

export type DeviceTranslationAvailability = 'installed' | 'supported' | 'unsupported';

const SOURCE = 'en';
const TTL_MS = 180 * 24 * 60 * 60 * 1000;
const MAX_CHARS = 6_000;

interface NativeTranslator {
  onTranslateTask(request: {
    input: string;
    sourceLangCode: string;
    targetLangCode: string;
  }): Promise<{ translatedTexts: unknown }>;
  onGetLanguageAvailability(request: {
    sourceLangCode: string;
    targetLangCode: string;
  }): Promise<DeviceTranslationAvailability>;
}

function loadNative(): NativeTranslator | null {
  if (Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) < 18) return null;
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-translate-text') as NativeTranslator;
  } catch {
    return null;
  }
}

/** The code each platform's translator knows the app language by. */
function targetCode(language: LanguageId): string | null {
  if (language === SOURCE) return null;
  if (Platform.OS === 'android') {
    // ML Kit has one Chinese (Simplified) and one Portuguese.
    if (language === 'zh-Hant' || language === 'zh-Hans') return 'zh';
    return language.split('-')[0];
  }
  return language;
}

/** English prose only: the text we translate is the source's English synopsis. */
function isTranslatable(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 20 || trimmed.length > MAX_CHARS) return false;
  const latin = trimmed.replace(/[^\x20-\x7e]/g, '').length;
  return latin / trimmed.length > 0.9;
}

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}.${(h >>> 0).toString(36)}`;
}

const cacheKey = (language: LanguageId, text: string) => `device-mt:v1:${language}:${hash(text)}`;

const availability = new Map<LanguageId, Promise<DeviceTranslationAvailability>>();
const inflight = new Map<string, Promise<string | null>>();
const listeners = new Set<() => void>();

export const deviceTranslationService = {
  /** A translation made earlier, or null. Safe on the render path. */
  getSync(text: string, language: LanguageId): string | null {
    return CacheService.getSync<string>(cacheKey(language, text));
  },

  /** Whether this phone can translate into `language`, and without a download. */
  availability(text: string, language: LanguageId): Promise<DeviceTranslationAvailability> {
    const target = targetCode(language);
    const native = target && isTranslatable(text) ? loadNative() : null;
    if (!native || !target) return Promise.resolve('unsupported');
    let known = availability.get(language);
    if (!known) {
      known = native
        .onGetLanguageAvailability({ sourceLangCode: SOURCE, targetLangCode: target })
        .catch((): DeviceTranslationAvailability => 'unsupported');
      availability.set(language, known);
    }
    return known;
  },

  /** Translate and keep the result. Null when it cannot be done; never throws. */
  translate(text: string, language: LanguageId): Promise<string | null> {
    const target = targetCode(language);
    const native = target && isTranslatable(text) ? loadNative() : null;
    if (!native || !target) return Promise.resolve(null);
    const key = cacheKey(language, text);
    let task = inflight.get(key);
    if (!task) {
      task = (async () => {
        try {
          const result = await native.onTranslateTask({
            input: text,
            sourceLangCode: SOURCE,
            targetLangCode: target,
          });
          const raw = typeof result.translatedTexts === 'string' ? result.translatedTexts : '';
          const out = (language === 'zh-Hant' ? toTraditional(raw) : raw).trim();
          if (!out || out === text.trim()) return null;
          await CacheService.set(key, out, TTL_MS);
          // The language is on the phone now; later synopses translate unasked.
          availability.set(language, Promise.resolve('installed'));
          return out;
        } catch {
          // Declined download, unsupported pair, model failure: keep the original.
          return null;
        } finally {
          inflight.delete(key);
          for (const listener of listeners) listener();
        }
      })();
      inflight.set(key, task);
    }
    return task;
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
