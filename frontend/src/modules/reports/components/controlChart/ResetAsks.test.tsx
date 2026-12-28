import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ControlChartTab } from "./ControlChartTab";
import { ReportBuilderDrawer } from "./ReportBuilderDrawer";
import type { ReportItem } from "../../types/controlChartTypes";
import { DEFAULT_SETTINGS } from "../../types/controlChartTypes";
import * as fx from "../../reportsTestFixtures";
import { showReport, signInSectionHead } from "../../reportsTestRender";

// The queue is read from the session when the tab's module loads, so it is stored before the imports.
vi.hoisted(() => {
  sessionStorage.setItem("microlims.controlCharts.report", JSON.stringify([1, 2].map((n) => ({
    id: String(n), title: `Chart ${n}`, chartKind: "imr", chartLabel: "I-MR chart", subjectName: "Room", testDisplayName: "T",
    criteria: {}, settings: {}, image: "data:x"
  }))));
});

vi.mock("../../services/ControlChartService", () => ({ ControlChartService: {} }));
vi.mock("../../services/ReportingService", () => ({
  ReportingService: { getFilterOptions: vi.fn().mockResolvedValue({ testCodes: [], subjectNames: [], categories: [] }) }
}));

beforeAll(() => signInSectionHead());
afterEach(cleanup);

describe("Reset and Clear all with queued charts", () => {
  it("asks first, keeps everything on Cancel, and Reset works at once with an empty queue", async () => {
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await user.click(screen.getByRole("button", { name: "Reset" }));
    const ask = screen.getByRole("alertdialog");
    expect(within(ask).getByText(/2 queued charts will be lost/)).toBeTruthy();
    expect(document.activeElement).toBe(within(ask).getByRole("button", { name: "Cancel" }));
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Report (2)" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Reset" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Report (0)" })).toBeTruthy());
    expect(sessionStorage.getItem("microlims.controlCharts.report")).toBeNull();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("Clear all charts asks before emptying the queue", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const items: ReportItem[] = [{
      id: "a", title: "Chart", chartKind: "imr", chartLabel: "I-MR chart", subjectName: "Room", testDisplayName: "T",
      criteria: fx.criteria, settings: DEFAULT_SETTINGS, image: "data:x"
    }];
    showReport(<ReportBuilderDrawer open items={items} onClose={vi.fn()} onChange={onChange} onGenerate={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Clear all charts" }));
    const ask = screen.getByRole("alertdialog");
    expect(within(ask).getByText(/1 queued chart will be lost/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: "Clear all charts" }));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});
