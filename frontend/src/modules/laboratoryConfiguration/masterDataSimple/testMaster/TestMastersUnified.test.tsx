import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider, useLocation } from "react-router-dom";
import { AuthProvider } from "../../../../contexts/AuthContext";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { getGroupedMenu } from "../../../../routes/menuConfig";
import { LegacyTestMasterRedirect } from "../../../../routes/AppRoutes";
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
import { validateStepForm, defaultStepForm } from "./testMasterConstants";

vi.mock("../../../../services/masterDataOptions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../services/masterDataOptions")>();
  return {
    ...actual,
    masterDataOptions: {
      ...actual.masterDataOptions,
      getTestDefinitions: vi.fn(),
      createTestWithSteps: vi.fn(),
      updateTestDefinition: vi.fn(),
      validateTestDefinition: vi.fn(),
      freezeTestDefinition: vi.fn(),
      unfreezeTestDefinition: vi.fn(),
      getTestWorkflowSteps: vi.fn(),
      createTestWorkflowStep: vi.fn(),
      updateTestWorkflowStep: vi.fn(),
      moveTestWorkflowStep: vi.fn(),
      deleteTestWorkflowStep: vi.fn(),
      updateWorkflowType: vi.fn(),
      getTestDefinitionStageReplicates: vi.fn(),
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
  isActive: true,
  coaDisplayOrder: 2,
  requalificationMonths: 12
};

const FP_ONLY_TEST: TestDefinitionOption = {
  id: 20,
  version: 2,
  code: "ASSAY-01",
  displayName: "Assay by HPLC",
  sectionId: 2,
  section: { id: 2, code: "FP", name: "Physicochemical" },
  workflowType: "HplcMethodAssay",
  equationType: "HplcMethodAssay",
  requiresSystemSuitability: true,
  methodAbbreviation: "IBU-A",
  hplcMethodId: 7,
  physchemArea: "FinishedProduct",
  isActive: true
};

const BOTH_AREA_TEST: TestDefinitionOption = {
  id: 21,
  version: 5,
  code: "KF-01",
  displayName: "Water content (KF)",
  sectionId: 2,
  section: { id: 2, code: "FP", name: "Physicochemical" },
  workflowType: "Titration",
  equationType: "Titration",
  titrationType: "KarlFischer",
  titrationMode: "Direct",
  titrationCalculation: "UspFactor",
  titrationEndpoint: "Potentiometric",
  replicateCount: 2,
  physchemArea: "Both",
  isActive: false
};

const STEP_1 = {
  id: 101,
  version: 4,
  stepOrder: 1,
  stepName: "Total count plate",
  isFinalStep: false,
  stepType: "PlateCount",
  targetOrganismId: null,
  targetOrganism: null,
  requiresIncubationTransfer: true,
  photoRequired: true,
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
  incubationStages: [{ stageNumber: 2, tempMin: 20, tempMax: 25, incubationMinHours: 48, incubationMaxHours: 72 }],
  phenotypicTestType: null,
  phenotypicTestTypes: []
};

const STEP_2 = {
  id: 102,
  version: 2,
  stepOrder: 2,
  stepName: "Selective plating",
  isFinalStep: true,
  stepType: "SelectivePlating",
  targetOrganismId: null,
  targetOrganism: null,
  requiresIncubationTransfer: false,
  photoRequired: false,
  stepMedia: [],
  incubationStages: [],
  phenotypicTestType: null,
  phenotypicTestTypes: []
};

function LocProbe() {
  const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from ?? "";
  return (
    <>
      <div data-testid="loc">{loc.pathname + loc.search}</div>
      <div data-testid="loc-from">{from}</div>
    </>
  );
}

function renderRouter(initialEntry: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/laboratory-configuration/test-master",
        element: <><Link to="/elsewhere">Leave</Link><TestMasterPage /><LocProbe /></>
      },
      {
        path: "/laboratory-configuration/test-master/:id",
        element: <><Link to="/elsewhere">Leave</Link><TestMasterRecordPage /><LocProbe /></>
      },
      {
        path: "/laboratory-configuration/fp-test-master",
        element: <LegacyTestMasterRedirect area="fp" />
      },
      {
        path: "/laboratory-configuration/rm-pm-test-master",
        element: <LegacyTestMasterRedirect area="rmpm" />
      },
      { path: "/elsewhere", element: <div>Elsewhere</div> }
    ],
    { initialEntries: [initialEntry] }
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

describe("Test masters unified register and record page (batch 3a)", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    localStorage.setItem("microlims_token", "h.e30=.s");
    localStorage.setItem("microlims_user_id", "7");
    localStorage.setItem(
      "microlims_permissions",
      JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW])
    );
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(HplcMethodService.getAll).mockResolvedValue([
      {
        id: 7,
        name: "Ibuprofen Assay",
        abbreviation: "IBU-A",
        isActive: true,
        analyteCount: 1,
        sectionName: "Physicochemical",
        lastModifiedAt: "2026-10-01T00:00:00Z"
      }
    ]);
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([MICRO_TEST, FP_ONLY_TEST, BOTH_AREA_TEST]);
    vi.mocked(masterDataOptions.validateTestDefinition).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getTestWorkflowSteps).mockResolvedValue([STEP_1, STEP_2]);
    vi.mocked(masterDataOptions.getTestDefinitionStageReplicates).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getMediaProducts).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getMediaIncubationConditions).mockResolvedValue([]);
    vi.mocked(masterDataUsageService.getUsage).mockResolvedValue({
      type: "TestDefinition",
      id: 10,
      openWorkCount: 0,
      historicalCount: 0,
      lines: []
    });
    vi.mocked(TestItemsService.getItems).mockResolvedValue({
      items: [
        {
          itemId: 91,
          itemCode: "ITM-091",
          itemName: "Ibuprofen Tablets",
          sopNumber: "SOP-12",
          sopStatus: "Linked",
          documentMasterId: 500,
          effectiveRevisionNumber: "03",
          uploadedDocumentCount: 1,
          autoAssignedOnReceipt: true,
          hasSpecification: true
        }
      ],
      page: 1,
      pageSize: 10,
      totalCount: 1
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("menu: shows one Test masters entry for MICRO, FP, and dual-lab users", () => {
    for (const labCodes of [["MICRO"], ["FP"], ["MICRO", "FP"]]) {
      const groups = getGroupedMenu({
        role: "SectionHead",
        permissions: [PERMISSIONS.MASTER_DATA_MANAGE],
        labCodes
      });
      const labConfig = groups.find((g) => g.groupName === "LABORATORY CONFIGURATION");
      const matches = (labConfig?.items ?? []).flatMap((item) =>
        item.path === "/laboratory-configuration/test-master"
          ? [item]
          : (item.children ?? []).filter((c) => c.path === "/laboratory-configuration/test-master")
      );
      expect(matches).toHaveLength(1);
      expect(matches[0].label).toBe("Test masters");
    }
  });

  it("redirects legacy fp-test-master, rm-pm-test-master, and ?test=<id> links", async () => {
    renderRouter("/laboratory-configuration/fp-test-master?status=frozen");
    await waitFor(() =>
      expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/test-master?status=frozen&lab=FP&area=fp")
    );
    cleanup();

    renderRouter("/laboratory-configuration/rm-pm-test-master?test=10&status=frozen");
    await waitFor(() =>
      expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/test-master/10")
    );
    expect(screen.getByTestId("loc-from").textContent).toBe(
      "/laboratory-configuration/test-master?status=frozen&lab=FP&area=rmpm"
    );
  });

  it("register: shows area tabs for chemistry only, Both areas in both tabs, and neutral MetaBadge tags", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master?lab=FP&area=fp");

    expect(await screen.findByText("ASSAY-01")).toBeTruthy();
    expect(screen.getByText("KF-01")).toBeTruthy();
    expect(screen.getByText("Both areas")).toBeTruthy();
    expect(screen.getByText("HPLC Assay")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Finished product" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Raw and packaging" })).toBeTruthy();

    await user.click(screen.getByRole("tab", { name: "Raw and packaging" }));
    await waitFor(() => expect(screen.queryByText("ASSAY-01")).toBeNull());
    expect(screen.getByText("KF-01")).toBeTruthy();

    // Switch to microbiology: no area tabs.
    await user.click(screen.getByRole("combobox", { name: /laboratory/i }));
    await user.click(within(await screen.findByRole("listbox")).getByText("Microbiology"));
    await waitFor(() => expect(screen.getByText("TAMC-01")).toBeTruthy());
    expect(screen.queryByRole("tab", { name: "Finished product" })).toBeNull();
  });

  it("Lesson 1: DraftGuard blocks leaving WHILE freeze reason dialog holds typed text, and allows leaving after save", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.freezeTestDefinition).mockResolvedValueOnce({ ...MICRO_TEST, isActive: false, version: 4 });
    const { router } = renderRouter("/laboratory-configuration/test-master?lab=MICRO");
    await user.click(await screen.findByRole("button", { name: /Row actions for TAMC-01/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Freeze" }));
    const reasonBox = await screen.findByLabelText(/Reason for change/i);
    await user.type(reasonBox, "Typing a reason");

    // Attempt navigation WHILE the dirty freeze reason dialog is open.
    await router.navigate("/elsewhere");
    const leaveDialog = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/test-master?lab=MICRO");
    await user.click(within(leaveDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull());

    // Save/confirm freeze: leaving afterward must NOT prompt.
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Freeze" }));
    await waitFor(() => expect(masterDataOptions.freezeTestDefinition).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("link", { name: "Leave" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("Lesson 2: New from existing on record page navigates to new record only after wizard closes", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getTestWorkflowSteps).mockResolvedValue([]);
    vi.mocked(masterDataOptions.createTestWithSteps).mockResolvedValueOnce({
      ...MICRO_TEST,
      id: 99,
      code: "TAMC-COPY",
      displayName: "Total Aerobic Copy"
    });
    renderRouter("/laboratory-configuration/test-master/10");
    await user.click(await screen.findByRole("button", { name: "New from existing" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Code/), "TAMC-COPY");
    await user.type(within(dialog).getByLabelText(/^Display Name/), "Total Aerobic Copy");
    for (let step = 0; step < 5 && within(dialog).queryByRole("button", { name: /^Next$/i }); step += 1) {
      await user.click(within(dialog).getByRole("button", { name: /^Next$/i }));
    }
    const saveBtn = await within(dialog).findByRole("button", { name: /^Save$/i });
    await waitFor(() => expect((saveBtn as HTMLButtonElement).disabled).toBe(false));
    await user.click(saveBtn);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/test-master/99"));
  });

  it("Lesson 3: step dialog preserves the version captured when opened across reload and blocks leaving while dirty", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.updateTestWorkflowStep).mockResolvedValueOnce({});
    const { router } = renderRouter("/laboratory-configuration/test-master/10");

    await user.click(await screen.findByRole("button", { name: "Edit step: Total count plate" }));
    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByLabelText("Step Name");
    await user.clear(nameInput);
    await user.type(nameInput, "Total count updated");

    // Attempt navigation WHILE the dirty step dialog is open.
    await router.navigate("/elsewhere");
    const leaveDialog = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/test-master/10");
    await user.click(within(leaveDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull());

    // Simulate a background reload returning a newer step version while the dialog stays open.
    vi.mocked(masterDataOptions.getTestWorkflowSteps).mockResolvedValue([{ ...STEP_1, version: 99 }, STEP_2]);
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(masterDataOptions.updateTestWorkflowStep).toHaveBeenCalledTimes(1));
    expect(vi.mocked(masterDataOptions.updateTestWorkflowStep).mock.calls[0][2]).toBe(4);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("link", { name: "Leave" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("Lesson 4: breadcrumb back preserves register filters via state.from", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master?lab=FP&area=rmpm&status=frozen");
    await user.click(await screen.findByRole("link", { name: "KF-01" }));
    expect(await screen.findByRole("heading", { name: "KF-01 · Water content (KF)", level: 1 })).toBeTruthy();

    await user.click(screen.getByRole("link", { name: "Test masters" }));
    await waitFor(() =>
      expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/test-master?lab=FP&area=rmpm&status=frozen")
    );
  });

  it("Lesson 5: AccessNotAvailable for invalid or unknown id, LoadErrorAlert on failure, PartialOutageBanner on secondary failure", async () => {
    renderRouter("/laboratory-configuration/test-master/not-a-number");
    expect(await screen.findByRole("heading", { name: /Access not available/i })).toBeTruthy();
    cleanup();

    vi.mocked(masterDataOptions.getTestDefinitions).mockRejectedValueOnce(new Error("down"));
    renderRouter("/laboratory-configuration/test-master?lab=MICRO");
    expect(await screen.findByText("Could not load test definitions.")).toBeTruthy();
    cleanup();

    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([MICRO_TEST]);
    vi.mocked(HplcMethodService.getAll).mockRejectedValueOnce(new Error("hplc down"));
    renderRouter("/laboratory-configuration/test-master?lab=MICRO");
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("HPLC methods");
    expect(screen.getByText("TAMC-01")).toBeTruthy();
  });

  it("Lesson 6: validateStepForm refuses non-numeric or blank Stage 2 fields instead of treating them as 0", () => {
    const form = {
      ...defaultStepForm(),
      stepName: "Count",
      stepType: "PlateCount",
      requiresIncubationTransfer: true,
      stepMedia: [{ mediaProductId: 1, mediaIncubationConditionId: 10, isRequired: true, displayOrder: 0 }],
      stage2TempMin: "abc",
      stage2TempMax: "25",
      stage2IncubationMinHours: "48",
      stage2IncubationMaxHours: "72"
    };
    expect(validateStepForm(form)).toBeTruthy();
  });

  it("Lesson 7 & workflow steps: first up and last down are disabled, Medium not assigned and Needs configuration render, and Focus returns on close", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master/10");

    const upFirst = await screen.findByRole("button", { name: "Move up: Total count plate" });
    const downLast = screen.getByRole("button", { name: "Move down: Selective plating" });
    expect((upFirst as HTMLButtonElement).disabled).toBe(true);
    expect((downLast as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Medium not assigned")).toBeTruthy();
    expect(screen.getByText("Needs configuration")).toBeTruthy();

    // Focus returns to Add step button after closing modal.
    const addStepBtn = screen.getByRole("button", { name: "Add step" });
    await user.click(addStepBtn);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(addStepBtn));
  });

  it("record page tabs: shows Overview read-only, Linked items as table, History with steps note, and hides Stage replicates on micro tests", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master/10");

    await user.click(await screen.findByRole("tab", { name: "Overview" }));
    expect(screen.getByText("Total Aerobic Count")).toBeTruthy();
    expect(screen.queryByText(/Stage Replicates/i)).toBeNull();

    await user.click(screen.getByRole("tab", { name: /Linked items/i }));
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(screen.getByRole("link", { name: "ITM-091" }).getAttribute("href")).toBe(
      "/laboratory-configuration/items?item=91"
    );

    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(await screen.findByText(/Changes to workflow steps have their own entries/i)).toBeTruthy();
  });

  it("shows TestStageReplicatesSection on staged chemistry tests", async () => {
    renderRouter("/laboratory-configuration/test-master/20");
    expect(await screen.findByRole("heading", { name: "ASSAY-01 · Assay by HPLC", level: 1 })).toBeTruthy();
    expect(await screen.findByText(/Stage.*Replicates/i)).toBeTruthy();
  });
});
