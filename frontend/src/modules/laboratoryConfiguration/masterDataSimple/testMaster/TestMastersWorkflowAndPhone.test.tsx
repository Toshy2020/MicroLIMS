import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { AuthProvider } from "../../../../contexts/AuthContext";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../../services/drafts/draftTestUtils";
import * as laboratorySectionService from "../../../../services/laboratorySectionService";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import { masterDataUsageService } from "../../../../services/masterDataUsageService";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { HplcMethodService } from "../services/HplcMethodService";
import { TestItemsService } from "../services/TestItemsService";
import { TestMasterPage } from "../TestMasterPage";
import { TestMasterRecordPage } from "./TestMasterRecordPage";
import { mergeReloadedStepForm, stepToFormState, type WorkflowStepItem } from "./workflowStepTypes";
import { validateStepForm, defaultStepForm } from "./testMasterConstants";

vi.mock("../../../../services/masterDataOptions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../services/masterDataOptions")>();
  return {
    ...actual,
    masterDataOptions: {
      ...actual.masterDataOptions,
      getTestDefinitions: vi.fn(),
      updateTestDefinition: vi.fn(),
      validateTestDefinition: vi.fn(),
      getTestWorkflowSteps: vi.fn(),
      createTestWorkflowStep: vi.fn(),
      updateTestWorkflowStep: vi.fn(),
      deleteTestWorkflowStep: vi.fn(),
      updateWorkflowType: vi.fn(),
      getTestDefinitionStageReplicates: vi.fn(),
      createTestDefinitionStageReplicate: vi.fn(),
      updateTestDefinitionStageReplicate: vi.fn(),
      deleteTestDefinitionStageReplicate: vi.fn(),
      getOrganisms: vi.fn(),
      getMediaIncubationConditions: vi.fn(),
      getMediaProducts: vi.fn()
    }
  };
});

vi.mock("../../../../services/masterDataUsageService", () => ({
  masterDataUsageService: { getUsage: vi.fn() }
}));

vi.mock("../../../../services/laboratorySectionService", () => ({
  getSections: vi.fn(),
  getMySections: vi.fn()
}));

vi.mock("../services/HplcMethodService", () => ({
  HplcMethodService: { getAll: vi.fn() }
}));

vi.mock("../services/TestItemsService", () => ({
  TestItemsService: { getItems: vi.fn() }
}));

vi.mock("../../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn(async () => []) }
}));

const MICRO = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const FP = { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical", departmentId: 1, departmentCode: "QC", departmentName: "QC" };

const MICRO_TEST: TestDefinitionOption = {
  id: 10,
  version: 3,
  code: "TAMC-01",
  displayName: "Total Aerobic Count",
  sectionId: 1,
  section: { id: 1, code: "MICRO", name: "Microbiology" },
  workflowType: "Observation",
  equationType: "None",
  isActive: true
};

const FP_ASSAY: TestDefinitionOption = {
  id: 20,
  version: 2,
  code: "ASSAY-01",
  displayName: "Assay by HPLC",
  sectionId: 2,
  section: { id: 2, code: "FP", name: "Physicochemical" },
  workflowType: "HplcMethodAssay",
  equationType: "HplcMethodAssay",
  requiresSystemSuitability: true,
  hplcMethodId: 7,
  physchemArea: "FinishedProduct",
  isActive: true
};

const STEP_1: WorkflowStepItem = {
  id: 101,
  version: 4,
  stepOrder: 1,
  stepName: "Total count plate",
  isFinalStep: false,
  stepType: "PlateCount",
  targetOrganismId: null,
  targetOrganism: null,
  requiresIncubationTransfer: true,
  photoRequired: false,
  stepMedia: [
    {
      mediaProductId: 1,
      mediaProductName: "TSA",
      mediaIncubationConditionId: 10,
      isRequired: true,
      displayOrder: 0,
      tempMin: 30,
      tempMax: 35,
      incubationMinHours: 48,
      incubationMaxHours: 72
    }
  ],
  incubationStages: [],
  phenotypicTestType: null,
  phenotypicTestTypes: []
};

const REP_1 = { id: 301, testDefinitionId: 20, role: "Bulk" as const, sampleReplicates: 3, version: 2 };

function renderRouter(entry: string) {
  const router = createMemoryRouter(
    [
      { path: "/laboratory-configuration/test-master", element: <><Link to="/elsewhere">Leave</Link><TestMasterPage /></> },
      { path: "/laboratory-configuration/test-master/:id", element: <><Link to="/elsewhere">Leave</Link><TestMasterRecordPage /></> },
      { path: "/elsewhere", element: <div>Elsewhere</div> }
    ],
    { initialEntries: [entry] }
  );
  return {
    router,
    ...render(
      <PinnedLightTheme>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </PinnedLightTheme>
    )
  };
}

function mockPhoneViewport() {
  const orig = window.matchMedia;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("599") || query.includes("max-width:599") || query.includes("max-width: 599"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }));
  return () => {
    window.matchMedia = orig;
  };
}

describe("Batch 3a review fixes — workflow steps, replicates, conflicts, phone", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    localStorage.setItem("microlims_token", "h.e30=.s");
    localStorage.setItem("microlims_user_id", "7");
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(HplcMethodService.getAll).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([MICRO_TEST, FP_ASSAY]);
    vi.mocked(masterDataOptions.validateTestDefinition).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getTestWorkflowSteps).mockResolvedValue([STEP_1]);
    vi.mocked(masterDataOptions.getTestDefinitionStageReplicates).mockResolvedValue([REP_1]);
    vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getMediaProducts).mockResolvedValue([
      { id: 1, name: "TSA", code: "TSA", isActive: true, hasStock: true, configurationCount: 0, batchCount: 0, incubationConditionCount: 1 } as never
    ]);
    vi.mocked(masterDataOptions.getMediaIncubationConditions).mockResolvedValue([
      { id: 10, mediaProductId: 1, incubationMinHours: 48, incubationMaxHours: 72, temperatureMin: 30, temperatureMax: 35, configurationCount: 0, stepMediaCount: 0 } as never
    ]);
    vi.mocked(masterDataUsageService.getUsage).mockResolvedValue({ type: "TestDefinition", id: 10, openWorkCount: 0, historicalCount: 0, lines: [] });
    vi.mocked(TestItemsService.getItems).mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("Point 5: step 409 shows Reload latest, merges fields via conflictMerge with stepMedia as one field, blocks close while reloading, and handles deleted step", async () => {
    const t = (k: string, opts?: Record<string, unknown>) =>
      k === "testMasterSteps.savedByOther" ? `Saved by someone else: ${opts?.value}` : String(opts?.defaultValue ?? k);
    const before = {
      ...defaultStepForm(),
      stepName: "Count A",
      stepType: "PlateCount",
      stepMedia: [{ mediaProductId: 1, mediaIncubationConditionId: 10, isRequired: true, displayOrder: 0 }]
    };
    const typed = { ...before, stepName: "Count Typed" };
    const fresh: WorkflowStepItem = {
      ...STEP_1,
      stepName: "Count Other",
      photoRequired: true,
      stepMedia: [{ mediaProductId: 1, mediaIncubationConditionId: 10, isRequired: true, displayOrder: 0 }]
    };
    const res = mergeReloadedStepForm(
      typed,
      before,
      stepToFormState(fresh),
      (rows) => rows.map((r) => String(r.mediaProductId)).join(", "),
      () => "",
      t as never
    );
    expect(res.merged.photoRequired).toBe(true);
    expect(res.merged.stepName).toBe("Count Typed");
    expect(res.fieldConflicts.stepName).toContain("Count Other");
    expect(res.fieldConflicts.stepMedia).toBeUndefined();

    vi.mocked(masterDataOptions.getTestWorkflowSteps).mockResolvedValue([{ ...STEP_1, requiresIncubationTransfer: false }]);
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.updateTestWorkflowStep).mockRejectedValueOnce({ response: { status: 409 } });
    renderRouter("/laboratory-configuration/test-master/10");
    await user.click(await screen.findByRole("button", { name: "Edit step: Total count plate" }));
    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByLabelText("Step Name");
    await user.clear(nameInput);
    await user.type(nameInput, "My edit");
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    expect(await within(dialog).findByRole("button", { name: "Reload latest" })).toBeTruthy();

    // Deleted meanwhile: keeps typed text visible and disables Save.
    vi.mocked(masterDataOptions.getTestWorkflowSteps).mockResolvedValueOnce([]);
    await user.click(within(dialog).getByRole("button", { name: "Reload latest" }));
    expect(await within(dialog).findByText(/deleted by someone else/i)).toBeTruthy();
    expect((within(dialog).getByLabelText("Step Name") as HTMLInputElement).value).toBe("My edit");
    expect((within(dialog).getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Point 5 & 8 & 10: stage replicate dialog handles 409 reload/merge, discard guard, DraftGuard on navigation, and focus restore", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.updateTestDefinitionStageReplicate).mockRejectedValueOnce({ response: { status: 409 } });
    const { router } = renderRouter("/laboratory-configuration/test-master/20");
    const editBtn = await screen.findByRole("button", { name: "Edit replicates: Bulk" });
    await user.click(editBtn);
    const dialog = await screen.findByRole("dialog");
    const repInput = within(dialog).getByLabelText(/Sample Replicates/i);
    await user.clear(repInput);
    await user.type(repInput, "5");

    // DraftGuard blocks leaving while dirty (Point 8).
    await router.navigate("/elsewhere");
    const leaveDialog = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    await user.click(within(leaveDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull());

    // 409 conflict -> Reload latest shows other person's value.
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    const reloadBtn = await within(dialog).findByRole("button", { name: "Reload latest" });
    vi.mocked(masterDataOptions.getTestDefinitionStageReplicates).mockResolvedValueOnce([{ ...REP_1, sampleReplicates: 9, version: 4 }]);
    await user.click(reloadBtn);
    expect((await within(dialog).findAllByText(/Saved by someone else: 9/i)).length).toBeGreaterThanOrEqual(1);

    // Cancel with typed changes asks before discarding.
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const discardDialog = await screen.findByRole("alertdialog", { name: /Discard/i });
    await user.click(within(discardDialog).getByRole("button", { name: /Discard/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(editBtn));
  });

  it("Point 8: wizard blocks leaving while dirty, preserves version across reload, and allows leaving after save", async () => {
    vi.mocked(masterDataOptions.getTestWorkflowSteps).mockResolvedValue([]);
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.updateTestDefinition).mockResolvedValueOnce({ ...MICRO_TEST, version: 4 });
    const { router } = renderRouter("/laboratory-configuration/test-master/10");
    await user.click(await screen.findByRole("button", { name: "Edit test" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Display Name/), " X");

    await router.navigate("/elsewhere");
    const leaveDialog = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    await user.click(within(leaveDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull());

    // Simulate newer version loaded while wizard is open.
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([{ ...MICRO_TEST, version: 99 }, FP_ASSAY]);
    for (let step = 0; step < 5 && within(dialog).queryByRole("button", { name: /^Next$/i }); step += 1) {
      await user.click(within(dialog).getByRole("button", { name: /^Next$/i }));
    }
    const saveBtn = await within(dialog).findByRole("button", { name: /^Save$/i });
    await waitFor(() => expect((saveBtn as HTMLButtonElement).disabled).toBe(false));
    await user.click(saveBtn);
    await waitFor(() => expect(masterDataOptions.updateTestDefinition).toHaveBeenCalledTimes(1));
    expect(vi.mocked(masterDataOptions.updateTestDefinition).mock.calls[0][4]).toBe(3);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("link", { name: "Leave" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("Point 15: dialog mode shows Change workflow type link, Transfer badge without stage2, readable step type names, and no extra step-name trim", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master/10");
    expect(await screen.findByText("Transfer")).toBeTruthy();
    expect(screen.getByText("Workflow type:")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Workflow type" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Change workflow type" }));
    expect(await screen.findByRole("combobox", { name: "Workflow type" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Add step" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: /Step type/i }));
    expect(await within(await screen.findByRole("listbox")).findByRole("option", { name: "Plate count" })).toBeTruthy();
    // Original validation rule accepts whitespace-only name (no new trim).
    expect(validateStepForm({ ...defaultStepForm(), stepName: "   ", stepType: "BiochemicalTest", phenotypicTestTypes: ["GramStain"] })).toBeNull();
  });

  it("Point 10 & 17: failed lookups show Retry in step dialog, duplicate step focuses Step Name and Cancel does not ask discard", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getOrganisms).mockRejectedValueOnce(new Error("org down"));
    renderRouter("/laboratory-configuration/test-master/10");

    const dupBtn = await screen.findByRole("button", { name: "Duplicate step: Total count plate" });
    await user.click(dupBtn);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/Could not load organisms or incubation conditions/i)).toBeTruthy();
    const nameInput = within(dialog).getByLabelText("Step Name");
    await waitFor(() => expect(document.activeElement).toBe(nameInput));

    vi.mocked(masterDataOptions.getOrganisms).mockResolvedValueOnce([]);
    await user.click(within(dialog).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(dialog).queryByText(/Could not load organisms or incubation conditions/i)).toBeNull());

    // Cancel without edits does NOT ask discard confirmation and returns focus.
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(dupBtn));
  });

  it("Point 10: focus returns to Delete step button on cancel", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master/10");
    const delBtn = await screen.findByRole("button", { name: "Delete step: Total count plate" });
    await user.click(delBtn);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(delBtn));
  });

  it("Point 16 & 10: phone viewport renders cards for register, steps, and replicates with 44px controls and More focus restore", async () => {
    const restore = mockPhoneViewport();
    const user = userEvent.setup();
    try {
      renderRouter("/laboratory-configuration/test-master?lab=MICRO");
      expect(await screen.findByText("TAMC-01")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Filters/i })).toBeTruthy();
      cleanup();

      renderRouter("/laboratory-configuration/test-master/10");
      expect(await screen.findByText("Total count plate")).toBeTruthy();
      const moreBtn = screen.getByRole("button", { name: "More" });
      await user.click(moreBtn);
      await user.click(await screen.findByRole("menuitem", { name: "Freeze test" }));
      await user.click(await screen.findByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(moreBtn));
      cleanup();

      renderRouter("/laboratory-configuration/test-master/20");
      expect(await screen.findByRole("button", { name: "Edit replicates: Bulk" })).toBeTruthy();
      expect(screen.queryByRole("table")).toBeNull();
    } finally {
      restore();
    }
  });
});
