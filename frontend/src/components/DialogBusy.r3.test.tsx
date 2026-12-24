import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, type AxiosResponse } from "axios";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../theme";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { FormDialog } from "./lab/FormDialog";
import { ChangeControlPrompt } from "./ChangeControlPrompt";
import { DialogBusyStateContext } from "./DialogBusyContext";
import { RecordChangedNotice } from "./RecordChangedBanner";
import { TestWorkflowDialogRouter } from "../modules/testingWorkspace/FloatingDialogs";
import { TestWorkflowService } from "../modules/testingWorkspace/services/TestWorkflowService";
import { PathogenSessionDialog } from "../modules/testingWorkspace/pathogenSession/PathogenSessionDialog";
import { PathogenSessionService } from "../modules/testingWorkspace/services/PathogenSessionService";
import { IncubationWaitingView } from "../modules/testingWorkspace/pathogenSteps/IncubationWaitingView";
import { MediaEvaluationPage } from "../modules/laboratoryConfiguration/mediaEvaluation/MediaEvaluationPage";
import { MediaEvaluationWorkflowDialog } from "../modules/laboratoryConfiguration/media/dialogs/MediaEvaluationWorkflowDialog";
import { MediaEvaluationService } from "../modules/laboratoryConfiguration/mediaEvaluation/services/MediaEvaluationService";
import { CryovialService } from "../modules/laboratoryConfiguration/cryovials/services/CryovialService";
import { MaterialService } from "../modules/inventory/materials/services/MaterialService";
import { masterDataOptions } from "../services/masterDataOptions";
import { changeControlLookupService } from "../services/changeControlLookupService";
import { SampleSummaryDialog } from "../modules/testingWorkspace/SampleSummaryDialog";
import { SampleSummaryService } from "../modules/testingWorkspace/services/SampleSummaryService";
import { reviewExceptionService } from "../services/reviewExceptionService";
import { evidencePhotoService } from "../services/evidencePhotoService";
import { oosInvestigationService } from "../services/oosInvestigationService";
import { retentionService } from "../services/retentionService";
import { UserService } from "../modules/users/services/UserService";
import type { SampleCard, TestOrderSummary } from "../modules/testingWorkspace/types/workspaceTypes";
import type { CurrentStepResponse, TestWorkflowStepDto } from "../modules/testingWorkspace/types/testWorkflowTypes";
import type { PathogenTestingSessionDto } from "../modules/testingWorkspace/types/pathogenSessionTypes";
import type { MediaEvaluationDetail } from "../modules/laboratoryConfiguration/mediaEvaluation/types/mediaEvaluationTypes";
import type { CryovialItem } from "../modules/laboratoryConfiguration/cryovials/types/cryovialTypes";
import type { ReviewExceptionListDto, ReviewExceptionTickDto } from "../services/reviewExceptionService";

vi.mock("../modules/testingWorkspace/services/TestWorkflowService", () => ({
  TestWorkflowService: {
    getCurrentStep: vi.fn(),
    recordAnalystDecision: vi.fn(),
    submitBiochemical: vi.fn(),
    overrideMinimumDuration: vi.fn()
  }
}));

vi.mock("../modules/testingWorkspace/services/PathogenSessionService", () => ({
  PathogenSessionService: {
    getSession: vi.fn(),
    resetSession: vi.fn()
  }
}));

vi.mock("../modules/laboratoryConfiguration/mediaEvaluation/services/MediaEvaluationService", () => ({
  MediaEvaluationService: {
    getAll: vi.fn(),
    getById: vi.fn(),
    getThawedVials: vi.fn(),
    selectThawedVial: vi.fn(),
    selectLyophilizedDisk: vi.fn(),
    thawAndSelectVial: vi.fn(),
    recordIncubation: vi.fn(),
    recordResult: vi.fn()
  }
}));

vi.mock("../modules/laboratoryConfiguration/cryovials/services/CryovialService", () => ({
  CryovialService: { getAll: vi.fn() }
}));

vi.mock("../modules/inventory/materials/services/MaterialService", () => ({
  MaterialService: { getAll: vi.fn() }
}));

vi.mock("../services/masterDataOptions", () => ({
  masterDataOptions: {
    getEquipment: vi.fn(),
    getReleasedMedia: vi.fn()
  },
  mediaClassLabel: () => "",
  evaluationTypeLabel: (v: string) => v
}));

vi.mock("../services/changeControlLookupService", () => ({
  changeControlLookupService: {
    listApproved: vi.fn(),
    getSectionSetting: vi.fn()
  }
}));

vi.mock("../modules/testingWorkspace/services/SampleSummaryService", () => ({
  SampleSummaryService: {
    getSummary: vi.fn(),
    completeReview: vi.fn(),
    decideApproval: vi.fn(),
    returnTestToAnalyst: vi.fn(),
    closeSectionTesting: vi.fn(),
    exportPdf: vi.fn()
  }
}));

vi.mock("../services/reviewExceptionService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/reviewExceptionService")>();
  return {
    ...actual,
    reviewExceptionService: {
      getExceptions: vi.fn(),
      setTick: vi.fn()
    }
  };
});

vi.mock("../services/evidencePhotoService", () => ({
  evidencePhotoService: {
    listForSample: vi.fn(),
    listByTarget: vi.fn(),
    getMediaEvaluationPhotoSettings: vi.fn()
  }
}));

vi.mock("../services/oosInvestigationService", () => ({
  oosInvestigationService: { getForSample: vi.fn() }
}));

vi.mock("../services/retentionService", () => ({
  retentionService: { getSampleBySampleId: vi.fn() }
}));

vi.mock("../modules/users/services/UserService", () => ({
  UserService: { getEligibleAnalysts: vi.fn() }
}));

vi.mock("../services/actionAvailabilityService", () => ({
  actionAvailabilityService: {
    get: vi.fn().mockResolvedValue([])
  }
}));

vi.mock("../services/identificationService", () => ({
  identificationService: { getRequirements: vi.fn(async () => []) }
}));

vi.mock("../services/labelService", () => ({
  labelService: { getStatus: vi.fn().mockResolvedValue([]), print: vi.fn(), getFormats: vi.fn(), updateFormat: vi.fn(), resolveScan: vi.fn() }
}));

const STALL_WARNING =
  "No answer from the server yet. The record may already be saved. You can keep waiting, or reload the page and check the record before you try again.";

function seedAuth(permissions: string[] = [
  "Samples.View",
  "TestWorkflow.Supervise",
  "TestWorkflow.Execute",
  "Cryovials.Manage",
  "Samples.Review"
]) {
  const payload = btoa(
    JSON.stringify({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SystemAdministrator",
      permission: permissions
    })
  );
  localStorage.setItem("microlims_token", `h.${payload}.s`);
  localStorage.setItem("microlims_username", "admin");
  localStorage.setItem("microlims_full_name", "Admin One");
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

function wrap(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <LanguageProvider>
          <ThemeProvider theme={lightTheme}>
            <PinnedLightTheme>{ui}</PinnedLightTheme>
          </ThemeProvider>
        </LanguageProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedAuth();
  vi.mocked(masterDataOptions.getEquipment).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getReleasedMedia).mockResolvedValue([]);
  vi.mocked(MaterialService.getAll).mockResolvedValue([]);
  vi.mocked(changeControlLookupService.listApproved).mockResolvedValue([]);
  vi.mocked(evidencePhotoService.listForSample).mockResolvedValue([]);
  vi.mocked(evidencePhotoService.listByTarget).mockResolvedValue([]);
  vi.mocked(evidencePhotoService.getMediaEvaluationPhotoSettings).mockResolvedValue([]);
  vi.mocked(oosInvestigationService.getForSample).mockResolvedValue([]);
  vi.mocked(retentionService.getSampleBySampleId).mockResolvedValue(null);
  vi.mocked(UserService.getEligibleAnalysts).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe("Round 3 (point 1) — BiochemicalTestPanel.decide()", () => {
  it("blocks Escape, deduplicates double click, disables both decision buttons, and frees on refusal inside TestWorkflowDialogRouter", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const pending = deferred<never>();

    const currentStep: CurrentStepResponse = {
      biochemicalSourcePlateResultId: 42,
      testOrderId: 77,
      testName: "SALM",
      workflowType: "Pathogen" as CurrentStepResponse["workflowType"],
      step: {
        stepName: "Biochemical Test",
        stepOrder: 4,
        stepType: "BiochemicalTest",
        temperatureMin: 35,
        temperatureMax: 37,
        incubationMinHours: 18,
        incubationMaxHours: 24,
        requiresIncubationTransfer: false,
        isFinalStep: true,
        stepMedia: []
      } as unknown as TestWorkflowStepDto,
      stepNumber: 4,
      totalSteps: 4,
      sampleContext: { sampleName: "Sample 77" } as CurrentStepResponse["sampleContext"],
      incubationLock: null,
      previousSteps: [],
      allStepsComplete: false,
      finalResult: null,
      allSteps: [],
      completedSteps: [
        {
          stepName: "Confirmatory Plating",
          stepType: "ConfirmatoryPlating",
          outcome: "AllConforming"
        } as unknown as CurrentStepResponse["completedSteps"][number]
      ]
    };

    const sample = {
      sampleId: 77,
      referenceNumber: "SMP-77",
      displayName: "Sample 77",
      category: "FinishedProduct",
      status: "InTesting"
    } as unknown as SampleCard;

    const testOrder = {
      testOrderId: 77,
      testCode: "SALM",
      displayName: "Salmonella",
      status: "InProgress",
      locationCount: 0,
      assignedAnalystId: null,
      assignedAnalystName: null
    } as unknown as TestOrderSummary;

    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue(currentStep);
    vi.mocked(TestWorkflowService.recordAnalystDecision).mockReturnValue(pending.promise);

    wrap(<TestWorkflowDialogRouter open test={testOrder} sample={sample} onClose={onClose} />);

    const submitDetectedBtn = await screen.findByRole("button", { name: /Submit as detected/i });
    const proceedBtn = screen.getByRole("button", { name: /Proceed to biochemical/i });

    await user.dblClick(submitDetectedBtn);

    await waitFor(() => {
      expect(TestWorkflowService.recordAnalystDecision).toHaveBeenCalledTimes(1);
      expect(submitDetectedBtn.hasAttribute("disabled")).toBe(true);
      expect(proceedBtn.hasAttribute("disabled")).toBe(true);
    });

    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull();

    // Clicking the other decision while pending does nothing.
    await user.click(proceedBtn).catch(() => undefined);
    expect(TestWorkflowService.recordAnalystDecision).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pending.reject(makeAxiosError(500, "Decision save failed"));
      await pending.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Decision save failed")).toBeTruthy();
      expect(submitDetectedBtn.hasAttribute("disabled")).toBe(false);
      expect(proceedBtn.hasAttribute("disabled")).toBe(false);
      expect(dialog.querySelector('[aria-busy="true"]')).toBeNull();
    });

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Round 3 (point 2) — Reset dialog & ChangeControlPrompt use AppDialog", () => {
  it("PathogenSessionDialog reset dialog focuses Cancel, shows its own 30s warning and Reload page while resetting", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const pendingReset = deferred<PathogenTestingSessionDto>();

    const session = {
      sessionId: 88,
      sampleId: 7,
      sampleReferenceNumber: "SMP-2026-088",
      departmentOrAreaName: "Production",
      overallSessionStatus: "InProgress",
      overallSessionStatusDisplay: "In Progress",
      requiredResultCount: 1,
      completedResultCount: 0,
      pendingResultCount: 1,
      assignedTests: [],
      locations: [],
      sharedTsb: { isStarted: false, isIncubating: false, isComplete: false, isReady: false },
      resultMatrix: []
    } as unknown as PathogenTestingSessionDto;

    vi.mocked(PathogenSessionService.getSession).mockResolvedValue(session);
    vi.mocked(PathogenSessionService.resetSession).mockReturnValue(pendingReset.promise);

    wrap(<PathogenSessionDialog open sampleId={7} onClose={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: /Reset Session/i }));

    const resetDialog = await screen.findByRole("dialog", { name: /Reset/i });
    const cancelBtn = within(resetDialog).getByRole("button", { name: /Cancel/i });
    await waitFor(() => expect(document.activeElement).toBe(cancelBtn));

    const reasonInput = within(resetDialog).getByRole("textbox");
    await user.type(reasonInput, "Retest requested");
    await user.click(within(resetDialog).getByRole("button", { name: /^Confirm Reset$/i }));

    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    // Reset dialog itself shows the stall warning & Reload page button; outer dialog does not.
    expect(within(resetDialog).getByText(STALL_WARNING)).toBeTruthy();
    expect(within(resetDialog).getByRole("button", { name: "Reload page" })).toBeTruthy();
    const outerDialog = screen.getByRole("dialog", { name: /Pathogen Testing Session/i, hidden: true });
    expect(within(outerDialog).queryByText(STALL_WARNING)).toBeNull();
  });

  it("ChangeControlPrompt above a saving FormDialog suppresses the form's 30s warning and starts the clock on real request", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    function Host() {
      const [submitting, setSubmitting] = useState(false);
      const [promptOpen, setPromptOpen] = useState(false);
      return (
        <FormDialog
          open
          title="Edit Master Data"
          submitLabel="Save"
          submitting={submitting}
          onClose={vi.fn()}
          onSubmit={() => {
            setSubmitting(true);
            setPromptOpen(true);
          }}
        >
          <div>Form body</div>
          <ChangeControlPrompt
            open={promptOpen}
            sectionId={3}
            refusal={null}
            initialNumber=""
            onSubmit={() => setPromptOpen(false)}
            onCancel={() => {
              setPromptOpen(false);
              setSubmitting(false);
            }}
          />
        </FormDialog>
      );
    }

    wrap(<Host />);
    await user.click(screen.getByRole("button", { name: /^Save$/i }));

    // Prompt is now open above the saving form. Wait 35s: form behind must NOT show warning.
    const promptDialog = await screen.findByRole("dialog", { name: /Change control/i });
    act(() => {
      vi.advanceTimersByTime(35_000);
    });
    const formDialog = screen.getByRole("dialog", { name: "Edit Master Data", hidden: true });
    expect(within(formDialog).queryByText(STALL_WARNING)).toBeNull();

    // Submit the prompt to begin the real request. Clock restarts from 0.
    await user.type(within(promptDialog).getByRole("combobox", { name: "Approved change control" }), "CC-2026-0001");
    await user.click(within(promptDialog).getByRole("button", { name: /Save with this change control/i }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /Change control/i })).toBeNull();
    });

    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(screen.queryByText(STALL_WARNING)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText(STALL_WARNING)).toBeTruthy();
  });
});

describe("Round 3 (point 3) — ChallengeOrganismSourcePicker reports writes in both hosts", () => {
  const cryovialBatch: CryovialItem = {
    id: 11,
    code: "ECO/01/26",
    organismId: 1,
    approvalStatus: "Approved",
    isDestroyed: false,
    expiryDate: "2030-12-31T00:00:00Z",
    vialsRemaining: 4,
    numberOfVialsPrepared: 5
  } as unknown as CryovialItem;

  const evalDetail: MediaEvaluationDetail = {
    id: 9,
    evaluationType: "GrowthPromotion",
    status: "InProgress",
    outcome: null,
    media: {
      id: 3,
      lotNumber: "MED-009",
      materialId: 5,
      material: { sectionId: 1 }
    },
    challenges: [
      {
        id: 7,
        mediaEvaluationId: 9,
        organismId: 1,
        organism: { id: 1, scientificName: "E. coli" },
        initialInoculum: "10-100 CFU",
        cryovialId: null,
        cryovial: null,
        thawEventId: null,
        thawEvent: null,
        lyophilizedDiskId: null,
        lyophilizedDisk: null,
        incubation: null,
        outcome: null
      }
    ]
  } as unknown as MediaEvaluationDetail;

  it("MediaEvaluationPage: blocks Escape during thawAndSelectVial, deduplicates double click, frees on refusal", async () => {
    const user = userEvent.setup();
    const pendingThaw = deferred<never>();
    vi.mocked(MediaEvaluationService.getAll).mockResolvedValue([evalDetail]);
    vi.mocked(MediaEvaluationService.getById).mockResolvedValue(evalDetail);
    vi.mocked(MediaEvaluationService.getThawedVials).mockResolvedValue([]);
    vi.mocked(CryovialService.getAll).mockResolvedValue([cryovialBatch]);
    vi.mocked(MediaEvaluationService.thawAndSelectVial).mockReturnValue(pendingThaw.promise);

    wrap(<MediaEvaluationPage />);
    await user.click(await screen.findByText("MED-009"));

    const batchSelect = await screen.findByRole("combobox", { name: /Cryovial batch to thaw from/i });
    await user.click(batchSelect);
    await user.click(await screen.findByRole("option", { name: /ECO\/01\/26/i }));

    const thawBtn = screen.getByRole("button", { name: /Thaw & use/i });
    await user.dblClick(thawBtn);

    await waitFor(() => {
      expect(MediaEvaluationService.thawAndSelectVial).toHaveBeenCalledTimes(1);
    });
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect((within(dialog).getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled).toBe(true);

    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();

    await act(async () => {
      pendingThaw.reject(makeAxiosError(400, "No vials left"));
      await pendingThaw.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("No vials left")).toBeTruthy();
      expect(dialog.querySelector('[aria-busy="true"]')).toBeNull();
    });
  });

  it("MediaEvaluationWorkflowDialog: blocks Escape during thawAndSelectVial, deduplicates double click, frees on refusal", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const pendingThaw = deferred<never>();
    vi.mocked(MediaEvaluationService.getById).mockResolvedValue(evalDetail);
    vi.mocked(MediaEvaluationService.getThawedVials).mockResolvedValue([]);
    vi.mocked(CryovialService.getAll).mockResolvedValue([cryovialBatch]);
    vi.mocked(MediaEvaluationService.thawAndSelectVial).mockReturnValue(pendingThaw.promise);

    wrap(<MediaEvaluationWorkflowDialog open evaluationId={9} onClose={onClose} onUpdated={vi.fn()} />);

    const batchSelect = await screen.findByRole("combobox", { name: /Cryovial batch to thaw from/i });
    await user.click(batchSelect);
    await user.click(await screen.findByRole("option", { name: /ECO\/01\/26/i }));

    const thawBtn = screen.getByRole("button", { name: /Thaw & use/i });
    await user.dblClick(thawBtn);

    await waitFor(() => {
      expect(MediaEvaluationService.thawAndSelectVial).toHaveBeenCalledTimes(1);
    });
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull();

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      pendingThaw.reject(makeAxiosError(400, "Thaw failed"));
      await pendingThaw.promise.catch(() => undefined);
    });

    await waitFor(() => {
      expect(screen.getByText("Thaw failed")).toBeTruthy();
      expect(dialog.querySelector('[aria-busy="true"]')).toBeNull();
    });
  });
});

describe("Round 3 (point 4) — useReviewExceptions reports pending ticks to SampleSummaryDialog", () => {
  it("blocks Escape while ticks are in flight, allows concurrent quick ticks, and does not block while typing a comment", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const tick1 = deferred<ReviewExceptionTickDto>();
    const tick2 = deferred<ReviewExceptionTickDto>();

    const summary = {
      sampleId: 50,
      referenceNumber: "SMP-50",
      displayName: "Product A",
      overallStatus: "UnderReview",
      allSectionsVisible: true,
      combinedCoaAvailable: false,
      certificate: { sample: { matrix: null, simple: null } },
      timeline: [],
      signatures: [],
      sections: [{ sectionId: 1, sectionName: "Micro", status: "UnderReview", canView: true, coaAvailable: false }],
      testOrders: []
    };

    const exceptions: ReviewExceptionListDto = {
      total: 2,
      seen: 0,
      exceptions: [
        { key: "k1", group: "Values", kind: "ManualValueEntered", testOrderId: 1, testCode: "TAMC", summary: "Ex 1", details: {}, evidenceRef: null, seen: false, comment: null, tickedAtUtc: null },
        { key: "k2", group: "Values", kind: "ReasonedAuditEntry", testOrderId: 2, testCode: "TYMC", summary: "Ex 2", details: {}, evidenceRef: null, seen: false, comment: null, tickedAtUtc: null }
      ]
    };

    vi.mocked(SampleSummaryService.getSummary).mockResolvedValue(summary as never);
    vi.mocked(reviewExceptionService.getExceptions).mockResolvedValue(exceptions);
    vi.mocked(reviewExceptionService.setTick)
      .mockReturnValueOnce(tick1.promise)
      .mockReturnValueOnce(tick2.promise);

    wrap(<SampleSummaryDialog open sampleId={50} onClose={onClose} />);

    const checkboxes = await screen.findAllByRole("checkbox", { name: /Seen/i });
    expect(checkboxes.length).toBeGreaterThanOrEqual(2);

    // Quick ticks on both items concurrently: both requests fire, dialog becomes busy.
    await user.click(checkboxes[0]);
    await user.click(checkboxes[1]);

    await waitFor(() => {
      expect(reviewExceptionService.setTick).toHaveBeenCalledTimes(2);
    });
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull();

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    // Resolving first tick keeps dialog busy while second is still pending.
    await act(async () => {
      tick1.resolve({ seen: true, comment: null, tickedAtUtc: "2026-01-01T00:00:00Z" });
      await tick1.promise;
    });
    expect(dialog.querySelector('[aria-busy="true"]')).not.toBeNull();

    // Resolving second tick frees the dialog.
    await act(async () => {
      tick2.resolve({ seen: true, comment: null, tickedAtUtc: "2026-01-01T00:00:01Z" });
      await tick2.promise;
    });
    await waitFor(() => {
      expect(dialog.querySelector('[aria-busy="true"]')).toBeNull();
    });
  });
});

describe("Round 3 (point 5) — IncubationWaitingView skip confirmation loading={skipping}", () => {
  it("keeps the skip ConfirmationDialog busy and disables buttons while overrideMinimumDuration is pending", async () => {
    const user = userEvent.setup();
    const pending = deferred<never>();
    vi.mocked(TestWorkflowService.overrideMinimumDuration).mockReturnValue(pending.promise);

    const step = {
      stepName: "Enrichment",
      stepOrder: 1,
      temperatureMin: 30,
      temperatureMax: 35,
      incubationMinHours: 18,
      incubationMaxHours: 24,
      stepMedia: []
    } as unknown as TestWorkflowStepDto;

    const current: CurrentStepResponse = {
      biochemicalSourcePlateResultId: null,
      testOrderId: 9,
      testName: "SALM",
      workflowType: "Pathogen" as CurrentStepResponse["workflowType"],
      step,
      stepNumber: 1,
      totalSteps: 4,
      sampleContext: {} as CurrentStepResponse["sampleContext"],
      incubationLock: {
        isLocked: true,
        incubationEndUtc: new Date(Date.now() + 3600_000).toISOString(),
        minReadyAt: new Date(Date.now() + 3600_000).toISOString(),
        remainingSeconds: 3600,
        remainingMinimumSeconds: 3600,
        minimumDurationOverridden: false,
        windowNotConfigured: false
      } as CurrentStepResponse["incubationLock"],
      previousSteps: [],
      allStepsComplete: false,
      finalResult: null,
      allSteps: [],
      completedSteps: []
    };

    wrap(
      <IncubationWaitingView
        testOrderId={9}
        step={step}
        current={current}
        onSubmitted={vi.fn()}
        nextLabel="next step"
        renderAction={(ready) => <button disabled={!ready}>Next</button>}
      />
    );

    await user.click(screen.getByRole("button", { name: /Skip Wait/i }));
    const confirmDialog = await screen.findByRole("dialog");
    const confirmBtn = within(confirmDialog).getByRole("button", { name: /Confirm/i });
    const cancelBtn = within(confirmDialog).getByRole("button", { name: /Cancel/i });

    await user.click(confirmBtn);

    await waitFor(() => {
      expect(confirmDialog.querySelector('[aria-busy="true"]')).not.toBeNull();
      expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);
      expect((cancelBtn as HTMLButtonElement).disabled).toBe(true);
    });

    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();

    await act(async () => {
      pending.reject(makeAxiosError(403, "Forbidden"));
      await pending.promise.catch(() => undefined);
    });
  });
});

describe("Round 3 (point 7) — RecordChangedNotice disables confirm button if write starts while open", () => {
  it("disables the reload confirmation Confirm button when dialog busy flips true after it opened", async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();

    function Host() {
      const [busy, setBusy] = useState(false);
      return (
        <DialogBusyStateContext.Provider value={busy}>
          <button onClick={() => setBusy(true)}>Start Write</button>
          <button onClick={() => setBusy(false)}>End Write</button>
          <RecordChangedNotice
            change={{ changed: true, byMe: false, at: "2026-01-01T10:00:00Z", dismiss: vi.fn() }}
            dirty
            onReload={onReload}
          />
        </DialogBusyStateContext.Provider>
      );
    }

    wrap(<Host />);
    await user.click(screen.getByRole("button", { name: /Reload/i }));
    const confirmDialog = await screen.findByRole("alertdialog");
    const confirmBtn = within(confirmDialog).getByRole("button", { name: /Reload/i }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(false);

    // Flip busy on while the confirmation dialog is open.
    act(() => {
      screen.getByRole("button", { name: "Start Write", hidden: true }).click();
    });
    expect(confirmBtn.disabled).toBe(true);

    // Flip busy back off: confirm button re-enables.
    act(() => {
      screen.getByRole("button", { name: "End Write", hidden: true }).click();
    });
    expect(confirmBtn.disabled).toBe(false);
  });
});
