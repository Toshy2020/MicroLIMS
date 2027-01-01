import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../services/drafts/draftTestUtils";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ItemPreparationConfigurationService } from "../../testPreparation/services/ItemPreparationConfigurationService";
import { SpecificationService, type SpecificationDto } from "../specifications/services/SpecificationService";
import { ItemsPage } from "./ItemsPage";
import { ItemAssignedTestsSection } from "./components/ItemAssignedTestsSection";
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
    SpecificationService: { ...actual.SpecificationService, getForItem: vi.fn(), remove: vi.fn(), reinstate: vi.fn() }
  };
});
vi.mock("../../../services/masterDataOptions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/masterDataOptions")>();
  return { ...actual, masterDataOptions: { ...actual.masterDataOptions, getTestDefinitions: vi.fn() } };
});
vi.mock("../../../services/laboratorySectionService", () => {
  const sections = [{ sectionId: 1, sectionCode: "FP", sectionName: "Physicochemical" }];
  const svc = { getSections: vi.fn(async () => sections), getMySections: vi.fn(async () => sections) };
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
      NotApplicableHeadApproved: "I approve as section head.",
      NotApplicableFinalApproved: "I approve as QC Manager.",
      NotApplicableWithdrawn: "I withdraw this record."
    }))
  };
});
const liveHook = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    listeners,
    emit: () => listeners.forEach((fn) => fn())
  };
});
vi.mock("../../../hooks/useRecordChanged", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../hooks/useRecordChanged")>();
  return {
    ...actual,
    useRecordChanged: (type: string, id: number | null) => {
      const [changed, setChanged] = React.useState(false);
      React.useEffect(() => {
        if (type !== "item" || id !== 1) return;
        const fn = () => setChanged(true);
        liveHook.listeners.add(fn);
        return () => { liveHook.listeners.delete(fn); };
      }, [type, id]);
      return {
        changed,
        byMe: false,
        at: changed ? "2026-12-29T10:00:00Z" : null,
        dismiss: () => setChanged(false)
      };
    }
  };
});

const SPEC_ACTIVE: SpecificationDto = {
  id: 101, version: 1, itemId: 1, testCode: "ASSAY-01", parameterName: "Assay",
  limitType: "Range", lowerLimit: 95, upperLimit: 105, alertLimit: "", actionLimit: "", specLimit: "95-105",
  unit: "%", isRetired: false, canEdit: true
};

const ITEM_1: Item = {
  id: 1, version: 5, name: "Paracetamol 500 mg", code: "ITM-001", category: "FinishedProduct", sopNumber: "SOP-014",
  isActive: true,
  assignedTests: [
    { testCode: "ASSAY-01", displayName: "Assay" },
    { testCode: "NA-01", displayName: "Skipped test" }
  ],
  specifications: [{ id: 101, testCode: "ASSAY-01", alertLimit: "", actionLimit: "", specLimit: "95-105" }]
};

const ITEM_2: Item = {
  id: 2, version: 1, name: "Microcrystalline Cellulose", code: "RM-002", category: "RawMaterial", sopNumber: "SOP-020",
  isActive: false, assignedTests: [], specifications: []
};

function LocProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

function renderRouter(entry: string) {
  const router = createMemoryRouter(
    [
      { path: "/laboratory-configuration/items", element: <><ItemsPage /><LocProbe /></> },
      { path: "/laboratory-configuration/items/:id", element: <><ItemRecordPage /><LocProbe /></> }
    ],
    { initialEntries: [entry] }
  );
  return {
    router,
    ...render(
      <PinnedLightTheme>
        <AuthProvider>
          <Toaster />
          <RouterProvider router={router} />
        </AuthProvider>
      </PinnedLightTheme>
    )
  };
}

describe("Batch 3b review fixes", () => {
  beforeEach(async () => {
    localStorage.clear();
    await resetDraftDb();
    signInForTest(7);
    localStorage.setItem("microlims_token", "h.e30=.s");
    localStorage.setItem("microlims_user_id", "7");
    localStorage.setItem(
      "microlims_permissions",
      JSON.stringify([
        PERMISSIONS.ITEMS_MANAGE,
        PERMISSIONS.MASTER_DATA_MANAGE,
        PERMISSIONS.ITEMS_DOCUMENT_UPLOAD,
        PERMISSIONS.NOT_APPLICABLE_TESTS_MANAGE,
        PERMISSIONS.NOT_APPLICABLE_TESTS_FINAL_APPROVE,
        PERMISSIONS.AUDIT_VIEW
      ])
    );
    vi.mocked(ItemService.getAll).mockResolvedValue([ITEM_1, ITEM_2]);
    vi.mocked(ItemDocumentService.getDocumentsForItem).mockResolvedValue([]);
    vi.mocked(ItemPreparationConfigurationService.get).mockResolvedValue(null);
    vi.mocked(ItemPreparationConfigurationService.getUnmapped).mockResolvedValue([]);
    vi.mocked(NotApplicableTestService.listForItem).mockResolvedValue([]);
    vi.mocked(SupplierAttributeService.listForItem).mockResolvedValue([]);
    vi.mocked(SpecificationService.getForItem).mockResolvedValue([SPEC_ACTIVE]);
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      { id: 1, code: "ASSAY-01", displayName: "Assay", workflowType: "Measurement", sectionId: 1 },
      { id: 2, code: "NA-01", displayName: "Skipped test", workflowType: "Measurement", sectionId: 1 }
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("Point 2: refreshes Specifications coverage after final N/A signature without reloading page", async () => {
    const user = userEvent.setup();
    let naStatus = "HeadApproved";
    vi.mocked(NotApplicableTestService.listForItem).mockImplementation(async () => [
      { id: 88, itemId: 1, testCode: "NA-01", grade: null, justification: "Exempt", criticality: "Low", immediateAction: "None", longTermAction: "None", status: naStatus } as never
    ]);
    vi.mocked(NotApplicableTestService.finalApprove).mockImplementation(async () => {
      naStatus = "Approved";
      return {} as never;
    });

    renderRouter("/laboratory-configuration/items/1?tab=records");
    expect(await screen.findByText("Not-Applicable Tests")).toBeTruthy();
    expect(screen.getByText("Supplier-Stated Attributes")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "Approve (QC Manager)" }));
    const sigDialog = await screen.findByRole("dialog");
    await user.type(within(sigDialog).getByLabelText(/Password/i, { selector: "input" }), "Secret123!");
    await waitFor(() => expect((within(sigDialog).getByRole("button", { name: /Sign/i }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(within(sigDialog).getByRole("button", { name: /Sign/i }));
    await waitFor(() => expect(NotApplicableTestService.finalApprove).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("tab", { name: /Specifications/i }));
    expect(await screen.findByText(/Limits set for 1 of 2 assigned tests \(1 approved as not applicable\)/i)).toBeTruthy();
  });

  it("Point 3: never falls back to item.specifications when SpecificationService.getForItem fails", async () => {
    vi.mocked(SpecificationService.getForItem).mockRejectedValueOnce(new Error("specs down"));
    renderRouter("/laboratory-configuration/items/1?tab=specifications");
    expect(await screen.findByText(/Could not load specifications/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Edit: ASSAY-01/i })).toBeNull();
    expect(screen.queryByText(/Limits set for/i)).toBeNull();
  });

  it("Point 3: keeps loaded rows visible but locks edits when a refresh fails", async () => {
    const user = userEvent.setup();
    vi.mocked(SpecificationService.getForItem).mockResolvedValueOnce([SPEC_ACTIVE]);
    vi.mocked(SpecificationService.remove).mockResolvedValueOnce({ deletedCount: 0, retiredCount: 1 } as never);
    renderRouter("/laboratory-configuration/items/1?tab=specifications");

    expect(await screen.findByRole("button", { name: /^Edit: ASSAY-01/i })).toBeTruthy();

    vi.mocked(SpecificationService.getForItem).mockRejectedValueOnce(new Error("refresh down"));
    await user.click(screen.getByRole("button", { name: /^Retire: ASSAY-01/i }));
    const confirm = await screen.findByRole("dialog");
    await user.type(within(confirm).getByLabelText(/Reason for change/i), "Retire for refresh test");
    await user.click(within(confirm).getByRole("button", { name: /Delete|Retire|Confirm/i }));

    expect(await screen.findByText(/Could not load specifications/i)).toBeTruthy();
    expect(screen.getByText("ASSAY-01")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Edit: ASSAY-01/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Retire: ASSAY-01/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add parameter/i })).toBeNull();
  });

  it("Point 5: ItemAssignedTestsSection keeps startEdit snapshot & version across background refresh", async () => {
    const user = userEvent.setup();
    vi.mocked(ItemService.update).mockResolvedValue(undefined);
    const { rerender } = render(
      <PinnedLightTheme>
        <AuthProvider>
          <ItemAssignedTestsSection item={ITEM_1} />
        </AuthProvider>
      </PinnedLightTheme>
    );
    await user.click(screen.getByRole("button", { name: /Edit/i }));

    rerender(
      <PinnedLightTheme>
        <AuthProvider>
          <ItemAssignedTestsSection item={{ ...ITEM_1, version: 99, name: "Renamed Elsewhere" }} />
        </AuthProvider>
      </PinnedLightTheme>
    );
    await user.click(screen.getByRole("button", { name: /Save/i }));
    await waitFor(() => expect(ItemService.update).toHaveBeenCalledTimes(1));
    expect(vi.mocked(ItemService.update).mock.calls[0][2]).toBe(5);
    expect(vi.mocked(ItemService.update).mock.calls[0][1].name).toBe("Paracetamol 500 mg");
  });

  it("Point 6 & 18: AddItemDialog merges reload conflicts, keeps typed fields, and sends reloaded version", async () => {
    const user = userEvent.setup();
    vi.mocked(ItemService.update).mockResolvedValue(undefined);
    renderRouter("/laboratory-configuration/items/1");

    await user.click(await screen.findByRole("button", { name: "Edit item" }));
    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByLabelText(/Item Name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "My Typed Name");

    vi.mocked(ItemService.getAll).mockResolvedValue([
      { ...ITEM_1, version: 99, name: "Saved By Other", sopNumber: "SOP-999" }
    ]);
    liveHook.emit();
    await user.click(await within(dialog).findByRole("button", { name: /Reload/i }));

    await waitFor(() => expect(within(dialog).getByText(/Saved value: Saved By Other/i)).toBeTruthy());
    expect((nameInput as HTMLInputElement).value).toBe("My Typed Name");
    expect((within(dialog).getByLabelText(/SOP/i, { selector: "input" }) as HTMLInputElement).value).toBe("SOP-999");

    await user.click(within(dialog).getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(ItemService.update).toHaveBeenCalledTimes(1));
    expect(vi.mocked(ItemService.update).mock.calls[0][2]).toBe(99);
    expect(vi.mocked(ItemService.update).mock.calls[0][1].name).toBe("My Typed Name");
    expect(vi.mocked(ItemService.update).mock.calls[0][1].sopNumber).toBe("SOP-999");
  });

  it("Point 8: dirty tab change asks first; Cancel stays, Discard switches", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/items/1?tab=preparation");
    await user.click(await screen.findByRole("button", { name: /^Configure Preparation$/i }));
    await user.type(screen.getByLabelText(/Sample amount/i), "25");

    await user.click(screen.getByRole("tab", { name: /Overview/i }));
    const confirm = await screen.findByRole("alertdialog", { name: /Discard entries\?/i });
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((screen.getByLabelText(/Sample amount/i) as HTMLInputElement).value).toBe("25");

    await user.click(screen.getByRole("tab", { name: /Overview/i }));
    const confirm2 = await screen.findByRole("alertdialog", { name: /Discard entries\?/i });
    await user.click(within(confirm2).getByRole("button", { name: /Discard/i }));
    expect(await screen.findByTestId("loc")).toHaveProperty("textContent", "/laboratory-configuration/items/1?tab=overview");
  });

  it("Point 9: edit needing a reason keeps AddItemDialog open behind ChangeReasonDialog", async () => {
    const user = userEvent.setup();
    vi.mocked(ItemService.update)
      .mockRejectedValueOnce({ response: { status: 400, data: { fieldErrors: [{ field: "reason", message: "Reason required" }] } } })
      .mockResolvedValueOnce(undefined);
    renderRouter("/laboratory-configuration/items/1");

    await user.click(await screen.findByRole("button", { name: "Edit item" }));
    const editDialog = await screen.findByRole("dialog");
    const nameInput = within(editDialog).getByLabelText(/Item Name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Paracetamol Edited");
    await user.click(within(editDialog).getByRole("button", { name: /Save Changes/i }));

    const reasonInput = await screen.findByLabelText(/Reason for change/i);
    expect(reasonInput).toBeTruthy();
    const dialogs = screen.getAllByRole("dialog", { hidden: true });
    expect(dialogs.length).toBeGreaterThanOrEqual(2);
    const reasonDialog = screen.getByRole("dialog");
    await user.click(within(reasonDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByLabelText(/Reason for change/i)).toBeNull());
    expect((screen.getByLabelText(/Item Name/i) as HTMLInputElement).value).toBe("Paracetamol Edited");
  });

  it("Point 10: deleting from ItemRecordPage navigates to list without discard prompt", async () => {
    const user = userEvent.setup();
    vi.mocked(ItemService.remove).mockResolvedValue(undefined);
    renderRouter("/laboratory-configuration/items/1");

    await user.click(await screen.findByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete item" }));
    await user.type(await screen.findByLabelText(/Reason for change/i), "Discontinued item removal");
    await user.click(screen.getByRole("button", { name: /Delete/i }));

    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe("/laboratory-configuration/items"));
    expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull();
    expect(await screen.findByText('Item "Paracetamol 500 mg" deleted.')).toBeTruthy();
  });

  it("Point 14, 15, 20: ItemsPage supports search/category/status filters, Clear filters, and anchor focus return", async () => {
    const user = userEvent.setup();
    renderRouter("/laboratory-configuration/items");
    expect(await screen.findByText("Paracetamol 500 mg")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();

    await user.type(screen.getByRole("textbox", { name: "Search items" }), "zzzz-none");
    await user.click(await screen.findByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("Paracetamol 500 mg")).toBeTruthy();

    const rowBtn = await screen.findByRole("button", { name: /ITM-001/i });
    rowBtn.setAttribute("aria-label", "إجراءات الصف ITM-001");
    await user.click(rowBtn);
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(rowBtn));
  });

  it("Point 16: SupplierAttributesSection names attributes and uses ConfirmationDialog on delete", async () => {
    const user = userEvent.setup();
    vi.mocked(SupplierAttributeService.listForItem).mockResolvedValue([
      { id: 9, itemId: 1, name: "Bulk density", statedValue: "0.5 g/mL", grade: null, sortOrder: 1 } as never
    ]);
    vi.mocked(SupplierAttributeService.delete).mockResolvedValue(undefined);
    renderRouter("/laboratory-configuration/items/1?tab=records");

    const delBtn = await screen.findByRole("button", { name: "Delete Bulk density" });
    await user.click(delBtn);
    const confirm = await screen.findByRole("alertdialog", { name: "Delete" });
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(SupplierAttributeService.delete).toHaveBeenCalledWith(9));
  });
});
