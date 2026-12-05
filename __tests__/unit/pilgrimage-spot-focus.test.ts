import { describe, expect, test } from 'bun:test';
import { resolvePilgrimageSpotFocus } from '../../libs/services/pilgrimage/pilgrimage-navigation';

// Regression: detail routes keyed by an Atlas work key (`/pilgrimage/hyouka`)
// never focused `focusSpotId`, because focus required a numeric Bangumi id.
describe('resolvePilgrimageSpotFocus', () => {
  test('focuses a spot on a work-key route, once', () => {
    const first = resolvePilgrimageSpotFocus({
      workId: 'hyouka',
      focusSpotId: 'spot-1',
      spotIsAvailable: true,
      consumedKey: null,
    });
    expect(first.spotId).toBe('spot-1');

    const again = resolvePilgrimageSpotFocus({
      workId: 'hyouka',
      focusSpotId: 'spot-1',
      spotIsAvailable: true,
      consumedKey: first.consumedKey,
    });
    expect(again.spotId).toBeNull();
  });

  test('a new spot on the same work focuses again', () => {
    const next = resolvePilgrimageSpotFocus({
      workId: 'hyouka',
      focusSpotId: 'spot-2',
      spotIsAvailable: true,
      consumedKey: 'hyouka:spot-1',
    });
    expect(next.spotId).toBe('spot-2');
  });
});
