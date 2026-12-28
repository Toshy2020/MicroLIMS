import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { apiClient } from "../../services/apiClient";
import { AuthProvider } from "../../contexts/AuthContext";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { PERMISSIONS } from "../../routes/routes";
import { KpiPerformanceTab } from "./components/KpiPerformanceTab";
import { dashboard, entry, workload, workloadRow } from "./kpiFixtures";
import type { WorkflowProfileOverview, WorkflowProfileVersion } from "./types/workflowProfileTypes";

// What the KPI tab asks the server for. Written before W5-3.3b and unchanged by it.

vi.mock("../../services/apiClient", async (original) => ({
  ...(await original<typeof import("../../services/apiClient")>()),
  apiClient: { get: vi.fn(), post: vi.fn() }
}));
vi.mock("../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ MasterDataChanged: "Recorded MasterDataChanged" })
}));

const overview: WorkflowProfileOverview = {
  types: [{
    workflowType: "CountTest", effectiveWorkUnits: 1, effectiveTargetAnalystDays: 7, lastEffectiveFrom: "2026-01-01",
    lastChangeAt: "2026-01-01T09:00:00Z", lastChangeByName: "Jane Head", coverage: "Configured", draftCount: 1, tests: []
  }]
};
const draft: WorkflowProfileVersion = {
  id: 7, workflowType: "CountTest", testCode: null, testName: null, workUnits: 1.5, targetAnalystDays: null,
  effectiveFrom: "2026-10-20", status: "Draft", reasonForChange: "Imported", electronicSignatureId: null,
  createdByUserId: 0, createdByName: "System (legacy import)", createdAt: "2026-10-01T00:00:00Z", signedAt: null, signedByName: null, signatureMeaningText: null, version: 4
};

const records = { key: "sample-tat", page: 1, pageSize: 50, total: 0, items: [] };
const answers: Record<string, unknown> = {
  "/reporting/filter-options": { testCodes: [], subjectNames: [], categories: [] },
  "/kpi/dashboard": dashboard([entry()]),
  "/kpi/definitions": { kpis: [], profilesInForce: [] },
  "/kpi/sample-tat/records": records,
  "/kpi/workload": workload([workloadRow()]),
  "/kpi/workload/tests": records,
  "/kpi/workflow-profiles/overview": overview,
  "/kpi/workflow-profiles/coverage": { typesWithoutUnits: [], typesWithoutTarget: [], testsNeedingConfiguration: [] },
  "/kpi/workflow-profiles": [draft]
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-11T10:00:00Z"));
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.KPI_CONFIGURE_PROFILES]));
  vi.mocked(apiClient.get).mockImplementation((url: string) => Promise.resolve({ data: { success: true, data: answers[url] }, headers: {} }));
  vi.mocked(apiClient.post).mockImplementation((url: string) =>
    Promise.resolve({ data: url.endsWith("/pdf") ? new Blob(["x"]) : { success: true, data: draft }, headers: {} }));
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  localStorage.clear();
});

const show = () => render(
  <MemoryRouter><AuthProvider><PinnedLightTheme><KpiPerformanceTab /></PinnedLightTheme></AuthProvider></MemoryRouter>
);
const range = { from: "2026-09-12", to: "2026-10-11" };
const got = (url: string, options: unknown) => waitFor(() => expect(apiClient.get).toHaveBeenCalledWith(url, options));

describe("KPI requests", () => {
  it("dashboard, workload, definitions and records", async () => {
    const user = userEvent.setup();
    show();
    await got("/kpi/dashboard", { params: range });
    await got("/kpi/workload", { params: range });
    await got("/kpi/definitions", { params: range });
    await user.click(await screen.findByRole("button", { name: /^Sample TAT/ }));
    await got("/kpi/sample-tat/records", { params: { ...range, page: 1, pageSize: 50 } });
    await user.click(await screen.findByRole("button", { name: "Close records" }));
    await user.click(await screen.findByRole("button", { name: /Amy Analyst/ }));
    await got("/kpi/workload/tests", { params: { ...range, analystId: 1, page: 1, pageSize: 50 } });
  });

  it("PDF export", async () => {
    const user = userEvent.setup();
    show();
    const button = () => screen.getByRole("button", { name: "Export PDF" }) as HTMLButtonElement;
    await screen.findByRole("button", { name: /Amy Analyst/ });
    await waitFor(() => expect(button().disabled).toBe(false));
    await user.click(button());
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/kpi/export/pdf",
      { ...range, category: undefined, location: undefined, testCode: undefined, includeWorkload: true, workloadError: null },
      { responseType: "blob", signal: expect.any(AbortSignal) }));
  });

  it("profile overview, coverage, history, and signing a draft with its version", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Workflow Profiles" }));
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith("/kpi/workflow-profiles/overview"));
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith("/kpi/workflow-profiles/coverage"));
    await user.click(await screen.findByRole("button", { name: "History" }));
    await got("/kpi/workflow-profiles", { params: { workflowType: "CountTest", defaultOnly: true } });
    await user.click(await screen.findByRole("button", { name: "Review and sign" }));
    await user.type(await screen.findByLabelText(/Reason for change/), "Reviewed");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    const sigDialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Review and sign$/ }));
    expect(sigDialog.getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningRecorded MasterDataChanged");
    expect(sigDialog.getByText("Scope").parentElement?.textContent).toBe("ScopeCount Test type default");
    expect(sigDialog.getByText("Reason for change").parentElement?.textContent).toBe("Reason for changeReviewed");
    await user.type(sigDialog.getByLabelText(/^Password/), "pw-1");
    await user.click(sigDialog.getByRole("button", { name: "Sign draft" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/kpi/workflow-profiles/7/sign",
      { workUnits: 1.5, targetAnalystDays: null, effectiveFrom: "2026-10-20", reasonForChange: "Reviewed", password: "pw-1" },
      { headers: { "If-Match": "\"4\"" } }));
  });

  it("creating a profile version", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Workflow Profiles" }));
    await user.click(await screen.findByRole("button", { name: "Add version" }));
    await user.type(await screen.findByLabelText(/Work units/), "2");
    await user.type(screen.getByLabelText(/Reason for change/), "Study");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    await user.type(await screen.findByLabelText(/^Password/), "pw-1");
    await screen.findByText("Recorded MasterDataChanged");
    await user.click(screen.getByRole("button", { name: "Sign and add version" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/kpi/workflow-profiles", {
      workflowType: "CountTest", testCode: null, workUnits: 2, targetAnalystDays: null,
      effectiveFrom: "2026-10-11", reasonForChange: "Study", password: "pw-1"
    }));
  });
});
