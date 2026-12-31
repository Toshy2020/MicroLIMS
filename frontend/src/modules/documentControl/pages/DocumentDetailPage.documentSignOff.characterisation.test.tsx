import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider, type Role } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { LiveProvider } from "../../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../../contexts/testing/fakeLiveConnection";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ApprovalWorkspaceDialog } from "../components/ApprovalWorkspaceDialog";
import type {
  ApprovalDossierDto, DocumentApprovalTaskDto, DocumentMasterDto, DocumentRevisionDto, ElectronicSignatureDto
} from "../types/documentControlTypes";
import { DocumentDetailPage } from "./DocumentDetailPage";

const adapter = apiClient.defaults.adapter;
const fixturePassword = "fixture-only";
const bearer = "Bearer h.e30=.s";
const writeHeaders = {
  Accept: "application/json, text/plain, */*",
  "Content-Type": "application/json",
  Authorization: bearer
};
const readHeaders = { Accept: "application/json, text/plain, */*", Authorization: bearer };
type CapturedRead = { method: string | undefined; url: string | undefined; headers: object };
const readRequest = (url: string) => ({ method: "get", url, headers: readHeaders });
const signedTitle = /^Electronic signature\s*Approve document revision$/;
const historicalVoidRefusal = "A Document Master that has held an effective revision cannot be voided. It must be retired through obsolescence.";
const authorRefusal = "Segregation of Duties Violation: The author of a document revision cannot approve or decide upon their own revision.";
const reviewerRefusal = "Segregation of Duties Violation: A technical reviewer for this revision cannot approve or decide upon this revision.";
const wrongPassword = "Password verification failed. The signature was not applied.";
const staleRefusal = "This record was changed by someone else while you were working on it. Nothing was saved - reload it and make your change again.";

afterEach(() => {
  cleanup();
  // The signature sentences are cached for the signed-in session.
  startNewLabsSession();
  vi.useRealTimers();
  apiClient.defaults.adapter = adapter;
  localStorage.clear();
  sessionStorage.clear();
});

function records(id: number) {
  const revision: DocumentRevisionDto = {
    id: id + 100, documentMasterId: id, revisionNumber: "02", revisionSequence: 2,
    revisionStatus: "AwaitingApproval", effectiveDate: null, nextReviewDate: null,
    reviewCycleMonths: 24, revisionType: "Major", reasonForRevision: "Update handling instructions",
    changeReference: null, recordOrigin: "Native", createdAt: "2026-06-01T10:00:00Z",
    createdByUserId: 31, createdByName: "Revision Author", version: 7, cancelledAt: null,
    cancelledByUserId: null, cancelledByName: null, cancelReason: null, files: []
  };
  const master: DocumentMasterDto = {
    id, version: 42, microLimsDocumentId: "DOC-0008", companyDocumentCode: "WI-018",
    title: "Controlled handling instructions", documentTypeId: 1, documentTypeName: "Work Instruction",
    documentTypeCode: "WI", departmentId: 1, departmentName: "Quality", sectionId: 1,
    sectionName: "Document Control", sectionIds: [1], sectionNames: ["Document Control"],
    documentOwnerUserId: 31, documentOwnerName: "Revision Author", confidentiality: "Internal",
    category: null, recordOrigin: "Native", recordStatus: "Active", currentEffectiveRevisionId: null, currentEffectiveRevisionNumber: null,
    createdAt: "2026-06-01T10:00:00Z", createdByUserId: 31,
    createdByName: "Revision Author", modifiedAt: null, modifiedByUserId: null, modifiedByName: null,
    voidedAt: null, voidedByUserId: null, voidedByName: null, voidReason: null,
    keywords: [], assignments: [], revisions: [revision]
  };
  const task: DocumentApprovalTaskDto = {
    id: id + 200, documentRevisionId: revision.id, documentMasterId: id, companyDocumentCode: "WI-018",
    documentTitle: master.title, revisionNumber: "02", revisionSequence: 2, assignedApproverUserId: 32,
    assignedApproverUsername: "assigned.approver", assignedApproverFullName: "Assigned Approver",
    assignedByUserId: 34, assignedByUsername: "routing.controller", assignedByFullName: "Routing Controller",
    assignedAt: "2026-06-02T08:00:00Z", status: "Pending", version: 3
  };
  const dossier: ApprovalDossierDto = {
    task, master, revision, changeItems: [], reviewHistory: [],
    readiness: {
      isReady: true, validationErrors: [], requiresElectronicSignature: true, targetStatusOnApproval: "Effective",
      hasActiveControlledPdf: true, isTechnicalReviewCompleted: true, areMandatoryFindingsResolved: true,
      isImpactAssessmentCompleted: true, areChangeItemsAddressed: true, isSegregationOfDutiesSatisfied: true
    }
  };
  return { revision, master, task, dossier };
}

function mount(id: number, options: { role?: Role; userId?: number } = {}) {
  const data = records(id);
  const network = {
    ...data, nextAvailabilityRefusal: null as string | null,
    deferRefetch: true
  };
  const connection = createFakeLiveConnection();
  const user = userEvent.setup();
  const masterUrl = `/document-control/documents/${id}`;
  const dossierUrl = `/document-control/approvals/${data.task.id}/dossier`;
  const availabilityUrl = `/actions/document-revision/${data.revision.id}`;
  type Request = CapturedRead & { body: unknown };
  type Reply = (status: number, value: unknown) => void;
  const writes: Request[] = [];
  const reads: CapturedRead[] = [];
  const pendingWrites: Reply[] = [];
  const refetches: Reply[] = [];
  let masterReads = 0;
  apiClient.defaults.adapter = config => {
    const { method, url } = config;
    const request = { method, url, headers: { ...config.headers.toJSON() } };
    const response = (status: number, value: unknown): AxiosResponse => ({
      config, status, statusText: String(status), headers: new AxiosHeaders(),
      data: status < 400 ? { data: value } : { message: value }
    });
    const defer = (replies: Reply[]) => new Promise<AxiosResponse>((resolve, reject) => {
      replies.push((status, value) => {
        const result = response(status, value);
        if (status < 400) resolve(result);
        else reject(new AxiosError("Request refused", undefined, config, undefined, result));
      });
    });
    if (method === "post" && url === "/me/recent") return Promise.resolve(response(200, null));
    if (method !== "get") {
      const body: unknown = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      writes.push({ ...request, body });
      return defer(pendingWrites);
    }
    reads.push(request);
    if (url === masterUrl && ++masterReads > 1 && network.deferRefetch) return defer(refetches);
    if (url === masterUrl) return Promise.resolve(response(200, network.master));
    if (url === dossierUrl) return Promise.resolve(response(200, network.dossier));
    if (url === availabilityUrl) return Promise.resolve(response(200, [{
      action: "document.approve", allowed: network.nextAvailabilityRefusal === null, reason: network.nextAvailabilityRefusal
    }]));
    if (url === "/document-control/approvals") return Promise.resolve(response(200, [network.task]));
    if (url === "/signature-meanings") return Promise.resolve(response(200, { "Approved:DocumentRevision": "I approve this document revision." }));
    return Promise.resolve(response(200, []));
  };

  const userId = options.userId ?? 33;
  signInForTest(userId);
  localStorage.setItem("microlims_role", options.role ?? "SectionHead");
  // The authenticated actor: the person the server signs as. Different from the task's assigned approver (user 32).
  localStorage.setItem("microlims_full_name", "Acting Controller");
  localStorage.setItem("microlims_username", "acting.controller");
  localStorage.setItem("microlims_role_name", "Document Controller");
  localStorage.setItem("microlims_permissions", JSON.stringify(["Documents.Approve"]));

  function renderPage(persistedDossier = false) {
    return render(
      <PinnedLightTheme>
        <MemoryRouter initialEntries={[masterUrl]}>
          <AuthProvider><LiveProvider connection={connection}>
            <Routes><Route path="/document-control/documents/:id" element={<DocumentDetailPage />} /></Routes>
            {persistedDossier && <ApprovalWorkspaceDialog open approvalTaskId={data.task.id} currentUserId={userId}
              onClose={() => undefined} onDecisionExecuted={() => undefined} />}
            <Toaster />
          </LiveProvider></AuthProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
  }
  return { network, user, connection, reads, writes, pendingWrites, refetches, renderPage };
}

const workspace = () => within(screen.getByRole("dialog", { name: /Approval: WI-018 Rev 02/ }));
const signature = () => within(screen.getByRole("dialog", { name: signedTitle }));
const password = () => signature().getByLabelText(/^Password/);
// Approved design: the step strip replaces the old lifecycle chips; its caption names the revision.
const lifecycle = () => within(screen.getByRole("list", { name: "Rev 02 · where it is now", hidden: true }));
const currentStep = () => within(lifecycle().getByRole("listitem", { current: "step", hidden: true }));
const availabilityReads = (reads: CapturedRead[]) =>
  reads.filter(request => request.url?.startsWith("/actions/"));

// Every write carries the version that was loaded.
const approvalHeaders = { ...writeHeaders, "If-Match": '"3"' };
const badge = () => screen.getByText(/^Rev 02 (awaiting approval|draft)$/i);

async function openControls(user: ReturnType<typeof userEvent.setup>) {
  // Approved design: the one button is only for the assigned approver; others find it under More.
  await user.click(await screen.findByRole("button", { name: "More" }));
  await user.click(screen.getByRole("menuitem", { name: "Open approval workspace (Pending)" }));
  await screen.findByRole("radio", { name: "Approve revision" });
}

async function openSignature(user: ReturnType<typeof userEvent.setup>, notes?: string) {
  await user.click(workspace().getByRole("radio", { name: "Approve revision" }));
  if (notes) await user.type(workspace().getByRole("textbox", { name: "Approval Notes (Optional)" }), notes);
  await user.click(workspace().getByRole("button", { name: "Sign and approve..." }));
  await screen.findByRole("dialog", { name: signedTitle });
}

async function advanceOneMinute() {
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  } finally {
    vi.useRealTimers();
  }
}

function expectNoToast() {
  expect(document.querySelector("[data-sonner-toast]")).toBeNull();
}

it.each([
  { id: 810, url: "/document-control/approvals/1010/sign", dossierUrl: "/document-control/approvals/1010/dossier",
    availabilityUrl: "/actions/document-revision/910", result: "Effective", step: null,
    notes: undefined, target: null, body: { password: fixturePassword } },
  { id: 811, url: "/document-control/approvals/1011/sign", dossierUrl: "/document-control/approvals/1011/dossier",
    availabilityUrl: "/actions/document-revision/911", result: "FutureEffective", step: "Effective from",
    notes: " short ", target: "2091-03-04T18:00:00Z",
    body: { password: fixturePassword, decisionNotes: "short", effectiveDate: "2091-03-04T00:00:00.000Z" } }
] as const)("the signature dialog names the acting signer and the assigned approver separately before signing, and the reloaded $result dossier shows the recorded signer", async row => {
  const { network, user, reads, writes, pendingWrites, refetches, renderPage } = mount(row.id);
  network.task.targetEffectiveDate = row.target;
  const page = renderPage();
  await openControls(user);
  await openSignature(user, row.notes);
  // The signer card names the person signing; the meaning is the server's sentence.
  expect(signature().getByText("Acting Controller")).toBeInstanceOf(HTMLElement);
  expect(signature().getByText("acting.controller")).toBeInstanceOf(HTMLElement);
  expect(signature().getByText("Document Controller")).toBeInstanceOf(HTMLElement);
  expect(await signature().findByText("I approve this document revision.")).toBeInstanceOf(HTMLElement);
  expect(signature().getByRole("note").textContent).toBe(
    "Assigned to Assigned Approver (assigned.approver); you are signing as Acting Controller (acting.controller)."
  );
  expect(signature().getAllByLabelText(/^Password/)).toHaveLength(1);
  expect(password().getAttribute("autocomplete")).toBe("current-password");
  const sign = () => signature().getByRole("button", { name: "Sign & Approve" });
  expect(sign()).toHaveProperty("disabled", true);
  await user.type(password(), "   ");
  expect(sign()).toHaveProperty("disabled", true);
  expect(writes).toEqual([]);
  await user.clear(password());
  await user.type(password(), fixturePassword);
  await user.click(sign());
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([{ method: "post", url: row.url, headers: approvalHeaders, body: row.body }]);
  expect(signature().getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
  expect(signature().getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
  expect(currentStep().getByText("Approval").textContent).toBe("Approval");
  expect(badge().textContent).toBe("Rev 02 awaiting approval");
  expect(refetches).toHaveLength(0);
  expectNoToast();

  const activeSignature: ElectronicSignatureDto = {
    id: 45, userId: 33, userFullNameSnapshot: "Acting Controller", usernameSnapshot: "acting.controller",
    roleSnapshot: "SectionHead", roleNameSnapshot: "Document Controller", meaningOfSignature: "Approved", meaningText: "I approve this document revision.",
    entityType: "DocumentRevision", entityId: network.revision.id, signedAt: "2026-06-05T15:20:30+02:00"
  };
  network.task = { ...network.task, status: "Approved", decision: "Approve", decisionByUserId: 33 };
  const revision = { ...network.revision, revisionStatus: row.result,
    effectiveDate: row.target ?? "2026-06-05T13:20:30Z" };
  network.master = { ...network.master, title: "Server-confirmed document title", revisions: [revision],
    currentEffectiveRevisionId: row.result === "Effective" ? revision.id : null };
  network.dossier = { ...network.dossier, activeSignature, revision, master: network.master, task: network.task };
  await act(async () => pendingWrites[0](200, network.task));
  await waitFor(() => expect(refetches).toHaveLength(1));
  expect(screen.queryByRole("dialog", { name: signedTitle })).toBeNull();
  expect(screen.queryByRole("dialog", { name: /Approval: WI-018/ })).toBeNull();
  expect(screen.queryByText("Server-confirmed document title")).toBeNull();
  await act(async () => refetches[0](200, network.master));
  await screen.findByRole("heading", { name: /Server-confirmed document title/ });
  if (row.step) {
    expect(screen.getByText(/^Rev 02 becomes effective automatically on 0?4 Mar 2091/)).toBeInstanceOf(HTMLElement);
  } else {
    expect(screen.getByText("Rev 02 is in use.")).toBeInstanceOf(HTMLElement);
  }
  expect(screen.queryByRole("button", { name: /Open approval workspace/ })).toBeNull();
  expectNoToast();

  // Completed revisions have no detail-page workspace entry; reload the real dossier consumer directly.
  page.unmount();
  network.deferRefetch = false;
  renderPage(true);
  const applied = await screen.findByText("21 CFR Part 11 Electronic Signature Applied");
  expect(applied.closest('[role="alert"]')?.textContent).toContain(
    "Signed by Acting Controller (acting.controller), Role: Document Controller, Meaning: I approve this document revision., Timestamp: 05 Jun 2026, 13:20 UTC"
  );
  await waitFor(() => expect(reads.filter(request =>
    request.url?.includes("/dossier") || request.url?.startsWith("/actions/")
  )).toStrictEqual([
    readRequest(row.dossierUrl), readRequest(row.availabilityUrl),
    readRequest(row.dossierUrl), readRequest(row.availabilityUrl)
  ]));
  // The sentence comes from the server catalogue.
  expect(reads.filter(request => request.url?.includes("signature-meanings")).length).toBeGreaterThan(0);
  expect(writes).toHaveLength(1);
});

it("uses the loaded document-revision availability to deny Approve by keyboard with zero writes", async () => {
  const { network, user, reads, writes, renderPage } = mount(812, { role: "SystemAdministrator", userId: 31 });
  network.nextAvailabilityRefusal = authorRefusal;
  renderPage();
  await openControls(user);
  expect((await workspace().findByText(authorRefusal)).textContent).toBe(authorRefusal);
  expect(reads.filter(request => request.url?.includes("/dossier") || request.url?.startsWith("/actions/"))).toStrictEqual([
    { method: "get", url: "/document-control/approvals/1012/dossier", headers: readHeaders },
    { method: "get", url: "/actions/document-revision/912", headers: readHeaders }
  ]);
  const approve = workspace().getByRole("radio", { name: "Approve revision" });
  expect(approve.getAttribute("aria-disabled")).toBe("true");
  expect(approve).toHaveProperty("disabled", false);
  expect(document.getElementById(approve.getAttribute("aria-describedby") ?? "")?.textContent).toBe(authorRefusal);
  for (let step = 0; step < 40 && document.activeElement !== approve; step++) await user.tab();
  expect(document.activeElement).toBe(approve);
  await user.keyboard("{Enter}[Space]");
  expect(workspace().queryByRole("button", { name: "Sign and approve..." })).toBeNull();
  expect(workspace().getByRole("radio", { name: "Return for correction" }).getAttribute("aria-disabled")).toBeNull();
  expect(workspace().getByRole("radio", { name: "Decline and cancel" }).getAttribute("aria-disabled")).toBeNull();
  expect(screen.queryByRole("dialog", { name: signedTitle })).toBeNull();
  expect(writes).toEqual([]);
});

it.each([
  { id: 813, role: "SystemAdministrator", userId: 31, status: 403, message: authorRefusal,
    signUrl: "/document-control/approvals/1013/sign", availabilityUrl: "/actions/document-revision/913" },
  { id: 814, role: "SystemAdministrator", userId: 35, status: 403, message: reviewerRefusal,
    signUrl: "/document-control/approvals/1014/sign", availabilityUrl: "/actions/document-revision/914" },
  { id: 815, role: "SectionHead", userId: 33, status: 409, message: staleRefusal,
    signUrl: "/document-control/approvals/1015/sign", availabilityUrl: "/actions/document-revision/915" },
  { id: 816, role: "SectionHead", userId: 33, status: 400, message: wrongPassword,
    signUrl: "/document-control/approvals/1016/sign", availabilityUrl: "/actions/document-revision/916" }
] as const)("the signature dialog clears the password and keeps the refusal after approval refusal ($id)", async row => {
  const { network, user, reads, writes, pendingWrites, refetches, renderPage } = mount(row.id, row);
  renderPage();
  await openControls(user);
  await openSignature(user, " Retain this note ");
  await signature().findByText("I approve this document revision.");
  await user.type(password(), fixturePassword);
  await user.click(signature().getByRole("button", { name: "Sign & Approve" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([{
    method: "post", url: row.signUrl, headers: approvalHeaders,
    body: { password: fixturePassword, decisionNotes: "Retain this note" }
  }]);
  expect(signature().getByRole("button", { name: "Signing..." })).toHaveProperty("disabled", true);
  expect(signature().getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
  expect(refetches).toHaveLength(0);
  expectNoToast();
  network.nextAvailabilityRefusal = row.status === 403 ? row.message : null;
  vi.useFakeTimers();
  await act(async () => pendingWrites[0](row.status, row.message));
  expect(signature().getByText(row.message).closest('[role="alert"]')?.textContent).toBe(row.status === 409 ? `${row.message}Reload` : row.message);
  expect(availabilityReads(reads)).toStrictEqual([readRequest(row.availabilityUrl), readRequest(row.availabilityUrl)]);
  await advanceOneMinute();
  expect(signature().getByText(row.message).closest('[role="alert"]')?.textContent).toBe(row.status === 409 ? `${row.message}Reload` : row.message);
  expect(password()).toHaveProperty("value", "");
  expect(signature().getByRole("button", { name: "Sign & Approve" })).toHaveProperty("disabled", true);
  await user.click(signature().getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: signedTitle })).toBeNull());
  // Retaining approval notes is the expected behavior after refusal.
  expect(workspace().getByRole("textbox", { name: "Approval Notes (Optional)" })).toHaveProperty("value", " Retain this note ");
  if (row.status === 403) {
    const approve = workspace().getByRole("radio", { name: "Approve revision" });
    expect(approve.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(approve.getAttribute("aria-describedby") ?? "")?.textContent).toBe(row.message);
  }
  expect(writes).toHaveLength(1);
  expect(refetches).toHaveLength(0);
  expectNoToast();
});

it.each([
  { id: 817, picker: "Return for correction", label: /Mandatory Reason for Return/, decision: "ReturnForCorrection",
    url: "/document-control/approvals/1017/decide", availabilityUrl: "/actions/document-revision/917",
    result: "Draft", taskStatus: "ReturnedForCorrection", target: "2091-03-04T18:00:00Z",
    body: { decision: "ReturnForCorrection", decisionNotes: "1234567890", effectiveDate: "2091-03-04T00:00:00.000Z" } },
  { id: 818, picker: "Decline and cancel", label: /Mandatory Reason for Rejection/, decision: "Decline",
    url: "/document-control/approvals/1018/decide", availabilityUrl: "/actions/document-revision/918",
    result: "Cancelled", taskStatus: "Declined", target: "2092-05-06T17:00:00Z",
    body: { decision: "Decline", decisionNotes: "1234567890", effectiveDate: "2092-05-06T00:00:00.000Z" } }
] as const)("$decision requires a trimmed ten-character note and waits for the unsigned write and refetch", async row => {
  const { network, user, reads, writes, pendingWrites, refetches, renderPage } = mount(row.id);
  network.task.targetEffectiveDate = row.target;
  renderPage();
  await openControls(user);
  await user.click(workspace().getByRole("radio", { name: row.picker }));
  const reason = () => workspace().getByRole("textbox", { name: row.label });
  const confirm = () => workspace().getByRole("button", { name: row.picker });
  await user.type(reason(), "            ");
  expect(confirm()).toHaveProperty("disabled", true);
  await user.clear(reason());
  await user.type(reason(), " 123456789 ");
  expect(confirm()).toHaveProperty("disabled", true);
  expect(writes).toEqual([]);
  await user.clear(reason());
  await user.type(reason(), " 1234567890 ");
  const expected = { method: "post", url: row.url, headers: approvalHeaders, body: row.body };
  await user.click(confirm());
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([expected]);
  expect(workspace().getByRole("button", { name: "Processing..." })).toHaveProperty("disabled", true);
  expect(workspace().getByRole("button", { name: "Close" })).toHaveProperty("disabled", true);
  expect(workspace().getByText("Awaiting Approval")).toBeInstanceOf(HTMLElement);
  expect(currentStep().getByText("Approval").textContent).toBe("Approval");
  expect(badge().textContent).toBe("Rev 02 awaiting approval");
  expect(screen.queryByRole("dialog", { name: signedTitle })).toBeNull();
  expect(refetches).toHaveLength(0);
  expectNoToast();
  network.nextAvailabilityRefusal = "Cannot approve document revision: Prerequisites not met. Errors: No active controlled PDF attached.";
  vi.useFakeTimers();
  await act(async () => pendingWrites[0](409, staleRefusal));
  const refusalText = () => workspace().getByText(staleRefusal, { exact: false }).closest('[role="alert"]')?.textContent;
  expect(refusalText()).toContain(staleRefusal);
  expect(refusalText()).toContain("This was changed by someone else.");
  expect(workspace().getByRole("button", { name: "Reload" })).toBeInstanceOf(HTMLElement);
  expect(availabilityReads(reads)).toStrictEqual([readRequest(row.availabilityUrl), readRequest(row.availabilityUrl)]);
  await advanceOneMinute();
  expect(refusalText()).toContain(staleRefusal);
  expect(reason()).toHaveProperty("value", " 1234567890 ");
  expect(refetches).toHaveLength(0);
  expect(confirm()).toHaveProperty("disabled", false);
  // Refresh now denies Approve. The other controls still permit a deliberate retry, subject to the server.
  expect(workspace().getByRole("radio", { name: "Approve revision" }).getAttribute("aria-disabled")).toBe("true");
  await user.click(confirm());
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes).toStrictEqual([expected, expected]);
  expect(workspace().getByRole("button", { name: "Processing..." })).toHaveProperty("disabled", true);
  expect(workspace().getByRole("button", { name: "Close" })).toHaveProperty("disabled", true);
  expect(currentStep().getByText("Approval").textContent).toBe("Approval");
  expect(badge().textContent).toBe("Rev 02 awaiting approval");
  expect(screen.queryByRole("dialog", { name: signedTitle })).toBeNull();
  network.task = { ...network.task, status: row.taskStatus, decision: row.decision };
  network.master = { ...network.master, title: "Refetched decision record",
    revisions: [{ ...network.revision, revisionStatus: row.result }] };
  await act(async () => pendingWrites[1](200, network.task));
  await waitFor(() => expect(refetches).toHaveLength(1));
  expect(screen.queryByRole("dialog", { name: /Approval: WI-018/ })).toBeNull();
  expect(screen.queryByRole("heading", { name: /Refetched decision record/ })).toBeNull();
  await act(async () => refetches[0](200, network.master));
  await screen.findByRole("heading", { name: /Refetched decision record/ });
  expect(screen.getByText(new RegExp(`^Rev 02 ${row.result}$`, "i"))).toBeInstanceOf(HTMLElement);
  expect(writes).toHaveLength(2);
  expectNoToast();
});

it.each([
  { id: 819, entry: "Void document", title: "Void document", submit: "Confirm void record",
    pending: "Voiding Record...", reason: /Mandatory Void Reason/, url: "/document-control/documents/819/void",
    refusal: staleRefusal, status: 409, result: "Void" },
  { id: 820, entry: "Cancel draft revision", title: "Cancel draft revision", submit: "Confirm cancel draft",
    pending: "Cancelling...", reason: /Mandatory Cancellation Reason/,
    url: "/document-control/revisions/920/cancel", refusal: staleRefusal, status: 409, result: "Cancelled" },
  { id: 828, entry: "Void document", title: "Void document", submit: "Confirm void record",
    pending: "Voiding Record...", reason: /Mandatory Void Reason/, url: "/document-control/documents/828/void",
    refusal: historicalVoidRefusal, status: 400, result: null },
  { id: 829, entry: "Cancel draft revision", title: "Cancel draft revision", submit: "Confirm cancel draft",
    pending: "Cancelling...", reason: /Mandatory Cancellation Reason/,
    url: "/document-control/revisions/929/cancel", refusal: "Only revisions in Draft state can be cancelled. Current status is InReview.",
    status: 400, result: null }
] as const)("GMP QUESTION: $entry uses a reason without a signature, keeps the refusal, and refetches on success", async row => {
  const { network, user, connection, writes, pendingWrites, refetches, renderPage } = mount(row.id);
  network.revision.revisionStatus = "Draft";
  renderPage();
  await user.click(await screen.findByRole("button", { name: "More" }));
  await user.click(screen.getByRole("menuitem", { name: row.entry }));
  const dialog = () => within(screen.getByRole("dialog", { name: row.title }));
  const reason = () => dialog().getByRole("textbox", { name: row.reason });
  const submit = () => dialog().getByRole("button", { name: row.submit });
  const expectPending = () => {
    expect(dialog().getByRole("button", { name: row.pending })).toHaveProperty("disabled", true);
    expect(reason()).toHaveProperty("disabled", true);
    expect(dialog().getByRole("button", { name: row.entry === "Void document" ? "Cancel" : "Close" }))
      .toHaveProperty("disabled", true);
    expect(screen.queryByText("Void document: read only.")).toBeNull();
    expect(screen.getByText("Rev 02 draft")).toBeInstanceOf(HTMLElement);
    expect(screen.queryByRole("dialog", { name: signedTitle })).toBeNull();
    expect(refetches).toHaveLength(0);
    expectNoToast();
  };
  await user.type(reason(), "            ");
  expect(submit()).toHaveProperty("disabled", true);
  await user.clear(reason());
  await user.type(reason(), " 123456789 ");
  expect(submit()).toHaveProperty("disabled", true);
  expect(writes).toEqual([]);
  await user.clear(reason());
  await user.type(reason(), " 1234567890 ");
  // Voiding sends the master's version, cancelling the revision's.
  const version = row.entry === "Void document" ? '"42"' : '"7"';
  const expected = { method: "post", url: row.url, headers: { ...writeHeaders, "If-Match": version }, body: { reason: "1234567890" } };
  await user.click(submit());
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([expected]);
  expectPending();

  vi.useFakeTimers();
  await act(async () => pendingWrites[0](row.status, row.refusal));
  expect(dialog().getByText(row.refusal, { exact: false }).closest('[role="alert"]')?.textContent).toContain(row.refusal);
  await advanceOneMinute();
  expect(dialog().getByText(row.refusal, { exact: false }).closest('[role="alert"]')?.textContent).toContain(row.refusal);
  expect(reason()).toHaveProperty("value", " 1234567890 ");
  expect(screen.queryByText(/This record was changed by another user at/)).toBeNull();
  expect(refetches).toHaveLength(0);
  if (row.result === null) {
    expect(writes).toHaveLength(1);
    expectNoToast();
    return;
  }
  // A separate live event produces the banner behind the still-open form.
  await waitFor(() => expect(connection.invoke).toHaveBeenCalledWith("WatchRecord", "document", row.id));
  act(() => connection.emitSignal({ kind: "record", key: `document:${row.id}`, actorUserId: 35 }));
  expect((await screen.findByText(/This record was changed by another user at/)).closest('[role="status"]'))
    .toHaveProperty("ariaLive", "polite");
  expect(reason()).toHaveProperty("value", " 1234567890 ");
  expect(dialog().getByText(row.refusal, { exact: false }).closest('[role="alert"]')?.textContent).toContain(row.refusal);

  await user.click(submit());
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes).toStrictEqual([expected, expected]);
  expectPending();
  network.master = { ...network.master, title: "Server-confirmed retirement",
    recordStatus: row.result === "Void" ? "Void" : "Active",
    voidedAt: row.result === "Void" ? "2026-06-05T13:00:00Z" : null,
    revisions: [{ ...network.revision, revisionStatus: row.result === "Cancelled" ? "Cancelled" : "Draft" }] };
  await act(async () => pendingWrites[1](200, row.result === "Void" ? network.master : network.master.revisions[0]));
  await waitFor(() => expect(refetches).toHaveLength(1));
  // The page stays on screen while it reloads, so the window leaves with its closing transition.
  await waitFor(() => expect(screen.queryByRole("dialog", { name: row.title })).toBeNull());
  expect(screen.queryByRole("heading", { name: /Server-confirmed retirement/ })).toBeNull();
  await act(async () => refetches[0](200, network.master));
  await screen.findByRole("heading", { name: /Server-confirmed retirement/ });
  if (row.result === "Void") {
    expect(screen.getByText("Void document: read only.")).toBeInstanceOf(HTMLElement);
  } else {
    expect(screen.getByText("Rev 02 cancelled")).toBeInstanceOf(HTMLElement);
  }
  expect(screen.queryByText(/This record was changed by another user at/)).toBeNull();
  expect(writes).toHaveLength(2);
  expectNoToast();
});

// A document the page knows has been effective: the void entry stays visible and says why it is refused.
it("refuses voiding a document that has held an effective revision, with zero writes", async () => {
  const { network, user, writes, renderPage } = mount(830);
  network.revision.revisionStatus = "Draft";
  network.master.revisions.push({
    ...network.revision, id: 1130, revisionNumber: "01", revisionSequence: 1, revisionStatus: "Superseded"
  });
  renderPage();
  await user.click(await screen.findByRole("button", { name: "More" }));
  const entry = screen.getByRole("menuitem", { name: /^Void document/ });
  expect(entry.getAttribute("aria-disabled")).toBe("true");
  expect(entry.textContent).toContain(historicalVoidRefusal);
  await user.click(entry);
  expect(screen.queryByRole("dialog", { name: "Void document" })).toBeNull();
  expect(writes).toEqual([]);
});

it.each([
  { id: 821, role: "SectionHead", userId: 33, record: "Active", revision: "Draft", effective: false, assigned: false, cancel: true, voidMaster: true },
  { id: 822, role: "Analyst", userId: 31, record: "Active", revision: "Draft", effective: false, assigned: false, cancel: true, voidMaster: false },
  { id: 823, role: "Analyst", userId: 36, record: "Active", revision: "Draft", effective: false, assigned: true, cancel: true, voidMaster: false },
  { id: 824, role: "SystemAdministrator", userId: 37, record: "Active", revision: "Draft", effective: false, assigned: false, cancel: false, voidMaster: false },
  { id: 825, role: "SectionHead", userId: 33, record: "Void", revision: "Draft", effective: false, assigned: false, cancel: false, voidMaster: false },
  { id: 826, role: "SectionHead", userId: 33, record: "Active", revision: "Effective", effective: true, assigned: false, cancel: false, voidMaster: false },
  { id: 827, role: "SectionHead", userId: 33, record: "Active", revision: "InReview", effective: false, assigned: false, cancel: false, voidMaster: true }
] as const)("detail action menu enforces authority and lifecycle gates ($id, $role, $record, $revision)", async row => {
  const { network, user, writes, renderPage } = mount(row.id, row);
  network.master.recordStatus = row.record;
  if (row.record === "Void") network.master.voidedAt = "2026-06-05T13:00:00Z";
  network.revision.revisionStatus = row.revision;
  network.master.currentEffectiveRevisionId = row.effective ? network.revision.id : null;
  if (row.assigned) network.master.assignments = [{
    id: 87, documentMasterId: row.id, userId: 36, userName: "assigned.author", userFullName: "Assigned Author",
    assignmentRole: "Author", isActive: true, assignedAt: "2026-06-01T10:00:00Z",
    assignedByUserId: 33, assignedByName: "Acting Controller"
  }];
  renderPage();
  await screen.findByRole("heading", { name: /Controlled handling instructions/ });
  const more = screen.queryByRole("button", { name: "More" });
  if (more) await user.click(more);
  expect(screen.queryByRole("menuitem", { name: "Cancel draft revision" }) !== null).toBe(row.cancel);
  expect(screen.queryByRole("menuitem", { name: "Void document" }) !== null).toBe(row.voidMaster);
  expect(writes).toEqual([]);
});
