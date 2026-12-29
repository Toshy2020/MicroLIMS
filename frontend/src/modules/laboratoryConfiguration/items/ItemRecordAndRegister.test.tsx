import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider, useLocation } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../services/drafts/draftTestUtils";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ItemPreparationConfigurationService } from "../../testPreparation/services/ItemPreparationConfigurationService";
import { SpecificationsPage } from "../specifications/SpecificationsPage";
import { SpecificationService, type SpecificationDto } from "../specifications/services/SpecificationService";
import { ItemsPage } from "./ItemsPage";
import { ItemRecordPage } from "./record/ItemRecordPage";
import { ItemDocumentService } from "./services/ItemDocumentService";
import { ItemService, type Item } from "./services/ItemService";
import { NotApplicableTestService } from "./services/NotApplicableTestService";
import { SupplierAttributeService } from "./services/SupplierAttributeService";

vi.mock("./services/ItemService", () => ({
  ItemService: { getAll: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), freeze: vi.fn(), unfreeze: vi.fn() }
}));
vi.mock("./services/ItemDocumentService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./services/ItemDocumentService")>();
  return { ...actual, ItemDocumentService: { getDocumentsForItem: vi.fn(), uploadDocument: vi.fn() } };
});
vi.mock("../../testPreparation/services/ItemPreparationConfigurationService", () => ({
  ItemPreparationConfigurationService: { get: vi.fn(), save: vi.fn(), approve: vi.fn(), getUnmapped: vi.fn() }
}));
vi.mock("./services/NotApplicableTestService", () => ({
  NotApplicableTestService: { listForItem: vi.fn(), create: vi.fn(), headApprove: vi.fn(), finalApprove: vi.fn(), withdraw: vi.fn() }
}));
vi.mock("./services/SupplierAttributeService", () => ({
  SupplierAttributeService: { listForItem: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() }
}));
vi.mock("../specifications/services/SpecificationService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../specifications/services/SpecificationService")>();
  return {
    ...actual,
    SpecificationService: {
      ...actual.SpecificationService,
      getForItem: vi.fn(),
      remove: vi.fn(),
      reinstate: vi.fn(),
      createSpecificationsBatch: vi.fn()
    }
  };
});
vi.mock("../../../services/masterDataOptions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/masterDataOptions")>();
  return {
    ...actual,
    masterDataOptions: {
      ...actual.masterDataOptions,
      getTestDefinitions: vi.fn()
    }
  };
});
vi.mock("../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn(async () => []) }
}));
vi.mock("../../../services/laboratorySectionService", () => {
  const sections = [{ sectionId: 1, sectionCode: "FP", sectionName: "Physicochemical" }];
  const svc = {
    getSections: vi.fn(async () => sections),
    getMySections: vi.fn(async () => sections)
  };
  return { ...svc, laboratorySectionService: svc };
});
vi.mock("./services/ItemStmService", () => ({
  ItemStmService: { getForItem: vi.fn(async () => ({ status: "None" })) }
}));
vi.mock("../../../services/signatureMeaningService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/signatureMeaningService")>();
  return {
    ...actual,
    getSignatureMeanings: vi.fn(async () => ({
      NotApplicableHeadApproved: "I approve this not-applicable declaration as section head.",
      NotApplicableFinalApproved: "I give final QC Manager approval for this not-applicable declaration.",
      NotApplicableWithdrawn: "I withdraw this not-applicable declaration."
    }))
  };
});

const SPEC_ACTIVE: SpecificationDto = {
  id: 101,
  version: 2,
  itemId: 1,
  testCode: "ASSAY-01",
  parameterName: "Assay (HPLC)",
  limitType: "Range",
  lowerLimit: 95,
  upperLimit: 105,
  alertLimit: "",
  actionLimit: "",
  specLimit: "95 to 105",
  unit: "%",
  referenceStandard: "USP <621>",
  isRetired: false,
  canEdit: true
};

const SPEC_OTHER_LAB: SpecificationDto = {
  id: 102,
  version: 1,
  itemId: 1,
  testCode: "TAMC-01",
  parameterName: "Total aerobic count",
  limitType: "CountTiered",
  alertLimit: "50",
  actionLimit: "80",
  specLimit: "100",
  unit: "CFU/g",
  isRetired: false,
  canEdit: false,
  sectionName: "Microbiology"
};

const SPEC_RETIRED: SpecificationDto = {
  id: 103,
  version: 4,
  itemId: 1,
  testCode: "LOD-01",
  parameterName: "Loss on drying",
  limitType: "NotMoreThan",
  upperLimit: 2,
  alertLimit: "",
  actionLimit: "",
  specLimit: "NMT 2",
  unit: "%",
  isRetired: true,
  canEdit: true
};

const ITEM_1: Item = {
  id: 1,
  version: 5,
  name: "Paracetamol 500 mg",
  code: "ITM-001",
  category: "FinishedProduct",
  sopNumber: "SOP-014",
  isActive: true,
  assignedTests: [
    { testCode: "ASSAY-01", displayName: "Assay" },
    { testCode: "TAMC-01", displayName: "TAMC" },
    { testCode: "NA-01", displayName: "Skipped test" }
  ],
  specifications: [SPEC_ACTIVE, SPEC_OTHER_LAB, SPEC_RETIRED].map((s) => ({
    id: s.id,
    testCode: s.testCode,
    alertLimit: s.alertLimit ?? "",
    actionLimit: s.actionLimit ?? "",
    specLimit: s.specLimit ?? "",
    dilutionFactor: s.dilutionFactor,
    grade: s.grade
  }))
};

function LocProbe() {
  const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from ?? "";
  return (
    <>
      <div data-testid="loc">{loc.pathname + loc.search}</div>
      <div data-testid="from">{from}</div>
    </>
  );
}

function renderRouter(entry: string) {
  const router = createMemoryRouter(
    [
      { path: "/laboratory-configuration/items", element: <><Link to="/elsewhere">Leave</Link><ItemsPage /><LocProbe /></> },
      { path: "/laboratory-configuration/items/:id", element: <><Link to="/elsewhere">Leave</Link><ItemRecordPage /><LocProbe /></> },
      { path: "/laboratory-configuration/specifications", element: <SpecificationsPage /> },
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

function setPerms(perms: string[]) {
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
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

describe("Batch 3b: Items register and record page", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    localStorage.setItem("microlims_token", "h.e30=.s");
    localStorage.setItem("microlims_user_id", "7");
    setPerms([PERMISSIONS.ITEMS_MANAGE, PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.ITEMS_DOCUMENT_UPLOAD, PERMISSIONS.AUDIT_VIEW]);
    vi.mocked(ItemService.getAll).mockResolvedValue([ITEM_1]);
    vi.mocked(ItemDocumentService.getDocumentsForItem).mockResolvedValue([]);
    vi.mocked(ItemPreparationConfigurationService.get).mockResolvedValue(null);
    vi.mocked(ItemPreparationConfigurationService.getUnmapped).mockResolvedValue([]);
    vi.mocked(NotApplicableTestService.listForItem).mockResolvedValue([
      {
        id: 77,
        itemId: 1,
        testCode: "NA-01",
        grade: null,
        justification: "Not applicable per risk assessment",
        criticality: "Low",
        immediateAction: "Documented",
        longTermAction: "Review annually",
        reference: "RA-01",
        status: "Approved"
      } as never
    ]);
    vi.mocked(SupplierAttributeService.listForItem).mockResolvedValue([]);
    vi.mocked(SpecificationService.getForItem).mockResolvedValue([SPEC_ACTIVE, SPEC_OTHER_LAB, SPEC_RETIRED]);
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("redirects /laboratory-configuration/specifications keeping query params", async () => {
    renderRouter("/laboratory-configuration/specifications?item=1&tab=specifications");
    await waitFor(() =>
      expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/items/1?tab=specifications")
    );
  });

  it("enforces separate permissions: Items.Manage, MasterData.Manage, Items.DocumentUpload, and QC Manager N/A final approval", async () => {
    const user = userEvent.setup();
    // Items.Manage only: can edit item, specifications are read-only, upload hidden.
    setPerms([PERMISSIONS.ITEMS_MANAGE]);
    renderRouter("/laboratory-configuration/items/1?tab=specifications");
    expect(await screen.findByRole("button", { name: "Edit item" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add parameter" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: /Documents/i }));
    expect(screen.queryByRole("button", { name: /Upload Verification Report/i })).toBeNull();
    cleanup();

    // Items.DocumentUpload only: Upload shown, Edit item hidden.
    setPerms([PERMISSIONS.ITEMS_DOCUMENT_UPLOAD]);
    renderRouter("/laboratory-configuration/items/1?tab=documents");
    expect(await screen.findByRole("button", { name: /Upload Verification Report/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit item" })).toBeNull();
    cleanup();

    // QC Manager with only NOT_APPLICABLE_TESTS_FINAL_APPROVE: read-only item/specs, can sign HeadApproved N/A test.
    setPerms([PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE]);
    vi.mocked(NotApplicableTestService.listForItem).mockResolvedValue([
      {
        id: 88,
        itemId: 1,
        testCode: "NA-02",
        grade: null,
        justification: "Validated exempt",
        criticality: "Low",
        immediateAction: "None",
        longTermAction: "None",
        reference: "RA-02",
        status: "HeadApproved"
      } as never
    ]);
    vi.mocked(NotApplicableTestService.finalApprove).mockResolvedValue({} as never);
    renderRouter("/laboratory-configuration/items/1?tab=records");
    expect(await screen.findByText("NA-02")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit item" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Approve (QC Manager)" }));
    const sigDialog = await screen.findByRole("dialog");
    const commentField = within(sigDialog).queryByLabelText(/Comment/i);
    if (commentField) await user.type(commentField, "Approved by QC Manager");
    await user.type(within(sigDialog).getByLabelText(/Password/i, { selector: "input" }), "Secret123!");
    await waitFor(() => expect((within(sigDialog).getByRole("button", { name: /Sign/i }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(within(sigDialog).getByRole("button", { name: /Sign/i }));
    await waitFor(() => expect(NotApplicableTestService.finalApprove).toHaveBeenCalledTimes(1));
    expect(vi.mocked(NotApplicableTestService.finalApprove).mock.calls[0][0]).toBe(88);
    expect(vi.mocked(NotApplicableTestService.finalApprove).mock.calls[0][1]).toBe("Secret123!");
  });

  it("shows read-only badge with other lab name, N/A-aware coverage, status tabs, retire & reinstate flows", async () => {
    const user = userEvent.setup();
    vi.mocked(SpecificationService.remove).mockResolvedValue({ outcome: "retired" } as never);
    vi.mocked(SpecificationService.reinstate).mockResolvedValue({} as never);
    renderRouter("/laboratory-configuration/items/1?tab=specifications");

    expect(await screen.findByText(/Limits set for 2 of 3 assigned tests \(1 approved as not applicable\)/i)).toBeTruthy();
    await waitFor(() => {
      const tamcRow = screen.getByText("TAMC-01").closest("tr")!;
      expect(tamcRow.textContent).toContain("Microbiology");
      expect(within(tamcRow).getByText("Read-only")).toBeTruthy();
    });

    await user.click(screen.getByRole("button", { name: /^Retire: ASSAY-01/i }));
    await user.type(await screen.findByLabelText(/Reason for change/i), "Method replaced by LC-MS");
    await user.click(screen.getByRole("button", { name: /Confirm/i }));
    await waitFor(() => expect(SpecificationService.remove).toHaveBeenCalledWith(101, "Method replaced by LC-MS"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: /^Retired 1/i }));
    await user.click(await screen.findByRole("button", { name: /^Reinstate: LOD-01/i }));
    await user.type(await screen.findByLabelText(/Reason for change/i), "Product line restored");
    await user.click(screen.getByRole("button", { name: /Reinstate/i }));
    await waitFor(() => expect(SpecificationService.reinstate).toHaveBeenCalledWith(103, "Product line restored"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("edit sends opened version across reload, refused save keeps typed text, and DraftGuard asks while dirty", async () => {
    const user = userEvent.setup();
    vi.mocked(ItemService.update)
      .mockRejectedValueOnce({ response: { data: { message: "Duplicate item code" } } })
      .mockResolvedValueOnce(undefined);
    const { router } = renderRouter("/laboratory-configuration/items/1");

    await user.click(await screen.findByRole("button", { name: "Edit item" }));
    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByLabelText(/Item Name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Paracetamol Updated");

    // DraftGuard blocks navigation while dirty.
    await router.navigate("/elsewhere");
    const leaveDialog = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    await user.click(within(leaveDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull());

    // Refused save keeps typed text.
    await user.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    expect(await within(dialog).findByText("Duplicate item code")).toBeTruthy();
    expect((nameInput as HTMLInputElement).value).toBe("Paracetamol Updated");

    // Newer version in background must NOT move the version sent by this open dialog.
    vi.mocked(ItemService.getAll).mockResolvedValue([{ ...ITEM_1, version: 99 }]);
    await user.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(ItemService.update).toHaveBeenCalledTimes(2));
    expect(vi.mocked(ItemService.update).mock.calls[1][2]).toBe(5);
  });

  it("shows PartialOutageBanner (never 'not configured') when documents and preparation fail to load", async () => {
    vi.mocked(ItemDocumentService.getDocumentsForItem).mockRejectedValueOnce(new Error("docs down"));
    vi.mocked(ItemPreparationConfigurationService.get).mockRejectedValueOnce(new Error("prep down"));
    renderRouter("/laboratory-configuration/items/1");

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Documents");
    expect(banner.textContent).toContain("Preparation configuration");
    expect(screen.queryByText(/Not configured/i)).toBeNull();
  });

  it("renders phone cards for register and specifications and a tab select on phone viewport", async () => {
    const restore = mockPhoneViewport();
    try {
      renderRouter("/laboratory-configuration/items");
      expect(await screen.findByText("Paracetamol 500 mg")).toBeTruthy();
      expect(screen.queryByRole("table")).toBeNull();
      cleanup();

      renderRouter("/laboratory-configuration/items/1?tab=specifications");
      expect(await screen.findByRole("combobox", { name: /Item record sections/i })).toBeTruthy();
      expect(await screen.findByRole("button", { name: /^Edit: ASSAY-01/i })).toBeTruthy();
      expect(screen.queryByRole("table")).toBeNull();
    } finally {
      restore();
    }
  });

  it("asks before leaving when SpecificationWizard, Preparation, or Upload dialog has unsaved input", async () => {
    const user = userEvent.setup();
    const { router } = renderRouter("/laboratory-configuration/items/1?tab=preparation");

    await user.click(await screen.findByRole("button", { name: /^Configure Preparation$/i }));
    await user.type(screen.getByLabelText(/Sample amount/i), "10");
    await router.navigate("/elsewhere");
    const prepLeave = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    await user.click(within(prepLeave).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull());
    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    const prepDiscard = await screen.findByRole("alertdialog", { name: /Discard entries\?/i });
    await user.click(within(prepDiscard).getByRole("button", { name: /^Discard$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard entries\?/i })).toBeNull());

    await user.click(screen.getByRole("tab", { name: /Documents/i }));
    await user.click(await screen.findByRole("button", { name: /Upload Verification Report/i }));
    const uploadDialog = await screen.findByRole("dialog");
    const revInput = within(uploadDialog).getByLabelText(/Version/i);
    await user.clear(revInput);
    await user.type(revInput, "Rev 02");
    await router.navigate("/elsewhere");
    const uploadLeave = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    await user.click(within(uploadLeave).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull());
  });
});
