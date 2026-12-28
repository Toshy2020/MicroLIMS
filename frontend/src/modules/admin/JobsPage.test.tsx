import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { JobsPage } from "./JobsPage";
import { BackgroundJobRunPage, BackgroundJobService, BackgroundJobStatus } from "./services/BackgroundJobService";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./services/BackgroundJobService", () => ({
  BackgroundJobService: { list: vi.fn(), runs: vi.fn(), run: vi.fn() }
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const base = {
  description: "d", classificationReason: "why", schedule: "Every 24 hours", lastRun: null,
  lastSuccessAt: null, lastFailureAt: null, lastPassFinishedAt: null, runningNow: false
};
const jobs: BackgroundJobStatus[] = [
  { ...base, name: "SessionTokenCleanupWorker", classification: "Housekeeping", canRunManually: true },
  { ...base, name: "EquipmentOverdueWorker", classification: "Gxp", canRunManually: false }
];

describe("JobsPage", () => {
  it("offers Run now for housekeeping jobs only", async () => {
    vi.mocked(BackgroundJobService.list).mockResolvedValue(jobs);
    render(<PinnedLightTheme><JobsPage /></PinnedLightTheme>);

    expect(await screen.findByText("EquipmentOverdueWorker")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Run now" })).toHaveLength(1);
    expect(screen.getByText("GxP (status only)")).toBeTruthy();
  });

  it("requires a reason before running, then sends it", async () => {
    vi.mocked(BackgroundJobService.list).mockResolvedValue(jobs);
    vi.mocked(BackgroundJobService.run).mockResolvedValue({
      id: 1, jobName: "SessionTokenCleanupWorker", startedAt: "2026-10-27T10:00:00Z", finishedAt: null,
      outcome: "Succeeded", itemsProcessed: 2, error: null, triggeredBy: "Manual", triggeredByUserId: 1, reason: "r"
    });
    render(<PinnedLightTheme><JobsPage /></PinnedLightTheme>);

    fireEvent.click(await screen.findByRole("button", { name: "Run now" }));
    const confirm = screen.getAllByRole("button", { name: "Run now" }).find((b) => b.closest("[role=dialog]"))!;
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByRole("textbox", { name: /Reason/ }), { target: { value: "Pre-audit cleanup" } });
    fireEvent.click(confirm);

    await waitFor(() => expect(BackgroundJobService.run).toHaveBeenCalledWith("SessionTokenCleanupWorker", "Pre-audit cleanup"));
  });

  it("opens the run history drawer", async () => {
    vi.mocked(BackgroundJobService.list).mockResolvedValue(jobs);
    vi.mocked(BackgroundJobService.runs).mockResolvedValue({ items: [], page: 1, pageSize: 20, totalCount: 0 });
    render(<PinnedLightTheme><JobsPage /></PinnedLightTheme>);

    fireEvent.click((await screen.findAllByRole("button", { name: "History" }))[0]);
    expect(await screen.findByText("No runs recorded yet.")).toBeTruthy();
  });

  it("shows LoadErrorAlert with Retry when run history fails instead of spinning forever", async () => {
    const user = userEvent.setup();
    vi.mocked(BackgroundJobService.list).mockResolvedValue(jobs);
    vi.mocked(BackgroundJobService.runs)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ items: [], page: 1, pageSize: 20, totalCount: 0 });
    render(<PinnedLightTheme><JobsPage /></PinnedLightTheme>);

    await user.click((await screen.findAllByRole("button", { name: "History" }))[0]);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not load the run history.");
    expect(screen.queryByRole("progressbar")).toBeNull();

    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No runs recorded yet.")).toBeTruthy();
  });

  it("ignores a late history response from an earlier job", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (page: BackgroundJobRunPage) => void;
    const first = new Promise<BackgroundJobRunPage>((resolve) => { resolveFirst = resolve; });
    const newerRun: BackgroundJobRunPage = {
      items: [{
        id: 2, jobName: "EquipmentOverdueWorker", startedAt: "2026-10-27T11:00:00Z", finishedAt: null,
        outcome: "Succeeded", itemsProcessed: 5, error: null, triggeredBy: "Schedule", triggeredByUserId: null, reason: null
      }],
      page: 1, pageSize: 20, totalCount: 1
    };
    vi.mocked(BackgroundJobService.list).mockResolvedValue(jobs);
    vi.mocked(BackgroundJobService.runs).mockImplementation((name) =>
      name === "SessionTokenCleanupWorker" ? first : Promise.resolve(newerRun)
    );
    render(<PinnedLightTheme><JobsPage /></PinnedLightTheme>);

    const historyButtons = await screen.findAllByRole("button", { name: "History" });
    await user.click(historyButtons[0]);
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(historyButtons[1]);
    expect(await screen.findByText("5")).toBeTruthy();
    expect(BackgroundJobService.runs).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveFirst({
        items: [{
          id: 1, jobName: "SessionTokenCleanupWorker", startedAt: "2026-10-27T10:00:00Z", finishedAt: null,
          outcome: "Failed", itemsProcessed: 99, error: "OLD_JOB_ERROR", triggeredBy: "Manual", triggeredByUserId: 1, reason: null
        }],
        page: 1, pageSize: 20, totalCount: 1
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText("OLD_JOB_ERROR")).toBeNull();
    expect(screen.getByText("5")).toBeTruthy();
  });

  it("renders null itemsProcessed as em dash, outcome via StatusBadge, and Retry on list failure", async () => {
    const user = userEvent.setup();
    vi.mocked(BackgroundJobService.list)
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce([{
        ...jobs[0],
        lastRun: {
          id: 1, jobName: jobs[0].name, startedAt: "2026-10-27T10:00:00Z", finishedAt: null,
          outcome: "Skipped", itemsProcessed: null, error: null, triggeredBy: "Schedule", triggeredByUserId: null, reason: null
        }
      }]);
    vi.mocked(BackgroundJobService.runs).mockResolvedValue({
      items: [{
        id: 1, jobName: jobs[0].name, startedAt: "2026-10-27T10:00:00Z", finishedAt: null,
        outcome: "Skipped", itemsProcessed: null, error: null, triggeredBy: "Schedule", triggeredByUserId: null, reason: null
      }],
      page: 1, pageSize: 20, totalCount: 1
    });

    render(<PinnedLightTheme><JobsPage /></PinnedLightTheme>);
    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const skipped = (await screen.findByText("Skipped")).closest("[data-status-tone]") as HTMLElement;
    expect(skipped.getAttribute("data-status-tone")).toBe("pending");
    expect(skipped.querySelector("svg")?.getAttribute("data-status-shape")).toBe("ended");

    await user.click(screen.getByRole("button", { name: "History" }));
    const historyTable = await screen.findByRole("table", { name: "Run history table" });
    expect(within(historyTable).getByText("—")).toBeTruthy();
  });
});
