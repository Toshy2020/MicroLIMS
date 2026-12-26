import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, type AxiosResponse } from "axios";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../theme";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { TestWorkflowDialogRouter } from "../modules/testingWorkspace/FloatingDialogs";
import { TestWorkflowService } from "../modules/testingWorkspace/services/TestWorkflowService";
import { SampleSummaryService } from "../modules/testingWorkspace/services/SampleSummaryService";
import { SpecificationService } from "../modules/laboratoryConfiguration/specifications/services/SpecificationService";
import { masterDataOptions } from "../services/masterDataOptions";
import { EquipmentConfigurationService } from "../modules/laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService";
import { getSections } from "../services/laboratorySectionService";
import { HplcWorkspaceService } from "../modules/hplcWorkspace/services/HplcWorkspaceService";
import { MaterialService } from "../modules/inventory/materials/services/MaterialService";
import { ItemService } from "../modules/laboratoryConfiguration/items/services/ItemService";
import { startNewLabsSession } from "../hooks/myLabsCache";
import type { SampleCard, TestOrderSummary } from "../modules/testingWorkspace/types/workspaceTypes";
import type { CurrentStepResponse, TitrationContext } from "../modules/testingWorkspace/types/testWorkflowTypes";

vi.mock("../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({
    ResultRecorded: "Recorded ResultRecorded",
    TestOutsourced: "Recorded TestOutsourced"
  })
}));

vi.mock("../modules/testingWorkspace/services/TestWorkflowService", () => ({
  TestWorkflowService: {
    getCurrentStep: vi.fn(),
    recordLocationResults: vi.fn(),
    recordMeasurementResult: vi.fn(),
    recordGravimetricResult: vi.fn(),
    getTitrationContext: vi.fn(),
    getMoisture: vi.fn(),
    recordTitrationResult: vi.fn(),
    recordUvResult: vi.fn(),
    recordQualitativeResult: vi.fn(),
    recordDissolutionResult: vi.fn(),
    recordDissolutionStage: vi.fn(),
    recordDisintegrationResult: vi.fn(),
    recordDisintegrationStage: vi.fn(),
    recordWeightVariationResult: vi.fn(),
    recordWeightVariationStage: vi.fn(),
    uploadExternalReport: vi.fn(),
    recordOutsourcedResult: vi.fn(),
    outsourceTest: vi.fn()
  }
}));

vi.mock("../modules/testingWorkspace/services/SampleSummaryService", () => ({
  SampleSummaryService: {
    getSummary: vi.fn()
  }
}));

vi.mock("../modules/laboratoryConfiguration/specifications/services/SpecificationService", () => ({
  SpecificationService: {
    getForTestOrder: vi.fn()
  }
}));

vi.mock("../modules/laboratoryConfiguration/items/services/ItemService", () => ({
  ItemService: {
    getAll: vi.fn()
  }
}));

vi.mock("../services/masterDataOptions", () => ({
  masterDataOptions: {
    getTestDefinitions: vi.fn(),
    getEquipment: vi.fn(),
    getReleasedMedia: vi.fn()
  }
}));

vi.mock("../modules/laboratoryConfiguration/masterDataSimple/services/EquipmentConfigurationService", () => ({
  EquipmentConfigurationService: {
    getConfiguredSummary: vi.fn()
  }
}));

vi.mock("../services/laboratorySectionService", () => ({
  getSections: vi.fn()
}));

vi.mock("../modules/hplcWorkspace/services/HplcWorkspaceService", () => ({
  HplcWorkspaceService: {
    getDissolutionStandard: vi.fn()
  }
}));

vi.mock("../modules/inventory/materials/services/MaterialService", () => ({
  MaterialService: {
    getUsableReferenceStandards: vi.fn()
  }
}));

function seedAuth(permissions: string[] = ["Samples.View", "tests.outsource"]) {
  const payload = btoa(
    JSON.stringify({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SystemAdministrator",
      permission: permissions
    })
  );
  localStorage.setItem("microlims_token", `h.${payload}.s`);
  localStorage.setItem("microlims_username", "analyst");
  localStorage.setItem("microlims_full_name", "Analyst One");
  localStorage.setItem("microlims_sign_in_method", "Local");
}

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

function makeStep(workflowType: string, testName: string, extra: Partial<CurrentStepResponse> = {}): CurrentStepResponse {
  return {
    biochemicalSourcePlateResultId: null,
    testOrderId: 55,
    testName,
    workflowType: workflowType as CurrentStepResponse["workflowType"],
    step: null,
    stepNumber: 1,
    totalSteps: 1,
    sampleContext: { sampleName: "Test Sample" } as CurrentStepResponse["sampleContext"],
    incubationLock: null,
    previousSteps: [],
    allStepsComplete: false,
    finalResult: null,
    allSteps: [],
    completedSteps: [],
    ...extra
  };
}

function makeSample(over: Partial<SampleCard> = {}): SampleCard {
  return {
    sampleId: 99,
    referenceNumber: "SMP-99",
    displayName: "Test Sample",
    category: "FinishedProduct",
    status: "InTesting",
    itemId: 5,
    ...over
  } as SampleCard;
}

function makeOrder(testCode: string, over: Partial<TestOrderSummary> = {}): TestOrderSummary {
  return {
    testOrderId: 55,
    testCode,
    displayName: testCode,
    status: "InProgress",
    ...over
  } as TestOrderSummary;
}

function renderRouter(test: TestOrderSummary, sample: SampleCard = makeSample()) {
  const onClose = vi.fn();
  render(
    <MemoryRouter>
      <AuthProvider>
        <LanguageProvider>
          <ThemeProvider theme={lightTheme}>
            <PinnedLightTheme>
              <TestWorkflowDialogRouter open test={test} sample={sample} onClose={onClose} />
            </PinnedLightTheme>
          </ThemeProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>
  );
  return { onClose };
}

function getOuterWorkflowDialog(): HTMLElement {
  return screen.getByRole("dialog", { name: /SMP-99/i, hidden: true });
}

async function waitForOuterDialogUnlocked() {
  await waitFor(() => {
    const outer = getOuterWorkflowDialog();
    expect(outer.querySelector('[aria-busy="true"]')).toBeNull();
    expect(outer.closest('[aria-hidden="true"]')).toBeNull();
  });
}

async function signAndAssertOuterBusy(
  user: ReturnType<typeof userEvent.setup>,
  openSignBtnName: RegExp
) {
  await user.click(screen.getByRole("button", { name: openSignBtnName }));
  const passwordInput = await screen.findByLabelText(/^Password/);
  await user.type(passwordInput, "Secret123!");
  await user.click(screen.getByRole("button", { name: /^Sign and record$/i }));

  await waitFor(() => {
    const outer = getOuterWorkflowDialog();
    expect(outer.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
}

// The workflow dialog is loaded on demand, and on a busy machine that alone can take longer than the first test waits.
beforeAll(async () => {
  await import("../modules/testingWorkspace/TestWorkflowDialog");
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedAuth();
  startNewLabsSession();
  vi.mocked(getSections).mockResolvedValue([]);
  vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getEquipment).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getReleasedMedia).mockResolvedValue([]);
  vi.mocked(ItemService.getAll).mockResolvedValue([]);
  vi.mocked(SampleSummaryService.getSummary).mockResolvedValue({ testOrders: [] } as never);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Round 2 — All TestWorkflowDialog panels report writes", () => {
  it("LocationResultsPanel: blocks Escape during save, deduplicates double click, frees and keeps input on refusal", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(
      makeStep("Measurement", "PH-WATER", {
        locationEntry: true,
        locations: [
          {
            sampleLocationId: 101,
            name: "PW-01",
            limitType: "Range",
            lowerLimit: 6.5,
            upperLimit: 8.5,
            expectedResultText: null,
            unit: "pH",
            specLimit: "6.5 – 8.5",
            value: null,
            text: null
          }
        ]
      })
    );
    vi.mocked(TestWorkflowService.recordLocationResults).mockReturnValue(pending.promise);

    const { onClose } = renderRouter(makeOrder("PH-WATER"));
    const input = await screen.findByLabelText("Result for PW-01");
    await user.type(input, "7.2");

    const submitBtn = screen.getByRole("button", { name: /Submit/i });
    await user.dblClick(submitBtn);

    await waitFor(() => {
      expect(TestWorkflowService.recordLocationResults).toHaveBeenCalledTimes(1);
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).not.toBeNull();
    });

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Refused location save"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Refused location save")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText("Result for PW-01") as HTMLInputElement).value).toBe("7.2");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("OutsourcedPanel upload: blocks Escape during upload, frees and keeps input on refusal", async () => {
    const user = userEvent.setup();
    const pendingUpload = deferred<never>();
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 11, testCode: "ASSAY", parameterName: "Assay", limitType: "Range", lowerLimit: 98, upperLimit: 102, displayOrder: 1, unit: "%" } as never
    ]);
    vi.mocked(TestWorkflowService.uploadExternalReport).mockReturnValue(pendingUpload.promise);

    const { onClose } = renderRouter(makeOrder("ASSAY", { outsourcedToLab: "Acme Labs" }));
    const reportNumberInput = await screen.findByLabelText("External report number");
    await user.type(reportNumberInput, "AC-100");

    const file = new File(["%PDF-1.4"], "report.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("External lab report file"), file);

    await waitFor(() => {
      expect(TestWorkflowService.uploadExternalReport).toHaveBeenCalledTimes(1);
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).not.toBeNull();
    });

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingUpload.reject(makeAxiosError(400, "Upload refused"));
      await pendingUpload.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Upload refused")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText("External report number") as HTMLInputElement).value).toBe("AC-100");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("OutsourcedPanel result: blocks Escape during signing save, keeps SignatureDialog open and input on refusal", async () => {
    const user = userEvent.setup();
    const pendingRecord = deferred<never>();
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 11, testCode: "ASSAY", parameterName: "Assay", limitType: "Range", lowerLimit: 98, upperLimit: 102, displayOrder: 1, unit: "%" } as never
    ]);
    vi.mocked(TestWorkflowService.uploadExternalReport).mockResolvedValue({ id: 900, originalFileName: "acme.pdf" } as never);
    vi.mocked(TestWorkflowService.recordOutsourcedResult).mockReturnValue(pendingRecord.promise);

    const { onClose } = renderRouter(makeOrder("ASSAY", { outsourcedToLab: "Acme Labs" }));
    const file = new File(["%PDF-1.4"], "acme.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText("External lab report file"), file);
    await screen.findByText("acme.pdf");

    await user.type(screen.getByLabelText("External report number"), "AC-2026-1");
    await user.type(screen.getByLabelText("Report date"), "2026-11-02");
    await user.type(screen.getByLabelText("Value for Assay"), "99.5");

    await signAndAssertOuterBusy(user, /Sign and record result/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingRecord.reject(makeAxiosError(400, "Wrong password"));
      await pendingRecord.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Wrong password")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText("Value for Assay") as HTMLInputElement).value).toBe("99.5");
  });

  it("OutsourceTestAction: blocks Escape during pending outsourceTest and frees on refusal", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("Measurement", "PH"));
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      { id: 1, code: "PH", displayName: "pH", replicateCount: 1 } as never
    ]);
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 10, testCode: "PH", parameterName: "pH", specLimit: "6.5 - 7.5", lowerLimit: 6.5, upperLimit: 7.5 } as never
    ]);
    vi.mocked(TestWorkflowService.outsourceTest).mockReturnValue(pending.promise);

    const { onClose } = renderRouter(makeOrder("PH"));
    await user.click(await screen.findByRole("button", { name: /Outsource test/i }));
    await user.type(await screen.findByLabelText(/External lab/i), "Ext Lab");
    await user.type(screen.getByLabelText(/Reason/i), "Instrument down");
    await user.click(screen.getByRole("button", { name: /Continue to signature/i }));

    await user.type(await screen.findByLabelText(/^Password/), "pw-123");
    await user.click(screen.getByRole("button", { name: /^Sign and outsource$/i }));

    await waitFor(() => {
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).not.toBeNull();
    });
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(403, "Outsource refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Outsource refused")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
  });

  it("MeasurementPanel: blocks Escape during save, frees and keeps input on refusal", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("Measurement", "PH"));
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      { id: 1, code: "PH", displayName: "pH", replicateCount: 1 } as never
    ]);
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 10, testCode: "PH", parameterName: "pH", specLimit: "6.5 - 7.5", lowerLimit: 6.5, upperLimit: 7.5 } as never
    ]);
    vi.mocked(TestWorkflowService.recordMeasurementResult).mockReturnValue(pending.promise);

    const { onClose } = renderRouter(makeOrder("PH"));
    const input = await screen.findByRole("textbox", { name: "Rep 1 pH" });
    await user.type(input, "7.0");

    await signAndAssertOuterBusy(user, /Sign and record result/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(403, "Measurement refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Measurement refused")).toBeTruthy();
    });
    await waitForOuterDialogUnlocked();
    expect((screen.getByRole("textbox", { name: "Rep 1 pH" }) as HTMLInputElement).value).toBe("7.0");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("GravimetricPanel: blocks Escape during save, frees and keeps input on refusal", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("Gravimetric", "LOD"));
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      { id: 1, code: "LOD", displayName: "Loss on Drying", replicateCount: 1, equationType: "GravimetricLoss", gravimetricUsesTare: false } as never
    ]);
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 10, testCode: "LOD", parameterName: "Loss on Drying", specLimit: "NMT 5%", upperLimit: 5 } as never
    ]);
    vi.mocked(TestWorkflowService.recordGravimetricResult).mockReturnValue(pending.promise);

    const { onClose } = renderRouter(makeOrder("LOD"));
    const initialInput = await screen.findByLabelText(/Rep 1.*Initial/i);
    const finalInput = screen.getByLabelText(/Rep 1.*Final/i);
    await user.type(initialInput, "10");
    await user.type(finalInput, "9.8");

    await signAndAssertOuterBusy(user, /Sign and record result/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Gravimetric refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Gravimetric refused")).toBeTruthy();
    });
    await waitForOuterDialogUnlocked();
    expect((screen.getByLabelText(/Rep 1.*Initial/i) as HTMLInputElement).value).toBe("10");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("TitrationPanel: blocks Escape during save, frees and keeps input on refusal", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    const ctx: TitrationContext = {
      testOrderId: 55,
      testCode: "ASC",
      displayName: "Ascorbic acid",
      titrationType: "Redox",
      nonAqueous: false,
      mode: "Direct",
      calculation: "UspFactor",
      endpoint: "Visual",
      indicator: "starch",
      equivalencyFactor: 88.06,
      blankRequired: false,
      replicateCount: 1,
      maxRsdPercent: 2,
      tempCorrection: false,
      expansionCoefficient: null,
      excessVolumeMl: null,
      titrant: { solutionMasterId: 1, name: "Iodine VS", nominalStrength: 0.1, strengthUnit: "Normal" },
      excessTitrant: null,
      titrantPreparations: [
        {
          preparationId: 1,
          code: "TP-1",
          expiresAt: null,
          factor: 1.002,
          factorState: "Valid",
          standardizedAt: null,
          validUntil: null,
          standardizationId: 5,
          standardizationTemperatureC: null,
          usable: true,
          warning: null,
          blockReason: null
        } as never
      ],
      excessPreparations: [],
      standardLots: [],
      specifications: [{ specificationId: 11, parameterName: "Assay", resultBasis: "PercentAsIs", unit: "%", specLimit: "99-101", labelClaim: null, labelClaimUnit: null }]
    };

    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("Titration", "ASC"));
    vi.mocked(TestWorkflowService.getTitrationContext).mockResolvedValue(ctx);
    vi.mocked(TestWorkflowService.recordTitrationResult).mockReturnValue(pending.promise);

    const { onClose } = renderRouter(makeOrder("ASC"));
    await screen.findByText("Method");

    const prepSelect = screen.getByLabelText(/Titrant preparation/i);
    await user.click(prepSelect);
    await user.click(await screen.findByRole("option", { name: /TP-1/i }));

    await user.type(screen.getByLabelText(/Rep 1.*Sample weight/i), "100");
    await user.type(screen.getByLabelText(/Rep 1.*Titrant volume/i), "10");

    await signAndAssertOuterBusy(user, /Sign and record result/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Titration refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Titration refused")).toBeTruthy();
    });
    await waitForOuterDialogUnlocked();
    expect((screen.getByLabelText(/Rep 1.*Sample weight/i) as HTMLInputElement).value).toBe("100");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("UvPanel: blocks Escape during save, frees and keeps input on refusal", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("UvSpectrophotometry", "UV-RIB"));
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      {
        id: 1,
        code: "UV-RIB",
        displayName: "Riboflavin assay",
        isActive: true,
        workflowType: "UvSpectrophotometry",
        equationType: "UvSpectrophotometry",
        replicateCount: 1,
        uvCalculationMode: "SpecificAbsorbanceAssay",
        uvSpecificAbsorbance: 328,
        uvTotalVolumeMl: 5000,
        uvStandardVolumeMl: null
      } as never
    ]);
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 10, testCode: "UV-RIB", parameterName: "Assay", specLimit: "98-102%", lowerLimit: 98, upperLimit: 102, resultBasis: "PercentAsIs" } as never
    ]);
    vi.mocked(getSections).mockResolvedValue([{ id: 10, sectionId: 10, sectionCode: "FP", name: "FP" } as never]);
    vi.mocked(EquipmentConfigurationService.getConfiguredSummary).mockResolvedValue([
      { id: 1, name: "UV Lambda", code: "UV-01", type: "UvVis", sectionId: 10, section: { code: "FP", sectionCode: "FP" } } as never
    ]);
    vi.mocked(MaterialService.getUsableReferenceStandards).mockResolvedValue([]);
    vi.mocked(TestWorkflowService.recordUvResult).mockReturnValue(pending.promise);

    const { onClose } = renderRouter(makeOrder("UV-RIB"));
    const wlInput = await screen.findByLabelText(/Wavelength/i);
    await user.type(wlInput, "444");
    const wtInput = screen.getByLabelText(/Sample weight|Weight \(g\)/i);
    await user.type(wtInput, "0.06");
    const absInput = screen.getByLabelText(/Absorbance/i);
    await user.type(absInput, "0.45");

    await signAndAssertOuterBusy(user, /Sign and record result/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "UV refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("UV refused")).toBeTruthy();
    });
    await waitForOuterDialogUnlocked();
    expect((screen.getByLabelText(/Wavelength/i) as HTMLInputElement).value).toBe("444");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("QualitativePanel: blocks Escape during save, frees and keeps input on refusal", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("Qualitative", "DESC"));
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 101, testCode: "DESC", parameterName: "Appearance", expectedResultText: "Clear" } as never
    ]);
    vi.mocked(TestWorkflowService.recordQualitativeResult).mockReturnValue(pending.promise);

    const { onClose } = renderRouter(makeOrder("DESC"));
    const compliesBtn = await screen.findByRole("button", { name: /^Complies$/i });
    await user.click(compliesBtn);

    await signAndAssertOuterBusy(user, /Sign and record result/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(400, "Qualitative refused"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Qualitative refused")).toBeTruthy();
    });
    await waitForOuterDialogUnlocked();
    expect(screen.getByRole("button", { name: /^Complies$/i }).getAttribute("aria-pressed")).toBe("true");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("DissolutionPanel S1 result and S2 stage: block Escape during save and free on refusal", async () => {
    const user = userEvent.setup();
    const pendingS1 = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("Dissolution", "DISS"));
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      { id: 1, code: "DISS", displayName: "Dissolution" } as never
    ]);
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 10, testCode: "DISS", parameterName: "Dissolution", limitType: "DissolutionQ", lowerLimit: 80, specLimit: "Q = 80%" } as never
    ]);
    vi.mocked(HplcWorkspaceService.getDissolutionStandard).mockResolvedValue({
      standard: { hplcRunId: 1, equipmentId: 2, runCode: "RUN-1", sstCode: "SST-1", meanResponse: 1000, standardWeightMg: 10, purityPercent: 99.5, moisturePercent: 0.2, standardDilution: 100, cs: 0.0993 }
    } as never);
    vi.mocked(TestWorkflowService.recordDissolutionResult).mockReturnValue(pendingS1.promise);

    const { onClose } = renderRouter(makeOrder("DISS"));
    for (let i = 1; i <= 6; i++) {
      const input = await screen.findByLabelText(new RegExp(`Vessel ${i}`, "i"));
      await user.type(input, "1000");
    }

    await signAndAssertOuterBusy(user, /sign.*stage 1/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingS1.reject(makeAxiosError(400, "Dissolution S1 refused"));
      await pendingS1.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Dissolution S1 refused")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText(/Vessel 1/i) as HTMLInputElement).value).toBe("1000");

    cleanup();

    // Stage 2
    const pendingS2 = deferred<never>();
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue({
      testOrders: [
        {
          testOrderId: 55,
          analysis: {
            parameterResults: [
              {
                id: 1,
                comparisonStatus: "NextStageRequired",
                readings: Array.from({ length: 6 }, (_, i) => ({ id: i + 1, stage: 1, index: i + 1, value1: 1000, computedValue: 82 }))
              }
            ]
          }
        }
      ]
    } as never);
    vi.mocked(TestWorkflowService.recordDissolutionStage).mockReturnValue(pendingS2.promise);

    const router2 = renderRouter(makeOrder("DISS"));
    for (let i = 1; i <= 6; i++) {
      const input = await screen.findByLabelText(new RegExp(`Vessel ${i + 6}|Row ${i}`, "i"));
      await user.type(input, "1050");
    }

    await signAndAssertOuterBusy(user, /sign.*stage 2/i);
    await user.keyboard("{Escape}");
    expect(router2.onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingS2.reject(makeAxiosError(400, "Dissolution S2 refused"));
      await pendingS2.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Dissolution S2 refused")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
  });

  it("DisintegrationPanel S1 result and S2 stage: block Escape during save and free on refusal", async () => {
    const user = userEvent.setup();
    const pendingS1 = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("Disintegration", "DISINT"));
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      { id: 1, code: "DISINT", displayName: "Disintegration", disintegrationStage1Units: 1, disintegrationStage2Units: 2 } as never
    ]);
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 10, testCode: "DISINT", parameterName: "Disintegration", limitType: "DisintegrationTime", upperLimit: 15, specLimit: "NMT 15 min" } as never
    ]);
    vi.mocked(TestWorkflowService.recordDisintegrationResult).mockReturnValue(pendingS1.promise);

    const { onClose } = renderRouter(makeOrder("DISINT"));
    const unit1 = await screen.findByLabelText(/Unit 1/i);
    await user.type(unit1, "5");

    await signAndAssertOuterBusy(user, /sign.*stage 1/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingS1.reject(makeAxiosError(400, "Disintegration S1 refused"));
      await pendingS1.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Disintegration S1 refused")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText(/Unit 1/i) as HTMLInputElement).value).toBe("5");

    cleanup();

    // Stage 2
    const pendingS2 = deferred<never>();
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue({
      testOrders: [
        {
          testOrderId: 55,
          analysis: {
            parameterResults: [
              {
                id: 1,
                comparisonStatus: "NextStageRequired",
                readings: [{ id: 1, stage: 1, index: 1, value1: 16, passed: false }]
              }
            ]
          }
        }
      ]
    } as never);
    vi.mocked(TestWorkflowService.recordDisintegrationStage).mockReturnValue(pendingS2.promise);

    const router2 = renderRouter(makeOrder("DISINT"));
    const s2Inputs = await screen.findAllByRole("spinbutton");
    await user.type(s2Inputs[0], "6");
    await user.type(s2Inputs[1], "7");

    await signAndAssertOuterBusy(user, /sign.*stage 2/i);
    await user.keyboard("{Escape}");
    expect(router2.onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingS2.reject(makeAxiosError(400, "Disintegration S2 refused"));
      await pendingS2.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Disintegration S2 refused")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
  });

  it("WeightVariationPanel S1 result and S2 stage: block Escape during save and free on refusal", async () => {
    const user = userEvent.setup();
    const pendingS1 = deferred<never>();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(makeStep("WeightVariation", "WV"));
    vi.mocked(masterDataOptions.getTestDefinitions).mockResolvedValue([
      { id: 1, code: "WV", displayName: "Weight Variation", wvUnitCount: 1, wvCapsuleS2ExtraUnits: 1 } as never
    ]);
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 10, testCode: "WV", parameterName: "Weight Variation", limitType: "WeightVariation", dosageForm: "Tablet", specLimit: "USP" } as never
    ]);
    vi.mocked(TestWorkflowService.recordWeightVariationResult).mockReturnValue(pendingS1.promise);

    const { onClose } = renderRouter(makeOrder("WV"));
    const unit1 = await screen.findByLabelText(/Unit 1/i);
    await user.type(unit1, "500");

    await signAndAssertOuterBusy(user, /sign.*stage 1/i);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingS1.reject(makeAxiosError(400, "WV S1 refused"));
      await pendingS1.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("WV S1 refused")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
    expect((screen.getByLabelText(/Unit 1/i) as HTMLInputElement).value).toBe("500");

    cleanup();

    // Stage 2 (capsules)
    const pendingS2 = deferred<never>();
    vi.mocked(SpecificationService.getForTestOrder).mockResolvedValue([
      { id: 10, testCode: "WV", parameterName: "Weight Variation", limitType: "WeightVariation", dosageForm: "HardCapsule", specLimit: "USP" } as never
    ]);
    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue({
      testOrders: [
        {
          testOrderId: 55,
          analysis: {
            parameterResults: [
              {
                id: 1,
                comparisonStatus: "NextStageRequired",
                readings: [{ id: 1, stage: 1, index: 1, value1: 600, value2: 100, computedValue: 500, passed: false }]
              }
            ]
          }
        }
      ]
    } as never);
    vi.mocked(TestWorkflowService.recordWeightVariationStage).mockReturnValue(pendingS2.promise);

    const router2 = renderRouter(makeOrder("WV"));
    const grossInput = await screen.findByLabelText(/Gross/i);
    const shellInput = screen.getByLabelText(/Shell/i);
    await user.type(grossInput, "610");
    await user.type(shellInput, "110");

    await signAndAssertOuterBusy(user, /sign.*stage 2/i);
    await user.keyboard("{Escape}");
    expect(router2.onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingS2.reject(makeAxiosError(400, "WV S2 refused"));
      await pendingS2.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("WV S2 refused")).toBeTruthy();
      expect(getOuterWorkflowDialog().querySelector('[aria-busy="true"]')).toBeNull();
    });
  });
});

// Verify clean unused-import-free usage of within
void within;
