import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, describe, expect, it } from "vitest";
import { AuthProvider, type Role } from "../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { DocumentMasterDto, DocumentRevisionDto, RevisionFileDto } from "../types/documentControlTypes";
import { DocumentDetailPage } from "./DocumentDetailPage";

// The document page over its real windows and services; only the HTTP boundary is replaced.

const adapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  startNewLabsSession();
  apiClient.defaults.adapter = adapter;
  localStorage.clear();
  sessionStorage.clear();
});

const file = (id: number, fileRole: RevisionFileDto["fileRole"], fileName: string): RevisionFileDto => ({
  id, documentRevisionId: 0, fileRole, fileName, contentType: "application/pdf", sizeBytes: 2048,
  contentSha256: "4be1aaaaaaaa90c2", isActive: true, supersededByFileId: null,
  uploadedAt: "2026-06-01T10:00:00Z", uploadedByUserId: 31, uploadedByName: "Omar TEST"
});

const revision = (over: Partial<DocumentRevisionDto> & Pick<DocumentRevisionDto, "id" | "revisionNumber" | "revisionSequence" | "revisionStatus">): DocumentRevisionDto => ({
  documentMasterId: 5, effectiveDate: null, nextReviewDate: null, reviewCycleMonths: 24, revisionType: "Major",
  reasonForRevision: "Update handling instructions", changeReference: null, recordOrigin: "Native",
  createdAt: "2026-06-01T10:00:00Z", createdByUserId: 31, createdByName: "Omar TEST", cancelledAt: null,
  cancelledByUserId: null, cancelledByName: null, cancelReason: null, files: [], version: 7, ...over
});

const effective = () => revision({
  id: 101, revisionNumber: "01", revisionSequence: 1, revisionStatus: "Effective",
  effectiveDate: "2025-03-14T00:00:00Z", nextReviewDate: "2027-03-14T00:00:00Z", files: [file(1, "ControlledPdf", "rev01.pdf")]
});
const draft = (over: Partial<DocumentRevisionDto> = {}) => revision({
  id: 102, revisionNumber: "02", revisionSequence: 2, revisionStatus: "Draft",
  files: [file(2, "ControlledPdf", "rev02.pdf"), file(3, "SourceFile", "rev02.docx")], ...over
});

function master(revisions: DocumentRevisionDto[], over: Partial<DocumentMasterDto> = {}): DocumentMasterDto {
  return {
    id: 5, version: 42, microLimsDocumentId: "DOC-0000005", companyDocumentCode: "SOP-QC-014",
    title: "Cleaning of the sampling booth", documentTypeId: 1, documentTypeName: "Standard Operating Procedure",
    documentTypeCode: "SOP", departmentId: 1, departmentName: "Quality Control", sectionId: 1, sectionName: "Microbiology",
    sectionIds: [1], sectionNames: ["Microbiology"], documentOwnerUserId: 31, documentOwnerName: "Omar TEST",
    confidentiality: "Internal", category: "Cleaning", recordOrigin: "Native", recordStatus: "Active",
    currentEffectiveRevisionId: revisions.find((r) => r.revisionStatus === "Effective")?.id ?? null,
    currentEffectiveRevisionNumber: null, createdAt: "2026-06-01T10:00:00Z", createdByUserId: 31,
    createdByName: "Omar TEST", modifiedAt: null, modifiedByUserId: null, modifiedByName: null, voidedAt: null,
    voidedByUserId: null, voidedByName: null, voidReason: null, keywords: ["cleaning"], assignments: [],
    revisions, ...over
  };
}

interface Options {
  record: DocumentMasterDto;
  userId?: number;
  role?: Role;
  // Answers by URL; a function answers later, when the test lets it.
  gets?: Record<string, unknown>;
  audit?: { status: number; message: string };
}

interface Write { method: string | undefined; url: string | undefined; ifMatch: unknown; body: unknown }

function open({ record, userId = 31, role = "Analyst", gets = {}, audit }: Options) {
  const state = { record, writeAnswer: { status: 200, message: "" } };
  const writes: Write[] = [];
  apiClient.defaults.adapter = (config) => {
    const { method, url = "" } = config;
    const reply = (status: number, value: unknown): Promise<AxiosResponse> => {
      const response: AxiosResponse = {
        config, status, statusText: String(status), headers: new AxiosHeaders(),
        data: status < 400 ? { data: value } : { message: value }
      };
      return status < 400
        ? Promise.resolve(response)
        : Promise.reject(new AxiosError("Request refused", undefined, config, undefined, response));
    };
    if (method !== "get") {
      if (url === "/me/recent") return reply(200, null);
      // A read sent as a POST (the proposed revision number) is answered like a read.
      const asRead = gets[url];
      if (typeof asRead === "function") return (asRead as () => Promise<unknown>)().then((value) => reply(200, value));
      const body: unknown = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      writes.push({ method, url, ifMatch: config.headers.toJSON()["If-Match"], body });
      return reply(state.writeAnswer.status, state.writeAnswer.status < 400 ? state.record : state.writeAnswer.message);
    }
    if (url === "/document-control/documents/5") return reply(200, state.record);
    if (url === "/document-control/documents/5/audit" && !(url in gets)) return audit ? reply(audit.status, audit.message) : reply(200, []);
    if (url.endsWith("/impact-assessment") && !(url in gets)) return reply(200, null);
    const answer = url in gets ? gets[url] : [];
    return typeof answer === "function"
      ? (answer as () => Promise<unknown>)().then((value) => reply(200, value))
      : reply(200, answer);
  };
  signInForTest(userId);
  localStorage.setItem("microlims_role", role);
  const user = userEvent.setup();
  render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={["/document-control/documents/5"]}>
        <AuthProvider>
          <Link to="/document-control/documents/6">Another document</Link>
          <Routes><Route path="/document-control/documents/:id" element={<DocumentDetailPage />} /></Routes>
          <Toaster />
        </AuthProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
  return { user, writes, state };
}

const ready = () => screen.findByRole("heading", { level: 1, name: /Cleaning of the sampling booth/ });
const openMore = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole("button", { name: "More" }));
/** An answer the test releases when it chooses. */
function held<T>() {
  let release: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { answer: () => promise, release };
}

const DIRECTORY = [{ id: 32, fullName: "Sara TEST", username: "sara.test", isActive: true }];

describe("document page", () => {
  it("opens without the audit right: History says why and the rest of the page works", async () => {
    const { user } = open({ record: master([effective()]), audit: { status: 403, message: "You may not read this audit trail." } });
    await ready();
    expect(screen.getByRole("button", { name: "View effective PDF" })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.getByText("You cannot see the history of this document.")).toBeTruthy();
    expect(screen.getByText("You may not read this audit trail.")).toBeTruthy();
    expect(screen.queryByText("No history entries for this document.")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Revisions (1)" }));
    expect(screen.getByRole("cell", { name: "Rev 01" })).toBeTruthy();
  });

  it("shows a restricted revision by number, status and date only", async () => {
    const hidden = draft({ restricted: true, reasonForRevision: "Confidential reason", files: [file(2, "ControlledPdf", "secret.pdf")] });
    const { user } = open({ record: master([effective(), hidden]), userId: 77 });
    await ready();
    expect(screen.getByRole("region", { name: "In preparation: Rev 02" }).textContent).toContain("Not for lab use");
    expect(screen.queryByText("Confidential reason")).toBeNull();
    expect(screen.queryByText("secret.pdf")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Revisions (2)" }));
    expect(screen.queryByText("Confidential reason")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show files and facts of Rev 02" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show files and facts of Rev 01" })).toBeTruthy();
  });

  it("keeps refused actions visible with the reason", async () => {
    const { user, writes } = open({ record: master([effective(), draft()]) });
    await ready();
    await openMore(user);
    const create = screen.getByRole("menuitem", { name: /^Create revision/ });
    expect(create.getAttribute("aria-disabled")).toBe("true");
    expect(create.textContent).toContain("another revision is currently in draft or review/approval workflow");
    const edit = screen.getByRole("menuitem", { name: /^Edit metadata/ });
    expect(edit.getAttribute("aria-disabled")).toBe("true");
    expect(edit.textContent).toContain("Create a new revision instead.");
    expect(writes).toEqual([]);
  });

  it("submits for review with the loaded version, keeps what was typed after a 409 and sends the reloaded version", async () => {
    const { user, writes, state } = open({
      record: master([effective(), draft()]),
      gets: { "/document-control/revisions/102/impact-assessment": { isComplete: true }, "/users/directory": DIRECTORY }
    });
    await ready();
    await user.click(screen.getByRole("button", { name: "Submit for technical review" }));
    const dialog = () => within(screen.getByRole("dialog", { name: /Submit for Technical Review/ }));
    expect(dialog().getByText("SOP-QC-014 · Rev 02 · Cleaning of the sampling booth")).toBeTruthy();
    await user.click(await dialog().findByRole("combobox", { name: /Technical Reviewer/ }));
    await user.click(screen.getByRole("option", { name: "Sara TEST (sara.test)" }));
    await user.type(dialog().getByRole("textbox", { name: "Submission Notes" }), "Please check section 3");

    state.writeAnswer = { status: 409, message: "This record was changed by someone else." };
    await user.click(dialog().getByRole("button", { name: "Submit for Review" }));
    expect(await dialog().findByRole("button", { name: "Reload" })).toBeTruthy();

    state.record = master([effective(), draft({ version: 8 })]);
    await user.click(dialog().getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(dialog().getByRole("textbox", { name: "Submission Notes" })).toHaveProperty("value", "Please check section 3"));
    state.writeAnswer = { status: 200, message: "" };
    await user.click(dialog().getByRole("button", { name: "Submit for Review" }));

    await waitFor(() => expect(writes).toHaveLength(2));
    const body = { reviewerUserId: 32, submissionNotes: "Please check section 3" };
    expect(writes).toEqual([
      { method: "post", url: "/document-control/revisions/102/submit-review", ifMatch: '"7"', body },
      { method: "post", url: "/document-control/revisions/102/submit-review", ifMatch: '"8"', body }
    ]);
  });

  it("will not submit while the impact assessment is missing, and opens it from the checklist", async () => {
    const { user } = open({ record: master([effective(), draft()]), gets: { "/users/directory": DIRECTORY } });
    await ready();
    await user.click(screen.getByRole("button", { name: "Submit for technical review" }));
    const dialog = within(screen.getByRole("dialog", { name: /Submit for Technical Review/ }));
    expect(await dialog.findByText("Not done")).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Submit for Review" })).toHaveProperty("disabled", true);
    await user.click(dialog.getByRole("button", { name: "Open impact assessment" }));
    expect(await screen.findByRole("dialog", { name: /Revision impact assessment: Rev 02/ })).toBeTruthy();
  });

  it.each([
    { entry: "Replace controlled file", window: /Replace Draft File/, shows: "Document: SOP-QC-014 | Revision: 02 (Draft)" },
    { entry: "Change items", window: /Change items: Rev 02/, shows: "0 change items" },
    { entry: "Impact assessment", window: /Revision impact assessment: Rev 02/, shows: null },
    { entry: "Edit metadata", window: /Edit Draft Metadata/, shows: "SOP-QC-014 · DOC-0000005" }
  ])("opens $entry over the page with the page's record", async ({ entry, window, shows }) => {
    const { user } = open({ record: master([draft({ revisionNumber: "02", revisionSequence: 1 })]) });
    await ready();
    await openMore(user);
    await user.click(screen.getByRole("menuitem", { name: entry }));
    const dialog = await screen.findByRole("dialog", { name: window });
    if (shows) expect(await within(dialog).findByText(shows)).toBeTruthy();
  });

  it("saves draft metadata with the master's version and the owner picked by name", async () => {
    const { user, writes } = open({
      record: master([draft({ revisionSequence: 1 })]),
      gets: {
        "/users/directory": [{ id: 31, fullName: "Omar TEST", username: "omar.test", isActive: true }],
        "/document-control/config/types": [{ id: 1, code: "SOP", name: "Procedure", defaultReviewCycleMonths: 24, isActive: true }],
        "/document-control/config/departments": [{ id: 1, code: "QC", name: "Quality Control", isActive: true, sections: [{ id: 1, code: "MIC", name: "Microbiology", isActive: true }] }]
      }
    });
    await ready();
    await openMore(user);
    await user.click(screen.getByRole("menuitem", { name: "Edit metadata" }));
    const dialog = within(await screen.findByRole("dialog", { name: /Edit Draft Metadata/ }));
    await waitFor(() => expect(dialog.getByRole("combobox", { name: /Document owner/ })).toHaveProperty("value", "Omar TEST (omar.test)"));
    expect(dialog.getByRole("combobox", { name: /Document Type/i }).textContent).toContain("SOP: Procedure");
    await user.click(dialog.getByRole("button", { name: "Save Draft Metadata" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].ifMatch).toBe('"42"');
    expect((writes[0].body as { documentOwnerUserId: number }).documentOwnerUserId).toBe(31);
  });

  it("opens role assignment from the Workflow tab and the revision window from More", async () => {
    const { user } = open({ record: master([effective()]) });
    await ready();
    await user.click(screen.getByRole("tab", { name: /^Workflow/ }));
    await user.click(screen.getByRole("button", { name: "Add assignment" }));
    const assignment = await screen.findByRole("dialog", { name: /Add Role Assignment/ });
    expect(within(assignment).getByText("SOP-QC-014")).toBeTruthy();
    await user.click(within(assignment).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await openMore(user);
    await user.click(screen.getByRole("menuitem", { name: "Create revision" }));
    const create = await screen.findByRole("dialog", { name: /Create New Revision: SOP-QC-014/ });
    expect(within(create).getByText("Rev 01")).toBeTruthy();
  });

  it("asks before discarding typed text", async () => {
    const { user, writes } = open({ record: master([effective(), draft()]) });
    await ready();
    await openMore(user);
    await user.click(screen.getByRole("menuitem", { name: "Cancel draft revision" }));
    const dialog = () => within(screen.getByRole("dialog", { name: "Cancel draft revision" }));
    await user.type(dialog().getByRole("textbox", { name: /Mandatory Cancellation Reason/ }), "Opened in error");
    await user.click(dialog().getByRole("button", { name: "Close" }));
    const question = await screen.findByRole("alertdialog", { name: "Discard what you typed?" });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Discard what you typed?" })).toBeNull());
    expect(dialog().getByRole("textbox", { name: /Mandatory Cancellation Reason/ })).toHaveProperty("value", "Opened in error");
    expect(writes).toEqual([]);
  });

  it("marks a draft as not for use in the viewer and on its download", async () => {
    const { user } = open({ record: master([draft({ revisionSequence: 1 })]) });
    await ready();
    expect(screen.getAllByRole("button", { name: /^Download rev02/ })[0].textContent).toBe("Download draft");
    await user.click(screen.getByRole("button", { name: "View rev02.pdf" }));
    const viewer = within(await screen.findByRole("dialog"));
    expect(viewer.getByText("Draft, not for use")).toBeTruthy();
    expect(viewer.getByText("Controlled document viewer · MicroLIMS ID: DOC-0000005 · Revision: 02")).toBeTruthy();
    expect(viewer.queryByText("OFFICIAL COPY")).toBeNull();
  });

  it("says when an approved revision takes effect and shows its signature", async () => {
    const scheduled = draft({ revisionStatus: "FutureEffective", effectiveDate: "2027-01-15T00:00:00Z" });
    open({
      record: master([effective(), scheduled]),
      gets: {
        "/document-control/approvals": [{ id: 9, documentRevisionId: 102, status: "Approved" }],
        "/document-control/approvals/9/signature": {
          userFullNameSnapshot: "Mona TEST", usernameSnapshot: "mona.test", roleSnapshot: "SectionHead", roleNameSnapshot: "QA",
          meaningText: "I approve this document revision.", signedAt: "2026-12-29T10:42:00Z"
        }
      }
    });
    await ready();
    expect(screen.getByText("Rev 02 becomes effective automatically on 15 Jan 2027. Until then, use Rev 01.")).toBeTruthy();
    const card = within(screen.getByRole("region", { name: "Scheduled: Rev 02" }));
    expect(await card.findByText("Signed: Mona TEST (mona.test), Quality Assurance")).toBeTruthy();
    expect(card.getByText("Meaning: I approve this document revision.")).toBeTruthy();
    expect(card.getByText(/29 Dec 2026.*10:42.*UTC/)).toBeTruthy();
  });

  it("gives the assigned approver one button for an obsolescence request", async () => {
    open({
      record: master([effective()]),
      userId: 90,
      gets: {
        "/document-control/approvals": [{
          id: 9, documentRevisionId: 101, revisionNumber: "01", status: "Pending", purpose: "Obsolescence",
          assignedApproverUserId: 90, assignedApproverFullName: "Mona TEST", assignedAt: "2026-12-20T10:00:00Z"
        }]
      }
    });
    await ready();
    expect(await screen.findByText("Your next step: approve making this document obsolete, or keep it in use.")).toBeTruthy();
    expect(screen.getByText("Rev 01 stays in use until the approval is signed.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open obsolescence approval" })).toBeTruthy();
  });

  it("is read only when the document is void", async () => {
    open({
      record: master([draft({ revisionStatus: "Cancelled", revisionSequence: 1 })], {
        recordStatus: "Void", voidedAt: "2026-12-01T10:00:00Z", voidedByName: "Mona TEST", voidReason: "Registered twice"
      }),
      role: "SectionHead"
    });
    await ready();
    expect(screen.getByText("Void document: read only.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    expect(screen.getByText(/Voided by Mona TEST, .*Reason: Registered twice/)).toBeTruthy();
  });

  it("lets a draft with only a Word source file be submitted, and says what is not attached", async () => {
    const { user } = open({ record: master([draft({ revisionSequence: 1, files: [file(3, "SourceFile", "rev02.docx")] })]) });
    await ready();
    expect(screen.getByText("Your next step: submit the revision for technical review.")).toBeTruthy();
    expect(screen.getByText("A Word source file is attached, but no controlled PDF. Approval needs the PDF, and files can only be added while the revision is a draft.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Before you can submit for review" })).getAllByRole("listitem")[0].textContent)
      .toContain("Source or controlled fileDone");
    await user.click(screen.getByRole("button", { name: "Submit for technical review" }));
    expect(screen.getByRole("dialog", { name: /Submit for Technical Review/ })).toBeTruthy();
  });

  it("keeps the history of the document on screen when the one left behind answers late", async () => {
    const first = held<unknown[]>();
    const entry = (id: number, reason: string) => ({
      id, timestamp: "2026-12-01T10:00:00Z", actorType: "User", userName: "Omar TEST", actionCode: "DraftRevisionCancelled",
      action: "DraftRevisionCancelled", recordType: "DocumentRevision", reason, changes: []
    });
    const { user } = open({
      record: master([effective()]),
      gets: {
        "/document-control/documents/5/audit": first.answer,
        "/document-control/documents/6": master([effective()], { id: 6, title: "Weighing of samples" }),
        "/document-control/documents/6/audit": [entry(2, "History of the second")]
      }
    });
    await ready();
    await user.click(screen.getByRole("link", { name: "Another document" }));
    await screen.findByRole("heading", { level: 1, name: /Weighing of samples/ });
    await user.click(screen.getByRole("tab", { name: "History (1)" }));
    await act(async () => first.release([entry(1, "History of the first")]));
    expect(screen.getByText("History of the second")).toBeTruthy();
    expect(screen.queryByText("History of the first")).toBeNull();
  });

  it("shows History actions and changes in plain words, keeping the codes in the opened details", async () => {
    const { user } = open({
      record: master([effective()]),
      gets: {
        "/document-control/documents/5/audit": [{
          id: 1, timestamp: "2026-12-01T10:00:00Z", actorType: "User", userName: "Omar TEST",
          actionCode: "RevisionChangeItemAdded", action: "RevisionChangeItemAdded", actionCategory: "Document",
          recordType: "RevisionChangeItem", reason: null,
          changes: [
            { fieldName: "DocumentMasterId", previousValue: null, newValue: "5" },
            { fieldName: "SectionNumber", previousValue: null, newValue: "5.1" }
          ]
        }]
      }
    });
    await ready();
    await user.click(screen.getByRole("tab", { name: "History (1)" }));
    expect(screen.getByText("Change item added")).toBeTruthy();
    expect(screen.getByText("Section number: \u2014 \u2192 5.1")).toBeTruthy();
    expect(screen.queryByText(/^Document master ID:/)).toBeNull();
    const details = screen.getByText("All recorded fields").closest("details") as HTMLDetailsElement;
    expect(details.textContent).toContain("RevisionChangeItemAdded");
    expect(details.textContent).toContain("DocumentMasterId: null \u2192 5");
  });

  it("dates a restricted revision by when it was started, on the card and in Revisions", async () => {
    const hidden = draft({ restricted: true, createdAt: "2026-06-03T10:00:00Z" });
    const { user } = open({ record: master([effective(), hidden]), userId: 77 });
    await ready();
    expect(screen.getByRole("region", { name: "In preparation: Rev 02" }).textContent).toContain("3 Jun 2026");
    await user.click(screen.getByRole("tab", { name: "Revisions (2)" }));
    expect(screen.getByRole("table").textContent).toContain("Started 03 Jun 2026");
  });

  it("shows a void document's facts and files only, never a scheduled revision", async () => {
    open({
      record: master([draft({ revisionStatus: "FutureEffective", revisionSequence: 1, effectiveDate: "2027-01-15T00:00:00Z" })], {
        recordStatus: "Void", voidedByName: "Mona TEST", voidReason: "Registered twice"
      })
    });
    await ready();
    expect(screen.queryByRole("region", { name: /^Scheduled|^In preparation/ })).toBeNull();
    expect(within(screen.getByRole("region", { name: "Controlled files on Revision 02" })).getByText("rev02.pdf")).toBeTruthy();
  });

  it("counts on the Workflow tab the rows the tab shows", async () => {
    const assignment = (id: number, isActive: boolean) => ({
      id, userId: 40 + id, userName: `u${id}`, userFullName: `Person ${id}`, assignmentRole: "Author" as const,
      assignedAt: "2026-06-01T10:00:00Z", assignedByName: "Omar TEST", isActive
    });
    const { user } = open({
      record: master([effective()], { assignments: [assignment(1, true), assignment(2, false), assignment(3, false)] as DocumentMasterDto["assignments"] })
    });
    await ready();
    await user.click(screen.getByRole("tab", { name: "Workflow (2)" }));
    expect(screen.getByRole("cell", { name: "Person 1" })).toBeTruthy();
    expect(screen.queryByRole("cell", { name: "Person 2" })).toBeNull();
  });

  it("keeps heading order in an opened revision", async () => {
    const { user } = open({ record: master([effective()]) });
    await ready();
    await user.click(screen.getByRole("tab", { name: "Revisions (1)" }));
    await user.click(screen.getByRole("button", { name: "Show files and facts of Rev 01" }));
    expect(screen.getByRole("heading", { level: 2, name: /Rev 01 .* files and facts/ })).toBeTruthy();
  });

  it("marks the required fields of draft metadata", async () => {
    const { user } = open({ record: master([draft({ revisionSequence: 1 })]) });
    await ready();
    await openMore(user);
    await user.click(screen.getByRole("menuitem", { name: "Edit metadata" }));
    const dialog = within(await screen.findByRole("dialog", { name: /Edit Draft Metadata/ }));
    expect(await dialog.findByRole("textbox", { name: /Company Document Code/i })).toHaveProperty("required", true);
    expect(dialog.getByRole("textbox", { name: /Title/i })).toHaveProperty("required", true);
  });

  it("starts the revision window at Major again, and keeps the number of the type chosen last", async () => {
    const minor = held<{ proposedRevisionNumber: string }>();
    let calls = 0;
    const { user } = open({
      record: master([effective()]),
      gets: {
        "/document-control/documents/5/propose-revision": () => {
          calls += 1;
          return calls === 2 ? minor.answer() : Promise.resolve({ proposedRevisionNumber: "02" });
        }
      }
    });
    await ready();
    const openCreate = async () => {
      await openMore(user);
      await user.click(screen.getByRole("menuitem", { name: "Create revision" }));
      return within(await screen.findByRole("dialog", { name: /Create New Revision/ }));
    };
    let dialog = await openCreate();
    await user.click(dialog.getByRole("radio", { name: /Minor/ }));
    await user.click(dialog.getByRole("radio", { name: /Major/ }));
    await act(async () => minor.release({ proposedRevisionNumber: "07.7" }));
    expect(dialog.queryByText("Rev 07.7")).toBeNull();
    await user.click(dialog.getByRole("radio", { name: /Minor/ }));
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    const question = screen.queryByRole("alertdialog");
    if (question) await user.click(within(question).getByRole("button", { name: /Discard/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await openCreate();
    expect(dialog.getByRole("radio", { name: /Major/ })).toHaveProperty("checked", true);
  });

  it("offers only the people of the role chosen last", async () => {
    const authors = held<unknown[]>();
    let calls = 0;
    const { user } = open({
      record: master([effective()]),
      gets: {
        "/users/directory": () => {
          calls += 1;
          return calls === 1 ? authors.answer() : Promise.resolve([{ id: 33, fullName: "Rana TEST", username: "rana.test", isActive: true }]);
        }
      }
    });
    await ready();
    await user.click(screen.getByRole("tab", { name: /^Workflow/ }));
    await user.click(screen.getByRole("button", { name: "Add assignment" }));
    const dialog = within(await screen.findByRole("dialog", { name: /Add Role Assignment/ }));
    await user.click(dialog.getByRole("combobox", { name: /role/i }));
    await user.click(screen.getByRole("option", { name: /Approver/ }));
    await act(async () => authors.release([{ id: 32, fullName: "Sara TEST", username: "sara.test", isActive: true }]));
    await user.click(dialog.getByRole("combobox", { name: /personnel|user|person/i }));
    expect(screen.getByRole("option", { name: /Rana TEST/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Sara TEST/ })).toBeNull();
  });

  it("says a change item was saved by someone else and offers Reload, keeping the typed item", async () => {
    const item = (version: number) => ({
      id: 4, documentRevisionId: 102, sectionNumber: "3", sectionTitle: "Scope", descriptionOfChange: "Wider scope",
      changeRationale: "New area", changeCategory: "Addition", status: "Draft", version
    });
    let version = 1;
    const { user, writes, state } = open({
      record: master([draft({ revisionSequence: 1 })]),
      gets: { "/document-control/revisions/102/change-items": () => Promise.resolve([item(version)]) }
    });
    await ready();
    await openMore(user);
    await user.click(screen.getByRole("menuitem", { name: "Change items" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Change items: Rev 02" }));
    await user.click(await dialog.findByRole("button", { name: "Add Change Item" }));
    await user.type(dialog.getByRole("textbox", { name: /Section #/ }), "7");
    state.writeAnswer = { status: 409, message: "The change item was saved by someone else." };
    await user.click(dialog.getByRole("button", { name: /Change status/ }));
    expect(await dialog.findByText(/saved by someone else/)).toBeTruthy();
    version = 2;
    await user.click(dialog.getByRole("button", { name: "Reload" }));
    state.writeAnswer = { status: 200, message: "" };
    await user.click(await dialog.findByRole("button", { name: /Change status/ }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes.map((w) => w.ifMatch)).toEqual(['"1"', '"2"']);
    expect(dialog.getByRole("textbox", { name: /Section #/ })).toHaveProperty("value", "7");
  });

  it("numbers the impact categories once and names the document under the heading", async () => {
    const { user } = open({ record: master([effective(), draft()]) });
    await ready();
    await openMore(user);
    await user.click(screen.getByRole("menuitem", { name: "Impact assessment" }));
    const dialog = within(await screen.findByRole("dialog", { name: /Revision impact assessment: Rev 02/ }));
    expect(await dialog.findByRole("heading", { name: "1. Procedure or method impact" })).toBeTruthy();
    expect(dialog.getByText("SOP-QC-014 \u00b7 Cleaning of the sampling booth")).toBeTruthy();
  });

  it("offers Reload when signing meets a newer task, and keeps the approver's effective date", async () => {
    let taskVersion = 3;
    const task = () => ({
      id: 9, documentRevisionId: 102, documentMasterId: 5, revisionNumber: "02", status: "Pending", purpose: "Revision",
      assignedApproverUserId: 90, assignedApproverFullName: "Mona TEST", assignedApproverUsername: "mona.test",
      assignedAt: "2026-12-20T10:00:00Z", targetEffectiveDate: "2027-02-01T00:00:00Z", version: taskVersion
    });
    const dossier = () => ({
      task: task(), revision: draft({ revisionStatus: "AwaitingApproval" }), master: master([]), controlledPdf: null,
      changeItems: [], impactAssessment: null, reviewHistory: [], activeSignature: null,
      readiness: {
        isReady: true, validationErrors: [], requiresElectronicSignature: true, hasActiveControlledPdf: true,
        isTechnicalReviewCompleted: true, areMandatoryFindingsResolved: true, isImpactAssessmentCompleted: true,
        areChangeItemsAddressed: true, isSegregationOfDutiesSatisfied: true
      }
    });
    const { user, writes, state } = open({
      record: master([effective(), draft({ revisionStatus: "AwaitingApproval" })]),
      userId: 90,
      gets: {
        "/signature-meanings": { "Approved:DocumentRevision": "I approve this document revision." },
        "/document-control/approvals": () => Promise.resolve([task()]),
        "/document-control/approvals/9/dossier": () => Promise.resolve(dossier())
      }
    });
    await ready();
    await user.click(await screen.findByRole("button", { name: /^Open approval workspace/ }));
    await user.click(await screen.findByRole("tab", { name: /Decision Controls/ }));
    await user.click(screen.getByRole("button", { name: "Approve Revision" }));
    const day = () => within(screen.getByRole("group", { name: /Effective Date/i })).getByRole("spinbutton", { name: "Day" });
    await user.type(day(), "15032027");
    expect(screen.getByText(/15 Mar 2027/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Sign & Approve/ }));
    const signature = within(await screen.findByRole("dialog", { name: /Electronic Signature/i }));
    await user.type(signature.getByLabelText(/^password/i), "Test-only-1");
    state.writeAnswer = { status: 409, message: "The approval task was saved by someone else." };
    await user.click(signature.getByRole("button", { name: /Sign/ }));
    expect(await signature.findByText(/saved by someone else/)).toBeTruthy();
    taskVersion = 4;
    await user.click(signature.getByRole("button", { name: "Reload" }));
    state.writeAnswer = { status: 200, message: "" };
    await user.type(signature.getByLabelText(/^password/i), "Test-only-1");
    await user.click(signature.getByRole("button", { name: /Sign/ }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes.map((w) => w.ifMatch)).toEqual(['"3"', '"4"']);
    expect((writes[1].body as { effectiveDate: string }).effectiveDate).toBe("2027-03-15T00:00:00.000Z");
  });
});
