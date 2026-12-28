import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ChartPreview } from "./ChartPreview";
import type { ReportRun } from "./reportBuilderService";

afterEach(cleanup);

it("wraps the chart preview in ChartWithTable with a summary and Show table toggle", async () => {
  const user = userEvent.setup();
  const result: ReportRun = {
    spec: {
      dataset: "results",
      columns: ["category", "count"],
      filters: [],
      groupBy: ["category"],
      aggregates: [{ field: "count", fn: "Count" }],
      sort: [],
      chart: { type: "Bar", x: "category", y: "count" },
      includeHistory: false
    },
    columns: [
      { key: "category", label: "Category", type: "Text", summable: false, unitKey: null },
      { key: "count", label: "Count", type: "Number", summable: true, unitKey: null }
    ],
    rows: [
      ["Water", 5],
      [null, 2]
    ],
    timeZoneId: "UTC"
  };

  render(
    <PinnedLightTheme>
      <ChartPreview result={result} />
    </PinnedLightTheme>
  );

  expect(screen.getByRole("heading", { name: "Bar chart of Count by Category" })).toBeTruthy();
  expect(screen.getByText("The preview plots Count by Category for 2 returned groups.")).toBeTruthy();
  expect(screen.queryByRole("cell", { name: "Water" })).toBeNull();

  await user.click(screen.getByRole("button", { name: /show table/i }));
  expect(screen.getByRole("cell", { name: "Water" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "5" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "Empty" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "2" })).toBeTruthy();
});
