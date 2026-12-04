import { describe, expect, it } from 'bun:test';
import { decidePulledField } from '../../../libs/services/sync/pull-merge-rules';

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
