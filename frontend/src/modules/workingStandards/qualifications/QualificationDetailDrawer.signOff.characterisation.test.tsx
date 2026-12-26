import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { resetUiStateCache } from "../../../hooks/useUiState";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { WorkingStandardQualificationDto, WorkingStandardQualificationStatus } from "../types";
import { QualificationDetailDrawer } from "./QualificationDetailDrawer";

interface CapturedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: Record<string, unknown>;
  body: unknown;
}

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification."
  }))
}));

// A signing window is named by its heading and the step; return-to-draft by the step alone.
const named = (title: string) => new RegExp(`^(Electronic signature\\s*)?${title}$`);

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  resetUiStateCache();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeQualification(
  id: number,
  status: WorkingStandardQualificationStatus,
  over: Partial<WorkingStandardQualificationDto> = {}
): WorkingStandardQualificationDto {
  // Recorded signatures, as the server returns them: one per workflow step the status has passed.
  const preparedSignature = {
    printedName: "Analyst One", username: "analyst.one", role: "Analyst", meaning: "ResultRecorded",
    meaningText: "Result recorded", signedAt: "2026-12-02T09:00:00Z", comment: null
  };
  const reviewedSignature = {
    printedName: over.reviewedByUserName ?? "Reviewer One", username: "reviewer.one", role: "Reviewer", meaning: "Reviewed",
    meaningText: "I have reviewed the test data and confirm it is complete and accurate.",
    signedAt: "2026-12-03T10:00:00Z", comment: null
  };
  const recorded = status === "Draft" ? [] : status === "Reviewed" ? [preparedSignature, reviewedSignature] : [preparedSignature];
  return {
    id,
    version: 19,
    code: `WSQ-${id}`,
    kind: "Initial",
    status,
    sectionId: 10,
    workingStandardMaterialId: null,
    workingStandardCode: null,
    materialMasterEntryId: 50,
    materialMasterCode: "MM-50",
    materialMasterName: "Paracetamol Reference",
    sourceSampleId: 400,
    sourceSampleReference: "RM-400",
    sourceMaterialName: "Paracetamol API",
    sourceBatchNumber: "B-400",
    quantityGrams: 25,
    location: "Cabinet A",
    moisturePercent: 0.25,
    replicateAssayPercents: [99.8, 100.1],
    meanAssayPercent: 99.95,
    rsdPercent: 0.21,
    potencyPercent: 99.7,
    passed: true,
    failureReasons: null,
    createdByUserName: "Analyst One",
    createdAt: "2026-12-01T08:00:00Z",
    preparedByUserName: "Analyst One",
    preparedAt: "2026-12-02T09:00:00Z",
    reviewedByUserName: status === "Reviewed" ? "Reviewer One" : null,
    reviewedAt: status === "Reviewed" ? "2026-12-03T10:00:00Z" : null,
    approvedByUserName: null,
    approvedAt: null,
    rejectedByUserName: null,
    rejectedAt: null,
    rejectReason: null,
    returnReason: null,
    run: null,
    documents: [],
    runEvidenceIds: [],
    signatures: recorded,
    ...(status === "Draft" ? { preparedByUserName: null, preparedAt: null } : {}),
    ...over
  };
}

const STANDARD_HEADERS = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: "Bearer h.e30=.s"
};

interface MountOptions {
  qualification: WorkingStandardQualificationDto;
  permissions?: string[];
}

function mountDrawer({
  qualification,
  permissions = [PERMISSIONS.SAMPLES_REVIEW, PERMISSIONS.SAMPLES_APPROVE]
}: MountOptions) {
  const getUrls: string[] = [];
  const requests: CapturedRequest[] = [];
  const writes: Array<(status: number, body?: object) => void> = [];
  const onUpdated = vi.fn();
  const onClose = vi.fn();

  apiClient.defaults.adapter = (config) => {
    const reply = (status: number, data: object): AxiosResponse => ({
      config,
      data,
      status,
      statusText: String(status),
      headers: new AxiosHeaders()
    });
    const url = config.url ?? "";
    if (config.method === "get") {
      getUrls.push(url);
      if (url === `/working-standards/qualifications/${qualification.id}`) {
        return Promise.resolve(reply(200, { data: qualification }));
      }
      return Promise.reject(
        new AxiosError(`Unexpected GET ${url}`, undefined, config, undefined, reply(404, {}))
      );
    }
    requests.push({
      method: config.method,
      url,
      headers: { ...config.headers.toJSON() },
      body: config.data ? JSON.parse(String(config.data)) : undefined
    });
    return new Promise((resolve, reject) => {
      writes.push((status, body = {}) => {
        const response = reply(status, body);
        if (status < 400) resolve(response);
        else reject(new AxiosError("Request failed", undefined, config, undefined, response));
      });
    });
  };

  signInForTest(12);
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Nadia Head");
  localStorage.setItem("microlims_role", "SectionHead");
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));

  const user = vi.isFakeTimers()
    ? userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    : userEvent.setup();

  render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <QualificationDetailDrawer
            open
            qualificationId={qualification.id}
            onClose={onClose}
            onUpdated={onUpdated}
          />
          <Toaster />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );

  return { user, getUrls, requests, writes, onUpdated, onClose };
}

function useRefusalClock() {
  vi.useFakeTimers();
  vi.stubGlobal("jest", { advanceTimersByTime: vi.advanceTimersByTime });
}

async function advancePastDismissal() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
}

const GATE_CASES = [
  {
    status: "Assayed" as const,
    id: 301,
    permissions: [PERMISSIONS.SAMPLES_REVIEW],
    expectedVisible: ["Review", "Return to Draft", "Reject"],
    expectedHidden: ["Approve"]
  },
  {
    status: "Assayed" as const,
    id: 302,
    permissions: [PERMISSIONS.SAMPLES_APPROVE],
    expectedVisible: [],
    expectedHidden: ["Review", "Return to Draft", "Reject", "Approve"]
  },
  {
    status: "Reviewed" as const,
    id: 303,
    permissions: [PERMISSIONS.SAMPLES_APPROVE],
    expectedVisible: ["Approve", "Reject"],
    expectedHidden: ["Review", "Return to Draft"]
  },
  {
    status: "Reviewed" as const,
    id: 304,
    permissions: [PERMISSIONS.SAMPLES_REVIEW],
    expectedVisible: [],
    expectedHidden: ["Review", "Return to Draft", "Reject", "Approve"]
  },
  {
    status: "Draft" as const,
    id: 305,
    permissions: [PERMISSIONS.SAMPLES_REVIEW, PERMISSIONS.SAMPLES_APPROVE],
    expectedVisible: [],
    expectedHidden: ["Review", "Return to Draft", "Reject", "Approve"]
  }
];

interface SignOffCase {
  action: string;
  id: number;
  initialStatus: WorkingStandardQualificationStatus;
  triggerButton: string;
  dialogTitle: string;
  confirmLabel: string;
  meaning: string;
  signed: boolean;
  reasonInput: string | undefined;
  commentInput: string | undefined;
  expectedUrl: string;
  expectedBody: Record<string, unknown>;
  serverReturn: Partial<WorkingStandardQualificationDto> & { status: WorkingStandardQualificationStatus };
  expectedStatusBadge: string;
  expectedDrawerText: string;
}

const SIGNED_SIGN_OFF_CASES: SignOffCase[] = [
  {
    action: "review",
    id: 311,
    initialStatus: "Assayed",
    triggerButton: "Review",
    dialogTitle: "Review Qualification WSQ-311",
    confirmLabel: "Sign & Review",
    meaning: "I have reviewed the test data and confirm it is complete and accurate.",
    signed: true,
    reasonInput: undefined,
    commentInput: "  Verified peaks  ",
    expectedUrl: "/working-standards/qualifications/311/review",
    expectedBody: { password: "ws-pass", comment: "Verified peaks" },
    serverReturn: {
      status: "Reviewed",
      reviewedByUserName: "Nadia Head",
      reviewedAt: "2026-12-10T10:00:00Z"
    },
    expectedStatusBadge: "Reviewed",
    expectedDrawerText: "Nadia Head"
  },
  {
    action: "approve",
    id: 312,
    initialStatus: "Reviewed",
    triggerButton: "Approve",
    dialogTitle: "Approve Qualification WSQ-312",
    confirmLabel: "Sign & Approve",
    meaning:
      "I approve this working standard qualification and release the standard for analytical testing.",
    signed: true,
    reasonInput: undefined,
    commentInput: "   ",
    expectedUrl: "/working-standards/qualifications/312/approve",
    expectedBody: { password: "ws-pass" },
    serverReturn: {
      status: "Approved",
      approvedByUserName: "Nadia Head",
      approvedAt: "2026-12-10T11:00:00Z",
      workingStandardCode: "WS-26-009"
    },
    expectedStatusBadge: "Approved",
    expectedDrawerText: "WS-26-009"
  },
  {
    action: "rejectReview",
    id: 313,
    initialStatus: "Assayed",
    triggerButton: "Reject",
    dialogTitle: "Reject Qualification WSQ-313",
    confirmLabel: "Sign & Reject",
    meaning: "I reject this working standard qualification.",
    signed: true,
    reasonInput: "  Failed RSD  ",
    commentInput: undefined,
    expectedUrl: "/working-standards/qualifications/313/reject-review",
    expectedBody: { password: "ws-pass", reason: "Failed RSD" },
    serverReturn: {
      status: "Rejected",
      rejectedByUserName: "Nadia Head",
      rejectedAt: "2026-12-10T12:00:00Z",
      rejectReason: "Failed RSD"
    },
    expectedStatusBadge: "Rejected",
    expectedDrawerText: "Failed RSD"
  },
  {
    action: "rejectApproval",
    id: 314,
    initialStatus: "Reviewed",
    triggerButton: "Reject",
    dialogTitle: "Reject Qualification WSQ-314",
    confirmLabel: "Sign & Reject",
    meaning: "I reject this working standard qualification.",
    signed: true,
    reasonInput: "  Out of spec  ",
    commentInput: undefined,
    expectedUrl: "/working-standards/qualifications/314/reject-approval",
    expectedBody: { password: "ws-pass", reason: "Out of spec" },
    serverReturn: {
      status: "Rejected",
      rejectedByUserName: "Nadia Head",
      rejectedAt: "2026-12-10T13:00:00Z",
      rejectReason: "Out of spec"
    },
    expectedStatusBadge: "Rejected",
    expectedDrawerText: "Out of spec"
  }
];

const RETURN_SIGN_OFF_CASE: SignOffCase = {
  action: "returnQualification",
  id: 315,
  initialStatus: "Assayed",
  triggerButton: "Return to Draft",
  dialogTitle: "Return Qualification WSQ-315",
  confirmLabel: "Return to Draft",
  meaning: "Return qualification to Draft status for correction. Please provide a reason.",
  signed: false,
  reasonInput: "  Missing report  ",
  commentInput: undefined,
  expectedUrl: "/working-standards/qualifications/315/return",
  expectedBody: { reason: "Missing report" },
  serverReturn: {
    status: "Draft",
    returnReason: "Missing report",
    preparedByUserName: null,
    preparedAt: null
  },
  expectedStatusBadge: "Draft",
  expectedDrawerText: "Missing report"
};

async function runSignOffCase(c: SignOffCase) {
  const base = makeQualification(c.id, c.initialStatus);
  const { user, getUrls, requests, writes, onUpdated } = mountDrawer({ qualification: base });
  expect(await screen.findByText(`WSQ-${c.id}`)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: c.triggerButton }));

  const dialogEl = await screen.findByRole("dialog", { name: named(c.dialogTitle) });
  const dialog = within(dialogEl);

  if (c.signed) {
    // The sentence is the server's, the same one history shows.
    expect(await dialog.findByText(c.meaning)).toBeTruthy();
  } else {
    expect(dialog.getByText(c.meaning).closest('[role="alert"]')).toBeTruthy();
  }
  expect(getUrls).toEqual([`/working-standards/qualifications/${c.id}`]);

  // Signer identity shows the full name and the readable role.
  expect(dialog.getByText("Nadia Head")).toBeTruthy();
  expect(dialog.getByText("Section Head")).toBeTruthy();

  if (c.reasonInput !== undefined) {
    await user.type(dialog.getByLabelText(/^Reason \/ Justification/), c.reasonInput);
  }
  if (c.commentInput !== undefined) {
    await user.type(dialog.getByLabelText(/^Comment \(optional\)/), c.commentInput);
  }
  if (c.signed) {
    await user.type(dialog.getByLabelText(/^Password/), "ws-pass");
  } else {
    expect(dialog.queryByLabelText(/^Password/)).toBeNull();
  }

  await user.click(dialog.getByRole("button", { name: c.confirmLabel }));
  await waitFor(() => expect(requests).toHaveLength(1));

  expect(requests[0]).toStrictEqual({
    method: "post",
    url: c.expectedUrl,
    headers: STANDARD_HEADERS,
    body: c.expectedBody
  });
  // GMP RISK (pinned): missing If-Match header despite qualification dto.version=19.
  expect(requests[0].headers["If-Match"]).toBeUndefined();

  // Pending state: no optimistic update, dialog stays open, the submit and Cancel buttons disabled.
  expect(screen.getByRole("dialog", { name: named(c.dialogTitle) })).toBeTruthy();
  expect(dialog.getByRole("button", { name: c.signed ? "Signing..." : "Processing..." })).toHaveProperty("disabled", true);
  expect(dialog.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
  expect(onUpdated).not.toHaveBeenCalled();
  expect(screen.getByText(c.initialStatus)).toBeTruthy();

  const serverDto = makeQualification(c.id, c.serverReturn.status, c.serverReturn);
  writes[0](200, { data: serverDto });

  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: named(c.dialogTitle) })).toBeNull()
  );
  expect(onUpdated).toHaveBeenCalledTimes(1);
  expect(onUpdated).toHaveBeenCalledWith(serverDto);
  expect(await screen.findByText(c.expectedStatusBadge)).toBeTruthy();
  expect(screen.getByText(new RegExp(c.expectedDrawerText))).toBeTruthy();
  expect(getUrls).toEqual([`/working-standards/qualifications/${c.id}`]);
}

describe("QualificationDetailDrawer working-standard sign-off (row 46)", () => {
  it.each(GATE_CASES)(
    "GMP QUESTION: drawer gates actions for status=$status with permissions=$permissions (no availability read)",
    async ({ status, id, permissions, expectedVisible, expectedHidden }) => {
      const { getUrls } = mountDrawer({ qualification: makeQualification(id, status), permissions });
      expect(await screen.findByText(`WSQ-${id}`)).toBeTruthy();

      for (const name of expectedVisible) {
        expect(screen.getByRole("button", { name })).toBeTruthy();
      }
      for (const name of expectedHidden) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
      // The recorded signatures, not the legacy fallback, show the signer.
      if (status === "Draft") {
        expect(screen.getByText("Not signed")).toBeTruthy();
        expect(screen.queryByRole("list", { name: "Recorded signatures" })).toBeNull();
      } else {
        const list = within(screen.getByRole("list", { name: "Recorded signatures" }));
        expect(list.getAllByText("Signed by:")).toHaveLength(status === "Reviewed" ? 2 : 1);
        const first = list.getAllByText("Signed by:")[0].closest("li") as HTMLElement;
        expect(first.textContent).toBe(
          "Signed by:Analyst One (@analyst.one, Analyst)Signed 02 Dec 2026, 09:00 UTCMeaning: Result recorded"
        );
        expect(screen.queryByText("Not signed")).toBeNull();
      }
      expect(screen.queryByText("Signature record unavailable")).toBeNull();
      expect(getUrls).toEqual([`/working-standards/qualifications/${id}`]);
    }
  );

  it.each(SIGNED_SIGN_OFF_CASES)(
    "$action: pins exact request (GMP RISK (pinned): no If-Match), server sentence, readable role, pending state, and server DTO update",
    async (c) => {
      await runSignOffCase(c);
    }
  );

  it("returnQualification: pins reason-only request without password (GMP RISK (pinned): no If-Match), readable role, pending state, and server DTO update", async () => {
    await runSignOffCase(RETURN_SIGN_OFF_CASE);
  });

  it("keeps the submitted assay and localized self-return refusal visible", async () => {
    useRefusalClock();
    const { user, requests, writes, onUpdated } = mountDrawer({
      qualification: makeQualification(335, "Assayed", { preparedByUserName: "Nadia Head" }),
      permissions: [PERMISSIONS.SAMPLES_REVIEW]
    });
    await user.click(await screen.findByRole("button", { name: "Return to Draft" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Return Qualification WSQ-335" }));
    await user.type(dialog.getByLabelText(/^Reason \/ Justification/), "Repeat the assay");
    await user.click(dialog.getByRole("button", { name: "Return to Draft" }));
    await waitFor(() => expect(requests).toStrictEqual([{
      method: "post",
      url: "/working-standards/qualifications/335/return",
      headers: STANDARD_HEADERS,
      body: { reason: "Repeat the assay" }
    }]));

    const fallback = "The server refused the return.";
    writes[0](400, {
      success: false,
      data: null,
      errors: null,
      message: fallback,
      errorDetails: [{ code: "Standard.SubmitterCannotReturn", message: fallback }]
    });
    const expectedMessage = "The analyst who submitted the qualification cannot return it.";
    expect((await dialog.findByText(expectedMessage)).textContent).toBe(expectedMessage);
    await advancePastDismissal();
    expect(dialog.getByText(expectedMessage).textContent).toBe(expectedMessage);
    expect((dialog.getByLabelText(/^Reason \/ Justification/) as HTMLTextAreaElement | HTMLInputElement).value).toBe("Repeat the assay");
    expect(screen.getByText("Assayed").textContent).toBe("Assayed");
    expect(screen.getByText("99.95 %").textContent).toBe("99.95 %");
    expect(onUpdated).not.toHaveBeenCalled();
  });

  it.each([
    {
      action: "rejectReview",
      id: 321,
      status: "Assayed" as const,
      triggerButton: "Reject",
      dialogTitle: "Reject Qualification WSQ-321",
      confirmLabel: "Sign & Reject",
      signed: true
    },
    {
      action: "rejectApproval",
      id: 322,
      status: "Reviewed" as const,
      triggerButton: "Reject",
      dialogTitle: "Reject Qualification WSQ-322",
      confirmLabel: "Sign & Reject",
      signed: true
    },
    {
      action: "returnQualification",
      id: 323,
      status: "Assayed" as const,
      triggerButton: "Return to Draft",
      dialogTitle: "Return Qualification WSQ-323",
      confirmLabel: "Return to Draft",
      signed: false
    }
  ])(
    "$action blocks blank/whitespace-only reason and enables submit once trimmed text is non-empty",
    async ({ id, status, triggerButton, dialogTitle, confirmLabel, signed }) => {
      const { user, requests } = mountDrawer({ qualification: makeQualification(id, status) });
      expect(await screen.findByText(`WSQ-${id}`)).toBeTruthy();

      await user.click(screen.getByRole("button", { name: triggerButton }));
      const dialog = within(await screen.findByRole("dialog", { name: named(dialogTitle) }));
      const confirm = () => dialog.getByRole("button", { name: confirmLabel });

      if (signed) {
        await user.type(dialog.getByLabelText(/^Password/), "ws-pass");
      }
      expect(confirm()).toHaveProperty("disabled", true);

      const reason = dialog.getByLabelText(/^Reason \/ Justification/);
      await user.type(reason, "   ");
      expect(confirm()).toHaveProperty("disabled", true);
      if (signed) {
        await user.click(dialog.getByLabelText(/^Password/));
        await user.keyboard("{Enter}");
      }
      expect(requests).toEqual([]);

      await user.type(reason, "Valid reason");
      expect(confirm()).toHaveProperty("disabled", false);
    }
  );

  it.each([
    {
      action: "review",
      id: 331,
      status: "Assayed" as const,
      triggerButton: "Review",
      dialogTitle: "Review Qualification WSQ-331",
      confirmLabel: "Sign & Review",
      signed: true,
      fieldKind: "comment" as const,
      enteredText: "Checked chromatogram",
      expectedUrl: "/working-standards/qualifications/331/review",
      expectedBody: { password: "ws-pass", comment: "Checked chromatogram" },
      refusalText: "The analyst who submitted the qualification cannot review it."
    },
    {
      action: "approve",
      id: 332,
      status: "Reviewed" as const,
      triggerButton: "Approve",
      dialogTitle: "Approve Qualification WSQ-332",
      confirmLabel: "Sign & Approve",
      signed: true,
      fieldKind: "comment" as const,
      enteredText: "Looks complete",
      expectedUrl: "/working-standards/qualifications/332/approve",
      expectedBody: { password: "ws-pass", comment: "Looks complete" },
      refusalText: "The reviewer cannot also approve the qualification."
    },
    {
      action: "rejectReview",
      id: 333,
      status: "Assayed" as const,
      triggerButton: "Reject",
      dialogTitle: "Reject Qualification WSQ-333",
      confirmLabel: "Sign & Reject",
      signed: true,
      fieldKind: "reason" as const,
      enteredText: "Peak tailing too high",
      expectedUrl: "/working-standards/qualifications/333/reject-review",
      expectedBody: { password: "ws-pass", reason: "Peak tailing too high" },
      refusalText: "The analyst who submitted the qualification cannot reject it at review."
    },
    {
      action: "rejectApproval",
      id: 335,
      status: "Reviewed" as const,
      triggerButton: "Reject",
      dialogTitle: "Reject Qualification WSQ-335",
      confirmLabel: "Sign & Reject",
      signed: true,
      fieldKind: "reason" as const,
      enteredText: "Potency out of range",
      expectedUrl: "/working-standards/qualifications/335/reject-approval",
      expectedBody: { password: "ws-pass", reason: "Potency out of range" },
      refusalText: "The reviewer cannot also reject the qualification at approval."
    },
    {
      action: "returnQualification",
      id: 334,
      status: "Assayed" as const,
      triggerButton: "Return to Draft",
      dialogTitle: "Return Qualification WSQ-334",
      confirmLabel: "Return to Draft",
      signed: false,
      fieldKind: "reason" as const,
      enteredText: "Attach raw data PDF",
      expectedUrl: "/working-standards/qualifications/334/return",
      expectedBody: { reason: "Attach raw data PDF" },
      refusalText: "Only an assayed qualification can be returned."
    }
  ])(
    "keeps server refusal visible past dismissal on $action, clears password if signed, and preserves entered text",
    async (c) => {
      useRefusalClock();
      const { user, requests, writes, onUpdated } = mountDrawer({
        qualification: makeQualification(c.id, c.status)
      });
      expect(await screen.findByText(`WSQ-${c.id}`)).toBeTruthy();

      await user.click(screen.getByRole("button", { name: c.triggerButton }));
      const getDialog = () => within(screen.getByRole("dialog", { name: named(c.dialogTitle) }));
      await screen.findByRole("dialog", { name: named(c.dialogTitle) });

      const textLabel = c.fieldKind === "comment" ? /^Comment \(optional\)/ : /^Reason \/ Justification/;
      await user.type(getDialog().getByLabelText(textLabel), c.enteredText);
      if (c.signed) {
        await user.type(getDialog().getByLabelText(/^Password/), "ws-pass");
      }

      await user.click(getDialog().getByRole("button", { name: c.confirmLabel }));
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0]).toStrictEqual({
        method: "post",
        url: c.expectedUrl,
        headers: STANDARD_HEADERS,
        body: c.expectedBody
      });

      writes[0](400, { message: c.refusalText });

      await waitFor(() =>
        expect(getDialog().getByText(c.refusalText).closest('[role="alert"]')).toBeTruthy()
      );
      const afterRefusal = getDialog();
      expect(afterRefusal.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);
      expect(afterRefusal.getByRole("button", { name: c.confirmLabel })).toBeTruthy();
      if (c.signed) {
        expect((afterRefusal.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
      }
      expect((afterRefusal.getByLabelText(textLabel) as HTMLTextAreaElement).value).toBe(c.enteredText);
      expect(onUpdated).not.toHaveBeenCalled();

      await advancePastDismissal();

      const afterAdvance = getDialog();
      expect(afterAdvance.getByText(c.refusalText).closest('[role="alert"]')).toBeTruthy();
      expect(afterAdvance.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);
      expect(afterAdvance.getByRole("button", { name: c.confirmLabel })).toBeTruthy();
      if (c.signed) {
        expect((afterAdvance.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
      }
      expect((afterAdvance.getByLabelText(textLabel) as HTMLTextAreaElement).value).toBe(c.enteredText);
      expect(screen.getByText(c.status)).toBeTruthy();
      expect(requests).toHaveLength(1);
    }
  );
});
