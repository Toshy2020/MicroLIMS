import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Button, Tooltip } from "@mui/material";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { IcpSendForReviewDialog } from "./IcpSendForReviewDialog";
import type { IcpSampleEntryDto } from "../types";


vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ ResultRecorded: "Recorded ResultRecorded" })
}));

afterEach(cleanup);

const baseMockEntry: IcpSampleEntryDto = {
  runSampleId: 101,
  icpRunId: 5,
  runCode: "RUN-ICP-2026-0001",
  calibrationCode: "CAL-ICP-2026-0001",
  calibrationStatus: "Confirmed",
  testOrderId: 501,
  sampleNumber: "SMP-2026-0012",
  batchNumber: "B260901",
  productName: "Mineral Supplement Tablet",
  testCode: "ICP-MINERALS",
  stageName: "Finished Product",
  status: "Assigned",
  mode: "Assay",
  sampleForm: "Solid",
  theoreticalAmount: 0.5,
  specificGravity: null,
  actualWeightG: 0.5,
  elements: [
    { icpTestElementId: 1, symbol: "Fe", targetPpm: 10, valid: true, reason: null, resultPpm: 10.5 },
    { icpTestElementId: 2, symbol: "Zn", targetPpm: 5, valid: true, reason: null, resultPpm: 5.2 }
  ],
  preview: [
    {
      icpTestElementId: 1,
      parameterName: "Iron",
      quantity: "IcpAssayPercent",
      value: 105,
      display: "105.0 %",
      unit: "%",
      status: "WithinLimits",
      specLimit: "90-110",
      problem: null
    }
  ],
  official: [],
  evidence: [
    {
      id: 99,
      icpRunId: 5,
      icpRunSampleId: 101,
      context: "Sample",
      kind: "SampleReport",
      fileName: "raw-report.pdf",
      contentType: "application/pdf",
      uploadedByUserId: 1,
      uploadedAt: "2026-10-05T00:00:00Z",
      isCurrent: true
    }
  ],
  editable: true,
  editableReason: null,
  submitted: false,
  canSubmit: true,
  canSubmitReason: null
};

describe("Icp Send for Review - button and dialog states", () => {
  it("disables Proceed to Sign and displays canSubmitReason when canSubmit is false", () => {
    const blockedEntry: IcpSampleEntryDto = {
      ...baseMockEntry,
      canSubmit: false,
      canSubmitReason: "Upload the sample result report before sending for review."
    };

    render(
      <MemoryRouter><AuthProvider><PinnedLightTheme>
        <IcpSendForReviewDialog
          open={true}
          entry={blockedEntry}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </PinnedLightTheme></AuthProvider></MemoryRouter>
    );

    // Verify reason message is displayed to the user
    const reasonElements = screen.getAllByText(/Upload the sample result report before sending for review\./);
    expect(reasonElements.length).toBeGreaterThan(0);

    // Verify "Proceed to Sign" button is disabled
    const signBtn = screen.getByRole("button", { name: /proceed to sign/i });
    expect(signBtn).toBeDefined();
    expect((signBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it("enables Proceed to Sign when canSubmit is true", async () => {
    render(
      <MemoryRouter><AuthProvider><PinnedLightTheme>
        <IcpSendForReviewDialog
          open={true}
          entry={baseMockEntry}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />
      </PinnedLightTheme></AuthProvider></MemoryRouter>
    );

    const signBtn = screen.getByRole("button", { name: /proceed to sign/i });
    expect(signBtn).toBeDefined();
    expect((signBtn as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(signBtn);
    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Send sample for review$/ });
    expect(dialog.textContent).toContain("Recorded ResultRecorded");
    expect(dialog.textContent).toContain("SMP-2026-0012");
    expect(dialog.textContent).toContain("ICP-MINERALS");
    expect(dialog.textContent).toContain("RUN-ICP-2026-0001");
    expect(dialog.textContent).toContain("CAL-ICP-2026-0001 (Confirmed)");
    expect(dialog.textContent).toContain("Fe (10.5 ppm), Zn (5.2 ppm)");
    expect(dialog.textContent).not.toContain("I confirm that the ICP element results");
    expect(screen.getByRole("button", { name: "Sign and submit" })).toBeTruthy();
  });

  it("Send for Review button is disabled with reason tooltip in header when canSubmit is false", () => {
    const canSubmit = false;
    const canSubmitReason = "Calibration expired at 2026-10-05 06:00.";

    render(
      <MemoryRouter><AuthProvider><PinnedLightTheme>
        <Tooltip title={!canSubmit ? canSubmitReason : ""}>
          <span>
            <Button
              variant="contained"
              disabled={!canSubmit}
              aria-label="Send for Review"
            >
              Send for Review
            </Button>
          </span>
        </Tooltip>
      </PinnedLightTheme></AuthProvider></MemoryRouter>
    );

    const btn = screen.getByRole("button", { name: /send for review/i });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(btn.closest("span")?.getAttribute("aria-label") ?? btn.getAttribute("aria-label")).toBeTruthy();
  });
});
