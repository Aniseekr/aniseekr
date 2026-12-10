import { describe, expect, it } from 'bun:test';
import {
  carryOfficialMapCounts,
  selectOfficialEventPicks,
  selectOfficialMapWorks,
} from '../../../libs/services/pilgrimage/official-picks';
import type { LocalityEventListRow } from '../../../libs/services/pilgrimage/locality/event-detail';
import type { EventDateState } from '../../../libs/services/pilgrimage/local-intel/event-schedule';

function row(id: string, state: EventDateState): LocalityEventListRow {
  return { event: { id }, state } as unknown as LocalityEventListRow;
}
const occ = (startsAt: string, endsAt: string) => ({
  year: Number(startsAt.slice(0, 4)),
  startsAt,
  endsAt,
});

// 2026-12-03 10:00 JST
const NOW = new Date('2026-12-03T01:00:00Z');

describe('official picks', () => {
  it('PILG-131 picks running and soon-starting events, ending soonest first, never ended or far ones', () => {
    const picks = selectOfficialEventPicks(
      [
        row('ongoing', { state: 'active', occurrence: null }),
        row('long', { state: 'active', occurrence: occ('2026-11-01', '2027-03-31') }),
        row('ended', { state: 'ended', occurrence: occ('2026-10-01', '2026-11-30') }),
        row('soon', { state: 'active', occurrence: occ('2026-11-14', '2026-12-10') }),
        row('later', {
          state: 'upcoming',
          occurrence: occ('2027-03-01', '2027-03-31'),
          startsInDays: 88,
        }),
        row('next', {
          state: 'upcoming',
          occurrence: occ('2026-12-20', '2027-01-20'),
          startsInDays: 17,
        }),
        row('typical', { state: 'unannounced', typicalMonth: 10 }),
      ],
      NOW
    );
    expect(picks.map((p) => String(p.row.event.id))).toEqual(['soon', 'long', 'ongoing', 'next']);
  });

  it('PILG-132 counts days left to the end of the last JST day and flags the last two weeks', () => {
    const [soon, long, ongoing, next] = selectOfficialEventPicks(
      [
        row('soon', { state: 'active', occurrence: occ('2026-11-14', '2026-12-10') }),
        row('long', { state: 'active', occurrence: occ('2026-11-01', '2027-03-31') }),
        row('ongoing', { state: 'active', occurrence: null }),
        row('next', {
          state: 'upcoming',
          occurrence: occ('2026-12-20', '2027-01-20'),
          startsInDays: 17,
        }),
      ],
      NOW
    );
    expect(soon).toMatchObject({ endsInDays: 8, endingSoon: true, startsInDays: null });
    expect(long).toMatchObject({ endingSoon: false });
    expect(ongoing).toMatchObject({ endsInDays: null, endingSoon: false });
    expect(next).toMatchObject({ startsInDays: 17, endsInDays: null });
    const lastDay = selectOfficialEventPicks(
      [row('today', { state: 'active', occurrence: occ('2026-11-01', '2026-12-03') })],
      NOW
    );
    expect(lastDay[0].endsInDays).toBe(1);
  });

  it('PILG-133 recommends works with official maps and keeps bundled counts when the live index lacks them', () => {
    const snapshot = [
      { key: 'a', maps: 1, n: 50 },
      { key: 'b', maps: 3, n: 10 },
      { key: 'c', n: 99 },
    ];
    expect(selectOfficialMapWorks(snapshot).map((w) => w.key)).toEqual(['b', 'a']);

    const liveOld: { key: string; n: number; maps?: number }[] = [
      { key: 'a', n: 51 },
      { key: 'b', n: 10 },
      { key: 'c', n: 99 },
    ];
    expect(carryOfficialMapCounts(liveOld, snapshot)).toEqual([
      { key: 'a', n: 51, maps: 1 },
      { key: 'b', n: 10, maps: 3 },
      { key: 'c', n: 99 },
    ]);

    const liveNew: { key: string; n: number; maps?: number }[] = [
      { key: 'a', n: 51 },
      { key: 'b', n: 10, maps: 2 },
    ];
    expect(carryOfficialMapCounts(liveNew, snapshot)).toEqual(liveNew);
  });
});
