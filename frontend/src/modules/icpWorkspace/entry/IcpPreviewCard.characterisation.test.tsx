import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../../theme";
import { IcpPreviewCard } from "./IcpPreviewCard";
import type { IcpOfficialResultDto, IcpPreviewResultDto } from "../types";

afterEach(cleanup);

const officialRows: IcpOfficialResultDto[] = [
  {
    parameterName: "Pb 220.353",
    quantity: "IcpImpurityPpm",
    display: "0.12 ppm",
    specLimit: "< 0.5 ppm",
    status: "WithinLimits"
  },
  {
    parameterName: "Cu 327.393",
    quantity: "IcpAssayPercent",
    display: "99.4 %",
    specLimit: null,
    status: "OutOfSpecification"
  }
];

const previewRows: IcpPreviewResultDto[] = [
  {
    icpTestElementId: 1,
    parameterName: "Pb 220.353",
    quantity: "IcpImpurityPpm",
    display: "0.12 ppm",
    unit: "ppm",
    specLimit: "< 0.5 ppm",
    status: "WithinLimits",
    problem: null
  },
  {
    icpTestElementId: 2,
    parameterName: "As 188.979",
    quantity: "IcpImpurityPpm",
    display: "—",
    unit: "",
    specLimit: null,
    status: null,
    problem: "Calibration expired"
  }
];

describe("IcpPreviewCard characterization", () => {
  it("renders official results table with exact columns, values, units and missing dashes", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <IcpPreviewCard submitted official={officialRows} />
      </ThemeProvider>
    );

    expect(screen.getByText("Official Results (Submitted)")).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Parameter",
      "Quantity",
      "Result",
      "Spec Limit",
      "Status"
    ]);

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const r1 = within(rows[0]).getAllByRole("cell");
    expect(r1[0].textContent).toBe("Pb 220.353");
    expect(r1[1].textContent).toBe("Impurity (ppm)");
    expect(r1[2].textContent).toBe("0.12 ppm");
    expect(r1[3].textContent).toBe("< 0.5 ppm");
    expect(r1[4].textContent).toBe("Within Limits");

    const r2 = within(rows[1]).getAllByRole("cell");
    expect(r2[0].textContent).toBe("Cu 327.393");
    expect(r2[1].textContent).toBe("Assay (%)");
    expect(r2[2].textContent).toBe("99.4 %");
    expect(r2[3].textContent).toBe("—");
    expect(r2[4].textContent).toBe("OOS");
  });

  it("renders empty alert when submitted with no official results", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <IcpPreviewCard submitted official={[]} />
      </ThemeProvider>
    );
    expect(screen.getByText("No official results recorded yet for this sample entry.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders draft preview table with warning alert, problem text and missing dashes", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <IcpPreviewCard submitted={false} preview={previewRows} />
      </ThemeProvider>
    );

    expect(screen.getByText("Server Preview (Draft)")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/Calculation warning/i);

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Parameter",
      "Quantity",
      "Result",
      "Unit",
      "Spec Limit",
      "Status",
      "Problem / Warning"
    ]);

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const r1 = within(rows[0]).getAllByRole("cell");
    expect(r1[0].textContent).toBe("Pb 220.353");
    expect(r1[1].textContent).toBe("Impurity (ppm)");
    expect(r1[2].textContent).toBe("0.12 ppm");
    expect(r1[3].textContent).toBe("ppm");
    expect(r1[4].textContent).toBe("< 0.5 ppm");
    expect(r1[5].textContent).toBe("Within Limits");
    expect(r1[6].textContent).toBe("—");

    const r2 = within(rows[1]).getAllByRole("cell");
    expect(r2[0].textContent).toBe("As 188.979");
    expect(r2[1].textContent).toBe("Impurity (ppm)");
    expect(r2[2].textContent).toBe("—");
    expect(r2[3].textContent).toBe("—");
    expect(r2[4].textContent).toBe("—");
    expect(r2[5].textContent).toBe("—");
    expect(r2[6].textContent).toBe("Calibration expired");
  });

  it("renders empty alert when preview list is empty", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <IcpPreviewCard submitted={false} preview={[]} />
      </ThemeProvider>
    );
    expect(screen.getByRole("alert").textContent).toMatch(/No preview results available yet/i);
    expect(screen.queryByRole("table")).toBeNull();
  });
});
