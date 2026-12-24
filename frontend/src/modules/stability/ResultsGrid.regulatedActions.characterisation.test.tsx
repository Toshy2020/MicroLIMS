import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { startNewLabsSession } from "../../hooks/myLabsCache";
import type { ResultGrid } from "../../services/stabilityService";
import { ResultsGrid } from "./ResultsGrid";
import { renderStability } from "./testFixtures";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  startNewLabsSession();
  vi.useRealTimers();
});

it("renders each cell's bound limitText without overwriting pre-amendment cells with post-amendment limits (protocol-level Rule 3.1 tested in ProtocolPage)", () => {
  const grids: ResultGrid[] = [
    {
      batchId: 1,
      batch: "LOT-01",
      studyConditionId: 2,
      condition: "25 C / 60% RH / Blister",
      columns: [
        { timePointId: 10, months: 0, pullId: 101, pullStatus: "Pulled" },
        { timePointId: 11, months: 3, pullId: 102, pullStatus: "Pulled" },
        { timePointId: 12, months: 6, pullId: 103, pullStatus: "Pulled" }
      ],
      rows: [
        {
          testCode: "ASSAY",
          testName: "Assay",
          cells: [
            {
              timePointId: 10,
              pullId: 101,
              pullStatus: "Pulled",
              sampleId: 501,
              limitSetId: 1,
              resultStatus: "WithinLimits",
              oosNumber: null,
              oosUnderInvestigation: false,
              reportableRetestSignature: null,
              oosId: null,
              oosConclusion: null,
              values: [{ parameter: "Assay", value: "98.5", unit: "%", limitText: "95.0–105.0 %", resultStatus: "WithinLimits", numericValue: 98.5 }]
            },
            {
              timePointId: 11,
              pullId: 102,
              pullStatus: "Pulled",
              sampleId: 502,
              limitSetId: 1,
              resultStatus: "WithinLimits",
              oosNumber: null,
              oosUnderInvestigation: false,
              reportableRetestSignature: null,
              oosId: null,
              oosConclusion: null,
              values: [{ parameter: "Assay", value: "97.2", unit: "%", limitText: "95.0–105.0 %", resultStatus: "WithinLimits", numericValue: 97.2 }]
            },
            {
              timePointId: 12,
              pullId: 103,
              pullStatus: "Pulled",
              sampleId: 503,
              limitSetId: 2,
              resultStatus: "WithinLimits",
              oosNumber: null,
              oosUnderInvestigation: false,
              reportableRetestSignature: null,
              oosId: null,
              oosConclusion: null,
              values: [{ parameter: "Assay", value: "92.1", unit: "%", limitText: "90.0–110.0 %", resultStatus: "WithinLimits", numericValue: 92.1 }]
            }
          ]
        }
      ]
    }
  ];

  renderStability(<ResultsGrid grids={grids} />);
  const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
  expect(headers).toEqual(["Test", "0 M", "3 M", "6 M"]);
  const row = screen.getByRole("row", { name: /Assay/i });
  const cells = within(row).getAllByRole("cell");
  expect(within(cells[1]).getByText(/98\.5 %/)).toBeTruthy();
  expect(within(cells[1]).getByText("Limit: 95.0–105.0 %")).toBeTruthy();
  expect(within(cells[2]).getByText(/97\.2 %/)).toBeTruthy();
  expect(within(cells[2]).getByText("Limit: 95.0–105.0 %")).toBeTruthy();
  expect(within(cells[3]).getByText(/92\.1 %/)).toBeTruthy();
  expect(within(cells[3]).getByText("Limit: 90.0–110.0 %")).toBeTruthy();
});
