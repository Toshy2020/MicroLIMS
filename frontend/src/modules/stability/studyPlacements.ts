import type { Inventory, ProtocolDetail, ResultGrid } from "../../services/stabilityService";

export interface PlacementRequest { batchId: number; studyConditionId: number; pullId: number }

/**
 * The batch and storage condition shown on the study page: what the address asks for, else the placement of the linked
 * pull, else the first placement or result grid, else the first of the design.
 */
export function pickPlacement(detail: ProtocolDetail, entries: Inventory[], grids: ResultGrid[], wanted: PlacementRequest) {
  const pairs = [...entries, ...grids];
  const batchIds = [...new Set([...detail.batches.map(b => b.id), ...pairs.map(p => p.batchId)])];
  const conditionIds = [...new Set([...detail.conditions.map(c => c.id), ...pairs.map(p => p.studyConditionId)])];
  const askedBatch = batchIds.includes(wanted.batchId) ? wanted.batchId : undefined;
  const askedCondition = conditionIds.includes(wanted.studyConditionId) ? wanted.studyConditionId : undefined;
  const linked = entries.find(e => e.pulls.some(p => p.id === wanted.pullId));
  const usual = (linked ? [linked, ...pairs] : pairs).find(p =>
    (askedBatch === undefined || p.batchId === askedBatch) && (askedCondition === undefined || p.studyConditionId === askedCondition));
  return {
    batchIds, conditionIds,
    batchId: askedBatch ?? usual?.batchId ?? batchIds[0],
    studyConditionId: askedCondition ?? usual?.studyConditionId ?? conditionIds[0]
  };
}

// Picks and counts the server's own statuses and dates; nothing is compared with the browser's clock.
export function summarisePulls(entries: Inventory[]) {
  const current = entries.flatMap(e => e.pulls).filter(p => !p.isReplaced);
  return {
    nextTargetDate: current.filter(p => p.status === "Scheduled").map(p => p.targetDate).sort()[0],
    missed: current.filter(p => p.status === "Missed").length
  };
}

export interface PlacementProblem {
  key: string; kind: "missed" | "voided" | "shortfall" | "deviation" | "result"; batchId: number; studyConditionId: number;
  timePointId?: number; units?: number; status?: string; test?: string;
}

// Only these need no attention (a voided sample is listed by its pull). Any other status, a new one included, is listed.
const settledStatuses = ["WithinLimits", "Absent", "NotDetected", "Voided"];
const failedStatuses = ["OutOfSpecification", "Detected", "OosUnderInvestigation", "RetestPending", "ActionLimitExceeded"];
const needsAttention = (status: string | null) => status !== null && !settledStatuses.includes(status);

/**
 * Everything the batch and condition choice could hide: missed pulls, voided samples not yet replaced, other deviations,
 * unit shortfalls, and every result the server does not report as passed.
 */
export function findProblems(entries: Inventory[], grids: ResultGrid[]): PlacementProblem[] {
  const placements = entries.flatMap(entry => {
    const place = { batchId: entry.batchId, studyConditionId: entry.studyConditionId };
    const pulls: PlacementProblem[] = entry.pulls.filter(p => !p.isReplaced).flatMap(p => [
      ...(p.status === "Missed" ? [{ ...place, key: `missed-${p.id}`, kind: "missed" as const, timePointId: p.timePointId }] : []),
      ...(p.sampleVoided || p.retestSampleVoided
        ? [{ ...place, key: `voided-${p.id}`, kind: "voided" as const, timePointId: p.timePointId }] : [])
    ]);
    pulls.push(...entry.pulls.filter(p => p.deviationRecordId != null && (p.isReplaced || p.status !== "Missed"))
      .map(p => ({ ...place, key: `deviation-${p.id}`, kind: "deviation" as const, timePointId: p.timePointId })));
    return entry.shortfall > 0
      ? [...pulls, { ...place, key: `shortfall-${entry.placementId}`, kind: "shortfall" as const, units: entry.shortfall }]
      : pulls;
  });
  const results = grids.flatMap(grid => grid.rows.flatMap(row => row.cells
    .filter(cell => cell.oosUnderInvestigation || needsAttention(cell.resultStatus)
      || (cell.oosNumber != null && cell.oosConclusion !== "Invalidated"))
    .map(cell => ({
      key: `result-${grid.batchId}-${cell.timePointId}-${row.testCode}`, kind: "result" as const,
      batchId: grid.batchId, studyConditionId: grid.studyConditionId, timePointId: cell.timePointId, test: row.testName,
      status: needsAttention(cell.resultStatus) ? cell.resultStatus ?? undefined : "OosUnderInvestigation"
    }))));
  // Failed results first, then pulls and units, then results that only wait for something.
  const failed = (problem: PlacementProblem) => failedStatuses.includes(problem.status ?? "");
  return [...results.filter(failed), ...placements, ...results.filter(problem => !failed(problem))];
}
