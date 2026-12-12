import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { BalanceCheckDialog } from "./BalanceCheckDialog";
import {
  instrumentService,
  type BalanceCheckConfigDto,
  type BalanceCheckRecordDto
} from "../../services/instrumentService";
import { isWebSerialSupported } from "../../services/serialPort";

vi.mock("../../services/serialPort", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/serialPort")>();
  return {
    ...actual,
    isWebSerialSupported: vi.fn(),
    serialPort: {
      ...actual.serialPort,
      isWebSerialSupported: vi.fn()
    }
  };
});

vi.mock("../../services/instrumentService", () => ({
  instrumentService: {
    getBalanceCheckConfig: vi.fn(),
    listBalanceCheckRecords: vi.fn(),
    recordBalanceCheck: vi.fn(),
    listRecentReadings: vi.fn(),
    submitFrame: vi.fn(),
    getFormat: vi.fn()
  }
}));

const sampleConfig: BalanceCheckConfigDto = {
  id: 1,
  version: 2,
  equipmentId: 11,
  equipmentCode: "BAL-01",
  equipmentName: "Analytical Balance 1",
  dailyCheckEnabled: true,
  minimumWeight: 10,
  minimumWeightUnit: "mg",
  updatedByUserId: 1,
  weights: [
    { id: 101, nominal: 100, unit: "mg", limitType: "Absolute", limit: 0.5, displayOrder: 1 },
    { id: 102, nominal: 1000, unit: "mg", limitType: "Percent", limit: 0.1, displayOrder: 2 }
  ]
};

describe("BalanceCheckDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isWebSerialSupported).mockReturnValue(false);
    vi.mocked(instrumentService.getBalanceCheckConfig).mockResolvedValue(sampleConfig);
    vi.mocked(instrumentService.listBalanceCheckRecords).mockResolvedValue([]);
    vi.mocked(instrumentService.listRecentReadings).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it("loads check weights, accepts readings + password, records check, and calls onPassed when passed", async () => {
    const user = userEvent.setup();
    const passedRecord: BalanceCheckRecordDto = {
      id: 500,
      equipmentId: 11,
      equipmentCode: "BAL-01",
      equipmentName: "Analytical Balance 1",
      labDate: "2026-11-28",
      performedByUserId: 1,
      performedByName: "Alice Analyst",
      signatureId: 99,
      passed: true,
      recordedAtUtc: "2026-11-28T08:15:00Z",
      results: [
        {
          id: 1,
          weightId: 101,
          nominal: 100,
          nominalUnit: "mg",
          limitType: "Absolute",
          limit: 0.5,
          value: 100.1,
          unit: "mg",
          provenance: { source: "Manual", equipmentId: 11, manualReason: "Daily verification weight check" },
          passed: true
        },
        {
          id: 2,
          weightId: 102,
          nominal: 1000,
          nominalUnit: "mg",
          limitType: "Percent",
          limit: 0.1,
          value: 1000.2,
          unit: "mg",
          provenance: { source: "Manual", equipmentId: 11, manualReason: "Daily verification weight check" },
          passed: true
        }
      ]
    };
    vi.mocked(instrumentService.recordBalanceCheck).mockResolvedValue(passedRecord);

    const onPassed = vi.fn();
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <BalanceCheckDialog
            open
            equipmentId={11}
            equipmentCode="BAL-01"
            equipmentName="Analytical Balance 1"
            onClose={vi.fn()}
            onPassed={onPassed}
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect((await screen.findAllByText("100 mg")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("1000 mg").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("±0.5 mg")).toBeTruthy();
    expect(screen.getByText("±0.1%")).toBeTruthy();

    await user.type(screen.getByLabelText("100 mg"), "100.1");
    await user.type(screen.getByLabelText("1000 mg"), "1000.2");

    const reasonBoxes = screen.getAllByLabelText(/Reason for manual entry/i);
    await user.type(reasonBoxes[0], "Daily verification weight check");
    await user.type(reasonBoxes[1], "Daily verification weight check");

    expect(screen.getByLabelText(/Analyst password/i).getAttribute("autocomplete")).toBe("current-password");
    await user.type(screen.getByLabelText(/Analyst password/i), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign & Record Check" }));

    await waitFor(() => {
      expect(instrumentService.recordBalanceCheck).toHaveBeenCalledWith(11, {
        weights: [
          {
            weightId: 101,
            input: {
              value: 100.1,
              unit: "mg",
              readingId: null,
              equipmentId: 11,
              manualReason: "Daily verification weight check"
            }
          },
          {
            weightId: 102,
            input: {
              value: 1000.2,
              unit: "mg",
              readingId: null,
              equipmentId: 11,
              manualReason: "Daily verification weight check"
            }
          }
        ],
        password: "secret123"
      });
    });

    expect(await screen.findByText("Daily balance check passed. You may continue weighing.")).toBeTruthy();
    expect(onPassed).toHaveBeenCalledWith(passedRecord);
  });

  it("displays failed outcome and does not invoke onPassed when a check fails", async () => {
    const user = userEvent.setup();
    const failedRecord: BalanceCheckRecordDto = {
      id: 501,
      equipmentId: 11,
      equipmentCode: "BAL-01",
      equipmentName: "Analytical Balance 1",
      labDate: "2026-11-28",
      performedByUserId: 1,
      performedByName: "Alice Analyst",
      signatureId: 100,
      passed: false,
      recordedAtUtc: "2026-11-28T08:20:00Z",
      results: [
        {
          id: 1,
          weightId: 101,
          nominal: 100,
          nominalUnit: "mg",
          limitType: "Absolute",
          limit: 0.5,
          value: 102.0,
          unit: "mg",
          provenance: { source: "Manual", equipmentId: 11, manualReason: "Daily verification weight check" },
          passed: false
        }
      ]
    };
    vi.mocked(instrumentService.getBalanceCheckConfig).mockResolvedValue({
      ...sampleConfig,
      weights: [sampleConfig.weights[0]]
    });
    vi.mocked(instrumentService.recordBalanceCheck).mockResolvedValue(failedRecord);

    const onPassed = vi.fn();
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <BalanceCheckDialog
            open
            equipmentId={11}
            onClose={vi.fn()}
            onPassed={onPassed}
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await user.type(await screen.findByLabelText("100 mg"), "102");
    await user.type(screen.getByLabelText(/Reason for manual entry/i), "Daily verification weight check");
    await user.type(screen.getByLabelText(/Analyst password/i), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign & Record Check" }));

    expect(
      await screen.findByText("Daily balance check failed. The balance remains blocked until a passing check is recorded.")
    ).toBeTruthy();
    expect(onPassed).not.toHaveBeenCalled();
  });
});
