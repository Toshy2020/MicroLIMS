import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { InstrumentDataPanel } from "./InstrumentDataPanel";
import {
  instrumentDataService,
  type PendingIngestItemDto,
  type ProposedExportRowDto
} from "../../services/instrumentDataService";

vi.mock("../../services/instrumentDataService", () => ({
  instrumentDataService: {
    listPending: vi.fn(),
    proposeForRun: vi.fn(),
    adoptToRun: vi.fn()
  }
}));

const pendingItem: PendingIngestItemDto = {
  ingestVersionId: 42,
  ingestId: 10,
  equipmentId: 7,
  equipmentCode: "HPLC-01",
  sequenceName: "SEQ-2026-11",
  injectionNumber: 1,
  reportFileName: "empower-export.csv",
  reportSha256: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
  receivedAtUtc: "2026-11-28T10:00:00Z",
  acquiredAtLocalText: "2026-11-28 12:00:00",
  parserVersion: "format:3:v1",
  rowCount: 2,
  status: "PendingReview"
};

const proposedRows: ProposedExportRowDto[] = [
  {
    rowIndex: 1,
    sampleName: "FP2611001_Inj1",
    batch: "B-100",
    testOrderNumber: null,
    analyte: "Paracetamol",
    resultText: "1234.56",
    result: 1234.56,
    unit: "mAU*s",
    candidates: [
      {
        testOrderId: 101,
        runSampleId: 501,
        sampleNumber: "FP2611001",
        batchNumber: "B-100",
        testCode: "HPLC-ASSAY",
        matchReason: "SampleName, Batch"
      }
    ]
  },
  {
    rowIndex: 2,
    sampleName: "Unknown_Batch_Inj2",
    batch: "B-SHARED",
    testOrderNumber: null,
    analyte: "Paracetamol",
    resultText: "999.10",
    result: 999.1,
    unit: "mAU*s",
    candidates: [
      {
        testOrderId: 102,
        runSampleId: 502,
        sampleNumber: "FP2611002",
        batchNumber: "B-SHARED",
        testCode: "HPLC-ASSAY",
        matchReason: "Batch"
      },
      {
        testOrderId: 103,
        runSampleId: 503,
        sampleNumber: "FP2611003",
        batchNumber: "B-SHARED",
        testCode: "HPLC-ASSAY",
        matchReason: "Batch"
      }
    ]
  }
];

function renderPanel(onAdopted = vi.fn()) {
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <InstrumentDataPanel equipmentId={7} runId={55} runKind="hplc" canOperate onAdopted={onAdopted} />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

describe("InstrumentDataPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(cleanup);

  it("loads pending export files, proposes matches, and adopts only confirmed rows", async () => {
    const user = userEvent.setup();
    vi.mocked(instrumentDataService.listPending).mockResolvedValue([pendingItem]);
    vi.mocked(instrumentDataService.proposeForRun).mockResolvedValue(proposedRows);
    vi.mocked(instrumentDataService.adoptToRun).mockResolvedValue({
      ingestVersionId: 42,
      adoptedRowCount: 1,
      status: "Adopted",
      statusReason: "Adopted to HPLC run RUN-1"
    });
    const onAdopted = vi.fn();

    renderPanel(onAdopted);

    expect(await screen.findByText("empower-export.csv")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /review matches/i }));

    expect(await screen.findByText("FP2611001_Inj1")).toBeTruthy();
    expect(screen.getByText("Unknown_Batch_Inj2")).toBeTruthy();
    expect(screen.getByText(/2 candidate matches/i)).toBeTruthy();

    // Neither row is checked automatically; button stays disabled until a row is confirmed and password entered.
    const adoptButton = screen.getByRole("button", { name: /adopt confirmed rows/i });
    expect(adoptButton).toHaveProperty("disabled", true);

    // Row 2 has 2 candidates and no pre-selected target, so its checkbox is disabled until chosen.
    const row2Checkbox = screen.getByRole("checkbox", { name: /confirm row 2/i });
    expect(row2Checkbox).toHaveProperty("disabled", true);

    // Confirm ONLY row 1 (leave row 2 unconfirmed) and set replicate to 2.
    const row1Checkbox = screen.getByRole("checkbox", { name: /confirm row 1/i });
    await user.click(row1Checkbox);

    const rep1Input = screen.getByLabelText(/replicate number for row 1/i);
    await user.clear(rep1Input);
    await user.type(rep1Input, "2");

    const passwordInput = screen.getByLabelText(/signing password/i);
    expect(passwordInput.getAttribute("autocomplete")).toBe("current-password");
    await user.type(passwordInput, "AnalystPass1!");

    expect(adoptButton).toHaveProperty("disabled", false);
    await user.click(adoptButton);

    await waitFor(() => {
      expect(instrumentDataService.adoptToRun).toHaveBeenCalledWith("hplc", 42, 55, {
        password: "AnalystPass1!",
        confirmations: [{ rowIndex: 1, testOrderId: 101, replicateNo: 2 }]
      });
    });
    expect(onAdopted).toHaveBeenCalledTimes(1);
  });
});
