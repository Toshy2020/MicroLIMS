import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { DashboardLabProvider, makeDashboardLab } from "./DashboardLabContext";
import { DashboardService } from "./services/DashboardService";
import type { ReviewerDashboard, ReviewerQueueItem } from "./types/dashboard";
import { ReviewerDashboardPage } from "./ReviewerDashboardPage";

// Network boundary only.
vi.mock("./services/DashboardService", () => ({
  DashboardService: { getReviewerDashboard: vi.fn() }
}));

const getReviewerDashboard = vi.mocked(DashboardService.getReviewerDashboard);

function row(sampleId: number, ref: string, exceptionCount: number, groups: Array<[string, number]> = []): ReviewerQueueItem {
  return {
    sampleId, referenceNumber: ref, subjectName: `Subject ${ref}`, category: "FinishedProduct",
    submittedForReviewAt: "2026-12-10T08:00:00Z", ageMinutes: 90, priority: "Normal", worstResultLevel: null,
    analystNames: ["Dana"], tests: [], sectionId: 10, sectionName: "Microbiology", exceptionCount,
    exceptionGroups: groups.map(([group, count]) => ({ group, count }))
  };
}

function dashboard(rows: ReviewerQueueItem[], over: Partial<ReviewerDashboard> = {}): ReviewerDashboard {
  return {
    pendingReviewCount: rows.length, overdueReviewCount: 0, dueTodayCount: 0, retestsInProgressCount: 0,
    completedTodayCount: 0, reviewQueue: rows, reviewQueuePage: 1, reviewQueuePageSize: 25,
    reviewQueueTotalCount: rows.length, attentionItems: [], recentlyReviewed: [], ...over
  };
}

function mount() {
  return render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={["/dashboard"]}>
        <DashboardLabProvider value={makeDashboardLab("MICRO", [])}>
          <ReviewerDashboardPage />
        </DashboardLabProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

const refsInOrder = () =>
  screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("link")[0].textContent);

beforeEach(() => getReviewerDashboard.mockReset());
afterEach(cleanup);

describe("reviewer queue exceptions column", () => {
  it("shows each row's count with its group split, and 0 for a clean row", async () => {
    getReviewerDashboard.mockResolvedValue(dashboard([
      row(1, "FP1", 3, [["Values", 2], ["Incubation", 1]]),
      row(2, "FP2", 0)
    ]));
    mount();

    expect(await screen.findByRole("columnheader", { name: /Exceptions/ })).toBeTruthy();
    const withExceptions = screen.getByRole("group", { name: "3 exceptions: Values 2, Incubation 1" });
    expect(withExceptions.textContent).toBe("3");
    expect(screen.getByRole("group", { name: "No exceptions" }).textContent).toBe("0");
  });

  it("shows the group names in a tooltip, and the count is reachable by keyboard", async () => {
    const user = userEvent.setup();
    getReviewerDashboard.mockResolvedValue(dashboard([row(1, "FP1", 3, [["Values", 2], ["Incubation", 1]])]));
    mount();

    const count = await screen.findByRole("group", { name: /3 exceptions/ });
    // Reached by keyboard alone.
    for (let presses = 0; presses < 30 && document.activeElement !== count; presses += 1) await user.tab();
    expect(document.activeElement).toBe(count);
    await user.hover(count);
    expect((await screen.findByRole("tooltip")).textContent).toBe("Values: 2, Incubation: 1");
  });

  it("keeps the server's order by default and sorts the page by count from the column header", async () => {
    const user = userEvent.setup();
    getReviewerDashboard.mockResolvedValue(dashboard([row(1, "FP1", 1), row(2, "FP2", 3), row(3, "FP3", 0)]));
    mount();

    await screen.findByText("FP1");
    expect(refsInOrder()).toEqual(["FP1", "FP2", "FP3"]);

    const sort = screen.getByRole("button", { name: /Exceptions/ });
    await user.click(sort);
    expect(refsInOrder()).toEqual(["FP2", "FP1", "FP3"]);
    expect(screen.getByRole("columnheader", { name: /Exceptions/ }).getAttribute("aria-sort")).toBe("descending");

    await user.click(sort);
    expect(refsInOrder()).toEqual(["FP3", "FP1", "FP2"]);
    expect(screen.getByRole("columnheader", { name: /Exceptions/ }).getAttribute("aria-sort")).toBe("ascending");

    await user.click(sort);
    expect(refsInOrder()).toEqual(["FP1", "FP2", "FP3"]);
  });

  it("pages the queue and reads the next page from the server", async () => {
    const user = userEvent.setup();
    getReviewerDashboard.mockImplementation(async (_lab, page = 1) =>
      dashboard([row(page * 10, `P${page}`, page)], { reviewQueuePage: page, reviewQueuePageSize: 25, reviewQueueTotalCount: 60 }));
    mount();

    expect(await screen.findByText("Page 1 of 3 (60 samples)")).toBeTruthy();
    expect(screen.getByText(/Central Review Queue \(60\)/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Previous" }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("Page 2 of 3 (60 samples)")).toBeTruthy();
    expect(screen.getByText("P2")).toBeTruthy();
    await waitFor(() => expect(getReviewerDashboard).toHaveBeenLastCalledWith("MICRO", 2, undefined, expect.any(AbortSignal)));
  });

  it("shows no paging controls when the queue fits one page", async () => {
    getReviewerDashboard.mockResolvedValue(dashboard([row(1, "FP1", 1)]));
    mount();
    await screen.findByText("FP1");
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });
});
