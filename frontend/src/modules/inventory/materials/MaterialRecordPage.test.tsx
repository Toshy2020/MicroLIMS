import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { labelService } from "../../../services/labelService";
import { getMySections, laboratorySectionService } from "../../../services/laboratorySectionService";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { AuditSearchService } from "../../auditSearch/services/AuditSearchService";
import { SolutionPreparationService } from "../../solutionPreparation/services/SolutionPreparationService";
import { SamplePreparationService } from "../../testPreparation/services/SamplePreparationService";
import { MaterialRecordPage } from "./MaterialRecordPage";
import { MaterialService } from "./services/MaterialService";
import { resetDraftDb } from "../../../services/drafts/draftTestUtils";
import { EquipmentInventoryService } from "../equipment/services/EquipmentInventoryService";
import { mockMaterialLookups } from "./materialWizard/materialWizard.testUtils";
import type { MaterialItem } from "./types/materialTypes";

// The lot's own page. Service-boundary mocks only (CLAUDE.md Rule 4.5).
vi.mock("../../../services/labelService", () => ({
  labelService: { getStatus: vi.fn(), print: vi.fn(), getFormats: vi.fn(), updateFormat: vi.fn(), resolveScan: vi.fn() }
}));
vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn(), getMySections: vi.fn() },
  getMySections: vi.fn()
}));
vi.mock("../equipment/services/EquipmentInventoryService", () => ({ EquipmentInventoryService: { getAll: vi.fn() } }));
vi.mock("../../laboratoryConfiguration/masterDataSimple/services/MaterialMasterService", () => ({ MaterialMasterService: { getAll: vi.fn() } }));
vi.mock("../../laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService", () => ({ MaterialCategoryService: { getAll: vi.fn() } }));
vi.mock("../../laboratoryConfiguration/masterDataSimple/services/ReferenceOrganismService", () => ({ ReferenceOrganismService: { getAll: vi.fn() } }));
vi.mock("../../../services/masterDataOptions", () => ({ masterDataOptions: { getMediaProducts: vi.fn() } }));
vi.mock("../../../services/signatureMeaningService", () => ({ getSignatureMeanings: vi.fn() }));
vi.mock("./services/MaterialService", () => ({
  MaterialService: {
    getById: vi.fn(), getDocuments: vi.fn(), getDocumentContent: vi.fn(), release: vi.fn(), uploadDocument: vi.fn(),
    update: vi.fn(), create: vi.fn(), getAll: vi.fn(), getTypeOptions: vi.fn(), getDefaultUnit: vi.fn()
  }
}));
vi.mock("../../auditSearch/services/AuditSearchService", () => ({ AuditSearchService: { getForEntity: vi.fn() } }));
vi.mock("../../solutionPreparation/services/SolutionPreparationService", () => ({ SolutionPreparationService: { getByLot: vi.fn() } }));
vi.mock("../../testPreparation/services/SamplePreparationService", () => ({ SamplePreparationService: { getWhereUsed: vi.fn() } }));

function seedPermissions(permissions: string[]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: permissions })}.x`);
}

const sample: MaterialItem = {
  id: 45,
  version: 3,
  sectionId: 1,
  materialType: "Chemical",
  customType: null,
  materialName: "Acetone AR",
  manufacturerName: "Merck",
  stockId: "STK-2026-00045",
  batchNumber: "SUPPLIER-LOT-99",
  receivingDate: "2026-10-01",
  expiryDate: "2028-10-01",
  code: "CHEM-001",
  location: "Shelf 2",
  mediaProductId: null,
  organismId: null,
  atccNumber: null,
  quantityReceived: 1000,
  quantityRemaining: 750,
  unit: "Milliliter",
  minimumStockLevel: 100,
  status: "InStock",
  useStatus: "ReadyToUse",
  expiresSoon: false,
  coaRequired: true,
  hasCurrentCoa: true,
  approvalStatus: "Approved",
  approvedByName: "Sara Head",
  approvedAt: "2026-10-02T09:30:00Z",
  createdByName: "Ali Receiver"
};

const answer = (over: Partial<MaterialItem> = {}) => vi.mocked(MaterialService.getById).mockResolvedValue({ ...sample, ...over });

function renderPage(url = "/inventory/materials/45") {
  const router = createMemoryRouter(
    [{
      path: "/inventory/materials/:materialId",
      element: (
        <PinnedLightTheme>
          <AuthProvider>
            <MaterialRecordPage />
          </AuthProvider>
        </PinnedLightTheme>
      )
    }],
    { initialEntries: [url] }
  );
  render(<RouterProvider router={router} />);
  return router;
}

const ready = () => screen.findByRole("heading", { level: 1, name: "Acetone AR" });
const factValue = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent ?? "";

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedPermissions([PERMISSIONS.MATERIALS_MANAGE, PERMISSIONS.MATERIALS_RELEASE, PERMISSIONS.AUDIT_VIEW, PERMISSIONS.LABELS_REPRINT]);
  answer();
  vi.mocked(MaterialService.getDocuments).mockResolvedValue([]);
  vi.mocked(MaterialService.release).mockResolvedValue({});
  vi.mocked(SolutionPreparationService.getByLot).mockResolvedValue([]);
  vi.mocked(SamplePreparationService.getWhereUsed).mockResolvedValue([] as never);
  vi.mocked(AuditSearchService.getForEntity).mockResolvedValue([]);
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({ Approved: "I release this lot for use." } as SignatureMeaningCatalogue);
  vi.mocked(labelService.getStatus).mockResolvedValue([
    { entityType: "MaterialStockLot", entityId: 45, canPrint: true, blockedReason: null, printCount: 0, defaultCopies: 1 }
  ]);
  const micro = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
  vi.mocked(getMySections).mockResolvedValue([micro]);
  vi.mocked(laboratorySectionService.getSections).mockResolvedValue([micro]);
  vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([micro]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllEnvs();
});

describe("MaterialRecordPage", () => {
  it("shows the lot with its status, facts, release signature and no problem line [FS-INV-006]", async () => {
    renderPage();
    await ready();
    expect(screen.getByText("Ready to use")).toBeTruthy();
    expect(factValue("Manufacturer")).toBe("Merck");
    expect(factValue("Remaining")).toBe("750 of 1000 Milliliter");
    expect(factValue("Certificate of Analysis")).toBe("Current");
    expect(factValue("Released by")).toMatch(/^Sara Head · 02 Oct 2026.*09:30.*UTC/);
    expect(factValue("Received into stock by")).toContain("Ali Receiver");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Release or reject" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to Materials Stock" }).getAttribute("href")).toBe("/inventory/materials");
  });

  it("shows the print label button with the record's code", async () => {
    const user = userEvent.setup();
    renderPage();
    await ready();
    const printBtn = await screen.findByRole("button", { name: "Print label" });
    await waitFor(() => expect(printBtn.hasAttribute("disabled")).toBe(false));
    await user.click(printBtn);
    const dialog = await screen.findByRole("dialog", { name: "Print labels" });
    expect(await within(dialog).findByText("STK-2026-00045")).toBeTruthy();
    expect(labelService.getStatus).toHaveBeenCalledWith([{ entityType: "MaterialStockLot", entityId: 45 }], expect.any(AbortSignal));
  });

  it.each(["America/Los_Angeles", "Pacific/Honolulu"])("shows the expiry as the same calendar day in %s", async (zone) => {
    vi.stubEnv("TZ", zone);
    answer({ expiryDate: "2028-10-01T00:00:00Z" });
    renderPage();
    await ready();
    expect(factValue("Expiry")).toBe("01 Oct 2028");
  });

  it.each<[Partial<MaterialItem>, RegExp]>([
    [{ useStatus: "Rejected", approvalStatus: "Rejected" }, /was rejected and cannot be used/],
    [{ useStatus: "Expired", status: "Expired" }, /expired on 01 Oct 2028 and cannot be used/],
    [{ useStatus: "UsedUp", quantityRemaining: 0 }, /has nothing left/],
    [{ useStatus: "CertificateMissing", hasCurrentCoa: false }, /has no current Certificate of Analysis/],
    [{ useStatus: "Low" }, /is low: 750 Milliliter left, minimum 100 Milliliter/],
    [{ expiresSoon: true }, /expires on 01 Oct 2028\. Next/],
    [{ useStatus: "Expired", status: "Expired", approvalStatus: "PendingReview" }, /cannot be used.*Expired on 01 Oct 2028\. Next: receive a new lot\..*The release decision for this lot is still open\./],
    [{ useStatus: "UsedUp", approvalStatus: "PendingReview" }, /Nothing is left.*The release decision for this lot is still open\./]
  ])("says what is wrong and what to do next (%o)", async (over, line) => {
    answer(over);
    renderPage();
    await ready();
    expect(screen.getByRole("alert").textContent).toMatch(line);
  });

  it("does not tell a lot that cannot be used to be used before it expires", async () => {
    answer({ useStatus: "Rejected", approvalStatus: "Rejected", expiresSoon: true });
    renderPage();
    await ready();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert").textContent).not.toMatch(/use it before then/);
  });

  const editAndSave = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: "Edit material" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(MaterialService.getTypeOptions).toHaveBeenCalled());
    await user.type(within(dialog).getByRole("textbox", { name: /Manufacturer/ }), " Ltd");
    for (let step = 0; step < 3; step += 1) await user.click(within(dialog).getByRole("button", { name: /^Next$/ }));
    await user.type(await within(dialog).findByRole("textbox", { name: /Reason for change/ }), "Supplier correction");
    const save = await within(dialog).findByRole("button", { name: "Save changes" });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    await user.click(save);
  };

  it("edits from the page with the version and reason, reads the lot again and refreshes the open history", async () => {
    await resetDraftDb();
    mockMaterialLookups();
    answer();
    vi.mocked(EquipmentInventoryService.getAll).mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage("/inventory/materials/45?tab=history");
    await ready();
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledTimes(1));
    answer({ version: 4, location: "Shelf 9" });
    await editAndSave(user);

    await waitFor(() => expect(MaterialService.update).toHaveBeenCalledTimes(1));
    const [id, , version, reason] = vi.mocked(MaterialService.update).mock.calls[0];
    expect([id, version, reason]).toEqual([45, 3, "Supplier correction"]);
    await waitFor(() => expect(MaterialService.getById).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledTimes(2));
  }, 30000);

  it("offers no write action while the lot is being read again, and reads again after an upload", async () => {
    const user = userEvent.setup();
    vi.mocked(MaterialService.uploadDocument).mockResolvedValue({} as never);
    let answerRead!: (lot: MaterialItem) => void;
    vi.mocked(MaterialService.getById)
      .mockResolvedValueOnce({ ...sample, useStatus: "WaitingForRelease", approvalStatus: "PendingReview" })
      .mockReturnValueOnce(new Promise((resolve) => { answerRead = resolve; }));
    renderPage("/inventory/materials/45?tab=documents");
    await ready();
    await user.click(screen.getByRole("button", { name: "Upload Document" }));
    await user.upload(document.getElementById("doc-file-input") as HTMLInputElement, new File(["pdf"], "lot-coa.pdf", { type: "application/pdf" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Upload/ }));

    await waitFor(() => expect(MaterialService.getById).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(MaterialService.getDocuments).toHaveBeenCalledTimes(2));
    const writes = () => ["Release or reject", "Edit material", "Upload Document"].map(
      (name) => (screen.getByRole("button", { name }) as HTMLButtonElement).disabled
    );
    expect(writes()).toEqual([true, true, true]);
    answerRead({ ...sample, version: 4 });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Release or reject" })).toBeNull());
    expect((screen.getByRole("button", { name: "Edit material" }) as HTMLButtonElement).disabled).toBe(false);
  }, 20000);

  it("keeps the decision and comment when the lot changed, and signs the lot as read again", async () => {
    const user = userEvent.setup();
    const waiting: MaterialItem = { ...sample, useStatus: "WaitingForRelease", approvalStatus: "PendingReview" };
    vi.mocked(MaterialService.getById).mockResolvedValue(waiting);
    vi.mocked(MaterialService.release).mockRejectedValueOnce({
      response: { status: 409, data: { message: "This record was changed by another user." } }
    });
    renderPage("/inventory/materials/45?tab=history");
    await ready();
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledTimes(1));
    const sign = async () => {
      await user.click(screen.getByRole("button", { name: "Continue to reject" }));
      await user.type(await screen.findByLabelText(/Password/, { selector: "input" }), "test-password");
      await user.click(screen.getByRole("button", { name: "Sign and reject" }));
    };
    vi.mocked(getSignatureMeanings).mockResolvedValue({ Approved: "Approve.", "Rejected:Material": "Reject." } as SignatureMeaningCatalogue);

    await user.click(screen.getByRole("button", { name: "Release or reject" }));
    await user.click(screen.getByLabelText("Reject"));
    await user.type(screen.getByLabelText(/^Comment/), "Seal was broken");
    await sign();

    expect(await screen.findByText("This record was changed by another user.")).toBeTruthy();
    expect((screen.getByLabelText("Reject") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(/^Comment/) as HTMLInputElement).value).toBe("Seal was broken");
    expect((screen.getByRole("button", { name: "Continue to reject" }) as HTMLButtonElement).disabled).toBe(true);

    const changed: MaterialItem = { ...waiting, version: 8, manufacturerName: "Sigma" };
    vi.mocked(MaterialService.getById).mockResolvedValue(changed);
    await user.click(screen.getByRole("button", { name: "Read the lot again" }));
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByText("Sigma")).toBeTruthy());
    expect((screen.getByLabelText(/^Comment/) as HTMLInputElement).value).toBe("Seal was broken");
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledTimes(2));

    vi.mocked(MaterialService.release).mockResolvedValue({});
    await sign();
    await waitFor(() => expect(MaterialService.release).toHaveBeenLastCalledWith(
      45, { password: "test-password", approved: false, comment: "Seal was broken" }, 8
    ));
    expect(vi.mocked(MaterialService.release).mock.calls[0][2]).toBe(3);
  }, 30000);

  it("does not guess a certificate state the server did not give", async () => {
    answer({ coaRequired: undefined, hasCurrentCoa: null, useStatus: null });
    renderPage("/inventory/materials/45?tab=documents");
    await ready();
    await screen.findByText("No documents have been uploaded for this lot.");
    expect(document.getElementById("lot-coa-eligibility-banner")).toBeNull();
  });

  it("keeps the tab in the address, and History needs the audit permission", async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await ready();
    await user.click(screen.getByRole("tab", { name: "Used in" }));
    expect(router.state.location.search).toBe("?tab=used");
    expect(await screen.findByText("No preparations have consumed this lot.")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(router.state.location.search).toBe("?tab=history");
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledWith("Material", 45));
    cleanup();

    seedPermissions([PERMISSIONS.MATERIALS_MANAGE]);
    vi.mocked(AuditSearchService.getForEntity).mockClear();
    renderPage("/inventory/materials/45?tab=history");
    await ready();
    expect(screen.queryByRole("tab", { name: "History" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
    expect(AuditSearchService.getForEntity).not.toHaveBeenCalled();
  });

  it("shows the reason of a change and its time in UTC in the history", async () => {
    vi.mocked(AuditSearchService.getForEntity).mockResolvedValue([
      { id: 2, entityName: "Material", entityId: "45", action: "Update", previousValue: '{"Location":"Shelf A"}', newValue: '{"Location":"Shelf B"}', userId: 5, userName: "Mona Adel", timestamp: "2026-12-26T18:47:00Z", reason: "Shelf moved" },
      { id: 1, entityName: "Material", entityId: "45", action: "Create", previousValue: null, newValue: "{}", userId: 5, userName: "Mona Adel", timestamp: "2026-12-20T08:00:00Z", reason: null }
    ] as never);
    renderPage("/inventory/materials/45?tab=history");
    await ready();
    const [update, create] = (await screen.findByText("Shelf moved")).closest("ol")!.children;
    expect(within(update as HTMLElement).getByText("Reason:")).toBeTruthy();
    expect(within(update as HTMLElement).getByText("26 Dec 2026, 18:47:00 UTC")).toBeTruthy();
    expect(within(create as HTMLElement).queryByText("Reason:")).toBeNull();
  });

  it("releases a waiting lot with the facts shown, the typed password and a re-read [FS-INV-004]", async () => {
    const user = userEvent.setup();
    answer({ useStatus: "WaitingForRelease", approvalStatus: "PendingReview", hasCurrentCoa: false, approvedByName: null, approvedAt: null });
    renderPage();
    await ready();
    // One box names everything in the way.
    const box = screen.getByRole("alert");
    expect(box.textContent).toContain("Lot SUPPLIER-LOT-99 cannot be used yet");
    expect(within(box).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Waiting for release. Next: a second person releases or rejects it.",
      "No current Certificate of Analysis. Next: upload the certificate."
    ]);

    await user.click(screen.getByRole("button", { name: "Release or reject" }));
    const dialog = await screen.findByRole("dialog", { name: /Release Lot: Acetone AR/ });
    const shown = () => ["Manufacturer", "Expiry", "Quantity received", "Certificate of Analysis"].map(
      (label) => within(screen.getAllByRole("dialog").slice(-1)[0]).getByText(label, { selector: "dt" }).nextElementSibling?.textContent
    );
    expect(shown()).toEqual(["Merck", "01 Oct 2028", "1000 Milliliter", "Missing"]);
    await user.click(within(dialog).getByRole("radio", { name: "Approve" }));
    await user.click(within(dialog).getByRole("button", { name: "Continue to approve" }));
    await screen.findByRole("dialog", { name: /Approve material lot release/ });
    expect(shown()).toEqual(["Merck", "01 Oct 2028", "1000 Milliliter", "Missing"]);

    answer();
    await user.type(screen.getByLabelText(/Password/, { selector: "input" }), "test-password");
    await user.click(screen.getByRole("button", { name: "Sign and approve" }));
    await waitFor(() => expect(MaterialService.release).toHaveBeenCalledWith(45, { password: "test-password", approved: true, comment: null }, 3));
    await waitFor(() => expect(MaterialService.getById).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Release or reject" })).toBeNull());
  }, 20000);

  it.each(["Expired", "UsedUp"] as const)("still offers the decision for an undecided lot that is %s", async (useStatus) => {
    answer({ useStatus, approvalStatus: "PendingReview", approvedByName: null, approvedAt: null });
    renderPage();
    await ready();
    expect(screen.getByRole("button", { name: "Release or reject" })).toBeTruthy();
  });

  it("offers no release without the permission", async () => {
    seedPermissions([PERMISSIONS.MATERIALS_MANAGE]);
    answer({ useStatus: "WaitingForRelease", approvalStatus: "PendingReview" });
    renderPage();
    await ready();
    expect(screen.queryByRole("button", { name: "Release or reject" })).toBeNull();
  });

  it("asks before a chosen upload file is left behind", async () => {
    const user = userEvent.setup();
    const router = renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: "Upload Document" }));
    await user.upload(document.getElementById("doc-file-input") as HTMLInputElement, new File(["pdf"], "lot-coa.pdf", { type: "application/pdf" }));
    void router.navigate("/inventory/materials/46");
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(screen.getByText("lot-coa.pdf")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/inventory/materials/45");
  });

  it.each(["abc", "0"])("says there is no lot at the address %s without asking the server", async (bad) => {
    renderPage(`/inventory/materials/${bad}`);
    expect(await screen.findByText("There is no stock lot at this address.")).toBeTruthy();
    expect(MaterialService.getById).not.toHaveBeenCalled();
  });

  it.each([
    [404, "There is no stock lot at this address."],
    [403, "You do not have access to this lot."]
  ])("answers a %s with its own words and no actions", async (status, text) => {
    vi.mocked(MaterialService.getById).mockRejectedValue({ response: { status } });
    renderPage();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit material" })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("lists every blocker of a rejected and expired lot, without asking for a certificate", async () => {
    answer({ useStatus: "Rejected", approvalStatus: "Rejected", status: "Expired", hasCurrentCoa: false });
    renderPage();
    await ready();
    const box = screen.getByRole("alert");
    expect(box.textContent).toContain("Lot SUPPLIER-LOT-99 cannot be used");
    expect(within(box).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Rejected. Next: receive a replacement lot if more is needed.",
      "Expired on 01 Oct 2028. Next: receive a new lot."
    ]);
  });

  it("groups the facts, shows the signed comment and opens the current certificate", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    vi.stubGlobal("open", open);
    URL.createObjectURL = vi.fn(() => "blob:certificate");
    vi.mocked(MaterialService.getDocumentContent).mockResolvedValue(new Blob(["pdf"]) as never);
    answer({ approvalStatus: "Rejected", useStatus: "Rejected", decisionComment: "Seal was broken", currentCoaDocumentId: 9 });
    renderPage();
    await ready();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Identity", "Quantity and storage", "Release and certificate"
    ]);
    expect(factValue("Release")).toBe("Rejected");
    expect(factValue("Rejected by")).toMatch(/^Sara Head · 02 Oct 2026.*UTC/);
    expect(factValue("Decision comment")).toBe("Seal was broken");
    await user.click(screen.getByRole("button", { name: "Open certificate" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("blob:certificate", "_blank", "noopener,noreferrer"));
    expect(MaterialService.getDocumentContent).toHaveBeenCalledWith(9, 45);
    vi.unstubAllGlobals();
  });

  it("puts the way back above the title and keeps the last tab reachable on a narrow screen", async () => {
    const user = userEvent.setup();
    answer();
    renderPage();
    await ready();
    const back = screen.getByRole("link", { name: "Back to Materials Stock" });
    const title = screen.getByRole("heading", { level: 1 });
    expect(Boolean(back.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    // The tabs scroll instead of being cut off.
    expect(screen.getByRole("tablist").parentElement?.className).toContain("MuiTabs-scrollableX");
    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.getByRole("tab", { name: "History" }).getAttribute("aria-selected")).toBe("true");
  });

  it("offers no certificate link to someone who may not read documents", async () => {
    seedPermissions([PERMISSIONS.MATERIALS_RELEASE]);
    answer({ currentCoaDocumentId: 9 });
    renderPage();
    await ready();
    expect(screen.queryByRole("button", { name: "Open certificate" })).toBeNull();
  });

  it("warns before and inside the signature that a lot without a certificate stays unusable", async () => {
    const user = userEvent.setup();
    answer({ useStatus: "WaitingForRelease", approvalStatus: "PendingReview", hasCurrentCoa: false });
    renderPage();
    await ready();
    await user.click(screen.getByRole("button", { name: "Release or reject" }));
    const warning = /Even if you approve, the lot cannot be used until the certificate is uploaded/;
    const dialog = await screen.findByRole("dialog", { name: /Release Lot/ });
    expect(within(dialog).getByText(warning)).toBeTruthy();
    // A missing certificate never blocks the decision.
    await user.click(within(dialog).getByRole("radio", { name: "Approve" }));
    await user.click(within(dialog).getByRole("button", { name: "Continue to approve" }));
    const signature = await screen.findByRole("dialog", { name: /Approve material lot release/ });
    expect(within(signature).getByText(warning)).toBeTruthy();
    expect(within(signature).getByText("Received into stock by", { selector: "dt" }).nextElementSibling?.textContent).toContain("Ali Receiver");
    expect(within(signature).getByText("Stock ID · Lot", { selector: "dt" }).nextElementSibling?.textContent).toBe("STK-2026-00045 · SUPPLIER-LOT-99");
  }, 20000);

  it("offers Retry when the lot could not be loaded", async () => {
    const user = userEvent.setup();
    vi.mocked(MaterialService.getById).mockRejectedValueOnce(new Error("500")).mockResolvedValue(sample);
    renderPage();
    expect(await screen.findByText("The lot could not be loaded.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await ready();
    expect(screen.queryByText("The lot could not be loaded.")).toBeNull();
  });

  it.each([
    ["documents", "No documents have been uploaded for this lot.", () => vi.mocked(MaterialService.getDocuments)],
    ["used", "No preparations have consumed this lot.", () => vi.mocked(SolutionPreparationService.getByLot)],
    ["history", "No audit entries recorded", () => vi.mocked(AuditSearchService.getForEntity)]
  ])("never reads a failed load of %s as empty", async (tab, empty, service) => {
    const user = userEvent.setup();
    service().mockRejectedValueOnce(new Error("500"));
    renderPage(`/inventory/materials/45?tab=${tab}`);
    await ready();
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByText(empty, { exact: false })).toBeNull();
    await user.click(retry);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
    expect(service()).toHaveBeenCalledTimes(2);
  });
});
