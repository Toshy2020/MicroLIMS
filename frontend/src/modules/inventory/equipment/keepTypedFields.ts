/** A form after its record was read again: fields the user typed in stay, the rest follow the record. */
export function keepTypedFields<T extends object>(typed: T, before: T, fresh: T): T {
  const next: T = { ...fresh };
  (Object.keys(typed) as (keyof T)[]).forEach((key) => {
    if (typed[key] !== before[key]) next[key] = typed[key];
  });
  return next;
}
