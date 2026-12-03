import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { CapturedValueField } from "./CapturedValueField";
import type {
  BalanceCheckConfigDto,
  BalanceCheckRecordDto,
  CapturedValueInput,
  InstrumentEquipmentOption,
  InstrumentReadingDto
} from "../../services/instrumentService";
import { instrumentService } from "../../services/instrumentService";
import { serialPort, type WebSerialPort } from "../../services/serialPort";

vi.mock("../../services/serialPort", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/serialPort")>();
  return {
    ...actual,
    isWebSerialSupported: vi.fn(),
    serialPort: {
      ...actual.serialPort,
      isWebSerialSupported: vi.fn(),
      requestPort: vi.fn(),
      open: vi.fn(),
      onFrame: vi.fn(),
      write: vi.fn(),
      close: vi.fn()
    }
  };
});

vi.mock("../../services/instrumentService", () => ({
  instrumentService: {
    getFormat: vi.fn(),
    submitFrame: vi.fn(),
    listRecentReadings: vi.fn(),
    getBalanceCheckConfig: vi.fn(),
    listBalanceCheckRecords: vi.fn(),
    recordBalanceCheck: vi.fn()
  }
}));

import { isWebSerialSupported } from "../../services/serialPort";

const connectedBalance: InstrumentEquipmentOption[] = [
  {
    id: 11,
    code: "BAL-01",
    name: "Analytical Balance 1",
    type: "Balance",
    sectionId: 1,
    instrumentFormatId: 5,
    hasActiveFormat: true
  }
];

function Harness({
  equipmentOptions = connectedBalance,
  initialValue = "",
  initialCapture = null,
  errorText,
  onChangeSpy,
  onBalanceCheckPassed
}: {
  equipmentOptions?: InstrumentEquipmentOption[];
  initialValue?: string;
  initialCapture?: CapturedValueInput | null;
  errorText?: string;
  onChangeSpy?: (value: string, capture: CapturedValueInput | null) => void;
  onBalanceCheckPassed?: () => void;
}) {
  const [val, setVal] = useState(initialValue);
  const [cap, setCap] = useState<CapturedValueInput | null>(initialCapture);
  return (
    <PinnedLightTheme>
      <MemoryRouter>
        <CapturedValueField
          kind="Weight"
          targetUnit="mg"
          equipmentOptions={equipmentOptions}
          value={val}
          captureValue={cap}
          onChange={(nextVal, nextCap) => {
            setVal(nextVal);
            setCap(nextCap);
            onChangeSpy?.(nextVal, nextCap);
          }}
          errorText={errorText}
          label="Sample weight"
          onBalanceCheckPassed={onBalanceCheckPassed}
        />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

describe("CapturedValueField", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isWebSerialSupported).mockReturnValue(true);
    vi.mocked(serialPort.isWebSerialSupported).mockReturnValue(true);
    vi.mocked(instrumentService.listRecentReadings).mockResolvedValue([]);
    vi.mocked(instrumentService.getFormat).mockResolvedValue({
      id: 5,
      version: 1,
      name: "MT-SICS",
      kind: "Frame",
      isActive: true,
      createdAtUtc: "2026-11-28T00:00:00Z",
      createdByUserId: 1,
      latestVersion: {
        id: 1,
        versionNo: 1,
        parserKey: "mt-sics",
        configJson: '{"baudRate":9600,"dataBits":8,"parity":"none","stopBits":1}',
        createdByUserId: 1,
        createdAtUtc: "2026-11-28T00:00:00Z"
      },
      versions: []
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("posts raw frame from serial port via submitFrame and fills field with readingId on Ok", async () => {
    const user = userEvent.setup();
    let frameCallback: ((rawFrame: string) => void) | null = null;
    const fakePort: WebSerialPort = {
      open: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined)
    };
    vi.mocked(serialPort.requestPort).mockResolvedValue(fakePort);
    vi.mocked(serialPort.open).mockResolvedValue(undefined);
    vi.mocked(serialPort.write).mockResolvedValue(undefined);
    vi.mocked(serialPort.onFrame).mockImplementation((_port, cb) => {
      frameCallback = cb;
      return vi.fn();
    });

    const reading: InstrumentReadingDto = {
      id: 901,
      equipmentId: 11,
      equipmentCode: "BAL-01",
      equipmentName: "Analytical Balance 1",
      kind: "Weight",
      route: "Browser",
      rawSha256: "abc",
      formatVersionId: 1,
      parseStatus: "Ok",
      valueText: "0.1234",
      value: 0.1234,
      unit: "g",
      receivedAtUtc: "2026-11-28T12:00:00Z",
      isUsed: false
    };
    vi.mocked(instrumentService.submitFrame).mockResolvedValue(reading);

    const onChangeSpy = vi.fn();
    render(<Harness onChangeSpy={onChangeSpy} />);

    await user.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(serialPort.open).toHaveBeenCalled());

    await user.click(screen.getByRole("button", { name: "Read" }));
    expect(serialPort.write).toHaveBeenCalled();

    await act(async () => {
      frameCallback?.("S S     0.1234 g");
    });

    expect(instrumentService.submitFrame).toHaveBeenCalledWith(11, { frameText: "S S     0.1234 g" });
    await waitFor(() => {
      const input = screen.getByLabelText(/Sample weight/i) as HTMLInputElement;
      expect(input.value).toBe("123.4");
    });
    expect(onChangeSpy).toHaveBeenLastCalledWith("123.4", {
      value: 123.4,
      unit: "mg",
      readingId: 901,
      equipmentId: 11,
      manualReason: null
    });
  });

  it("shows 'Wait for a stable reading.' on Unstable frame and does not select or fill the field", async () => {
    const user = userEvent.setup();
    let frameCallback: ((rawFrame: string) => void) | null = null;
    const fakePort: WebSerialPort = {
      open: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined)
    };
    vi.mocked(serialPort.requestPort).mockResolvedValue(fakePort);
    vi.mocked(serialPort.open).mockResolvedValue(undefined);
    vi.mocked(serialPort.onFrame).mockImplementation((_port, cb) => {
      frameCallback = cb;
      return vi.fn();
    });

    vi.mocked(instrumentService.submitFrame).mockResolvedValue({
      id: 902,
      equipmentId: 11,
      equipmentCode: "BAL-01",
      equipmentName: "Analytical Balance 1",
      kind: "Weight",
      route: "Browser",
      rawSha256: "def",
      formatVersionId: 1,
      parseStatus: "Unstable",
      valueText: "0.1230",
      value: 0.123,
      unit: "g",
      receivedAtUtc: "2026-11-28T12:01:00Z",
      isUsed: false
    });

    const onChangeSpy = vi.fn();
    render(<Harness onChangeSpy={onChangeSpy} />);

    await user.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(frameCallback).not.toBeNull());

    await act(async () => {
      frameCallback?.("S D     0.1230 g");
    });

    expect(await screen.findByText("Wait for a stable reading.")).toBeTruthy();
    const input = screen.getByLabelText(/Sample weight/i) as HTMLInputElement;
    expect(input.value).toBe("");
    expect(onChangeSpy).not.toHaveBeenCalled();
  });

  it("requires instrument selection and 10-1000 char reason for typed value on a connected field", async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();
    render(<Harness onChangeSpy={onChangeSpy} />);

    const input = screen.getByLabelText(/Sample weight/i);
    await user.type(input, "50.5");

    const reasonInput = await screen.findByLabelText(/Reason for manual entry/i);
    await user.type(reasonInput, "short");
    expect(screen.getByText("Reason must be between 10 and 1000 characters.")).toBeTruthy();

    await user.clear(reasonInput);
    await user.type(reasonInput, "Serial cable disconnected for calibration check");
    expect(screen.queryByText("Reason must be between 10 and 1000 characters.")).toBeNull();
    expect(onChangeSpy).toHaveBeenLastCalledWith("50.5", {
      value: 50.5,
      unit: "mg",
      readingId: null,
      equipmentId: 11,
      manualReason: "Serial cable disconnected for calibration check"
    });
  });

  it("renders inline server refusal and opens BalanceCheckDialog when daily balance check is missing", async () => {
    const user = userEvent.setup();
    const cfg: BalanceCheckConfigDto = {
      id: 1,
      version: 1,
      equipmentId: 11,
      equipmentCode: "BAL-01",
      equipmentName: "Analytical Balance 1",
      dailyCheckEnabled: true,
      minimumWeight: 10,
      minimumWeightUnit: "mg",
      updatedByUserId: 1,
      weights: [
        { id: 71, nominal: 100, unit: "mg", limitType: "Absolute", limit: 0.5, displayOrder: 1 }
      ]
    };
    const passedRecord: BalanceCheckRecordDto = {
      id: 300,
      equipmentId: 11,
      equipmentCode: "BAL-01",
      equipmentName: "Analytical Balance 1",
      labDate: "2026-11-28",
      performedByUserId: 1,
      performedByName: "Alice",
      signatureId: 88,
      passed: true,
      recordedAtUtc: "2026-11-28T08:00:00Z",
      results: []
    };
    vi.mocked(instrumentService.getBalanceCheckConfig).mockResolvedValue(cfg);
    vi.mocked(instrumentService.listBalanceCheckRecords).mockResolvedValue([]);
    vi.mocked(instrumentService.recordBalanceCheck).mockResolvedValue(passedRecord);

    const onPassed = vi.fn();
    render(
      <Harness
        errorText="Balance BAL-01 has no passed check today."
        onBalanceCheckPassed={onPassed}
      />
    );

    expect(screen.getByText("Balance BAL-01 has no passed check today.")).toBeTruthy();
    const checkBtn = screen.getByRole("button", { name: "Perform daily balance check" });
    await user.click(checkBtn);

    expect(await screen.findByText("Daily Balance Check")).toBeTruthy();
  });

  it("shows 'Connect through the agent or type with a reason' when Web Serial is not supported", () => {
    vi.mocked(isWebSerialSupported).mockReturnValue(false);
    vi.mocked(serialPort.isWebSerialSupported).mockReturnValue(false);

    render(<Harness />);

    expect(screen.getByText("Connect through the agent or type with a reason")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
  });

  it("renders a plain numeric input when no connected active-format instrument exists", async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();
    render(<Harness equipmentOptions={[]} onChangeSpy={onChangeSpy} />);

    const input = screen.getByLabelText(/Sample weight/i);
    await user.type(input, "25");

    expect(screen.queryByLabelText(/Reason for manual entry/i)).toBeNull();
    expect(onChangeSpy).toHaveBeenLastCalledWith("25", null);
  });
});
