import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { PreviewTable } from "./PreviewTable";
import type { ReportRun } from "./reportBuilderService";

it("keeps calendar dates on their original day and puts the server zone on each date column", () => {
  const result: ReportRun = {
    spec: { dataset: "results", columns: ["day", "time"], filters: [], aggregates: [], chart: null, groupBy: [], includeHistory: false, sort: [] },
    columns: [
      { key: "day", label: "Expiry date", type: "Date", summable: false, unitKey: null },
      { key: "time", label: "Run time", type: "DateTime", summable: false, unitKey: null }
    ],
    rows: [["2026-12-10", "2026-12-10T23:30:00Z"]],
    timeZoneId: "Africa/Cairo"
  };
  render(<PinnedLightTheme><MemoryRouter><PreviewTable result={result} /></MemoryRouter></PinnedLightTheme>);
  expect(screen.getByRole("columnheader", { name: "Expiry date" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Run time (Africa/Cairo)" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "10 Dec 2026" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: /11 Dec 2026.*01:30:00.*(?:GMT\+2|EET)/ })).toBeTruthy();
});

it("displays an em dash for null values", () => {
  const result: ReportRun = {
    spec: { dataset: "results", columns: ["val"], filters: [], aggregates: [], chart: null, groupBy: [], includeHistory: false, sort: [] },
    columns: [{ key: "val", label: "Result", type: "Number", summable: false, unitKey: null }],
    rows: [[null]],
    timeZoneId: "UTC"
  };
  render(<PinnedLightTheme><MemoryRouter><PreviewTable result={result} /></MemoryRouter></PinnedLightTheme>);
  expect(screen.getByRole("cell", { name: "—" })).toBeTruthy();
});
