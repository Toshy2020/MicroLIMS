import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../services/signatureMeaningService";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AccessReviewPage } from "./AccessReviewPage";
import { AccessReviewDetail, AccessReviewListItem, AccessReviewService, AccessReviewUserEntry } from "./services/AccessReviewService";

vi.mock("./services/AccessReviewService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./services/AccessReviewService")>();
  return {
    ...actual,
    AccessReviewService: { list: vi.fn(), get: vi.fn(), generate: vi.fn(), addFinding: vi.fn(), updateFinding: vi.fn(), sign: vi.fn(), exportCsv: vi.fn() }
  };
});
vi.mock("../../services/signatureMeaningService", () => ({ getSignatureMeanings: vi.fn() }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ fullName: "Quinn QA", username: "qa", role: "Reviewer" }), useOptionalAuth: () => undefined }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => {
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({ AccessReviewSigned: "Access review signed" } as SignatureMeaningCatalogue);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const summary = { totalUsers: 3, activeUsers: 2, inactiveUsers: 1, dormantUsers: 1, neverLoggedInUsers: 0, sodConflictUsers: 1 };

const user = (over: Partial<AccessReviewUserEntry>): AccessReviewUserEntry => ({
  userId: 1, username: "admin", fullName: "Ada Admin", isActive: true, deactivatedAt: null, roleId: 1, roleName: "System Administrator",
  roleType: "SystemAdministrator", permissions: [{ code: "Users.Manage", hidden: false }, { code: "Discussions.View", hidden: true }],
  sections: [], lastSuccessfulLogin: "2026-10-27T08:00:00Z", neverLoggedIn: false, dormant: false, daysSinceLastActivity: 1,
  statusHistory: [], sodConflicts: [], ...over
});

const users = [
  user({}),
  user({ userId: 2, username: "dormant", fullName: "Dora Dormant", roleName: "Analyst", roleType: "Analyst", dormant: true, daysSinceLastActivity: 200,
    permissions: [{ code: "Samples.Receive", hidden: false }], sections: [{ departmentId: 1, departmentName: "Microbiology", sectionId: 1, sectionName: "EM", physchemArea: null }] }),
  user({ userId: 3, username: "gone", fullName: "Gus Gone", isActive: false, deactivatedAt: "2026-07-30T00:00:00Z", roleName: "Analyst", roleType: "Analyst",
    statusHistory: [{ timestamp: "2026-07-30T00:00:00Z", action: "USER_DISABLED", byUserId: 1, reason: "Left", detail: null }] }),
  user({ userId: 4, username: "conflict", fullName: "Connie Conflict", sodConflicts: ["Users.Manage + Samples.Approve"] })
];

const detail = (over: Partial<AccessReviewDetail> = {}): AccessReviewDetail => ({
  id: 7, generatedAt: "2026-10-28T09:00:00Z", generatedByUserId: 1, generatedByName: "Ada Admin", periodLabel: "2026 Q4", status: "Draft",
  reviewerUserId: null, reviewerName: null, signedAt: null, electronicSignatureId: null, conclusion: null,
  snapshotSha256: "a".repeat(64), snapshotIntact: true,
  snapshot: { reportVersion: 1, generatedAt: "2026-10-28T09:00:00Z", periodLabel: "2026 Q4", dormantDays: 90, statusHistoryMonths: 12, summary, users },
  findings: [], canDecide: true, ...over
});

const listItem: AccessReviewListItem = {
  id: 7, generatedAt: "2026-10-28T09:00:00Z", generatedByUserId: 1, generatedByName: "Ada Admin", periodLabel: "2026 Q4", status: "Draft",
  reviewerUserId: null, reviewerName: null, signedAt: null, findingCount: 0, summary, canDecide: true
};

async function openReview(d: AccessReviewDetail = detail()) {
  vi.mocked(AccessReviewService.list).mockResolvedValue([{ ...listItem, status: d.status }]);
  vi.mocked(AccessReviewService.get).mockResolvedValue(d);
  render(<PinnedLightTheme><AccessReviewPage /></PinnedLightTheme>);
  fireEvent.click(await screen.findByRole("button", { name: "Open 2026 Q4" }));
  await screen.findByRole("table", { name: "Accounts in the report" });
}

describe("AccessReviewPage", () => {
  it("lists the reviews with status and flag counts", async () => {
    vi.mocked(AccessReviewService.list).mockResolvedValue([listItem]);
    render(<PinnedLightTheme><AccessReviewPage /></PinnedLightTheme>);
    expect(await screen.findByText("2026 Q4")).toBeTruthy();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText(/1 dormant, 0 never signed in, 1 SoD/)).toBeTruthy();
  });

  it("requires a reason to generate, then opens the new draft", async () => {
    vi.mocked(AccessReviewService.list).mockResolvedValue([]);
    vi.mocked(AccessReviewService.generate).mockResolvedValue(detail());
    render(<PinnedLightTheme><AccessReviewPage /></PinnedLightTheme>);
    fireEvent.click(await screen.findByRole("button", { name: "Generate review" }));
    const generate = screen.getByRole("button", { name: "Generate" }) as HTMLButtonElement;
    expect(generate.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Period label/), { target: { value: "2026 Q4" } });
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "Quarterly review" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() => expect(AccessReviewService.generate).toHaveBeenCalledWith("2026 Q4", "Quarterly review"));
    expect(await screen.findByRole("table", { name: "Accounts in the report" })).toBeTruthy();
  });

  it("shows each account with role, permissions (hidden marked), sections and flags", async () => {
    await openReview();
    const table = screen.getByRole("table", { name: "Accounts in the report" });
    expect(within(table).getByText("Dora Dormant")).toBeTruthy();
    expect(within(table).getAllByText(/Users.Manage, Discussions.View \(hidden\)/).length).toBe(3);
    expect(within(table).getByText("Microbiology / EM")).toBeTruthy();
    expect(within(table).getByText("Dormant")).toBeTruthy();
    expect(within(table).getByText("SoD: Users.Manage + Samples.Approve")).toBeTruthy();
    expect(within(table).getByText(/USER_DISABLED/)).toBeTruthy();
  });

  it("filters by text, status and flagged-only", async () => {
    await openReview();
    const table = () => screen.getByRole("table", { name: "Accounts in the report" });

    fireEvent.click(screen.getByLabelText("Flagged only"));
    expect(within(table()).queryByText("Ada Admin")).toBeNull();
    expect(within(table()).getByText("Dora Dormant")).toBeTruthy();
    expect(within(table()).getByText("Connie Conflict")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Flagged only"));

    fireEvent.change(screen.getByLabelText("Search accounts"), { target: { value: "gus" } });
    expect(within(table()).getByText("Gus Gone")).toBeTruthy();
    expect(within(table()).queryByText("Ada Admin")).toBeNull();
  });

  it("records a finding while the review is a draft", async () => {
    await openReview();
    vi.mocked(AccessReviewService.addFinding).mockResolvedValue({
      id: 1, reviewId: 7, userId: 2, username: "dormant", kind: "Dormant", detail: "Not used", action: "ChangeRequested", note: "Disable",
      recordedByUserId: 5, recordedAt: "2026-10-28T10:00:00Z"
    });
    fireEvent.click(screen.getByRole("button", { name: "Add finding for dormant" }));
    const record = screen.getByRole("button", { name: "Record finding" }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/^Detail/), { target: { value: "Not used" } });
    fireEvent.mouseDown(screen.getByRole("combobox", { name: /Action/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Change requested" }));
    expect((screen.getByRole("button", { name: "Record finding" }) as HTMLButtonElement).disabled).toBe(true); // note required
    fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: "Disable" } });
    fireEvent.click(screen.getByRole("button", { name: "Record finding" }));
    await waitFor(() => expect(AccessReviewService.addFinding).toHaveBeenCalledWith(7, {
      userId: 2, kind: "Dormant", detail: "Not used", action: "ChangeRequested", note: "Disable"
    }));
  });

  it("signs with the conclusion and password", async () => {
    const u = userEvent.setup();
    await openReview();
    vi.mocked(AccessReviewService.sign).mockResolvedValue(detail({ status: "Signed", reviewerName: "Quinn QA", signedAt: "2026-10-28T11:00:00Z", conclusion: "Appropriate" }));
    await u.click(screen.getByRole("button", { name: "Sign review" }));
    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Sign review$/ });
    // Detailed layout shows the server meaning in the Signature meaning card, and structured record facts.
    expect(await within(dialog).findByText("Access review signed")).toBeTruthy();
    expect(within(dialog).getByText("Signature meaning").parentElement?.textContent).toBe("Signature meaningAccess review signed");
    expect(within(dialog).getByText("2026 Q4")).toBeTruthy();
    expect(within(dialog).getByText("1 dormant, 0 never signed in, 1 SoD")).toBeTruthy();
    expect(within(dialog).queryByText("I have reviewed this access review report and its findings and attest to the conclusion below.")).toBeNull();
    await u.type(within(dialog).getByLabelText("Conclusion"), "Appropriate");
    await u.type(within(dialog).getByLabelText(/^Password/), "Secret#1");
    await u.click(within(dialog).getByRole("button", { name: "Sign review" }));
    await waitFor(() => expect(AccessReviewService.sign).toHaveBeenCalledWith(7, "Secret#1", "Appropriate"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText(/Signed by Quinn QA/)).toBeTruthy();
    // A signed review offers neither signing nor findings.
    expect(screen.queryByRole("button", { name: "Sign review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add finding for dormant" })).toBeNull();
  });

  it("offers no signing or findings on a signed review, and exports it", async () => {
    await openReview(detail({ status: "Signed", reviewerName: "Quinn QA", signedAt: "2026-10-28T11:00:00Z", conclusion: "Appropriate" }));
    expect(screen.queryByRole("button", { name: "Sign review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add finding for dormant" })).toBeNull();
    vi.mocked(AccessReviewService.exportCsv).mockResolvedValue();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(AccessReviewService.exportCsv).toHaveBeenCalledWith(7);
  });

  it("warns when the stored report no longer matches its checksum", async () => {
    await openReview(detail({ snapshotIntact: false }));
    expect(screen.getByText(/no longer matches its checksum/)).toBeTruthy();
  });

  it("access review hides sign for an administrator when QA decides", async () => {
    const user = userEvent.setup();
    const readOnlyDetail = detail({ canDecide: false });
    vi.mocked(AccessReviewService.list).mockResolvedValue([{ ...listItem, canDecide: false }]);
    vi.mocked(AccessReviewService.get).mockResolvedValue(readOnlyDetail);

    render(<PinnedLightTheme><AccessReviewPage /></PinnedLightTheme>);

    await user.click(await screen.findByRole("button", { name: "Open 2026 Q4" }));
    await screen.findByRole("table", { name: "Accounts in the report" });

    expect(screen.getByText("Access reviews are decided and signed by Quality Assurance.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign review" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add finding/i })).toBeNull();
  });

  it("Access review line shows the second-factor state", async () => {
    const userWithMfa = detail({
      snapshot: {
        reportVersion: 1,
        generatedAt: "2026-10-28T09:00:00Z",
        periodLabel: "2026 Q4",
        dormantDays: 90,
        statusHistoryMonths: 12,
        summary,
        users: [
          user({ userId: 1, username: "admin", fullName: "Ada Admin", mfaState: "Enrolled" }),
          user({ userId: 2, username: "dormant", fullName: "Dora Dormant", mfaState: "Overdue" })
        ]
      }
    });
    await openReview(userWithMfa);
    const table = screen.getByRole("table", { name: "Accounts in the report" });
    expect(within(table).getByText("Second factor")).toBeTruthy();
    expect(within(table).getByText("Set up")).toBeTruthy();
    expect(within(table).getByText("Overdue")).toBeTruthy();
  });

  it("Access review line shows \"Not recorded\" for reviews stored before this field existed", async () => {
    const legacyDetail = detail({
      snapshot: {
        reportVersion: 1,
        generatedAt: "2026-10-28T09:00:00Z",
        periodLabel: "2026 Q4",
        dormantDays: 90,
        statusHistoryMonths: 12,
        summary,
        users: [user({ userId: 1, username: "admin", fullName: "Ada Admin", mfaState: "" })]
      }
    });
    await openReview(legacyDetail);
    const table = screen.getByRole("table", { name: "Accounts in the report" });
    expect(within(table).getByText("Not recorded")).toBeTruthy();
  });

  it("Access review line shows the sign-in method and the emergency flag", async () => {
    await openReview(detail({
      snapshot: {
        reportVersion: 1, generatedAt: "2026-10-28T09:00:00Z", periodLabel: "2026 Q4", dormantDays: 90, statusHistoryMonths: 12, summary,
        users: [
          user({ userId: 1, username: "admin", fullName: "Ada Admin", signInMethod: "Directory", isEmergencyAccount: true }),
          user({ userId: 2, username: "dormant", fullName: "Dora Dormant", signInMethod: "Local" })
        ]
      }
    }));
    const table = screen.getByRole("table", { name: "Accounts in the report" });
    expect(within(table).getByText("Company login, emergency account")).toBeTruthy();
    expect(within(table).getByText("Laboratory login")).toBeTruthy();
  });

  it("shows Not signed for unsigned reviews, em dash for missing finding fields, and StatusBadge for account status", async () => {
    await openReview(detail({
      findings: [{ id: 1, reviewId: 7, userId: 2, username: null as unknown as string, kind: "Other", detail: "Check", action: "NoChange", note: null, recordedByUserId: 1, recordedAt: "2026-10-28T10:00:00Z" }]
    }));
    const reviewsTable = screen.getByRole("table", { name: "Access reviews" });
    expect(within(reviewsTable).getByText("Not signed")).toBeTruthy();

    const accountsTable = screen.getByRole("table", { name: "Accounts in the report" });
    const inactivePill = within(accountsTable).getByText("Inactive").closest("[data-status-tone]") as HTMLElement;
    expect(inactivePill.getAttribute("data-status-tone")).toBe("pending");
    expect(inactivePill.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");

    const findingsTable = screen.getByRole("table", { name: "Findings" });
    expect(within(findingsTable).getAllByText("—").length).toBeGreaterThanOrEqual(2);
  });

  it("shows LoadErrorAlert with Retry and clears stale review when opening another review fails", async () => {
    const u = userEvent.setup();
    const second = { ...listItem, id: 8, periodLabel: "2026 Q3" };
    vi.mocked(AccessReviewService.list).mockResolvedValue([listItem, second]);
    vi.mocked(AccessReviewService.get)
      .mockResolvedValueOnce(detail())
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(detail({ id: 8, periodLabel: "2026 Q3" }));

    render(<PinnedLightTheme><AccessReviewPage /></PinnedLightTheme>);
    await u.click(await screen.findByRole("button", { name: "Open 2026 Q4" }));
    await screen.findByRole("table", { name: "Accounts in the report" });

    await u.click(screen.getByRole("button", { name: "Open 2026 Q3" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not open the review.");
    expect(screen.queryByRole("table", { name: "Accounts in the report" })).toBeNull();

    await u.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "2026 Q3" })).toBeTruthy();
  });

  it("shows warning/error ToneBadge with warning icon for non-zero problem counts and plain text for zero", async () => {
    await openReview(detail());
    const dormant = screen.getByText("1 dormant").closest("[data-status-tone]") as HTMLElement;
    expect(dormant.getAttribute("data-status-tone")).toBe("inconclusive");
    expect(dormant.querySelector("svg")?.getAttribute("data-status-shape")).toBe("warning");

    const sod = screen.getByText("1 SoD conflicts").closest("[data-status-tone]") as HTMLElement;
    expect(sod.getAttribute("data-status-tone")).toBe("detected");
    expect(sod.querySelector("svg")?.getAttribute("data-status-shape")).toBe("warning");

    const never = screen.getByText("0 never signed in");
    expect(never.closest("[data-status-tone]")).toBeNull();
    expect(never.querySelector("svg")).toBeNull();
  });

  it("shows warning ToneBadge when neverLoggedInUsers is above zero and plain text when dormant and SoD are zero", async () => {
    const d = detail();
    await openReview({
      ...d,
      snapshot: {
        ...d.snapshot,
        summary: { ...summary, dormantUsers: 0, neverLoggedInUsers: 2, sodConflictUsers: 0 }
      }
    });

    const never = screen.getByText("2 never signed in").closest("[data-status-tone]") as HTMLElement;
    expect(never.getAttribute("data-status-tone")).toBe("inconclusive");
    expect(never.querySelector("svg")?.getAttribute("data-status-shape")).toBe("warning");

    expect(screen.getByText("0 dormant").closest("[data-status-tone]")).toBeNull();
    expect(screen.getByText("0 SoD conflicts").closest("[data-status-tone]")).toBeNull();
  });
});
