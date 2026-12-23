import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { MemoryRouter } from "react-router-dom";
import { lightTheme } from "../../../theme";
import type { HplcRunDto, HplcRunSampleSummaryDto } from "../types";
import { WorkspaceRunHeader } from "./WorkspaceRunHeader";

function row(id: number, patch: Partial<HplcRunSampleSummaryDto> = {}): HplcRunSampleSummaryDto {
  return {
    id, testOrderId: id, status: "Assigned", sampleNumber: `S-${id}`, testCode: "ASSAY", submitted: false, isDissolution: false, ...patch
  };
}

function run(samples: HplcRunSampleSummaryDto[]): HplcRunDto {
  return {
    id: 1, version: 1, code: "HPLC-1", sectionId: 1, equipmentId: 1, equipmentCode: "HPLC-01", equipmentName: "HPLC",
    chromatographyColumnId: 1, chromatographyColumnCode: "C-1", hplcMethodId: 1, hplcMethodAbbreviation: "VIT-C",
    analystUserId: 1, startedAt: "2026-09-01T10:00:00Z", status: "Open", mobilePhases: [], samples, evidence: [],
    canConfirmSst: false, canAssignSamples: true, resultMode: "Assay"
  };
}

function renderHeader(samples: HplcRunSampleSummaryDto[], onComplete = vi.fn()) {
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <WorkspaceRunHeader run={run(samples)} canOperate completing={false} onAbandon={vi.fn()} onComplete={onComplete} />
      </MemoryRouter>
    </ThemeProvider>
  );
  return onComplete;
}

describe("WorkspaceRunHeader complete button", () => {
  it("stays disabled while a live row is not sent for review", () => {
    renderHeader([row(1, { submitted: true }), row(2)]);
    expect((screen.getByRole("button", { name: /complete run/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("is not held up by a row whose sample is voided, and completes the run", async () => {
    const user = userEvent.setup();
    const onComplete = renderHeader([row(1, { submitted: true }), row(2, { sampleVoided: true })]);
    const button = screen.getByRole("button", { name: /complete run/i });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    await user.click(button);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
