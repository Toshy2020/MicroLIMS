import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { labelService } from "../../services/labelService";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import { RetainedSamplePage } from "./RetainedSamplePage";
import { RetainedSamplesPage } from "./RetainedSamplesPage";
import { refusal, renderRetention, retainedDetail, retainedSummary, sampleLocationBox } from "./testFixtures";

const renderPages = (permissions: string[]) =>
  renderRetention(
    <Routes>
      <Route path="/retention/samples" element={<RetainedSamplesPage />} />
      <Route path="/retention/samples/:id" element={<RetainedSamplePage />} />
    </Routes>,
    permissions
  );

beforeEach(() => {
  vi.spyOn(labelService, "getStatus").mockResolvedValue([]);
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([sampleLocationBox]);
  vi.spyOn(laboratorySectionService, "getSections").mockResolvedValue([
    {
      sectionId: 2,
      sectionCode: "FP",
      sectionName: "Physicochemical",
      departmentId: 1,
      departmentCode: "QC",
      departmentName: "Quality Control"
    }
  ]);
  vi.spyOn(laboratorySectionService, "getMySections").mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("handles loading, error/retry, and empty register state", async () => {
  const user = userEvent.setup();
  let calls = 0;
  let rejectFirst!: (err: unknown) => void;
  vi.spyOn(retentionService, "listSamples").mockImplementation(() => {
    calls += 1;
    if (calls === 1) {
      return new Promise((_, reject) => {
        rejectFirst = reject;
      });
    }
    return Promise.resolve({ items: [], totalCount: 0, page: 1, pageSize: 25 });
  });

  renderRetention(<RetainedSamplesPage />, ["Retention.View"]);
  expect(document.querySelector(".MuiSkeleton-root")).toBeTruthy();
  rejectFirst(refusal("Register load failed"));
  await user.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No retained samples match these filters.")).toBeTruthy();
});

it("filters register, displays Retention period not set, partial outage, and Section Head out-too-long list", async () => {
  const user = userEvent.setup();
  const listSamples = vi.spyOn(retentionService, "listSamples").mockResolvedValue({
    items: [{ ...retainedSummary, retentionEndDate: null }],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });
  vi.spyOn(retentionService, "listOutTooLong").mockRejectedValue(new Error("Settings timeout"));

  renderRetention(<RetainedSamplesPage />, ["Retention.View", "Retention.Manage"]);

  expect(await screen.findByText("Retention period not set")).toBeTruthy();
  expect(screen.getByText(/Checked out longer than allowed/i)).toBeTruthy();

  await user.type(screen.getByRole("textbox", { name: "Search retained samples" }), "B-42");
  await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "Out");

  await waitFor(() =>
    expect(listSamples).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "B-42", status: "Out", page: 1, pageSize: 25 }),
      expect.any(AbortSignal)
    )
  );
});

it("shows custody history, locked gate for DisposalRequested, and records event correction", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "listSamples").mockResolvedValue({
    items: [retainedSummary],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });
  vi.spyOn(retentionService, "listOutTooLong").mockResolvedValue([
    {
      ...retainedSummary,
      id: 11,
      number: "RS-2026-00011",
      status: "Out",
      lastCheckedOutByName: "Ana Analyst",
      lastCheckedOutAtUtc: "2026-06-30T08:00:00Z"
    }
  ]);
  const getSample = vi.spyOn(retentionService, "getSample").mockResolvedValue(retainedDetail);
  const correct = vi
    .spyOn(retentionService, "correct")
    .mockResolvedValue({ ...retainedDetail, summary: { ...retainedSummary, remainingQuantity: 38, version: 5 } });

  vi.stubEnv("TZ", "America/Los_Angeles");
  try {
    renderPages(["Retention.View", "Retention.Move", "Retention.Manage"]);

    expect(await screen.findByText("Ana Analyst")).toBeTruthy();
    expect(screen.getAllByText("30 Jun 2027").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("2027-06-30")).toBeNull();
    await user.click(screen.getByRole("link", { name: "RS-2026-00010" }));
    expect(await screen.findByText("Sam Section")).toBeTruthy();
    expect(screen.getByText("30 Jun 2027")).toBeTruthy();
  } finally {
    vi.unstubAllEnvs();
  }

  await user.click(await screen.findByRole("button", { name: "Row actions for 101" }));
  await user.click(await screen.findByText("Correct"));
  const dialog = within(await screen.findByRole("dialog"));
  const qtyInput = dialog.getByRole("spinbutton");
  await user.clear(qtyInput);
  await user.type(qtyInput, "38");
  await user.type(dialog.getByRole("textbox", { name: /Reason/i }), "Recounted balance reading");
  // Locked gate when disposal is requested
  getSample.mockResolvedValue({
    ...retainedDetail,
    summary: { ...retainedSummary, status: "DisposalRequested" }
  });
  await user.click(dialog.getByRole("button", { name: "Record correction" }));

  expect(correct).toHaveBeenCalledWith(10, 4, {
    newRemainingQuantity: 38,
    reason: "Recounted balance reading",
    correctsEventId: 101
  });

  expect(
    await screen.findByText(/Disposal has been requested or completed for this retained sample/i)
  ).toBeTruthy();
});

it("maintains sequential heading levels, sortable columns, and displays CorrectEventDialog server refusal", async () => {
  const user = userEvent.setup();
  vi.spyOn(retentionService, "listSamples").mockResolvedValue({
    items: [retainedSummary],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });
  vi.spyOn(retentionService, "listOutTooLong").mockResolvedValue([]);
  vi.spyOn(retentionService, "getSample").mockResolvedValue(retainedDetail);
  vi.spyOn(retentionService, "correct").mockRejectedValue(
    refusal("The retention record changed. Reload before submitting again.")
  );

  renderPages(["Retention.View", "Retention.Move", "Retention.Manage"]);

  await user.click(await screen.findByRole("link", { name: "RS-2026-00010" }));
  const historyRegion = within(await screen.findByRole("region", { name: "Custody history" }));
  expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
  expect(historyRegion.getByRole("heading", { level: 2, name: "Custody history" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1, name: "RS-2026-00010" })).toBeTruthy();
  expect(historyRegion.getByRole("button", { name: "Event" })).toBeTruthy();

  await user.click(await screen.findByRole("button", { name: "Row actions for 101" }));
  await user.click(await screen.findByText("Correct"));
  const dialog = within(await screen.findByRole("dialog"));
  const qtyInput = dialog.getByRole("spinbutton");
  await user.clear(qtyInput);
  await user.type(qtyInput, "45");
  await user.type(dialog.getByRole("textbox", { name: /Reason/i }), "Recounted balance reading");
  await user.click(dialog.getByRole("button", { name: "Record correction" }));

  expect((await dialog.findByRole("alert")).textContent).toContain("retention record changed");
});

it("keeps every register column from 77f09ddc as its own field", async () => {
  vi.spyOn(retentionService, "listSamples").mockResolvedValue({
    items: [retainedSummary],
    totalCount: 1,
    page: 1,
    pageSize: 25
  });
  vi.spyOn(retentionService, "listOutTooLong").mockResolvedValue([]);

  renderRetention(<RetainedSamplesPage />, ["Retention.View"]);
  const table = within(await screen.findByRole("table", { name: "Retained samples" }));
  const headers = table.getAllByRole("columnheader").map((h) => h.textContent);
  expect(headers).toEqual([
    "Retained sample",
    "Sample",
    "Item",
    "Batch",
    "Remaining / Initial",
    "Storage location",
    "Retention end",
    "Status",
    "Label",
    "Actions"
  ]);
});
