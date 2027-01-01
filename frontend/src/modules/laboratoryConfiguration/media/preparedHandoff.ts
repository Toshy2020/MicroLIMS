import type { LabelTarget } from "../../../services/labelService";

// What the register hands to the new lot's record page through the route state after "Prepare media lot": the
// success message and the label to offer. The record page uses it once.
export interface PreparedHandoff {
  message: string;
  print?: LabelTarget;
}

export function readPreparedHandoff(state: unknown): PreparedHandoff | null {
  const prepared = (state as { prepared?: PreparedHandoff } | null | undefined)?.prepared;
  return typeof prepared?.message === "string" ? prepared : null;
}
