import { describe, expect, it } from 'bun:test';
import {
  inWalkBBox,
  walkCellBBox,
  walkCellId,
} from '../../../libs/services/pilgrimage/walk-route/walk-cells';

// Same coordinates as aniseekr-atlas-api scripts/walk-tiles/cells.test.ts: if either side's
// math drifts, the app would ask for a cell that does not cover the spot.
describe('walk cells (contract with atlas-api)', () => {
  it('names Tokyo Station 713_2795', () => {
    expect(walkCellId(35.681236, 139.767125)).toBe('713_2795');
  });

  it('puts a point on a grid line in the cell to its north/east, without float drift', () => {
    expect(walkCellId(35.65, 139.75)).toBe('713_2795');
  });

  it('has no cell outside Japan', () => {
    expect(walkCellId(0, 0)).toBeNull();
    expect(walkCellId(48.85, 2.35)).toBeNull();
    expect(walkCellId(Number.NaN, 139)).toBeNull();
  });

  it('covers the cell plus the buffer', () => {
    expect(walkCellBBox('713_2795')).toEqual([139.725, 35.63, 139.825, 35.72]);
    expect(walkCellBBox('713-2795')).toBeNull();
  });

  it('reaches ~2 km outside the core but not to Shinjuku', () => {
    const bbox = walkCellBBox('713_2795')!;
    expect(inWalkBBox(bbox, 35.6873, 139.761)).toBe(true);
    expect(inWalkBBox(bbox, 35.69, 139.7)).toBe(false);
  });
});
