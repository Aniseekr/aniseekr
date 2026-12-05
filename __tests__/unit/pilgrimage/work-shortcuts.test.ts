import { describe, expect, it } from 'bun:test';
import {
  EMPTY_WORK_SHORTCUTS,
  RECENT_WORKS_LIMIT,
  myWorksRail,
  parseWorkShortcuts,
  withPinToggled,
  withRecent,
} from '../../../libs/services/pilgrimage/work-shortcuts';

const work = (key: string, at = 1, title = key) => ({ key, title, poster: `p:${key}`, at });

describe('work shortcuts', () => {
  it('PILG-136 recent list dedupes by key keeps latest chrome and caps at twelve', () => {
    let state = EMPTY_WORK_SHORTCUTS;
    for (let i = 0; i < RECENT_WORKS_LIMIT + 3; i += 1) state = withRecent(state, work(`w${i}`, i));
    expect(state.recent).toHaveLength(RECENT_WORKS_LIMIT);
    expect(state.recent[0].key).toBe(`w${RECENT_WORKS_LIMIT + 2}`);

    state = withRecent(state, work('w5', 99, 'Renamed'));
    expect(state.recent[0]).toEqual(work('w5', 99, 'Renamed'));
    expect(state.recent.filter((entry) => entry.key === 'w5')).toHaveLength(1);
  });

  it('PILG-137 pin toggles and opening refreshes pinned chrome', () => {
    let state = withPinToggled(EMPTY_WORK_SHORTCUTS, work('a', 1));
    state = withPinToggled(state, work('b', 2));
    expect(state.pinned.map((entry) => entry.key)).toEqual(['b', 'a']);

    state = withRecent(state, work('a', 3, 'A new title'));
    expect(state.pinned.find((entry) => entry.key === 'a')?.title).toBe('A new title');

    state = withPinToggled(state, work('b', 4));
    expect(state.pinned.map((entry) => entry.key)).toEqual(['a']);
  });

  it('PILG-138 rail orders pinned then recent then collection once each and tolerates bad storage', () => {
    let state = withRecent(EMPTY_WORK_SHORTCUTS, work('r1', 1));
    state = withRecent(state, work('p1', 2));
    state = withRecent(state, work('r2', 3));
    state = withPinToggled(state, work('p1', 4));

    const rail = myWorksRail(state, ['c1', 'r1', 'c2'], 5);
    expect(rail.map((item) => [item.key, item.pinned])).toEqual([
      ['p1', true],
      ['r2', false],
      ['r1', false],
      ['c1', false],
      ['c2', false],
    ]);
    expect(myWorksRail(state, ['c1', 'c2'], 2).map((item) => item.key)).toEqual(['p1', 'r2']);

    expect(parseWorkShortcuts(null)).toEqual(EMPTY_WORK_SHORTCUTS);
    expect(parseWorkShortcuts('not json')).toEqual(EMPTY_WORK_SHORTCUTS);
    expect(parseWorkShortcuts('{"pinned":[{"key":1}],"recent":"x"}')).toEqual(EMPTY_WORK_SHORTCUTS);
  });
});
