import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import { DisposalPage } from "./DisposalPage";
import { DisposalRequestPage } from "./DisposalRequestPage";
import {
  disposalItem,
  disposalRequestDetail,
  disposalRequestSummary,
  refusal,
  renderRetention,
  retainedSummary
} from "./testFixtures";

const renderDisposal = (permissions: string[], userId?: number) =>
  renderRetention(
    <Routes>
      <Route path="/retention/disposal" element={<DisposalPage />} />
      <Route path="/retention/disposal/:requestId" element={<DisposalRequestPage />} />
    </Routes>,
    permissions,
    userId,
    "/retention/disposal?tab=requests"
  );

beforeEach(() => {
  vi.spyOn(laboratorySectionService, "getSections").mockResolvedValue([
    {
      sectionId: 2,
      sectionCode: "FP",
      sectionName: "Physicochemical",
      departmentId: 1,
      departmentCode: "QC",
      departmentName: "Quality Control"
    }
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("handles loading, error/retry, and empty states", async () => {
  const user = userEvent.setup();
  let calls = 0;
  let rejectFirst!: (err: unknown) => void;
  vi.spyOn(retentionService, "dueForDisposal").mockImplementation(() => {
    calls += 1;
    if (calls === 1) {
      return new Promise((_, reject) => {
        rejectFirst = reject;
      });
    }
    return Promise.resolve([]);
  });
  vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue({
    items: [],
    totalCount: 0,
    page: 1,
    pageSize: 25
  });

  renderRetention(<DisposalPage />, ["Retention.View"], 12, "/retention/disposal");
  expect(document.querySelector(".MuiSkeleton-root")).toBeTruthy();

  rejectFirst(refusal("Due list failed"));
  const dueSection = within(screen.getByRole("tabpanel", { name: "Due for disposal" }));
  await user.click(await dueSection.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No retained samples are due for disposal.")).toBeTruthy();
  await user.click(screen.getByRole("tab", { name: "Requests" }));
  expect(await screen.findByText("No disposal requests found.")).toBeTruthy();
});

it("shows due list error/Retry and PartialOutageBanner without empty state when due fails and requests succeed", async () => {
  vi.spyOn(retentionService, "dueForDisposal").mockRejectedValue(refusal("Due list service unavailable"));
  vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue({
    items: [disposalRequestSummary],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });

  renderRetention(<DisposalPage />, ["Retention.View"], 12, "/retention/disposal");

  expect(await screen.findByText(/Some data could not be loaded.*Due for disposal/i)).toBeTruthy();
  const dueSection = within(screen.getByRole("tabpanel", { name: "Due for disposal" }));
  expect(await dueSection.findByText("Due list service unavailable")).toBeTruthy();
  expect(dueSection.getByRole("button", { name: "Retry" })).toBeTruthy();
  expect(dueSection.queryByText("No retained samples are due for disposal.")).toBeNull();
});

it("blocks adding linked items, uses server signatureMeanings, shows wrong-password refusal, and enforces QA self-approval lock", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "dueForDisposal").mockResolvedValue([
    { ...retainedSummary, id: 12, number: "RS-2026-00012" }
  ]);
  vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue({
    items: [disposalRequestSummary],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });
  const serverDetail = {
    ...disposalRequestDetail,
    signatureMeanings: {
      DisposalRequested: "Server attestation: request disposal",
      DisposalApproved: "Server attestation: approve disposal"
    }
  };
  const getDetail = vi.spyOn(retentionService, "getDisposalRequest").mockResolvedValue(serverDetail);
  vi.spyOn(retentionService, "addDisposalItems").mockRejectedValue(
    refusal("Open record DEV-2026-0004 blocks disposal.")
  );
  const requestDisposal = vi
    .spyOn(retentionService, "requestDisposal")
    .mockRejectedValueOnce(refusal("Invalid password."))
    .mockResolvedValueOnce({
      ...serverDetail,
      summary: { ...disposalRequestSummary, status: "Requested", requestedByUserId: 12, version: 2 },
      signatures: [
        {
          id: 501,
          signer: "Sam Section",
          signedAtUtc: "2026-07-01T12:00:00Z",
          meaning: "DisposalRequested",
          meaningText: "Disposal requested",
          comment: "Retention expired"
        }
      ]
    });

  renderDisposal(["Retention.View", "Retention.Manage", "Retention.ApproveDisposal"], 12);

  await user.click(await screen.findByRole("link", { name: "DR-2026-0001" }));
  expect(await screen.findByRole("heading", { level: 1, name: "DR-2026-0001" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "RS-2026-00010" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 2, name: "Electronic signatures" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Add samples" }));
  const addDialog = within(await screen.findByRole("dialog"));
  await user.click(await addDialog.findByRole("checkbox", { name: "Select RS-2026-00012 for disposal" }));
  await user.click(addDialog.getByRole("button", { name: "Add selected to DR-2026-0001" }));
  expect((await addDialog.findByRole("alert")).textContent).toContain("DEV-2026-0004");
  await user.click(addDialog.getByRole("button", { name: "Cancel" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /discard/iu }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await user.type(screen.getByRole("textbox", { name: "Request reason" }), "Retention expired");
  await user.click(screen.getByRole("button", { name: "Sign disposal request" }));

  const sigDialog = within(await screen.findByRole("dialog"));
  expect(sigDialog.getByText("Server attestation: request disposal")).toBeTruthy();
  await user.type(sigDialog.getByLabelText(/^Password/i), "WrongPass");
  await user.click(sigDialog.getByRole("button", { name: /^Sign and (request|approve) \(/ }));
  expect(await sigDialog.findByText("Invalid password.")).toBeTruthy();

  getDetail.mockResolvedValue({
    ...serverDetail,
    summary: { ...disposalRequestSummary, status: "Requested", requestedByUserId: 12, version: 2 },
    signatures: [
      {
        id: 501,
        signer: "Sam Section",
        signedAtUtc: "2026-07-01T12:00:00Z",
        meaning: "DisposalRequested",
        meaningText: "Disposal requested",
        comment: "Retention expired"
      }
    ]
  });
  await user.type(sigDialog.getByLabelText(/^Password/i), "Secret123!");
  await user.click(sigDialog.getByRole("button", { name: /^Sign and (request|approve) \(/ }));

  expect(requestDisposal).toHaveBeenLastCalledWith(30, 1, {
    password: "Secret123!",
    reason: "Retention expired"
  });

  expect(await screen.findByText(/requester cannot approve this disposal request/i)).toBeTruthy();
  expect(screen.getByText("01 Jul 2026, 12:00:00 UTC")).toBeTruthy();
  expect(screen.getByText("Disposal requested")).toBeTruthy();
});

it("approves with focusCancel and server meaning, uses B1 scan flow for disposal, shows link refusal, and closes", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "dueForDisposal").mockResolvedValue([]);
  vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue({
    items: [{ ...disposalRequestSummary, status: "Requested", requestedByUserId: 12, version: 2 }],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });
  const requestedDetail = {
    summary: { ...disposalRequestSummary, status: "Requested" as const, requestedByUserId: 12, version: 2 },
    items: [
      disposalItem(),
      disposalItem({ retainedSampleId: 11, number: "RS-2026-00011" })
    ],
    signatures: [
      {
        id: 501,
        signer: "Sam Section",
        signedAtUtc: "2026-07-01T12:00:00Z",
        meaning: "DisposalRequested",
        meaningText: "Disposal requested",
        comment: "Routine"
      }
    ],
    signatureMeanings: {
      DisposalRequested: "Disposal requested",
      DisposalApproved: "Server attestation: approve disposal"
    }
  };
  const getDetail = vi.spyOn(retentionService, "getDisposalRequest").mockResolvedValue(requestedDetail);
  const approve = vi.spyOn(retentionService, "approveDisposal").mockResolvedValue({
    ...requestedDetail,
    summary: { ...disposalRequestSummary, status: "Approved", requestedByUserId: 12, approvedByUserId: 99, version: 3 },
    items: [
      requestedDetail.items[0],
      { ...requestedDetail.items[1], removedReason: "Hold for stability review" }
    ]
  });
  const resolveScan = vi
    .spyOn(retentionService, "resolveScan")
    .mockResolvedValueOnce({
      entityType: "StorageLocation",
      id: 2,
      code: "BX-01",
      displayName: "BX-01 — Box A",
      status: "Active",
      usable: true,
      blockedReason: null,
      navigationTarget: "/retention/locations"
    })
    .mockResolvedValueOnce({
      entityType: "RetainedSample",
      id: 10,
      code: "RS-2026-00010",
      displayName: "Paracetamol 500 mg",
      status: "DisposalRequested",
      usable: false,
      blockedReason: "Disposal requested.",
      navigationTarget: "/retention/samples?id=10"
    });
  const disposeItem = vi
    .spyOn(retentionService, "disposeItem")
    .mockRejectedValueOnce(refusal("Open record DEV-2026-0009 blocks disposal."))
    .mockResolvedValueOnce({
      ...requestedDetail,
      summary: { ...disposalRequestSummary, status: "Closed", requestedByUserId: 12, approvedByUserId: 99, version: 4 },
      items: [
        disposalItem({ disposedAtUtc: "2026-07-01T15:00:00Z", disposedByUserId: 99, method: "Incineration" }),
        { ...requestedDetail.items[1], removedReason: "Hold for stability review" }
      ]
    });

  renderDisposal(["Retention.View", "Retention.ApproveDisposal", "Retention.Move"], 99);

  await user.click(await screen.findByRole("link", { name: "DR-2026-0001" }));
  await user.click(await screen.findByRole("checkbox", { name: "Mark RS-2026-00011 for removal at approval" }));
  await user.type(screen.getByRole("textbox", { name: /Removal reason for RS-2026-00011/i }), "Hold for stability review");
  await user.type(screen.getByRole("textbox", { name: "Approval reason" }), "QA verified");
  await user.click(screen.getByRole("button", { name: /^Approve disposal/u }));

  const sigDialog = within(await screen.findByRole("dialog"));
  expect(sigDialog.getByText("Server attestation: approve disposal")).toBeTruthy();
  const sigCancel = sigDialog.getByRole("button", { name: "Cancel" });
  expect(document.activeElement).toBe(sigCancel);
  // Enter when Cancel has focus closes instead of signing
  await user.keyboard("{Enter}");
  expect(approve).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await user.click(screen.getByRole("button", { name: /^Approve disposal/u }));
  const sigDialog2 = within(await screen.findByRole("dialog"));
  getDetail.mockResolvedValue({
    ...requestedDetail,
    summary: { ...disposalRequestSummary, status: "Approved", requestedByUserId: 12, approvedByUserId: 99, version: 3 },
    items: [
      requestedDetail.items[0],
      { ...requestedDetail.items[1], removedReason: "Hold for stability review" }
    ]
  });
  await user.type(sigDialog2.getByLabelText(/^Password/i), "QaPass123!");
  await user.click(sigDialog2.getByRole("button", { name: /^Sign and (request|approve) \(/ }));

  expect(approve).toHaveBeenCalledWith(30, 2, {
    password: "QaPass123!",
    reason: "QA verified",
    removals: [{ retainedSampleId: 11, reason: "Hold for stability review" }]
  });


  await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
  const disposeDialog = within(await screen.findByRole("dialog"));
  await waitFor(() =>
    expect(document.activeElement).toBe(disposeDialog.getByRole("textbox", { name: "Scan retained sample label" }))
  );

  // Wrong label type in scan shows specific message
  const scanInput = disposeDialog.getByRole("textbox", { name: "Scan retained sample label" });
  await user.type(scanInput, "LOC:BX-01{Enter}");
  expect(await disposeDialog.findByText("Scan a retained sample label.")).toBeTruthy();
  expect(disposeItem).not.toHaveBeenCalled();

  // Valid scan with trailing Enter resolves sample without submitting form
  await user.type(scanInput, "RS:RS-2026-00010{Enter}");
  expect(await disposeDialog.findByText("Resolved: RS-2026-00010 — Paracetamol 500 mg")).toBeTruthy();
  expect(resolveScan).toHaveBeenLastCalledWith("RS:RS-2026-00010", expect.any(AbortSignal));
  expect(disposeItem).not.toHaveBeenCalled();

  const methodInput = disposeDialog.getByRole("textbox", { name: "Disposal method" });
  await user.type(methodInput, "Incineration{Enter}");
  // Destructive dialog suppresses Enter submit
  expect(disposeItem).not.toHaveBeenCalled();

  await user.click(disposeDialog.getByRole("button", { name: "Dispose sample" }));
  expect(await disposeDialog.findByText("Open record DEV-2026-0009 blocks disposal.")).toBeTruthy();

  await user.click(disposeDialog.getByRole("button", { name: "Dispose sample" }));
  expect(disposeItem).toHaveBeenLastCalledWith(30, 3, {
    method: "Incineration",
    scan: "RS:RS-2026-00010",
    retainedSampleId: null
  });

  expect(await screen.findByText(/the request is closed/i)).toBeTruthy();
});

it("supports list-pick fallback in dispose dialog, aborts superseded/unmounted scans, removes draft item, and cancels request", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "dueForDisposal").mockResolvedValue([]);
  vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue({
    items: [disposalRequestSummary],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });
  const getDetail = vi.spyOn(retentionService, "getDisposalRequest").mockResolvedValue(disposalRequestDetail);
  const removeItem = vi.spyOn(retentionService, "removeDisposalItem").mockResolvedValue({
    ...disposalRequestDetail,
    items: [],
    summary: { ...disposalRequestSummary, version: 2 }
  });
  const cancelDisposal = vi.spyOn(retentionService, "cancelDisposal").mockResolvedValue({
    ...disposalRequestDetail,
    summary: { ...disposalRequestSummary, status: "Cancelled", version: 3 }
  });

  const { unmount } = renderDisposal(["Retention.View", "Retention.Manage", "Retention.Move"], 12);

  // Remove draft item via ConfirmationDialog
  await user.click(await screen.findByRole("link", { name: "DR-2026-0001" }));
  await user.click(await screen.findByRole("button", { name: "Row actions for 10" }));
  await user.click(await screen.findByText("Remove item"));
  const confirmRemove = within(await screen.findByRole("alertdialog"));
  expect(document.activeElement).toBe(confirmRemove.getByRole("button", { name: "Cancel" }));
  await user.click(confirmRemove.getByRole("button", { name: "Confirm" }));
  expect(removeItem).toHaveBeenCalledWith(30, 1, 10);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

  // Cancel disposal request: Cancel has focus and Enter does not submit
  await user.click(screen.getByRole("button", { name: "Cancel request" }));
  const cancelDialog = within(await screen.findByRole("dialog"));
  expect(document.activeElement).toBe(cancelDialog.getByRole("button", { name: "Cancel" }));
  await user.type(cancelDialog.getByRole("textbox", { name: /Reason/i }), "Batch placed on hold{Enter}");
  expect(cancelDisposal).not.toHaveBeenCalled();
  // The page reads the request again after the write: that read finds it approved.
  getDetail.mockResolvedValue({
    ...disposalRequestDetail,
    summary: { ...disposalRequestSummary, status: "Approved", version: 4 }
  });
  const disposeItem = vi.spyOn(retentionService, "disposeItem").mockResolvedValue({
    ...disposalRequestDetail,
    summary: { ...disposalRequestSummary, status: "Approved", version: 5 }
  });
  const capturedSignals: AbortSignal[] = [];
  vi.spyOn(retentionService, "resolveScan").mockImplementation((_val, signal) => {
    if (signal) capturedSignals.push(signal);
    return new Promise(() => {});
  });

  await user.click(cancelDialog.getByRole("button", { name: "Cancel request" }));
  expect(cancelDisposal).toHaveBeenCalledWith(30, 1, "Batch placed on hold");

  // Approved request: list-pick fallback + AbortSignal cancellation on superseded scan & unmount
  await user.click(await screen.findByRole("button", { name: /^Dispose samples/u }));
  const disposeDialog = within(await screen.findByRole("dialog"));

  // List-pick fallback submits retainedSampleId without scan
  await user.selectOptions(disposeDialog.getByRole("combobox", { name: "Or select approved sample" }), "10");
  await user.type(disposeDialog.getByRole("textbox", { name: "Disposal method" }), "Autoclave");
  await user.click(disposeDialog.getByRole("button", { name: "Dispose sample" }));
  expect(disposeItem).toHaveBeenCalledWith(30, 4, {
    method: "Autoclave",
    scan: null,
    retainedSampleId: 10
  });

  // The window stays open while samples are left; close and reopen it
  expect(await disposeDialog.findByText(/recorded as disposed/u)).toBeTruthy();
  await user.click(disposeDialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // Reopen and verify superseded + unmount abort
  await user.click(screen.getByRole("button", { name: /^Dispose samples/u }));
  const dialog2 = within(await screen.findByRole("dialog"));
  const scanInput2 = dialog2.getByRole("textbox", { name: "Scan retained sample label" });
  await user.type(scanInput2, "RS-1{Enter}");
  expect(scanInput2.getAttribute("aria-busy")).toBe("true");
  expect(dialog2.getByLabelText("Resolving scanned label")).toBeTruthy();

  await user.type(scanInput2, "RS-2{Enter}");
  await waitFor(() => expect(capturedSignals.length).toBe(2));
  expect(capturedSignals[0].aborted).toBe(true);
  expect(capturedSignals[1].aborted).toBe(false);

  unmount();
  expect(capturedSignals[1].aborted).toBe(true);
});

it("keeps every due-list column from 77f09ddc sortable, including Sample and Batch, and opens saved views with removed columns", async () => {
  const user = userEvent.setup();
  const { tableViewService } = await import("../../components/lab/table/services/tableViewService");
  vi.spyOn(tableViewService, "list").mockResolvedValue([
    {
      id: 7,
      tableKey: "retention.due",
      name: "Legacy view",
      scope: "Personal",
      sectionId: null,
      sectionName: null,
      isMine: true,
      isDefault: true,
      ownerName: "Sam Section",
      canEdit: true,
      stateJson: JSON.stringify({
        v: 1,
        filters: {},
        search: "",
        sort: null,
        pageSize: 25,
        columns: ["number", "removedLegacyCol", "sampleReferenceNumber", "itemName", "batchNumber", "retentionEndDate", "status"],
        density: "comfortable"
      })
    }
  ]);
  vi.spyOn(retentionService, "dueForDisposal").mockResolvedValue([
    { ...retainedSummary, id: 1, number: "RS-2026-00001", sampleReferenceNumber: "S-900", itemName: "Alpha", batchNumber: "B-200" },
    { ...retainedSummary, id: 2, number: "RS-2026-00002", sampleReferenceNumber: "S-100", itemName: "Zulu", batchNumber: "B-100" }
  ]);
  vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue({ items: [], totalCount: 0, page: 1, pageSize: 25 });

  renderRetention(<DisposalPage />, ["Retention.View", "Retention.Manage"], 12, "/retention/disposal");
  const table = within(await screen.findByRole("table", { name: "Due for disposal" }));
  await waitFor(() => expect(table.getByRole("columnheader", { name: "Sample" })).toBeTruthy());
  expect(table.getByRole("columnheader", { name: "Batch" })).toBeTruthy();

  await user.click(table.getByRole("button", { name: "Sample" }));
  const sampleRows = table.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
  expect(sampleRows[0]).toContain("S-100");
  expect(sampleRows[1]).toContain("S-900");

  await user.click(table.getByRole("button", { name: "Batch" }));
  const batchRows = table.getAllByRole("row").slice(1).map((r) => r.textContent ?? "");
  expect(batchRows[0]).toContain("B-100");
  expect(batchRows[1]).toContain("B-200");
});
