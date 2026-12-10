import { describe, expect, it } from 'bun:test';
import { combineReadValues, decidePulledField, decideReadField } from '../../../libs/services/sync/pull-merge-rules';

const base = { pendingLocalEdit: false, remoteNewer: true as boolean | null };

describe('decidePulledField', () => {
  it('never lets an empty remote value erase a local one', () => {
    expect(decidePulledField({ ...base, field: 'score', local: 80, remote: null })).toBe('keep');
    expect(decidePulledField({ ...base, field: 'score', local: 80, remote: 0 })).toBe('keep');
    expect(decidePulledField({ ...base, field: 'progress', local: 5, remote: null })).toBe('keep');
    expect(decidePulledField({ ...base, field: 'status', local: 'watching', remote: '' })).toBe(
      'keep'
    );
  });

  // Regression (2026-12-04 QA): 8.5 sent to whole-number platforms came back as
  // 9 (MAL/Bangumi/SIMKL) and 8 (Shikimori) and asked the user every sync.
  it('treats a platform rounding the device score as the same score', () => {
    expect(decidePulledField({ ...base, remoteNewer: null, field: 'score', local: 85, remote: 90 })).toBe('keep');
    expect(decidePulledField({ ...base, field: 'score', local: 85, remote: 80 })).toBe('keep');
    expect(decidePulledField({ ...base, field: 'score', local: 80, remote: 90 })).toBe('apply');
  });

  it('never lowers progress, even from a newer platform edit; it asks instead', () => {
    expect(decidePulledField({ ...base, field: 'progress', local: 9, remote: 2 })).toBe('conflict');
    expect(decidePulledField({ ...base, field: 'progress', local: 2, remote: 9 })).toBe('apply');
  });

  it('keeps a field whose local edit has not been sent yet', () => {
    expect(
      decidePulledField({
        ...base,
        pendingLocalEdit: true,
        field: 'status',
        local: 'completed',
        remote: 'watching',
      })
    ).toBe('keep');
  });

  it('replaces a value the user already has only when the platform edit is newer, asks when unknown', () => {
    const changed = { field: 'status' as const, local: 'planned', remote: 'completed' };
    expect(decidePulledField({ ...changed, pendingLocalEdit: false, remoteNewer: true })).toBe(
      'apply'
    );
    expect(decidePulledField({ ...changed, pendingLocalEdit: false, remoteNewer: false })).toBe(
      'keep'
    );
    expect(decidePulledField({ ...changed, pendingLocalEdit: false, remoteNewer: null })).toBe(
      'conflict'
    );
  });

  it('fills a field the device does not have yet and leaves equal values alone', () => {
    const unknownAge = { pendingLocalEdit: false, remoteNewer: null };
    expect(decidePulledField({ ...unknownAge, field: 'score', local: null, remote: 70 })).toBe(
      'apply'
    );
    expect(
      decidePulledField({ ...unknownAge, field: 'status', local: 'watching', remote: 'watching' })
    ).toBe('keep');
  });
});

describe('decideReadField (the platform the user reads from)', () => {
  const read = { pendingLocalEdit: false, remoteEditedAfterLocal: null as boolean | null };

  it('takes the platform value when the device has nothing unsent, even lower progress', () => {
    expect(decideReadField({ ...read, field: 'progress', local: 9, remote: 2 })).toBe('apply');
    expect(decideReadField({ ...read, field: 'status', local: 'completed', remote: 'watching' })).toBe('apply');
  });

  // Bangumi cannot store progress and Annict cannot store a score: they send
  // 0 or nothing, which means "not recorded there", not "erase it".
  it('never lets an empty or zero platform value erase the device value', () => {
    expect(decideReadField({ ...read, field: 'progress', local: 5, remote: 0 })).toBe('keep');
    expect(decideReadField({ ...read, field: 'score', local: 80, remote: null })).toBe('keep');
    expect(decideReadField({ ...read, field: 'status', local: 'watching', remote: '' })).toBe('keep');
  });

  // MAL keeps whole points: 8.5 comes back as 9 and would overwrite the
  // device's 8.5 on every sync.
  it('keeps the device score when the platform only rounded it', () => {
    expect(decideReadField({ ...read, field: 'score', local: 85, remote: 90 })).toBe('keep');
    expect(decideReadField({ ...read, field: 'score', local: 85, remote: 80 })).toBe('keep');
    expect(decideReadField({ ...read, field: 'score', local: 70, remote: 90 })).toBe('apply');
  });

  it('keeps an unsent device edit unless the platform was edited after it', () => {
    const pending = { field: 'status' as const, local: 'completed', remote: 'watching', pendingLocalEdit: true };
    expect(decideReadField({ ...pending, remoteEditedAfterLocal: false })).toBe('keep');
    expect(decideReadField({ ...pending, remoteEditedAfterLocal: null })).toBe('keep');
    expect(decideReadField({ ...pending, remoteEditedAfterLocal: true })).toBe('conflict');
  });
});

describe('combineReadValues (advanced mode: several platforms read)', () => {
  it('gives one value when the platforms agree, ignoring ones with nothing recorded', () => {
    expect(combineReadValues('status', ['watching', 'watching', null])).toEqual({ kind: 'value', value: 'watching' });
    expect(combineReadValues('progress', [7, 0, 7])).toEqual({ kind: 'value', value: 7 });
    expect(combineReadValues('score', [null, 0])).toEqual({ kind: 'none' });
  });

  it('reports a disagreement instead of picking a winner', () => {
    expect(combineReadValues('status', ['watching', 'completed'])).toEqual({ kind: 'disagree' });
    expect(combineReadValues('progress', [7, 9])).toEqual({ kind: 'disagree' });
    expect(combineReadValues('score', [70, 90])).toEqual({ kind: 'disagree' });
  });

  it('treats scores within one point as the same score', () => {
    expect(combineReadValues('score', [85, 90, 80])).toEqual({ kind: 'value', value: 85 });
  });
});
