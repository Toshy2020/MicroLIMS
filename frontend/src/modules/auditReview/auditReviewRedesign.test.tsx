import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuthProvider } from "../../contexts/AuthContext";
import { AuditTrailReviewDetailPage } from "./AuditTrailReviewDetailPage";
import { AuditTrailReviewsPage } from "./AuditTrailReviewsPage";
import { StartReviewDialog } from "./StartReviewDialog";
import {
  auditTrailReviewService,
  type AuditTrailReviewDto,
  type AuditTrailReviewFindingDto,
  type AuditTrailReviewListItemDto
} from "../../services/auditTrailReviewService";
import { formatUtcDateTime } from "../../utils/formatDate";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { getSignatureMeanings } from "../../services/signatureMeaningService";
import { AuditSearchService } from "../auditSearch/services/AuditSearchService";
import type { AuditLogItem } from "../auditSearch/types/auditTypes";

vi.mock("../../services/signatureMeaningService", () => ({ getSignatureMeanings: vi.fn() }));
vi.mock("../../services/auditTrailReviewService", () => ({
  auditTrailReviewService: {
    list: vi.fn(), get: vi.fn(), getEntries: vi.fn(), start: vi.fn(), addFinding: vi.fn(),
    sign: vi.fn(), closeFinding: vi.fn(), exportPdf: vi.fn()
  }
}));
vi.mock("../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: {
    getForEntity: vi.fn(), getTraceability: vi.fn(), getTraceabilityForEntity: vi.fn()
  }
}));

const entry = (id: number, from: string, to: string): AuditLogItem => ({
  id, entityName: "Sample", entityId: String(id), action: "Update",
  previousValue: JSON.stringify({ Status: from }), newValue: JSON.stringify({ Status: to }),
  userId: 3, userName: "Bob Analyst", userCurrentRole: "Analyst", userUsername: "bob",
  timestamp: "2026-10-05T14:20:00Z", batchNumber: null, controlNumber: null, sampleReferenceNumber: null,
  mediaLotNumber: null, referenceStrainCode: null, cryovialCode: null, sampleId: id, testOrderId: null,
  actionCategory: null, actorType: "User", correlationId: null, reason: `Reason ${id}`,
  entityIdNegative: false, correctedByAuditLogId: null
});
const entries = [entry(101, "Registered", "InTesting"), entry(102, "InTesting", "UnderReview")];

const finding = (over: Partial<AuditTrailReviewFindingDto> = {}): AuditTrailReviewFindingDto => ({
  id: 301, reviewId: 7, auditLogId: 101, note: "First note", status: "Open", closedComment: null,
  closedByUserId: null, closedByName: null, closedAtUtc: null, recordedByUserId: 10,
  recordedByName: "Quinn QA", recordedAtUtc: "2026-10-16T09:00:00Z", version: 0, ...over
});

const review = (over: Partial<AuditTrailReviewDto> = {}): AuditTrailReviewDto => ({
  id: 7, title: "Q4 Sample Audit Review", periodFromUtc: "2026-10-01T00:00:00Z",
  periodToUtc: "2026-10-15T23:59:00Z", scopeKind: "EntityName", scopeEntityName: "Sample", scopeRecordId: null,
  cutoffAuditLogId: 500, entryCount: 2, newerEntriesCount: 0, startedByUserId: 10, startedByName: "Quinn QA",
  startedAtUtc: "2026-10-16T08:00:00Z", status: "InProgress", outcome: null, conclusion: null, signedAtUtc: null,
  electronicSignatureId: null, signerFullName: null, signerUsername: null, signatureMeaningText: null, version: 4,
  findings: [], ...over
});

const listItem = (id: number): AuditTrailReviewListItemDto => ({
  id, title: `Review ${id}`, periodFromUtc: "2026-10-01T00:00:00Z", periodToUtc: "2026-10-15T23:59:00Z",
  scopeKind: "All", scopeEntityName: null, scopeRecordId: null, cutoffAuditLogId: 500, entryCount: id,
  newerEntriesCount: 0, findingCount: 0, openFindingCount: 0, startedByUserId: 10, startedByName: "Quinn QA",
  startedAtUtc: "2026-10-16T08:00:00Z", status: "InProgress", outcome: null, signedAtUtc: null,
  signerFullName: null, signatureMeaningText: null, version: 1
});

function seedAuth(withUserId = true) {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "");
  localStorage.setItem("microlims_token",
    `${b64({ alg: "none" })}.${b64({ role: "Qa", permission: ["Audit.View", "Audit.Review"] })}.x`);
  localStorage.setItem("microlims_username", "qa");
  if (withUserId) localStorage.setItem("microlims_user_id", "10");
}

function renderAt(path: string) {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Link to="/audit-trail-reviews/8">other review</Link>
          <Routes>
            <Route path="/audit-trail-reviews" element={<AuditTrailReviewsPage />} />
            <Route path="/audit-trail-reviews/:id" element={<AuditTrailReviewDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}
const detail = () => renderAt("/audit-trail-reviews/7");

const page = (items: AuditLogItem[], totalCount = items.length, pageNo = 1, pageSize = 25) =>
  ({ items, page: pageNo, pageSize, totalCount, totalPages: Math.ceil(totalCount / pageSize) });

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({ AuditTrailReviewed: "Recorded meaning" } as never);
  vi.mocked(auditTrailReviewService.get).mockResolvedValue(review());
  vi.mocked(auditTrailReviewService.getEntries).mockResolvedValue(page(entries));
  vi.mocked(AuditSearchService.getTraceability).mockResolvedValue({ nodes: [] } as never);
  vi.mocked(AuditSearchService.getForEntity).mockResolvedValue([]);
});
afterEach(cleanup);

describe("Audit review entries", () => {
  it("reaches page 2 at 50 rows per page from the server, using the server total", async () => {
    const user = userEvent.setup();
    seedAuth();
    const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => entry(from + i, "A", "B"));
    vi.mocked(auditTrailReviewService.getEntries).mockImplementation(async (_id, p = 1, size = 25) =>
      page(many((p - 1) * size + 1, Math.min(size, 60 - (p - 1) * size)), 60, p, size));
    detail();
    await screen.findByText(/1–25 of 60/);
    await user.click(screen.getByRole("combobox", { name: /Rows per page/i }));
    await user.click(await screen.findByRole("option", { name: "50" }));
    await screen.findByText(/1–50 of 60/);
    await user.click(screen.getByRole("button", { name: /next page/i }));
    expect(await screen.findByText(/51–60 of 60/)).toBeTruthy();
    expect(auditTrailReviewService.getEntries).toHaveBeenLastCalledWith(7, 2, 50, expect.any(AbortSignal));
  }, 30_000);

  it("opens a named panel with the old and new value of the clicked entry and returns focus", async () => {
    const user = userEvent.setup();
    seedAuth();
    detail();
    const open = await screen.findByRole("button", { name: "Open audit entry #102" });
    await user.click(open);
    const panel = await screen.findByRole("dialog", { name: /Audit Event #102/ });
    expect(panel.textContent).toContain("InTesting");
    expect(panel.textContent).toContain("UnderReview");
    expect(panel.textContent).not.toContain("Registered");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(open);
  });

  it("marks the panel's entry as a finding", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.addFinding).mockResolvedValue(finding({ auditLogId: 102 }));
    vi.mocked(auditTrailReviewService.get).mockResolvedValueOnce(review())
      .mockResolvedValue(review({ findings: [finding({ auditLogId: 102 })] }));
    detail();
    await user.click(await screen.findByRole("button", { name: "Open audit entry #102" }));
    const panel = await screen.findByRole("dialog", { name: /Audit Event #102/ });
    await user.click(within(panel).getByRole("button", { name: "Mark audit entry 102 as finding" }));
    const window = await screen.findByRole("dialog", { name: /Mark entry as finding/ });
    expect(window.textContent).toContain("#102");
    await user.type(within(window).getByLabelText(/Finding note/), "Wrong order");
    await user.click(within(window).getByRole("button", { name: "Record finding" }));
    await waitFor(() => expect(auditTrailReviewService.addFinding)
      .toHaveBeenCalledWith(7, { auditLogId: 102, note: "Wrong order" }));
    await waitFor(() => expect(
      within(screen.getByRole("dialog", { name: /Audit Event #102/ }))
        .getByRole("button", { name: "Mark audit entry 102 as finding" }).hasAttribute("disabled")
    ).toBe(true));
  });

  it("opens the record history from the panel and the review history from the page", async () => {
    const user = userEvent.setup();
    seedAuth();
    detail();
    await user.click(await screen.findByRole("button", { name: "Open audit entry #102" }));
    await user.click(await screen.findByRole("button", { name: /View Complete History/ }));
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledWith("Sample", "102"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(1));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Review history" }));
    await waitFor(() => expect(AuditSearchService.getForEntity).toHaveBeenCalledWith("AuditTrailReview", 7));
  });

  it("shows UTC times", async () => {
    seedAuth();
    detail();
    expect((await screen.findAllByText("05 Oct 2026, 14:20 UTC")).length).toBe(2);
  });
});

describe("Audit review signing", () => {
  const two = [finding(), finding({ id: 302, auditLogId: 102, note: "Second note" }),
    finding({ id: 303, auditLogId: 103, status: "Closed", closedComment: "ok" })];

  it("names the review and its open findings and signs the version shown", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValue(review({ findings: two, version: 9 }));
    vi.mocked(auditTrailReviewService.sign).mockResolvedValue(review({ status: "Signed", version: 10 }));
    detail();
    await user.click(await screen.findByRole("button", { name: "Sign review" }));
    const window = await screen.findByRole("dialog", { name: /Electronic signature/ });
    for (const text of ["ATR-7 · Q4 Sample Audit Review", "Record type: Sample", "2, cut-off audit entry #500",
      "3 recorded, 2 open", "01 Oct 2026, 00:00 UTC – 15 Oct 2026, 23:59 UTC"]) {
      expect(within(window).getByText(text)).toBeTruthy();
    }
    expect(within(window).getByText("2 findings still open: #301 (entry #101), #302 (entry #102)")).toBeTruthy();
    await user.type(within(window).getByLabelText(/Conclusion/), "Checked");
    await user.type(within(window).getByLabelText(/^Password/), "Secret#1");
    await user.click(within(window).getByRole("button", { name: "Sign review" }));
    await waitFor(() => expect(auditTrailReviewService.sign)
      .toHaveBeenCalledWith(7, { password: "Secret#1", conclusion: "Checked" }, 9));
  });

  it("on 409 shows the server text with Reload and keeps the conclusion", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValueOnce(review()).mockResolvedValueOnce(review())
      .mockResolvedValue(review({ version: 5 }));
    vi.mocked(auditTrailReviewService.sign)
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { message: "Changed by someone else." } } })
      .mockResolvedValue(review({ status: "Signed", version: 6 }));
    detail();
    await user.click(await screen.findByRole("button", { name: "Sign review" }));
    let window = await screen.findByRole("dialog", { name: /Electronic signature/ });
    await user.type(within(window).getByLabelText(/Conclusion/), "Kept text");
    await user.type(within(window).getByLabelText(/^Password/), "Secret#1");
    await user.click(within(window).getByRole("button", { name: "Sign review" }));
    const alert = (await screen.findByText("Changed by someone else.")).closest('[role="alert"]') as HTMLElement;
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const reload = within(alert).getByRole("button", { name: "Reload" });
    await waitFor(() => expect(document.activeElement).toBe(reload));
    await user.click(reload);
    await screen.findByText("ATR-7 · v5");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
    expect(screen.queryByText("Changed by someone else.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Sign review" }));
    window = await screen.findByRole("dialog", { name: /Electronic signature/ });
    expect((within(window).getByLabelText(/Conclusion/) as HTMLTextAreaElement).value).toBe("Kept text");
  });

  it("cannot sign while the meaning failed, and Retry loads it", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(getSignatureMeanings).mockReset();
    vi.mocked(getSignatureMeanings).mockRejectedValueOnce(new Error("x"));
    detail();
    await user.click(await screen.findByRole("button", { name: "Sign review" }));
    const window = await screen.findByRole("dialog", { name: /Electronic signature/ });
    await user.type(within(window).getByLabelText(/Conclusion/), "c");
    await user.type(within(window).getByLabelText(/^Password/), "p");
    await within(window).findByRole("button", { name: "Retry" });
    expect(within(window).getByRole("button", { name: "Sign review" }).hasAttribute("disabled")).toBe(true);
    let finish: () => void = () => {};
    vi.mocked(getSignatureMeanings).mockImplementation(() => new Promise((resolve) => {
      finish = () => resolve({ AuditTrailReviewed: "Recorded meaning" } as never);
    }));
    await user.click(within(window).getByRole("button", { name: "Retry" }));
    expect(await within(window).findByText("Loading the recorded signature statement...")).toBeTruthy();
    expect(within(window).getByRole("button", { name: "Sign review" }).hasAttribute("disabled")).toBe(true);
    await act(async () => finish());
    expect(await within(window).findByText("Recorded meaning")).toBeTruthy();
    expect(within(window).getByRole("button", { name: "Sign review" }).hasAttribute("disabled")).toBe(false);
  });

  it("does not offer signing without a user id", async () => {
    seedAuth(false);
    vi.mocked(auditTrailReviewService.get).mockResolvedValue(review());
    detail();
    await screen.findByText("ATR-7 · v4");
    expect(screen.queryByRole("button", { name: "Sign review" })).toBeNull();
  });

  it("keeps a PDF failure on the page", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.exportPdf).mockRejectedValue(new Error("x"));
    detail();
    await user.click(await screen.findByRole("button", { name: "Export PDF" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not export/);
  });
});

describe("Audit review windows ask before discarding", () => {
  const cancel = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) =>
    user.click(within(screen.getByRole("dialog", { name })).getByRole("button", { name: "Cancel" }));

  it("finding window", async () => {
    const user = userEvent.setup();
    seedAuth();
    detail();
    await user.click(await screen.findByRole("button", { name: "Mark audit entry 101 as finding" }));
    await screen.findByRole("dialog", { name: /Mark entry/ });
    await cancel(user, /Mark entry/);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Mark audit entry 101 as finding" }));
    await user.type(screen.getByLabelText(/Finding note/), "typed");
    await cancel(user, /Mark entry/);
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("close-finding window, which names the entry and the review", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValue(review({ findings: [finding()] }));
    detail();
    await user.click(await screen.findByRole("button", { name: "Close finding 301" }));
    const window = await screen.findByRole("dialog", { name: /Close finding #301/ });
    expect(within(window).getByText("Audit entry #101 in review ATR-7: Q4 Sample Audit Review")).toBeTruthy();
    await user.type(within(window).getByLabelText(/Closing comment/), "typed");
    await cancel(user, /Close finding/);
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });

  it("start window, with the local zone and the UTC period", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<PinnedLightTheme><StartReviewDialog open onClose={onClose} onSubmit={onSubmit} /></PinnedLightTheme>);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(screen.getByText(`Period times are in your local time (${zone}).`)).toBeTruthy();
    expect(screen.queryByText(/Period in UTC/)).toBeNull();
    await cancel(user, /Start audit/);
    expect(onClose).toHaveBeenCalledTimes(1);
    for (const [label, day] of [["Period from", "01102026"], ["Period to", "10102026"]]) {
      await user.type(within(screen.getByRole("group", { name: new RegExp(label) })).getByRole("spinbutton", { name: "Day" }), day);
    }
    await cancel(user, /Start audit/);
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /Keep|Cancel/ }));
    const preview = screen.getByText(/Period in UTC: .*UTC to .*UTC/).textContent;
    await user.type(screen.getByLabelText(/^Title/), "October");
    await user.click(screen.getByRole("button", { name: "Start review" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const sent = onSubmit.mock.calls[0][0] as { periodFromUtc: string; periodToUtc: string };
    expect(preview).toBe(`Period in UTC: ${formatUtcDateTime(sent.periodFromUtc)} to ${formatUtcDateTime(sent.periodToUtc)}`);
    // Nothing is left to discard after a successful start.
    expect(screen.queryByRole("alertdialog")).toBeNull();
  }, 30_000);
});

describe("Audit reviews list", () => {
  it("has no sort headers and goes back from an empty page", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.list).mockImplementation(async (p = 1) =>
      p === 1 ? Array.from({ length: 25 }, (_, i) => listItem(i + 1)) : []);
    renderAt("/audit-trail-reviews");
    await screen.findByText("Review 1");
    expect(within(screen.getByRole("columnheader", { name: "Title" })).queryByRole("button")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("There are no more reviews.")).toBeTruthy();
    expect(screen.getByText("Page 1")).toBeTruthy();
    expect(screen.getByText("Review 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
    const link = screen.getByRole("link", { name: "Review 1" });
    expect(link.getAttribute("tabindex")).toBe("-1");
    expect(link.closest("tr")?.getAttribute("tabindex")).toBe("0");
  });
});

describe("Audit review fix round 1", () => {
  const openSign = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole("button", { name: "Sign review" }));
    return screen.findByRole("dialog", { name: /Electronic signature/ });
  };

  it("re-reads the review before signing and shows and sends what is true now", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValueOnce(review())
      .mockResolvedValue(review({ findings: [finding()], version: 6 }));
    vi.mocked(auditTrailReviewService.sign).mockResolvedValue(review({ status: "Signed" }));
    detail();
    const window = await openSign(user);
    expect(within(window).getByText("1 recorded, 1 open")).toBeTruthy();
    await user.type(within(window).getByLabelText(/Conclusion/), "c");
    await user.type(within(window).getByLabelText(/^Password/), "p");
    await user.click(within(window).getByRole("button", { name: "Sign review" }));
    await waitFor(() => expect(auditTrailReviewService.sign)
      .toHaveBeenCalledWith(7, { password: "p", conclusion: "c" }, 6));
  });

  it("opens no window when the re-read fails, and shows a review signed meanwhile", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValueOnce(review())
      .mockRejectedValueOnce(new Error("x"))
      .mockResolvedValue(review({ status: "Signed", signerFullName: "Sam Signer" }));
    detail();
    await user.click(await screen.findByRole("button", { name: "Sign review" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not load/);
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Sign review" }));
    expect(await screen.findByText(/Sam Signer/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("disables Sign while the review failed to reload", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValueOnce(review()).mockRejectedValue(new Error("x"));
    vi.mocked(auditTrailReviewService.addFinding).mockResolvedValue(finding());
    detail();
    await user.click(await screen.findByRole("button", { name: "Mark audit entry 101 as finding" }));
    await user.type(screen.getByLabelText(/Finding note/), "n");
    await user.click(screen.getByRole("button", { name: "Record finding" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign review" }).hasAttribute("disabled")).toBe(true));
  });

  it("carries nothing over to another review", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockImplementation(async (id) => review({ id, title: `Review ${id}` }));
    detail();
    let window = await openSign(user);
    await user.type(within(window).getByLabelText(/Conclusion/), "for seven");
    await user.click(within(window).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("link", { name: "other review" }));
    await screen.findByText("ATR-8 · v4");
    window = await openSign(user);
    expect((within(window).getByLabelText(/Conclusion/) as HTMLTextAreaElement).value).toBe("");
  });

  it("keeps the chosen page size when Next is pressed before the answer", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.getEntries).mockImplementation((_id, p = 1, size = 25) =>
      size === 25 ? Promise.resolve(page(entries, 120, p, size)) : new Promise(() => {}));
    detail();
    await screen.findByText(/1–25 of 120/);
    await user.click(screen.getByRole("combobox", { name: /Rows per page/i }));
    await user.click(await screen.findByRole("option", { name: "50" }));
    await user.click(screen.getByRole("button", { name: /next page/i }));
    await waitFor(() => expect(auditTrailReviewService.getEntries)
      .toHaveBeenLastCalledWith(7, 2, 50, expect.any(AbortSignal)));
  });

  it("says what the history covers", async () => {
    const user = userEvent.setup();
    seedAuth();
    detail();
    await user.click(await screen.findByRole("button", { name: "Review history" }));
    expect(await screen.findByText(
      "This history covers the review record. Findings are listed on the review page.")).toBeTruthy();
  });

  it("can try Next again after the next page failed to load", async () => {
    const user = userEvent.setup();
    seedAuth();
    const full = (from: number) => Array.from({ length: 25 }, (_, i) => listItem(from + i));
    vi.mocked(auditTrailReviewService.list).mockResolvedValueOnce(full(1))
      .mockRejectedValueOnce(new Error("x")).mockResolvedValue(full(26));
    renderAt("/audit-trail-reviews");
    await screen.findByText("Review 1");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Review 26")).toBeTruthy();
  });
});

describe("Audit review fix round 2", () => {
  it("blocks the finding actions while the signing re-read runs", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValueOnce(review({ findings: [finding()] }))
      .mockImplementation(() => new Promise(() => {}));
    detail();
    await user.click(await screen.findByRole("button", { name: "Sign review" }));
    for (const name of ["Mark audit entry 102 as finding", "Close finding 301"]) {
      expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    }
    await user.click(screen.getByRole("button", { name: "Open audit entry #102" }));
    const panel = await screen.findByRole("dialog", { name: /Audit Event #102/ });
    expect(within(panel).getByRole("button", { name: "Mark audit entry 102 as finding" }).hasAttribute("disabled")).toBe(true);
  });

  it("says when the review was signed meanwhile and moves focus to the heading", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValueOnce(review())
      .mockResolvedValue(review({ status: "Signed", signerFullName: "Sam Signer" }));
    detail();
    await user.click(await screen.findByRole("button", { name: "Sign review" }));
    const message = await screen.findByText("This review has already been signed.");
    expect(message.closest('[role="status"]')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("describes the rows on screen while the next page is loading", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.getEntries).mockImplementation((_id, p = 1) =>
      p === 1 ? Promise.resolve(page(entries, 60)) : new Promise(() => {}));
    detail();
    await screen.findByText(/1–25 of 60/);
    await user.click(screen.getByRole("button", { name: /next page/i }));
    await waitFor(() => expect(auditTrailReviewService.getEntries)
      .toHaveBeenLastCalledWith(7, 2, 25, expect.any(AbortSignal)));
    expect(screen.getByText(/1–25 of 60/)).toBeTruthy();
    expect(screen.queryByText(/26–50 of 60/)).toBeNull();
  });

  it("counts one open finding in the singular", async () => {
    const user = userEvent.setup();
    seedAuth();
    vi.mocked(auditTrailReviewService.get).mockResolvedValue(review({ findings: [finding()] }));
    detail();
    await user.click(await screen.findByRole("button", { name: "Sign review" }));
    expect(await screen.findByText("1 finding still open: #301 (entry #101)")).toBeTruthy();
  });

  it("keeps every value in the narrow reviews list with merged columns", async () => {
    seedAuth();
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: /max-width:\s*1199/.test(query), media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
      dispatchEvent: () => false
    })) as typeof window.matchMedia;
    try {
      vi.mocked(auditTrailReviewService.list).mockResolvedValue([listItem(3)]);
      renderAt("/audit-trail-reviews");
      await screen.findByText("Review 3");
      expect(screen.getAllByRole("columnheader").map((h) => h.textContent))
        .toEqual(["Title and scope", "Period and activity", "Entries and findings", "Status"]);
      const row = screen.getByText("Review 3").closest("tr")!;
      for (const text of ["All", "01 Oct 2026, 00:00 UTC", "Quinn QA", "16 Oct 2026, 08:00 UTC", "0 (0 open)"]) {
        expect(row.textContent).toContain(text);
      }
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});
