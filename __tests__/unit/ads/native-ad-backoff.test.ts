import { beforeEach, describe, expect, it } from 'bun:test';
import {
  isNativeAdBackingOff,
  noteNativeAdLoadFailed,
  resetNativeAdBackoff,
} from '../../../libs/services/ads/native-ad-backoff';

describe('native-ad-backoff', () => {
  beforeEach(resetNativeAdBackoff);

  it('retries 30s after one failed load, doubling up to a 10-minute cap', () => {
    // Regression: a single no-fill used to silence ads for 30 minutes,
    // persisted across launches, so almost nobody ever saw one.
    noteNativeAdLoadFailed(0);
    expect(isNativeAdBackingOff(29_999)).toBe(true);
    expect(isNativeAdBackingOff(30_000)).toBe(false);

    noteNativeAdLoadFailed(30_000);
    expect(isNativeAdBackingOff(89_999)).toBe(true);
    expect(isNativeAdBackingOff(90_000)).toBe(false);

    let now = 90_000;
    for (let i = 0; i < 10; i += 1) {
      noteNativeAdLoadFailed(now);
      while (isNativeAdBackingOff(now)) now += 1_000;
    }
    noteNativeAdLoadFailed(now);
    expect(isNativeAdBackingOff(now + 10 * 60_000 - 1)).toBe(true);
    expect(isNativeAdBackingOff(now + 10 * 60_000)).toBe(false);
  });

  it('failures landing during a backoff neither escalate nor extend it', () => {
    // Deck preload and an inline slot failing together are one outage.
    noteNativeAdLoadFailed(0);
    noteNativeAdLoadFailed(0);
    noteNativeAdLoadFailed(20_000);
    expect(isNativeAdBackingOff(30_000)).toBe(false);

    noteNativeAdLoadFailed(30_000);
    expect(isNativeAdBackingOff(90_000)).toBe(false);
  });

  it('a reset clears the backoff and starts over at 30s', () => {
    noteNativeAdLoadFailed(0);
    noteNativeAdLoadFailed(30_000);
    resetNativeAdBackoff();

    expect(isNativeAdBackingOff(30_001)).toBe(false);
    noteNativeAdLoadFailed(100_000);
    expect(isNativeAdBackingOff(130_000)).toBe(false);
  });
});
