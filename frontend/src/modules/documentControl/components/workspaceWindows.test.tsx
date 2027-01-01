import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { DocumentRevisionDto } from "../types/documentControlTypes";
import { ApprovalWorkspaceDialog } from "./ApprovalWorkspaceDialog";
import { PeriodicReviewWorkspaceDialog } from "./PeriodicReviewWorkspaceDialog";
import { RevisionImpactAssessmentDialog } from "./RevisionImpactAssessmentDialog";
import { TechnicalReviewDialog } from "./TechnicalReviewDialog";

// The workspace windows over their real services and hooks; only the HTTP boundary is replaced.

const adapter = apiClient.defaults.adapter;
const matchMedia = window.matchMedia;
const createObjectURL = window.URL.createObjectURL;
const revokeObjectURL = window.URL.revokeObjectURL;

afterEach(() => {
  cleanup();
  startNewLabsSession();
  apiClient.defaults.adapter = adapter;
  window.matchMedia = matchMedia;
  window.URL.createObjectURL = createObjectURL;
  window.URL.revokeObjectURL = revokeObjectURL;
  localStorage.clear();
  sessionStorage.clear();
});

interface Refusal { status: number; message: string }
const refused = (status: number, message = "Refused.") => () => Promise.reject<unknown>({ status, message } satisfies Refusal);
/** An answer the test releases when it chooses. */
function held() {
  let release: (value: unknown) => void = () => {};
  const promise = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  return { answer: () => promise, release };
}

interface Write { url: string | undefined; ifMatch: unknown }

// gets: by URL. A function is asked each time, so a test can change what the server says.
function server(gets: Record<string, () => unknown>) {
  const reads: string[] = [];
  const writes: Write[] = [];
  const state: { write: Refusal | null } = { write: null };
  apiClient.defaults.adapter = async (config) => {
    const { method, url = "" } = config;
    const response = (status: number, data: unknown): AxiosResponse => ({ config, status, statusText: String(status), headers: new AxiosHeaders(), data });
    const fail = ({ status, message }: Refusal) =>
      new AxiosError("Request refused", undefined, config, undefined, response(status, { message }));
    if (method !== "get") {
      writes.push({ url, ifMatch: config.headers.toJSON()["If-Match"] });
      if (state.write) throw fail(state.write);
      return response(200, { data: {} });
    }
    reads.push(url);
    if (url === "/signature-meanings") return response(200, { data: { "Approved:DocumentRevision": "I approve this document revision." } });
    try {
      const value = await (gets[url]?.() ?? []);
      return response(200, url.endsWith("/view") ? "%PDF" : { data: value });
    } catch (refusal) {
      throw fail(refusal as Refusal);
    }
  };
  return { reads, writes, state };
}

const wrap = (node: ReactNode) => (
  <PinnedLightTheme>
    <MemoryRouter>
      <AuthProvider>{node}</AuthProvider>
    </MemoryRouter>
  </PinnedLightTheme>
);

function mount(node: ReactNode, userId = 9) {
  signInForTest(userId);
  const user = userEvent.setup();
  const view = render(wrap(node));
  return { user, rerender: (next: ReactNode) => view.rerender(wrap(next)) };
}

const phone = () => {
  window.matchMedia = (query: string) => ({
    matches: query.includes("max-width"), media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: () => false
  });
};

// ---------------------------------------------------------------- approval

const readiness = {
  isReady: true, validationErrors: [], requiresElectronicSignature: true, hasActiveControlledPdf: true,
  isTechnicalReviewCompleted: true, areMandatoryFindingsResolved: true, isImpactAssessmentCompleted: true,
  areChangeItemsAddressed: true, isSegregationOfDutiesSatisfied: true
};
const dossier = (id: number, task: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  task: {
    id, documentRevisionId: 31, documentMasterId: 8, assignedApproverUserId: 9, assignedApproverFullName: "Section Head",
    assignedApproverUsername: "sh", assignedByUserId: 40, assignedByFullName: "Rana TEST", status: "Pending", version: 3,
    submissionNotes: null, targetEffectiveDate: null, ...task
  },
  revision: { id: 31, revisionNumber: "02", revisionStatus: "AwaitingApproval", createdByUserId: 31, files: [] },
  master: { id: 8, companyDocumentCode: `SOP-00${id}`, title: "Sampling" },
  controlledPdf: null, changeItems: [], impactAssessment: null, reviewHistory: [], readiness, activeSignature: null, ...over
});
const allowed = () => [{ action: "document.approve", allowed: true, reason: null }];
const approval = (id = 5) => (
  <ApprovalWorkspaceDialog open approvalTaskId={id} currentUserId={9} onClose={() => {}} onDecisionExecuted={() => {}} />
);
const DOSSIER = "/document-control/approvals/5/dossier";
const AVAILABILITY = "/actions/document-revision/31";

describe("approval window", () => {
  it("carries nothing of one task to the next: no decision until the asked task has arrived", async () => {
    const next = held();
    server({ [DOSSIER]: () => dossier(5), "/document-control/approvals/6/dossier": next.answer, [AVAILABILITY]: allowed });
    const { user, rerender } = mount(approval(5));
    await user.click(await screen.findByRole("radio", { name: "Return for correction" }));
    await user.type(screen.getByLabelText(/Mandatory Reason for Return/), "Section 3 is unclear.");

    rerender(approval(6));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "Return for correction" })).toBeNull();

    next.release(dossier(6));
    await screen.findByRole("radio", { name: "Return for correction" });
    expect(screen.queryAllByRole("radio", { checked: true })).toEqual([]);
    expect(screen.queryByLabelText(/Mandatory Reason for Return/)).toBeNull();
  });

  it.each([
    { after: "it is no longer pending", answer: () => dossier(5, { status: "Approved", version: 4 }) },
    { after: "it cannot be loaded", answer: refused(500, "The server is busy.") }
  ])("closes the signature window on Reload and offers nothing to sign when $after", async ({ answer }) => {
    let current: () => unknown = () => dossier(5);
    const api = server({ [DOSSIER]: () => current(), [AVAILABILITY]: allowed });
    const { user } = mount(approval());
    await user.click(await screen.findByRole("radio", { name: "Approve revision" }));
    await user.click(await screen.findByRole("button", { name: /Sign and approve/ }));
    const signature = within(await screen.findByRole("dialog", { name: /Approve document revision/ }));
    await user.type(signature.getByLabelText(/^(Signing )?[Pp]assword/), "secret-1");
    api.state.write = { status: 409, message: "The task was saved by someone else." };
    await user.click(signature.getByRole("button", { name: /Approve|Sign/ }));
    current = answer;
    await user.click(await signature.findByRole("button", { name: "Reload" }));

    expect(await screen.findByText(/The signature window was closed/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText(/^(Signing )?[Pp]assword/)).toBeNull());
    expect(screen.queryByRole("button", { name: /Sign and approve/ })).toBeNull();
    expect(api.writes).toHaveLength(1);
  });

  it("signs nothing once a refused signature also closes approval", async () => {
    let permission: () => unknown = allowed;
    const api = server({ [DOSSIER]: () => dossier(5), [AVAILABILITY]: () => permission() });
    const { user } = mount(approval());
    await user.click(await screen.findByRole("radio", { name: "Approve revision" }));
    await user.click(await screen.findByRole("button", { name: /Sign and approve/ }));
    const signature = within(await screen.findByRole("dialog", { name: /Approve document revision/ }));
    await user.type(signature.getByLabelText(/^(Signing )?[Pp]assword/), "secret-1");
    permission = () => [{ action: "document.approve", allowed: false, reason: "You reviewed this revision." }];
    api.state.write = { status: 403, message: "You may not approve this." };
    await user.click(signature.getByRole("button", { name: /Sign/ }));
    expect(await signature.findByText("You may not approve this.")).toBeTruthy();
    expect(await signature.findByText(/Approval is no longer open to you/)).toBeTruthy();
    await user.type(signature.getByLabelText(/^(Signing )?[Pp]assword/), "secret-1");
    expect(signature.getByRole("button", { name: /Sign/ })).toHaveProperty("disabled", true);
    expect(api.writes).toHaveLength(1);
  });

  it.each([
    { when: "the permission to approve is still being asked", availability: () => new Promise<unknown>(() => {}) },
    { when: "the question is refused with 403", availability: refused(403) }
  ])("does not let Approve be sent while $when", async ({ availability }) => {
    server({ [DOSSIER]: () => dossier(5), [AVAILABILITY]: availability });
    const { user } = mount(approval());
    await user.click(await screen.findByRole("radio", { name: "Approve revision" }));
    expect(screen.getByRole("button", { name: /Sign and approve/ })).toHaveProperty("disabled", true);
  });

  it("on a phone shows the refusal and Reload inside the sheet, and its Close closes only the sheet", async () => {
    phone();
    const api = server({ [DOSSIER]: () => dossier(5), [AVAILABILITY]: allowed });
    const { user } = mount(approval());
    await user.click(await screen.findByRole("button", { name: "Decide" }));
    const sheet = within(await screen.findByRole("dialog", { name: /^Decide/ }));
    await user.click(sheet.getByRole("radio", { name: "Return for correction" }));
    await user.type(sheet.getByLabelText(/Mandatory Reason for Return/), "Section 3 is unclear.");
    api.state.write = { status: 409, message: "The task was saved by someone else." };
    await user.click(sheet.getByRole("button", { name: "Return for correction" }));
    expect(await sheet.findByText(/saved by someone else/)).toBeTruthy();
    expect(sheet.getByRole("button", { name: "Reload" })).toBeTruthy();

    await user.click(sheet.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Decide/ })).toBeNull());
    expect(screen.getByRole("dialog", { name: /SOP-005/ })).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("shows the obsolescence rules as the server answers them, and never as met when it did not", async () => {
    const task = { purpose: "Obsolescence" };
    server({
      [DOSSIER]: () => dossier(5, task, { readiness: { ...readiness, isNotAuthor: true, isNotTechnicalReviewer: false } }),
      [AVAILABILITY]: allowed
    });
    mount(approval());
    const line = async (name: RegExp) => (await screen.findByText(name)).closest("li")?.textContent;
    expect(await line(/did not do the technical review/)).toMatch(/Failed/i);
    // The recommender is the person the task names; the server said nothing about that rule.
    expect(await line(/did not recommend.*Rana TEST/)).toMatch(/Could not be checked/);
    expect(screen.getByText("The periodic review that recommended this could not be loaded.")).toBeTruthy();
  });
});

// ---------------------------------------------------------------- technical review

const finding = (over: Record<string, unknown> = {}) => ({
  id: 1, documentReviewTaskId: 7, reviewCycleNumber: 1, pageNumber: 3, sectionNumber: "4.2", commentText: "Contact time missing",
  isMandatory: true, status: "Open", createdByUserId: 32, createdByFullName: "Sara TEST", createdAt: "2026-12-28T09:14:00Z", ...over
});
const reviewTask = (id: number, over: Record<string, unknown> = {}) => ({
  id, documentRevisionId: 31, revisionNumber: "02", assignedReviewerUserId: 32, assignedReviewerFullName: "Sara TEST",
  assignedByUserId: 31, status: "InProgress", assignedAt: "2026-12-22T10:00:00Z", reviewCycleNumber: 1, totalFindingsCount: 0,
  openMandatoryFindingsCount: 0, findings: [], version: 3, canDecide: true, canAnswer: false, ...over
});
const revision = (id: number, number: string, fileId: number, sha: string) => ({
  id, revisionNumber: number, revisionStatus: "InReview", createdByUserId: 31,
  files: [{ id: fileId, fileRole: "ControlledPdf", fileName: `r${number}.pdf`, contentSha256: sha, isActive: true }]
}) as unknown as DocumentRevisionDto;
const review = (taskId: number, userId = 32, files = false) => (
  <TechnicalReviewDialog taskId={taskId} code="SOP-005" documentTitle="Sampling" currentUserId={userId}
    revision={files ? revision(31, "02", 2, "aaaa1111bbbb") : null}
    effective={files ? revision(30, "01", 1, "cccc2222dddd") : null}
    onClose={() => {}} onTaskUpdated={() => {}} />
);
const TASK = "/document-control/reviews/7";

describe("technical review window", () => {
  it("carries no decision or notes to another task", async () => {
    const next = held();
    server({ [TASK]: () => reviewTask(7), "/document-control/reviews/8": next.answer });
    const { user, rerender } = mount(review(7), 32);
    await user.click(await screen.findByRole("radio", { name: "Return for correction" }));
    await user.type(screen.getByRole("textbox", { name: "Summary Review Notes" }), "Notes of task seven");

    rerender(review(8));
    expect(screen.queryByRole("radio")).toBeNull();
    next.release(reviewTask(8));
    await screen.findByRole("radio", { name: "Return for correction" });
    expect(screen.queryAllByRole("radio", { checked: true })).toEqual([]);
    expect(screen.queryByRole("textbox", { name: "Summary Review Notes" })).toBeNull();
  });

  it("stops a chosen Complete review when a mandatory finding appears", async () => {
    let blocking = 0;
    const api = server({ [TASK]: () => reviewTask(7, { openMandatoryFindingsCount: blocking }) });
    const { user } = mount(review(7), 32);
    await user.click(await screen.findByRole("radio", { name: "Complete review" }));
    api.state.write = { status: 409, message: "The review task was saved by someone else." };
    await user.click(screen.getByRole("button", { name: "Complete review" }));
    blocking = 1;
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    expect(await screen.findByText(/1 mandatory finding is not resolved/, { selector: "span" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Complete review" })).toHaveProperty("disabled", true);
  });

  it("offers what the server says this person may do, each control named with its finding", async () => {
    // A Section Head who is not the assigned reviewer, on a finding they raised: they review and cannot answer it.
    server({ [TASK]: () => reviewTask(7, { findings: [finding({ status: "AuthorResponded", canVerify: true, canReopen: true, canRespond: false })] }) });
    mount(review(7, 40), 40);
    expect(await screen.findByRole("button", { name: "Verify: Contact time missing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Return to open: Contact time missing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add finding" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Return for correction" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Respond/ })).toBeNull();
  });

  it("offers nothing to a former author the server no longer lets answer", async () => {
    server({ [TASK]: () => reviewTask(7, { canDecide: false, findings: [finding({ canRespond: false })] }) });
    mount(review(7, 31), 31);
    expect(await screen.findByText("Contact time missing")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: /Respond|Verify|Add finding/ })).toBeNull();
  });

  it("keeps the refusal of the add-finding window out of the panel", async () => {
    const api = server({ [TASK]: () => reviewTask(7) });
    const { user } = mount(review(7), 32);
    await user.click(await screen.findByRole("button", { name: "Add finding" }));
    const add = within(await screen.findByRole("dialog", { name: /finding/i }));
    await user.type(add.getByRole("textbox", { name: /[Cc]omment|[Ff]inding/ }), "Missing step");
    api.state.write = { status: 400, message: "The finding was refused." };
    await user.click(add.getByRole("button", { name: "Add Finding" }));
    expect(await add.findByText("The finding was refused.")).toBeTruthy();
    expect(screen.getAllByText("The finding was refused.")).toHaveLength(1);
  });

  it("downloads each PDF once through side by side, full screen and a hidden panel, and names both revisions", async () => {
    window.URL.createObjectURL = () => "blob:test";
    window.URL.revokeObjectURL = () => {};
    const api = server({ [TASK]: () => reviewTask(7) });
    const { user } = mount(review(7, 32, true), 32);
    await screen.findByTitle(/revision 02/i);
    await user.click(screen.getByRole("button", { name: "Side by side" }));
    await screen.findByTitle(/revision 01/i);
    for (const [number, hash] of [["02", /aaaa/], ["01", /cccc/]] as const) {
      const download = screen.getByRole("button", { name: new RegExp(`Download.*: Rev ${number}`) });
      expect(download.parentElement?.textContent).toMatch(hash);
    }
    const first = screen.getByTitle(/revision 02/i);
    await user.click(screen.getByRole("button", { name: "Rev 01" }));
    await user.click(screen.getByRole("button", { name: "Rev 02" }));
    await user.click(screen.getByRole("button", { name: "Full screen" }));
    await user.click(screen.getByRole("button", { name: /^Hide/ }));
    await user.click(screen.getByRole("button", { name: "Exit full screen" }));

    expect(screen.getByTitle(/revision 02/i)).toBe(first);
    expect(api.reads.filter((url) => url.endsWith("/view")).sort()).toEqual(["/document-control/files/1/view", "/document-control/files/2/view"]);
  });

  it("on a phone keeps the PDF while the findings tab is open", async () => {
    phone();
    window.URL.createObjectURL = () => "blob:test";
    window.URL.revokeObjectURL = () => {};
    const api = server({ [TASK]: () => reviewTask(7) });
    const { user } = mount(review(7, 32, true), 32);
    const pdf = await screen.findByTitle(/revision 02/i);
    await user.click(screen.getByRole("tab", { name: /^Findings/ }));
    await user.click(screen.getByRole("tab", { name: "Document" }));
    expect(screen.getByTitle(/revision 02/i)).toBe(pdf);
    expect(api.reads.filter((url) => url.endsWith("/view"))).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- periodic review

const periodicTask = (version = 5) => ({
  id: 12, version, documentMasterId: 5, documentRevisionId: 101, status: "InProgress", outcome: null, assignedReviewerUserId: 50,
  assignedReviewerFullName: "Hany TEST", scheduledDueDate: "2026-11-10T00:00:00Z", reviewCycleMonths: 24, isOverdue: false
});
const workspace = (actions: Record<string, unknown>, version = 5) => ({
  task: periodicTask(version), actions, master: { id: 5, companyDocumentCode: "SOP-005", title: "Sampling", microLimsDocumentId: "DOC-5" },
  revision: { id: 101, revisionNumber: "01", createdByUserId: 31 }, controlledPdf: null, historicalReviews: [],
  findings: [{ id: 4, noteText: "Contact time is out of date", status: "Open", createdByFullName: "Sara TEST", createdAt: "2026-12-28T09:14:00Z" }]
});
const WORKSPACE = "/document-control/periodic-reviews/tasks/12/workspace";
const periodic = <PeriodicReviewWorkspaceDialog open taskId={12} onClose={() => {}} onSuccess={() => {}} />;

describe("periodic review window", () => {
  it.each([
    { reason: "NotAssigned", notes: true, says: /assigned to Hany TEST/ },
    { reason: "Permission", notes: false, says: /does not hold the permission/ }
  ])("is read only for completion when the server answers $reason", async ({ reason, notes, says }) => {
    server({ [WORKSPACE]: () => workspace({ canRecordNotes: notes, canComplete: false, reason }) });
    mount(periodic);
    expect(await screen.findByText(says)).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit and complete review" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Mark Resolved: Contact time/ }) !== null).toBe(notes);
  });

  it("sends the loaded version with a note and a resolve, and keeps the typed note after a 409", async () => {
    let version = 5;
    const api = server({ [WORKSPACE]: () => workspace({ canRecordNotes: true, canComplete: true }, version) });
    const { user } = mount(periodic);
    const note = () => screen.getByRole("textbox", { name: /Review note/ });
    await screen.findByRole("button", { name: "Mark Resolved: Contact time is out of date" });
    await user.type(note(), "Step 4 changed");
    api.state.write = { status: 409, message: "The review was saved by someone else." };
    await user.click(screen.getByRole("button", { name: "Add Note" }));
    version = 6;
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.queryByText(/saved by someone else/)).toBeNull());
    expect(note()).toHaveProperty("value", "Step 4 changed");

    api.state.write = null;
    await user.click(screen.getByRole("button", { name: "Mark Resolved: Contact time is out of date" }));
    await waitFor(() => expect(api.writes).toHaveLength(2));
    expect(api.writes.map((w) => w.ifMatch)).toEqual(['"5"', '"6"']);
  });
});

// ---------------------------------------------------------------- impact assessment

const assessment = {
  procedureOrMethodImpact: false, trainingImpact: false, formsOrTemplatesImpact: false, specificationsImpact: false,
  equipmentImpact: false, materialsOrMediaImpact: false, validationImpact: false, regulatoryCommitmentImpact: false,
  relatedDocumentsImpact: false, completedByFullName: "Omar TEST", completedByUsername: "omar", completedAt: "2026-12-01T10:00:00Z"
};
const impact = (revisionId: number, revisionVersion: number, onReload?: () => void) => (
  <RevisionImpactAssessmentDialog open onClose={() => {}} revisionId={revisionId} revisionNumber="02" revisionVersion={revisionVersion}
    isEditable onReload={onReload} />
);
const IMPACT = "/document-control/revisions/102/impact-assessment";

describe("impact assessment window", () => {
  it("never shows one revision's answers for another, also when the other cannot be loaded", async () => {
    const other = held();
    server({ [IMPACT]: () => assessment, "/document-control/revisions/103/impact-assessment": other.answer });
    const { rerender } = mount(impact(102, 7));
    await waitFor(() => expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(9));

    rerender(impact(103, 2));
    expect(screen.queryAllByRole("radio", { checked: true })).toEqual([]);
    other.release(Promise.reject({ status: 500, message: "The server is busy." }));
    await screen.findByRole("alert", { name: "" }).catch(() => undefined);
    await waitFor(() => expect(screen.getAllByRole("radio")).toHaveLength(18));
    expect(screen.queryAllByRole("radio", { checked: true })).toEqual([]);
  });

  it("sends the revision's version, keeps the answers after a 409 and sends the reloaded version", async () => {
    const api = server({ [IMPACT]: () => assessment });
    let reload = () => {};
    const { user, rerender } = mount(impact(102, 7, () => reload()));
    reload = () => rerender(impact(102, 8, () => reload()));
    await waitFor(() => expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(9));
    const groups = () => screen.getAllByRole("radiogroup");
    await user.click(within(groups()[1]).getByRole("radio", { name: "Yes" }));
    await user.type(screen.getByRole("textbox", { name: /^Impact details.*: 2\. Training/ }), "Retrain the analysts");
    api.state.write = { status: 409, message: "The revision was saved by someone else." };
    await user.click(screen.getByRole("button", { name: "Save & complete assessment" }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    expect(screen.getByRole("textbox", { name: /^Impact details.*: 2\. Training/ })).toHaveProperty("value", "Retrain the analysts");
    await user.click(screen.getByRole("button", { name: "Save & complete assessment" }));
    await waitFor(() => expect(api.writes).toHaveLength(2));
    expect(api.writes.map((w) => w.ifMatch)).toEqual(['"7"', '"8"']);
  });
});
