import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RecordSearchTab } from "./RecordSearchTab";
import { MediaGptReportTab } from "./MediaGptReportTab";
import { ReferenceStrainReportTab } from "./ReferenceStrainReportTab";
import { ReportingService } from "./services/ReportingService";
import { MediaGptReportService } from "./services/MediaGptReportService";
import { ReferenceStrainReportService } from "./services/ReferenceStrainReportService";
import * as fx from "./reportsTestFixtures";
import { showReport, signInSectionHead } from "./reportsTestRender";

vi.mock("./services/ReportingService", () => ({
  ReportingService: { getFilterOptions: vi.fn(), searchResults: vi.fn(), getResultById: vi.fn(), exportCsv: vi.fn() }
}));
vi.mock("./services/MediaGptReportService", () => ({
  MediaGptReportService: { getFilterOptions: vi.fn(), search: vi.fn(), getSummary: vi.fn() }
}));
vi.mock("./services/ReferenceStrainReportService", () => ({
  ReferenceStrainReportService: { getFilterOptions: vi.fn(), search: vi.fn() }
}));

beforeEach(() => {
  signInSectionHead();
  vi.mocked(ReportingService.getFilterOptions).mockReset().mockResolvedValue({
    testCodes: [], subjectNames: [], categories: ["Water"]
  } as never);
  vi.mocked(ReportingService.searchResults).mockReset().mockResolvedValue(fx.searchResponse([]) as never);
  vi.mocked(MediaGptReportService.getFilterOptions).mockReset().mockResolvedValue({ mediaTypes: ["TSA"] } as never);
  vi.mocked(MediaGptReportService.search).mockReset().mockResolvedValue(fx.searchResponse([]) as never);
  vi.mocked(MediaGptReportService.getSummary).mockReset().mockResolvedValue(null as never);
  vi.mocked(ReferenceStrainReportService.getFilterOptions).mockReset().mockResolvedValue({ organisms: [] } as never);
  vi.mocked(ReferenceStrainReportService.search).mockReset().mockResolvedValue(fx.searchResponse([]) as never);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("collapsible filter headings and active filter counts", () => {
  it("RecordSearchTab shows heading once, counts set filters when collapsed, and keeps Quick Reports clickable", async () => {
    const user = userEvent.setup();
    const onNavigateTab = vi.fn();
    showReport(<RecordSearchTab fromDate={undefined} toDate={undefined} onNavigateTab={onNavigateTab} />);

    await waitFor(() => expect(ReportingService.getFilterOptions).toHaveBeenCalled());
    expect(screen.getAllByText("Filters")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Filters" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Hide filters" }));
    expect(screen.getByRole("button", { name: "Show filters" })).toBeTruthy();
    expect(screen.getAllByText("Filters")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Show filters" }));
    await user.type(screen.getByRole("textbox", { name: "Search" }), "loop");
    await user.click(screen.getByRole("button", { name: "Out of Spec" }));
    await user.click(screen.getByRole("button", { name: "Hide filters" }));
    expect(screen.getByRole("button", { name: "Show filters (2 set)" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Show filters (2 set)" }));
    await user.click(await screen.findByText("Media/GPT"));
    expect(onNavigateTab).toHaveBeenCalledWith(2);

    await user.click(screen.getByRole("button", { name: "Reset" }));
    await user.click(screen.getByRole("button", { name: "Hide filters" }));
    expect(screen.getByRole("button", { name: "Show filters" })).toBeTruthy();
  });

  it("MediaGptReportTab shows heading once and counts default and added filters when collapsed", async () => {
    const user = userEvent.setup();
    showReport(<MediaGptReportTab />);

    await waitFor(() => expect(MediaGptReportService.getFilterOptions).toHaveBeenCalled());
    expect(screen.getAllByText("Media / GPT Filters")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Media / GPT Filters" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Hide filters" }));
    expect(screen.getByRole("button", { name: "Show filters (1 set)" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Show filters (1 set)" }));
    await user.type(screen.getByRole("textbox", { name: "Search" }), "TSA");
    await user.click(screen.getByRole("button", { name: "Hide filters" }));
    expect(screen.getByRole("button", { name: "Show filters (2 set)" })).toBeTruthy();
  });

  it("ReferenceStrainReportTab shows heading once and counts Active Only (false) as a set filter", async () => {
    const user = userEvent.setup();
    showReport(<ReferenceStrainReportTab />);

    await waitFor(() => expect(ReferenceStrainReportService.getFilterOptions).toHaveBeenCalled());
    expect(screen.getAllByText("Reference Strain Filters")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Reference Strain Filters" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Hide filters" }));
    expect(screen.getByRole("button", { name: "Show filters" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Show filters" }));
    await user.type(screen.getByRole("textbox", { name: "Search" }), "aureus");
    await user.click(screen.getByRole("combobox", { name: "Active / Destroyed" }));
    await user.click(await screen.findByRole("option", { name: "Active Only" }));
    await user.click(screen.getByRole("button", { name: "Hide filters" }));
    expect(screen.getByRole("button", { name: "Show filters (2 set)" })).toBeTruthy();
  });
});
