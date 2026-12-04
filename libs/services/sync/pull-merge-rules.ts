/**
 * What a pull may do to one field of a title the device already has.
 *
 * The rule the user relies on: a sync only fills gaps. It never erases a local
 * value, never lowers progress, and replaces a value the user already has only
 * when the platform's edit is provably newer; anything else waits for the user
 * as a conflict.
 */
export type PulledField = 'status' | 'progress' | 'score';
export type PulledFieldDecision = 'keep' | 'apply' | 'conflict';

export interface PulledFieldInput {
  field: PulledField;
  local: string | number | null | undefined;
  remote: string | number | null | undefined;
  /** The field has a local edit still waiting to be sent. */
  pendingLocalEdit: boolean;
  /** Platform edit time is later than the local row's; null when unknown. */
  remoteNewer: boolean | null;
}

function isEmpty(value: string | number | null | undefined): boolean {
  return value === null || value === undefined || value === '' || value === 0;
}

export function decidePulledField(input: PulledFieldInput): PulledFieldDecision {
  if (isEmpty(input.remote)) return 'keep';
  if (input.pendingLocalEdit) return 'keep';
  if (isEmpty(input.local)) return 'apply';
  if (input.remote === input.local) return 'keep';
  // Local scores are 0–100; most platforms keep whole points, so 8.5 comes back
  // as 8 or 9. Less than one point apart is the same score, and the device's
  // finer value stays.
  if (input.field === 'score' && Math.abs(Number(input.remote) - Number(input.local)) < 10) {
    return 'keep';
  }
  if (input.field === 'progress') {
    // Watching further elsewhere is safe to take; going backwards needs the user.
    return Number(input.remote) > Number(input.local) ? 'apply' : 'conflict';
  }
  if (input.remoteNewer === true) return 'apply';
  // The device's edit is provably later: it stands. Unknown age: the user decides.
  return input.remoteNewer === false ? 'keep' : 'conflict';
}
