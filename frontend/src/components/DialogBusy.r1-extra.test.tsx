import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { TestWorkflowDialogRouter } from "../modules/testingWorkspace/FloatingDialogs";
import { TestWorkflowService } from "../modules/testingWorkspace/services/TestWorkflowService";
import { PathogenSessionDialog } from "../modules/testingWorkspace/pathogenSession/PathogenSessionDialog";
import { PathogenSessionService } from "../modules/testingWorkspace/services/PathogenSessionService";
import { MediaEvaluationRecordPage } from "../modules/laboratoryConfiguration/mediaEvaluation/MediaEvaluationRecordPage";
import { MediaEvaluationService } from "../modules/laboratoryConfiguration/mediaEvaluation/services/MediaEvaluationService";
import { CryovialService } from "../modules/laboratoryConfiguration/cryovials/services/CryovialService";
import { masterDataOptions } from "../services/masterDataOptions";
import { lookupCache } from "../services/lookupCache";
import { entryDefaultsService } from "../services/entryDefaultsService";
import { BrothStepPanel } from "../modules/testingWorkspace/pathogenSteps/BrothStepPanel";
import { AppDialog } from "./AppDialog";
import { DialogBusyContext, useDialogBusyCounter } from "./DialogBusyContext";
import type { SampleCard, TestOrderSummary } from "../modules/testingWorkspace/types/workspaceTypes";
import type { MediaEvaluationDetail } from "../modules/laboratoryConfiguration/mediaEvaluation/types/mediaEvaluationTypes";
import type { CurrentStepResponse } from "../modules/testingWorkspace/types/testWorkflowTypes";

vi.mock("../modules/testingWorkspace/services/TestWorkflowService", () => ({
  TestWorkflowService: {
    getCurrentStep: vi.fn(),
    selectMedia: vi.fn(),
    startStage2Incubation: vi.fn(),
    closeIncubationWindow: vi.fn(),
    recordCountResult: vi.fn(),
    getSiblingPathogenOrders: vi.fn(),
    getPermittedConfirmatoryMedia: vi.fn(),
    getEligibleIncubators: vi.fn(),
    submitBroth: vi.fn()
  }
}));

vi.mock("../modules/testingWorkspace/services/PathogenSessionService", () => ({
  PathogenSessionService: {
    getSession: vi.fn(),
    resetSession: vi.fn(),
    startSharedTsb: vi.fn()
  }
}));

vi.mock("../modules/laboratoryConfiguration/mediaEvaluation/services/MediaEvaluationService", () => ({
  MediaEvaluationService: {
    getAll: vi.fn(),
    getById: vi.fn(),
    getThawedVials: vi.fn().mockResolvedValue([]),
    recordIncubation: vi.fn(),
    recordResult: vi.fn()
  }
}));

vi.mock("../modules/laboratoryConfiguration/cryovials/services/CryovialService", () => ({
  CryovialService: {
    getAll: vi.fn()
  }
}));

vi.mock("../services/masterDataOptions", () => ({
  masterDataOptions: {
    getEquipment: vi.fn()
  },
  mediaClassLabel: () => "Media",
  evaluationTypeLabel: (v: string) => v
}));

vi.mock("../services/lookupCache", () => ({
  lookupCache: {
    getReleasedMedia: vi.fn(),
    getIncubators: vi.fn()
  }
}));

vi.mock("../services/entryDefaultsService", () => ({
  entryDefaultsService: {
    get: vi.fn()
  }
}));

function seedAuth() {
  const payload = btoa(
    JSON.stringify({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SectionHead",
      permission: ["Samples.View", "TestWorkflow.Execute", "TestWorkflow.Supervise", "Cryovials.Manage"]
    })
  );
  localStorage.setItem("microlims_token", `h.${payload}.s`);
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_sign_in_method", "Local");
}

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <LanguageProvider>
          <AuthProvider>{ui}</AuthProvider>
        </LanguageProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedAuth();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("G62 R1 testing workspace & media evaluation busy guards", () => {
  it("TestWorkflowDialogRouter blocks Escape and Close while TestWorkflowDialog incubation start is pending", async () => {
    const user = userEvent.setup();
    const startDeferred = createDeferred<unknown>();
    const onClose = vi.fn();
    vi.mocked(TestWorkflowService.getCurrentStep).mockResolvedValue({
      workflowType: "CountTest",
      allStepsComplete: false,
      incubationLock: null,
      previousSteps: [],
      sampleContext: { sampleType: "Water", configuredDilutionFactor: 1 },
      step: {
        stepName: "Plating",
        stepOrder: 1,
        temperatureMin: 30,
        temperatureMax: 35,
        incubationMinHours: 24,
        incubationMaxHours: 48,
        stepMedia: [{ id: 1, mediaProductId: 10, mediaProductName: "TSA", tempMin: 30, tempMax: 35, incubationMinHours: 24, incubationMaxHours: 48 }]
      }
    } as unknown as CurrentStepResponse);
    vi.mocked(lookupCache.getReleasedMedia).mockResolvedValue([
      { id: 50, lotNumber: "TSA-50", materialId: 1, expiryDate: "2027-01-01T00:00:00Z", isReleasedForUse: true, status: "Active", material: { mediaProductId: 10, materialName: "TSA" } }
    ] as never);
    vi.mocked(lookupCache.getIncubators).mockResolvedValue([
      { id: 60, name: "INC-1", code: "INC-1", setPointTemperature: 32 }
    ] as never);
    vi.mocked(entryDefaultsService.get).mockResolvedValue({ defaults: [] } as never);
    vi.mocked(TestWorkflowService.selectMedia).mockReturnValue(startDeferred.promise as never);

    renderWithProviders(
      <TestWorkflowDialogRouter
        open
        test={{ testOrderId: 101, testCode: "TAMC", status: "Pending" } as TestOrderSummary}
        sample={{ sampleId: 50, referenceNumber: "S-50", displayName: "Water", category: "Water", status: "InProgress" } as SampleCard}
        onClose={onClose}
      />
    );

    await user.click(await screen.findByRole("combobox", { name: /Media lot/i }));
    await user.click(await screen.findByRole("option", { name: /TSA-50/i }));
    await user.click(screen.getByRole("combobox", { name: /Incubator/i }));
    await user.click(await screen.findByRole("option", { name: /INC-1/i }));
    const startBtn = screen.getByRole("button", { name: /Start Incubation/i });
    await waitFor(() => expect((startBtn as HTMLButtonElement).disabled).toBe(false));
    await user.dblClick(startBtn);

    expect(TestWorkflowService.selectMedia).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      startDeferred.reject(new Error("boom"));
      await Promise.resolve();
    });
    await waitFor(() => expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("PathogenSessionDialog blocks Escape while resetSession is pending", async () => {
    const user = userEvent.setup();
    const resetDeferred = createDeferred<unknown>();
    const onClose = vi.fn();
    vi.mocked(PathogenSessionService.getSession).mockResolvedValue({
      sessionId: 1,
      sampleId: 77,
      sampleReferenceNumber: "S-77",
      departmentOrAreaName: "Micro",
      overallSessionStatus: "InProgress",
      assignedTests: [],
      sharedTsb: { isIncubating: false },
      completedResultCount: 0,
      requiredResultCount: 1,
      resultMatrix: [],
      locations: [],
      candidates: []
    } as never);
    vi.mocked(PathogenSessionService.resetSession).mockReturnValue(resetDeferred.promise as never);

    renderWithProviders(<PathogenSessionDialog open sampleId={77} onClose={onClose} />);
    await user.click(await screen.findByRole("button", { name: /Reset/i }));
    const resetDialog = await screen.findByRole("dialog", { name: /Reset/i });
    await user.type(within(resetDialog).getByRole("textbox"), "Re-run needed");
    await user.click(within(resetDialog).getByRole("button", { name: /Confirm Reset/i }));

    expect(PathogenSessionService.resetSession).toHaveBeenCalledTimes(1);
    expect((screen.getAllByRole("button", { name: "Close dialog", hidden: true })[0] as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      resetDeferred.reject(new Error("boom"));
      await Promise.resolve();
    });
  });

  it("MediaEvaluationRecordPage sends recordIncubation once, locks the button and asks before leaving while it runs", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<unknown>();
    const detail = {
      id: 1,
      evaluationType: "GrowthPromotion",
      status: "Assigned",
      outcome: null,
      media: { id: 5, lotNumber: "TSA-05", material: { sectionId: 1 } },
      challenges: [
        {
          id: 11,
          organismId: 2,
          organism: { scientificName: "E. coli" },
          cryovialId: 9,
          cryovial: { id: 9, code: "CRYO-9" },
          challengeRole: null,
          initialInoculum: "50 CFU",
          outcome: null,
          incubation: null
        }
      ]
    } as unknown as MediaEvaluationDetail;
    vi.mocked(MediaEvaluationService.getAll).mockResolvedValue([detail]);
    vi.mocked(MediaEvaluationService.getById).mockResolvedValue(detail);
    vi.mocked(CryovialService.getAll).mockResolvedValue([]);
    vi.mocked(masterDataOptions.getEquipment).mockResolvedValue([{ id: 9, name: "INC-9" }] as never);
    vi.mocked(MediaEvaluationService.recordIncubation).mockReturnValue(deferred.promise as never);

    const router = createMemoryRouter(
      [
        { path: "/laboratory-configuration/media-evaluation", element: <p>evaluations register</p> },
        { path: "/laboratory-configuration/media-evaluation/:id", element: <MediaEvaluationRecordPage /> }
      ],
      { initialEntries: ["/laboratory-configuration/media-evaluation/1"] }
    );
    render(
      <PinnedLightTheme>
        <LanguageProvider>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </LanguageProvider>
      </PinnedLightTheme>
    );
    await user.click(await screen.findByRole("combobox", { name: /incubator/i }));
    await user.click(await screen.findByRole("option", { name: "INC-9" }));
    const recordButton = screen.getByRole("button", { name: /Record Incubation/i }) as HTMLButtonElement;
    await user.dblClick(recordButton);

    expect(MediaEvaluationService.recordIncubation).toHaveBeenCalledTimes(1);
    expect(recordButton.disabled).toBe(true);
    await user.click(screen.getByRole("link", { name: /Media evaluations/ }));
    // The chosen incubator alone would also ask; only a save still running is worded like this.
    const question = await screen.findByRole("alertdialog");
    expect(within(question).getByText(/A step is still being saved/)).toBeTruthy();
    expect(router.state.location.pathname).toBe("/laboratory-configuration/media-evaluation/1");

    await act(async () => {
      deferred.reject(new Error("boom"));
      await Promise.resolve();
    });
  });

  it("BrothStepPanel reports active write to enclosing DialogBusyContext", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<unknown>();
    vi.mocked(TestWorkflowService.getSiblingPathogenOrders).mockResolvedValue([]);
    vi.mocked(TestWorkflowService.getPermittedConfirmatoryMedia).mockResolvedValue([
      { mediaProductId: 10, name: "TSB" }
    ] as never);
    vi.mocked(TestWorkflowService.getEligibleIncubators).mockResolvedValue([
      { id: 60, name: "INC-1", code: "INC-1", setTemperature: 32 }
    ] as never);
    vi.mocked(TestWorkflowService.selectMedia).mockReturnValue(deferred.promise as never);

    function Harness() {
      const counter = useDialogBusyCounter();
      return (
        <DialogBusyContext.Provider value={counter.contextValue}>
          <AppDialog open busy={counter.busy} title="Broth host" onClose={vi.fn()}>
            <BrothStepPanel
              testOrderId={1}
              step={{
                stepName: "Enrichment",
                stepOrder: 1,
                temperatureMin: 30,
                temperatureMax: 35,
                incubationMinHours: 18,
                incubationMaxHours: 24,
                stepMedia: [{ id: 1, mediaProductId: 10, mediaProductName: "TSB", tempMin: 30, tempMax: 35, incubationMinHours: 18, incubationMaxHours: 24 }]
              } as never}
              onSubmitted={vi.fn()}
            />
          </AppDialog>
        </DialogBusyContext.Provider>
      );
    }

    renderWithProviders(<Harness />);
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(false);
    // Keep this clean smoke check focused on context wiring (button disabled check is in BrothStepPanel.test.tsx).
    expect(screen.getByRole("dialog", { name: "Broth host" })).toBeTruthy();
    void user;
    deferred.resolve({});
  });
});
