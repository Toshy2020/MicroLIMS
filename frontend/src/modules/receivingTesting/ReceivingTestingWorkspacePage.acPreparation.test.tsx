import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { apiClient } from "../../services/apiClient";
import type { SampleRecord } from "../receiving/types/receivingTypes";
import { ReceivingTestingWorkspacePage } from "./ReceivingTestingWorkspacePage";

// Only the network is mocked: the real page, dialog, form and hooks run (CLAUDE.md Rule 4.5).
vi.mock("../../services/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/apiClient")>();
  return { ...actual, apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } };
});

const sample = (cleaningTechniques: string[] | null): SampleRecord => ({
  id: 7, sampleId: 7, referenceNumber: "AC-2026-0007", category: "AfterCleaning", displayName: "Granulator",
  departmentId: null, machineId: 10, waterDepartmentId: null, labSectionId: 2, productionStage: null,
  causeOfTesting: "Routine", batchNumber: "B-1", controlNumber: "C-1", status: "Received",
  preparationStatus: "NeedsPreparation", receivedAt: "2026-12-30T08:00:00Z", sampledBy: "Analyst",
  cleaningTechniques, assignedTests: []
});

const fp = { id: 2, name: "Physicochemical", code: "FP" };
const definition = (id: number, code: string, cleaningTechnique: string) => ({
  id, code, displayName: code, isActive: true, workflowType: "Qualitative", sectionId: 2, section: fp,
  cleaningTechnique, inAfterCleaningArea: true
});

function answerWith(record: SampleRecord) {
  const answers: Record<string, unknown> = {
    "/testorders/page": { items: [record], totalCount: 1, page: 1, pageSize: 50, totalPages: 1 },
    "/testorders/7": record,
    "/testorders/counts": { needsPreparation: 1, readyToRead: 0, awaitingReview: 0, overdue: 0, mine: 0, unassigned: 0 },
    "/masterdata/test-definitions": [definition(1, "UV-SCAN", "UV"), definition(2, "PH", "Other"), definition(3, "CONDUCT", "Other")],
    "/masterdata/machines": [{ id: 10, name: "Granulator", parts: [{ id: 1, name: "Bowl", isActive: true }, { id: 2, name: "Chute", isActive: true }] }],
    "/masterdata/machine-part-configurations?machinePartId=1": [
      { id: 11, testType: "Rinse", testCode: "UV-SCAN", isActive: true },
      { id: 12, testType: "Rinse", testCode: "PH", isActive: true }
    ],
    "/masterdata/machine-part-configurations?machinePartId=2": [
      { id: 21, testType: "Rinse", testCode: "CONDUCT", isActive: true, needsLimitCheck: true }
    ]
  };
  vi.mocked(apiClient.get).mockImplementation((url: string) =>
    Promise.resolve({ data: { success: true, data: answers[url] ?? [] }, headers: {} }));
}

async function openPreparation() {
  const user = userEvent.setup();
  render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={["/physicochemical/fp/workspace?sampleId=7"]}>
          <ReceivingTestingWorkspacePage lab={{ sectionId: 2, code: "FP", name: "Physicochemical Laboratory", area: "fp" }} />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
  await user.click(await screen.findByRole("button", { name: "Start Preparation" }));
  await screen.findByText("Bowl");
  return user;
}

describe("Workspace: preparing an after-cleaning sample", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    const b64 = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, "");
    localStorage.setItem("microlims_token",
      `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: [PERMISSIONS.SAMPLES_PREPARE] })}.x`);
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("hands the receipt ticks to the window: pH is blocked with its reason", async () => {
    answerWith(sample(["UV"]));
    await openPreparation();

    expect(screen.getByText("Ticked at receipt:")).toBeTruthy();
    expect(screen.getAllByText('Cannot be chosen: "Other tests" was not ticked at receipt.')).toHaveLength(2);
  });

  it("makes a part with an old limit wait", async () => {
    answerWith(sample(["UV", "Other"]));
    await openPreparation();

    expect(screen.getByText(/This part must wait: correct the limit of CONDUCT/)).toBeTruthy();
    expect(screen.getByText("Chute").closest("button")?.disabled).toBe(true);
    expect(screen.getByText("Bowl").closest("button")?.disabled).toBe(false);
  });

  it("offers nothing when the ticks of the sample are not known", async () => {
    answerWith(sample(null));
    await openPreparation();

    expect(screen.getByText("The techniques of this sample are not known, so nothing can be chosen.")).toBeTruthy();
    expect(screen.getAllByText("Cannot be chosen: the techniques of this sample are not known.")).toHaveLength(3);
    expect(screen.getByText("Bowl").closest("button")?.disabled).toBe(true);
    expect(screen.getByText("Chute").closest("button")?.disabled).toBe(true);
    expect(vi.mocked(apiClient.post).mock.calls.filter(([url]) => url.includes("/prepare"))).toEqual([]);
  });
});
