import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import { JobsPage } from "./JobsPage";
import { BackgroundJobService, type BackgroundJobRunPage, type BackgroundJobStatus } from "./services/BackgroundJobService";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./services/BackgroundJobService", () => ({
  BackgroundJobService: { list: vi.fn(), runs: vi.fn(), run: vi.fn() }
}));

const jobs: BackgroundJobStatus[] = [
  {
    name: "SessionTokenCleanupWorker",
    description: "Clears expired refresh tokens",
    classification: "Housekeeping",
    classificationReason: "No laboratory record changes",
    schedule: "Every 24 hours",
    lastRun: {
      id: 10,
      jobName: "SessionTokenCleanupWorker",
      startedAt: "2026-10-27T10:00:00Z",
      finishedAt: "2026-10-27T10:00:05Z",
      outcome: "Succeeded",
      itemsProcessed: 42,
      error: null,
      triggeredBy: "Schedule",
      triggeredByUserId: null,
      reason: null
    },
    lastSuccessAt: "2026-10-27T10:00:05Z",
    lastFailureAt: null,
    lastPassFinishedAt: "2026-10-27T10:00:05Z",
    runningNow: false,
    canRunManually: true
  },
  {
    name: "EquipmentOverdueWorker",
    description: "Flags overdue calibrations",
    classification: "Gxp",
    classificationReason: "Updates GMP status flags",
    schedule: "Every 1 hour",
    lastRun: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastPassFinishedAt: null,
    runningNow: true,
    canRunManually: false
  }
];

const historyPage: BackgroundJobRunPage = {
  items: [
    {
      id: 101,
      jobName: "SessionTokenCleanupWorker",
      startedAt: "2026-10-27T10:00:00Z",
      finishedAt: "2026-10-27T10:00:05Z",
      outcome: "Succeeded",
      itemsProcessed: 42,
      error: null,
      triggeredBy: "Manual",
      triggeredByUserId: 1,
      reason: "Pre-audit cleanup"
    },
    {
      id: 102,
      jobName: "SessionTokenCleanupWorker",
      startedAt: "2026-10-26T09:00:00Z",
      finishedAt: "2026-10-26T09:00:03Z",
      outcome: "Failed",
      itemsProcessed: null,
      error: "Connection reset",
      triggeredBy: "Schedule",
      triggeredByUserId: null,
      reason: null
    }
  ],
  page: 1,
  pageSize: 20,
  totalCount: 2
};

function renderPage() {
  return render(
    <ThemeProvider theme={lightTheme}>
      <JobsPage />
    </ThemeProvider>
  );
}

describe("JobsPage characterization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders loading state before jobs resolve", () => {
    vi.mocked(BackgroundJobService.list).mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Background jobs" })).toBeNull();
  });

  it("renders error alert when loading jobs fails", async () => {
    vi.mocked(BackgroundJobService.list).mockRejectedValue(new Error("boom"));
    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not load the background jobs. Reload the page to try again."
    );
  });

  it("renders all columns and scoped cells per row in server order", async () => {
    vi.mocked(BackgroundJobService.list).mockResolvedValue(jobs);
    renderPage();

    const table = await screen.findByRole("table", { name: "Background jobs" });
    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(headers).toEqual([
      "Job",
      "Type",
      "Schedule",
      "Last run",
      "Last success",
      "Last failure",
      "Actions"
    ]);

    const bodyRows = within(table).getAllByRole("row").slice(1);
    expect(bodyRows).toHaveLength(2);

    const row1Cells = within(bodyRows[0]).getAllByRole("cell");
    expect(row1Cells[0].textContent).toContain("SessionTokenCleanupWorker");
    expect(row1Cells[0].textContent).toContain("Clears expired refresh tokens");
    expect(row1Cells[1].textContent).toBe("Housekeeping");
    expect(row1Cells[1].querySelector("[title]")?.getAttribute("title")).toBe("No laboratory record changes");
    expect(row1Cells[2].textContent).toBe("Every 24 hours");
    expect(row1Cells[3].textContent).toContain("Succeeded");
    expect(row1Cells[3].textContent).toMatch(/27 Oct 2026/);
    expect(row1Cells[4].textContent).toMatch(/27 Oct 2026/);
    expect(row1Cells[5].textContent).toBe("Never");
    expect(within(row1Cells[6]).getByRole("button", { name: "History" })).toBeTruthy();
    expect(within(row1Cells[6]).getByRole("button", { name: "Run now" })).toBeTruthy();

    const row2Cells = within(bodyRows[1]).getAllByRole("cell");
    expect(row2Cells[0].textContent).toContain("EquipmentOverdueWorker");
    expect(row2Cells[0].textContent).toContain("Flags overdue calibrations");
    expect(row2Cells[1].textContent).toBe("GxP (status only)");
    expect(row2Cells[1].querySelector("[title]")?.getAttribute("title")).toBe("Updates GMP status flags");
    expect(row2Cells[2].textContent).toBe("Every 1 hour");
    expect(row2Cells[3].textContent).toBe("Running now");
    expect(row2Cells[4].textContent).toBe("Never");
    expect(row2Cells[5].textContent).toBe("Never");
    expect(within(row2Cells[6]).getByRole("button", { name: "History" })).toBeTruthy();
    expect(within(row2Cells[6]).queryByRole("button", { name: "Run now" })).toBeNull();
  });

  it("disables Run now for a manual housekeeping job that is currently running", async () => {
    vi.mocked(BackgroundJobService.list).mockResolvedValue([
      { ...jobs[0], runningNow: true }
    ]);
    renderPage();

    const table = await screen.findByRole("table", { name: "Background jobs" });
    const row = within(table).getAllByRole("row")[1];
    expect((within(row).getByRole("button", { name: "Run now" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("renders run history drawer table columns, rows, missing items, errors and reasons", async () => {
    const user = userEvent.setup();
    vi.mocked(BackgroundJobService.list).mockResolvedValue(jobs);
    vi.mocked(BackgroundJobService.runs).mockResolvedValue(historyPage);
    renderPage();

    const table = await screen.findByRole("table", { name: "Background jobs" });
    const row1 = within(table).getAllByRole("row")[1];
    await user.click(within(row1).getByRole("button", { name: "History" }));

    const historyTable = await screen.findByRole("table", { name: "Run history table" });
    expect(within(historyTable).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Started",
      "Outcome",
      "Items",
      "Trigger"
    ]);

    const rows = within(historyTable).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const run1Cells = within(rows[0]).getAllByRole("cell");
    expect(run1Cells[0].textContent).toMatch(/27 Oct 2026/);
    expect(run1Cells[1].textContent).toBe("Succeeded");
    expect(run1Cells[2].textContent).toBe("42");
    expect(run1Cells[3].textContent).toContain("Manual");
    expect(run1Cells[3].textContent).toContain("Pre-audit cleanup");

    const run2Cells = within(rows[1]).getAllByRole("cell");
    expect(run2Cells[0].textContent).toMatch(/26 Oct 2026/);
    expect(run2Cells[1].textContent).toContain("Failed");
    expect(run2Cells[1].textContent).toContain("Connection reset");
    expect(run2Cells[2].textContent).toBe("—");
    expect(run2Cells[3].textContent).toBe("Schedule");

    await waitFor(() => expect(BackgroundJobService.runs).toHaveBeenCalledWith("SessionTokenCleanupWorker", 1, 20));
  });

  it("renders empty message in run history drawer when no runs exist", async () => {
    const user = userEvent.setup();
    vi.mocked(BackgroundJobService.list).mockResolvedValue(jobs);
    vi.mocked(BackgroundJobService.runs).mockResolvedValue({ items: [], page: 1, pageSize: 20, totalCount: 0 });
    renderPage();

    const table = await screen.findByRole("table", { name: "Background jobs" });
    await user.click(within(within(table).getAllByRole("row")[1]).getByRole("button", { name: "History" }));

    expect(await screen.findByText("No runs recorded yet.")).toBeTruthy();
  });
});
