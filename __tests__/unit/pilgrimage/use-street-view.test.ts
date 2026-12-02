import { describe, expect, it } from 'bun:test';

import type { StreetViewResult } from '../../../libs/services/pilgrimage/street-view/street-view-service';
import {
  initialStreetViewState,
  reduceStreetViewState,
  runStreetViewResolve,
  shouldStartStreetViewResolve,
  type StreetViewAction,
} from '../../../hooks/useStreetView';

const LOOK_AROUND_RESULT: StreetViewResult = {
  kind: 'lookaround',
  latitude: 35.658,
  longitude: 139.701,
};

describe('useStreetView state machine', () => {
  it('stays idle until the sheet animation gate opens', () => {
    const targetKey = 'spot-a:35.658000:139.701000';
    const state = reduceStreetViewState(initialStreetViewState, {
      type: 'spotChanged',
      targetKey,
    });

    expect(state).toEqual({ status: 'idle', result: null, targetKey });
    expect(shouldStartStreetViewResolve(false, targetKey, state)).toBe(false);
    expect(shouldStartStreetViewResolve(true, targetKey, state)).toBe(true);

    const resolving = reduceStreetViewState(state, { type: 'resolveStarted', targetKey });

    expect(resolving).toEqual({ status: 'resolving', result: null, targetKey });
    expect(shouldStartStreetViewResolve(true, targetKey, resolving)).toBe(false);
  });

  it('resets on spot changes and ignores stale resolver completions', () => {
    const spotA = 'spot-a:35.658000:139.701000';
    const spotB = 'spot-b:35.659000:139.702000';

    let state = reduceStreetViewState(initialStreetViewState, {
      type: 'spotChanged',
      targetKey: spotA,
    });
    state = reduceStreetViewState(state, { type: 'resolveStarted', targetKey: spotA });
    state = reduceStreetViewState(state, { type: 'spotChanged', targetKey: spotB });
    state = reduceStreetViewState(state, {
      type: 'resolveFinished',
      targetKey: spotA,
      result: LOOK_AROUND_RESULT,
    });

    expect(state).toEqual({ status: 'idle', result: null, targetKey: spotB });

    state = reduceStreetViewState(state, { type: 'resolveStarted', targetKey: spotB });
    state = reduceStreetViewState(state, {
      type: 'resolveFinished',
      targetKey: spotB,
      result: null,
    });

    expect(state).toEqual({ status: 'ready', result: null, targetKey: spotB });
    expect(shouldStartStreetViewResolve(true, spotB, state)).toBe(false);
  });

  it('PILG-026 seeds ready state from a warm peek without a resolving phase', () => {
    const targetKey = 'spot-a:35.658000:139.701000';

    const seededHit = reduceStreetViewState(initialStreetViewState, {
      type: 'spotChanged',
      targetKey,
      seeded: LOOK_AROUND_RESULT,
    });
    expect(seededHit).toEqual({ status: 'ready', result: LOOK_AROUND_RESULT, targetKey });
    expect(shouldStartStreetViewResolve(true, targetKey, seededHit)).toBe(false);

    const seededMiss = reduceStreetViewState(initialStreetViewState, {
      type: 'spotChanged',
      targetKey,
      seeded: null,
    });
    expect(seededMiss).toEqual({ status: 'ready', result: null, targetKey });
    expect(shouldStartStreetViewResolve(true, targetKey, seededMiss)).toBe(false);

    const unknown = reduceStreetViewState(initialStreetViewState, {
      type: 'spotChanged',
      targetKey,
      seeded: undefined,
    });
    expect(unknown).toEqual({ status: 'idle', result: null, targetKey });
    expect(shouldStartStreetViewResolve(true, targetKey, unknown)).toBe(true);
  });

  it('PILG-028 scene unavailable resets a lookaround result so the resolve refires', () => {
    const targetKey = 'spot-a:35.658000:139.701000';
    const ready = reduceStreetViewState(initialStreetViewState, {
      type: 'spotChanged',
      targetKey,
      seeded: LOOK_AROUND_RESULT,
    });

    const reset = reduceStreetViewState(ready, { type: 'lookAroundUnavailable', targetKey });
    expect(reset).toEqual({ status: 'idle', result: null, targetKey });
    expect(shouldStartStreetViewResolve(true, targetKey, reset)).toBe(true);

    // Stale key or non-lookaround results are ignored.
    expect(
      reduceStreetViewState(ready, { type: 'lookAroundUnavailable', targetKey: 'other' })
    ).toBe(ready);
    const mapillaryReady = reduceStreetViewState(initialStreetViewState, {
      type: 'spotChanged',
      targetKey,
      seeded: null,
    });
    expect(
      reduceStreetViewState(mapillaryReady, { type: 'lookAroundUnavailable', targetKey })
    ).toBe(mapillaryReady);
  });

  // Regression 2026-12-03: the card stayed on "Loading street view…" forever
  // because the effect cancelled its own lookup. Every lookup must now end.
  it('ends every lookup: no imagery, failure, timeout, and drops stale answers', async () => {
    const key = 'spot-a:35.658000:139.701000';
    const resolving = reduceStreetViewState(
      reduceStreetViewState(initialStreetViewState, { type: 'spotChanged', targetKey: key }),
      { type: 'resolveStarted', targetKey: key }
    );
    const run = async (lookup: () => Promise<StreetViewResult | null>, current = true) => {
      const actions: StreetViewAction[] = [];
      await runStreetViewResolve(
        key,
        lookup,
        (a) => actions.push(a),
        () => current,
        20
      );
      return actions.reduce(reduceStreetViewState, resolving);
    };

    // No token / empty answer: the service resolves null → a readable "none".
    expect(await run(async () => null)).toEqual({ status: 'ready', result: null, targetKey: key });
    expect(await run(async () => LOOK_AROUND_RESULT)).toEqual({
      status: 'ready',
      result: LOOK_AROUND_RESULT,
      targetKey: key,
    });
    expect(await run(() => Promise.reject(new Error('offline')))).toEqual({
      status: 'failed',
      result: null,
      targetKey: key,
    });
    // A native check that never answers times out instead of spinning.
    expect(await run(() => new Promise<never>(() => undefined))).toEqual({
      status: 'failed',
      result: null,
      targetKey: key,
    });
    // A newer lookup (or an unmounted sheet) owns the state now.
    expect(await run(async () => LOOK_AROUND_RESULT, false)).toEqual(resolving);
  });
});
