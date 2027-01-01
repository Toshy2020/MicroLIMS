import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider, useLocation } from "react-router-dom";
import { AuthProvider } from "../../../../contexts/AuthContext";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../../services/drafts/draftTestUtils";
import * as laboratorySectionService from "../../../../services/laboratorySectionService";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import { masterDataUsageService } from "../../../../services/masterDataUsageService";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { HplcMethodService } from "../services/HplcMethodService";
import { MaterialMasterService } from "../services/MaterialMasterService";
import { SolutionMasterService } from "../services/SolutionMasterService";
import { TestItemsService } from "../services/TestItemsService";
import { TestMasterPage } from "../TestMasterPage";
import { TestMasterRecordPage } from "./TestMasterRecordPage";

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

vi.mock("../services/SolutionMasterService", () => ({
  SolutionMasterService: { getAll: vi.fn() }
}));

vi.mock("../services/MaterialMasterService", () => ({
  MaterialMasterService: { getAll: vi.fn() }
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
  methodAbbreviation: "IBU-A",
  hplcMethodId: 7,
  physchemArea: "FinishedProduct",
  isActive: true
};

const FP_TITRATION_BOTH: TestDefinitionOption = {
  id: 21,
  version: 5,
  code: "TITR-01",
  displayName: "Acid Base Titration",
  sectionId: 2,
  section: { id: 2, code: "FP", name: "Physicochemical" },
  workflowType: "Titration",
  cleaningGroup: "UvScan",
  equationType: "Titration",
  titrationType: "AcidBase",
  titrationMode: "Residual",
  titrationCalculation: "UspFactor",
  titrationEndpoint: "Visual",
  titrantSolutionMasterId: 14,
  titrationExcessSolutionMasterId: 15,
  titrationStandardEntryId: 22,
  replicateCount: 2,
  physchemArea: null,
  isActive: true
};

const FP_ICP: TestDefinitionOption = {
  id: 22,
  version: 1,
  code: "ICP-01",
  displayName: "Elemental Impurities",
  sectionId: 2,
  section: { id: 2, code: "FP", name: "Physicochemical" },
  workflowType: "IcpMethodAssay",
  equationType: "IcpMethodAssay",
  methodAbbreviation: "ICP-EL",
  icpMode: "Impurity",
  icpSampleForm: "Liquid",
  icpTheoreticalAmount: 10,
  icpSpecificGravity: 1.02,
  icpElements: [{ id: 1, displayOrder: 0, symbol: "Pb", targetPpm: null, cleaningLimitPpm: 0.5 }],
  physchemArea: "FinishedProduct",
  isActive: true
};

function LocProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

function renderRouter(entry: string | { pathname: string; search?: string; state?: unknown }) {
  const router = createMemoryRouter(
    [
      { path: "/laboratory-configuration/test-master", element: <><Link to="/elsewhere">Leave</Link><TestMasterPage /><LocProbe /></> },
      { path: "/laboratory-configuration/test-master/:id", element: <><Link to="/elsewhere">Leave</Link><TestMasterRecordPage /><LocProbe /></> },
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

function assertNoDoubleAsterisks(container: HTMLElement) {
  const labels = Array.from(container.querySelectorAll("label"));
  for (const label of labels) {
    const text = label.textContent ?? "";
    expect(text, `Label "${text}" has double asterisk`).not.toMatch(/\*\s*\*/);
  }
}

describe("Batch 3a review fixes — register, record, permissions, overview, focus", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    localStorage.setItem("microlims_token", "h.e30=.s");
    localStorage.setItem("microlims_user_id", "7");
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(HplcMethodService.getAll).mockResolvedValue([
      { id: 7, name: "Ibuprofen Assay", abbreviation: "IBU-A", isActive: true, analyteCount: 1, sectionName: "Physicochemical", lastModifiedAt: "2026-10-01T00:00:00Z" }
    ]);
    vi.mocked(SolutionMasterService.getAll).mockResolvedValue([
      { id: 14, name: "NaOH 0.1M" } as never,
      { id: 15, name: "HCl 0.1M" } as never
    ]);
    vi.mocked(MaterialMasterService.getAll).mockImplementation(async (type?: string) =>
      type === "ReferenceStandard"
        ? [{ id: 22, name: "KHP Standard", code: "RS-22" } as never]
        : []
    );
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([MICRO_TEST, FP_ASSAY, FP_TITRATION_BOTH, FP_ICP]);
    vi.mocked(masterDataOptions.validateTestDefinition).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getTestWorkflowSteps).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getTestDefinitionStageReplicates).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getMediaProducts).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getMediaIncubationConditions).mockResolvedValue([]);
    vi.mocked(masterDataUsageService.getUsage).mockResolvedValue({ type: "TestDefinition", id: 10, openWorkCount: 0, historicalCount: 0, lines: [] });
    vi.mocked(TestItemsService.getItems).mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("Point 1: record page passes area to wizard for Edit and New from existing, using state.from for Both tests", async () => {
    const user = userEvent.setup();
    renderRouter({
      pathname: "/laboratory-configuration/test-master/21",
      state: { from: "/laboratory-configuration/test-master?lab=FP&area=rmpm" }
    });

    await user.click(await screen.findByRole("button", { name: "Edit test" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(await within(dialog).findByText(/Also used for FP/i)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Close dialog" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "New from existing" }));
    dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Code/), "TITR-COPY");
    await user.type(within(dialog).getByLabelText(/^Display Name/), "Titration Copy");
    // A copy made on the RM & PM page is RM & PM only: no group in after cleaning is asked.
    expect(within(dialog).queryByRole("radio", { name: /^UV scan/ })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(await within(dialog).findByText(/Also used for FP/i)).toBeTruthy();
  });

  it("Point 3: record page waits for labs, shows LoadErrorAlert with Retry on labs failure, and AccessNotAvailable for inaccessible lab", async () => {
    let resolveMine: ((v: typeof MICRO[]) => void) | undefined;
    vi.mocked(laboratorySectionService.getMySections).mockReturnValueOnce(new Promise((r) => { resolveMine = r; }));
    renderRouter("/laboratory-configuration/test-master/10");
    await waitFor(() => expect(screen.queryByRole("heading", { name: /TAMC-01/ })).toBeNull());
    resolveMine?.([FP]);
    expect(await screen.findByRole("heading", { name: /Access not available/i })).toBeTruthy();
    cleanup();

    vi.mocked(laboratorySectionService.getMySections).mockRejectedValueOnce(new Error("labs down"));
    renderRouter("/laboratory-configuration/test-master/10");
    expect(await screen.findByText("Could not load your laboratories.")).toBeTruthy();
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    await user.click(screen.getByRole("button", { name: /Retry/i }));
    expect(await screen.findByRole("heading", { name: "TAMC-01 · Total Aerobic Count", level: 1 })).toBeTruthy();
  });

  it("Point 4: Freeze sends the version captured when dialog opened even if an in-flight refresh bumps version", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.freezeTestDefinition).mockResolvedValueOnce({ ...MICRO_TEST, isActive: false, version: 4 });
    renderRouter("/laboratory-configuration/test-master?lab=MICRO");
    await screen.findByText("TAMC-01");

    // Start a refresh that finishes AFTER the Freeze dialog has already opened.
    let resolveRefresh: ((rows: TestDefinitionOption[]) => void) | undefined;
    vi.mocked(masterDataOptions.getTestDefinitions).mockReturnValueOnce(
      new Promise((resolve) => { resolveRefresh = resolve; })
    );
    await user.click(screen.getByRole("button", { name: /Refresh/i }));

    await user.click(await screen.findByRole("button", { name: /Row actions for TAMC-01/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Freeze" }));
    const reasonBox = await screen.findByLabelText(/Reason for change/i);
    await user.type(reasonBox, "Method retired by QA");

    // Now the in-flight refresh resolves with a newer version (99).
    resolveRefresh?.([{ ...MICRO_TEST, version: 99 }, FP_ASSAY, FP_TITRATION_BOTH, FP_ICP]);
    await waitFor(() => expect(masterDataOptions.getTestDefinitions).toHaveBeenCalledTimes(2));

    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Freeze" }));
    await waitFor(() => expect(masterDataOptions.freezeTestDefinition).toHaveBeenCalledTimes(1));
    expect(vi.mocked(masterDataOptions.freezeTestDefinition).mock.calls[0][1]).toBe(3);
  });

  it("Point 6: without MASTER_DATA_MANAGE, write controls are hidden on both register and record page", async () => {
    localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.AUDIT_VIEW]));
    renderRouter("/laboratory-configuration/test-master?lab=MICRO");
    expect(await screen.findByText("TAMC-01")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add test/i })).toBeNull();
    cleanup();

    renderRouter("/laboratory-configuration/test-master/10");
    expect(await screen.findByRole("heading", { name: "TAMC-01 · Total Aerobic Count", level: 1 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit test" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New from existing" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Freeze test" })).toBeNull();
  });

  it("Point 7 & 15: Type column always shows workflow type first, and changing lab clears invalid type filter", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master?lab=FP&area=fp");
    expect(await screen.findByText("ASSAY-01")).toBeTruthy();
    // Titration row shows readable workflow type.
    const titrRow = screen.getByText("TITR-01").closest("tr")!;
    expect(within(titrRow).getByText("Titration (assay)")).toBeTruthy();

    // Type filter select is visible in the desktop toolbar.
    await user.click(await screen.findByRole("combobox", { name: /Type/i }));
    await user.click(within(await screen.findByRole("listbox")).getByRole("option", { name: "Titration (assay)" }));
    await waitFor(() => expect(screen.queryByText("ASSAY-01")).toBeNull());
    expect(screen.getByText("TITR-01")).toBeTruthy();

    // Switch to Microbiology: Titration is not valid there, so filter clears and TAMC-01 appears.
    await user.click(screen.getByRole("combobox", { name: /laboratory/i }));
    await user.click(within(await screen.findByRole("listbox")).getByText("Microbiology"));
    expect(await screen.findByText("TAMC-01")).toBeTruthy();
  });

  it("Point 9: required fields in the wizard do not render double asterisks", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master?lab=FP&area=fp");
    await user.click(await screen.findByRole("button", { name: /Add test/i }));
    const dialog = await screen.findByRole("dialog");
    assertNoDoubleAsterisks(dialog);
    await user.type(within(dialog).getByLabelText(/^Code/), "NEW-01");
    await user.type(within(dialog).getByLabelText(/^Display Name/), "New Assay");
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    await within(dialog).findByLabelText(/HPLC Method/i);
    assertNoDoubleAsterisks(dialog);
  });

  it("Point 10: focus returns to row menu button on cancel and to status tab when frozen row leaves Active list", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.freezeTestDefinition).mockResolvedValueOnce({ ...MICRO_TEST, isActive: false, version: 4 });
    renderRouter("/laboratory-configuration/test-master?lab=MICRO&status=active");
    const rowMenuBtn = await screen.findByRole("button", { name: /Row actions for TAMC-01/i });
    await user.click(rowMenuBtn);
    await user.click(await screen.findByRole("menuitem", { name: "Freeze" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(rowMenuBtn));

    await user.click(rowMenuBtn);
    await user.click(await screen.findByRole("menuitem", { name: "Freeze" }));
    await user.type(await screen.findByLabelText(/Reason for change/i), "Method retired by QA");
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Freeze" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-pressed")).toBe("true"));
  });

  it("Point 11: overview shows ICP method abbreviation, Both areas for null area, translated codes, lookup names, and outage fallback", async () => {
    renderRouter("/laboratory-configuration/test-master/22");
    expect(await screen.findByText("ICP-EL")).toBeTruthy();
    expect(screen.getByText("Elemental impurity (ppm)")).toBeTruthy();
    expect(screen.getByText("Liquid")).toBeTruthy();
    cleanup();

    renderRouter("/laboratory-configuration/test-master/21");
    expect(await screen.findByText("Both areas")).toBeTruthy();
    expect(screen.getByText("NaOH 0.1M")).toBeTruthy();
    expect(screen.getByText("HCl 0.1M")).toBeTruthy();
    expect(screen.getByText("KHP Standard (RS-22)")).toBeTruthy();
    cleanup();

    vi.mocked(SolutionMasterService.getAll).mockRejectedValueOnce(new Error("sol down"));
    renderRouter("/laboratory-configuration/test-master/21");
    expect(await screen.findByText("Name not available (ID 14)")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Solutions");
  });

  it("Point 13: failed refresh of laboratories keeps already-shown rows and shows PartialOutageBanner", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/test-master?lab=MICRO");
    expect(await screen.findByText("TAMC-01")).toBeTruthy();

    vi.mocked(laboratorySectionService.getSections).mockRejectedValueOnce(new Error("labs refresh down"));
    await user.click(screen.getByRole("button", { name: /Refresh/i }));
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Laboratories");
    expect(screen.getByText("TAMC-01")).toBeTruthy();
  });
});
