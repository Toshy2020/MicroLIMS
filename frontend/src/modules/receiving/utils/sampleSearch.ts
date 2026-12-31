import type { SampleRecord } from "../types/receivingTypes";

/**
 * Shared register search matching rule used by /receiving (when ?q= is present), kept apart
 * so it can be tested on its own.
 */
export function matchesSampleSearch(
  sample: Pick<
    SampleRecord,
    | "referenceNumber"
    | "originReferenceNumber"
    | "oosGroupCode"
    | "displayName"
    | "batchNumber"
    | "controlNumber"
  >,
  normalizedQuery: string,
  labNames: readonly string[] = []
): boolean {
  if (!normalizedQuery) return true;
  const haystack = [
    sample.referenceNumber,
    sample.originReferenceNumber ?? "",
    sample.oosGroupCode ?? "",
    sample.displayName,
    sample.batchNumber ?? "",
    sample.controlNumber ?? "",
    ...labNames
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(normalizedQuery);
}
