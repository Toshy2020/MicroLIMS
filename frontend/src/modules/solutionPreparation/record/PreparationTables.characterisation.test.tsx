import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../../theme";
import { PreparationComponentsTable } from "./PreparationComponentsTable";
import { PreparationHistoryTable } from "./PreparationHistoryTable";
import type {
  SolutionPreparationComponentResponse,
  SolutionPreparationStatusHistoryResponse
} from "../types";

afterEach(cleanup);

const components: SolutionPreparationComponentResponse[] = [
  {
    id: 1,
    order: 1,
    kind: "Text",
    text: "Mix thoroughly until clear",
    entryName: null,
    entryCode: null,
    recipeQuantity: null,
    recipeUnit: null,
    lotBatchNumber: null,
    lotUnit: null,
    sourcePreparationCode: null,
    quantityUsed: null
  } as unknown as SolutionPreparationComponentResponse,
  {
    id: 2,
    order: 2,
    kind: "Material",
    text: null,
    entryName: "Acetonitrile HPLC Grade",
    entryCode: "CHM-001",
    recipeQuantity: 500,
    recipeUnit: "mL",
    lotBatchNumber: "LOT-ACN-99",
    lotUnit: "mL",
    sourcePreparationCode: null,
    quantityUsed: 500
  } as unknown as SolutionPreparationComponentResponse,
  {
    id: 3,
    order: 3,
    kind: "PreparedSolution",
    text: null,
    entryName: "Buffer pH 6.8",
    entryCode: "BUF-68",
    recipeQuantity: 100,
    recipeUnit: "mL",
    lotBatchNumber: null,
    lotUnit: null,
    sourcePreparationCode: "MP-2026-0001",
    quantityUsed: 100
  } as unknown as SolutionPreparationComponentResponse,
  {
    id: 4,
    order: 4,
    kind: "Material",
    text: null,
    entryName: "Purified Water",
    entryCode: "WAT-001",
    recipeQuantity: 400,
    recipeUnit: "mL",
    lotBatchNumber: null,
    lotUnit: "mL",
    sourcePreparationCode: null,
    quantityUsed: null
  } as unknown as SolutionPreparationComponentResponse
];

const history: SolutionPreparationStatusHistoryResponse[] = [
  {
    fromStatus: null,
    toStatus: "InProgress",
    changedByUserId: null,
    changedByUserName: null,
    changedAt: "2026-11-17T08:00:00Z",
    reason: null
  } as unknown as SolutionPreparationStatusHistoryResponse,
  {
    fromStatus: "InProgress",
    toStatus: "Prepared",
    changedByUserId: 4,
    changedByUserName: "Rana Reviewer",
    changedAt: "2026-11-17T09:41:07Z",
    reason: "Passed QC"
  } as unknown as SolutionPreparationStatusHistoryResponse
];

describe("PreparationComponentsTable characterization", () => {
  it("renders all columns and rows including text rows, reagent lots, prepared solutions and missing values", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <PreparationComponentsTable components={components} />
      </ThemeProvider>
    );

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "#",
      "Reagent / Material",
      "Target Quantity",
      "Consumed Stock Lot / Prepared Solution",
      "Quantity Used"
    ]);

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);

    // Text instruction row (colSpan=4)
    const r1 = within(rows[0]).getAllByRole("cell");
    expect(r1).toHaveLength(2);
    expect(r1[0].textContent).toBe("1");
    expect(r1[1].textContent).toBe("Mix thoroughly until clear");

    // Material row with lot and quantity
    const r2 = within(rows[1]).getAllByRole("cell");
    expect(r2[0].textContent).toBe("2");
    expect(r2[1].textContent).toContain("Acetonitrile HPLC Grade");
    expect(r2[1].textContent).toContain("CHM-001");
    expect(r2[2].textContent).toBe("500 mL");
    expect(r2[3].textContent).toBe("LOT-ACN-99");
    expect(r2[4].textContent).toBe("500 mL");

    // PreparedSolution row
    const r3 = within(rows[2]).getAllByRole("cell");
    expect(r3[0].textContent).toBe("3");
    expect(r3[1].textContent).toContain("Buffer pH 6.8");
    expect(r3[1].textContent).toContain("Prepared solution");
    expect(r3[2].textContent).toBe("100 mL");
    expect(r3[3].textContent).toBe("MP-2026-0001");
    expect(r3[4].textContent).toBe("100 mL");

    // Material row with missing lot and missing quantity
    const r4 = within(rows[3]).getAllByRole("cell");
    expect(r4[0].textContent).toBe("4");
    expect(r4[1].textContent).toContain("Purified Water");
    expect(r4[2].textContent).toBe("400 mL");
    expect(r4[3].textContent).toBe("(None)");
    expect(r4[4].textContent).toBe("—");
  });
});

describe("PreparationHistoryTable characterization", () => {
  it("renders all columns, status transitions, system fallback, timezone timestamps and missing reason dash", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <PreparationHistoryTable history={history} />
      </ThemeProvider>
    );

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Transition",
      "Changed By",
      "Changed At",
      "Reason / Note"
    ]);

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const r1 = within(rows[0]).getAllByRole("cell");
    expect(r1[0].textContent).toContain("In Progress");
    expect(r1[0].textContent).not.toContain("→");
    expect(r1[1].textContent).toBe("Automatic System");
    expect(r1[2].textContent).toMatch(/^17 Nov 2026, \d{2}:\d{2} [A-Za-z][A-Za-z0-9+:-]*$/);
    expect(r1[3].textContent).toBe("—");

    const r2 = within(rows[1]).getAllByRole("cell");
    expect(r2[0].textContent).toContain("In Progress");
    expect(r2[0].textContent).toContain("→");
    expect(r2[0].textContent).toContain("Prepared");
    expect(r2[1].textContent).toBe("Rana Reviewer");
    expect(r2[2].textContent).toMatch(/^17 Nov 2026, \d{2}:\d{2} [A-Za-z][A-Za-z0-9+:-]*$/);
    expect(r2[3].textContent).toBe("Passed QC");
  });
});
