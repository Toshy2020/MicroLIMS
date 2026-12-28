import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, type AxiosResponse } from "axios";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../theme";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { BenchModeProvider } from "../theme/BenchModeContext";
import { FloatingDialog } from "./FloatingDialog";
import { DialogBusyContext, DialogBusyStateContext, useDialogBusyCounter } from "./DialogBusyContext";
import { LocationResultGridDialog } from "../modules/testingWorkspace/LocationResultGridDialog";
import { PathogenLocationResultGridDialog } from "../modules/testingWorkspace/PathogenLocationResultGridDialog";
import { WaterLocationResultGridDialog } from "../modules/testingWorkspace/WaterLocationResultGridDialog";
import { TestWorkflowService } from "../modules/testingWorkspace/services/TestWorkflowService";
import { NewSampleDialog } from "../modules/receiving/dialogs/NewSampleDialog";
import { ReceiveService } from "../modules/receiving/services/ReceiveService";
import { entryDefaultsService } from "../services/entryDefaultsService";
import { masterDataOptions } from "../services/masterDataOptions";
import { TitrantStandardizationDialog } from "../modules/solutionPreparation/components/TitrantStandardizationDialog";
import { SolutionPreparationService } from "../modules/solutionPreparation/services/SolutionPreparationService";
import type { SolutionPreparationResponse } from "../modules/solutionPreparation/types";
import { CapturedValueField } from "./instruments/CapturedValueField";
import { instrumentService, type InstrumentEquipmentOption, type InstrumentReadingDto } from "../services/instrumentService";
import { isWebSerialSupported, serialPort, type WebSerialPort } from "../services/serialPort";

vi.mock("../modules/testingWorkspace/services/TestWorkflowService", () => ({
  TestWorkflowService: {
    getCurrentStep: vi.fn(),
    getLocations: vi.fn(),
    recordBatchResults: vi.fn(),
    recordBatchPathogenResults: vi.fn(),
    recordWaterBatchReadings: vi.fn()
  }
}));

vi.mock("../modules/receiving/services/ReceiveService", () => ({
  ReceiveService: {
    receiveBatch: vi.fn(),
    receiveItemBased: vi.fn(),
    receiveWater: vi.fn(),
    receiveEM: vi.fn(),
    receiveAfterCleaning: vi.fn(),
    receiptLabs: vi.fn(),
    itemGrades: vi.fn(),
    uploadSampleDocument: vi.fn()
  }
}));

vi.mock("../services/entryDefaultsService", () => ({
  entryDefaultsService: { get: vi.fn() }
}));

vi.mock("../services/masterDataOptions", () => ({
  masterDataOptions: {
    getCausesOfTesting: vi.fn(),
    getSamplers: vi.fn(),
    getProductionStages: vi.fn(),
    getWaterSamplingPoints: vi.fn(),
    getWaterDepartments: vi.fn(),
    getDepartments: vi.fn(),
    getMachines: vi.fn(),
    getItems: vi.fn()
  }
}));

vi.mock("../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({
    TitrantStandardized: "Recorded TitrantStandardized"
  })
}));

vi.mock("../modules/solutionPreparation/services/SolutionPreparationService", () => ({
  SolutionPreparationService: {
    getStandardLotOptions: vi.fn(),
    getReferenceOptions: vi.fn(),
    standardize: vi.fn()
  }
}));

vi.mock("../services/serialPort", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/serialPort")>();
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

vi.mock("../services/instrumentService", () => ({
  instrumentService: {
    getFormat: vi.fn(),
    submitFrame: vi.fn(),
    listRecentReadings: vi.fn(),
    getBalanceCheckConfig: vi.fn(),
    listBalanceCheckRecords: vi.fn(),
    recordBalanceCheck: vi.fn()
  }
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeAxiosError(status: number, message: string): AxiosError {
  return new AxiosError(message, String(status), undefined, undefined, {
    status,
    statusText: "Error",
    headers: {},
    config: {} as AxiosResponse["config"],
    data: { message }
  });
}

function wrap(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <LanguageProvider>
          <ThemeProvider theme={lightTheme}>
            <PinnedLightTheme>
              <BenchModeProvider>{ui}</BenchModeProvider>
            </PinnedLightTheme>
          </ThemeProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_full_name", "Admin One");
  localStorage.setItem("microlims_username", "admin");
  localStorage.setItem("microlims_sign_in_method", "Local");
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Round 3 (point 9) — Three location grids", () => {
  it("LocationResultGridDialog blocks Escape during save and frees keeping input on refusal", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getLocations).mockResolvedValue([
      {
        id: 101,
        locationType: "SettlingPlate",
        locationName: "Filling Room A",
        gradeClassification: "Grade A",
        alertLimit: "1",
        actionLimit: "3",
        specLimit: "5",
        cfuResult: null,
        calculatedResult: null,
        reportedResult: null,
        rawReadings: null,
        status: null,
        enteredAt: null
      }
    ]);
    vi.mocked(TestWorkflowService.recordBatchResults).mockReturnValue(pending.promise);

    wrap(
      <LocationResultGridDialog
        open
        testOrderId={55}
        testCode="EM-AIR"
        displayName="Batch EM-01"
        minReadyAt={null}
        onClose={onClose}
        onSubmitted={vi.fn()}
      />
    );

    const input = await screen.findByLabelText(/Filling Room A.*1/i);
    await user.type(input, "2");
    await user.click(screen.getByRole("button", { name: /Submit results/i }));

    await waitFor(() => {
      expect(TestWorkflowService.recordBatchResults).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("dialog").querySelector('[aria-busy="true"]')).not.toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Grid save refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Grid save refused")).toBeTruthy();
      expect(screen.getByRole("dialog").querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText(/Filling Room A.*1/i) as HTMLInputElement).value).toBe("2");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("PathogenLocationResultGridDialog blocks Escape during save and frees keeping input on refusal", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getLocations).mockResolvedValue([
      {
        id: 301,
        locationType: "Swab",
        locationName: "Isolator Port 1",
        gradeClassification: "Grade A",
        alertLimit: null,
        actionLimit: null,
        specLimit: null,
        cfuResult: null,
        calculatedResult: null,
        reportedResult: null,
        rawReadings: null,
        status: null,
        enteredAt: null
      }
    ]);
    vi.mocked(TestWorkflowService.recordBatchPathogenResults).mockReturnValue(pending.promise);

    wrap(
      <PathogenLocationResultGridDialog
        open
        testOrderId={77}
        testCode="EM-PATH"
        displayName="Pathogen Batch 01"
        minReadyAt={null}
        onClose={onClose}
        onSubmitted={vi.fn()}
      />
    );

    await user.click(await screen.findByRole("radio", { name: /^Yes$/i }));
    await user.click(screen.getByRole("button", { name: /Submit results/i }));

    await waitFor(() => {
      expect(TestWorkflowService.recordBatchPathogenResults).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("dialog").querySelector('[aria-busy="true"]')).not.toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Pathogen grid refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Pathogen grid refused")).toBeTruthy();
      expect(screen.getByRole("dialog").querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByRole("radio", { name: /^Yes$/i }) as HTMLInputElement).checked).toBe(true);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("WaterLocationResultGridDialog blocks Escape during save and frees keeping input on refusal", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getLocations).mockResolvedValue([
      {
        id: 201,
        locationType: "SamplingPoint",
        locationName: "PW Point 1",
        gradeClassification: null,
        alertLimit: "10",
        actionLimit: "50",
        specLimit: "100",
        cfuResult: null,
        rawReadings: null,
        calculatedResult: null,
        reportedResult: null,
        status: null,
        enteredAt: null
      }
    ]);
    vi.mocked(TestWorkflowService.recordWaterBatchReadings).mockReturnValue(pending.promise);

    wrap(
      <WaterLocationResultGridDialog
        open
        testOrderId={88}
        testCode="WATER-TAMC"
        displayName="Water Batch 01"
        minReadyAt={null}
        onClose={onClose}
        onSubmitted={vi.fn()}
      />
    );

    const input = await screen.findByLabelText(/PW Point 1.*1/i);
    await user.type(input, "5");
    await user.click(screen.getByRole("button", { name: /Submit results/i }));

    await waitFor(() => {
      expect(TestWorkflowService.recordWaterBatchReadings).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("dialog").querySelector('[aria-busy="true"]')).not.toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Water grid refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Water grid refused")).toBeTruthy();
      expect(screen.getByRole("dialog").querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText(/PW Point 1.*1/i) as HTMLInputElement).value).toBe("5");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Round 3 (point 9) — NewSampleDialog and TitrantStandardizationDialog", () => {
  it("NewSampleDialog blocks Escape during save and frees keeping input on refusal", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const pending = deferred<never>();

    vi.mocked(entryDefaultsService.get).mockResolvedValue({ defaults: [] });
    vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 1, name: "Routine" }] as never);
    vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([{ id: 1, name: "Analyst Alice" }] as never);
    vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([{ id: 1, name: "Bulk", isActive: true, role: "Bulk" }] as never);
    vi.mocked(masterDataOptions.getWaterSamplingPoints).mockResolvedValue([] as never);
    vi.mocked(masterDataOptions.getWaterDepartments).mockResolvedValue([] as never);
    vi.mocked(masterDataOptions.getDepartments).mockResolvedValue([] as never);
    vi.mocked(masterDataOptions.getMachines).mockResolvedValue([] as never);
    vi.mocked(masterDataOptions.getItems).mockResolvedValue([{ id: 10, name: "Paracetamol 500mg", category: "FinishedProduct" }] as never);
    vi.mocked(ReceiveService.receiptLabs).mockResolvedValue([
      { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Laboratory", testCount: 2 }
    ]);
    vi.mocked(ReceiveService.itemGrades).mockResolvedValue([]);
    vi.mocked(ReceiveService.receiveBatch).mockReturnValue(pending.promise);

    wrap(
      <NewSampleDialog
        open
        onClose={onClose}
        onSuccess={vi.fn()}
        allowedCategories={["product"]}
        labMode={{ kind: "fixed", sectionId: 2, code: "FP" }}
      />
    );

    await user.click(await screen.findByText("Product"));
    await user.click(screen.getByRole("button", { name: /Next/i }));
    await user.click(await screen.findByLabelText("Sample 1 item"));
    await user.click(await screen.findByRole("option", { name: "Paracetamol 500mg" }));
    await user.click(screen.getByLabelText("Sample 1 production stage"));
    await user.click(await screen.findByRole("option", { name: "Bulk" }));
    await user.click(screen.getByLabelText("Sample 1 cause of testing"));
    await user.click(await screen.findByRole("option", { name: "Routine" }));
    await user.type(screen.getByLabelText("Sample 1 quantity"), "50g");
    await user.type(screen.getByPlaceholderText("Sampled By"), "Analyst Alice");
    await user.type(screen.getByLabelText("Sample 1 batch number"), "BATCH-P1");
    await user.type(screen.getByLabelText("Sample 1 control number"), "CTRL-P1");
    await user.click(screen.getByRole("button", { name: /Save All Samples/i }));

    await waitFor(() => {
      expect(ReceiveService.receiveBatch).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole("dialog").querySelector('[aria-busy="true"]')).not.toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Sample save refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByRole("dialog").querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText("Sample 1 batch number") as HTMLInputElement).value).toBe("BATCH-P1");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("TitrantStandardizationDialog blocks Escape during standardize and frees keeping input on refusal", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const pending = deferred<never>();

    vi.mocked(SolutionPreparationService.getStandardLotOptions).mockResolvedValue([
      { materialId: 5, usable: true, purity: 99, lotLabel: "STD-5" }
    ] as never);
    vi.mocked(SolutionPreparationService.getReferenceOptions).mockResolvedValue([] as never);
    vi.mocked(SolutionPreparationService.standardize).mockReturnValue(pending.promise);

    const preparation = {
      id: 31,
      code: "T-31",
      recipeSnapshotJson: JSON.stringify({ replicateCount: 1 })
    } as SolutionPreparationResponse;

    wrap(
      <TitrantStandardizationDialog open preparation={preparation} onClose={onClose} onSuccess={vi.fn()} />
    );

    await user.type(await screen.findByLabelText(/weight.*mg/i), "5");
    await user.type(screen.getByLabelText(/titrant vol/i), "10");
    await user.click(screen.getByRole("button", { name: /sign.*submit/i }));
    await user.type(await screen.findByLabelText(/^Password/), "pw-123");
    await user.click(screen.getByRole("button", { name: /^Sign and submit$/i }));

    await waitFor(() => {
      expect(SolutionPreparationService.standardize).toHaveBeenCalledTimes(1);
    });
    const sigDialog = screen.getByRole("dialog", { name: /Electronic Signature/i });
    expect(sigDialog.querySelector('[aria-busy="true"]')).not.toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Standardization refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Standardization refused")).toBeTruthy();
      expect(sigDialog.querySelector('[aria-busy="true"]')).toBeNull();
    });
    // Cancel the signature dialog to verify the standardization form kept its input and frees on Escape.
    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect((await screen.findByLabelText(/weight.*mg/i) as HTMLInputElement).value).toBe("5");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Round 3 (point 6) — CapturedValueFieldCore overlapping frames counter", () => {
  it("keeps enclosing dialog busy until both overlapping submitFrame requests settle", async () => {
    const user = userEvent.setup();
    const frame1 = deferred<InstrumentReadingDto>();
    const frame2 = deferred<InstrumentReadingDto>();
    let onFrameCallback: ((raw: string) => void) | undefined;

    vi.mocked(isWebSerialSupported).mockReturnValue(true);
    vi.mocked(serialPort.isWebSerialSupported).mockReturnValue(true);
    vi.mocked(serialPort.requestPort).mockResolvedValue({} as WebSerialPort);
    vi.mocked(serialPort.open).mockResolvedValue(undefined);
    vi.mocked(serialPort.close).mockResolvedValue(undefined);
    vi.mocked(serialPort.onFrame).mockImplementation((_port, cb) => {
      onFrameCallback = cb;
      return () => undefined;
    });
    vi.mocked(instrumentService.getFormat).mockResolvedValue({ latestVersion: null } as never);
    vi.mocked(instrumentService.listRecentReadings).mockResolvedValue([]);
    vi.mocked(instrumentService.getBalanceCheckConfig).mockResolvedValue({ dailyCheckEnabled: false, weights: [] } as never);
    vi.mocked(instrumentService.submitFrame)
      .mockReturnValueOnce(frame1.promise)
      .mockReturnValueOnce(frame2.promise);

    const equipment: InstrumentEquipmentOption[] = [
      { id: 11, code: "BAL-01", name: "Balance 1", type: "Balance", sectionId: 1, instrumentFormatId: 5, hasActiveFormat: true }
    ];

    function Host() {
      const [val, setVal] = useState("");
      const dialogBusy = useDialogBusyCounter();
      return (
        <FloatingDialog open busy={dialogBusy.busy} title="Capture Dialog" onClose={vi.fn()}>
          <DialogBusyContext.Provider value={dialogBusy.contextValue}>
            <DialogBusyStateContext.Provider value={dialogBusy.busy}>
              <CapturedValueField
                kind="Weight"
                targetUnit="g"
                equipmentOptions={equipment}
                label="Weight"
                value={val}
                captureValue={null}
                onChange={(next) => setVal(next)}
              />
            </DialogBusyStateContext.Provider>
          </DialogBusyContext.Provider>
        </FloatingDialog>
      );
    }

    wrap(<Host />);
    await user.click(await screen.findByRole("button", { name: /Connect/i }));
    await waitFor(() => expect(onFrameCallback).toBeDefined());

    act(() => {
      onFrameCallback?.("10.00 g");
      onFrameCallback?.("10.01 g");
    });

    await waitFor(() => {
      expect(instrumentService.submitFrame).toHaveBeenCalledTimes(2);
    });
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull();

    // First frame resolves: second is still pending, so dialog MUST remain busy!
    await act(async () => {
      frame1.resolve({ id: 1, value: 10, unit: "g", status: "Stable" } as unknown as InstrumentReadingDto);
      await frame1.promise;
    });
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull();

    // Second frame resolves: counter hits 0, dialog is freed.
    await act(async () => {
      frame2.resolve({ id: 2, value: 10.01, unit: "g", status: "Stable" } as unknown as InstrumentReadingDto);
      await frame2.promise;
    });
    await waitFor(() => {
      expect(dialog.querySelector('[aria-busy="true"]')).toBeNull();
    });
  });
});
