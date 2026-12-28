import { afterEach, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import type { ResultCell, ResultGrid } from "../../services/stabilityService";
import { ResultsGrid } from "./ResultsGrid";
import { renderStability, signature } from "./testFixtures";

afterEach(() => localStorage.clear());

it("shows missed pulls, OOS investigation and confirmed results, the reportable retest and an empty pending retest", () => {
  const columns: ResultGrid["columns"] = [
    { timePointId: 1, months: 1, pullId: 41, pullStatus: "Pulled" },
    { timePointId: 2, months: 2, pullId: 42, pullStatus: "Pulled" },
    { timePointId: 3, months: 3, pullId: 43, pullStatus: "Pulled" },
    { timePointId: 4, months: 4, pullId: 44, pullStatus: "Pulled" },
    { timePointId: 5, months: 5, pullId: 45, pullStatus: "Missed" },
    { timePointId: 6, months: 6, pullId: 46, pullStatus: "Cancelled" },
    { timePointId: 7, months: 7, pullId: 47, pullStatus: "Scheduled" },
    { timePointId: 8, months: 8, pullId: 48, pullStatus: "LinkedTimeZero" }
  ];
  const cells: ResultCell[] = columns.map(col => ({
    ...col, sampleId: null, limitSetId: null, resultStatus: null, oosId: null, oosNumber: null,
    oosConclusion: null, oosUnderInvestigation: false, reportableRetestSignature: null, values: []
  }));
  const reading = (value: string) => ({ parameter: null, value, unit: "mg", limitText: "95–105", numericValue: Number(value), resultStatus: null });
  Object.assign(cells[0], { resultStatus: "OosUnderInvestigation", oosUnderInvestigation: true, oosNumber: "OOS-001", oosId: 11, values: [reading("110")] });
  Object.assign(cells[1], { resultStatus: "OutOfSpecification", oosNumber: "OOS-002", oosConclusion: "Confirmed", values: [reading("112")] });
  Object.assign(cells[2], { resultStatus: "WithinLimits", oosNumber: "OOS-003", oosConclusion: "Invalidated", reportableRetestSignature: signature, values: [reading("100")] });
  Object.assign(cells[3], { resultStatus: "RetestPending", oosNumber: "OOS-004", oosConclusion: "Invalidated" });
  renderStability(<ResultsGrid grids={[{ batch: "LOT-01", batchId: 1, condition: "25/60", studyConditionId: 2,
    columns, rows: [{ testCode: "ASSAY", testName: "Assay", cells }] }]} />);
  for (const text of ["Missed", "Cancelled", "Scheduled", "Linked to time-zero release sample",
    "OOS under investigation", "110 mg", "OOS confirmed", "112 mg", "Original invalidated · reportable retest", "100 mg", "Retest pending"]) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.getByRole("link", { name: "OOS-001" }).getAttribute("href")).toBe("/oos-tracking/11");
  expect(getComputedStyle(screen.getByRole("link", { name: "OOS-001" })).whiteSpace).toBe("nowrap");
  const confirmedBadge = screen.getByText("OOS confirmed").closest("[data-status-tone]");
  expect(confirmedBadge?.getAttribute("data-status-tone")).toBe("detected");
  expect(confirmedBadge?.querySelector("[data-status-shape]")?.getAttribute("data-status-shape")).toBe("alarm");
  const pending = screen.getByText("Retest pending").closest("td");
  expect(pending).not.toBeNull();
  if (pending) expect(within(pending).queryByText(/mg/u)).toBeNull();
});

it("shows gap wording when a sample is linked without a status or reportable value", () => {
  const columns: ResultGrid["columns"] = [{ timePointId: 1, months: 3, pullId: 51, pullStatus: "Pulled" }];
  renderStability(<ResultsGrid grids={[{ batch: "LOT-01", batchId: 1, condition: "25/60", studyConditionId: 2,
    columns, rows: [{ testCode: "ASSAY", testName: "Assay", cells: [{
      timePointId: 1, pullId: 51, pullStatus: "Pulled", sampleId: 88, limitSetId: null, resultStatus: null,
      oosId: null, oosNumber: null, oosConclusion: null, oosUnderInvestigation: false,
      reportableRetestSignature: null, values: []
    }] }] }]} />);
  expect(screen.getByText("No reportable value")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open sample, month 3, batch LOT-01" })).toBeTruthy();
});

it("shows the empty state when there are no stability results", () => {
  renderStability(<ResultsGrid grids={[]} />);
  expect(screen.getByText("No stability results to show.")).toBeTruthy();
});
