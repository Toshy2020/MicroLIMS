import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ComplianceKpiSummaryDto } from "../types/trainingMatrixTypes";
import { ComplianceDashboardPage } from "./ComplianceDashboardPage";
import { mount, restoreServer, server } from "./screenTestServer";

afterEach(() => {
  cleanup();
  restoreServer();
});

const KPIS: ComplianceKpiSummaryDto = {
  totalTrackedUsers: 18,
  totalEffectiveDocuments: 12,
  totalRequiredAssignments: 100,
  completedAssignments: 85,
  pendingAssignments: 9,
  overdueAssignments: 4,
  supersededGapCount: 2,
  overallComplianceRatePercentage: 85,
  departmentCompliance: [{ departmentId: 3, departmentName: "Quality Control", requiredCount: 40, completedCount: 30, overdueCount: 2, complianceRatePercentage: 75 }],
  topOverdueDocuments: [{ documentMasterId: 8, companyDocumentCode: "SOP-014", title: "Booth", overdueCount: 3 }]
};
const URL = "/document-control/training-matrix/kpis";
const MATRIX = "/document-control/training-matrix";

describe("compliance dashboard", () => {
  it("shows the server's figures and links each count to the matrix filtered the same way", async () => {
    server({ [URL]: () => KPIS });
    mount(<ComplianceDashboardPage />);

    expect(await screen.findByText("85.0 %")).toBeTruthy();
    expect(screen.getByText("85 / 100 required assignments")).toBeTruthy();
    expect(screen.getByText("18 people · 12 effective documents")).toBeTruthy();
    const href = (name: RegExp) => screen.getByRole("link", { name }).getAttribute("href");
    expect(href(/Qualified and completed/)).toBe(`${MATRIX}?status=Qualified`);
    expect(href(/Overdue exceptions/)).toBe(`${MATRIX}?status=Overdue`);
    expect(href(/Superseded gaps/)).toBe(`${MATRIX}?status=TrainedOnSupersededOnly`);

    const row = within(screen.getByRole("row", { name: /Quality Control/ }));
    expect(row.getByRole("link", { name: "Quality Control" }).getAttribute("href")).toBe(`${MATRIX}?departmentId=3`);
    expect(row.getByText("! 2")).toBeTruthy();
    expect(row.getByText("75.0 %")).toBeTruthy();
    expect(screen.getByRole("link", { name: "SOP-014" }).getAttribute("href")).toBe("/document-control/documents/8");
    expect(screen.getByText("! 3 overdue")).toBeTruthy();
  });

  it("opens the matrix from the overdue count", async () => {
    server({ [URL]: () => KPIS });
    const { user, router } = mount(<ComplianceDashboardPage />);
    await user.click(await screen.findByRole("link", { name: /Overdue exceptions/ }));
    expect(router.state.location.search).toBe("?status=Overdue");
  });
});
