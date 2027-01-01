/**
 * Compares two form field values by content rather than object reference.
 * Arrays (such as selected instrument IDs) are compared as unordered sets of
 * sorted primitives; everything else uses strict equality.
 */
export function fieldValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    const sortedA = [...a].sort();
    const sortedB = [...b].sort();
    return sortedA.every((item, idx) => item === sortedB[idx]);
  }
  return false;
}

export interface ReloadedFieldConflict<T, K extends keyof T = keyof T> {
  field: K;
  savedValue: T[K];
}

export interface MergedReloadResult<T extends object, K extends keyof T = keyof T> {
  merged: T;
  conflicts: ReloadedFieldConflict<T, K>[];
}

/**
 * Merges a freshly reloaded record into a user's in-progress form.
 * - Fields the user did not change follow the freshly saved record.
 * - Fields the user changed keep what the user typed.
 * - When both the user and someone else changed the same field differently,
 *   the freshly saved value is returned in `conflicts` so the UI can show it
 *   before the user saves again.
 */
export function mergeReloadedFields<T extends object, K extends keyof T = keyof T>(
  typed: T,
  before: T,
  fresh: T,
  keys?: readonly K[]
): MergedReloadResult<T, K> {
  const merged: T = { ...fresh };
  const conflicts: ReloadedFieldConflict<T, K>[] = [];
  const fields = keys ?? (Object.keys(typed) as K[]);

  for (const key of fields) {
    const userChanged = !fieldValuesEqual(typed[key], before[key]);
    const serverChanged = !fieldValuesEqual(fresh[key], before[key]);
    if (userChanged) {
      merged[key] = typed[key];
      if (serverChanged && !fieldValuesEqual(typed[key], fresh[key])) {
        conflicts.push({ field: key, savedValue: fresh[key] });
      }
    }
  }

  return { merged, conflicts };
}
