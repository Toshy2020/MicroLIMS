import type { SampleSummary } from "../types/sampleSummaryTypes";

// The status shown above the test results while testing is still running. Moved unchanged from
// SampleSummaryDialog; the summary's own OverallStatus is the server's workflow roll-up, which
// does not say that a recorded reading is already out of specification or detected.
export function liveOverallStatus(summary: SampleSummary | null | undefined): string {
  if (!summary) return "—";
  if (summary.status === "Approved") return "Approved";
  if (summary.status === "Rejected") return "Rejected";

  const allLocations = summary.testOrders.flatMap((t) => t.locations);
  if (allLocations.length > 0) {
    const nonConforming = allLocations.some((l) => l.status && l.status !== "WithinLimits" && l.status !== "Absent");
    if (nonConforming) return "OutOfSpecification";
  }

  const allReadings = summary.testOrders.flatMap((t) => t.countTestReadings);
  if (allReadings.some((r) => r.status === "OutOfSpecification")) return "OutOfSpecification";

  // Biochemical identification's explicit call overrides selective-plating
  // morphology alone when present - same override as ReportDocumentMapper
  // and TestResultCards apply, so this banner can't disagree with either.
  const allBiochemical = summary.testOrders.flatMap((t) => t.biochemicalResults);
  if (allBiochemical.some((b) => b.organismDetected === true)) return "Detected";
  const allPathogens = summary.testOrders.flatMap((t) => t.pathogenObservations);
  const anyConforming = allPathogens.some((p) => p.observation === "GrowthConforming");
  const biochemicalRulesOutAll = allBiochemical.length > 0 && allBiochemical.every((b) => b.organismDetected === false);
  if (anyConforming && !biochemicalRulesOutAll) return "Detected";

  return summary.status || "WithinLimits";
}
