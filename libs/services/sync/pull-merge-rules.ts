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

export interface ReadFieldInput {
  field: PulledField;
  local: string | number | null | undefined;
  remote: string | number | null | undefined;
  /** The field has a local edit still waiting to be sent. */
  pendingLocalEdit: boolean;
  /** The platform's edit is later than that unsent local edit; null when unknown. */
  remoteEditedAfterLocal: boolean | null;
}

/**
 * What a sync may do to one field when pulling from the platform the user
 * chose to read from. That platform is where their list lives: its value
 * stands unless the device has an edit it has not sent yet.
 */
export function decideReadField(input: ReadFieldInput): PulledFieldDecision {
  if (isEmpty(input.remote)) return 'keep';
  if (input.remote === input.local) return 'keep';
  if (input.field === 'score' && sameScore(input.local, input.remote)) return 'keep';
  if (input.pendingLocalEdit) return input.remoteEditedAfterLocal === true ? 'conflict' : 'keep';
  return 'apply';
}

/** Local scores are 0–100; less than one point apart is a platform rounding it. */
function sameScore(
  a: string | number | null | undefined,
  b: string | number | null | undefined
): boolean {
  return !isEmpty(a) && !isEmpty(b) && Math.abs(Number(a) - Number(b)) < 10;
}

export type CombinedReadValue =
  | { kind: 'none' }
  | { kind: 'value'; value: string | number }
  | { kind: 'disagree' };

/**
 * Advanced mode reads from several platforms. Their values for one field
 * become one value when they agree; a platform with nothing recorded (0, null)
 * has no say.
 */
export function combineReadValues(
  field: PulledField,
  values: (string | number | null | undefined)[]
): CombinedReadValue {
  const present = values.filter((v): v is string | number => !isEmpty(v));
  if (present.length === 0) return { kind: 'none' };
  // One 8.5 comes back as 9 from one platform and 8 from another: a spread of
  // up to one point is the same score rounded two ways.
  const agree =
    field === 'score'
      ? Math.max(...present.map(Number)) - Math.min(...present.map(Number)) <= 10
      : present.every((v) => v === present[0]);
  return agree ? { kind: 'value', value: present[0] } : { kind: 'disagree' };
}
