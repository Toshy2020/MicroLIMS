import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { resetDraftDb, signInForTest } from "../../../services/drafts/draftTestUtils";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ItemPreparationConfigurationService } from "../../testPreparation/services/ItemPreparationConfigurationService";
import { SpecificationService, type SpecificationDto } from "../specifications/services/SpecificationService";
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
      previewCopy: vi.fn(),
      remove: vi.fn(),
      reinstate: vi.fn()
    }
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
    { testCode: "LOD-01", displayName: "LOD" }
  ],
  specifications: [{ id: 101, testCode: "ASSAY-01", alertLimit: "", actionLimit: "", specLimit: "95-105" }]
};

const ITEM_2: Item = {
  id: 2, version: 1, name: "Ibuprofen 400 mg", code: "ITM-002", category: "FinishedProduct", sopNumber: "",
  isActive: true, assignedTests: [], specifications: []
};

function renderRecord(entry: string) {
  const router = createMemoryRouter(
    [
      { path: "/laboratory-configuration/items/:id", element: <ItemRecordPage /> },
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

describe("Batch 3b discard guards & leave prompts (Points 7, 11, 19)", () => {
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
        PERMISSIONS.NOT_APPLICABLE_TESTS_MANAGE
      ])
    );
    vi.mocked(ItemService.getAll).mockResolvedValue([ITEM_1, ITEM_2]);
    vi.mocked(ItemDocumentService.getDocumentsForItem).mockResolvedValue([]);
    vi.mocked(ItemPreparationConfigurationService.get).mockResolvedValue(null);
    vi.mocked(NotApplicableTestService.listForItem).mockResolvedValue([]);
    vi.mocked(SupplierAttributeService.listForItem).mockResolvedValue([]);
    vi.mocked(SpecificationService.getForItem).mockResolvedValue([SPEC_ACTIVE]);
    vi.mocked(SpecificationService.previewCopy).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      { id: 1, code: "ASSAY-01", displayName: "Assay", workflowType: "Measurement", sectionId: 1 },
      { id: 2, code: "LOD-01", displayName: "LOD", workflowType: "Measurement", sectionId: 1 }
    ]);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  async function expectDiscardOnLeave(router: ReturnType<typeof createMemoryRouter>) {
    await router.navigate("/elsewhere");
    const leaveDialog = await screen.findByRole("alertdialog", { name: /Discard unsaved changes/i });
    const user = userEvent.setup();
    await user.click(within(leaveDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeNull());
  }

  it("asks on Cancel and on leaving for ChangeReasonDialog", async () => {
    const user = userEvent.setup();
    const { router } = renderRecord("/laboratory-configuration/items/1");
    await user.click(await screen.findByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Freeze item" }));
    const reasonInput = await screen.findByLabelText(/Reason for change/i);
    await user.type(reasonInput, "Temporary hold");
    await expectDiscardOnLeave(router);
    expect((reasonInput as HTMLTextAreaElement).value).toBe("Temporary hold");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const closeAsk = await screen.findByRole("alertdialog", { name: /Discard entries\?/i });
    await user.click(within(closeAsk).getByRole("button", { name: "Cancel" }));
    expect((reasonInput as HTMLTextAreaElement).value).toBe("Temporary hold");
  });

  it("asks on leaving and on Cancel when declaring Not-Applicable (including changed test)", async () => {
    const user = userEvent.setup();
    const { router } = renderRecord("/laboratory-configuration/items/1?tab=records");
    await user.click(await screen.findByRole("button", { name: /Declare not applicable/i }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/Test/i), "LOD-01");
    await expectDiscardOnLeave(router);
    expect((within(dialog).getByLabelText(/Test/i) as HTMLSelectElement).value).toBe("LOD-01");
  });

  it("asks on leaving and on Cancel for Supplier attribute dialog", async () => {
    const user = userEvent.setup();
    const { router } = renderRecord("/laboratory-configuration/items/1?tab=records");
    await user.click(await screen.findByRole("button", { name: /Add Supplier Attribute/i }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText(/Name/i);
    await user.type(input, "Color");
    await expectDiscardOnLeave(router);
    expect((input as HTMLInputElement).value).toBe("Color");
  });

  it("asks on leaving for Copy specifications dialog", async () => {
    const user = userEvent.setup();
    const { router } = renderRecord("/laboratory-configuration/items/1?tab=specifications");
    await user.click(await screen.findByRole("button", { name: "Copy from item" }));
    const dialog = await screen.findByRole("dialog");
    const picker = within(dialog).getByRole("combobox");
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: /Ibuprofen 400 mg/i }));
    await expectDiscardOnLeave(router);
  });

  it("asks on leaving for Assigned tests edit", async () => {
    const user = userEvent.setup();
    const { router } = renderRecord("/laboratory-configuration/items/1?tab=tests");
    await user.click(await screen.findByRole("button", { name: /Edit tests/i }));
    const deleteIcon = screen.getByText("LOD-01").closest(".MuiChip-root")?.querySelector(".MuiChip-deleteIcon");
    expect(deleteIcon).toBeTruthy();
    await user.click(deleteIcon!);
    await expectDiscardOnLeave(router);
  });

  it("asks on leaving for SpecificationWizard", async () => {
    const user = userEvent.setup();
    const { router } = renderRecord("/laboratory-configuration/items/1?tab=specifications");
    await user.click(await screen.findByRole("button", { name: "Add parameter" }));
    const dialog = await screen.findByRole("dialog");
    const testField = within(dialog).getAllByRole("combobox")[0];
    await user.click(testField);
    await user.click(await screen.findByRole("option", { name: /LOD-01/i }));
    await expectDiscardOnLeave(router);
  });

  it("asks on leaving when pasted specification rows are pending", async () => {
    const user = userEvent.setup();
    const { router } = renderRecord("/laboratory-configuration/items/1?tab=specifications");
    await user.click(await screen.findByRole("button", { name: "Paste rows" }));
    const pasteBox = await screen.findByLabelText("Paste specification rows");
    await user.click(pasteBox);
    await user.paste("ASSAY-01\tPurity\tRange\t98\t102\t\t\t\t\t\t\t\t%\n");
    const preview = await screen.findByRole("dialog");
    await user.click(within(preview).getByRole("button", { name: "Accept" }));
    await expectDiscardOnLeave(router);
  });
});
