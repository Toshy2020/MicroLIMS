import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { lightTheme } from "../../../theme";
import type { HplcRunDto, HplcRunSampleSummaryDto } from "../types";
import { SampleAssignmentPanel } from "./SampleAssignmentPanel";

function row(id: number, patch: Partial<HplcRunSampleSummaryDto> = {}): HplcRunSampleSummaryDto {
  return {
    id, testOrderId: id, status: "Assigned", sampleNumber: `S-${id}`, testCode: "ASSAY", submitted: false, isDissolution: false, ...patch
  };
}

function run(samples: HplcRunSampleSummaryDto[]): HplcRunDto {
  return {
    id: 4, version: 1, code: "HPLC-1", sectionId: 1, equipmentId: 2, equipmentCode: "HPLC-01", equipmentName: "HPLC",
    chromatographyColumnId: 1, chromatographyColumnCode: "C-1", hplcMethodId: 1, hplcMethodAbbreviation: "VIT-C",
    analystUserId: 1, startedAt: "2026-09-01T10:00:00Z", status: "Open", mobilePhases: [], samples, evidence: [],
    canConfirmSst: false, canAssignSamples: true, resultMode: "Assay"
  };
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderPanel(samples: HplcRunSampleSummaryDto[]) {
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter initialEntries={["/hplc-workspace/2/run/4/samples"]}>
        <Routes>
          <Route
            path="*"
            element={<><SampleAssignmentPanel run={run(samples)} canOperate onRunUpdated={() => undefined} /><Where /></>}
          />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("SampleAssignmentPanel row of a voided sample", () => {
  it("offers only to view the entry, never to enter data or remove the row", async () => {
    const user = userEvent.setup();
    renderPanel([row(10), row(11, { sampleVoided: true })]);

    const live = screen.getByRole("row", { name: /S-10/ });
    expect(within(live).getByRole("button", { name: /enter replicates/i })).toBeTruthy();
    expect(within(live).getByRole("button", { name: /remove/i })).toBeTruthy();

    const voided = screen.getByRole("row", { name: /S-11/ });
    expect(within(voided).queryByRole("button", { name: /enter replicates/i })).toBeNull();
    expect(within(voided).queryByRole("button", { name: /remove/i })).toBeNull();
    expect(within(voided).getByText(/sample voided/i)).toBeTruthy();

    await user.click(within(voided).getByRole("button", { name: /view entry/i }));
    expect(screen.getByTestId("where").textContent).toBe("/hplc-workspace/2/run/4/sample/11");
  });
});
