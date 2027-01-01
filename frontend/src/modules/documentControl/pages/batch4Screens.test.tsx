import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MyReadingListPage } from "./MyReadingListPage";
import { TrainingMatrixPage } from "./TrainingMatrixPage";
import { DocumentAuditPage } from "./DocumentAuditPage";
import { mount, restoreServer, server } from "./screenTestServer";

// The reading list, the training matrix and the audit trail over their real services.

afterEach(() => {
  cleanup();
  restoreServer();
});

// ---------------------------------------------------------------- reading list

const assignment = (over: Record<string, unknown> = {}) => ({
  id: 14, documentMasterId: 8, microLimsDocumentId: "DOC-0000014", companyDocumentCode: "SOP-014", documentTitle: "Cleaning of the booth",
  documentRevisionId: 31, revisionNumber: "02", assignedUserId: 9, assignedUserName: "Karim TEST", assignmentType: "Reading",
  status: "Assigned", assignedDateUtc: "2026-12-20T08:00:00Z", dueDateUtc: "2027-01-06T00:00:00Z", isOverdue: false, daysRemainingOrOverdue: 7,
  createdByUserId: 1, createdByUserName: "A", createdAtUtc: "2026-12-20T08:00:00Z", openedAtUtc: null, ...over
});
const MINE = "/document-control/training-assignments/my-assignments";
const CONTEXT = "/document-control/acknowledgements/assignments/14/context";
const context = {
  assignmentId: 14, documentMasterId: 8, companyDocumentCode: "SOP-014", documentTitle: "Cleaning of the booth", documentRevisionId: 31,
  revisionNumber: "02", assignedUserId: 9, assignedUserName: "Karim TEST", assignmentStatus: "Assigned", dueDateUtc: "2027-01-06T00:00:00Z",
  controlledFileName: "sop.pdf", legalStatementText: "The statement the server chose.", canAcknowledge: true, openedAtUtc: "2026-12-29T09:00:00Z"
};
const revision = { id: 31, revisionNumber: "02", revisionStatus: "Effective", files: [{ id: 5, fileRole: "ControlledPdf", isActive: true, fileName: "sop.pdf" }] };

describe("reading list", () => {
  it("offers Acknowledge only once the server has recorded the opening", async () => {
    let opened: string | null = null;
    const api = server({ [MINE]: () => [assignment({ openedAtUtc: opened })], "/document-control/revisions/31": () => revision });
    const { user } = mount(<MyReadingListPage />);

    expect(await screen.findByText("Not opened yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Acknowledge:/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Read: SOP-014 Rev 02" }));
    const reader = await screen.findByRole("dialog");
    expect(await within(reader).findByTitle(/02/)).toBeTruthy();
    // Opening the window recorded nothing from the screen.
    expect(api.writes).toEqual([]);
    expect(api.reads.some((r) => r.url === "/document-control/files/5/view")).toBe(true);

    opened = "2026-12-29T09:00:00Z";
    await user.click(within(reader).getByRole("button", { name: "Close" }));
    expect(await screen.findByText("Opened 29 Dec 2026")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Read again: SOP-014 Rev 02" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Acknowledge: SOP-014 Rev 02" })).toBeTruthy();
  });

  it("signs the server's statement, and a refusal keeps what was typed", async () => {
    const api = server({ [MINE]: () => [assignment({ openedAtUtc: "2026-12-29T09:00:00Z" })], [CONTEXT]: () => context });
    api.state.write = { status: 400, message: "The revision is no longer effective." };
    const { user } = mount(<MyReadingListPage />);

    await user.click(await screen.findByRole("button", { name: "Acknowledge: SOP-014 Rev 02" }));
    const window = await screen.findByRole("dialog");
    expect(within(window).getByText('"The statement the server chose."')).toBeTruthy();
    const submit = within(window).getByRole("button", { name: "Submit acknowledgement" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    await user.click(within(window).getByRole("checkbox"));
    await user.type(within(window).getByLabelText(/remarks/i), "Understood.");
    await user.click(submit);

    expect(await within(window).findByText("The revision is no longer effective.")).toBeTruthy();
    expect((within(window).getByLabelText(/remarks/i) as HTMLTextAreaElement).value).toBe("Understood.");
    expect(api.writes[0]).toMatchObject({
      url: "/document-control/acknowledgements/assignments/14/submit",
      body: { assignmentId: 14, documentRevisionId: 31, confirmedLegalStatement: true, comments: "Understood." }
    });

    // Leaving with typed text asks first.
    await user.click(within(window).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/discard/i, { selector: "h2" })).toBeTruthy();
  });

  it("keeps Submit off when the server says it cannot be acknowledged", async () => {
    server({
      [MINE]: () => [assignment({ openedAtUtc: "2026-12-29T09:00:00Z" })],
      [CONTEXT]: () => ({ ...context, canAcknowledge: false, validationMessage: "Open the document PDF before you acknowledge it." })
    });
    const { user } = mount(<MyReadingListPage />);
    await user.click(await screen.findByRole("button", { name: "Acknowledge: SOP-014 Rev 02" }));
    const window = await screen.findByRole("dialog");
    expect(within(window).getByText("Open the document PDF before you acknowledge it.")).toBeTruthy();
    expect((within(window).getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect((within(window).getByRole("button", { name: "Submit acknowledgement" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says a viewed revision that is not in use is not for use", async () => {
    server({
      [MINE]: () => [assignment({ status: "SupersededIncomplete" })],
      "/document-control/revisions/31": () => ({ ...revision, revisionStatus: "Superseded" })
    });
    const { user } = mount(<MyReadingListPage />);
    await user.click(await screen.findByRole("button", { name: /^Replaced/ }));
    await user.click(screen.getByRole("button", { name: "Read: SOP-014 Rev 02" }));
    expect(within(await screen.findByRole("dialog")).getByText("Superseded, not for use")).toBeTruthy();
  });
});

// ---------------------------------------------------------------- matrix

const GRID = "/document-control/training-matrix/grid";
const grid = (over: Record<string, unknown> = {}) => ({
  users: [{ userId: 1, fullName: "Karim TEST", username: "karim", roleId: 2, roleName: "Analyst" }],
  documents: [
    { documentMasterId: 8, companyDocumentCode: "SOP-014", title: "Booth", currentEffectiveRevisionNumber: "02" },
    { documentMasterId: 9, companyDocumentCode: "SOP-017", title: "Suite", currentEffectiveRevisionNumber: "05" }
  ],
  cells: [{ userId: 1, documentMasterId: 8, cellStatus: "Overdue", dueDateUtc: "2026-12-18T00:00:00Z", companyDocumentCode: "SOP-014" }],
  totalUsers: 1, totalDocuments: 2, totalMatchingUsers: 214, totalMatchingDocuments: 38,
  totalCompliantCells: 702, totalPendingCells: 42, totalOverdueCells: 18, totalSupersededGapCells: 9, ...over
});

describe("training matrix", () => {
  it("takes its filter from the address, shows the server's totals and never calls a filtered cell unassigned", async () => {
    const api = server({ [GRID]: () => grid() });
    const { user, router } = mount(<TrainingMatrixPage />, "/?status=Overdue");

    const table = await screen.findByRole("table");
    expect(api.reads.find((r) => r.url === GRID)?.params).toEqual({ departmentId: undefined, complianceStatus: "Overdue" });
    expect(within(table).getByText("Due 18 Dec 2026")).toBeTruthy();
    expect(within(table).getByText("Other state")).toBeTruthy();
    expect(within(table).queryByText(/Not assigned/)).toBeNull();
    expect(screen.getByText("Showing 1 of 214 people and 2 of 38 documents.")).toBeTruthy();

    // A count is a filter.
    await user.click(screen.getByRole("button", { name: /Qualified.*702/ }));
    await waitFor(() => expect(router.state.location.search).toBe("?status=Qualified"));
  });
});

// ---------------------------------------------------------------- audit

const AUDIT = "/document-control/audit";
const event = {
  id: 1, eventUid: "EV-1", timestamp: "2026-12-28T09:14:02Z", actorType: "User", userName: "Sara TEST", action: "x", actionCode: "x",
  actionCategory: "Review", recordType: "DocumentReviewFinding", entityId: "7", documentMasterId: 8, documentCode: "SOP-014", revisionNumber: "03",
  reason: null, changes: []
};

describe("document audit", () => {
  it("reads its filters from the address, sends the to day plainly and says how much the file holds", async () => {
    const api = server({ [AUDIT]: () => ({ items: [event], totalCount: 12480, page: 1, pageSize: 20, totalPages: 624 }) });
    const { user, router } = mount(<DocumentAuditPage />, "/?search=SOP&category=Review&to=2026-12-30");

    expect((await screen.findByRole("link", { name: "SOP-014 · 03" })).getAttribute("href")).toBe("/document-control/documents/8");
    expect(api.reads[0].params).toMatchObject({ searchTerm: "SOP", actionCategory: "Review", dateTo: "2026-12-30", page: 1, pageSize: 20 });
    expect(screen.getByText(/28 Dec 2026.*09:14.*UTC/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Export first 5,000 rows (CSV)" }));
    await waitFor(() => expect(api.writes[0].body).toEqual({ searchTerm: "SOP", actionCategory: "Review", dateTo: "2026-12-30" }));

    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });
});
