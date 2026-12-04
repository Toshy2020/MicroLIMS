import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import { DisposalPage } from "./DisposalPage";
import {
  disposalRequestDetail,
  disposalRequestSummary,
  refusal,
  renderRetention,
  retainedSummary
} from "./testFixtures";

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

  renderRetention(<DisposalPage />, ["Retention.View"]);
  expect(document.querySelector(".MuiSkeleton-root")).toBeTruthy();

  rejectFirst(refusal("Due list failed"));
  const dueSection = within(screen.getByRole("region", { name: "Due for disposal" }));
  await user.click(await dueSection.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No retained samples are due for disposal.")).toBeTruthy();
  expect(screen.getByText("No disposal requests found.")).toBeTruthy();
});

it("shows due list error/Retry and PartialOutageBanner without empty state when due fails and requests succeed", async () => {
  vi.spyOn(retentionService, "dueForDisposal").mockRejectedValue(refusal("Due list service unavailable"));
  vi.spyOn(retentionService, "listDisposalRequests").mockResolvedValue({
    items: [disposalRequestSummary],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });

  renderRetention(<DisposalPage />, ["Retention.View"]);

  expect(await screen.findByText(/Some data could not be loaded.*Due for disposal/i)).toBeTruthy();
  const dueSection = within(screen.getByRole("region", { name: "Due for disposal" }));
  expect(await dueSection.findByText("Due list service unavailable")).toBeTruthy();
  expect(dueSection.getByRole("button", { name: "Retry" })).toBeTruthy();
  expect(dueSection.queryByText("No retained samples are due for disposal.")).toBeNull();
});

it("blocks adding linked items, uses server signatureMeanings, shows wrong-password refusal, and enforces QA self-approval lock", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "dueForDisposal").mockResolvedValue([retainedSummary]);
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

  renderRetention(<DisposalPage />, ["Retention.View", "Retention.Manage", "Retention.ApproveDisposal"], 12);

  await user.click(await screen.findByRole("button", { name: "DR-2026-0001" }));
  const detailRegion = within(await screen.findByRole("region", { name: "Disposal request details" }));
  expect(await detailRegion.findByText("RS-2026-00010")).toBeTruthy();

  // Sequential heading levels: h1 (PageHeader) -> h2 (SectionTitle) -> h3 (DR number) -> h4 (Signatures)
  expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
  expect(detailRegion.getByRole("heading", { level: 2, name: "Disposal request details" })).toBeTruthy();
  expect(detailRegion.getByRole("heading", { level: 3, name: "DR-2026-0001" })).toBeTruthy();
  expect(detailRegion.getByRole("heading", { level: 4, name: "Electronic signatures" })).toBeTruthy();

  await user.click(screen.getByRole("checkbox", { name: "Select RS-2026-00010 for disposal" }));
  await user.click(screen.getByRole("button", { name: "Add selected to DR-2026-0001" }));
  expect((await screen.findByRole("alert")).textContent).toContain("DEV-2026-0004");

  await user.type(screen.getByRole("textbox", { name: "Request reason" }), "Retention expired");
  await user.click(screen.getByRole("button", { name: "Sign disposal request" }));

  const sigDialog = within(await screen.findByRole("dialog"));
  expect(sigDialog.getByText("Server attestation: request disposal")).toBeTruthy();
  await user.type(sigDialog.getByLabelText(/Password/i), "WrongPass");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));
  expect(await sigDialog.findByText("Invalid password.")).toBeTruthy();

  await user.type(sigDialog.getByLabelText(/Password/i), "Secret123!");
  await user.click(sigDialog.getByRole("button", { name: "Sign" }));

  expect(requestDisposal).toHaveBeenLastCalledWith(30, 1, {
    password: "Secret123!",
    reason: "Retention expired"
  });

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
  await user.click(screen.getByRole("button", { name: "DR-2026-0001" }));
  expect(await screen.findByText(/requester cannot approve this disposal request/i)).toBeTruthy();
  expect(screen.getByText("2026-07-01 12:00:00 UTC")).toBeTruthy();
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
      {
        retainedSampleId: 10,
        number: "RS-2026-00010",
        removedReason: null,
        disposedAtUtc: null,
        disposedByUserId: null,
        method: null
      },
      {
        retainedSampleId: 11,
        number: "RS-2026-00011",
        removedReason: null,
        disposedAtUtc: null,
        disposedByUserId: null,
        method: null
      }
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
        {
          retainedSampleId: 10,
          number: "RS-2026-00010",
          removedReason: null,
          disposedAtUtc: "2026-07-01T15:00:00Z",
          disposedByUserId: 99,
          method: "Incineration"
        },
        { ...requestedDetail.items[1], removedReason: "Hold for stability review" }
      ]
    });

  renderRetention(<DisposalPage />, ["Retention.View", "Retention.ApproveDisposal", "Retention.Move"], 99);

  await user.click(await screen.findByRole("button", { name: "DR-2026-0001" }));
  await user.click(await screen.findByRole("checkbox", { name: "Mark RS-2026-00011 for removal at approval" }));
  await user.type(screen.getByRole("textbox", { name: /Removal reason for RS-2026-00011/i }), "Hold for stability review");
  await user.type(screen.getByRole("textbox", { name: "Approval reason" }), "QA verified");
  await user.click(screen.getByRole("button", { name: "Approve disposal" }));

  const sigDialog = within(await screen.findByRole("dialog"));
  expect(sigDialog.getByText("Server attestation: approve disposal")).toBeTruthy();
  const sigCancel = sigDialog.getByRole("button", { name: "Cancel" });
  expect(document.activeElement).toBe(sigCancel);
  // Enter when Cancel has focus closes instead of signing
  await user.keyboard("{Enter}");
  expect(approve).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await user.click(screen.getByRole("button", { name: "Approve disposal" }));
  const sigDialog2 = within(await screen.findByRole("dialog"));
  await user.type(sigDialog2.getByLabelText(/Password/i), "QaPass123!");
  await user.click(sigDialog2.getByRole("button", { name: "Sign" }));

  expect(approve).toHaveBeenCalledWith(30, 2, {
    password: "QaPass123!",
    reason: "QA verified",
    removals: [{ retainedSampleId: 11, reason: "Hold for stability review" }]
  });

  getDetail.mockResolvedValue({
    ...requestedDetail,
    summary: { ...disposalRequestSummary, status: "Approved", requestedByUserId: 12, approvedByUserId: 99, version: 3 },
    items: [
      requestedDetail.items[0],
      { ...requestedDetail.items[1], removedReason: "Hold for stability review" }
    ]
  });
  await user.click(screen.getByRole("button", { name: "DR-2026-0001" }));

  await user.click(await screen.findByRole("button", { name: "Dispose by scan" }));
  const disposeDialog = within(await screen.findByRole("dialog"));
  expect(document.activeElement).toBe(disposeDialog.getByRole("button", { name: "Cancel" }));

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

  await user.click(disposeDialog.getByRole("button", { name: "Dispose by scan" }));
  expect(await disposeDialog.findByText("Open record DEV-2026-0009 blocks disposal.")).toBeTruthy();

  await user.click(disposeDialog.getByRole("button", { name: "Dispose by scan" }));
  expect(disposeItem).toHaveBeenLastCalledWith(30, 3, {
    method: "Incineration",
    scan: "RS:RS-2026-00010",
    retainedSampleId: null
  });

  getDetail.mockResolvedValue({
    ...requestedDetail,
    summary: { ...disposalRequestSummary, status: "Closed", requestedByUserId: 12, approvedByUserId: 99, version: 4 },
    items: [
      {
        retainedSampleId: 10,
        number: "RS-2026-00010",
        removedReason: null,
        disposedAtUtc: "2026-07-01T15:00:00Z",
        disposedByUserId: 99,
        method: "Incineration"
      }
    ]
  });
  await user.click(screen.getByRole("button", { name: "DR-2026-0001" }));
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

  const { unmount } = renderRetention(
    <DisposalPage />,
    ["Retention.View", "Retention.Manage", "Retention.Move"],
    12
  );

  // Remove draft item via ConfirmationDialog
  await user.click(await screen.findByRole("button", { name: "DR-2026-0001" }));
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
  await user.click(cancelDialog.getByRole("button", { name: "Cancel request" }));
  expect(cancelDisposal).toHaveBeenCalledWith(30, 1, "Batch placed on hold");

  // Approved request: list-pick fallback + AbortSignal cancellation on superseded scan & unmount
  getDetail.mockResolvedValue({
    ...disposalRequestDetail,
    summary: { ...disposalRequestSummary, status: "Approved", version: 4 }
  });
  const disposeItem = vi.spyOn(retentionService, "disposeItem").mockResolvedValue({
    ...disposalRequestDetail,
    summary: { ...disposalRequestSummary, status: "Closed", version: 5 }
  });
  const capturedSignals: AbortSignal[] = [];
  vi.spyOn(retentionService, "resolveScan").mockImplementation((_val, signal) => {
    if (signal) capturedSignals.push(signal);
    return new Promise(() => {});
  });

  await user.click(screen.getByRole("button", { name: "DR-2026-0001" }));
  await user.click(await screen.findByRole("button", { name: "Dispose by scan" }));
  const disposeDialog = within(await screen.findByRole("dialog"));

  // List-pick fallback submits retainedSampleId without scan
  await user.selectOptions(disposeDialog.getByRole("combobox", { name: "Or select approved sample" }), "10");
  await user.type(disposeDialog.getByRole("textbox", { name: "Disposal method" }), "Autoclave");
  await user.click(disposeDialog.getByRole("button", { name: "Dispose by scan" }));
  expect(disposeItem).toHaveBeenCalledWith(30, 4, {
    method: "Autoclave",
    scan: null,
    retainedSampleId: 10
  });

  // Reopen and verify superseded + unmount abort
  await user.click(screen.getByRole("button", { name: "Dispose by scan" }));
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
