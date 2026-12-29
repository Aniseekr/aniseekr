import { describe, expect, it } from 'bun:test';
import { adultSignalTags, hasAdultContentSignal } from '../../libs/services/sfw-content-filter';

describe('adult content signal from ranked tags', () => {
  it('a low-rank community tag does not hide a work, a majority one does', () => {
    // Jujutsu Kaisen Season 2 on AniList: isAdult false, "Incest" voted at 40.
    const lowRank = adultSignalTags([
      { name: 'Gore', rank: 80 },
      { name: 'Incest', rank: 40 },
    ]);
    expect(hasAdultContentSignal({ isAdult: false, tags: lowRank })).toBe(false);

    const majority = adultSignalTags([{ name: 'Nudity', rank: 60 }]);
    expect(hasAdultContentSignal({ isAdult: false, tags: majority })).toBe(true);
  });

  it('a tag without a rank and the isAdult flag count as before', () => {
    expect(hasAdultContentSignal({ tags: adultSignalTags([{ name: 'Nudity' }]) })).toBe(true);
    expect(hasAdultContentSignal({ isAdult: true, tags: [] })).toBe(true);
  });
});
