import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../../theme";
import { IcpResultEntryTable } from "./IcpResultEntryTable";
import type { IcpEntryElementDto, IcpTestMode } from "../types";

afterEach(cleanup);

const elements: IcpEntryElementDto[] = [
  {
    icpTestElementId: 10,
    symbol: "Pb",
    targetPpm: 5.0,
    resultPpm: null,
    valid: true,
    reason: null
  } as unknown as IcpEntryElementDto,
  {
    icpTestElementId: 20,
    symbol: "As",
    targetPpm: null,
    resultPpm: null,
    valid: false,
    reason: "Curve r < 0.995"
  } as unknown as IcpEntryElementDto
];

function Harness({ mode, disabled = false }: { mode: IcpTestMode; disabled?: boolean }) {
  const [results, setResults] = useState<Record<number, string>>({ 10: "1.25", 20: "" });
  return (
    <ThemeProvider theme={lightTheme}>
      <IcpResultEntryTable
        mode={mode}
        elements={elements}
        results={results}
        disabled={disabled}
        onResultChange={(id, value) => setResults((prev) => ({ ...prev, [id]: value }))}
      />
    </ThemeProvider>
  );
}

describe("IcpResultEntryTable characterization", () => {
  it("renders Assay columns including Target, missing dash, valid and invalid calibration chips", () => {
    render(<Harness mode="Assay" />);

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Element",
      "Target (ppm)",
      "Result from instrument report (ppm)",
      "Calibration"
    ]);

    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    const r1Header = within(rows[0]).getByRole("rowheader");
    expect(r1Header.getAttribute("scope")).toBe("row");
    expect(r1Header.textContent).toBe("Pb");
    const r1 = within(rows[0]).getAllByRole("cell");
    expect(r1[0].textContent).toBe("5");
    expect((within(r1[1]).getByRole("spinbutton", { name: "Pb result (ppm)" }) as HTMLInputElement).value).toBe("1.25");
    expect(r1[2].textContent).toBe("Valid");

    const r2Header = within(rows[1]).getByRole("rowheader");
    expect(r2Header.getAttribute("scope")).toBe("row");
    expect(r2Header.textContent).toBe("As");
    const r2 = within(rows[1]).getAllByRole("cell");
    expect(r2[0].textContent).toBe("—");
    expect((within(r2[1]).getByRole("spinbutton", { name: "As result (ppm)" }) as HTMLInputElement).value).toBe("");
    expect(r2[2].textContent).toBe("Curve r < 0.995");
  });

  it("omits Target column in Impurity mode and keeps focus while typing", async () => {
    const user = userEvent.setup();
    render(<Harness mode="Impurity" />);

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent?.trim())).toEqual([
      "Element",
      "Result from instrument report (ppm)",
      "Calibration"
    ]);

    const input = screen.getByRole("spinbutton", { name: "As result (ppm)" }) as HTMLInputElement;
    await user.click(input);
    await user.type(input, "0.42");
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("0.42");
  });

  it("disables inputs when disabled prop is true", () => {
    render(<Harness mode="Assay" disabled />);
    expect((screen.getByRole("spinbutton", { name: "Pb result (ppm)" }) as HTMLInputElement).disabled).toBe(true);
  });
});
